/** 每次连接独立持有令牌、设备标识和在途请求。离开时取消，避免旧响应写回新连接。 */
import type { Catalog, Model, Session, Workspace } from './sessions'
import { isRecord } from './util'

export interface SessionEvent {
  type: string
  seq?: number
  data?: Record<string, unknown>
}

export interface HistoryPage {
  events: Array<{ event?: SessionEvent }>
  cursor?: number
  hasMore?: boolean
}

export interface Frame {
  rpcId: string
  method: string
  payload: Record<string, unknown> & { sessionId: string }
}

interface Results {
  'models.catalog': Catalog
  'session.list': { items: Session[] }
  'workspace.list': { items: Workspace[]; archivedSessionIds?: string[] }
  'session.history': HistoryPage
  'session.attachment': { data: string }
  'session.create': { sessionId: string }
  'session.selectModel': { selected: Model }
  'session.prompt': { accepted: boolean }
  'session.cancel': unknown
  'workspace.archiveSession': unknown
  'workspace.unarchiveSession': unknown
}

interface Info {
  wallpaperPosition?: { x: number; y: number }
  chatSessionIds?: string[]
}

export function stored(key: string): string {
  try { return localStorage.getItem(key) ?? '' } catch { return '' }
}

export function save(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch { /* 禁止站点存储时仍可在本次打开期间使用。 */ }
}

function deviceId(): string {
  const existing = stored('dsh-device-id')
  if (existing) return existing
  // HTTP 局域网不提供 randomUUID。
  const id = crypto.randomUUID?.() ?? 'dev-' + crypto.getRandomValues(new Uint32Array(4)).join('-')
  save('dsh-device-id', id)
  return id
}

export class AuthError extends Error {
  constructor() { super('令牌无效或访问已被暂停。请在电脑端检查手机访问设置并重新扫码。') }
}

export class Gateway {
  private readonly controller = new AbortController()
  private readonly headers: Record<string, string>

  constructor(readonly server: string, token: string) {
    this.headers = {
      'content-type': 'application/json',
      authorization: 'Bearer ' + token,
      'x-dsh-device': deviceId(),
      'x-dsh-device-label': navigator.userAgent.slice(0, 60).replace(/[^\x20-\x7e]/g, '?'),
    }
  }

  get closed(): boolean { return this.controller.signal.aborted }
  close(): void {
    this.controller.abort()
    this.headers.authorization = ''
  }

  private async request(path: string, body?: object, timeout = 35000): Promise<Record<string, unknown>> {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const timer = setTimeout(cancel, timeout)
    this.controller.signal.addEventListener('abort', cancel)
    try {
      if (this.closed) throw new Error('连接已关闭')
      const res = await fetch(this.server + path, {
        method: body ? 'POST' : 'GET',
        headers: this.headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
      })
      if (res.status === 401) throw new AuthError()
      const data: unknown = await res.json()
      if (!isRecord(data)) throw new Error('网关返回了无效数据')
      if (!res.ok || data.ok === false) {
        const detail = isRecord(data.error) ? data.error.message : data.error
        throw new Error(typeof detail === 'string' ? detail : '请求失败（' + res.status + '）')
      }
      return data
    } catch (error) {
      if (controller.signal.aborted && !this.closed) throw new Error('连接超时，请检查网络后重试')
      if (error instanceof TypeError) throw new Error('无法连接，请检查 Wi-Fi、桌面端地址和访问期限')
      throw error
    } finally {
      clearTimeout(timer)
      this.controller.signal.removeEventListener('abort', cancel)
    }
  }

  async rpc<M extends keyof Results>(method: M, payload: object = {}): Promise<Results[M]> {
    const data = await this.request('/api/rpc', { method, payload }, 125000)
    if (data.ok !== true) throw new Error('无法读取 Harness 响应')
    return data.value as Results[M]
  }

  async info(): Promise<Info> {
    return this.request('/api/info')
  }

  /** 个人图片同样走 Bearer 和设备判定，令牌不进入图片地址或缓存。 */
  async wallpaper(): Promise<Blob | null> {
    const res = await fetch(this.server + '/wallpaper', {
      headers: this.headers, cache: 'no-store', redirect: 'error', credentials: 'omit',
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(15000)]),
    })
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return null
    return res.blob()
  }

  async presetRoots(): Promise<Workspace[]> {
    const data = await this.request('/api/action', { action: 'fs.list', path: '' })
    if (!Array.isArray(data.roots)) return []
    return data.roots.filter(r => r.isPreset).map(r => ({ path: r.path, title: r.name }))
  }

  async export(sessionId: string): Promise<{ markdown: string; truncated: boolean }> {
    const data = await this.request('/api/action', { action: 'session.export', sessionId }, 125000)
    if (typeof data.markdown !== 'string') throw new Error('会话无法导出')
    return { markdown: data.markdown, truncated: data.truncated === true }
  }

  async respond(rpcId: string, value: object): Promise<void> {
    const data = await this.request('/api/respond', { type: 'client-response', rpcId, result: { ok: true, value } })
    if (data.accepted !== true) throw new Error(String(data.reason || '请求已失效，请刷新会话'))
  }

  async eventUrl(): Promise<string> {
    const data = await this.request('/api/events/ticket', {}, 15000)
    if (typeof data.ticket !== 'string' || !data.ticket) throw new Error('无法获取连接票据')
    return this.server + '/api/events?ticket=' + encodeURIComponent(data.ticket)
  }
}
