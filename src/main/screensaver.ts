/**
 * 屏保控制器。
 *
 * 屏保是**纯展示**:壁纸 + 时钟,不启动任何 agent 任务。空闲检测与 Windows 系统屏保
 * 注册(SCRNSAVE.EXE)都保留,所以它仍然是"替换系统屏保"的那块屏;只是不再替你在
 * 无人看管时空跑任务——那类需求交给定时任务与机器人通道,它们各自有开关与配额。
 *
 * 两种触发方式:
 * 1. 内置空闲检测:轮询 powerMonitor.getSystemIdleTime(),超过阈值后全屏显示;
 *    检测到用户活动(空闲时间回落)立即退出。
 * 2. Windows 系统屏保:注册表 SCRNSAVE.EXE 指向本应用,系统超时后用 `/s` 拉起。
 */

import { app, BrowserWindow, ipcMain, powerMonitor, screen } from 'electron'
import { join } from 'node:path'
import type { ConfigStore, ScreensaverConfig } from './config'
import { saverOwner, validSnapshot, windowsSaverRegistry, type SaverRegistry, type SaverSnapshot } from './screensaver-registry'

interface Registration {
  owner: 'own' | 'other' | 'unset' | 'unknown'
  canRestore: boolean
}

const IDLE_POLL_MS = 3000
/** 空闲时间低于该秒数视为"用户已回来"。 */
const ACTIVITY_GRACE_SECONDS = 3
/** 退出后的自动激活冷却:防止"关掉又立刻弹出"。 */
const REACTIVATE_COOLDOWN_MS = 300_000

export class ScreensaverController {
  private window: BrowserWindow | null = null
  private active = false
  private locked = false
  private idleTimer: ReturnType<typeof setInterval> | null = null
  /** 最近一次激活时间:进入宽限期内不因空闲检测退出(避免点击按钮后立刻被踢出)。 */
  private activatedAt = 0
  /** 最近一次退出时间:空闲/系统起源的自动激活冷却。 */
  private lastDeactivatedAt = 0
  /** 激活流程进行中(防并发:3 秒轮询会同时触发多次 activate)。 */
  private activating = false
  /** 冷却期内跳过激活的日志节流时间(避免每 3 秒刷一行)。 */
  private lastCooldownLogAt = 0
  /** 本次激活的来源(manual/idle/system),决定空闲回落安全网是否生效。 */
  private activationOrigin: 'manual' | 'idle' | 'system' = 'manual'

  constructor(private config: ConfigStore, private readonly registry: SaverRegistry = windowsSaverRegistry) {}

  getConfig(): ScreensaverConfig {
    return this.config.get().screensaver
  }

  setConfig(patch: Partial<ScreensaverConfig>): ScreensaverConfig {
    if (Object.hasOwn(patch, 'systemScreensaverBackup')) throw new Error('不能手动更改系统屏保备份')
    const next = this.config.update('screensaver', patch)
    // 已注册为系统屏保时,超时值必须与注册表同步(否则改了「空闲分钟」不生效)。
    if (patch.idleMinutes !== undefined && typeof next.idleMinutes === 'number') {
      void this.syncSystemTimeout(next.idleMinutes)
    }
    return next
  }

  /** 已注册系统屏保时,把新的空闲分钟数写入注册表超时值(失败不影响本地配置)。 */
  private async syncSystemTimeout(idleMinutes: number): Promise<void> {
    try {
      const before = await this.registry.read()
      if (saverOwner(before['SCRNSAVE.EXE'], this.systemScreensaverCommand()) !== 'own') return
      if (idleMinutes !== this.getConfig().idleMinutes) return
      const timeout = String(Math.max(60, Math.round(idleMinutes * 60)))
      await this.registry.write(before, { ...before, ScreenSaveTimeOut: timeout })
    } catch {
      // 本地配置已保存，不能确认系统屏保的归属时不写注册表。
      console.warn('[screensaver] 未能同步系统超时，请在屏保面板复核')
    }
  }

  /** 独立屏保只需要退出入口及锁屏、唤醒处理。 */
  start(): void {
    ipcMain.handle('screensaver:deactivate', () => { this.deactivate() })
    powerMonitor.on('lock-screen', () => {
      this.locked = true
      this.deactivate()
    })
    powerMonitor.on('unlock-screen', () => {
      this.locked = false
    })
    powerMonitor.on('resume', () => {
      // 从睡眠恢复:若空闲时间已回落(用户在场),退出屏保。
      if (this.active && powerMonitor.getSystemIdleTime() < ACTIVITY_GRACE_SECONDS) {
        this.deactivate()
      }
    })
  }

  startDesktop(): void {
    this.registerIpc()
    this.idleTimer = setInterval(() => void this.onIdleTick(), IDLE_POLL_MS)
  }

  dispose(): void {
    if (this.idleTimer !== null) clearInterval(this.idleTimer)
    this.idleTimer = null
    this.deactivate()
  }

  isActive(): boolean {
    return this.active
  }

  /**
   * 进入屏保。
   * @param origin - manual:用户主动(按钮、托盘);system:Windows 系统屏保 /s 拉起;
   *   idle:空闲检测自动触发。
   *   只有 manual 不受冷却约束(用户明确意愿);system/idle 距上次退出 5 分钟内拒绝,
   *   防止"退出后立刻又被系统/空闲检测拉起"的循环弹出。
   *   idle 起源还启用"空闲回落安全网"(机器空闲时才激活,用户活动即退出);
   *   manual 激活时机器往往并不空闲,安全网会误杀屏保,因此不启用。
   */
  async activate(origin: 'manual' | 'idle' | 'system' = 'manual'): Promise<void> {
    if (this.active || this.activating) return
    if (origin !== 'manual' && Date.now() - this.lastDeactivatedAt < REACTIVATE_COOLDOWN_MS) {
      // 冷却期内每 3 秒的 tick 都会走到这里:日志节流到每分钟最多一条。
      if (Date.now() - this.lastCooldownLogAt > 60000) {
        this.lastCooldownLogAt = Date.now()
        console.log('[screensaver] 退出冷却中(5 分钟),跳过自动激活 origin=', origin)
      }
      return
    }
    this.activationOrigin = origin
    this.activating = true
    try {
      this.active = true
      this.activatedAt = Date.now()
      const display = screen.getPrimaryDisplay()
      const win = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        fullscreen: true,
        frame: false,
        autoHideMenuBar: true,
        skipTaskbar: true,
        backgroundColor: '#05070d',
        alwaysOnTop: true,
        webPreferences: {
          preload: join(__dirname, '..', 'screensaver-preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      this.window = win
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setMenu(null)
      win.on('closed', () => {
        if (this.window === win) this.window = null
        this.active = false
        // 窗口被其它方式关掉(Alt+F4 等)也要记冷却,否则下一次空闲 tick 会立刻重开。
        this.lastDeactivatedAt = Date.now()
      })
      win.on('leave-full-screen', () => this.deactivate('leave-fullscreen'))
      // 主进程输入兜底:任何真实键盘/鼠标输入都退出 —— 不依赖渲染进程 JS 状态,
      // 即使页面崩溃也能关闭。宽限 2 秒避免窗口打开瞬间的合成事件误触发。
      // 排除 mouseMove:鼠标抖动/合成移动不应触发退出。
      win.webContents.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' || input.type === 'mouseDown' || input.type === 'mouseWheel') {
          if (Date.now() - this.activatedAt > 2000) {
            this.deactivate('input')
          }
        }
      })
      const debugKeep = process.argv.includes('--ss-debug')
      await win.loadFile(join(__dirname, '..', 'renderer', 'screensaver.html'), debugKeep ? { query: { keep: '1' } } : undefined)
      console.log('[screensaver] 窗口已加载,active=', this.active)
    } catch (error) {
      // 窗口创建/加载失败必须复位,否则 active 会永久为 true,空闲检测再也不激活。
      this.active = false
      const win = this.window
      this.window = null
      if (win !== null && !win.isDestroyed()) win.destroy()
      throw error
    } finally {
      this.activating = false
    }
  }

  /** 退出屏保。 */
  deactivate(reason = 'manual'): void {
    if (!this.active && this.window === null) return
    console.log(`[screensaver] 退出(reason=${reason})`)
    this.active = false
    this.lastDeactivatedAt = Date.now()
    const win = this.window
    this.window = null
    if (win !== null && !win.isDestroyed()) win.destroy()
  }

  // ---- 系统屏保注册 ----

  /** 当前可执行文件作为 Windows 屏保的命令行(Windows 会追加 /s 参数拉起)。 */
  private systemScreensaverCommand(): string {
    if (app.isPackaged) return `"${process.execPath}"`
    // 开发模式:electron.exe + 应用目录。
    return `"${process.execPath}" "${app.getAppPath()}"`
  }

  private restorableBackup(): SaverSnapshot | null {
    const backup = this.getConfig().systemScreensaverBackup
    if (!validSnapshot(backup) || saverOwner(backup['SCRNSAVE.EXE'], this.systemScreensaverCommand()) === 'own') return null
    return backup
  }

  async systemScreensaverRegistered(): Promise<Registration> {
    try {
      const values = await this.registry.read()
      const owner = saverOwner(values['SCRNSAVE.EXE'], this.systemScreensaverCommand())
      return { owner, canRestore: owner === 'own' && this.restorableBackup() !== null }
    } catch {
      return { owner: 'unknown', canRestore: false }
    }
  }

  /** 显式注册才可替换其它屏保，必须先持久化它的原设置。重复注册不备份自己。 */
  async registerSystemScreensaver(): Promise<{ ok: boolean; message: string }> {
    try {
      const before = await this.registry.read()
      const command = this.systemScreensaverCommand()
      if (saverOwner(before['SCRNSAVE.EXE'], command) !== 'own') {
        this.config.update('screensaver', { systemScreensaverBackup: before })
      }
      const timeout = Math.max(60, Math.round(this.getConfig().idleMinutes * 60))
      await this.registry.write(before, {
        'SCRNSAVE.EXE': command, ScreenSaveActive: '1', ScreenSaveTimeOut: String(timeout),
      })
      return { ok: true, message: `已注册为系统屏保，超时 ${timeout} 秒。` }
    } catch {
      return { ok: false, message: '无法完成注册，请检查原设置备份和系统屏保权限后重试。' }
    }
  }

  async unregisterSystemScreensaver(): Promise<{ ok: boolean; message: string }> {
    try {
      const before = await this.registry.read()
      if (saverOwner(before['SCRNSAVE.EXE'], this.systemScreensaverCommand()) !== 'own') {
        return { ok: false, message: '当前系统屏保不属于本应用，已保留原设置。' }
      }
      const backup = this.restorableBackup()
      if (!backup) return { ok: false, message: '缺少原设置备份，请在 Windows 屏幕保护程序设置中手动更改。' }
      await this.registry.write(before, backup, true)
      try {
        this.config.update('screensaver', { systemScreensaverBackup: null })
      } catch {
        return { ok: false, message: '已恢复原屏保，但本地备份标记未清除。' }
      }
      return { ok: true, message: '已取消系统屏保注册并恢复原设置。' }
    } catch {
      return { ok: false, message: '无法恢复系统屏保，已保留原设置备份。请复核 Windows 设置。' }
    }
  }

  // ---- 内部 ----

  private registerIpc(): void {
    const view = ({ enabled, idleMinutes }: ScreensaverConfig) => ({ enabled, idleMinutes })
    ipcMain.handle('screensaver:getConfig', () => view(this.getConfig()))
    ipcMain.handle('screensaver:setConfig', (_event, patch: Partial<ScreensaverConfig>) => view(this.setConfig(patch)))
    ipcMain.handle('screensaver:activate', async () => {
      try {
        return await this.activate()
      } catch (error) {
        console.error('[screensaver] ipc activate failed:', error instanceof Error ? error.message : String(error))
        throw error
      }
    })
    ipcMain.handle('screensaver:registerSystem', () => this.registerSystemScreensaver())
    ipcMain.handle('screensaver:unregisterSystem', () => this.unregisterSystemScreensaver())
    ipcMain.handle('screensaver:systemRegistered', () => this.systemScreensaverRegistered())
  }

  private async onIdleTick(): Promise<void> {
    // 屏保激活期间:空闲起源的安全网 —— 空闲时间回落(用户回来)立即退出,
    // 渲染进程事件失效时的兜底。进入宽限期(3 秒)内不退出;--ss-debug 时禁用。
    // manual 起源不启用:手动进入时机器通常并不空闲,安全网会误杀屏保。
    if (this.active) {
      const debugKeep = process.argv.includes('--ss-debug')
      if (!debugKeep && this.activationOrigin === 'idle' &&
          Date.now() - this.activatedAt > 3000 &&
          powerMonitor.getSystemIdleTime() < ACTIVITY_GRACE_SECONDS) {
        this.deactivate('idle-reset')
      }
      return
    }
    const cfg = this.config.get().screensaver
    if (!cfg.enabled || this.locked) return
    if (this.window !== null && !this.window.isDestroyed()) return
    // 退出冷却由 activate() 统一处理(system/idle 起源 5 分钟内拒绝)。
    const idleSeconds = powerMonitor.getSystemIdleTime()
    if (idleSeconds >= cfg.idleMinutes * 60) {
      try {
        await this.activate('idle')
      } catch (error) {
        console.error('[screensaver] 激活失败:', error instanceof Error ? error.message : String(error))
      }
    }
  }
}
