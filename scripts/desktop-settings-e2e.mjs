/**
 * npm run test:settings 运行真实 Electron + rc.4 Web UI。
 * 只在新建的临时目录中启动，使用空白桌面配置，不连接用户服务。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const filename = fileURLToPath(import.meta.url)
const root = resolve(import.meta.dirname, '..')

function runIsolated() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh desktop settings-'))
  const home = join(dir, 'home')
  const data = join(dir, 'DeepSeek Harness Desktop-dev')
  const cwd = join(dir, 'workspace')
  try {
    for (const path of [home, data, cwd]) mkdirSync(path)
    const bin = process.env.DSH_DESKTOP_DSH_BIN
    const bare = process.argv.includes('--without-patch')
    const repair = process.argv.includes('--repair-on-start')
    if (repair) assert.ok(bin, '--repair-on-start 需要本地 DSH_DESKTOP_DSH_BIN')
    if (bare) assert.ok(bin, '--without-patch 需要 DSH_DESKTOP_DSH_BIN')
    // 额外的 Node 参数使该自定义命令走真实的无补丁路径。
    const command = bin ? `"${process.execPath}" ${bare ? '--no-warnings ' : ''}"${resolve(bin)}" web --port 0 --no-open` : undefined
    writeFileSync(join(data, 'config.json'), JSON.stringify({
      harness: { command: repair ? '--port 0 --no-open' : command, cwd, dshHome: home, autoStart: true, restartOnCrash: false },
      remote: { enabled: false }, updater: { autoCheck: false },
      appearance: { window: { path: join(root, 'assets/icon.png') }, mask: 0.55 },
    }))
    const env = { ...process.env }
    for (const key of Object.keys(env)) {
      if (/^DSH_|^ELECTRON_RUN_AS_NODE|DEEPSEEK|API_KEY|^OPENAI|^ANTHROPIC/i.test(key)) delete env[key]
    }
    Object.assign(env, {
      DSH_HOME: home, DSH_AGENTS_HOME: join(dir, 'agents'), DSH_SETTINGS_TEST_DIR: dir,
      DSH_TEST_SCREENSHOTS: process.env.DSH_TEST_SCREENSHOTS ?? '',
      DSH_TEST_ASAR: process.env.DSH_DESKTOP_TEST_ASAR ? resolve(process.env.DSH_DESKTOP_TEST_ASAR) : '',
      DSH_TEST_DIRECT: bin ? process.version : '', DSH_TEST_BARE: bare ? '1' : '',
      DSH_TEST_REPAIR: repair ? command : '',
      USERPROFILE: dir, HOME: dir, APPDATA: dir, LOCALAPPDATA: dir, TEMP: dir, TMP: dir, TMPDIR: dir,
    })
    const result = spawnSync(String(require('electron')), [filename], {
      cwd: root, env, windowsHide: true, stdio: 'inherit', timeout: 26 * 60_000,
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0, 'Electron 设置验证失败')
    assert.ok(existsSync(join(dir, 'passed')), 'Electron 设置验证未完成，请查看上方错误')
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 })
  }
}

async function until(label, test, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await test()) return
    await delay(150)
  }
  throw new Error('超时，未观察到' + label)
}

async function exercise(app, dir) {
  assert.ok(dir && process.env.DSH_HOME === join(dir, 'home') && !app.isPackaged)
  const { BrowserWindow, dialog } = require('electron')
  app.setPath('appData', dir)
  app.setPath('sessionData', join(dir, 'DeepSeek Harness Desktop-dev'))
  app.disableHardwareAcceleration()
  /** @type {import('electron').WebContents} */
  let host
  /** @type {import('electron').WebContents} */
  let guest
  const failures = []
  app.on('browser-window-created', (_event, win) => {
    // 通知和托盘共用的入口会在窗口创建后再次显示并聚焦。隔离演练期间保持后台。
    win.hide()
    win.show = win.focus = () => {}
    host = win.webContents
    host.setBackgroundThrottling(false)
    host.on('did-attach-webview', (_event, webview) => { guest = webview })
  })
  app.on('web-contents-created', (_event, contents) => {
    contents.on('preload-error', (_event, _path, error) => failures.push(error.message))
    contents.on('console-message', details => {
      if (/slot entry crashed|uncaught (type|reference)error/i.test(details.message) ||
        (details.level === 'error' && /dsh-desktop-settings|@dsh-desktop/i.test(details.message))) {
        failures.push(details.message.replace(/token=[^&\s]+/gi, 'token=<redacted>').slice(0, 360))
      }
    })
  })
  const appRoot = process.env.DSH_TEST_ASAR || root
  // 测试设置面板完全隔离 Windows 真实屏保。
  const { windowsSaverRegistry } = require(join(appRoot, 'dist/main/screensaver-registry.js'))
  windowsSaverRegistry.read = async () => ({
    'SCRNSAVE.EXE': 'C:\\Other.scr', ScreenSaveActive: '1', ScreenSaveTimeOut: '600',
  })
  windowsSaverRegistry.write = async () => { throw new Error('测试不能写入系统屏保') }
  require(join(appRoot, 'dist/main/index.js'))
  await app.whenReady()
  assert.equal(app.getPath('userData'), join(dir, 'DeepSeek Harness Desktop-dev'))
  const snapshot = async name => {
    const out = process.env.DSH_TEST_SCREENSHOTS
    if (!out) return
    mkdirSync(out, { recursive: true })
    await delay(350)
    writeFileSync(join(out, name + '.png'), (await host.capturePage()).toPNG())
  }
  const desktop = code => host.executeJavaScript(code, true)
  const web = code => guest.executeJavaScript(code, true)
  const click = id => desktop(`document.getElementById('${id}').click()`)
  const escape = () => desktop('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))')
  const visible = id => desktop(`document.getElementById('${id}').checkVisibility({ visibilityProperty: true })`)
  const section = 'document.querySelector(".dsh-desktop-settings")'
  try {
    if (process.env.DSH_TEST_REPAIR) {
      await until('无效配置仍可打开服务设置', async () => host && !host.isLoading() && await visible('btn-service'))
      const startup = await desktop('window.dshDesktop.harness.getStatus()')
      assert.equal(startup.state, 'idle')
      assert.equal(startup.pid, null)
      await click('btn-service')
      await until('显示原始命令供修复', () => desktop("document.getElementById('cfg-command').value === '--port 0 --no-open'"))
      assert.equal(await desktop("document.getElementById('cfg-autostart').checked"), false)
      await desktop(`(() => {
        const field = document.getElementById('cfg-command')
        field.value = ${JSON.stringify(process.env.DSH_TEST_REPAIR)}
        field.dispatchEvent(new Event('change'))
      })()`)
      await until('修复命令成功写盘', () => desktop("document.getElementById('cfg-status').textContent.includes('已保存')"))
      const stored = JSON.parse(readFileSync(join(app.getPath('userData'), 'config.json'), 'utf8'))
      assert.equal(stored.harness.repairCommand, undefined)
      assert.equal(stored.harness.autoStart, false)
      assert.equal((await desktop('window.dshDesktop.harness.getStatus()')).pid, null)
      await click('btn-restart')
      await click('btn-drawer-close')
      console.log('✓ 启动时坏命令未运行，直接打开本地抽屉修复后手动启动')
    }
    await until('内嵌 Harness 页面', async () => {
      if (!host || host.isLoading()) return false
      const status = await desktop('window.dshDesktop?.harness.getStatus()')
      if (status?.state === 'error') throw new Error(status.error)
      return guest && !guest.isLoading() && guest.getURL().startsWith('http://127.0.0.1:')
    }, 22 * 60_000)
    assert.equal(BrowserWindow.fromWebContents(host)?.isVisible(), false, '隔离测试不应唤起系统前台窗口')
    assert.equal(await visible('harness-view'), true)
    const diag = await desktop('window.dshDesktop.diagnostics.collect()')
    assert.equal(diag.schemaVersion, 2)
    const { launch } = diag.harness
    if (process.env.DSH_TEST_DIRECT) {
      assert.equal(launch.externalNode, process.env.DSH_TEST_DIRECT)
      assert.equal(launch.launcher, 'node')
      assert.equal(launch.nodeSource, 'command')
    }
    assert.ok(!Object.hasOwn(launch, 'command'))
    assert.doesNotMatch(JSON.stringify(diag), /[?&]token=[a-zA-Z0-9_-]{20}/)
    console.log('✓ 启动诊断', launch.launcher, launch.externalNode, launch.settings)
    if (process.env.DSH_TEST_BARE) {
      assert.equal(launch.settings, 'fallback')
      assert.match(launch.settingsReason, /自定义命令/)
      await until('无补丁的官方设置入口', () => web('!!document.querySelector(\'[data-slot="sidebar.settings"]\')'), 90000)
      await click('btn-drawer')
      await until('无补丁本地抽屉', () => visible('drawer-nav'))
      await escape()
      assert.equal(await visible('drawer'), false)
      // 丢弃这次导航应答，验证 guest 无回复时也能靠外壳的超时回退进入本地设置。
      await desktop(`document.getElementById('harness-view').addEventListener('ipc-message', function drop(event) {
        if (event.channel !== 'desktop-settings:navigated') return
        event.stopImmediatePropagation()
        this.removeEventListener('ipc-message', drop, true)
        this.dataset.droppedNavigation = 'true'
      }, true)`)
      await click('btn-drawer')
      await until('没有导航应答时回退到本地抽屉', () => visible('drawer-nav'))
      assert.equal(await desktop("document.getElementById('harness-view').dataset.droppedNavigation"), 'true')
      assert.deepEqual(failures, [])
      console.log('✓ 未注入补丁的官方页面正常，明确拒绝导航或无应答时都能打开本地抽屉')
      writeFileSync(join(dir, 'passed'), 'ok')
      return
    }
    assert.equal(launch.settings, 'patch')
    assert.equal(launch.settingsReason, null)
    assert.equal(await desktop('document.querySelector("#main-nav, #view-workbench, #view-workspaces, #topbar-status, #activity-detail")'), null)
    assert.equal(await visible('pet-canvas'), false)
    assert.equal(await guest.executeJavaScript('typeof window.dshDesktop'), 'undefined')
    for (const call of ['open("usage")', 'setEnabled("updates", true)']) {
      const error = await guest.executeJavaScript(`(async () => {
        try { await window.dshDesktopSettings.${call}; return "" } catch (e) { return e.message }
      })()`)
      assert.match(error, /需要用户操作/)
    }
    assert.equal(await web('window.dshDesktopSettings?.version'), 1)
    const before = await web('window.dshDesktopSettings.read()')
    assert.deepEqual(Object.keys(before).sort(), ['notifications', 'screensaver', 'updates'])
    await until('官方设置入口', () => web('!!document.querySelector(\'[data-slot="sidebar.settings"]\')'), 90000)
    await until('会话页完成加载', async () => !(await visible('view-error')))
    await snapshot('desktop')
    await desktop('document.getElementById("btn-drawer").dispatchEvent(new MouseEvent("click", { shiftKey: true }))')
    assert.equal(await visible('drawer-nav'), true)
    await escape()
    assert.equal(await visible('drawer'), false)
    await click('btn-drawer')
    await until('桌面端设置分区', () => web(`!!${section}`))
    await until('会话保持可见', () => visible('harness-view'))
    assert.equal(await visible('drawer'), false)
    const labels = await web('Array.from(document.querySelectorAll(\'[data-shortcut-modal="settings"] nav button\'), b => b.textContent)')
    assert.match(labels.at(-1), /桌面端|Desktop/)
    assert.ok(labels.some(name => /模型|Models/.test(name)))
    assert.equal(await web(`${section}.querySelectorAll('.dds-open').length`), 12)
    await until('开关就绪', () => web(`${section}.querySelectorAll('[role="switch"]').length === 3`))
    console.log('✓ 官方设置导航和顶栏直达', labels.join(' / '))
    await snapshot('settings')
    const rows = ['wallpaper', 'screensaver', 'notifications', 'usage', 'remote', 'qq', 'telegram',
      'webhook', 'harness', 'backup', 'diagnostics', 'updates']
    const controls = { screensaver: 'ss-enabled', notifications: 'notify-enabled', updates: 'upd-autocheck' }
    for (const [index, panel] of rows.entries()) {
      const row = `${section}.querySelectorAll('.dds-row')[${index}]`
      const toggle = `${row}.querySelector('[role="switch"]')`
      if (controls[panel]) {
        await web(`${toggle}.click()`)
        await until(panel + ' 开关写入', async () => (await web('window.dshDesktopSettings.read()'))[panel] === !before[panel])
        const stored = JSON.parse(readFileSync(join(app.getPath('userData'), 'config.json'), 'utf8'))
        assert.equal(panel === 'updates' ? stored.updater.autoCheck : stored[panel].enabled, !before[panel])
      }
      await web(`${row}.querySelector('.dds-open').click()`)
      await until('面板 ' + panel, () => desktop(`!document.getElementById('drawer').classList.contains('hidden')`))
      assert.equal(await visible('drawer-nav'), false)
      assert.deepEqual(await desktop(`Array.from(document.querySelectorAll('#drawer > .panel:not(.drawer-panel-hidden)'), item => item.dataset.desktopPanel)`), [panel])
      if (panel === 'screensaver') {
        await until('识别第三方屏保', () => desktop("document.getElementById('ss-registered').textContent.includes('其他屏保')"))
        assert.equal(await desktop("document.getElementById('btn-ss-unregister').disabled"), true)
        assert.equal(await desktop("document.getElementById('btn-ss-register').disabled"), false)
      }
      if (panel === 'remote') {
        await until('未启用状态', () => desktop("document.getElementById('remote-pause-status').textContent === '未启用'"))
        assert.equal(await visible('btn-remote-pause'), false)
        assert.equal(await visible('btn-remote-resume'), false)
        assert.equal(await desktop("document.querySelectorAll('#remote-qr img').length"), 0)
      }
      if (panel === 'harness') {
        assert.equal(await visible('log-view'), false)
        await desktop('document.querySelector("#harness-logs summary").click()')
        await until('按需读取服务日志', () => desktop('!!document.getElementById("log-view").textContent'))
        assert.equal(await visible('log-view'), true)
        assert.equal(await visible('btn-export-logs'), true)
        assert.equal(await visible('btn-restart'), true)
        await click('btn-refresh-logs')
        const original = await desktop('window.dshDesktop.harness.getConfig()')
        await desktop(`(() => {
          const input = document.getElementById('cfg-command')
          input.value = '--port 0 --no-open'
          input.dispatchEvent(new Event('change'))
        })()`)
        await until('命令错误明确标记为未保存', () => desktop("document.getElementById('cfg-status').textContent.includes('未保存')"))
        assert.deepEqual(await desktop('window.dshDesktop.harness.getConfig()'), original)
        assert.equal(JSON.parse(readFileSync(join(app.getPath('userData'), 'config.json'), 'utf8')).harness.command, original.command)
        console.log('✓ 错误命令未写入、未重启服务，面板显示未保存')
      }
      if (panel === 'wallpaper') {
        const changeMask = value => desktop(`(() => {
          const slider = document.getElementById('wall-mask')
          slider.value = String(${value})
          slider.dispatchEvent(new Event('input'))
        })()`)
        const matchesMask = async expected => {
          const outer = await desktop("Number(document.body.style.getPropertyValue('--wallpaper-mask'))")
          const inner = await web("getComputedStyle(document.documentElement, '::before').backgroundColor")
          const alpha = Number(/, ([\d.]+)\)$/.exec(inner)?.[1])
          return outer === expected && Math.abs(alpha - expected) < 0.01
        }
        await until('内嵌页初始遮罩', () => matchesMask(0.55))
        await changeMask(0.75)
        await changeMask(0.25)
        await until('拖动遮罩时内外同步', () => matchesMask(0.25), 3500)
        await until('保存遮罩', async () => (await desktop('window.dshDesktop.appearance.getConfig()')).mask === 0.25)
        const blocked = join(app.getPath('userData'), 'config.json.tmp')
        mkdirSync(blocked)
        try {
          await changeMask(0.8)
          await until('遮罩失败提示', () => desktop("document.body.innerText.includes('遮罩未保存')"))
          await until('遮罩回滚到上次保存值', () => matchesMask(0.25))
          assert.equal(await desktop("document.getElementById('wall-mask').value"), '0.25')
          assert.equal(JSON.parse(readFileSync(join(app.getPath('userData'), 'config.json'), 'utf8')).appearance.mask, 0.25)
        } finally { rmdirSync(blocked) }
        console.log('✓ 主窗口和内嵌页拖动遮罩同步，失败时共同回滚')
        await click('pet-enabled')
        assert.ok(await desktop('!document.getElementById("pet-canvas").classList.contains("hidden")'))
        await click('pet-enabled')
        // 仅在临时 Electron 进程用项目图标代替文件选择对话框，真实编辑器不写入壁纸。
        const original = dialog.showOpenDialog
        try {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [join(root, 'assets/icon.png')] })
          await click('btn-wall-window')
          await until('壁纸编辑器', () => visible('wall-editor'))
          await escape()
          assert.equal(await visible('wall-editor'), false)
          assert.equal(await visible('drawer'), true)
        } finally { dialog.showOpenDialog = original }
      }
      if (controls[panel]) {
        const input = `document.getElementById('${controls[panel]}')`
        await until('本地开关同步', async () => await desktop(input + '.checked') === !before[panel])
        if (panel === 'updates') assert.equal(await visible('btn-open-release'), false)
        await desktop(input + '.click()')
        await until('本地开关写回', async () => (await web('window.dshDesktopSettings.read()'))[panel] === before[panel])
      }
      if (panel === 'wallpaper') await escape()
      else await click(panel === 'usage' ? 'drawer-mask' : 'btn-drawer-close')
      assert.equal(await visible('drawer'), false)
      assert.equal(await web(`!!${section}`), true)
      if (controls[panel]) {
        await until('返回设置后刷新 ' + panel, async () => await web(`${toggle}.getAttribute('aria-checked')`) === String(before[panel]))
      }
    }
    assert.deepEqual(await web('window.dshDesktopSettings.read()'), before)
    console.log('✓ 12 个面板精确跳转与返回，3 个开关写入和本地读回')
    // 只在临时 userData 里占用原子保存的临时路径，验证失败不会被当成成功。
    const blocked = join(app.getPath('userData'), 'config.json.tmp')
    const toggle = `${section}.querySelector('[role="switch"]')`
    console.log('验证写入失败回滚，接下来的三次临时目录 EISDIR 错误符合预期')
    mkdirSync(blocked)
    try {
      await web(toggle + '.click()')
      await until('官方设置错误提示', () => web(`/未保存|Could not save/.test(${section}.querySelector('[role="alert"]')?.textContent)`))
      assert.equal(await web(toggle + '.getAttribute("aria-checked")'), String(before.screensaver))
      await web(`${section}.querySelectorAll('.dds-open')[1].click()`)
      await until('本地屏保设置', () => visible('ss-enabled'))
      await click('ss-enabled')
      await until('保存失败后回滚', () => desktop(`document.querySelector('.toast-error') && document.getElementById('ss-enabled').checked === ${before.screensaver}`))
      assert.deepEqual(await web('window.dshDesktopSettings.read()'), before)
      await click('btn-drawer-close')
      const originalOpen = dialog.showOpenDialog
      try {
        const preferences = join(dir, 'preferences.json')
        writeFileSync(preferences, JSON.stringify({ notifications: { enabled: !before.notifications } }))
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [preferences] })
        await web(`${section}.querySelectorAll('.dds-open')[9].click()`)
        await until('本地备份面板', () => visible('btn-config-import'))
        await click('btn-config-import')
        await until('导入失败提示', () => desktop("document.getElementById('config-status').textContent.includes('失败')"))
        assert.deepEqual(await web('window.dshDesktopSettings.read()'), before)
      } finally { dialog.showOpenDialog = originalOpen }
    } finally { rmdirSync(blocked) }
    await click('btn-drawer-close')
    console.log('✓ 写入失败提示与回滚、Shift 备用入口、遮罩和 Esc 逐层返回')
    await until('空目录配置模型按钮', () => visible('btn-configure-model'))
    await click('btn-configure-model')
    await until('空目录进入模型设置', () => web(`/模型|Models/.test(document.querySelector('[data-shortcut-modal="settings"] nav [aria-current]')?.textContent)`))
    console.log('✓ 官方模型设置仍可用，空目录直达官方模型设置')
    // 模拟本次文档内插件已卸载，验证未注册回调时顶栏仍可打开本地设置。
    await web('window.dshDesktopSettings.onNavigate(() => true)()')
    await click('btn-drawer')
    await until('无插件时的本地抽屉', () => visible('drawer-nav'))
    await escape()
    console.log('✓ 插件卸载后顶栏仍能打开本地抽屉')
    assert.deepEqual(failures, [])
    writeFileSync(join(dir, 'passed'), 'ok')
  } catch (error) {
    console.error('运行时问题', failures)
    if (host && !host.isDestroyed()) console.error('外壳状态', await desktop(`({
      ready: document.readyState,
      drawer: document.getElementById('drawer')?.className,
      nav: document.getElementById('drawer-nav')?.className,
      group: document.querySelector('.drawer-tab.active')?.dataset.drawerGroup,
      viewError: document.getElementById('view-error')?.className
    })`).catch(() => '(unavailable)'))
    if (guest && !guest.isDestroyed()) console.error('当前页面', await web('document.body.innerText.slice(0, 600)').catch(() => '(unavailable)'))
    throw error
  }
}

if (!process.versions.electron) runIsolated()
else {
  const { app } = require('electron')
  // Electron 等待 ESM 入口完成才发出 ready，此处不能顶层 await app.whenReady()。
  void exercise(app, process.env.DSH_SETTINGS_TEST_DIR).catch(error => {
    console.error(error)
    process.exitCode = 1
  }).finally(() => app.quit())
}
