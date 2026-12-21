/** 手机会话入口。每次成功认证创建一套会话与事件状态，断开后整体释放。 */
import { type Frame, type Gateway, type SessionEvent } from './api'
import { Conversation } from './chat'
import { watchEvents, type LinkState } from './events'
import { SessionList } from './list'
import { initPairing } from './pairing'
import { Requests } from './requests'
import { sessionTitle, type Catalog, type Session } from './sessions'
import { $, closeSheet, element, errorMessage, icon, isRecord, showSheet, toast } from './util'
import { initAppearance } from './wallpaper'

const main = $('view-main')
const pairing = $('view-connect')
const input = $<HTMLTextAreaElement>('chat-input')
const send = $<HTMLButtonElement>('btn-chat-send')
const steer = $<HTMLButtonElement>('btn-chat-steer')
const stop = $<HTMLButtonElement>('btn-chat-stop')
const model = $<HTMLButtonElement>('btn-chat-model')
const sheet = $<HTMLDialogElement>('sheet')
const appearance = initAppearance()
const linkLabels = { connecting: '连接中…', online: '已连接', upstream: '电脑已连接，服务未就绪', retrying: '手机重连中…', denied: '请重新配对' }

function resizeInput(): void {
  input.style.height = 'auto'
  input.style.height = input.scrollHeight + 'px'
}

function init(api: Gateway, catalog: Catalog): void {
  let chat: Conversation | undefined
  let link: LinkState = 'connecting'
  let synced = false
  let connection = 0
  const drafts = new Map<string, string>()
  const requests = new Requests(api, () => {
    list.render()
    updateChat()
    chat?.scroll()
  })
  const list = new SessionList(api, open, id => requests.waiting(id))
  main.hidden = false
  pairing.hidden = true
  $('set-server').textContent = api.server
  const listOnly = (): void => {
    main.classList.remove('in-chat')
    list.render()
  }

  function updateSend(): void {
    send.disabled = steer.disabled = !chat || link !== 'online' || chat.loading || chat.syncFailed || chat.sending || !input.value.trim()
  }

  function updateChat(): void {
    const online = link === 'online'
    $('link-state').textContent = link === 'upstream' ? '服务未就绪' : linkLabels[link]
    for (const id of ['btn-new-session', 'btn-empty-new', 'btn-more']) $<HTMLButtonElement>(id).disabled = !online
    main.dataset.link = link
    const status = $('chat-status')
    status.textContent = linkLabels[link]
    $('btn-more').hidden = $('composer-area').hidden = !chat
    const empty = $('chat-empty')
    empty.hidden = !!($('messages').childElementCount || $('interactions').childElementCount)
    $('btn-empty-new').hidden = !!chat
    if (!chat) {
      $('chat-title').textContent = 'DSH Remote'
      empty.querySelector('h2')!.textContent = '从一句话开始'
      empty.querySelector('p')!.textContent = '选择一个会话，或在工作区里新建对话。'
      return
    }
    const id = chat.session.sessionId
    const waiting = requests.waiting(id)
    const running = chat.running || waiting
    $('chat-title').textContent = sessionTitle(chat.session)
    const activity = chat.loading ? '同步中…' : chat.syncFailed ? '历史未同步' : waiting ? '等你回应' : chat.stopping ? '停止中…' : running ? '生成中…' : ''
    if (online && activity) status.textContent = activity
    empty.querySelector('h2')!.textContent = chat.loading ? '正在同步会话…' : '想聊点什么？'
    empty.querySelector('p')!.textContent = chat.loading ? '' : '输入第一条消息，开始这次对话。'
    const selection = chat.model ?? catalog.default
    const group = catalog.groups.find(group => group.id === selection?.provider)
    const name = group?.models.find(item => item.id === selection?.model)?.name
    const label = name || selection?.model || '选择模型'
    const prefix = group?.name && label.startsWith(group.name + ' ') ? group.name + ' ' : ''
    const caption = model.querySelector('span')!
    if (caption.textContent !== label) {
      caption.replaceChildren(element('span', 'provider-prefix', prefix), label.slice(prefix.length))
    }
    model.title = label
    model.setAttribute('aria-label', '切换模型，当前为' + label)
    $('composer').classList.toggle('running', running)
    model.disabled = !online || chat.loading
    updateSend()
    stop.disabled = !online || chat.stopping
    steer.hidden = stop.hidden = !running
    const hint = running ? '排队发送' : '发送'
    send.setAttribute('aria-label', hint)
    send.title = hint
    input.placeholder = running ? '继续发送，或插入新指令…' : '发送消息…'
  }

  function open(session: Session): void {
    if (chat) {
      if (input.value) drafts.set(chat.session.sessionId, input.value)
      else drafts.delete(chat.session.sessionId)
      chat.dispose()
    }
    if (!main.classList.contains('in-chat') && window.matchMedia('(max-width: 849px)').matches) {
      history.pushState({ chat: true }, '')
    }
    main.classList.add('in-chat')
    input.value = drafts.get(session.sessionId) ?? ''
    requests.show(session.sessionId)
    list.select(session.sessionId)
    chat = new Conversation(api, session, updateChat)
    void chat.load()
    resizeInput()
  }

  function receive(frame: Frame): void {
    const id = frame.payload.sessionId
    if (frame.method !== 'session/event') {
      requests.receive(frame)
      return
    }
    const raw = frame.payload.event
    if (!isRecord(raw) || typeof raw.type !== 'string') return
    const event = raw as unknown as SessionEvent
    if (chat?.session.sessionId === id) chat.receive(event)
    if (!['turn/start', 'turn/end', 'session/title', 'user/message'].includes(event.type)) return
    const session = list.get(id)
    if (!session) { void list.load(); return }
    if (event.type === 'turn/start' || event.type === 'turn/end') session.running = event.type === 'turn/start'
    if (event.type === 'session/title' && typeof event.data?.title === 'string') {
      session.title = event.data.title
      if (session.projections?.values) session.projections.values.title = session.title
    }
    session.blank = false
    session.updatedAt = Date.now()
    list.render()
    updateChat()
  }

  const events = watchEvents(api, next => {
    link = next
    const id = ++connection
    if (next === 'online') {
      // 只重读状态，绝不重发未确认的消息或审批。网关会重放当前连接中仍有效的请求。
      void chat?.load()
      void list.load(true)
      if (synced) {
        void api.rpc('models.catalog').then(fresh => {
          if (api.closed || connection !== id) return
          catalog = fresh
          updateChat()
        }).catch(() => { /* 仍可在选模时主动刷新 */ })
      }
      synced = true
      void api.info().then(info => {
        if (api.closed || connection !== id) return
        list.setBots(info.chatSessionIds ?? [])
        appearance(api, info.wallpaperPosition)
      }).catch(() => { /* 保留通用背景 */ })
    } else {
      requests.clear()
      list.render()
      appearance()
      if (next === 'denied') toast('请在电脑端检查手机访问权限，并重新扫码', true)
    }
    $('interactions').inert = next !== 'online'
    updateChat()
  }, receive)

  async function prompt(mode: 'queue' | 'steer'): Promise<void> {
    const current = chat
    const draft = input.value
    if (!current || !draft.trim() || send.disabled) return
    const id = current.session.sessionId
    current.sending = true
    const wasRunning = current.running
    current.running = true
    updateChat()
    try {
      const result = await api.rpc('session.prompt', {
        sessionId: id, mode, content: [{ type: 'text', text: draft.trim() }],
      })
      if (result?.accepted === false) throw new Error('消息未被接受')
      if (api.closed) return
      if (chat?.session.sessionId === id && input.value === draft) {
        input.value = ''
        resizeInput()
      }
      if (drafts.get(id) === draft) drafts.delete(id)
      if (wasRunning) toast(mode === 'steer' ? '指令已插入' : '消息已排队')
    } catch (error) {
      current.running = wasRunning
      if (!api.closed) toast('发送失败或结果未确认，请先核对历史再重试。' + errorMessage(error), true)
    } finally {
      current.sending = false
      if (!api.closed) updateChat()
    }
  }

  $('composer').onsubmit = event => { event.preventDefault(); void prompt('queue') }
  input.oninput = () => { resizeInput(); updateSend() }
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && !event.shiftKey &&
        (event.ctrlKey || event.metaKey || window.matchMedia('(pointer: fine)').matches)) {
      event.preventDefault()
      void prompt('queue')
    }
  }
  steer.onclick = () => void prompt('steer')
  stop.onclick = async () => {
    const current = chat
    if (!current) return
    current.stopping = true
    updateChat()
    try {
      await api.rpc('session.cancel', { sessionId: current.session.sessionId })
      if (chat === current) toast('已请求停止')
    } catch (error) {
      if (chat === current) toast('停止失败，' + errorMessage(error), true)
    } finally {
      current.stopping = false
      if (!api.closed) updateChat()
    }
  }

  model.onclick = async () => {
    const current = chat
    if (!current) return
    const panel = $('model-list')
    showSheet(panel, '切换模型')
    panel.replaceChildren(element('p', 'muted', '正在读取模型…'))
    try {
      const fresh = await api.rpc('models.catalog')
      if (chat !== current || api.closed) return
      catalog = fresh
      const selected = current.model ?? catalog.default
      panel.replaceChildren()
      for (const group of catalog.groups) {
        if (!group.models.length) continue
        panel.append(element('h3', '', group.name || group.id))
        for (const item of group.models) {
          const button = element('button', 'choice')
          const label = element('span', '', item.name || item.id)
          if (item.name && item.name !== item.id) label.append(element('small', '', item.id))
          button.append(label)
          const match = group.id === selected?.provider && item.id === selected.model
          button.setAttribute('aria-pressed', String(match))
          if (match) button.append(icon('check'))
          button.onclick = async () => {
            const options = panel.querySelectorAll('button')
            options.forEach(option => { option.disabled = true })
            try {
              const result = await api.rpc('session.selectModel', {
                sessionId: current.session.sessionId, provider: group.id, model: item.id,
              })
              if (api.closed || chat !== current) return
              current.model = result.selected
              if (!panel.hidden) closeSheet()
              updateChat()
              toast('已切换到 ' + (item.name || item.id))
            } catch (error) {
              if (!api.closed) toast(errorMessage(error), true)
            } finally {
              options.forEach(option => { option.disabled = false })
            }
          }
          panel.append(button)
        }
      }
      if (!panel.childElementCount) panel.append(element('p', 'muted', '请先在电脑端「设置 → 模型」添加模型。'))
    } catch (error) {
      if (!api.closed) panel.replaceChildren(element('p', 'error', errorMessage(error)))
    }
  }

  const archive = $<HTMLButtonElement>('btn-archive')
  const download = $<HTMLButtonElement>('btn-chat-export')
  $('btn-more').onclick = () => {
    if (!chat) return
    archive.querySelector('span')!.textContent = list.isArchived(chat.session.sessionId) ? '恢复到会话列表' : '归档会话'
    showSheet($('more-panel'), '会话选项')
  }
  archive.onclick = async () => {
    if (!chat) return
    archive.disabled = true
    try {
      const archived = await list.toggleArchive(chat.session.sessionId)
      if (api.closed) return
      if (!$('more-panel').hidden) closeSheet()
      toast(archived ? '已移至「已归档」' : '已恢复到会话列表')
    } catch (error) {
      if (!api.closed) toast(errorMessage(error), true)
    } finally { archive.disabled = false }
  }
  download.onclick = async () => {
    if (!chat) return
    const id = chat.session.sessionId
    download.disabled = true
    try {
      const { markdown, truncated } = await api.export(id)
      if (api.closed) return
      const file = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
      const link = element('a', '')
      link.href = URL.createObjectURL(file)
      link.download = id.replace(/[^\w.-]/g, '_') + '.md'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      if (!$('more-panel').hidden) closeSheet()
      if (truncated) toast('导出不完整，请查看文件开头的说明', true)
    } catch (error) {
      if (!api.closed) toast('导出失败，' + errorMessage(error), true)
    } finally { download.disabled = false }
  }

  function disconnect(forget: boolean): void {
    closeSheet()
    events.stop()
    api.close()
    chat?.dispose()
    chat = undefined
    requests.clear()
    drafts.clear()
    appearance()
    window.onpopstate = null
    if (history.state?.chat) history.replaceState(null, '')
    input.value = ''
    $<HTMLInputElement>('session-search').value = ''
    $('workspace-list').replaceChildren()
    $('messages').replaceChildren()
    $('model-list').replaceChildren()
    $('newsess-workspace').replaceChildren()
    $('toast-host').replaceChildren()
    $('chat-title').textContent = ''
    main.classList.remove('in-chat')
    main.hidden = true
    pairing.hidden = false
    resetPairing(forget)
  }

  $('btn-menu').onclick = () => { if (history.state?.chat) history.back(); else listOnly() }
  window.onpopstate = () => {
    if (sheet.open) closeSheet()
    if (history.state?.chat && chat) main.classList.add('in-chat')
    else listOnly()
  }
  $('btn-open-settings').onclick = $('link-state').onclick = $('chat-status').onclick = () => {
    showSheet($('settings-panel'), '连接与外观')
  }
  $('btn-reconnect').onclick = () => { closeSheet(); events.retry() }
  $('btn-disconnect').onclick = () => disconnect(false)
  $('btn-forget').onclick = () => disconnect(true)
}

const resetPairing = initPairing(init)
$('btn-sheet-close').onclick = closeSheet
sheet.onclick = event => {
  if (event.target !== sheet) return
  const rect = sheet.getBoundingClientRect()
  if (event.clientY < rect.top || event.clientY > rect.bottom || event.clientX < rect.left || event.clientX > rect.right) closeSheet()
}

// iOS 的键盘只收缩可视视口。缩放时不锁尺寸，保留原生放大阅读。
const viewport = window.visualViewport
if (viewport) {
  const resize = () => {
    if (viewport.scale !== 1) return
    document.documentElement.style.setProperty('--viewport-height', viewport.height + 'px')
    resizeInput()
  }
  viewport.addEventListener('resize', resize)
  resize()
}
if ('serviceWorker' in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register('./sw.js').catch(() => { /* 未信任自签证书时降级为在线页面。 */ })
}
