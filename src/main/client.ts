/** 0.3.0-rc.4 的 HTTP RPC 和已认证的 Remote WebSocket 共用一个进程会话。 */
import { randomUUID } from 'node:crypto'
import { RemoteMux } from './remote-mux'
import { toWireMethod, toWirePayload } from './rpc-protocol'
import { isRecord } from './remote-util'

// 内嵌 Web UI 初次加载插件目录时，rc.4 在 Windows 上可能阻塞其他请求数十秒。
// 给会话、工作区与模型目录读取留足时间。就绪检查和写操作不受影响。
const CATALOG_READS = new Set([
  'session/list', 'session/events', 'workspace/list', 'models/catalog',
  'llm/listConfigurableProviders', 'llm/listProviders',
])

export interface ServerRequest {
  type: 'server-request'
  rpcId: string
  method: string
  payload: unknown
}

export class HarnessError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message)
    this.name = 'HarnessError'
  }
}

export function isHarnessError(error: unknown): error is HarnessError {
  return error instanceof HarnessError
}

export type MuxFrameHandler = (frame: ServerRequest) => boolean | void
export interface RpcReceipt {
  accepted: boolean
  reason?: string
}

export class HarnessClient {
  private readonly lifetime = new AbortController()
  private cookie: string | null = null
  private loginFlight: Promise<string | null> | null = null
  private readonly mux: RemoteMux

  constructor(
    readonly baseUrl: string,
    private readonly launchToken: () => string | null,
  ) {
    this.mux = new RemoteMux({
      baseUrl,
      signal: this.lifetime.signal,
      authenticate: () => this.authCookie(),
      unauthorized: (cookie) => this.invalidate(cookie),
      history: (sessionId, throughSeq, maxMessages) =>
        this.rpc('session.events', { sessionId, throughSeq, maxMessages }),
      result: (args, timeout) => this.rpc('$events/result', args, timeout),
    })
  }

  /** 只接受本次启动 URL 以 303 返回的签名 cookie，不跟随跳转、不转发 token。 */
  async login(timeoutMs = 20000): Promise<string | null> {
    this.lifetime.signal.throwIfAborted()
    if (this.cookie !== null) return this.cookie
    if (this.loginFlight !== null) return this.loginFlight
    const token = this.launchToken()
    if (!token) return null
    this.loginFlight = this.exchange(token, timeoutMs)
    try {
      const cookie = await this.loginFlight
      this.lifetime.signal.throwIfAborted()
      this.cookie = cookie
      return this.cookie
    } finally {
      this.loginFlight = null
    }
  }

  private deadline(timeoutMs: number): AbortSignal {
    return AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(timeoutMs)])
  }

  private async exchange(token: string, timeoutMs: number): Promise<string | null> {
    const url = new URL('/', this.baseUrl)
    url.searchParams.set('token', token)
    const response = await fetch(url, { redirect: 'manual', signal: this.deadline(timeoutMs) })
    await response.body?.cancel()
    if (response.status !== 303) return null
    const cookie = response.headers.getSetCookie().find((line) => /^dsh-auth-[\w-]+=v1\./.test(line))
    return cookie?.split(';', 1)[0] ?? null
  }

  private async authCookie(timeoutMs?: number): Promise<string> {
    const cookie = await this.login(timeoutMs)
    if (!cookie) throw new HarnessError('unauthorized', 'Harness 登录失败，未取得签名 Cookie')
    return cookie
  }

  /** 只清除发出该请求时用的凭据，避免并发 401 清掉刚刷新的 cookie。 */
  private invalidate(cookie: string): void {
    if (this.cookie === cookie) this.cookie = null
  }

  /** 仅在托管进程已报告 URL 后检查根页面。无需读取会话或下载 HTML。 */
  async probe(timeoutMs = 12000): Promise<boolean> {
    try {
      const cookie = await this.authCookie(timeoutMs)
      const response = await fetch(`${this.baseUrl}/`, {
        headers: { cookie }, redirect: 'manual', signal: this.deadline(timeoutMs),
      })
      await response.body?.cancel()
      if (response.status === 401) this.invalidate(cookie)
      return response.status === 200
    } catch {
      return false
    }
  }

  /** 稳定的桌面端接口。兼容别名只做本地转换，不尝试已移除的端点。 */
  async rpc<T>(method: string, payload: unknown = {}, timeoutMs?: number): Promise<T> {
    const name = method.replace('.', '/')
    const wire = toWireMethod(name)
    timeoutMs ??= CATALOG_READS.has(wire) ? 120_000 : 30_000
    if (wire === 'workspace/list') return await this.mux.workspaces(timeoutMs) as T
    const value = await this.rpcRaw(wire, toWirePayload(wire, payload), timeoutMs)
    if (name === 'session/history' && isRecord(value) && Array.isArray(value.records)) {
      // 历史消费方需要 {event} 包装。保留原始 session.events 的 records 和游标。
      return { events: value.records, cursor: value.cursor, hasMore: value.hasMore } as T
    }
    if (name === 'workspace/create' && isRecord(value) && isRecord(value.workspace)) {
      return { ...value, ...value.workspace } as T
    }
    if (name === 'llm/providers') return { providers: value } as T
    if (name === 'host/describe' && isRecord(value)) return (value.default ?? {}) as T
    return value as T
  }

  private async rpcRaw(method: string, payload: unknown, timeoutMs: number): Promise<unknown> {
    const rpcId = randomUUID()
    const body = JSON.stringify({ type: 'client-request', rpcId, method, payload })
    const signal = this.deadline(timeoutMs)
    for (let attempt = 0; ; attempt++) {
      const cookie = await this.authCookie(timeoutMs)
      let message: unknown
      try {
        const response = await fetch(`${this.baseUrl}/api/${method}`, {
          method: 'POST', headers: { cookie, 'content-type': 'application/json' },
          redirect: 'manual', body, signal,
        })
        if (!response.ok) {
          await response.body?.cancel()
          if (response.status === 401) {
            this.invalidate(cookie)
            if (attempt === 0) continue
          }
          throw new HarnessError(`http-${response.status}`, `HTTP ${response.status} on /api/${method}`)
        }
        message = await response.json()
      } catch (error) {
        // CLI 忙于加载插件时，复用的 HTTP 连接可能被重置。仅重读一次，共享原来的期限。
        const code = error instanceof TypeError && isRecord(error.cause) ? error.cause.code : undefined
        if (attempt === 0 && !signal.aborted && CATALOG_READS.has(method) &&
            (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE')) continue
        throw error
      }
      if (!isRecord(message) || message.type !== 'server-response' || message.rpcId !== rpcId ||
          !isRecord(message.result) || typeof message.result.ok !== 'boolean') {
        throw new HarnessError('bad-response', `${method} 响应信封或 rpcId 无效`)
      }
      if (message.result.ok) return message.result.value
      const error = message.result.error
      if (!isRecord(error) || typeof error.code !== 'string' || typeof error.message !== 'string') {
        throw new HarnessError('bad-response', `${method} 响应错误格式无效`)
      }
      throw new HarnessError(error.code, error.message, error.details)
    }
  }

  get modelsRevision(): number { return this.mux.modelsRevision }

  openMux(onFrame: MuxFrameHandler, onStatus?: (connected: boolean, error?: string) => void): () => void {
    this.lifetime.signal.throwIfAborted()
    return this.mux.subscribe(onFrame, onStatus)
  }

  respond(rpcId: string, result: { ok: true; value: unknown }, timeoutMs = 15000): Promise<RpcReceipt> {
    return this.mux.respond(rpcId, result.value, timeoutMs)
  }

  dispose(): void {
    this.lifetime.abort(new HarnessError('disposed', '托管服务已停止'))
    this.mux.stop()
    this.cookie = null
  }
}
