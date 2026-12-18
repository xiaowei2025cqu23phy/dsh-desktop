/** 0.3.0-rc.4 Remote 流。一个物理连接承载控制、交互和各活跃会话的 follow。 */
import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import type { MuxFrameHandler, RpcReceipt, ServerRequest } from './client'
import { isRecord } from './remote-util'
import { toWirePayload } from './rpc-protocol'

interface Transport {
  baseUrl: string
  signal: AbortSignal
  authenticate(): Promise<string>
  unauthorized(cookie: string): void
  history(sessionId: string, throughSeq: number, maxMessages: number): Promise<unknown>
  result(args: Record<string, unknown>, timeout?: number): Promise<unknown>
}

type Item = Record<string, unknown>
type StatusHandler = (connected: boolean, error?: string) => void
interface Stream {
  item(value: Item): void
  fail(error: Error): void
}

function firstSeq(records: unknown[]): number | undefined {
  const first = records[0]
  return isRecord(first) && isRecord(first.event) && typeof first.event.seq === 'number' ? first.event.seq : undefined
}

/** 逻辑流只按 streamId 分发，取消后丢弃晚到的帧。 */
class RemoteSocket {
  private readonly ws: WebSocket
  private readonly streams = new Map<string, Stream>()
  private failure = new Error('Remote WebSocket 已关闭')

  constructor(transport: Transport, cookie: string, ready: (socket: RemoteSocket) => void, closed: (error: Error) => void) {
    transport.signal.throwIfAborted()
    const url = transport.baseUrl.replace(/^http/, 'ws') + '/api/remote.mux'
    this.ws = new WebSocket(url, {
      headers: { cookie }, origin: transport.baseUrl, handshakeTimeout: 15000,
    })
    const abort = (): void => this.close(new Error('托管服务已停止'))
    transport.signal.addEventListener('abort', abort, { once: true })
    this.ws.once('open', () => ready(this))
    this.ws.on('unexpected-response', (_request, response) => {
      if (response.statusCode === 401) transport.unauthorized(cookie)
      response.resume()
      this.close(new Error(`Remote WebSocket HTTP ${response.statusCode}`))
    })
    this.ws.on('error', (error) => { this.failure = error })
    this.ws.once('close', () => {
      transport.signal.removeEventListener('abort', abort)
      for (const stream of this.streams.values()) stream.fail(this.failure)
      this.streams.clear()
      closed(this.failure)
    })
    this.ws.on('message', (raw) => {
      let message: unknown
      try { message = JSON.parse(raw.toString()) } catch { return }
      if (!isRecord(message) || typeof message.streamId !== 'string') return
      const stream = this.streams.get(message.streamId)
      if (!stream) return
      if (message.type === 'item' && isRecord(message.value)) {
        stream.item(message.value)
      } else if (message.type === 'end' || message.type === 'error') {
        this.streams.delete(message.streamId)
        const error = isRecord(message.error) ? message.error : null
        stream.fail(new Error(error ? `${error.code}: ${error.message}` : 'Remote 流已结束'))
      }
    })
  }

  open(endpoint: string, params: Item, item: Stream['item'], fail: Stream['fail'] = (error) => this.close(error)): () => void {
    const streamId = randomUUID()
    if (this.ws.readyState !== WebSocket.OPEN) {
      fail(this.failure)
      return () => {}
    }
    this.streams.set(streamId, { item, fail })
    this.ws.send(JSON.stringify({ type: 'open', streamId, endpoint, payload: toWirePayload(endpoint, params) }))
    return () => {
      if (this.streams.delete(streamId) && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'cancel', streamId }))
      }
    }
  }

  close(error?: Error): void {
    if (error) this.failure = error
    if (this.ws.readyState === WebSocket.OPEN) {
      for (const streamId of this.streams.keys()) this.ws.send(JSON.stringify({ type: 'cancel', streamId }))
      this.ws.close()
    } else if (this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.terminate()
    }
  }
}

interface Interaction {
  clientId: string
  sessionId: string
  kind: 'approval' | 'question'
}

export class RemoteMux {
  /** 和官方模型页共用失效信号。只记录计数，不向窗口或远程设备转发任何配置事件内容。 */
  modelsRevision = 0
  private socket: RemoteSocket | null = null
  private connected = false
  private readonly listeners = new Map<MuxFrameHandler, StatusHandler | undefined>()
  private readonly cursors = new Map<string, number>()
  private readonly pending = new Map<string, Interaction>()
  private retry: NodeJS.Timeout | null = null
  private readyTimer?: NodeJS.Timeout
  private delay = 500
  private generation = 0

  constructor(private readonly transport: Transport) {}

  subscribe(handler: MuxFrameHandler, status?: StatusHandler): () => void {
    this.listeners.set(handler, status)
    if (this.listeners.size === 1) void this.connect()
    else if (this.connected) status?.(true)
    return () => {
      if (this.listeners.delete(handler) && this.listeners.size === 0) this.stop()
    }
  }

  stop(): void {
    this.generation++
    clearTimeout(this.readyTimer)
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.socket?.close()
    this.socket = null
    this.connected = false
    if (this.listeners.size) {
      for (const id of this.pending.keys()) this.resolved(id)
    }
    this.listeners.clear()
    this.cursors.clear()
    this.pending.clear()
    this.delay = 500
  }

  /** 工作区列表没有 HTTP 端点。只要一次完整 baseline，收到即取消逻辑流。 */
  async workspaces(timeoutMs: number): Promise<unknown> {
    const live = this.connected ? this.socket : null
    const cookie = live ? '' : await this.transport.authenticate()
    return new Promise((resolve, reject) => {
      let transient: RemoteSocket | undefined
      let cancel: (() => void) | undefined
      let settled = false
      const timer = setTimeout(() => finish(new Error('等待工作区列表超时')), timeoutMs)
      const finish = (error?: Error, value?: unknown): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        cancel?.()
        transient?.close()
        if (error) reject(error)
        else resolve(value)
      }
      const read = (socket: RemoteSocket): void => {
        cancel = socket.open('workspace/follow', {}, (item) => {
          if (item.type === 'baseline' && isRecord(item.value) && Array.isArray(item.value.items)) {
            finish(undefined, item.value)
          } else {
            finish(new Error('工作区 baseline 无效'))
          }
        }, finish)
      }
      if (live) read(live)
      else {
        try { transient = new RemoteSocket(this.transport, cookie, read, finish) }
        catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
      }
    })
  }

  private broadcast(method: string, payload: Item, rpcId: string): void {
    const frame: ServerRequest = { type: 'server-request', rpcId, method, payload }
    for (const listener of this.listeners.keys()) {
      try {
        if (listener(frame) === false) this.listeners.delete(listener)
      } catch (error) {
        console.warn('[mux] 事件处理失败', error)
      }
    }
    if (this.listeners.size === 0) this.stop()
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation
    const disconnected = (error: Error): void => {
      if (generation !== this.generation) return
      clearTimeout(this.readyTimer)
      this.socket = null
      this.connected = false
      for (const id of this.pending.keys()) this.resolved(id)
      for (const status of this.listeners.values()) status?.(false, error.message)
      if (this.listeners.size === 0) return
      this.retry = setTimeout(() => { this.retry = null; void this.connect() }, this.delay)
      this.delay = Math.min(15000, this.delay * 2)
    }
    try {
      const cookie = await this.transport.authenticate()
      if (generation !== this.generation) return
      this.socket = new RemoteSocket(this.transport, cookie, (socket) => {
        if (generation === this.generation) this.openStreams(socket)
      }, disconnected)
    } catch (error) {
      disconnected(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private openStreams(socket: RemoteSocket): void {
    this.readyTimer = setTimeout(() => socket.close(new Error('等待事件流就绪超时')), 20000)
    let clientId: string | undefined
    let baseline = false
    const follows = new Map<string, () => void>()
    const subagents = new Set<string>()
    const unfollow = (id: string): void => {
      follows.get(id)?.()
      follows.delete(id)
      this.cursors.delete(id)
    }
    const ready = (): void => {
      if (!clientId || !baseline || this.connected || socket !== this.socket) return
      clearTimeout(this.readyTimer)
      this.connected = true
      this.delay = 500
      for (const status of this.listeners.values()) status?.(true)
    }

    // 只跟随已载入的会话。无需轮询 session/list，也不会激活归档或休眠会话。
    const follow = (sessionId: string, cut?: number): void => {
      if (socket !== this.socket || subagents.has(sessionId) || follows.has(sessionId)) return
      if (!this.cursors.has(sessionId) && cut !== undefined) this.cursors.set(sessionId, cut)
      let replay: Promise<void> | undefined
      const current = (): boolean => socket === this.socket && follows.get(sessionId) === cancel
      const receive = (item: Item): void => {
        if (!current()) return
        if (item.type === 'snapshot' && typeof item.cursor === 'number') {
          replay = this.snapshot(sessionId, item.cursor, item, current).catch((error) => {
            if (!current()) return
            cancel()
            follows.delete(sessionId)
            socket.close(error instanceof Error ? error : new Error(String(error)))
          }).finally(() => { replay = undefined })
        } else if (item.type === 'event') {
          this.event(sessionId, item.event)
        } else if (item.type === 'assistant-stream' && isRecord(item.frame) && item.frame.type === 'chunk') {
          // 临时 chunk 有自己的 attemptId/index，不占用持久事件的 seq。
          const { attemptId, index, time, chunk } = item.frame
          const event = { type: 'assistant/chunk', time, data: { chunk, attemptId, index } }
          this.broadcast('session/event', { sessionId, event }, `${attemptId}:${index}`)
        }
      }
      const cancel = socket.open('session/follow', { sessionId, assistantStream: true, maxMessages: 40 }, (item) => {
        // 一个会话补页时，暂留它的新帧。其他会话和交互流照常处理。
        if (replay) void replay.then(() => receive(item))
        else receive(item)
      }, () => follows.delete(sessionId))
      follows.set(sessionId, cancel)
    }

    socket.open('$events', {}, (item) => {
      if (socket !== this.socket) return
      if (item.type === 'ready' && typeof item.clientId === 'string') {
        clientId = item.clientId
        ready()
      } else if (item.type === 'waterfall' && clientId) {
        this.interaction(clientId, item)
      } else if (item.type === 'cancel' && typeof item.eventId === 'string') {
        this.resolved(item.eventId)
      } else if (item.type === 'emit' && Array.isArray(item.args)) {
        if (item.event === 'settings/document-updated' || item.event === 'llm/adapters-updated' ||
            item.event === 'credentials/record-updated' || item.event === 'credentials/reference-updated') {
          this.modelsRevision++
          return
        }
        const [first, running] = item.args
        if (item.event === 'api-session/added' && isRecord(first) && typeof first.sessionId === 'string') {
          // 子代理需要 parentSessionId 和 mode，不能用普通会话地址订阅。
          if (first.origin === 'subagent') {
            subagents.add(first.sessionId)
            unfollow(first.sessionId)
            return
          }
          const seq = isRecord(first.projections) ? first.projections.asOfSeq : undefined
          follow(first.sessionId, typeof seq === 'number' ? seq : undefined)
        } else if (item.event === 'api-session/status' && typeof first === 'string' && running) {
          follow(first)
        } else if (item.event === 'api-session/removed' && typeof first === 'string') {
          unfollow(first)
          subagents.delete(first)
        }
      }
    })
    socket.open('session/control', {}, (item) => {
      if (socket !== this.socket) return
      if (item.type === 'baseline' && isRecord(item.value) && isRecord(item.value.projections)) {
        for (const [id, block] of Object.entries(item.value.projections)) {
          if (!isRecord(block) || typeof block.asOfSeq !== 'number') continue
          if (isRecord(block.values) && isRecord(block.values.subagent)) {
            subagents.add(id)
            unfollow(id)
          } else follow(id, block.asOfSeq)
        }
        baseline = true
        ready()
      } else if (item.type === 'projection' && typeof item.sessionId === 'string' && typeof item.seq === 'number') {
        follow(item.sessionId, item.seq - 1)
      }
    })
  }

  /** 初次订阅只取水位。重连若跨越快照窗口，按固定的历史上界倒查，随后正序转发。 */
  private async snapshot(id: string, cursor: number, item: Item, current: () => boolean): Promise<void> {
    const after = this.cursors.get(id)
    if (after !== undefined && Array.isArray(item.records)) {
      const pages: unknown[][] = [item.records]
      let before = firstSeq(item.records)
      while (before !== undefined && before > after + 1 && current()) {
        const page = await this.transport.history(id, before - 1, Math.min(200, before - after - 1))
        if (!current()) return
        if (!isRecord(page) || !Array.isArray(page.records)) throw new Error('会话补页格式无效')
        const start = firstSeq(page.records)
        if (start === undefined || start >= before) throw new Error('会话补页未返回更早的记录')
        pages.push(page.records)
        before = start
      }
      for (const page of pages.reverse()) {
        for (const record of page) {
          if (!current()) return
          if (isRecord(record) && record.type === 'event') this.event(id, record.event)
        }
      }
    }
    if (current()) this.cursors.set(id, cursor)
  }

  private event(sessionId: string, event: unknown): void {
    if (!isRecord(event) || typeof event.seq !== 'number' || typeof event.type !== 'string') return
    if (event.seq <= (this.cursors.get(sessionId) ?? -1)) return
    this.cursors.set(sessionId, event.seq)
    this.broadcast('session/event', { sessionId, event }, `${sessionId}:${event.seq}`)
  }

  private interaction(clientId: string, item: Item): void {
    const { agentId: sessionId, eventId, request, event } = item
    if (typeof sessionId !== 'string' || typeof eventId !== 'string' || !isRecord(request)) return
    if (event !== 'approval/request' && event !== 'user-questions/request') {
      // 未承接的 waterfall 必须交还给其余监听器，不能阻塞内嵌 Web UI。
      void this.transport.result({ clientId, eventId, outcome: { kind: 'next' } }).catch(() => {})
      return
    }
    const kind = event === 'approval/request' ? 'approval' : 'question'
    this.pending.set(eventId, { clientId, sessionId, kind })
    this.broadcast(`${kind}/requested`, {
      ...request, sessionId, ...(kind === 'approval' ? { approvalId: eventId } : {}),
    }, eventId)
  }

  private resolved(eventId: string): void {
    const pending = this.pending.get(eventId)
    if (!pending) return
    this.pending.delete(eventId)
    this.broadcast(`${pending.kind}/resolved`, {
      sessionId: pending.sessionId, ...(pending.kind === 'approval' ? { approvalId: eventId } : {}),
    }, eventId)
  }

  async respond(eventId: string, response: unknown, timeoutMs: number): Promise<RpcReceipt> {
    const pending = this.pending.get(eventId)
    if (!pending || !isRecord(response) || response.sessionId !== pending.sessionId) {
      return { accepted: false, reason: '请求已失效或会话不匹配' }
    }
    const value = pending.kind === 'approval' ? response.outcome : response.answer
    if (pending.kind === 'approval'
      ? response.approvalId !== eventId || (value !== 'allowed-once' && value !== 'rejected')
      : !isRecord(value) || !Array.isArray(value.answers)) {
      return { accepted: false, reason: '应答格式无效' }
    }
    await this.transport.result({ clientId: pending.clientId, eventId, outcome: { kind: 'result', value } }, timeoutMs)
    if (this.pending.get(eventId) === pending) this.resolved(eventId)
    return { accepted: true }
  }
}
