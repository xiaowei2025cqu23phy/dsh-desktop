/** 手机下载与机器人共用同一份文本导出。只保留已选出的正文，不累积整页附件或工具事件。 */
import type { HarnessClient } from './client'
import { historyUserContent, isRecord, type HistoryEventLike } from './remote-util'

const PAGE_SIZE = 200
const MAX_PAGES = 50
const MAX_BYTES = 16 * 1024 * 1024
const MAX_MS = 90_000

interface HistoryPage {
  events: HistoryEventLike[]
  hasMore?: boolean
}

export interface SessionExport {
  markdown: string
  count: number
  truncated: boolean
}

function message(entry: HistoryEventLike): string | undefined {
  const ev = entry?.event
  if (ev?.type !== 'user/message' && ev?.type !== 'assistant/message') return
  const user = ev.type === 'user/message'
  const content = user ? historyUserContent(ev.data) : ev.data?.message?.content
  if (!Array.isArray(content)) return
  const text = content.map(block => isRecord(block) && (block.type === 'text' || block.type === undefined) &&
    typeof block.text === 'string' ? block.text : '').join('').trim()
  if (text) return `\n## ${user ? '👤 用户' : '🤖 AI'}\n\n${text}`
}

export async function exportMarkdown(client: HarnessClient, sessionId: string): Promise<SessionExport> {
  const lines: string[] = []
  const deadline = Date.now() + MAX_MS
  let beforeSeq: number | undefined
  let bytes = 0
  let reason = ''
  // 先收最新的一页，下一次以本页最早事件为不含上界。cursor 是快照上界，不能用来倒查。
  pages: for (let page = 0; ; page++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0 || page >= MAX_PAGES) { reason = '已达到导出时间或页数上限'; break }
    let data: HistoryPage
    try {
      data = await client.rpc<HistoryPage>('session.history', {
        sessionId, maxMessages: PAGE_SIZE, ...(beforeSeq === undefined ? {} : { beforeSeq }),
      }, Math.min(remaining, 30_000))
      if (!Array.isArray(data?.events)) throw new Error('会话历史格式无效')
    } catch (error) {
      if (page === 0) throw error
      reason = '读取更早的历史时中断'
      break
    }

    // 页内去重并倒排。跨页重叠由 beforeSeq 剔除，按整条消息控制文件大小。
    const ordered = new Map<number, HistoryEventLike>()
    let unnumbered = false
    for (const record of data.events) {
      const seq = record?.event?.seq
      if (seq === undefined || !Number.isSafeInteger(seq) || seq < 0) {
        if (record?.event) unnumbered = true
      } else if (beforeSeq === undefined || seq < beforeSeq) ordered.set(seq, record)
    }
    const seqs = [...ordered.keys()].sort((a, b) => b - a)
    // 旧的单页响应可能没有 seq，仍按返回顺序导出，不能据此继续倒查。
    const entries = unnumbered && page === 0 ? [...data.events].reverse() : seqs.map(seq => ordered.get(seq)!)
    for (const entry of entries) {
      const line = message(entry)
      if (!line) continue
      bytes += Buffer.byteLength(line) + 1
      if (bytes > MAX_BYTES) { reason = '已达到文本大小上限'; break pages }
      lines.push(line)
    }
    const more = data.hasMore === true
    if (unnumbered && (more || page > 0)) { reason = '部分历史缺少序号'; break }
    if (seqs.length === 0 && (more || page > 0)) { reason = '上游没有返回更早的记录'; break }
    if (!more) {
      if (data.hasMore === undefined && data.events.length >= PAGE_SIZE) reason = '上游未确认是否还有更早的记录'
      break
    }
    beforeSeq = seqs.at(-1)
  }
  const heading = `# 会话 ${sessionId}`
  const warning = reason ? `\n\n> **导出不完整**　${reason}。仅导出已读取的 ${lines.length} 条文本消息，可能缺少更早内容。` : ''
  return { markdown: [heading + warning, ...lines.reverse()].join('\n'), count: lines.length, truncated: !!reason }
}
