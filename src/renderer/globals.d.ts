/**
 * 渲染进程全局类型声明(纯类型,无运行时代码)。
 */

interface HarnessStatus {
  state: 'idle' | 'running' | 'starting' | 'stopping' | 'stopped' | 'error'
  baseUrl: string
  error: string | null
  managed: boolean
  pid: number | null
  modelsRevision: number
}

interface ModelOptionView {
  id: string
  name?: string
  models: Array<{ id: string; name?: string }>
}

interface ModelsListResult {
  groups: ModelOptionView[]
  failures: Array<{ id: string; name: string; message: string }>
  selected: { provider: string; model: string; reasoningEffort?: string } | null
}

interface ScreensaverConfigView {
  enabled: boolean
  idleMinutes: number
}

interface WallpaperSpecView {
  path: string | null
  position: { x: number; y: number }
}

interface AppearanceConfigView {
  window: WallpaperSpecView
  phone: WallpaperSpecView
  screensaver: WallpaperSpecView
  mask: number
}

interface RemoteConfigView {
  enabled: boolean
  port: number
  bindHost: string
  https: boolean
  paused: boolean
  pauseOnLock: boolean
  blacklistedDevices: Array<{ id: string; label: string; address: string; blockedAt: number }>
  token: string
  expiresAt: number | null
  presetWorkspaceRoots: string[]
  /**
   * 已连接(已知)设备:带 x-dsh-device 的客户端首次连接即自动登记,桌面端据此暂停/拉黑。
   * 授权只由令牌决定;`approvedAt` 是配置里的历史字段名,现表示首次登记时间。
   */
  approvedDevices: Array<{ id: string; label: string; address: string; approvedAt: number; lastSeenAt: number; paused?: boolean }>
}

interface QQConfigView {
  enabled: boolean
  appId: string
  appSecret: string
  allowedUserIds: string
  acknowledgedFriendSetting: boolean
  defaultTarget: string
  autoChat: boolean
  report: boolean
}

interface QQDiagView {
  configured: boolean
  connected: boolean
  readyAt: number | null
  /** 门禁未就绪:尚未确认平台侧已关闭「允许被添加为好友」,机器人不启动。 */
  locked: boolean
  /** 白名单是否已配置;false = 留空不限制。 */
  restricted: boolean
  lastError: { at: number; action: string; detail: string; hint: string } | null
  deniedUsers: Array<{ id: string; at: number }>
}

interface TelegramDiagView {
  configured: boolean
  started: boolean
  locked: boolean
  bindUntilAt: number | null
  bindOffer: number | null
  lastError: { at: number; action: string; detail: string } | null
  lastIncomingAt: number | null
  deniedChats: Array<{ id: number; at: number }>
}

interface OnboardProgressView {
  status: 'pending' | 'completed' | 'expired' | 'error'
  qrDataUrl: string | null
  appId?: string
  appSecret?: string
  userOpenid?: string
  error?: string
}

interface TelegramConfigView {
  enabled: boolean
  token: string
  allowedUserIds: string
  autoChat: boolean
  report: boolean
}

interface BotPromptConfigView {
  taskPrompt: string
  chatPrompt: string
}

interface DesktopApi {
  onDesktopPanel(open: (panel: string) => void): void
  bot: {
    getConfig(): Promise<BotPromptConfigView>
    setConfig(patch: { taskPrompt?: string; chatPrompt?: string }): Promise<BotPromptConfigView>
    help(): Promise<string>
  }
  notifications: {
    getConfig(): Promise<{ enabled: boolean; approval: boolean; question: boolean; taskDone: boolean; taskFail: boolean; update: boolean; quietHoursEnabled: boolean; quietStart: number; quietEnd: number; urgentBypassQuiet: boolean }>
    setConfig(patch: object): Promise<unknown>
  }
  usage: {
    getConfig(): Promise<{ multiplier: number; inputPricePerM: number; outputPricePerM: number; cachePricePerM: number; dailyBudget: number; monthlyBudget: number; onExceed: 'notify' | 'block' }>
    setConfig(patch: { multiplier?: number; dailyBudget?: number; monthlyBudget?: number; onExceed?: 'notify' | 'block' }): Promise<{ multiplier: number; inputPricePerM: number; outputPricePerM: number; cachePricePerM: number; dailyBudget: number; monthlyBudget: number; onExceed: 'notify' | 'block' }>
  }
  config: {
    backup(): Promise<string>
    exportSafe(): Promise<string | null>
    importSafe(mode?: 'portable' | 'local'): Promise<true | null>
  }
  diagnostics: {
    collect(): Promise<Record<string, unknown>>
    export(): Promise<string | null>
  }
  harness: {
    getStatus(): Promise<HarnessStatus>
    webUiUrl(): Promise<string | null>
    getConfig(): Promise<unknown>
    setConfig(patch: object): Promise<HarnessStatus>
    restart(): Promise<void>
    getLogs(): Promise<string[]>
    openWebUi(): Promise<void>
  }
  models: {
    list(): Promise<ModelsListResult>
    setDefault(provider: string, model: string): Promise<void>
  }
  screensaver: {
    getConfig(): Promise<ScreensaverConfigView>
    setConfig(patch: object): Promise<ScreensaverConfigView>
    activate(): Promise<void>
    registerSystem(): Promise<{ ok: boolean; message: string }>
    unregisterSystem(): Promise<{ ok: boolean; message: string }>
    systemRegistered(): Promise<{ owner: 'own' | 'other' | 'unset' | 'unknown'; canRestore: boolean }>
  }
  remote: {
    getConfig(): Promise<RemoteConfigView>
    setConfig(patch: object): Promise<RemoteConfigView>
    lanAddresses(): Promise<string[]>
    /** listenHost 为 null 时不可配对，addresses 只含绑定的局域网地址。 */
    state(): Promise<{
      enabled: boolean; paused: boolean; label: string; bindHost: string; listenHost: string | null
      lastError: string | null; port: number; addresses: string[]; https: boolean; expiresAt: number | null
    }>
    httpsCertInfo(): Promise<{ enabled: boolean; fingerprint: string | null; hosts: string[] }>
    pairUrl(): Promise<string>
    qrDataUrls(): Promise<Array<{ address: string; url: string; dataUrl: string | null }>>
    approvedDevices(): Promise<RemoteConfigView['approvedDevices']>
    revokeDevice(id: string): Promise<void>
    setPaused(paused: boolean): Promise<void>
    pauseDevice(id: string): Promise<void>
    resumeDevice(id: string): Promise<void>
    blacklistDevice(id: string): Promise<void>
    unblacklistDevice(id: string): Promise<void>
    blacklistedDevices(): Promise<Array<{ id: string; label: string; address: string; blockedAt: number }>>
  }
  dialog: {
    pickDirectories(): Promise<string[]>
  }
  qq: {
    getConfig(): Promise<QQConfigView>
    setConfig(patch: object): Promise<QQConfigView>
    diag(): Promise<QQDiagView>
    onboardStart(): Promise<OnboardProgressView>
    onboardStatus(): Promise<OnboardProgressView | null>
    onboardCancel(): Promise<void>
  }
  telegram: {
    getConfig(): Promise<TelegramConfigView>
    setConfig(patch: object): Promise<TelegramConfigView>
    diag(): Promise<TelegramDiagView>
    bindStart(): Promise<{ ok: boolean; message: string }>
    bindCancel(): Promise<{ ok: boolean; message: string }>
  }
  appearance: {
    getConfig(): Promise<AppearanceConfigView>
    pickSource(kind: 'window' | 'phone' | 'screensaver'): Promise<{ path: string } | null>
    saveWallpaper(
      kind: 'window' | 'phone' | 'screensaver',
      dataUrl: string,
      position: { x: number; y: number },
    ): Promise<WallpaperSpecView>
    clear(kind: 'window' | 'phone' | 'screensaver'): Promise<WallpaperSpecView>
    setMask(mask: number): Promise<AppearanceConfigView>
    wallpaperData(kind: 'window' | 'phone' | 'screensaver'): Promise<{
      dataUrl: string | null
      position: { x: number; y: number }
    }>
    listPacks(): Promise<Array<{ id: string; files: Record<string, string> }>>
    applyPack(id: string): Promise<AppearanceConfigView>
  }
  app: {
    info(): Promise<{ version: string; commit: string; builtAt: number }>
    recoveryNotice(): Promise<string | null>
    openDataFolder(): Promise<{ opened: boolean; path: string; error: string }>
    exportLogs(): Promise<{ ok: boolean; target: string; copied: string[]; error?: string } | null>
  }
  updater: {
    getInfo(): Promise<{ current: string; latest: string | null; url: string | null; checkedAt: number; hasUpdate: boolean }>
    check(): Promise<{ current: string; latest: string | null; url: string | null; checkedAt: number; hasUpdate: boolean }>
    getConfig(): Promise<{ autoCheck: boolean }>
    setConfig(patch: { autoCheck?: boolean }): Promise<{ autoCheck: boolean }>
    openRelease(): Promise<void>
  }
}

/** Electron <webview> 元素的极简结构类型(渲染进程不引入 Electron 类型)。 */
interface WebviewElement extends HTMLElement {
  src: string
  send(channel: string, ...args: unknown[]): Promise<void>
  loadURL(url: string): Promise<void>
  getURL(): string
  insertCSS(css: string): Promise<string>
  removeInsertedCSS(key: string): Promise<void>
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void
}

interface Window {
  dshDesktop: DesktopApi
  /** 屏保窗口专用最小桥(src/screensaver-preload.ts),仅屏保页可见。 */
  dshScreen: {
    wallpaper(): Promise<{ dataUrl: string | null; position?: { x: number; y: number } }>
    appearance(): Promise<{ mask: number }>
    exit(): Promise<void>
  }
}
