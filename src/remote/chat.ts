import type { Gateway, SessionEvent } from './api'
import type { Model, Session } from './sessions'
import { readHistoryWindow } from './history'
import { $, blocksParts, element, errorMessage, icon, isRecord, renderMarkdown, toast, type ImagePart } from './util'

function markdown(node: HTMLElement, text: string): void {
  node.innerHTML = renderMarkdown(text)
  for (const pre of node.querySelectorAll<HTMLPreElement>('pre.md-code')) {
    const wrap = element('div', 'code-wrap')
    const lang = [...pre.classList].find(name => name.startsWith('lang-'))?.slice(5)
    const head = element('div', 'code-head', lang || '代码')
    const copy = element('button', '')
    copy.append(icon('copy'), '复制')
    copy.onclick = async () => {
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(pre.textContent ?? '')
        else {
          // 普通局域网 HTTP 没有 Clipboard API。保留选区，系统拒绝复制时可继续长按。
          const selection = window.getSelection()
          const range = document.createRange()
          range.selectNodeContents(pre)
          selection?.removeAllRanges()
          selection?.addRange(range)
          if (!document.execCommand('copy')) throw new Error()
          selection?.removeAllRanges()
        }
        toast('代码已复制')
      } catch { toast('请长按代码选择并复制', true) }
    }
    head.append(copy)
    pre.replaceWith(wrap)
    wrap.append(head, pre)
  }
}

interface PartialReply {
  row: HTMLElement
  body: HTMLElement
  text: string
}

/**
 * 每个会话独占序号、水位和未完成的回复。切换会话后丢弃旧历史、附件和定时绘制回调。
 * 持久事件使用 seq，临时 assistant/chunk 只有 attemptId/index，不占用 seq。
 */
export class Conversation {
  private stream = $('chat-stream')
  private messages = $('messages')
  private latest = $('btn-latest')
  private sticky = true
  private resize = new ResizeObserver(() => this.scroll())
  private historyError?: HTMLElement
  private earlier = element('p', 'msg-note', '仅显示最近一段对话，较早消息可从「…」导出文本')
  get syncFailed(): boolean { return !!this.historyError }
  private generation = 0
  private lastSeq = -1
  private queued: SessionEvent[] | null = null
  private partial?: PartialReply
  private tool?: HTMLElement
  private renderTimer?: ReturnType<typeof setTimeout>
  private scrollFrame = 0
  private disposed = false
  private replaying = false
  loading = false
  sending = false
  stopping = false
  model?: Model
  running: boolean

  constructor(private api: Gateway, readonly session: Session, private update: () => void) {
    this.running = !!session.running
    this.model = session.projections?.values?.modelSelection?.next ?? undefined
    this.messages.replaceChildren()
    this.latest.hidden = true
    this.resize.observe(this.stream)
    this.latest.onclick = () => { this.sticky = true; this.latest.hidden = true; this.scroll() }
    let lastTop = 0
    let lastWidth = this.stream.clientWidth
    let lastHeight = this.stream.clientHeight
    this.stream.onscroll = () => {
      if (!this.stream.clientHeight) return
      // 显式向上滚动才退出跟随。键盘、旋转屏幕和输入框增高引起的布局变化保留跟随状态。
      const { scrollHeight, scrollTop, clientHeight, clientWidth } = this.stream
      if (scrollHeight - scrollTop - clientHeight < 80) this.sticky = true
      else if (scrollTop < lastTop && lastWidth === clientWidth && lastHeight === clientHeight) this.sticky = false
      lastTop = scrollTop
      lastWidth = clientWidth
      lastHeight = clientHeight
      this.latest.hidden = this.sticky
    }
  }

  dispose(): void {
    this.disposed = true
    this.resize.disconnect()
    clearTimeout(this.renderTimer)
    cancelAnimationFrame(this.scrollFrame)
    this.stream.onscroll = null
    this.latest.onclick = null
  }

  scroll(): void {
    if (this.scrollFrame || this.disposed || !this.sticky) return
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0
      if (this.sticky) this.stream.scrollTop = this.stream.scrollHeight
    })
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    const sessionId = this.session.sessionId
    this.historyError?.remove()
    this.historyError = undefined
    this.loading = true
    this.queued ??= []
    this.update()
    try {
      const { events, clipped, cursor } = await readHistoryWindow(async beforeSeq => {
        if (this.disposed || generation !== this.generation) throw new Error('会话已切换')
        return this.api.rpc('session.history', { sessionId, maxMessages: 40, beforeSeq })
      }, this.lastSeq)
      if (this.disposed || generation !== this.generation) return
      if (clipped) {
        // 到达补页上限后只保留连续的一段，不能把旧画面与断线后的新消息直接拼接。
        this.finish()
        this.tool = undefined
        this.messages.replaceChildren(this.earlier)
      }
      this.replaying = true
      for (const event of events) this.apply(event)
      if (cursor !== undefined && Number.isSafeInteger(cursor)) this.lastSeq = Math.max(this.lastSeq, cursor)
      this.replaying = false
    } catch (error) {
      if (this.disposed || generation !== this.generation) return
      const row = this.historyError = element('div', 'empty')
      const retry = element('button', 'quiet', '重试')
      retry.onclick = () => void this.load()
      row.append(element('p', 'error', '加载历史失败，' + errorMessage(error)), retry)
      this.messages.append(row)
    } finally {
      if (!this.disposed && generation === this.generation) {
        this.replaying = false
        // 快照可能已经包含读历史期间收到的部分事件。跳过该前缀及其临时增量。
        const buffered = this.queued
        this.queued = null
        let start = 0
        for (let i = 0; i < buffered.length; i++) {
          if ((buffered[i].seq ?? Infinity) <= this.lastSeq) start = i + 1
        }
        // 失败时保留旧水位，重试从这里重读。不能让较新的实时事件越过尚未读到的历史。
        if (!this.historyError) for (const event of buffered.slice(start)) this.apply(event)
        this.loading = false
        this.update()
        this.scroll()
      }
    }
  }

  receive(event: SessionEvent): void {
    if (this.historyError) return
    if (this.queued) this.queued.push(event)
    else this.apply(event)
  }

  private append(row: HTMLElement): void {
    this.messages.append(row)
    if (this.messages.childElementCount > 300) {
      if (!this.earlier.isConnected) this.messages.prepend(this.earlier)
      if (this.messages.childElementCount > 301) this.earlier.nextElementSibling?.remove()
    }
    $('chat-empty').hidden = true
    this.scroll()
  }

  private images(row: HTMLElement, images: ImagePart[]): void {
    for (const image of images) {
      const img = element('img', '')
      img.alt = image.name || '图片'
      img.loading = 'lazy'
      img.decoding = 'async'
      img.onload = () => this.scroll()
      img.onerror = () => img.replaceWith(element('span', 'muted', '图片加载失败'))
      row.append(img)
      if (image.dataUrl) img.src = image.dataUrl
      else if (image.attachment) {
        void this.api.rpc('session.attachment', { sessionId: this.session.sessionId, attachment: image.attachment })
          .then(({ data }) => {
            if (this.disposed || !img.isConnected) return
            const mime = image.mediaType || 'image/png'
            if (!/^image\/(png|jpe?g|webp|gif|avif)$/i.test(mime) || !data) throw new Error('图片不可用')
            img.src = 'data:' + mime + ';base64,' + data
          }).catch(() => img.replaceWith(element('span', 'muted', '无法读取图片附件')))
      }
    }
  }

  private reply(): PartialReply {
    if (this.partial) return this.partial
    const row = element('article', 'msg msg-assistant streaming')
    const title = element('div', 'assistant-head')
    title.append(element('span', 'mark'), 'Harness')
    const body = element('div', 'markdown')
    row.append(title, body)
    this.append(row)
    return this.partial = { row, body, text: '' }
  }

  private delta(text: string): void {
    const reply = this.reply()
    reply.text += text
    if (this.renderTimer) return
    // 高频 token 合并绘制，长输出降低重排频率。完整消息和 turn/end 均立即收尾。
    this.renderTimer = setTimeout(() => {
      this.renderTimer = undefined
      markdown(reply.body, reply.text)
      this.scroll()
    }, reply.text.length > 8000 ? 150 : 48)
  }

  private finish(): void {
    if (!this.partial) return
    clearTimeout(this.renderTimer)
    this.renderTimer = undefined
    markdown(this.partial.body, this.partial.text)
    this.partial.row.classList.remove('streaming')
    this.partial = undefined
    this.scroll()
  }

  private apply(event: SessionEvent): void {
    if (typeof event.seq === 'number') {
      if (event.seq <= this.lastSeq) return
      this.lastSeq = event.seq
    }
    const data = event.data ?? {}
    const content = isRecord(data.message) ? data.message.content : undefined
    switch (event.type) {
      case 'turn/start':
        this.running = true
        break
      case 'turn/end': {
        this.finish()
        this.running = false
        this.stopping = false
        const reason = isRecord(data.reason) ? data.reason : {}
        if (reason.kind === 'aborted') this.append(element('p', 'msg-note', '已停止生成'))
        if (reason.kind === 'error') {
          const error = isRecord(reason.error) ? reason.error.message : reason.message
          this.append(element('p', 'msg-note error', String(error || '生成失败，请稍后重试')))
        }
        break
      }
      case 'user/message': {
        if (isRecord(data.source) && data.source.kind !== 'user') return
        const { text, images } = blocksParts(data.content ?? content)
        if (!text.trim() && !images.length) return
        this.finish()
        const row = element('article', 'msg msg-user', text)
        this.images(row, images)
        this.append(row)
        break
      }
      case 'assistant/chunk': {
        const chunk = data.chunk
        if (!isRecord(chunk) || chunk.type !== 'text-delta' || typeof chunk.text !== 'string') return
        this.delta(chunk.text)
        if (this.running) return
        this.running = true
        break
      }
      case 'assistant/message': {
        const { text, images } = blocksParts(content)
        if (text || images.length) {
          const reply = this.reply()
          if (text) reply.text = text
          this.images(reply.row, images)
        }
        this.finish()
        break
      }
      case 'tool/call': {
        this.finish()
        const tool = this.tool = element('details', 'tool')
        const summary = element('summary', '', '调用 ' + String(data.name || '工具'))
        summary.append(icon('down'))
        const args = typeof data.arguments === 'string' ? data.arguments : JSON.stringify(data.arguments ?? {}, null, 2)
        tool.append(summary, element('pre', '', args))
        this.append(tool)
        break
      }
      case 'tool/result': {
        if (!this.tool) return
        this.tool.classList.toggle('error', data.error != null)
        this.images(this.tool, blocksParts(content).images)
        this.tool = undefined
        break
      }
      case 'model/selection':
        if (typeof data.provider === 'string' && typeof data.model === 'string') {
          this.model = { provider: data.provider, model: data.model }
        }
        break
      case 'session/title':
        if (typeof data.title === 'string' && data.title.trim()) this.session.title = data.title.trim()
        break
      default:
        return
    }
    if (!this.replaying) this.update()
  }
}
