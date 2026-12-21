import type { Gateway } from './api'
import { groupKey, groupSessions, sessionTitle, timeLabel, workspaceName, type Session, type SessionIndex, type Workspace } from './sessions'
import { $, closeSheet, element, errorMessage, icon, showSheet, toast } from './util'

export class SessionList {
  private host = $('workspace-list')
  private search = $<HTMLInputElement>('session-search')
  private refresh = $<HTMLButtonElement>('btn-refresh')
  private index: SessionIndex = { items: [], workspaces: [], bots: new Set(), archived: new Set() }
  private openGroups = new Map<string, boolean>()
  private error = ''
  private fetching = false
  private revision = 0
  private current = ''
  private formRevision = 0

  constructor(
    private api: Gateway,
    private open: (session: Session) => void,
    private waiting: (id: string) => boolean,
  ) {
    this.search.value = ''
    this.search.oninput = () => { this.host.scrollTop = 0; this.render() }
    this.refresh.onclick = () => void this.load()
    $('btn-empty-new').onclick = $('btn-new-session').onclick = () => void this.showNew()
  }

  setBots(ids: string[]): void {
    this.index.bots = new Set(ids)
    this.render()
  }

  select(id: string): void {
    this.current = id
    this.render()
  }

  get(id: string): Session | undefined { return this.index.items.find(s => s.sessionId === id) }

  isArchived(id: string): boolean { return this.index.archived.has(id) }

  async toggleArchive(id: string): Promise<boolean> {
    const archived = this.isArchived(id)
    await this.api.rpc(archived ? 'workspace.unarchiveSession' : 'workspace.archiveSession', { sessionId: id })
    if (this.api.closed) return archived
    if (archived) this.index.archived.delete(id)
    else this.index.archived.add(id)
    this.render()
    return !archived
  }

  async load(force = false): Promise<void> {
    if (this.fetching && !force) return
    const revision = ++this.revision
    this.fetching = this.refresh.disabled = true
    this.error = ''
    this.render()
    try {
      const [sessions, workspaces] = await Promise.all([
        this.api.rpc('session.list'),
        this.api.rpc('workspace.list'),
      ])
      if (this.api.closed || revision !== this.revision) return
      const current = this.get(this.current)
      this.index.items = sessions.items.filter(session => !session.origin)
      const fresh = this.get(this.current)
      if (current && fresh) {
        Object.assign(current, fresh)
        this.index.items[this.index.items.indexOf(fresh)] = current
      } else if (current) this.index.items.unshift(current)
      this.index.archived = new Set(workspaces.archivedSessionIds)
      this.index.workspaces = workspaces.items
    } catch (error) {
      if (revision === this.revision) this.error = errorMessage(error)
    } finally {
      if (!this.api.closed && revision === this.revision) {
        this.fetching = this.refresh.disabled = false
        this.render()
      }
    }
  }

  render(): void {
    const results = groupSessions(this.index, this.search.value)
    const fragment = document.createDocumentFragment()
    if (this.error) fragment.append(element('p', 'error', '会话加载失败，' + this.error))
    if (!results.length && !this.error) {
      const empty = element('div', 'empty')
      if (this.fetching) empty.append(element('p', '', '正在同步会话…'))
      else if (this.search.value.trim()) {
        const clear = element('button', 'quiet', '清除搜索')
        clear.onclick = () => { this.search.value = ''; this.render(); this.search.focus() }
        empty.append(icon('search'), element('h2', '', '没有匹配的会话'), element('p', '', '试试会话标题或工作区名称'), clear)
      } else {
        const create = element('button', 'primary', '开始新对话')
        create.onclick = () => void this.showNew()
        empty.append(icon('chat'), element('h2', '', '还没有会话'), element('p', '', '新建对话后，消息会与电脑端同步。'), create)
      }
      fragment.append(empty)
    }
    for (const group of results) {
      const details = element('details', 'group')
      details.open = !!this.search.value || (this.openGroups.get(group.key) ?? group.key !== 'archive')
      details.ontoggle = () => {
        if (details.isConnected && !this.search.value) this.openGroups.set(group.key, details.open)
      }
      const summary = element('summary', '')
      summary.append(icon(group.key === 'archive' ? 'archive' : group.key === 'bot' ? 'model' : 'folder'),
        element('span', '', group.title), element('small', '', String(group.sessions.length)), icon('down'))
      const stack = element('div', 'session-group glass')
      for (const session of group.sessions) {
        const button = element('button', 'session-row')
        const title = sessionTitle(session)
        button.setAttribute('aria-current', String(session.sessionId === this.current))
        button.append(icon('chat'), element('span', 'session-title', title))
        if (this.waiting(session.sessionId)) button.append(element('small', 'waiting', '等你回应'))
        else if (session.running) button.append(element('small', 'live', '生成中'))
        else button.append(element('time', '', timeLabel(session.updatedAt)))
        button.onclick = () => this.open(session)
        stack.append(button)
      }
      details.append(summary, stack)
      fragment.append(details)
    }
    this.host.replaceChildren(fragment)
  }

  private async showNew(): Promise<void> {
    const revision = ++this.formRevision
    const select = $<HTMLSelectElement>('newsess-workspace')
    const status = $('newsess-status')
    const button = $<HTMLButtonElement>('btn-newsess-create')
    const panel = $('new-panel')
    showSheet(panel, '新对话')
    select.replaceChildren(new Option('默认目录', ''))
    status.textContent = '正在读取工作区…'
    select.disabled = button.disabled = true
    const active = this.get(this.current)
    const workspaces: Workspace[] = []
    try {
      const [snapshot, roots] = await Promise.all([
        this.api.rpc('workspace.list'),
        this.api.presetRoots().catch(() => []),
      ])
      if (revision !== this.formRevision || this.api.closed) return
      const known = new Set(snapshot.items.map(item => groupKey(item.path)))
      workspaces.push(...snapshot.items, ...roots.filter(item => !known.has(groupKey(item.path))))
      this.index.workspaces = workspaces
      for (const [i, ws] of workspaces.entries()) {
        const label = (ws.workspaceId ? '' : '预设 · ') + workspaceName(ws)
        select.append(new Option(label, String(i)))
        if (active && (ws.sessionIds?.includes(active.sessionId) || groupKey(active.cwd) === groupKey(ws.path))) {
          select.value = String(i)
        }
      }
      const describe = () => {
        status.textContent = select.value === '' ? '使用电脑端的默认工作目录' : workspaces[Number(select.value)].path
      }
      select.onchange = describe
      describe()
    } catch (error) {
      if (revision !== this.formRevision || this.api.closed) return
      status.textContent = '未能读取工作区，仅可使用默认目录。' + errorMessage(error)
    }
    select.disabled = button.disabled = false
    button.onclick = async () => {
      const ws = select.value === '' ? undefined : workspaces[Number(select.value)]
      const payload = ws?.workspaceId ? { workspaceId: ws.workspaceId } : ws ? { cwd: ws.path } : {}
      select.disabled = button.disabled = true
      try {
        const { sessionId } = await this.api.rpc('session.create', payload)
        if (!sessionId) throw new Error('未返回会话编号')
        if (this.api.closed) return
        const session = { sessionId, cwd: ws?.path, updatedAt: Date.now() }
        this.index.items.unshift(session)
        if (revision !== this.formRevision || panel.hidden || !$<HTMLDialogElement>('sheet').open) return
        closeSheet()
        this.search.value = ''
        this.open(session)
      } catch (error) {
        if (!this.api.closed) toast('新建失败，' + errorMessage(error), true)
      } finally {
        if (revision === this.formRevision && !this.api.closed) select.disabled = button.disabled = false
      }
    }
  }
}
