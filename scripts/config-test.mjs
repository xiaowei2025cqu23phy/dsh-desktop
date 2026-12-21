/** 只在临时 userData 中运行。SQLite、配置文件及 IPC 保存均走正式代码。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'dsh-config-'))
const file = join(dir, 'config.json')
const backup = file + '.bak'
const json = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const write = (path, data) => writeFileSync(path, JSON.stringify(data))
const handlers = new Map()
const electron = require('electron')
const mock = { app: { getPath: () => dir }, ipcMain: { handle: (key, fn) => handlers.set(key, fn) } }
const cached = require.cache[require.resolve('electron')]
assert.ok(cached)
cached.exports = mock
const { ConfigStore } = require('../dist/main/config.js')
const { registerIpc } = require('../dist/main/ipc.js')
const { HARNESS_COMMAND } = require('../dist/main/rpc-protocol.js')
const invalid = '--port 0 --no-open'
const source = join(dir, 'import.json')
let store = new ConfigStore()
try {
  const reopen = () => {
    store?.close()
    store = new ConfigStore()
  }
  const calls = []
  registerIpc({ config: store, harness: { updateConfig: next => calls.push(next), status: () => ({}) } })
  const saveHarness = patch => handlers.get('harness:setConfig')(null, patch)
  saveHarness({ command: 'node "local cli.js" web' })
  const good = store.get().harness.command
  for (const command of [invalid, '"" --port 0', '  ', '"broken', '--bad-option',
    '--port mistaken-name --no-open', '--open mistaken-name', '--port=80 mistaken-name',
    'dsh web --port', 'dsh web --port typo', 'dsh web --port=typo']) {
    assert.throws(() => saveHarness({ command }), /启动命令/, command)
    assert.equal(store.get().harness.command, good)
    assert.equal(json(file).harness.command, good)
  }
  assert.equal(calls.length, 1, '失败的候选配置不得通知托管进程')
  store.update('window', { width: 1701 })
  reopen()
  assert.equal(store.get().harness.command, good)
  assert.equal(store.get().window.width, 1701)
  console.log('✓ A1 无效命令被拒绝，随后保存窗口尺寸、关窗再启动仍用原命令')

  const before = structuredClone(store.get())
  write(source, { window: { width: 1577 } })
  // 制造真实的临时文件写入失败，包括导入和原来没有回滚的分区。
  mkdirSync(file + '.tmp')
  try {
    for (const [section, patch] of Object.entries({
      harness: { command: 'node other.js web' }, notifications: { enabled: false },
      remote: { paused: true }, qq: { enabled: true }, telegram: { enabled: true },
      bot: { character: 'test' }, appearance: { mask: 0.7 }, usage: { multiplier: 2 },
      screensaver: { enabled: true }, updater: { autoCheck: false }, window: { width: 1500 },
      namedChatSessions: ['test'],
    })) {
      assert.throws(() => store.update(section, patch), /未保存/)
      assert.deepEqual(store.get(), before, section)
    }
    assert.throws(() => store.importSafe(source), /未保存/)
    assert.deepEqual(store.get(), before)
    assert.deepEqual(json(file), before)
  } finally {
    rmSync(file + '.tmp', { recursive: true, force: true })
  }
  const roots = ['example']
  store.update('remote', { presetWorkspaceRoots: roots })
  roots.push('changed')
  assert.deepEqual(store.get().remote.presetWorkspaceRoots, ['example'])
  assert.throws(() => store.update('window', { width: NaN }))
  assert.throws(() => store.update('remote', { paused: 'no' }))
  write(source, { harness: { command: invalid }, window: { width: 1577 } })
  assert.throws(() => store.importSafe(source, 'local'), /启动命令/)
  assert.equal(store.get().window.width, 1701)
  console.log('✓ A2 各分区写盘失败和无效导入都保留旧值，外部引用不会污染配置')

  const legacy = { window: { width: 1701 }, appearance: { windowWallpaper: 'legacy.png' },
    harness: { command: 'npx --yes @deepseek-ai/dsh@latest web', launchToken: 'old' }, scheduledTasks: {} }
  writeFileSync(file, '{bad')
  writeFileSync(backup, '\uFEFF' + JSON.stringify(legacy))
  reopen()
  assert.match(store.takeRecoveryNotice(), /备份/)
  assert.equal(store.get().window.width, 1701)
  assert.equal(store.get().harness.command, HARNESS_COMMAND)
  assert.equal(store.get().harness.launchToken, undefined)
  assert.deepEqual(store.get().scheduledTasks, [])
  assert.equal(store.get().appearance.window.path, 'legacy.png')
  // 已写好临时文件但最后一次原子替换失败时，仍不能覆盖唯一可读备份。
  rmSync(file)
  mkdirSync(file)
  try {
    assert.throws(() => store.update('window', { width: 1600 }), /未保存/)
    assert.equal(store.get().window.width, 1701)
    assert.equal(json(backup).window.width, 1701)
  } finally { rmSync(file, { recursive: true, force: true }) }
  store.update('window', { width: 1600 })
  assert.equal(json(file).window.width, 1600)
  assert.equal(json(backup).window.width, 1701)
  write(file, { harness: { command: invalid } })
  reopen()
  assert.equal(store.get().window.width, 1701)
  store.update('window', { width: 1601 })
  store.update('window', { width: 1602 })
  assert.equal(json(backup).window.width, 1601)
  mkdirSync(backup + '.tmp')
  try {
    assert.throws(() => store.update('window', { width: 1705 }), /未保存/)
    assert.equal(store.get().window.width, 1602)
    assert.equal(json(file).window.width, 1602)
    assert.equal(json(backup).window.width, 1601)
  } finally { rmSync(backup + '.tmp', { recursive: true, force: true }) }
  // 运行期间主文件损坏也不能把坏字节轮换进 .bak。
  writeFileSync(file, '{')
  store.update('window', { width: 1603 })
  assert.equal(json(backup).window.width, 1602)
  rmSync(file)
  reopen()
  assert.equal(store.get().window.width, 1602)
  console.log('✓ A3 备份同样做迁移，连续损坏、运行中损坏、主文件缺失均可恢复')

  write(file, { harness: { command: invalid }, window: { width: 1777 } })
  write(backup, { remote: { approvedDevices: [null] } })
  reopen()
  assert.equal(store.get().harness.autoStart, false)
  assert.equal(store.get().harness.repairCommand, invalid)
  assert.equal(store.get().window.width, 1777)
  store.update('window', { width: 1778 })
  reopen()
  assert.equal(store.get().harness.repairCommand, invalid)
  store.update('harness', { command: HARNESS_COMMAND, autoStart: true })
  assert.equal(store.get().harness.repairCommand, undefined)
  reopen()
  assert.equal(store.get().harness.autoStart, true)
  write(backup, { harness: { command: '--open mistaken-name' } })
  write(file, { harness: { command: '--port mistaken-name --no-open', autoStart: true } })
  reopen()
  assert.equal(store.get().harness.repairCommand, '--port mistaken-name --no-open')
  assert.equal(store.get().harness.autoStart, false)
  write(file, { remote: null })
  write(backup, { harness: { command: invalid } })
  reopen()
  assert.equal(store.get().harness.autoStart, false)
  assert.ok(store.takeRecoveryNotice())
  console.log('✓ A1/A3 无可用备份时禁用自动启动，保留待修复命令，损坏分区不阻止启动')

  store.update('harness', { command: 'node private.js web', cwd: 'private-dir' })
  store.update('remote', { token: 'remote-secret', approvedDevices: [{ id: 'private-phone', label: 'private' }] })
  store.update('qq', { appSecret: 'qq-secret' })
  store.update('telegram', { token: 'tg-secret' })
  store.update('screensaver', { systemScreensaverBackup: { example: 'private-path' } })
  store.update('bot', { character: 'private-text' })
  store.update('notifications', { enabled: false, unknown: 'private' })
  store.update('scheduledTasks', [{
    id: 'private', channel: 'test', userId: 'test', delay: { kind: 'once', delayMs: 1 }, nextAt: 1, description: 'private-task',
  }])
  const local = store.backup()
  store.exportSafe(source)
  assert.doesNotMatch(readFileSync(source, 'utf8'), /private|secret|token|command|systemScreensaverBackup/i)
  assert.equal(json(source).notifications.enabled, false)
  assert.doesNotMatch(readFileSync(local, 'utf8'), /remote-secret|qq-secret|tg-secret/)
  store.update('harness', { command: HARNESS_COMMAND })
  store.update('remote', { approvedDevices: [] })
  store.update('scheduledTasks', [])
  store.update('screensaver', { systemScreensaverBackup: null })
  store.update('notifications', { enabled: true })
  store.importSafe(local)
  assert.equal(store.get().notifications.enabled, false)
  assert.equal(store.get().harness.command, HARNESS_COMMAND)
  assert.deepEqual(store.get().scheduledTasks, [])
  assert.equal(store.get().screensaver.systemScreensaverBackup, null)
  store.importSafe(local, 'local')
  assert.equal(store.get().scheduledTasks[0].description, 'private-task')
  assert.match(store.get().harness.command, /private\.js/)
  assert.deepEqual(store.get().remote.approvedDevices, [])
  assert.equal(store.get().screensaver.systemScreensaverBackup, null)
  assert.equal(store.get().remote.token, 'remote-secret')
  assert.equal(store.get().qq.appSecret, 'qq-secret')
  assert.equal(store.get().telegram.token, 'tg-secret')
  write(source, { notifications: { enabled: 'no' } })
  assert.throws(() => store.importSafe(source))
  assert.equal(json(file).notifications.enabled, false)
  console.log('✓ A4 分享偏好与本机恢复分开，导入保留凭据、访问授权和本机屏保备份')

  // 旧工作区笔记仅在 workspaceMemories 分区。其余用户数据和旧备份文件保持原样。
  const previous = json(file)
  const old = { ...previous, workspaceMemories: { 'D:/example': { enabled: true, notes: 'legacy-notes' } } }
  write(file, old)
  reopen()
  assert.deepEqual(store.get(), previous)
  store.update('window', { width: previous.window.width })
  assert.deepEqual(json(file), previous)
  assert.deepEqual(json(backup), previous)
  write(source, { ...old, window: { width: 1666 } })
  store.importSafe(source, 'local')
  assert.equal(store.get().window.width, 1666)
  assert.ok(!Object.hasOwn(store.get(), 'workspaceMemories'))
  assert.doesNotMatch(readFileSync(store.backup(), 'utf8'), /workspaceMemories|legacy-notes/)
  assert.equal(json(source).workspaceMemories['D:/example'].notes, 'legacy-notes')
  assert.equal(store.get().bot.character, 'private-text')
  assert.equal(store.get().scheduledTasks[0].description, 'private-task')
  console.log('✓ F2 旧工作区记忆不再加载、回写、导入或备份，保留角色、任务及其他分区')
} finally {
  cached.exports = electron
  store?.close()
  rmSync(dir, { recursive: true, force: true })
}
