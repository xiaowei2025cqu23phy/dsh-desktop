/**
 * 主窗口:原生控制条(模型切换、屏保、设置)+ 内嵌 harness Web UI(webview)。
 */

import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { attachSettingsBridge, type DesktopSettingsDeps } from './settings-bridge'

/** 托盘、通知和二次启动只认主窗口，不能误把全屏屏保当成主窗口。 */
export function mainWindowPresenter(create: () => BrowserWindow): () => void {
  let current: BrowserWindow | null = null
  return () => {
    if (!current || current.isDestroyed()) {
      const win = create()
      current = win
      win.once('closed', () => { if (current === win) current = null })
    }
    if (current.isMinimized()) current.restore()
    current.show()
    current.focus()
  }
}

export function createMainWindow(deps: DesktopSettingsDeps): BrowserWindow {
  const { config } = deps
  const saved = config.get().window ?? { width: 1280, height: 800 }
  const win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    minWidth: 960,
    minHeight: 600,
    title: 'DeepSeek Harness Desktop',
    backgroundColor: '#0b0e14',
    autoHideMenuBar: true,
    icon: join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  })
  win.setMenu(null)
  attachSettingsBridge(win.webContents, deps)
  // 记忆窗口尺寸(防抖 500ms 落盘)。
  let resizeTimer: ReturnType<typeof setTimeout> | null = null
  const saveSize = (): void => {
    if (win.isDestroyed() || win.isFullScreen()) return
    const [width, height] = win.getSize()
    try {
      config.update('window', { width, height })
    } catch (error) {
      console.warn('[window] 未能保存窗口尺寸', String(error))
    }
  }
  win.on('resize', () => {
    if (resizeTimer !== null) clearTimeout(resizeTimer)
    resizeTimer = setTimeout(saveSize, 500)
  })
  win.on('close', () => {
    if (resizeTimer !== null) clearTimeout(resizeTimer)
    saveSize()
  })
  void win.loadFile(join(__dirname, '..', 'renderer', 'index.html'))
  return win
}
