/**
 * 主窗口逻辑:状态轮询、模型切换、桌面设置抽屉、日志。
 * 经典脚本(无 import/export),整体包在 IIFE 中避免全局命名冲突。
 */

(() => {

function $id(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (el === null) throw new Error(`missing element #${id}`)
  return el
}

function input(id: string): HTMLInputElement { return $id(id) as HTMLInputElement }
function select(id: string): HTMLSelectElement { return $id(id) as HTMLSelectElement }

function toast(message: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
  const host = document.getElementById('toast-host')
  if (host === null) return
  const el = document.createElement('div')
  el.className = `toast toast-${kind}`
  el.textContent = message
  host.appendChild(el)
  setTimeout(() => {
    el.classList.add('toast-hide')
    setTimeout(() => el.remove(), 300)
  }, 3600)
}

const API = window.dshDesktop

interface HarnessConfigView {
  command: string
  repairCommand?: string
  autoStart: boolean
  restartOnCrash: boolean
  stopOnQuit: boolean
  dshHome: string | null
  cwd: string | null
}

const STATE_LABEL: Record<string, string> = {
  idle: '未启动', running: '运行中',
  starting: '启动中…', stopping: '停止中…', stopped: '已停止', error: '错误',
}

let viewInstance = ''
let modelsInstance = ''
let modelsRetryAt = 0
let drawerReturnFocus: HTMLElement | null = null
let settingsRequest = 0
let webviewWallpaperKey: string | null = null
let webviewReloadTimer: ReturnType<typeof setTimeout> | null = null
let webviewFailStreak = 0

/** 重试前重新核对当前进程的登录 URL，切源或重启后不可重载上个进程的地址。 */
function scheduleWebviewRetry(): void {
  if (!viewInstance || webviewReloadTimer !== null || webviewFailStreak >= 12) return
  const key = viewInstance
  webviewReloadTimer = setTimeout(() => {
    webviewReloadTimer = null
    if (key !== viewInstance) return
    webviewFailStreak += 1
    void API.harness.webUiUrl().then((url) => {
      const view = harnessView()
      if (key === viewInstance && url && view.src === url) return view.loadURL(url)
    }).catch(() => {})
  }, 2000)
}

function harnessView(): WebviewElement {
  return document.getElementById('harness-view') as unknown as WebviewElement
}

/** 把主窗口壁纸注入内嵌 harness Web UI 背景,让对话页也透出壁纸。 */
async function syncWebviewWallpaper(maskOverride?: number): Promise<void> {
  const view = harnessView()
  const remove = async (): Promise<void> => {
    if (webviewWallpaperKey !== null) {
      try {
        await view.removeInsertedCSS(webviewWallpaperKey)
      } catch {
        /* 页面可能已重建,忽略。 */
      }
      webviewWallpaperKey = null
    }
  }
  try {
    if (!document.body.classList.contains('has-wallpaper')) {
      await remove()
      return
    }
    const { dataUrl, position } = await API.appearance.wallpaperData('window')
    if (dataUrl === null) {
      await remove()
      return
    }
    // 遮罩强度跟随设置(此前硬编码 0.55,导致对话页壁纸明显比顶栏暗)。
    let mask = maskOverride
    if (mask === undefined) {
      try {
        mask = (await API.appearance.getConfig()).mask
      } catch {
        mask = 0.3
      }
    }
    // 注入前用 canvas 压缩到最长边 1600 的 JPEG:插页样式表里的 data URL 过大
    // 会被 Chromium 丢弃(仅 CSS 变量/样式存在该限制,img.src 没有)。
    const compressed = await compressImageDataUrl(dataUrl, 1600, 0.82)
    if (compressed === null) {
      await remove()
      return
    }
    await remove()
    // fork 构建的 CSS Modules 类名带 hash 后缀,必须用子串选择器;暗化蒙版
    // 保证壁纸全亮时正文仍可读(与主窗口 mask 同值)。
    const css = `html { background-image: url("${compressed}") !important; background-size: cover !important; ` +
      `background-position: ${position.x * 100}% ${position.y * 100}% !important; ` +
      `background-repeat: no-repeat !important; } ` +
      `html::before { content: ''; position: fixed; inset: 0; background: rgba(4, 6, 11, ${mask}); z-index: 0; pointer-events: none; } ` +
      // 限制在正文内，避免给挂在 body 下的官方设置对话框和浮层强制去底色。
      `#root, html, body, #root :is([class*="_frame"], [class*="_root"], [class*="_sidebarCol"], [class*="_panel"], [class*="_area"], [class*="_body"]) { background-color: transparent !important; }`
    webviewWallpaperKey = await view.insertCSS(css)
  } catch (error) {
    console.error('[wallpaper] 内嵌页面注入失败:', error)
  }
}

/** 用 canvas 缩放压缩图片 data URL(最长边限制 + JPEG 质量)。 */
function compressImageDataUrl(dataUrl: string, maxEdge: number, quality: number): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight))
        const width = Math.max(1, Math.round(img.naturalWidth * scale))
        const height = Math.max(1, Math.round(img.naturalHeight * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (ctx === null) {
          resolve(null)
          return
        }
        ctx.drawImage(img, 0, 0, width, height)
        resolve(canvas.toDataURL('image/jpeg', quality))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

async function refreshStatus(): Promise<void> {
  let status: HarnessStatus
  try {
    status = await API.harness.getStatus()
  } catch {
    return
  }
  const running = status.state === 'running'
  const busy = status.state === 'starting' || status.state === 'stopping'
  $id('main-address').textContent = [STATE_LABEL[status.state], status.baseUrl].filter(Boolean).join(' · ')
  const restart = $id('btn-restart') as HTMLButtonElement
  restart.textContent = running ? '重启服务' : '启动服务'
  restart.disabled = busy
  $id('btn-open-webui').toggleAttribute('disabled', !running)
  // 桌面宠物:连接/运行状态驱动动画节奏。
  petBusy = status.state === 'running'
  const view = harnessView()
  const modelSelect = select('model-select')
  // 官方设置保存供应商、密钥或默认模型时刷新顶栏，不重载会话页。
  const instance = status.state === 'running' ? [status.pid, status.baseUrl, status.modelsRevision].join('|') : ''
  if (!instance) {
    modelsInstance = ''
    modelSelect.disabled = true
    modelSelect.hidden = false
    $id('btn-configure-model').hidden = true
  } else if (instance !== modelsInstance || (modelSelect.disabled && Date.now() >= modelsRetryAt)) {
    modelsInstance = instance
    modelSelect.disabled = true
    void loadModels()
  }

  if (running && status.baseUrl) {
    const key = [status.pid, status.baseUrl].join('|')
    if (key !== viewInstance) {
      const url = await API.harness.webUiUrl().catch(() => null)
      if (!url || new URL(url).origin !== status.baseUrl) return
      viewInstance = key
      if (webviewReloadTimer !== null) clearTimeout(webviewReloadTimer)
      webviewReloadTimer = null
      webviewFailStreak = 0
      view.src = url
    } else {
      try {
        const current = view.getURL()
        if (current && new URL(current).origin !== status.baseUrl) scheduleWebviewRetry()
      } catch { /* webview 还没有完成首次导航 */ }
    }
  } else if (viewInstance !== '') {
    viewInstance = ''
    if (webviewReloadTimer !== null) clearTimeout(webviewReloadTimer)
    webviewReloadTimer = null
    view.src = 'about:blank'
  }
  if (!running) {
    $id('view-title').textContent = 'Harness ' + STATE_LABEL[status.state]
    $id('view-error-text').textContent = status.error ?? ''
    $id('btn-retry').textContent = '启动服务'
    $id('btn-retry').hidden = busy
    $id('view-error').classList.remove('hidden')
  }
}

async function loadModels(): Promise<void> {
  const instance = modelsInstance
  if (!instance) return
  modelsRetryAt = Infinity
  let result: ModelsListResult
  try {
    result = await API.models.list()
  } catch (error) {
    if (instance !== modelsInstance) return
    toast(`读取模型失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    return
  } finally {
    // 空目录可能在内嵌页面配置后变为可用，无需每次刷新状态都读取目录。
    if (instance === modelsInstance) modelsRetryAt = Date.now() + 30000
  }
  if (instance !== modelsInstance) return
  const modelSelect = select('model-select')
  const previous = modelSelect.value
  modelSelect.replaceChildren()
  const empty = !result.groups.some(group => group.models.length > 0)
  modelSelect.hidden = empty
  $id('btn-configure-model').hidden = !empty
  if (empty) {
    modelSelect.disabled = true
    return
  }
  modelSelect.disabled = false
  for (const group of result.groups) {
    const optgroup = document.createElement('optgroup')
    optgroup.label = group.name ?? group.id
    for (const model of group.models) {
      const option = document.createElement('option')
      option.value = `${group.id}|${model.id}`
      option.textContent = model.name ?? model.id
      optgroup.appendChild(option)
    }
    modelSelect.appendChild(optgroup)
  }
  if (result.selected !== null) {
    const selectedValue = `${result.selected.provider}|${result.selected.model}`
    if (Array.from(modelSelect.options).some((option) => option.value === selectedValue)) {
      modelSelect.value = selectedValue
    }
  } else if (previous !== '' && Array.from(modelSelect.options).some((option) => option.value === previous)) {
    modelSelect.value = previous
  }
}

async function applyModelSelection(): Promise<void> {
  const value = select('model-select').value
  if (value === '') return
  const [provider, model] = value.split('|')
  try {
    await API.models.setDefault(provider, model)
    toast(`默认模型已切换:${provider} / ${model}`, 'ok')
  } catch (error) {
    toast(`切换失败:${error instanceof Error ? error.message : String(error)}`, 'error')
  }
}

// ---- 设置抽屉 ----

async function loadNotificationConfig(): Promise<void> {
  try {
    const config = await API.notifications.getConfig()
    input('notify-enabled').checked = config.enabled
    input('notify-approval').checked = config.approval
    input('notify-question').checked = config.question
    input('notify-task-done').checked = config.taskDone
    input('notify-task-fail').checked = config.taskFail
    input('notify-update').checked = config.update === true
    input('notify-quiet').checked = config.quietHoursEnabled
    input('notify-quiet-start').value = String(config.quietStart)
    input('notify-quiet-end').value = String(config.quietEnd)
    input('notify-urgent-bypass').checked = config.urgentBypassQuiet
  } catch {
    toast('读取通知设置失败，请重新打开设置。', 'error')
  }
}

async function saveNotificationConfig(patch: object): Promise<void> {
  try {
    await API.notifications.setConfig(patch)
  } catch {
    toast('通知设置未保存，请检查数据目录是否可写。', 'error')
    await loadNotificationConfig()
  }
}

/** 文件选择器:把选中的第一个目录填入输入框(取消/失败时保留原值)。 */
async function pickDirectoryInto(inputId: string): Promise<string | null> {
  try {
    const dirs = await API.dialog.pickDirectories()
    if (dirs.length === 0) return null
    const path = dirs[0]
    input(inputId).value = path
    return path
  } catch (error) {
    toast(`选择文件夹失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    return null
  }
}

// 设置和空模型入口复用官方对话框。Web UI 未加载或没有插件时仍能管理本地服务。
function showSettings(target: 'desktop' | 'models'): void {
  const view = harnessView()
  const fallback = (): void => {
    if (target === 'desktop') openDrawer()
    else if (viewInstance) {
      toast('请在会话页打开「设置 → 模型」配置供应商和 API Key')
    } else {
      openDrawer('harness')
      toast('请先启动 Harness 服务，再到会话页的「设置 → 模型」配置模型')
    }
  }
  if (!viewInstance) return fallback()
  const request = ++settingsRequest
  const instance = viewInstance
  const finish = (handled: boolean): void => {
    clearTimeout(timer)
    view.removeEventListener('ipc-message', onReply)
    if (request !== settingsRequest || drawerReturnFocus) return
    settingsRequest++
    if (!handled || viewInstance !== instance) return fallback()
    view.focus()
  }
  const onReply = (event: Event): void => {
    const { channel, args } = event as Event & { channel: string; args: unknown[] }
    if (channel === 'desktop-settings:navigated' && args[0] === request) finish(args[1] === true)
  }
  // 未注册插件的 preload 会直接返回 false。仅在 guest 卡住或重载时等待超时。
  const timer = setTimeout(() => finish(false), 2500)
  view.addEventListener('ipc-message', onReply)
  try {
    void view.send('desktop-settings:navigate', target, request).catch(() => finish(false))
  } catch { finish(false) }
}

function applyDrawerGroup(group: string, only?: string): void {
  logDetails().open = false
  const loaders: Record<string, Array<() => Promise<void>>> = {
    notifications: [loadNotificationConfig], usage: [loadUsageConfig],
    harness: [loadHarnessConfig], updates: [loadUpdateInfo],
    remote: [loadRemoteConfig], qq: [loadQQConfig], telegram: [loadTelegramConfig],
    webhook: [refreshWebhookEndpoint], wallpaper: [loadAppearance, loadWallpaperPacks],
    screensaver: [loadScreensaverConfig, loadRegistered],
  }
  // 深链只显示并加载目标面板，打开壁纸等设置时不读取其它面板的凭据。
  document.querySelectorAll<HTMLElement>('#drawer > .panel').forEach((panel) => {
    const key = panel.dataset.desktopPanel ?? ''
    const visible = only ? only === key : panel.dataset.drawerGroup === group
    panel.classList.toggle('drawer-panel-hidden', !visible)
    if (!visible) return
    for (const load of loaders[key] ?? []) void load()
  })
  $id('drawer-nav').classList.toggle('hidden', Boolean(only))
  document.querySelectorAll<HTMLButtonElement>('.drawer-tab').forEach((button) => {
    button.classList.toggle('active', button.dataset.drawerGroup === group)
  })
  $id('drawer').scrollTop = 0
}

function bindDrawerNavigation(): void {
  document.querySelectorAll<HTMLButtonElement>('.drawer-tab').forEach((button) => {
    button.addEventListener('click', () => applyDrawerGroup(button.dataset.drawerGroup ?? 'general'))
  })
  API.onDesktopPanel(panel => openDrawer(panel, true))
  $id('drawer-mask').addEventListener('click', closeDrawer)
  // Esc 关闭抽屉/弹层。
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    if (!$id('wall-editor').classList.contains('hidden')) { closeWallpaperEditor(); return }
    if (!$id('qq-gate').classList.contains('hidden')) { $id('qq-gate').classList.add('hidden'); return }
    if (!$id('drawer').classList.contains('hidden')) closeDrawer()
  })
}

function openDrawer(panel?: string, fromSettings = false): void {
  if (drawerReturnFocus) return
  const current = panel
    ? Array.from(document.querySelectorAll<HTMLElement>('#drawer > .panel')).find(el => el.dataset.desktopPanel === panel)
    : document.querySelector<HTMLElement>('.drawer-tab.active')
  if (!current?.dataset.drawerGroup) return
  drawerReturnFocus = fromSettings ? harnessView() : $id('btn-drawer')
  $id('topbar').inert = true
  $id('content').inert = true
  $id('drawer-mask').classList.remove('hidden')
  $id('drawer').classList.remove('hidden')
  applyDrawerGroup(current.dataset.drawerGroup, panel)
  const close = $id('btn-drawer-close')
  close.textContent = fromSettings ? '← 返回' : '✕'
  close.setAttribute('aria-label', fromSettings ? '返回桌面端设置' : '关闭桌面端设置')
  close.focus()
}

function closeDrawer(): void {
  logDetails().open = false
  clearTgBindTimer()
  $id('drawer').classList.add('hidden')
  $id('drawer-mask').classList.add('hidden')
  $id('topbar').inert = false
  $id('content').inert = false
  drawerReturnFocus?.focus()
  drawerReturnFocus = null
  // 失焦窗口或键盘导航可能不触发 guest 的 focus。只通知刷新，状态仍由受限桥读取。
  if (viewInstance) void harnessView().send('desktop-settings:refresh').catch(() => {})
}

async function loadHarnessConfig(): Promise<void> {
  try {
    const config = await API.harness.getConfig() as HarnessConfigView
    input('cfg-command').value = config.repairCommand ?? config.command
    input('cfg-autostart').checked = config.autoStart
    $id('cfg-status').textContent = config.repairCommand === undefined ? '' : '启动命令无效，已暂停自动启动。请修复或选择官方模板。'
    input('cfg-dshhome').value = config.dshHome ?? ''
    input('cfg-cwd').value = config.cwd ?? ''
  } catch (error) {
    toast(`读取服务配置失败:${String(error)}`, 'error')
  }
}

const OFFICIAL_HARNESS_CMD = 'npx --yes @deepseek-ai/dsh@0.3.0-rc.4 web --port 0 --no-open'

/** 命令模板选择:锁定的官方版本 / 本机仓库,选中即填入命令框;手动输入时回到「自定义」。 */
function initCommandTemplate(selectId: string, inputId: string): void {
  const templateSelect = $id(selectId) as HTMLSelectElement
  const commandInput = input(inputId)
  templateSelect.addEventListener('change', () => {
    const value = templateSelect.value
    if (value === '') return
    if (value === 'official') {
      commandInput.value = OFFICIAL_HARNESS_CMD
    }
    // 与手动修改命令一样触发保存。
    commandInput.dispatchEvent(new Event('change', { bubbles: true }))
  })
  commandInput.addEventListener('input', () => { if (templateSelect.value !== '') templateSelect.value = '' })
}

let harnessSaveId = 0
async function saveHarnessConfig(): Promise<void> {
  const id = ++harnessSaveId
  const status = $id('cfg-status')
  status.textContent = '正在保存…'
  try {
    const patch = {
      command: input('cfg-command').value.trim(),
      autoStart: input('cfg-autostart').checked,
      dshHome: input('cfg-dshhome').value.trim() || null,
      cwd: input('cfg-cwd').value.trim() || null,
    }
    await API.harness.setConfig(patch)
    if (id === harnessSaveId) status.textContent = '服务配置已保存'
  } catch (error) {
    if (id !== harnessSaveId) return
    status.textContent = '未保存，仍使用上次配置。' + String(error)
    toast('服务配置未保存，请检查启动命令和数据目录。', 'error')
  }
}

async function loadScreensaverConfig(): Promise<void> {
  try {
    const config = await API.screensaver.getConfig()
    input('ss-enabled').checked = config.enabled
    input('ss-idle').value = String(config.idleMinutes)
  } catch (error) {
    toast(`读取屏保配置失败:${String(error)}`, 'error')
  }
}

async function saveScreensaverConfig(patch: object): Promise<void> {
  try {
    await API.screensaver.setConfig(patch)
  } catch {
    toast('屏保设置未保存，请检查数据目录是否可写。', 'error')
    await loadScreensaverConfig()
  }
}

async function loadRegistered(): Promise<void> {
  try {
    const registered = await API.screensaver.systemRegistered()
    $id('ss-registered').textContent = registered ? '✓ 已注册为系统屏保' : ''
  } catch {
    // 忽略
  }
}

function logDetails(): HTMLDetailsElement {
  return $id('harness-logs') as HTMLDetailsElement
}

async function refreshLogs(): Promise<void> {
  try {
    const logs = await API.harness.getLogs()
    $id('log-view').textContent = logs.join('\n') || '暂无日志'
    $id('log-view').scrollTop = $id('log-view').scrollHeight
  } catch {
    $id('log-view').textContent = '读取日志失败，请重试。'
  }
}

// ---- 外观:壁纸 ----

type WallpaperKind = 'window' | 'phone' | 'screensaver'

const KIND_NAME: Record<WallpaperKind, string> = {
  window: '主窗口',
  phone: '手机端',
  screensaver: '屏保',
}

/** 各端目标画面比例(裁剪/布设预览用)。 */
const TARGET_ASPECT: Record<WallpaperKind, number> = {
  window: 1280 / 800,
  phone: 9 / 16,
  screensaver: 16 / 9,
}

interface CropRect { x: number; y: number; w: number; h: number }

interface WallpaperEditorState {
  kind: WallpaperKind
  img: HTMLImageElement
  /** 当前裁剪比例(null = 自由)。 */
  ratio: number | null
  /** 滤镜效果:none 原图 / beads 拼豆像素。 */
  effect: 'none' | 'beads'
  crop: CropRect
  position: { x: number; y: number }
  outputMime: string
  display: { scale: number; ox: number; oy: number }
  preview: { pw: number; ph: number; dw: number; dh: number } | null
  drag: {
    mode: 'move' | 'resize' | 'place'
    handle: 'nw' | 'ne' | 'sw' | 'se'
    startX: number
    startY: number
    startCrop: CropRect
    startPos: { x: number; y: number }
  } | null
}

let editorState: WallpaperEditorState | null = null

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

async function applyWindowWallpaper(config: AppearanceConfigView): Promise<void> {
  const body = document.body
  const bg = document.getElementById('wallpaper-bg') as HTMLImageElement | null
  const windowSpec = config.window
  if (windowSpec.path !== null) {
    // data URL 通道:大图经 img.src 承载(chromium 会丢弃 CSS 变量/内联样式中
    // 超过 ~800KB 的 data URL,这里是此前主窗口壁纸黑底的原因)。
    try {
      const { dataUrl, position } = await API.appearance.wallpaperData('window')
      if (bg !== null && dataUrl !== null) {
        bg.src = dataUrl
        bg.style.objectPosition = `${position.x * 100}% ${position.y * 100}%`
        bg.hidden = false
      } else if (bg !== null) {
        bg.hidden = true
      }
      body.style.setProperty('--wallpaper-position', `${position.x * 100}% ${position.y * 100}%`)
    } catch {
      body.style.setProperty('--wallpaper-position', `${windowSpec.position.x * 100}% ${windowSpec.position.y * 100}%`)
    }
    body.style.setProperty('--wallpaper-mask', String(config.mask))
    body.classList.add('has-wallpaper')
    $id('wall-window-name').textContent = windowSpec.path.split(/[\\/]/).pop() ?? ''
  } else {
    body.classList.remove('has-wallpaper')
    if (bg !== null) bg.hidden = true
    body.style.removeProperty('--wallpaper-position')
    $id('wall-window-name').textContent = '默认深色'
  }
  $id('wall-phone-name').textContent = config.phone.path === null ? '默认深色' : (config.phone.path.split(/[\\/]/).pop() ?? '')
  $id('wall-screensaver-name').textContent =
    config.screensaver.path === null ? '默认深色' : (config.screensaver.path.split(/[\\/]/).pop() ?? '')
  input('wall-mask').value = String(config.mask)
  void syncWebviewWallpaper(config.mask)
}

async function loadAppearance(): Promise<void> {
  try {
    await applyWindowWallpaper(await API.appearance.getConfig())
  } catch (error) {
    toast(`读取外观配置失败:${String(error)}`, 'error')
  }
}

/** 加载内置壁纸包按钮。 */
async function loadWallpaperPacks(): Promise<void> {
  const host = $id('wallpaper-packs')
  try {
    const packs = await API.appearance.listPacks()
    host.innerHTML = ''
    if (packs.length === 0) {
      host.innerHTML = '<span class="hint">(无内置壁纸包)</span>'
      return
    }
    for (const pack of packs) {
      const btn = document.createElement('button')
      btn.className = 'btn btn-sm'
      btn.textContent = pack.id
      btn.title = '一键应用到主窗口 / 手机端 / 屏保'
      btn.addEventListener('click', () => {
        void API.appearance.applyPack(pack.id).then(async () => {
          await loadAppearance()
          toast(`壁纸包「${pack.id}」已应用到三端`, 'ok')
        }).catch((error: unknown) => {
          toast(`应用失败:${error instanceof Error ? error.message : String(error)}`, 'error')
        })
      })
      host.appendChild(btn)
    }
  } catch (error) {
    host.innerHTML = `<span class="hint">加载失败:${String(error)}</span>`
  }
}

async function pickWallpaper(kind: WallpaperKind): Promise<void> {
  try {
    const result = await API.appearance.pickSource(kind)
    if (result !== null) openWallpaperEditor(kind, result.path)
  } catch (error) {
    toast(`选择壁纸失败:${error instanceof Error ? error.message : String(error)}`, 'error')
  }
}

async function clearWallpaper(kind: WallpaperKind): Promise<void> {
  try {
    await API.appearance.clear(kind)
    await loadAppearance()
  } catch (error) {
    toast(`清除壁纸失败:${String(error)}`, 'error')
  }
}

// ---- 壁纸编辑器:裁剪 + 布设区域 ----

function openWallpaperEditor(kind: WallpaperKind, sourcePath: string): void {
  const img = new Image()
  img.onload = () => {
    const w = img.naturalWidth
    const h = img.naturalHeight
    const ext = sourcePath.toLowerCase()
    const outputMime = ext.endsWith('.png') ? 'image/png'
      : ext.endsWith('.webp') ? 'image/webp'
        : ext.endsWith('.gif') ? 'image/gif'
          : 'image/jpeg'
    editorState = {
      kind,
      img,
      ratio: null,
      effect: 'none',
      crop: { x: 0, y: 0, w, h },
      position: { x: 0.5, y: 0.5 },
      outputMime,
      display: { scale: 1, ox: 0, oy: 0 },
      preview: null,
      drag: null,
    }
    $id('we-title').textContent = `壁纸编辑 · ${KIND_NAME[kind]}`
    $id('we-preview-label').textContent = `布设预览(${KIND_NAME[kind]})`
    $id('we-info').textContent = `原图 ${w}×${h},拖动选区/预览调整`
    $id('wall-editor').classList.remove('hidden')
    const active = document.querySelector<HTMLButtonElement>('#we-ratios .btn.active')
    if (active !== null) active.classList.remove('active')
    drawEditor()
    drawPreview()
  }
  img.onerror = () => toast('图片加载失败', 'error')
  img.src = `file:///${sourcePath.replace(/\\/g, '/')}`
}

function closeWallpaperEditor(): void {
  editorState = null
  $id('wall-editor').classList.add('hidden')
}

/** 按比例设置裁剪区(最大居中矩形;null = 整图)。 */
function setCropRatio(ratio: number | null): void {
  const e = editorState
  if (e === null) return
  const imgW = e.img.naturalWidth
  const imgH = e.img.naturalHeight
  if (ratio === null) {
    e.crop = { x: 0, y: 0, w: imgW, h: imgH }
  } else {
    let w = imgW
    let h = w / ratio
    if (h > imgH) {
      h = imgH
      w = h * ratio
    }
    e.crop = {
      x: Math.round((imgW - w) / 2),
      y: Math.round((imgH - h) / 2),
      w: Math.round(w),
      h: Math.round(h),
    }
  }
  e.ratio = ratio
  drawEditor()
  drawPreview()
}

function drawEditor(): void {
  const e = editorState
  if (e === null) return
  const canvas = $id('we-canvas') as HTMLCanvasElement
  const ctx = canvas.getContext('2d')
  if (ctx === null) return
  const W = canvas.width
  const H = canvas.height
  e.display = {
    scale: Math.min(W / e.img.naturalWidth, H / e.img.naturalHeight),
    ox: (W - e.img.naturalWidth * Math.min(W / e.img.naturalWidth, H / e.img.naturalHeight)) / 2,
    oy: (H - e.img.naturalHeight * Math.min(W / e.img.naturalWidth, H / e.img.naturalHeight)) / 2,
  }
  ctx.clearRect(0, 0, W, H)
  ctx.drawImage(
    e.img,
    e.display.ox,
    e.display.oy,
    e.img.naturalWidth * e.display.scale,
    e.img.naturalHeight * e.display.scale,
  )
  const r = {
    x: e.crop.x * e.display.scale + e.display.ox,
    y: e.crop.y * e.display.scale + e.display.oy,
    w: e.crop.w * e.display.scale,
    h: e.crop.h * e.display.scale,
  }
  ctx.fillStyle = 'rgba(5, 8, 15, 0.58)'
  ctx.fillRect(0, 0, W, r.y)
  ctx.fillRect(0, r.y + r.h, W, H - r.y - r.h)
  ctx.fillRect(0, r.y, r.x, r.h)
  ctx.fillRect(r.x + r.w, r.y, W - r.x - r.w, r.h)
  ctx.strokeStyle = '#4d7cfe'
  ctx.lineWidth = 2
  ctx.strokeRect(r.x, r.y, r.w, r.h)
  ctx.fillStyle = '#4d7cfe'
  const corners: Array<[number, number]> = [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y + r.h],
    [r.x + r.w, r.y + r.h],
  ]
  for (const [cx, cy] of corners) {
    ctx.fillRect(cx - 4, cy - 4, 8, 8)
  }
}

function drawPreview(): void {
  const e = editorState
  if (e === null) return
  const canvas = $id('we-preview') as HTMLCanvasElement
  const ctx = canvas.getContext('2d')
  if (ctx === null) return
  const pw = 320
  const ph = Math.max(120, Math.round(320 / TARGET_ASPECT[e.kind]))
  canvas.width = pw
  canvas.height = ph
  ctx.fillStyle = '#0b0e14'
  ctx.fillRect(0, 0, pw, ph)
  const c = e.crop
  const scale = Math.max(pw / c.w, ph / c.h)
  const dw = c.w * scale
  const dh = c.h * scale
  const dx = (pw - dw) * e.position.x
  const dy = (ph - dh) * e.position.y
  ctx.drawImage(e.img, c.x, c.y, c.w, c.h, dx, dy, dw, dh)
  e.preview = { pw, ph, dw, dh }
}

function hitCrop(
  e: WallpaperEditorState,
  x: number,
  y: number,
): { mode: 'resize'; handle: 'nw' | 'ne' | 'sw' | 'se' } | { mode: 'move' } | null {
  const r = {
    x: e.crop.x * e.display.scale + e.display.ox,
    y: e.crop.y * e.display.scale + e.display.oy,
    w: e.crop.w * e.display.scale,
    h: e.crop.h * e.display.scale,
  }
  const corners: Record<'nw' | 'ne' | 'sw' | 'se', [number, number]> = {
    nw: [r.x, r.y],
    ne: [r.x + r.w, r.y],
    sw: [r.x, r.y + r.h],
    se: [r.x + r.w, r.y + r.h],
  }
  for (const key of Object.keys(corners) as Array<'nw' | 'ne' | 'sw' | 'se'>) {
    const [cx, cy] = corners[key]
    if (Math.abs(x - cx) <= 8 && Math.abs(y - cy) <= 8) return { mode: 'resize', handle: key }
  }
  if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { mode: 'move' }
  return null
}

function bindWallpaperEditor(): void {
  const canvas = $id('we-canvas') as HTMLCanvasElement
  canvas.addEventListener('pointerdown', (ev) => {
    const e = editorState
    if (e === null) return
    const rect = canvas.getBoundingClientRect()
    const x = (ev.clientX - rect.left) * (canvas.width / rect.width)
    const y = (ev.clientY - rect.top) * (canvas.height / rect.height)
    const hit = hitCrop(e, x, y)
    if (hit === null) return
    canvas.setPointerCapture(ev.pointerId)
    e.drag = {
      mode: hit.mode === 'resize' && e.ratio === null ? 'resize' : 'move',
      handle: hit.mode === 'resize' ? hit.handle : 'se',
      startX: x,
      startY: y,
      startCrop: { ...e.crop },
      startPos: { ...e.position },
    }
  })
  canvas.addEventListener('pointermove', (ev) => {
    const e = editorState
    if (e === null || e.drag === null || e.drag.mode === 'place') return
    const rect = canvas.getBoundingClientRect()
    const x = (ev.clientX - rect.left) * (canvas.width / rect.width)
    const y = (ev.clientY - rect.top) * (canvas.height / rect.height)
    const dx = (x - e.drag.startX) / e.display.scale
    const dy = (y - e.drag.startY) / e.display.scale
    const imgW = e.img.naturalWidth
    const imgH = e.img.naturalHeight
    const s = e.drag.startCrop
    if (e.drag.mode === 'move') {
      e.crop.x = clamp(s.x + dx, 0, imgW - s.w)
      e.crop.y = clamp(s.y + dy, 0, imgH - s.h)
    } else {
      let x1 = s.x
      let y1 = s.y
      let x2 = s.x + s.w
      let y2 = s.y + s.h
      const handle = e.drag.handle
      if (handle === 'se') {
        x2 = clamp(s.x + s.w + dx, s.x + 32, imgW)
        y2 = clamp(s.y + s.h + dy, s.y + 32, imgH)
      } else if (handle === 'nw') {
        x1 = clamp(s.x + dx, 0, s.x + s.w - 32)
        y1 = clamp(s.y + dy, 0, s.y + s.h - 32)
      } else if (handle === 'ne') {
        x2 = clamp(s.x + s.w + dx, s.x + 32, imgW)
        y1 = clamp(s.y + dy, 0, s.y + s.h - 32)
      } else {
        x1 = clamp(s.x + dx, 0, s.x + s.w - 32)
        y2 = clamp(s.y + s.h + dy, s.y + 32, imgH)
      }
      e.crop = {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        w: Math.abs(x2 - x1),
        h: Math.abs(y2 - y1),
      }
    }
    drawEditor()
    drawPreview()
  })
  const endDrag = (ev: PointerEvent): void => {
    const e = editorState
    if (e === null || e.drag === null) return
    e.drag = null
    try { canvas.releasePointerCapture(ev.pointerId) } catch { /* 忽略 */ }
  }
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)

  const preview = $id('we-preview') as HTMLCanvasElement
  preview.addEventListener('pointerdown', (ev) => {
    const e = editorState
    if (e === null) return
    preview.setPointerCapture(ev.pointerId)
    e.drag = {
      mode: 'place',
      handle: 'se',
      startX: ev.clientX,
      startY: ev.clientY,
      startCrop: { ...e.crop },
      startPos: { ...e.position },
    }
  })
  preview.addEventListener('pointermove', (ev) => {
    const e = editorState
    if (e === null || e.drag === null || e.drag.mode !== 'place' || e.preview === null) return
    const rect = preview.getBoundingClientRect()
    const p = e.preview
    const dx = (ev.clientX - e.drag.startX) * (p.pw / rect.width)
    const dy = (ev.clientY - e.drag.startY) * (p.ph / rect.height)
    if (p.dw > p.pw) e.position.x = clamp(e.drag.startPos.x + dx / (p.dw - p.pw), 0, 1)
    if (p.dh > p.ph) e.position.y = clamp(e.drag.startPos.y + dy / (p.dh - p.ph), 0, 1)
    drawPreview()
  })
  const endPlace = (ev: PointerEvent): void => {
    const e = editorState
    if (e === null || e.drag === null) return
    e.drag = null
    try { preview.releasePointerCapture(ev.pointerId) } catch { /* 忽略 */ }
  }
  preview.addEventListener('pointerup', endPlace)
  preview.addEventListener('pointercancel', endPlace)

  $id('we-close').addEventListener('click', closeWallpaperEditor)
  $id('we-cancel').addEventListener('click', closeWallpaperEditor)
  $id('we-apply').addEventListener('click', () => void applyWallpaperEditor())
  const ratioBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#we-ratios .btn'))
  ratioBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const ratio = Number(btn.dataset.ratio)
      ratioBtns.forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      setCropRatio(ratio === 0 ? null : ratio)
    })
  })
  const effectBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#we-effects .btn'))
  effectBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (editorState === null) return
      const effect = btn.dataset.effect === 'beads' ? 'beads' : 'none'
      effectBtns.forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      editorState.effect = effect
    })
  })
}

/** 裁剪输出长边上限(2.5K):超大原图按此缩放,避免巨型 canvas/dataURL 压垮渲染进程。 */
const WALLPAPER_OUTPUT_MAX = 2560

/** 把输出尺寸限制在长边上限内(保持比例)。 */
function boundedOutput(w: number, h: number): { w: number; h: number } {
  if (w <= WALLPAPER_OUTPUT_MAX && h <= WALLPAPER_OUTPUT_MAX) return { w, h }
  const scale = WALLPAPER_OUTPUT_MAX / Math.max(w, h)
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}

async function applyWallpaperEditor(): Promise<void> {
  const e = editorState
  if (e === null) return
  if (e.img.naturalWidth > 0 && (e.crop.w > WALLPAPER_OUTPUT_MAX || e.crop.h > WALLPAPER_OUTPUT_MAX)) {
    toast(`原图较大,已按 ${WALLPAPER_OUTPUT_MAX}px 长边缩放后保存`, 'info')
  }
  const out = document.createElement('canvas')
  const size = boundedOutput(Math.max(1, Math.round(e.crop.w)), Math.max(1, Math.round(e.crop.h)))
  out.width = size.w
  out.height = size.h
  const ctx = out.getContext('2d')
  if (ctx === null) return
  ctx.drawImage(e.img, e.crop.x, e.crop.y, e.crop.w, e.crop.h, 0, 0, out.width, out.height)
  // 拼豆像素化滤镜:缩到格子尺寸再最近邻放大 + 珠点高光。
  if (e.effect === 'beads') {
    applyBeadsEffect(out)
  }
  const mime = e.outputMime === 'image/jpeg' ? 'image/jpeg' : 'image/png'
  const dataUrl = out.toDataURL(mime, 0.92)
  try {
    await API.appearance.saveWallpaper(e.kind, dataUrl, e.position)
    closeWallpaperEditor()
    await loadAppearance()
    toast(`${KIND_NAME[e.kind]}壁纸已更新${e.effect === 'beads' ? '(拼豆)' : ''}`, 'ok')
  } catch (error) {
    toast(`保存壁纸失败:${error instanceof Error ? error.message : String(error)}`, 'error')
  }
}

/** 拼豆像素化:像素格平均色 + 最近邻放大 + 珠点高光。 */
function applyBeadsEffect(canvas: HTMLCanvasElement): void {
  const cell = 40
  const tw = Math.max(1, Math.round(canvas.width / cell))
  const th = Math.max(1, Math.round(canvas.height / cell))
  const small = document.createElement('canvas')
  small.width = tw
  small.height = th
  const sctx = small.getContext('2d')
  if (sctx === null) return
  sctx.drawImage(canvas, 0, 0, tw, th)
  const ctx = canvas.getContext('2d')
  if (ctx === null) return
  ctx.imageSmoothingEnabled = false
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(small, 0, 0, canvas.width, canvas.height)
  // 珠点高光(隔格小亮点)
  ctx.fillStyle = 'rgba(255,255,255,0.09)'
  for (let yy = 0; yy < th; yy += 2) {
    for (let xx = 0; xx < tw; xx += 2) {
      ctx.beginPath()
      ctx.arc(xx * cell + cell * 0.22, yy * cell + cell * 0.22, cell * 0.14, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

// ---- 远程访问 ----

async function loadRemoteConfig(): Promise<void> {
  try {
    const config = await API.remote.getConfig()
    input('remote-enabled').checked = config.enabled
    input('remote-port').value = '' + config.port
    input('remote-token').value = '' + config.token
    input('remote-pause-on-lock').checked = config.pauseOnLock !== false
    input('remote-https').checked = config.https === true
    void renderHttpsCert(config.https === true)
    const bindSelect = $id('remote-bind') as HTMLSelectElement
    bindSelect.value = config.bindHost === '0.0.0.0' || !config.bindHost ? '0.0.0.0' : 'lan'
    await renderRemoteBindStatus(config.bindHost || '0.0.0.0')
    await renderRemoteDevices()
    renderRemotePause(config.paused === true)
    const expiry = $id('remote-expiry') as HTMLSelectElement
    if (config.expiresAt === null) expiry.value = '0'
    else {
      const minutes = Math.max(1, Math.round((config.expiresAt - Date.now()) / 60000))
      expiry.value = minutes <= 30 ? '30' : minutes <= 120 ? '120' : '480'
      $id('remote-expiry-status').textContent = `将在 ${new Date(config.expiresAt).toLocaleString()} 自动关闭`
    }
    const presetRootsEl = $id('remote-preset-roots') as HTMLTextAreaElement
    presetRootsEl.value = (config.presetWorkspaceRoots ?? []).join('\n')
    await renderQr()
  } catch (error) {
    toast(`读取远程配置失败:${String(error)}`, 'error')
  }
}

/**
 * 监听状态提示。
 *
 * 不只看配置里的 bindHost(那是"想监听什么"),还查实际状态(那是"真的监听到了什么"):
 * 写死局域网 IP 后换网络会让地址失效,此时网关会回退到 0.0.0.0 或直接监听失败,
 * 只读配置会让界面显示"仅监听 10.x.x.x"而用户完全不知道已经变了。
 */
async function renderRemoteBindStatus(bindHost: string): Promise<void> {
  const el = $id('remote-bind-status')
  let state: Awaited<ReturnType<typeof API.remote.state>> | null = null
  try {
    state = await API.remote.state()
  } catch {
    // 状态查询失败时退回只读配置的静态说明,不影响面板其余部分。
  }
  const lines: string[] = []
  if (bindHost === '0.0.0.0' || bindHost === '') {
    lines.push('当前:监听全部网卡(0.0.0.0)。含 VPN/虚拟网卡——如果你只有一张网卡,建议改为「仅当前局域网 IP」。')
  } else {
    lines.push(`当前:仅监听 ${bindHost}(换网络/换网卡后需重新启用)。`)
  }
  if (state !== null) {
    if (state.lastError !== null) {
      lines.push(`⚠️ ${state.lastError}`)
    }
    if (state.listenHost === null && state.enabled && state.paused !== true) {
      lines.push('⚠️ 远程访问已启用,但网关当前**没有在监听**——手机连不上就是因为这个。改回 0.0.0.0 或重新启用可恢复。')
    } else if (state.listenHost !== null && state.listenHost !== bindHost) {
      lines.push(`实际监听:${state.listenHost}(已从配置的 ${bindHost} 回退)。`)
    }
  }
  el.textContent = lines.join('\n')
}

/**
 * HTTPS 证书信息:显示指纹与覆盖地址,便于手机侧核对所信任的证书;
 * 未启用 HTTPS 时整块隐藏。
 */
async function renderHttpsCert(enabled: boolean): Promise<void> {
  const box = $id('https-cert-box')
  const host = $id('https-cert-info')
  if (!enabled) {
    box.classList.add('hidden')
    return
  }
  box.classList.remove('hidden')
  try {
    const info = await API.remote.httpsCertInfo()
    if (info.fingerprint === null) {
      host.textContent = '证书读取失败(启用 HTTPS 后重启远程访问可重新签发)'
      return
    }
    const hosts = info.hosts.length > 0 ? info.hosts.join('、') : '(无局域网地址)'
    host.textContent = `SHA-256:\n${info.fingerprint}\n\n覆盖地址:${hosts}`
  } catch (error) {
    host.textContent = `读取失败:${error instanceof Error ? error.message : String(error)}`
  }
}

function renderRemotePause(paused: boolean): void {  const pauseBtn = $id('btn-remote-pause')
  const resumeBtn = $id('btn-remote-resume')
  const status = $id('remote-pause-status')
  pauseBtn.classList.toggle('hidden', paused)
  resumeBtn.classList.toggle('hidden', !paused)
  status.textContent = paused ? '⚠️ 已暂停:所有远程连接已断开(桌面端掌控中)' : '运行中:手机 PWA 与 Webhook 正常响应'
  if (paused) status.classList.add('security-warning')
  else status.classList.remove('security-warning')
}

/**
 * 设备列表(纯桌面端管控视图):列出已连接设备(可暂停/拉黑)与已拉黑设备。
 *
 * 令牌有效即访问权,这里只做主人主动的收紧动作(暂停/拉黑/断开)。
 */
async function renderRemoteDevices(): Promise<void> {
  const known = await API.remote.approvedDevices()
  const blacklisted = await API.remote.blacklistedDevices()
  const approvedHost = $id('remote-approved-devices')
  const blacklistHost = $id('remote-blacklist-devices')
  approvedHost.textContent = known.length === 0 ? '暂无已连接设备(手机首次连接后自动出现在这里)' : ''
  known.forEach((device) => {
    const row = document.createElement('div')
    row.textContent = `${device.label} · ${device.address} ${device.paused ? '⏸(已暂停)' : ''} `
    if (device.paused) {
      const resume = document.createElement('button')
      resume.className = 'btn btn-sm'
      resume.textContent = '▶ 恢复'
      resume.onclick = async () => { await API.remote.resumeDevice(device.id); await renderRemoteDevices() }
      row.appendChild(resume)
    } else {
      const pause = document.createElement('button')
      pause.className = 'btn btn-sm'
      pause.textContent = '⏸ 暂停'
      pause.title = '暂停该设备连接:令牌正确也拒绝,可随时恢复'
      pause.onclick = async () => { await API.remote.pauseDevice(device.id); await renderRemoteDevices() }
      row.appendChild(pause)
    }
    const black = document.createElement('button')
    black.className = 'btn btn-sm btn-danger'
    black.textContent = '🚫 拉黑'
    black.title = '拉黑:令牌正确也拒绝,并永久加入黑名单'
    black.onclick = async () => { await API.remote.blacklistDevice(device.id); await renderRemoteDevices() }
    row.appendChild(black)
    const revoke = document.createElement('button')
    revoke.className = 'btn btn-sm btn-danger'
    revoke.textContent = '⏻ 断开'
    // 诚实措辞:断开只是立即断开并移除记录,不构成拒绝——该设备下次带令牌连接会被重新登记。
    revoke.title = '立即断开该设备并移除记录(不会阻止它再次连接;要永久拒绝请用「拉黑」)'
    revoke.onclick = async () => { await API.remote.revokeDevice(device.id); await renderRemoteDevices() }
    row.appendChild(revoke)
    approvedHost.appendChild(row)
  })
  blacklistHost.textContent = blacklisted.length === 0 ? '暂无拉黑设备' : ''
  blacklisted.forEach((device) => {
    const row = document.createElement('div')
    row.textContent = `${device.label} · ${device.address} · ${new Date(device.blockedAt).toLocaleString()} `
    const unblack = document.createElement('button')
    unblack.className = 'btn btn-sm'
    unblack.textContent = '解除拉黑'
    unblack.onclick = async () => { await API.remote.unblacklistDevice(device.id); await renderRemoteDevices() }
    row.appendChild(unblack)
    blacklistHost.appendChild(row)
  })
}

async function renderQr(): Promise<void> {
  const wrap = $id('remote-qr')
  wrap.innerHTML = ''
  const config = await API.remote.getConfig()
  const addresses = await API.remote.lanAddresses()
  $id('remote-addresses').textContent =
    addresses.length > 0 ? `手机与电脑连接同一 WiFi,扫码或访问:\n${addresses.map((a) => `${config.https ? 'https' : 'http'}://${a}:${config.port}`).join('\n')}` : '(未检测到局域网地址)'
  if (!config.enabled || config.token === '') {
    const empty = document.createElement('div')
    empty.className = 'qr-empty'
    empty.textContent = '启用远程访问后显示二维码'
    wrap.appendChild(empty)
    return
  }
  const pairUrl = await API.remote.pairUrl()
  const qrList = await API.remote.qrDataUrls()
  if (qrList.length > 0) {
    // 每个局域网地址一个二维码:手机连哪个网络就扫哪个。
    qrList.forEach((entry) => {
      const cell = document.createElement('div')
      cell.className = 'qr-cell'
      const img = document.createElement('img')
      img.src = entry.dataUrl ?? ''
      img.alt = '扫码连接'
      img.width = 150
      img.height = 150
      const label = document.createElement('div')
      label.className = 'qr-label'
      label.textContent = entry.address
      cell.append(img, label)
      wrap.appendChild(cell)
    })
    return
  }
  const empty = document.createElement('div')
  empty.className = 'qr-empty'
  empty.textContent = pairUrl
  wrap.appendChild(empty)
}

// ---- QQ 机器人 ----

/**
 * 是否已确认在 QQ 开放平台关闭机器人的「允许被添加为好友」。
 * 未确认时不允许开启 QQ 通道:白名单留空 = 不限制任何人,平台侧开关是唯一访问控制。
 */
let qqFriendSettingAcknowledged = false

async function loadQQConfig(): Promise<void> {
  try {
    const config = await API.qq.getConfig()
    qqFriendSettingAcknowledged = config.acknowledgedFriendSetting === true
    input('qq-enabled').checked = config.enabled
    input('qq-appid').value = config.appId
    input('qq-secret').value = config.appSecret
    input('qq-users').value = config.allowedUserIds ?? ''
    input('qq-target').value = config.defaultTarget ?? ''
    input('qq-autochat').checked = config.autoChat === true
    input('qq-report').checked = config.report === true
    const botConfig = await API.bot.getConfig()
    const chatPromptEl = $id('bot-chat-prompt') as HTMLTextAreaElement
    chatPromptEl.value = botConfig.chatPrompt
    const diag = await API.qq.diag()
    const time = diag.readyAt !== null ? new Date(diag.readyAt).toLocaleTimeString('zh-CN', { hour12: false }) : ''
    const lines: string[] = []
    if (!config.enabled || !config.appId) {
      lines.push(config.enabled && !config.appId ? '⚠️ 已启用但凭据为空:请填写 AppID/AppSecret' : '')
    } else if (diag.locked) {
      lines.push('🔒 门禁未就绪:尚未确认 QQ 开放平台已关闭「允许被添加为好友」,机器人不启动。点上面的开关重新确认')
    } else if (diag.connected) {
      const scope = diag.restricted ? '仅服务白名单用户' : '白名单留空:所有能发消息给机器人的人都会被服务'
      lines.push(`✓ 已连接 QQ${time !== '' ? `(${time})` : ''}(${scope})`)
    } else {
      lines.push('⚠️ QQ 未连接(凭据错误、网络不通或连接断开)，请查看「诊断与支持」')
    }
    if (diag.lastError !== null) {
      lines.push(`最近失败(${diag.lastError.action}):${diag.lastError.detail.slice(0, 120)}`)
      if (diag.lastError.hint !== '') lines.push(diag.lastError.hint)
    }
    if (diag.deniedUsers.length > 0) {
      const latest = diag.deniedUsers[diag.deniedUsers.length - 1]
      lines.push(`有未授权消息被拒(openid:${latest.id}):如是你自己,把它填入「允许的用户 openid」即可`)
    }
    $id('qq-status').textContent = lines.filter((line) => line !== '').join('\n')
  } catch {
    // 忽略
  }
}

// ---- Telegram 机器人 ----

let tgBindTimer: number | null = null

function clearTgBindTimer(): void {
  if (tgBindTimer !== null) {
    window.clearInterval(tgBindTimer)
    tgBindTimer = null
  }
}

async function loadTelegramConfig(): Promise<void> {
  try {
    const config = await API.telegram.getConfig()
    input('tg-enabled').checked = config.enabled
    input('tg-token').value = config.token
    input('tg-users').value = config.allowedUserIds ?? ''
    input('tg-autochat').checked = config.autoChat === true
    input('tg-report').checked = config.report === true
    const diag = await API.telegram.diag()
    renderTelegramStatus(config, diag)
  } catch {
    // 忽略
  }
}

/** 渲染 Telegram 状态行 + 绑定窗口 UI(锁定提示/等待消息/确认 ID)。 */
function renderTelegramStatus(config: TelegramConfigView, diag: TelegramDiagView): void {
  const lines: string[] = []
  const bindBtn = $id('btn-tg-bind') as HTMLButtonElement
  if (!config.enabled || !config.token) {
    lines.push('')
  } else if (diag.locked) {
    lines.push('🔒 锁定:未配置「允许的用户 ID」,机器人不服务任何聊天。点上方「🔐 绑定我的 ID」或手动填入')
  } else if (diag.started) {
    lines.push('✓ Telegram 运行中(仅服务白名单中的用户)')
  } else {
    lines.push('⚠️ Telegram 未运行(令牌无效、网络不通或已停止)，请查看「诊断与支持」')
  }
  if (diag.lastError !== null) lines.push(`最近失败(${diag.lastError.action}):${diag.lastError.detail.slice(0, 120)}`)
  if (diag.deniedChats.length > 0) {
    const latest = diag.deniedChats[diag.deniedChats.length - 1]
    lines.push(`有未授权消息被拒(ID:${latest.id}):如是你自己,把它填入「允许的用户 ID」即可`)
  }
  $id('tg-status').textContent = lines.filter((line) => line !== '').join('\n')
  $id('tg-bind-status').textContent = ''
  // 绑定窗口状态:有 offer → 显示确认;窗口进行中 → 显示倒计时。
  const area = $id('tg-bind-area')
  const hint = $id('tg-bind-hint')
  const confirmBtn = $id('btn-tg-bind-confirm')
  const cancelBtn = $id('btn-tg-bind-cancel')
  const bindUntil = diag.bindUntilAt
  const bindActive = bindUntil !== null && bindUntil > Date.now()
  if (diag.bindOffer !== null && bindActive) {
    area.classList.remove('hidden')
    confirmBtn.classList.remove('hidden')
    cancelBtn.classList.remove('hidden')
    hint.textContent = `✅ 已收到来自 ID ${diag.bindOffer} 的消息。确认后机器人只服务这个 ID(可稍后在输入框修改)。`
  } else if (bindActive) {
    area.classList.remove('hidden')
    confirmBtn.classList.add('hidden')
    cancelBtn.classList.remove('hidden')
    hint.textContent = `⏳ 绑定窗口剩余 ${Math.ceil((bindUntil - Date.now()) / 1000)} 秒:用你的 Telegram 给机器人发任意一条消息…`
  } else {
    area.classList.add('hidden')
    confirmBtn.classList.add('hidden')
    cancelBtn.classList.add('hidden')
    if (diag.bindOffer !== null && diag.locked) {
      $id('tg-bind-status').textContent = '绑定窗口已过期(未确认),可重新开始'
    }
  }
  bindBtn.classList.toggle('hidden', !diag.locked)
}

/** 绑定窗口期间轮询 diag(拿 bindOffer / 刷新倒计时)。 */
function startTgBindPoll(): void {
  clearTgBindTimer()
  tgBindTimer = window.setInterval(async () => {
    try {
      const [config, diag] = await Promise.all([API.telegram.getConfig(), API.telegram.diag()])
      renderTelegramStatus(config, diag)
      const finished = !(diag.bindUntilAt !== null && diag.bindUntilAt > Date.now()) || diag.bindOffer !== null
      if (finished) {
        clearTgBindTimer()
        if (diag.bindOffer !== null) toast('已收到你的 Telegram 消息,确认后即可使用', 'ok')
      }
    } catch {
      clearTgBindTimer()
    }
  }, 1500)
}

// ---- 用量预算 ----

async function loadUsageConfig(): Promise<void> {
  try {
    const config = await API.usage.getConfig()
    input('usage-multiplier').value = String(config.multiplier ?? 1)
    // 0 = 不限额:输入框留空更直观,避免用户以为"预算 0 元"。
    input('usage-daily-budget').value = config.dailyBudget > 0 ? String(config.dailyBudget) : ''
    input('usage-monthly-budget').value = config.monthlyBudget > 0 ? String(config.monthlyBudget) : ''
    select('usage-on-exceed').value = config.onExceed === 'block' ? 'block' : 'notify'
  } catch {
    // 忽略
  }
}

/**
 * 保存用量设置(倍率 / 预算 / 超限动作)。
 * 失败必须让用户看见并回读真实配置——预算是钱的口径,静默失败会让人以为已经设上了。
 * @returns 是否保存成功(调用方据此决定要不要报成功提示)。
 */
async function saveUsageConfig(patch: { multiplier?: number; dailyBudget?: number; monthlyBudget?: number; onExceed?: 'notify' | 'block' }): Promise<boolean> {
  try {
    await API.usage.setConfig(patch)
    return true
  } catch (error) {
    toast(`用量设置保存失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    await loadUsageConfig()
    return false
  }
}

/** 每日 / 每月预算输入框:留空 = 不限额(0);负数视为非法并回读配置。 */
function bindBudgetInput(id: string, key: 'dailyBudget' | 'monthlyBudget'): void {
  const label = key === 'dailyBudget' ? '每日' : '每月'
  $id(id).addEventListener('change', async () => {
    const value = Number(input(id).value)
    if (!Number.isFinite(value) || value < 0) {
      toast(`${label}预算必须是不小于 0 的数字(留空 = 不限额)`, 'error')
      await loadUsageConfig()
      return
    }
    if (await saveUsageConfig({ [key]: value })) {
      toast(value > 0 ? `${label}预算已设为 ¥${value}(达到 80% 提醒,超限按「超限动作」处理)` : `已取消${label}预算限额(不限额)`, 'ok')
    }
  })
}

async function refreshWebhookEndpoint(): Promise<void> {
  try {
    const remote = await API.remote.getConfig()
    const addresses = await API.remote.lanAddresses()
    if (!remote.enabled) {
      $id('webhook-endpoint').textContent = '请先启用「手机访问 (PWA)」'
      return
    }
    const host = addresses[0] ?? '127.0.0.1'
    $id('webhook-endpoint').textContent = `${remote.https ? 'https' : 'http'}://${host}:${remote.port}/api/command`
  } catch {
    // 忽略
  }
}

// ---- 更新 ----

let buildCommit = ''

function displayUpdate(info: Awaited<ReturnType<typeof API.updater.getInfo>>): void {
  const version = `当前版本 v${info.current}` + (buildCommit ? ' · ' + buildCommit : '')
  const status = info.hasUpdate ? ` · 发现新版本 v${info.latest}` : info.checkedAt > 0 ? ' · 已是最新' : ''
  $id('update-info').textContent = version + status
  $id('btn-open-release').classList.toggle('hidden', !info.hasUpdate)
}

async function loadUpdateInfo(): Promise<void> {
  try {
    const [info, build] = await Promise.all([API.updater.getInfo(), API.app.info().catch(() => null)])
    buildCommit = build?.commit ?? ''
    displayUpdate(info)
    const updaterConfig = await API.updater.getConfig()
    input('upd-autocheck').checked = updaterConfig.autoCheck === true
  } catch {
    toast('读取更新设置失败，请重新打开设置。', 'error')
  }
}

// ---- 事件绑定 ----

/** 把一组复选框的 change 事件统一绑定到「勾选状态 → 配置字段」,消除重复的 input → setConfig 样板。 */
function bindCheckboxFields(fields: Record<string, string>, save: (patch: Record<string, unknown>) => unknown): void {
  Object.entries(fields).forEach(([id, field]) => {
    input(id).addEventListener('change', () => void save({ [field]: input(id).checked }))
  })
}

function bindWebview(): void {
  const view = harnessView()
  view.addEventListener('did-fail-load', (event) => {
    const details = event as unknown as { isMainFrame?: boolean; errorCode?: number; errorDescription?: string }
    // ERR_ABORTED 表示上次导航被新导航取代，切换实例时无需重试。
    if (details.isMainFrame === false || details.errorCode === -3 || !viewInstance) return
    $id('view-title').textContent = '无法打开 Harness'
    $id('btn-retry').textContent = '重启服务'
    $id('btn-retry').hidden = false
    $id('view-error-text').textContent = `加载失败(${String(details.errorCode)}):${details.errorDescription ?? '未知错误'}`
    $id('view-error').classList.remove('hidden')
    scheduleWebviewRetry()
  })
  view.addEventListener('dom-ready', () => {
    if (viewInstance) void syncWebviewWallpaper()
  })
  view.addEventListener('did-finish-load', () => {
    if (!viewInstance || webviewReloadTimer !== null) return
    webviewFailStreak = 0
    $id('view-error').classList.add('hidden')
  })
}

function bindTopBar(): void {
  $id('btn-configure-model').addEventListener('click', () => showSettings('models'))
  select('model-select').addEventListener('change', () => void applyModelSelection())

  $id('btn-screensaver').addEventListener('click', () => {
    void API.screensaver.activate().then(() => {
      toast('AI 屏保已启动,点击或按键退出', 'ok')
    }).catch((error: unknown) => {
      toast(`启动失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    })
  })
  $id('btn-drawer').addEventListener('click', event => {
    if (event.shiftKey) openDrawer()
    else showSettings('desktop')
  })
  $id('btn-drawer-close').addEventListener('click', closeDrawer)
  bindDrawerNavigation()
}

function bindQQTarget(): void {
  $id('btn-qq-target-pick').addEventListener('click', async () => {
    const path = await pickDirectoryInto('qq-target')
    if (path !== null) {
      try {
        await API.qq.setConfig({ defaultTarget: path })
        toast(`默认工作区已设为:${path}`, 'ok')
      } catch (error) {
        toast('QQ 默认工作区未保存。' + String(error), 'error')
      }
    }
  })
}

function bindHarness(): void {
  const restart = async (): Promise<void> => {
    try {
      await API.harness.restart()
      await refreshStatus()
    } catch (error) {
      toast(`服务启动失败：${String(error)}`, 'error')
    }
  }
  $id('btn-retry').addEventListener('click', () => void restart())
  $id('btn-restart').addEventListener('click', () => void restart())
  $id('btn-service').addEventListener('click', () => openDrawer('harness'))
  logDetails().addEventListener('toggle', () => {
    if (logDetails().open) void refreshLogs()
  })
  $id('btn-refresh-logs').addEventListener('click', () => void refreshLogs())
  $id('btn-open-webui').addEventListener('click', () => void API.harness.openWebUi())
  // 即使 Harness 启动失败，仍可在本地打开数据目录和导出日志。
  $id('btn-open-data').addEventListener('click', () => {
    void API.app.openDataFolder().then((result) => {
      if (result.opened) toast(`已打开 ${result.path}`, 'ok')
      else toast(`打开失败:${result.error}`, 'error')
    }).catch((error: unknown) => {
      toast(`打开失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    })
  })
  $id('btn-export-logs').addEventListener('click', () => {
    void API.app.exportLogs().then((result) => {
      if (result === null) return // 用户取消
      if (result.ok) toast(`已导出 ${result.copied.join('、') || '(无日志文件)'} 到 ${result.target}`, 'ok')
      else toast(`导出失败:${result.error ?? '未知错误'}`, 'error')
    }).catch((error: unknown) => {
      toast(`导出失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    })
  })
}

function bindRemote(): void {
  input('remote-enabled').addEventListener('change', async () => {
    const enabled = input('remote-enabled').checked
    await API.remote.setConfig({ enabled, expiresAt: enabled ? Date.now() + 120 * 60 * 1000 : null })
    await loadRemoteConfig()
    toast(enabled ? '远程访问已启用(默认 2 小时后自动关闭)' : '远程访问已关闭', 'ok')
  })
  select('remote-expiry').addEventListener('change', async () => {
    const minutes = Number(select('remote-expiry').value)
    const expiresAt = minutes === 0 ? null : Date.now() + minutes * 60 * 1000
    await API.remote.setConfig({ expiresAt })
    $id('remote-expiry-status').textContent = expiresAt === null ? '不会自动关闭;不用时请手动关闭。' : `将在 ${new Date(expiresAt).toLocaleString()} 自动关闭`
    toast('远程访问过期策略已更新', 'ok')
  })
  input('remote-port').addEventListener('change', async () => {
    await API.remote.setConfig({ port: Math.max(1024, Math.min(65535, Number(input('remote-port').value) || 3082)) })
    await renderQr()
  })
  $id('btn-token-regenerate').addEventListener('click', async () => {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => b.toString(16).padStart(2, '0')).join('')
    await API.remote.setConfig({ token })
    await loadRemoteConfig()
    toast('令牌已重新生成', 'ok')
  })
  $id('remote-preset-roots').addEventListener('change', async () => {
    const roots = ($id('remote-preset-roots') as HTMLTextAreaElement).value
      .split('\n').map((s) => s.trim()).filter((s) => s !== '')
    await API.remote.setConfig({ presetWorkspaceRoots: roots })
    toast('预设工作区根目录已保存', 'ok')
  })
  $id('btn-preset-pick').addEventListener('click', async () => {
    const picked = await API.dialog.pickDirectories()
    if (picked.length === 0) return
    const el = $id('remote-preset-roots') as HTMLTextAreaElement
    const existing = el.value.split('\n').map((s) => s.trim()).filter((s) => s !== '')
    const seen = new Set(existing)
    let added = 0
    for (const p of picked) {
      if (!seen.has(p)) {
        seen.add(p)
        existing.push(p)
        added++
      }
    }
    if (added === 0) {
      toast('所选目录已在列表中', 'ok')
      return
    }
    el.value = existing.join('\n')
    await API.remote.setConfig({ presetWorkspaceRoots: existing })
    toast(`已添加 ${added} 个预设根目录`, 'ok')
  })
  // 监听地址:仅局域网 = 自动选当前第一个局域网 IP(换网络后需重新启用)。
  select('remote-bind').addEventListener('change', async () => {
    const mode = select('remote-bind').value
    let bindHost = '0.0.0.0'
    if (mode !== '0.0.0.0') {
      const addresses = await API.remote.lanAddresses()
      bindHost = addresses[0] ?? '0.0.0.0'
      if (bindHost === '0.0.0.0') {
        toast('未检测到局域网地址,保持全部网卡监听', 'error')
        select('remote-bind').value = '0.0.0.0'
        return
      }
    }
    await API.remote.setConfig({ bindHost })
    await renderRemoteBindStatus(bindHost)
    toast(bindHost === '0.0.0.0' ? '已改为监听全部网卡' : `已改为仅监听 ${bindHost}`, 'ok')
  })
  $id('btn-remote-pause').addEventListener('click', async () => {
    await API.remote.setPaused(true)
    renderRemotePause(true)
    toast('远程访问已暂停,所有连接已断开', 'ok')
  })
  $id('btn-remote-resume').addEventListener('click', async () => {
    await API.remote.setPaused(false)
    renderRemotePause(false)
    await renderQr()
    toast('远程访问已恢复', 'ok')
  })
  input('remote-pause-on-lock').addEventListener('change', async () => {
    await API.remote.setConfig({ pauseOnLock: input('remote-pause-on-lock').checked })
    toast(input('remote-pause-on-lock').checked ? '已开启:锁屏/睡眠时自动暂停远程访问' : '已关闭自动暂停', 'ok')
  })
  input('remote-https').addEventListener('change', async () => {
    const https = input('remote-https').checked
    await API.remote.setConfig({ https })
    await loadRemoteConfig()
    toast(https ? '已启用 HTTPS:手机需信任自签证书(首次访问 https:// 地址时手动信任),之后可注册离线外壳' : '已关闭 HTTPS,回到明文 HTTP(浏览器标签页模式)', 'ok')
  })
}

function bindQQ(): void {
  bindQQTarget()
  const qqConfigFail = (error: unknown): void => {
    toast(`QQ 设置保存失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    void loadQQConfig()
  }
  input('qq-enabled').addEventListener('change', async () => {
    const wanted = input('qq-enabled').checked
    // 首次开启:先强制确认平台侧已关闭「允许被添加为好友」——白名单留空时这是唯一的访问控制。
    if (wanted && !qqFriendSettingAcknowledged) {
      input('qq-enabled').checked = false
      $id('qq-gate').classList.remove('hidden')
      return
    }
    try {
      await API.qq.setConfig({ enabled: wanted })
      await loadQQConfig()
    } catch (error) { qqConfigFail(error) }
  })
  const closeQQGate = (): void => $id('qq-gate').classList.add('hidden')
  $id('qg-close').addEventListener('click', closeQQGate)
  $id('qg-cancel').addEventListener('click', closeQQGate)
  $id('qq-gate').addEventListener('click', (event) => {
    if (event.target === $id('qq-gate')) closeQQGate()
  })
  $id('qg-confirm').addEventListener('click', async () => {
    closeQQGate()
    try {
      await API.qq.setConfig({ enabled: true, acknowledgedFriendSetting: true })
      qqFriendSettingAcknowledged = true
      await loadQQConfig()
      toast('QQ 机器人已启用', 'ok')
    } catch (error) { qqConfigFail(error) }
  })
  input('qq-appid').addEventListener('change', async () => {
    try { await API.qq.setConfig({ appId: input('qq-appid').value.trim() }) } catch (error) { qqConfigFail(error) }
  })
  input('qq-secret').addEventListener('change', async () => {
    try { await API.qq.setConfig({ appSecret: input('qq-secret').value.trim() }) } catch (error) { qqConfigFail(error) }
  })
  input('qq-users').addEventListener('change', async () => {
    try {
      await API.qq.setConfig({ allowedUserIds: input('qq-users').value.trim() })
      await loadQQConfig()
    } catch (error) { qqConfigFail(error) }
  })
  input('qq-target').addEventListener('change', async () => {
    try { await API.qq.setConfig({ defaultTarget: input('qq-target').value.trim() }) } catch (error) { qqConfigFail(error) }
  })
  input('qq-autochat').addEventListener('change', async () => {
    try { await API.qq.setConfig({ autoChat: input('qq-autochat').checked }) } catch (error) { qqConfigFail(error) }
  })
  input('qq-report').addEventListener('change', async () => {
    try {
      await API.qq.setConfig({ report: input('qq-report').checked })
      toast(input('qq-report').checked ? '已开启主动汇报(完成/失败/审批/提问)' : '已关闭主动汇报', 'ok')
    } catch (error) { qqConfigFail(error) }
  })
}

function bindBudget(): void {
  $id('usage-multiplier').addEventListener('change', async () => {
    const value = Number(($id('usage-multiplier') as HTMLInputElement).value)
    if (!Number.isFinite(value) || value <= 0) {
      toast('倍率必须是大于 0 的数字', 'error')
      await loadUsageConfig()
      return
    }
    if (await saveUsageConfig({ multiplier: value })) toast(`费用倍率已设为 ${value}(官方价 × ${value})`, 'ok')
  })
  // 预算:留空/0 = 不限额(默认),负数直接拒绝并回读。
  bindBudgetInput('usage-daily-budget', 'dailyBudget')
  bindBudgetInput('usage-monthly-budget', 'monthlyBudget')
  $id('usage-on-exceed').addEventListener('change', async () => {
    const value = select('usage-on-exceed').value === 'block' ? 'block' : 'notify'
    if (await saveUsageConfig({ onExceed: value })) {
      toast(value === 'block' ? '已选择:超限后拒绝新的任务启动(机器人 / 队列 / 定时)' : '已选择:超限后只提醒,任务照常执行', 'ok')
    }
  })
}

function bindNotifications(): void {
  // 通知设置:全部即改即存(与其他配置一致)。
  bindCheckboxFields({
    'notify-enabled': 'enabled',
    'notify-approval': 'approval',
    'notify-question': 'question',
    'notify-task-done': 'taskDone',
    'notify-task-fail': 'taskFail',
    'notify-update': 'update',
    'notify-quiet': 'quietHoursEnabled',
    'notify-urgent-bypass': 'urgentBypassQuiet',
  }, (patch) => saveNotificationConfig(patch))
  input('notify-quiet-start').addEventListener('change', () => void saveNotificationConfig({ quietStart: Number(input('notify-quiet-start').value) }))
  input('notify-quiet-end').addEventListener('change', () => void saveNotificationConfig({ quietEnd: Number(input('notify-quiet-end').value) }))
}

function bindMaintenance(): void {
  const operation = (button: string, run: () => Promise<string>): void => {
    $id(button).addEventListener('click', async () => {
      const status = $id('config-status')
      status.textContent = '正在处理…'
      try {
        status.textContent = await run()
      } catch (error) {
        status.textContent = '操作失败，未完成。' + String(error)
      }
    })
  }
  operation('btn-config-backup', async () => '已备份到 ' + await API.config.backup())
  operation('btn-config-export', async () => {
    const path = await API.config.exportSafe()
    return path === null ? '已取消导出' : '已导出偏好到 ' + path
  })
  const restore = async (mode: 'portable' | 'local'): Promise<string> => {
    if (await API.config.importSafe(mode) === null) return '已取消导入'
    await Promise.all([loadHarnessConfig(), loadAppearance(), loadScreensaverConfig(), loadNotificationConfig(), loadUpdateInfo(), loadUsageConfig()])
    return '已导入，部分设置将在重启后生效。'
  }
  operation('btn-config-import', () => restore('portable'))
  operation('btn-config-restore', () => restore('local'))
  $id('btn-diagnostics').addEventListener('click', async () => {
    const report = await API.diagnostics.collect()
    $id('diagnostics-report').textContent = JSON.stringify(report, null, 2)
  })
  $id('btn-diagnostics-export').addEventListener('click', async () => {
    const path = await API.diagnostics.export()
    $id('diagnostics-report').textContent = path === null ? '已取消导出' : `已导出:${path}`
  })
}

function bindBotPrompt(): void {
  $id('bot-chat-prompt').addEventListener('change', async () => {
    try {
      await API.bot.setConfig({ chatPrompt: ($id('bot-chat-prompt') as HTMLTextAreaElement).value.trim() })
      toast('对话模式提示词已保存', 'ok')
    } catch (error) {
      toast('对话模式提示词未保存。' + String(error), 'error')
    }
  })
  // 机器人指令集(桌面端可查看)
  $id('btn-bot-help').addEventListener('click', async () => {
    const pre = $id('bot-help-text')
    if (!pre.classList.contains('hidden')) {
      pre.classList.add('hidden')
      return
    }
    pre.textContent = '加载中…'
    pre.classList.remove('hidden')
    try {
      pre.textContent = await API.bot.help()
    } catch (error) {
      pre.textContent = '加载失败:' + String(error)
    }
  })
}

function bindQQOnboard(): void {
  let onboardTimer: number | null = null
  const clearOnboardTimer = () => {
    if (onboardTimer !== null) { window.clearInterval(onboardTimer); onboardTimer = null }
  }
  const showOnboard = (visible: boolean) => {
    $id('qq-onboard-area').classList.toggle('hidden', !visible)
    $id('btn-qq-onboard-cancel').classList.toggle('hidden', !visible)
    input('btn-qq-onboard').disabled = visible
  }
  const pollOnboard = () => {
    void API.qq.onboardStatus().then((progress) => {
      if (progress === null) return
      const statusEl = $id('qq-onboard-status')
      const qrImg = $id('qq-onboard-qr') as HTMLImageElement
      if (progress.status === 'pending') {
        // 二维码更新(过期自动刷新):重新赋值图片并提示。
        if (progress.qrDataUrl !== null && progress.qrDataUrl !== qrImg.src) {
          qrImg.src = progress.qrDataUrl
          statusEl.textContent = qrImg.src === '' ? '正在生成二维码…' : '请用手机 QQ 扫描二维码,并在手机端确认绑定'
        } else if (statusEl.textContent === '') {
          statusEl.textContent = '请用手机 QQ 扫描二维码,并在手机端确认绑定'
        }
      } else if (progress.status === 'completed') {
        clearOnboardTimer()
        showOnboard(false)
        statusEl.textContent = `✓ 绑定成功(扫码者 ${progress.userOpenid ?? '?'}),凭据已自动填入并重启机器人`
        void loadQQConfig()
      } else if (progress.status === 'expired') {
        // 过期:主进程会自动刷新新码,这里提示并继续轮询。
        statusEl.textContent = progress.error ?? '二维码已过期,正在自动刷新…'
      } else {
        clearOnboardTimer()
        showOnboard(false)
        statusEl.textContent = '扫码失败:' + (progress.error ?? '未知错误')
      }
    }).catch(() => {})
  }
  $id('btn-qq-onboard').addEventListener('click', async () => {
    showOnboard(true)
    const qrImg = $id('qq-onboard-qr') as HTMLImageElement
    qrImg.src = ''
    $id('qq-onboard-status').textContent = '正在生成二维码…'
    try {
      const progress = await API.qq.onboardStart()
      if (progress.qrDataUrl !== null) qrImg.src = progress.qrDataUrl
      if (progress.status !== 'pending') {
        pollOnboard()
      } else {
        clearOnboardTimer()
        onboardTimer = window.setInterval(pollOnboard, 2000)
        pollOnboard()
      }
    } catch (error) {
      showOnboard(false)
      $id('qq-onboard-status').textContent = '启动扫码失败:' + String(error)
    }
  })
  $id('btn-qq-onboard-cancel').addEventListener('click', () => {
    void API.qq.onboardCancel()
    clearOnboardTimer()
    showOnboard(false)
  })
}

function bindTelegram(): void {
  const tgConfigFail = (error: unknown): void => {
    toast(`Telegram 设置保存失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    void loadTelegramConfig()
  }
  input('tg-enabled').addEventListener('change', async () => {
    try {
      await API.telegram.setConfig({ enabled: input('tg-enabled').checked })
      await loadTelegramConfig()
    } catch (error) { tgConfigFail(error) }
  })
  input('tg-token').addEventListener('change', async () => {
    try {
      await API.telegram.setConfig({ token: input('tg-token').value.trim() })
      await loadTelegramConfig()
    } catch (error) { tgConfigFail(error) }
  })
  input('tg-users').addEventListener('change', async () => {
    try {
      await API.telegram.setConfig({ allowedUserIds: input('tg-users').value.trim() })
      clearTgBindTimer()
      await loadTelegramConfig()
    } catch (error) { tgConfigFail(error) }
  })
  input('tg-autochat').addEventListener('change', async () => {
    try { await API.telegram.setConfig({ autoChat: input('tg-autochat').checked }) } catch (error) { tgConfigFail(error) }
  })
  input('tg-report').addEventListener('change', async () => {
    try {
      await API.telegram.setConfig({ report: input('tg-report').checked })
      toast(input('tg-report').checked ? '已开启主动汇报(完成/失败/审批/提问)' : '已关闭主动汇报', 'ok')
    } catch (error) { tgConfigFail(error) }
  })
  $id('btn-tg-bind').addEventListener('click', async () => {
    const result = await API.telegram.bindStart()
    toast(result.message, result.ok ? 'ok' : 'error')
    await loadTelegramConfig()
    if (result.ok) startTgBindPoll()
  })
  $id('btn-tg-bind-confirm').addEventListener('click', async () => {
    try {
      const diag = await API.telegram.diag()
      if (diag.bindOffer === null) {
        toast('没有待确认的 ID,请重新开始绑定', 'error')
        return
      }
      input('tg-users').value = String(diag.bindOffer)
      await API.telegram.setConfig({ allowedUserIds: String(diag.bindOffer) })
      clearTgBindTimer()
      toast(`已绑定 ID ${diag.bindOffer},机器人启用(仅服务该 ID)`, 'ok')
      await loadTelegramConfig()
    } catch (error) {
      toast('绑定失败:' + String(error), 'error')
    }
  })
  $id('btn-tg-bind-cancel').addEventListener('click', async () => {
    await API.telegram.bindCancel()
    clearTgBindTimer()
    await loadTelegramConfig()
  })
}

function bindUpdate(): void {
  $id('btn-check-update').addEventListener('click', async () => {
    $id('update-info').textContent = '正在检查更新…'
    try {
      const info = await API.updater.check()
      displayUpdate(info)
      if (info.hasUpdate) toast(`发现新版本 v${info.latest}`, 'ok')
    } catch (error) {
      $id('update-info').textContent = '检查失败,请检查网络'
      toast(`检查更新失败:${String(error)}`, 'error')
    }
  })
  $id('btn-open-release').addEventListener('click', () => void API.updater.openRelease())
  input('upd-autocheck').addEventListener('change', async () => {
    const autoCheck = input('upd-autocheck').checked
    try {
      await API.updater.setConfig({ autoCheck })
      toast(autoCheck ? '已开启启动时自动检查更新' : '已关闭自动检查更新', 'ok')
    } catch {
      toast('更新设置未保存，请检查数据目录是否可写。', 'error')
      await loadUpdateInfo()
    }
  })
}

function bindAppearance(): void {
  $id('btn-wall-window').addEventListener('click', () => void pickWallpaper('window'))
  $id('btn-wall-window-clear').addEventListener('click', () => void clearWallpaper('window'))
  $id('btn-wall-phone').addEventListener('click', () => void pickWallpaper('phone'))
  $id('btn-wall-phone-clear').addEventListener('click', () => void clearWallpaper('phone'))
  $id('btn-wall-screensaver').addEventListener('click', () => void pickWallpaper('screensaver'))
  $id('btn-wall-screensaver-clear').addEventListener('click', () => void clearWallpaper('screensaver'))
  bindWallpaperEditor()
  let maskTimer: ReturnType<typeof setTimeout> | null = null
  input('wall-mask').addEventListener('input', () => {
    document.body.style.setProperty('--wallpaper-mask', input('wall-mask').value)
    if (maskTimer !== null) clearTimeout(maskTimer)
    maskTimer = setTimeout(() => {
      void API.appearance.setMask(Number(input('wall-mask').value)).catch(() => { /* 忽略 */ })
    }, 400)
  })
}

function bindScreensaver(): void {
  input('ss-enabled').addEventListener('change', () =>
    void saveScreensaverConfig({ enabled: input('ss-enabled').checked }))
  input('ss-idle').addEventListener('change', () =>
    void saveScreensaverConfig({ idleMinutes: Math.max(1, Number(input('ss-idle').value) || 5) }))
  $id('btn-ss-now').addEventListener('click', () => {
    void API.screensaver.activate().then(() => {
      toast('AI 屏保已启动,点击或按键退出', 'ok')
    }).catch((error: unknown) => {
      toast(`启动失败:${error instanceof Error ? error.message : String(error)}`, 'error')
    })
  })
  $id('btn-ss-register').addEventListener('click', () => {
    void API.screensaver.registerSystem().then((result) => {
      toast(result.message, result.ok ? 'ok' : 'error')
      void loadRegistered()
    })
  })
  $id('btn-ss-unregister').addEventListener('click', () => {
    void API.screensaver.unregisterSystem().then((result) => {
      toast(result.message, result.ok ? 'ok' : 'error')
      void loadRegistered()
    })
  })
}

function bindHarnessConfig(): void {
  for (const id of ['cfg-command', 'cfg-dshhome', 'cfg-cwd', 'cfg-autostart']) {
    input(id).addEventListener('input', () => {
      harnessSaveId++
      $id('cfg-status').textContent = '有未保存的修改'
    })
    input(id).addEventListener('change', () => void saveHarnessConfig())
  }

  // 命令模板:锁定的官方版本 / 本机仓库,填入命令框。
  initCommandTemplate('cfg-command-preset', 'cfg-command')
}

function bind(): void {
  bindWebview()
  bindTopBar()
  bindHarness()
  bindRemote()
  bindQQ()
  bindBudget()
  bindNotifications()
  bindMaintenance()
  bindBotPrompt()
  bindQQOnboard()
  bindTelegram()
  bindUpdate()
  bindAppearance()
  bindScreensaver()
  bindHarnessConfig()
}

/**
 * 配置恢复提示:配置文件损坏被隔离、或从备份回退时,明确告知用户。
 * 静默回默认值会让用户以为"设置莫名重置",因此这里必须显式提示。
 */
async function showRecoveryNotice(): Promise<void> {
  try {
    const notice = await API.app.recoveryNotice()
    if (notice === null || notice === '') return
    toast(notice, 'error')
  } catch {
    // 提示获取失败不影响其它功能。
  }
}

function init(): void {
  bind()
  void showRecoveryNotice()
  void refreshStatus()
  setInterval(() => void refreshStatus(), 2000)
  void loadAppearance()
  initPet()
}

// ---- 桌面宠物(小鲸鱼) ----

let petBusy = false
let petVisible = localStorage.getItem('dsh-pet') === '1'

function initPet(): void {
  const canvas = $id('pet-canvas') as HTMLCanvasElement
  const ctx = canvas.getContext('2d')
  if (ctx === null) return
  const toggle = input('pet-enabled')
  toggle.checked = petVisible
  canvas.classList.toggle('hidden', !petVisible)

  const x = canvas.width / 2
  const y = canvas.height / 2
  let t = 0
  let dragging = false
  let dx = 0
  let dy = 0

  // Gemini 生成的鲸鱼图(assets/pet-whale.svg),加载完成后替换手绘。
  const whaleImg = new Image()
  whaleImg.src = 'assets/pet-whale.svg'
  let whaleReady = false
  whaleImg.onload = () => { whaleReady = true }

  let animation = 0
  const draw = (): void => {
    t += 0.05
    const speed = petBusy ? 2.2 : 0.8
    const sway = Math.sin(t * speed) * (petBusy ? 0.22 : 0.12)
    const bob = Math.sin(t * speed * 1.7) * 3
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.save()
    ctx.translate(x, y + bob)
    ctx.rotate(sway)
    if (whaleReady) {
      const size = 112
      ctx.drawImage(whaleImg, -size / 2, -size / 2, size, size)
    } else {
      // 手绘回退(图片未加载完成)
      // 尾巴
      ctx.fillStyle = '#2f6fb2'
      ctx.beginPath()
      ctx.moveTo(-22, 0)
      ctx.lineTo(-36, -12 + Math.sin(t * speed * 2) * 4)
      ctx.lineTo(-36, 12 + Math.sin(t * speed * 2 + 1) * 4)
      ctx.closePath()
      ctx.fill()
      // 身体
      const grad = ctx.createLinearGradient(-20, -14, 20, 14)
      grad.addColorStop(0, '#3d7fd4')
      grad.addColorStop(1, '#1f4e8c')
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.ellipse(0, 0, 24, 15, 0, 0, Math.PI * 2)
      ctx.fill()
      // 鳍
      ctx.fillStyle = '#2a62ab'
      ctx.beginPath()
      ctx.moveTo(2, 8)
      ctx.quadraticCurveTo(12, 14, 18, 8)
      ctx.quadraticCurveTo(10, 6, 2, 8)
      ctx.fill()
      // 眼睛
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(12, -4, 5.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#12233f'
      ctx.beginPath()
      ctx.arc(13.5, -4, 2.6, 0, Math.PI * 2)
      ctx.fill()
      // 腮红/嘴
      ctx.strokeStyle = '#7fb2e8'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(15, 3, 4, -0.4, 0.9)
      ctx.stroke()
    }
    ctx.restore()

    // 冒泡(忙碌时更频繁)
    if (Math.random() < (petBusy ? 0.16 : 0.05)) {
      bubbles.push({ by: y - 16, bx: x + 8 + Math.random() * 8, r: 1.5 + Math.random() * 2 })
    }
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i]
      b.by -= 0.8
      b.bx += Math.sin(t + i) * 0.2
      if (b.by < 0) bubbles.splice(i, 1)
      else {
        ctx.strokeStyle = 'rgba(180,220,255,0.7)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.arc(b.bx, b.by, b.r, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
    animation = requestAnimationFrame(draw)
  }
  const bubbles: Array<{ by: number; bx: number; r: number }> = []
  if (petVisible) animation = requestAnimationFrame(draw)

  // 拖动(移动 canvas 元素本身,绘制坐标保持中心)
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true
    const rect = canvas.getBoundingClientRect()
    dx = e.clientX - rect.left
    dy = e.clientY - rect.top
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return
    canvas.style.left = `${Math.max(0, Math.min(innerWidth - canvas.offsetWidth, e.clientX - dx))}px`
    canvas.style.top = `${Math.max(0, Math.min(innerHeight - canvas.offsetHeight, e.clientY - dy))}px`
    canvas.style.right = 'auto'
    canvas.style.bottom = 'auto'
  })
  canvas.addEventListener('lostpointercapture', () => { dragging = false })
  canvas.addEventListener('dblclick', () => toggle.click())
  toggle.addEventListener('change', () => {
    petVisible = toggle.checked
    localStorage.setItem('dsh-pet', petVisible ? '1' : '0')
    canvas.classList.toggle('hidden', !petVisible)
    cancelAnimationFrame(animation)
    if (petVisible) {
      place()
      animation = requestAnimationFrame(draw)
    }
  })
  // 常驻右下角(未拖动时)
  const place = (): void => {
    if (dragging) return
    // 恢复 CSS 定义的位置，保留窄窗口的缩放和边距。
    for (const property of ['left', 'top', 'right', 'bottom']) canvas.style.removeProperty(property)
  }
  place()
  window.addEventListener('resize', place)
}

init()

})()
