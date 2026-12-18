/** 桌面设置集成的离线边界测试。所有写入均发生在独立临时目录。 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const { installSettingsBundle, webPatchIndex } = require('../dist/main/settings-bundle.js')
const { attachSettingsBridge } = require('../dist/main/settings-bridge.js')
const { HARNESS_VERSION } = require('../dist/main/rpc-protocol.js')
const source = resolve('plugins/dsh-desktop-settings')
const content = path => readFileSync(path, 'utf8')
const manifest = JSON.parse(content(join(source, 'package.json')))
const client = content(join(source, 'client.js'))
const html = content('src/renderer/index.html')
const panels = [...html.matchAll(/data-desktop-panel="([a-z]+)"/g)].map(match => match[1])
const expected = ['wallpaper', 'screensaver', 'notifications', 'usage', 'remote', 'qq', 'telegram',
  'webhook', 'harness', 'backup', 'diagnostics', 'updates']
assert.deepEqual(panels.sort(), [...expected].sort())
assert.doesNotMatch(client, /'logs'|logs\.hint/)
assert.doesNotMatch(html, /view-workbench|view-workspaces|nav-session|topbar-status|usage-report|activity-detail|onboarding/)
assert.match(html, /data-desktop-panel="harness"[^]*?<details id="harness-logs">/)
const renderer = content('src/renderer/main.ts')
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1])
assert.equal(ids.length, new Set(ids).size, '页面元素 id 不可重复')
for (const match of renderer.matchAll(/(?:\$id|\binput|\bselect|document\.getElementById)\('([^']+)'\)/g)) {
  assert.ok(ids.includes(match[1]), '缺少主窗口元素 ' + match[1])
}
// 主窗口和屏保共用少量通道。确保两侧成对收缩，避免遗留可调用的旧方法。
const preload = content('src/preload.ts')
const main = content('src/main/ipc.ts') + content('src/main/screensaver.ts')
const invokes = [...(preload + content('src/screensaver-preload.ts')).matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(m => m[1])
const channels = [...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map(m => m[1])
assert.deepEqual(channels.sort(), [...new Set(invokes)].sort())
const declarations = content('src/renderer/globals.d.ts')
for (const channel of channels) {
  if (channel === 'screensaver:deactivate') continue // 屏保专用
  const [key, method] = channel.split(':')
  assert.ok(renderer.includes('API.' + key + '.' + method + '('), '未使用 IPC ' + channel)
  assert.ok(declarations.includes('    ' + method + '('), '缺少类型声明 ' + channel)
}
assert.doesNotMatch(preload + declarations, /\b(interactions|activity|tasks|queue|audit|memory|workspace|onboarding):|usage:report/)
console.log('✓ 主窗口直接显示会话，DOM、主窗口与屏保 IPC、桌面设置面板一致')
assert.equal(manifest.engines.dsh, HARNESS_VERSION)
assert.equal(manifest.dsh.client.platform, 'web')
assert.ok(content(join(source, manifest.dsh.bundle.patch)).includes(manifest.name))
assert.ok(!client.includes("require('@deepseek-ai/"))
assert.ok(!html.includes('gw-preset'))
assert.equal(webPatchIndex('npx', ['--yes', '@deepseek-ai/dsh@' + HARNESS_VERSION, 'web', '--port', '0']), 3)
assert.equal(webPatchIndex('node', ['@deepseek-ai/dsh/lib/bin.js', '--profile', 'web', '--other']), 3)
assert.equal(webPatchIndex('node', ['custom.js', 'web']), undefined)
assert.equal(webPatchIndex('dsh', ['tui']), undefined)

const temp = mkdtempSync(join(tmpdir(), 'dsh settings test-'))
try {
  const profile = join(temp, 'data/profiles/web')
  const target = join(profile, 'node_modules', manifest.name)
  const pkg = join(profile, 'package.json')
  const patch = join(profile, 'cordis.patch.yml')
  const before = JSON.stringify({ dependencies: { example: '1' }, dsh: { profile: { bundles: ['first', 'example'] } } })
  mkdirSync(profile, { recursive: true })
  writeFileSync(pkg, before)
  writeFileSync(patch, '# user patch\n')
  const expected = join(target, manifest.dsh.bundle.patch)
  assert.equal(installSettingsBundle(source, 'data', temp), expected)
  assert.equal(installSettingsBundle(source, join(temp, 'data'), temp), expected)
  for (const file of ['package.json', ...manifest.files]) assert.equal(content(join(target, file)), content(join(source, file)))
  assert.equal(readdirSync(profile).filter(name => name.includes('backup')).length, 0)
  const updated = join(temp, 'updated')
  cpSync(source, updated, { recursive: true })
  writeFileSync(join(updated, 'client.js'), client + '\n')
  assert.equal(installSettingsBundle(updated, 'data', temp), expected)
  const backup = readdirSync(profile).find(name => name.startsWith('.desktop-settings-backup-'))
  assert.ok(backup)
  assert.equal(content(join(profile, backup, 'settings/client.js')), client)
  assert.equal(content(join(target, 'client.js')), client + '\n')
  writeFileSync(join(target, 'client.js'), 'user changes')
  assert.throws(() => installSettingsBundle(source, 'data', temp))
  assert.equal(content(join(target, 'client.js')), 'user changes')
  assert.equal(content(pkg), before)
  assert.equal(content(patch), '# user patch\n')
  writeFileSync(pkg, JSON.stringify({ dsh: { profile: { bundles: [manifest.name] } } }))
  assert.equal(installSettingsBundle(source, 'data', temp), undefined)
  const fresh = join(temp, 'fresh')
  assert.ok(existsSync(installSettingsBundle(source, fresh, temp)))
  assert.equal(existsSync(join(fresh, 'profiles/web/package.json')), false)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
console.log('✓ web 启动参数、全新 profile、重复安装、升级备份、外部修改与用户层保护')

// 不加载 React 或浏览器。运行真实 lazy factory，验证注册、翻译及无需桌面桥的普通浏览器路径。
/** @type {{id: string, factory: (load: (name: string) => object) => {apply: (ctx: object) => void}}} */
let moduleEntry
const page = { __ModuleLoader__: { load(entry) { moduleEntry = entry } } }
runInNewContext(client, { window: page })
assert.equal(moduleEntry.id, manifest.name)
const plugin = moduleEntry.factory(name => {
  assert.equal(name, 'react')
  return {}
})
plugin.apply({}) // 普通浏览器不注册任何 UI
const slots = new Map()
const disposers = []
/** @type {(target: string) => boolean} */
let navigate
let opened
page['dshDesktopSettings'] = {
  version: 1,
  onNavigate: handler => { navigate = handler; return () => { navigate = undefined } },
}
const ctx = {
  effect: install => disposers.push(install()),
  locale: {
    register: (_ns, { en, zh }) => {
      assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
      assert.equal(zh.title, '桌面端')
      assert.equal(en.title, 'Desktop')
      for (const id of panels) assert.ok(en[id] && zh[id] && client.includes("'" + id + "'"), id)
      return () => {}
    },
    bind: () => key => key,
  },
  slots: {
    inject: (_key, register) => disposers.push(register()),
    register: (options, component) => {
      slots.set(options.name, { options, component })
      return () => slots.delete(options.name)
    },
    entriesOfSlot: key => key === 'sidebar.settings'
      ? [{ store: { create: () => ({ actions: { openSection: id => { opened = id } } }) } }]
      : [slots.get('settings.section'), { options: { id: 'models' } }],
  },
}
plugin.apply(ctx)
const section = slots.get('settings.section')
assert.ok(section.options.order > 100)
assert.equal(section.options.id, slots.get('settings.section.icon').options.id)
assert.ok(navigate('desktop'))
assert.equal(opened, section.options.id)
assert.ok(navigate('models'))
assert.equal(opened, 'models')
for (const dispose of disposers.reverse()) dispose()
assert.equal(slots.size, 0)
assert.equal(navigate, undefined)
console.log('✓ lazy factory、语言字典、分区与图标、顶栏导航、卸载和普通浏览器')

const host = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: (channel, panel) => {
  assert.equal(channel, 'desktop-settings:panel')
  opened = panel
} })
const handlers = new Map()
let state = 'running'
const baseUrl = 'http://127.0.0.1:42223'
const guest = {
  hostWebContents: host, mainFrame: { url: baseUrl + '/?token=fake' },
  ipc: { handle: (key, handler) => handlers.set(key, handler) },
}
const prefs = {
  notifications: { enabled: false }, screensaver: { enabled: true, idleMinutes: 10 },
  updater: { autoCheck: true }, remote: { token: 'secret' },
}
attachSettingsBridge(host, {
  config: { get: () => prefs, update: (key, patch) => Object.assign(prefs[key], patch) },
  harness: { status: () => ({ state, baseUrl }) },
  screensaver: { setConfig: patch => Object.assign(prefs.screensaver, patch) },
})
const webPreferences = { nodeIntegration: true }
host.emit('will-attach-webview', {}, webPreferences)
assert.ok(webPreferences['sandbox'] && webPreferences['contextIsolation'] && !webPreferences.nodeIntegration)
assert.ok(existsSync(webPreferences['preload']))
host.emit('did-attach-webview', {}, guest)
const event = { sender: guest, senderFrame: guest.mainFrame }
const read = handlers.get('desktop-settings:read')
const openPanel = handlers.get('desktop-settings:open')
const set = handlers.get('desktop-settings:enabled')
assert.deepEqual(read(event), { notifications: false, screensaver: true, updates: true })
for (const key of panels) {
  openPanel(event, key)
  assert.equal(opened, key)
}
for (const key of ['remote', 'harness', 'qq', 'webhook', 'usage', '__proto__', null]) {
  assert.throws(() => set(event, key, true))
}
assert.throws(() => set(event, 'notifications', { enabled: true }))
assert.equal(set(event, 'screensaver', false).screensaver, false)
assert.equal(set(event, 'notifications', true).notifications, true)
assert.equal(set(event, 'updates', false).updates, false)
assert.equal(prefs.updater.autoCheck, false)
assert.equal(prefs.screensaver.idleMinutes, 10)
for (const key of ['constructor', 'logs', 'workbench', 'workspaces']) assert.throws(() => openPanel(event, key))
assert.throws(() => read({ ...event, senderFrame: { ...guest.mainFrame } }))
assert.throws(() => read({ ...event, sender: {} }))
for (const url of [baseUrl + '.invalid/', 'http://127.0.0.1:42224/', 'https://example.org/', 'about:blank']) {
  guest.mainFrame.url = url
  assert.throws(() => read(event))
  assert.throws(() => set(event, 'screensaver', true))
  assert.throws(() => openPanel(event, 'qq'))
}
guest.mainFrame.url = baseUrl + '/'
state = 'stopped'
assert.throws(() => read(event))
console.log('✓ guest 沙箱、12 个面板、三个布尔值、来源/主帧/服务状态与参数校验')
