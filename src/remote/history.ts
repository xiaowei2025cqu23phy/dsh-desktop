import type { HistoryPage, SessionEvent } from './api'

/** 首屏取最近 40 条。重连时先补齐上次读到的位置，整段成功后再推进会话序号。 */
export async function readHistoryWindow(
  read: (beforeSeq?: number) => Promise<HistoryPage>, after: number,
): Promise<{ events: SessionEvent[]; clipped: boolean; cursor?: number }> {
  const events = new Map<number, SessionEvent>()
  const deadline = Date.now() + 30_000
  let before: number | undefined
  let cursor: number | undefined
  let size = 0
  for (let page = 0; ; page++) {
    const data = await read(before)
    if (!Array.isArray(data?.events)) throw new Error('历史消息格式无效')
    if (page === 0) cursor = data.cursor
    let first: number | undefined
    for (const { event } of data.events) {
      const seq = event?.seq
      if (!event || seq === undefined || !Number.isSafeInteger(seq) || (before !== undefined && seq >= before)) continue
      first = first === undefined ? seq : Math.min(first, seq)
      if (seq > after) events.set(seq, event)
    }
    if (first === undefined && (data.hasMore || page > 0)) throw new Error('未读到更早的消息，请重试')
    const more = data.hasMore === true && first !== undefined && first > after + 1
    if (after >= 0 && more && page < 7 && Date.now() < deadline) {
      // 只在跨页时估计缓存大小。媒体或工具记录很大时，保留连续的最近一段并提示。
      size += JSON.stringify(data.events).length
      if (size < 4 * 1024 * 1024) {
        before = first
        continue
      }
    }
    return { events: [...events.values()].sort((a, b) => a.seq! - b.seq!), clipped: more, cursor }
  }
}
