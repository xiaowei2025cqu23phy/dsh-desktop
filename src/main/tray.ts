/**
 * 系统托盘:常驻后台,提供快速操作。
 */

import { Menu, Tray, app, nativeImage, shell } from 'electron'
import { join } from 'node:path'
import type { HarnessManager } from './harness'
import type { ScreensaverController } from './screensaver'
import type { UpdateChecker } from './updater'

export interface TrayDeps {
  harness: HarnessManager
  screensaver: ScreensaverController
  updater?: UpdateChecker
  /** 远程访问暂停开关(桌面端掌握连接控制权)。 */
  remoteControl?: { state: () => { enabled: boolean; paused: boolean; label: string; lastError: string | null }; toggle: () => void }
  showMainWindow: () => void
  openWebUi: () => void
  quit: () => void
}

export class AppTray {
  private tray: Tray | null = null
  /** 绑定后的刷新回调(与 on 时同一引用,dispose 时据此移除监听)。 */
  private onStatus = (): void => this.refresh()
  private onLog = (): void => this.refresh()

  constructor(private deps: TrayDeps) {
    this.deps.harness.on('status', this.onStatus)
    this.deps.harness.on('log', this.onLog)
  }

  create(): void {
    const iconPath = join(__dirname, '..', '..', 'assets', 'tray.png')
    const icon = nativeImage.createFromPath(iconPath)
    const tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
    this.tray = tray
    tray.setToolTip('DeepSeek Harness Desktop')
    this.refresh()
  }

  refresh(): void {
    if (this.tray === null) return
    const status = this.deps.harness.status()
    const stateLabel: Record<string, string> = {
      idle: '未启动',
      running: '运行中',
      starting: '启动中…',
      stopping: '停止中…',
      stopped: '已停止',
      error: '错误',
    }
    const hasUpdate = this.deps.updater?.hasUpdate() === true
    const updateInfo = this.deps.updater?.getInfo()
    const remote = this.deps.remoteControl?.state()
    const remotePaused = remote?.enabled && remote.paused
    const menu = Menu.buildFromTemplate([
      { label: `DeepSeek Harness Desktop — ${stateLabel[status.state] ?? status.state}`, enabled: false },
      { label: `地址:${status.baseUrl}`, enabled: false },
      ...(remote ? [{ label: `远程访问 · ${remote.label}${remote.lastError ? '（请查看手机访问设置）' : ''}`, enabled: false }] : []),
      ...(hasUpdate && updateInfo !== undefined
        ? [
            { type: 'separator' as const },
            {
              label: `⬆ 发现新版本 v${updateInfo.latest}(当前 v${updateInfo.current})`,
              click: () => {
                if (updateInfo.url !== null) void shell.openExternal(updateInfo.url)
              },
            },
          ]
        : []),
      { type: 'separator' },
      { label: '显示主窗口', click: () => this.deps.showMainWindow() },
      { label: '打开 Web UI', click: () => this.deps.openWebUi() },
      ...(remote?.enabled
        ? [
            {
              label: remotePaused ? '▶ 恢复远程访问' : '⏸ 暂停远程访问(立即断开)',
              click: () => this.deps.remoteControl!.toggle(),
            },
          ]
        : []),
      { type: 'separator' },
      {
        label: this.deps.screensaver.isActive() ? '退出 AI 屏保' : '立即启动 AI 屏保',
        click: () => {
          if (this.deps.screensaver.isActive()) {
            this.deps.screensaver.deactivate()
          } else {
            void this.deps.screensaver.activate().catch((error) => {
              console.error('[tray] 启动屏保失败:', error)
            })
          }
        },
      },
      { type: 'separator' },
      {
        label: '开机自动启动',
        type: 'checkbox',
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked })
        },
      },
      { type: 'separator' },
      { label: '退出', click: () => this.deps.quit() },
    ])
    this.tray.setContextMenu(menu)
    if (remotePaused) this.tray.setToolTip('DeepSeek Harness Desktop — 远程访问已暂停')
    else if (hasUpdate) this.tray.setToolTip(`DeepSeek Harness Desktop — 发现新版本 v${updateInfo?.latest}`)
    else this.tray.setToolTip('DeepSeek Harness Desktop')
  }

  dispose(): void {
    // 移除 harness 事件监听(否则每条 stdout 仍会触发 refresh,且 this 无法被回收)。
    this.deps.harness.off('status', this.onStatus)
    this.deps.harness.off('log', this.onLog)
    this.tray?.destroy()
    this.tray = null
  }
}
