/**
 * Preload:通过 contextBridge 暴露类型安全的桌面端 API。
 * 仅供本地主窗口使用。屏保和内嵌网页各有独立的最小 preload。
 */

import { contextBridge, ipcRenderer } from 'electron'

const api = {
  onDesktopPanel: (open: (panel: string) => void) => {
    ipcRenderer.on('desktop-settings:panel', (_event, panel: string) => open(panel))
  },
  harness: {
    getStatus: () => ipcRenderer.invoke('harness:getStatus'),
    webUiUrl: () => ipcRenderer.invoke('harness:webUiUrl'),
    getConfig: () => ipcRenderer.invoke('harness:getConfig'),
    setConfig: (patch: object) => ipcRenderer.invoke('harness:setConfig', patch),
    restart: () => ipcRenderer.invoke('harness:restart'),
    getLogs: () => ipcRenderer.invoke('harness:getLogs'),
    openWebUi: () => ipcRenderer.invoke('harness:openWebUi'),
  },
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    setDefault: (provider: string, model: string) => ipcRenderer.invoke('models:setDefault', provider, model),
  },
  screensaver: {
    getConfig: () => ipcRenderer.invoke('screensaver:getConfig'),
    setConfig: (patch: object) => ipcRenderer.invoke('screensaver:setConfig', patch),
    activate: () => ipcRenderer.invoke('screensaver:activate'),
    // 退出屏保由屏保窗口自己的最小 preload(src/screensaver-preload.ts)负责;
    // 主窗口不需要这个通道,故不在这里暴露。
    registerSystem: () => ipcRenderer.invoke('screensaver:registerSystem'),
    unregisterSystem: () => ipcRenderer.invoke('screensaver:unregisterSystem'),
    systemRegistered: () => ipcRenderer.invoke('screensaver:systemRegistered'),
  },
  remote: {
    getConfig: () => ipcRenderer.invoke('remote:getConfig'),
    setConfig: (patch: object) => ipcRenderer.invoke('remote:setConfig', patch),
    lanAddresses: () => ipcRenderer.invoke('remote:lanAddresses'),
    // 实际监听状态(与配置里的 bindHost 区分):监听失败或地址回退时如实反映。
    state: () => ipcRenderer.invoke('remote:state'),
    httpsCertInfo: () => ipcRenderer.invoke('remote:httpsCertInfo'),
    pairUrl: () => ipcRenderer.invoke('remote:pairUrl'),
    qrDataUrls: () => ipcRenderer.invoke('remote:qrDataUrls'),
    // 已连接设备:桌面端只用来暂停/拉黑(令牌有效即访问权)。
    approvedDevices: () => ipcRenderer.invoke('remote:approvedDevices'),
    revokeDevice: (id: string) => ipcRenderer.invoke('remote:revokeDevice', id),
    setPaused: (paused: boolean) => ipcRenderer.invoke('remote:setPaused', paused),
    pauseDevice: (id: string) => ipcRenderer.invoke('remote:pauseDevice', id),
    resumeDevice: (id: string) => ipcRenderer.invoke('remote:resumeDevice', id),
    blacklistDevice: (id: string) => ipcRenderer.invoke('remote:blacklistDevice', id),
    unblacklistDevice: (id: string) => ipcRenderer.invoke('remote:unblacklistDevice', id),
    blacklistedDevices: () => ipcRenderer.invoke('remote:blacklistedDevices'),
  },
  dialog: {
    pickDirectories: () => ipcRenderer.invoke('dialog:pickDirectories'),
  },
  qq: {
    getConfig: () => ipcRenderer.invoke('qq:getConfig'),
    setConfig: (patch: object) => ipcRenderer.invoke('qq:setConfig', patch),
    diag: () => ipcRenderer.invoke('qq:diag'),
    onboardStart: () => ipcRenderer.invoke('qq:onboardStart'),
    onboardStatus: () => ipcRenderer.invoke('qq:onboardStatus'),
    onboardCancel: () => ipcRenderer.invoke('qq:onboardCancel'),
  },
  telegram: {
    getConfig: () => ipcRenderer.invoke('telegram:getConfig'),
    setConfig: (patch: object) => ipcRenderer.invoke('telegram:setConfig', patch),
    diag: () => ipcRenderer.invoke('telegram:diag'),
    bindStart: () => ipcRenderer.invoke('telegram:bindStart'),
    bindCancel: () => ipcRenderer.invoke('telegram:bindCancel'),
  },
  bot: {
    getConfig: () => ipcRenderer.invoke('bot:getConfig'),
    setConfig: (patch: { taskPrompt?: string; chatPrompt?: string }) => ipcRenderer.invoke('bot:setConfig', patch),
    help: () => ipcRenderer.invoke('bot:help'),
  },
  notifications: {
    getConfig: () => ipcRenderer.invoke('notifications:getConfig'),
    setConfig: (patch: object) => ipcRenderer.invoke('notifications:setConfig', patch),
  },
  usage: {
    getConfig: () => ipcRenderer.invoke('usage:getConfig'),
    setConfig: (patch: { multiplier?: number; dailyBudget?: number; monthlyBudget?: number; onExceed?: 'notify' | 'block' }) =>
      ipcRenderer.invoke('usage:setConfig', patch),
  },
  diagnostics: {
    collect: () => ipcRenderer.invoke('diagnostics:collect'),
    export: () => ipcRenderer.invoke('diagnostics:export'),
  },
  config: {
    backup: () => ipcRenderer.invoke('config:backup'),
    exportSafe: () => ipcRenderer.invoke('config:exportSafe'),
    importSafe: (mode?: 'portable' | 'local') => ipcRenderer.invoke('config:importSafe', mode),
  },
  appearance: {
    getConfig: () => ipcRenderer.invoke('appearance:getConfig'),
    pickSource: (kind: 'window' | 'phone' | 'screensaver') => ipcRenderer.invoke('appearance:pickSource', kind),
    saveWallpaper: (kind: 'window' | 'phone' | 'screensaver', dataUrl: string, position: { x: number; y: number }) =>
      ipcRenderer.invoke('appearance:saveWallpaper', kind, dataUrl, position),
    clear: (kind: 'window' | 'phone' | 'screensaver') => ipcRenderer.invoke('appearance:clear', kind),
    setMask: (mask: number) => ipcRenderer.invoke('appearance:setMask', mask),
    wallpaperData: (kind: 'window' | 'phone' | 'screensaver') =>
      ipcRenderer.invoke('appearance:wallpaperData', kind),
    listPacks: () => ipcRenderer.invoke('appearance:listPacks'),
    applyPack: (id: string) => ipcRenderer.invoke('appearance:applyPack', id),
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    recoveryNotice: () => ipcRenderer.invoke('app:recoveryNotice'),
    // 应用自己的数据目录与日志导出:不依赖 harness,harness 挂掉时仍可用。
    openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
    exportLogs: () => ipcRenderer.invoke('app:exportLogs'),
  },
  updater: {
    getInfo: () => ipcRenderer.invoke('updater:getInfo'),
    check: () => ipcRenderer.invoke('updater:check'),
    getConfig: () => ipcRenderer.invoke('updater:getConfig'),
    setConfig: (patch: { autoCheck?: boolean }) => ipcRenderer.invoke('updater:setConfig', patch),
    openRelease: () => ipcRenderer.invoke('updater:openRelease'),
  },
}

contextBridge.exposeInMainWorld('dshDesktop', api)

export type DesktopApi = typeof api
