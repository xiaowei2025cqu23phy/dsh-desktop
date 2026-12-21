/** 仅用内存注册表、模拟 Electron 和独立用户目录测试常驻行为。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
require('electron')
const electron = require.cache[require.resolve('electron')]
assert.ok(electron)
const handlers = new Map()
const app = Object.assign(new EventEmitter(), {
  isPackaged: true, getAppPath: () => 'C:\\app', requestSingleInstanceLock: () => true,
  getVersion: () => '0.0.0', whenReady: () => Promise.resolve(), exit: code => process.exit(code),
})
let notification
class Toast extends EventEmitter {
  static isSupported() { return true }
  show() { notification = this }
}
electron.exports = {
  app, Notification: Toast, powerMonitor: new EventEmitter(),
  ipcMain: { handle: (name, fn) => { assert.ok(!handlers.has(name)); handlers.set(name, fn) } },
}
const { ScreensaverController } = require('../dist/main/screensaver.js')
const { saverOwner } = require('../dist/main/screensaver-registry.js')

async function testRegistry() {
  const path = 'SCRNSAVE.EXE'
  const mine = `"${process.execPath}"`
  const other = { [path]: 'C:\\其他\\Other.scr', ScreenSaveActive: '1', ScreenSaveTimeOut: '600' }
  const empty = { [path]: '', ScreenSaveActive: '', ScreenSaveTimeOut: '' }
  assert.equal(saverOwner(process.execPath.toUpperCase(), mine), 'own')
  assert.equal(saverOwner(mine + ' --unexpected', mine), 'other')
  assert.equal(saverOwner(mine + ' "C:\\other"', mine + ' "C:\\app"'), 'other')
  assert.equal(saverOwner(mine + ' "C:\\APP"', mine + ' "C:\\app"'), 'own')
  let current = { ...other }
  let failRead = false, failWrite = false, failConfig = false
  const writes = []
  const registry = {
    async read() {
      if (failRead) throw new Error('read failed')
      return { ...current }
    },
    async write(expected, next, restore = false) {
      assert.deepEqual(expected, current)
      if (failWrite) throw new Error('write failed')
      writes.push({ ...next, restore })
      current = { ...next }
    },
  }
  const settings = { enabled: false, idleMinutes: 5, systemScreensaverBackup: null }
  const controller = new ScreensaverController({
    get: () => ({ screensaver: settings }),
    update(key, patch) {
      assert.equal(key, 'screensaver')
      if (failConfig) throw new Error('disk full')
      return Object.assign(settings, patch)
    },
  }, registry)
  const state = () => controller.systemScreensaverRegistered()
  const register = () => controller.registerSystemScreensaver()
  const unregister = () => controller.unregisterSystemScreensaver()
  assert.deepEqual(await state(), { owner: 'other', canRestore: false })
  controller.setConfig({ idleMinutes: 7 })
  await tick()
  assert.equal((await unregister()).ok, false)
  assert.deepEqual(writes, [])
  assert.throws(() => controller.setConfig({ systemScreensaverBackup: other }))
  failRead = true
  assert.deepEqual(await state(), { owner: 'unknown', canRestore: false })
  assert.equal((await register()).ok, false)
  assert.equal((await unregister()).ok, false)
  assert.equal(settings.systemScreensaverBackup, null)
  failRead = false
  failConfig = true
  assert.equal((await register()).ok, false)
  assert.deepEqual(writes, [])
  failConfig = false
  assert.equal((await register()).ok, true)
  assert.deepEqual(settings.systemScreensaverBackup, other)
  assert.equal(current[path], mine)
  assert.equal(current.ScreenSaveTimeOut, '420')
  assert.deepEqual(await state(), { owner: 'own', canRestore: true })
  assert.equal((await register()).ok, true)
  assert.deepEqual(settings.systemScreensaverBackup, other)
  controller.setConfig({ idleMinutes: 8 })
  await tick()
  assert.equal(current.ScreenSaveTimeOut, '480')
  const owned = current
  current = { ...other }
  assert.equal((await unregister()).ok, false)
  assert.deepEqual(current, other)
  current = owned
  failWrite = true
  assert.equal((await unregister()).ok, false)
  assert.deepEqual(settings.systemScreensaverBackup, other)
  failWrite = false
  assert.equal((await unregister()).ok, true)
  assert.deepEqual(current, other)
  assert.equal(writes.at(-1).restore, true)
  assert.equal(settings.systemScreensaverBackup, null)
  current = owned
  const n = writes.length
  assert.deepEqual(await state(), { owner: 'own', canRestore: false })
  assert.equal((await unregister()).ok, false)
  assert.equal(writes.length, n)
  current = { ...empty }
  assert.deepEqual(await state(), { owner: 'unset', canRestore: false })
  assert.equal((await register()).ok, true)
  assert.equal((await unregister()).ok, true)
  assert.deepEqual(current, empty)
  console.log('✓ 系统屏保归属四种状态、第三方保护、重复注册、备份与读写失败')
}

// 在单独的 Node 进程跑真实的入口装配，避免日志镜像、退出监听和定时器影响测试进程。
async function exerciseEntry(dir) {
  Object.assign(app, { getPath: () => dir })
  let windows = 0, focuses = 0, restores = 0, starts = 0, screens = 0
  /** @type {(event: object) => void} */
  let alerts
  /** @type {{ showMainWindow(): void }} */
  let tray
  /** @type {EventEmitter} */
  let win
  require('../dist/main/harness.js').HarnessManager.prototype.start = async () => { starts++ }
  require('../dist/main/gateway.js').RemoteGateway.prototype.start = () => {}
  require('../dist/main/qq-bot.js').QQBotAdapter.prototype.start = async () => {}
  require('../dist/main/telegram-bot.js').TelegramBotAdapter.prototype.start = () => {}
  require('../dist/main/event-hub.js').EventHub.prototype.subscribe = fn => { alerts = fn; return () => {} }
  require('../dist/main/tray.js').AppTray.prototype.create = function () { tray = this.deps }
  ScreensaverController.prototype.activate = async () => { screens++ }
  require('../dist/main/windows.js').createMainWindow = () => {
    windows++
    win = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, isMinimized: () => true, restore: () => { restores++ },
      show: () => {}, focus: () => { focuses++ },
    })
    return win
  }
  require('../dist/main/index.js')
  await tick()
  assert.equal(screens, 1)
  assert.equal(starts, 0)
  assert.equal(windows, 0)
  assert.deepEqual([...handlers.keys()].sort(), ['appearance:getConfig', 'appearance:wallpaperData', 'screensaver:deactivate'])
  app.emit('second-instance', {}, ['desktop.exe'])
  await tick()
  assert.equal(starts, 1)
  assert.equal(windows, 1)
  alerts({ method: 'approval/requested', payload: { sessionId: 'temporary' } })
  assert.ok(notification)
  win.emit('closed')
  notification.emit('click')
  assert.equal(windows, 2)
  tray.showMainWindow()
  assert.equal(windows, 2)
  win.emit('closed')
  app.emit('second-instance', {}, ['desktop.exe'])
  assert.equal(windows, 3)
  assert.equal(focuses, 4)
  assert.equal(restores, 4)
  app.emit('second-instance', {}, ['desktop.exe', '/s'])
  assert.equal(screens, 2)
  assert.equal(windows, 3)
  app.emit('will-quit')
}

if (process.argv[2] === '/s') {
  try {
    await exerciseEntry(process.argv[3])
    process.exit(0)
  } catch (error) {
    console.error(error)
    process.exit(1)
  }
} else {
  await testRegistry()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-window-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      notifications: { enabled: true, approval: true, quietHoursEnabled: false }, updater: { autoCheck: false },
    }))
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '/s', dir], {
      timeout: 15000, windowsHide: true, encoding: 'utf8',
      env: { ...process.env, APPDATA: dir, LOCALAPPDATA: dir, USERPROFILE: dir, HOME: dir, DSH_HOME: dir },
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    console.log('✓ 独立屏保不启动服务，普通二次启动、关窗后审批通知和托盘均能唤回主窗口')
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
