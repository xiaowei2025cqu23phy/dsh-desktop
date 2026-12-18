/** 只向主窗口的 Harness guest 授予本地面板导航和三个布尔偏好。 */
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { join } from 'node:path'
import type { ConfigStore } from './config'
import type { HarnessManager } from './harness'
import type { ScreensaverController } from './screensaver'

export interface DesktopSettingsDeps {
  config: ConfigStore
  harness: HarnessManager
  screensaver: ScreensaverController
}

const PANELS = new Set([
  'wallpaper', 'screensaver', 'notifications', 'usage', 'remote', 'qq', 'telegram',
  'webhook', 'harness', 'backup', 'diagnostics', 'logs', 'updates',
])

export function attachSettingsBridge(host: WebContents, deps: DesktopSettingsDeps): void {
  host.on('will-attach-webview', (_event, preferences) => {
    // 主窗口只有一个 webview。固定其 preload，不接受页面提供的路径或 Node 权限。
    preferences.preload = join(__dirname, '..', 'harness-preload.js')
    preferences.sandbox = true
    preferences.contextIsolation = true
    preferences.nodeIntegration = false
    preferences.nodeIntegrationInSubFrames = false
    preferences.webviewTag = false
  })

  host.on('did-attach-webview', (_event, guest) => {
    // 以本次子进程的实际地址为准。切换端口后旧文档、子帧及其它回环服务都没有权限。
    const authorize = (event: IpcMainInvokeEvent): void => {
      const frame = event.senderFrame
      const status = deps.harness.status()
      if (host.isDestroyed() || guest.hostWebContents !== host || event.sender !== guest ||
        !frame || frame !== guest.mainFrame || status.state !== 'running' ||
        new URL(frame.url).origin !== status.baseUrl) {
        throw new Error('桌面端设置仅供当前托管页面使用')
      }
    }
    const read = () => {
      const { notifications, screensaver, updater } = deps.config.get()
      return {
        screensaver: screensaver.enabled === true,
        notifications: notifications.enabled === true,
        updates: updater.autoCheck === true,
      }
    }
    // WebContents 级 handler 与该 guest 同生共死。永不把 config、令牌或任意 IPC 转发给页面。
    guest.ipc.handle('desktop-settings:read', event => {
      authorize(event)
      return read()
    })
    guest.ipc.handle('desktop-settings:open', (event, panel: unknown) => {
      authorize(event)
      if (typeof panel !== 'string' || !PANELS.has(panel)) throw new Error('未知的桌面端设置面板')
      host.send('desktop-settings:panel', panel)
    })
    guest.ipc.handle('desktop-settings:enabled', (event, panel: unknown, enabled: unknown) => {
      authorize(event)
      if (typeof enabled !== 'boolean') throw new Error('无效的开关状态')
      switch (panel) {
        case 'screensaver': deps.screensaver.setConfig({ enabled }); break
        case 'notifications': deps.config.update('notifications', { enabled }); break
        case 'updates': deps.config.update('updater', { autoCheck: enabled }); break
        default: throw new Error('该功能只能在桌面端面板中设置')
      }
      return read()
    })
  })
}
