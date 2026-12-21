/** Harness 页面专用沙箱。不能复用主窗口的 dshDesktop（官方客户端也使用该名字）。 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

const page = globalThis as typeof globalThis & {
  location: { origin: string }
  document: { documentElement?: { style: { setProperty(name: string, value: string): void } } }
  navigator: { userActivation?: { isActive: boolean } }
}

function requireClick(): void {
  if (!page.navigator.userActivation?.isActive) throw new Error('需要用户操作')
}

// 每次调用还要由主进程核验来源、主帧和当前托管服务端口。
if (process.isMainFrame && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(page.location.origin)) {
  // 仅接收外壳传来的数值，拖动时不重载图片，也不向网页增加桥接 API。
  ipcRenderer.on('desktop-wallpaper:mask', (_event: IpcRendererEvent, value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 0.9) return
    page.document.documentElement?.style.setProperty('--dsh-wallpaper-mask', String(value))
  })
  // 即使 bundle 启动失败或尚未注册，也立即应答，外壳无需等待导航超时。
  type Navigate = (target: 'desktop' | 'models') => boolean
  let navigate: Navigate | undefined
  ipcRenderer.on('desktop-settings:navigate', (_event: IpcRendererEvent, target: string, request: number) => {
    if (target !== 'desktop' && target !== 'models') return
    let handled = false
    try { handled = navigate?.(target) === true } catch { /* 外壳将回退到本地设置 */ }
    ipcRenderer.sendToHost('desktop-settings:navigated', request, handled)
  })
  contextBridge.exposeInMainWorld('dshDesktopSettings', {
    version: 1,
    read: () => ipcRenderer.invoke('desktop-settings:read'),
    open: (panel: string) => {
      requireClick()
      return ipcRenderer.invoke('desktop-settings:open', panel)
    },
    setEnabled: (panel: string, enabled: boolean) => {
      requireClick()
      return ipcRenderer.invoke('desktop-settings:enabled', panel, enabled)
    },
    onRefresh: (refresh: () => void) => {
      const listener = (): void => refresh()
      ipcRenderer.on('desktop-settings:refresh', listener)
      return () => { ipcRenderer.removeListener('desktop-settings:refresh', listener) }
    },
    onNavigate: (listener: Navigate) => {
      navigate = listener
      return () => { if (navigate === listener) navigate = undefined }
    },
  })
}
