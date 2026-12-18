/** rc.4 的会话与工作区快照。列表分组和新对话使用相同的目录匹配规则。 */
export interface Model {
  provider: string
  model: string
}

export interface Catalog {
  groups: Array<{ id: string; name?: string; models: Array<{ id: string; name?: string }> }>
  default?: Model | null
}

export interface Workspace {
  workspaceId?: string
  path: string
  title?: string
  sessionIds?: string[]
}

export interface Session {
  sessionId: string
  cwd?: string
  title?: string | null
  origin?: string
  blank?: boolean
  updatedAt?: number
  running?: boolean
  projections?: { values?: { title?: string; modelSelection?: { next?: Model | null } } }
}

export interface SessionIndex {
  workspaces: Workspace[]
  items: Session[]
  archived: Set<string>
  bots: Set<string>
}

export function groupKey(path?: string): string {
  const key = (path ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[A-Za-z]:/.test(key) ? key.toLowerCase() : key
}

export function workspaceName(workspace: Workspace): string {
  return workspace.title?.trim() || workspace.path.split(/[\\/]/).filter(Boolean).pop() || workspace.path
}

export function sessionTitle(session: Session): string {
  return session.projections?.values?.title?.trim() || session.title?.trim() || '新对话'
}

interface SessionGroup {
  key: string
  title: string
  sessions: Session[]
}

export function groupSessions(index: SessionIndex, search: string): SessionGroup[] {
  const { workspaces, archived, bots } = index
  const query = search.trim().toLowerCase()
  const groups = new Map<string, SessionGroup>()
  const byId = new Map<string, Workspace>()
  for (const ws of workspaces) {
    for (const id of ws.sessionIds ?? []) byId.set(id, ws)
  }
  const paths = workspaces.map(ws => ({ ws, path: groupKey(ws.path) }))
    .filter(item => item.path).sort((a, b) => b.path.length - a.path.length)
  const sessions = index.items.filter(s => !s.origin && !s.blank)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  for (const session of sessions) {
    const id = session.sessionId
    const cwd = groupKey(session.cwd)
    // 优先采用 Harness 的归属，再匹配最深层的父目录，防止相邻目录串组。
    const ws = byId.get(id) ?? paths.find(item => cwd === item.path || cwd.startsWith(item.path + '/'))?.ws
    const name = ws ? workspaceName(ws) : '其他会话'
    const key = archived.has(id) ? 'archive' : bots.has(id) ? 'bot' : ws ? 'ws:' + groupKey(ws.path) : 'other'
    const title = key === 'archive' ? '已归档' : key === 'bot' ? '机器人对话' : name
    if (query && ![title, name, ws?.path, session.cwd, sessionTitle(session), id]
      .some(value => value?.toLowerCase().includes(query))) continue
    let group = groups.get(key)
    if (!group) {
      group = { key, title, sessions: [] }
      groups.set(key, group)
    }
    group.sessions.push(session)
  }
  const order = (group: SessionGroup): number => group.key === 'bot' ? -1 : group.key === 'archive' ? 1 : 0
  return [...groups.values()].sort((a, b) => order(a) - order(b))
}

export function timeLabel(stamp?: number): string {
  if (!stamp) return ''
  const date = new Date(stamp)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  }
  today.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return '昨天'
  return (date.getMonth() + 1) + '月' + date.getDate() + '日'
}

/** 手填地址可以省略协议，也可直接粘贴桌面端的配对链接。 */
export function parseAddress(raw: string): { server: string; token: string } {
  const address = raw.trim()
  let url: URL
  try {
    url = new URL(address.includes('://') ? address : 'http://' + address)
  } catch {
    throw new Error('请填写桌面端显示的地址和端口')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      (url.pathname !== '/' && url.pathname !== '/index.html')) {
    throw new Error('请使用 HTTP 或 HTTPS 网关地址')
  }
  const hash = new URLSearchParams(url.hash.slice(1))
  return { server: url.origin, token: url.searchParams.get('token') || hash.get('token') || '' }
}
