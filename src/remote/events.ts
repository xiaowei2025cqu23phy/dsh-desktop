import { AuthError, type Frame, type Gateway } from './api'
import { isRecord } from './util'

export type LinkState = 'connecting' | 'online' | 'upstream' | 'retrying' | 'denied'

type StreamEvent = Frame | { upstream: boolean }

/** 一次网络读取可能跨多个事件，或止于一个 UTF-8 字符中间。注释心跳不生成业务事件。 */
export class EventDecoder {
  private decoder = new TextDecoder()
  private buffer = ''

  push(bytes: Uint8Array): StreamEvent[] {
    const records = (this.buffer + this.decoder.decode(bytes, { stream: true })).split(/\r?\n\r?\n/)
    this.buffer = records.pop() ?? ''
    const frames: StreamEvent[] = []
    for (const record of records) {
      const data = record.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')
      if (!data) continue
      if (/^event:\s*upstream\s*$/m.test(record)) {
        const value = data.trim()
        if (value === 'true' || value === 'false') frames.push({ upstream: value === 'true' })
        continue
      }
      try {
        const frame: unknown = JSON.parse(data)
        if (isRecord(frame) && typeof frame.method === 'string' && typeof frame.rpcId === 'string' &&
            isRecord(frame.payload) && typeof frame.payload.sessionId === 'string') {
          frames.push(frame as unknown as Frame)
        }
      } catch { /* 单条坏帧不影响后续事件。 */ }
    }
    return frames
  }
}

/**
 * 网关以 : ping 保活。EventSource 不派发注释，直接读 SSE 字节流才能区分安静会话与半开连接。
 * 每次重连重新签发一次性票，绝不把 Bearer 放进事件 URL。
 */
export function watchEvents(
  api: Gateway,
  onStatus: (status: LinkState) => void,
  onFrame: (frame: Frame) => void,
): { retry: () => void; stop: () => void } {
  let active: AbortController | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let delay = 1000
  let lastByte = 0
  let denied = false
  function stopStream(): void {
    clearTimeout(retryTimer)
    active?.abort()
    active = undefined
  }
  async function connect(): Promise<void> {
    stopStream()
    if (api.closed) return
    const attempt = new AbortController()
    active = attempt
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (): void => {
      lastByte = Date.now()
      clearTimeout(timer)
      timer = setTimeout(() => attempt.abort(), 45000)
    }
    try {
      const url = await api.eventUrl()
      if (attempt !== active) return
      arm()
      const response = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: attempt.signal })
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        throw new Error('事件流不可用')
      }
      if (attempt !== active) return
      const reader = response.body.getReader()
      const decoder = new EventDecoder()
      let upstream: boolean | undefined
      while (attempt === active) {
        const { value, done } = await reader.read()
        if (attempt !== active) return
        if (done) break
        arm()
        delay = 1000
        for (const frame of decoder.push(value)) {
          if ('upstream' in frame) {
            if (frame.upstream !== upstream) onStatus(frame.upstream ? 'online' : 'upstream')
            upstream = frame.upstream
          } else onFrame(frame)
        }
      }
    } catch (error) {
      if (attempt !== active) return
      if (error instanceof AuthError) {
        denied = true
        onStatus('denied')
        return
      }
    } finally {
      clearTimeout(timer)
      attempt.abort()
    }
    if (attempt !== active || api.closed) return
    active = undefined
    onStatus('retrying')
    retryTimer = setTimeout(() => void connect(), delay)
    delay = Math.min(15000, delay * 2)
  }
  const retry = (): void => {
    denied = false
    delay = 1000
    onStatus('connecting')
    void connect()
  }
  const resume = (): void => {
    if (!document.hidden && !denied && (!active || Date.now() - lastByte > 30000)) retry()
  }
  window.addEventListener('online', resume)
  window.addEventListener('pageshow', resume)
  document.addEventListener('visibilitychange', resume)
  retry()
  return {
    retry,
    stop: () => {
      stopStream()
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', resume)
    },
  }
}
