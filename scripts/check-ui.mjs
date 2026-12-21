/**
 * node scripts/check-ui.mjs（先 npm run build）
 * 真实 Electron、远程网关和 SSE。默认使用模拟会话，追加 --live 使用隔离的 rc.4 和本地模型。
 * 不连接运行中的桌面进程，不读取用户配置。可设置 DSH_TEST_SCREENSHOTS 保存截图。
 */
import assert from 'node:assert/strict'
import { openPhone, until } from './phone-browser.mjs'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

function isolated() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ui-'))
  try {
    const live = process.argv.includes('--live')
    const env = { ...process.env }
    for (const key of Object.keys(env)) {
      if (/^DSH_|ELECTRON_RUN_AS_NODE|DEEPSEEK|API_KEY|^OPENAI|^ANTHROPIC/i.test(key)) delete env[key]
    }
    Object.assign(env, {
      DSH_PWA_TEST_DIR: dir, DSH_TEST_SCREENSHOTS: process.env.DSH_TEST_SCREENSHOTS ?? '',
      USERPROFILE: dir, HOME: dir, TEMP: dir, TMP: dir, TMPDIR: dir, APPDATA: dir, LOCALAPPDATA: dir,
    })
    if (live) {
      env.DSH_TEST_NODE = process.execPath
      if (process.env.DSH_DESKTOP_DSH_BIN) env.DSH_DESKTOP_DSH_BIN = resolve(process.env.DSH_DESKTOP_DSH_BIN)
    }
    const result = spawnSync(String(require('electron')), [fileURLToPath(import.meta.url)], {
      cwd: resolve(import.meta.dirname, '..'), env, windowsHide: true, stdio: 'inherit', timeout: live ? 26 * 60_000 : 120000,
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0)
    assert.ok(existsSync(join(dir, 'passed')), '未完成 PWA 验证')
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 })
    assert.ok(!existsSync(dir))
    console.log('✓ 已清理隔离浏览器与临时数据')
  }
}

function fixture(dir) {
  const { EventHub } = require('../dist/main/event-hub.js')
  const { RemoteGateway } = require('../dist/main/gateway.js')
  const preset = join(dir, 'notes')
  mkdirSync(preset)
  const wallpaper = { path: null, position: { x: .5, y: .5 } }
  const store = {
    remote: {
      enabled: true, port: 0, bindHost: '127.0.0.1', paused: false,
      token: randomUUID(), expiresAt: null, blacklistedDevices: [], approvedDevices: [],
      presetWorkspaceRoots: [preset],
    },
    appearance: { phone: { ...wallpaper, path: resolve('assets/icon.png') }, window: wallpaper }, chatSessions: {},
  }
  const config = {
    get: () => store, appendAudit: () => {}, activities: () => [], upsertActivity: () => {},
    update(section, patch) { Object.assign(store[section], patch); return store[section] },
  }
  const workspaces = [
    { workspaceId: 'docs', path: join(dir, 'docs'), title: '设计手记' },
    { workspaceId: 'web', path: join(dir, 'web'), title: '轻舟 · 官网' },
    { workspaceId: 'tools', path: join(dir, 'tools'), title: '开发工具' },
  ]
  const now = Date.now()
  const items = [
    ['chat', 0, '为夜间阅读调一组配色', 1], ['icon', 0, '图标的线宽和留白', 38],
    ['guide', 0, '整理移动端设计规范', 80], ['hero', 1, '首屏动效与加载性能', 120],
    ['i18n', 1, '检查中英文文案', 1440], ['cli', 2, '给 CLI 加上主题选择', 1560],
    ['archive', 2, '迁移配置', 4800],
  ].map(([sessionId, space, title, minutes]) => ({
    sessionId, cwd: workspaces[space].path, title, updatedAt: now - Number(minutes) * 60000, running: sessionId === 'hero',
  }))
  const userData = text => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
  const replyData = text => ({ message: { content: [{ type: 'reasoning-text', text: '不可见' }, { type: 'text', text }] } })
  const history = [
    { type: 'turn/start', seq: 1 },
    { type: 'user/message', seq: 2, data: userData('给阅读页选一组深色配色，尽量柔和，代码也要看得清。') },
    { type: 'assistant/message', seq: 3, data: replyData('试试用**墨蓝**做底色，配一点偏青的高光。正文用柔白，长时间阅读时对比会更舒适。\n\n```css\n:root {\n  --page: #101827;\n  --text: #e4ecf5;\n  --accent: #75e3dc;\n}\n```\n\n链接用 `accent`，再加一条细下划线，读者也能靠形状识别。') },
    { type: 'turn/end', seq: 4, data: { reason: { kind: 'completed' } } },
  ]
  const catalog = {
    groups: [{ id: 'deepseek', name: 'DeepSeek', models: [
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }, { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' },
    ] }], default: { provider: 'deepseek', model: 'deepseek-v4-pro' },
  }
  const calls = []
  const answers = []
  const archived = new Set(['archive'])
  let broadcast
  let failPrompt = false
  let failHistory = false
  let pendingCatalog
  let createCount = 0
  const client = {
    openMux(listener, state) { broadcast = listener; state(true); return () => state(false) },
    async rpc(method, payload) {
      calls.push({ method, payload })
      switch (method) {
        case 'models.catalog':
          if (pendingCatalog) await pendingCatalog
          return catalog
        case 'workspace.list': return { items: workspaces, archivedSessionIds: [...archived] }
        case 'workspace.archiveSession': archived.add(payload.sessionId); return {}
        case 'workspace.unarchiveSession': archived.delete(payload.sessionId); return {}
        case 'session.list': return { items }
        case 'session.history': {
          if (failHistory && payload.beforeSeq !== undefined) throw new Error('分页暂不可用')
          const records = payload.sessionId === 'chat' ? history.filter(event => event.seq < (payload.beforeSeq ?? Infinity)) : []
          return { events: records.slice(-payload.maxMessages).map(event => ({ event })), hasMore: records.length > payload.maxMessages }
        }
        case 'session.create': return { sessionId: 'new-' + ++createCount }
        case 'session.selectModel': return { selected: { model: payload.model, provider: payload.provider } }
        case 'session.prompt':
          if (failPrompt) throw new Error('暂不可用')
          return { accepted: true }
        case 'session.cancel': return { accepted: true }
        default: throw new Error('未知方法 ' + method)
      }
    },
    async respond(rpcId, result) {
      answers.push({ rpcId, result })
      emit(rpcId === 'approve' ? 'approval/resolved' : 'question/resolved', {}, rpcId)
      return { accepted: true }
    },
  }
  const harness = Object.assign(new EventEmitter(), { client: () => client, status: () => ({ state: 'running' }) })
  const hub = new EventHub(harness, config)
  const gateway = new RemoteGateway(config, harness, hub, { exportSession: async () => ({ markdown: '# 设计手记\n\n> 导出不完整', truncated: true }) })
  function emit(method, data, rpcId = String(randomUUID())) {
    broadcast({ type: 'server-request', method, payload: { sessionId: 'chat', ...data }, rpcId })
  }
  function event(type, data, seq = undefined) { emit('session/event', { event: { type, data, seq } }) }
  return {
    gateway, hub, store, preset, calls, answers, emit, event, replyData, userData,
    status: state => harness.emit('status', { state }),
    holdCatalog() {
      let release
      pendingCatalog = new Promise(resolve => { release = resolve })
      return () => { release(); pendingCatalog = undefined }
    },
    fail: enabled => { failPrompt = enabled },
    failHistory: enabled => { failHistory = enabled },
    addOffline(first, count) {
      for (let seq = first; seq < first + count; seq++) history.push({ type: 'user/message', seq, data: userData('offline_' + seq) })
    },
    last: method => calls.filter(c => c.method === method).at(-1)?.payload,
  }
}

async function exercise(app, BrowserWindow, dir) {
  assert.ok(dir && process.env.USERPROFILE === dir && !app.isPackaged)
  for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, dir)
  // 最后一个隐藏窗口销毁后，仍需完成服务重启验证和清理。统一由 finally 退出。
  app.on('window-all-closed', () => {})
  app.disableHardwareAcceleration()
  await app.whenReady()
  if (process.env.DSH_TEST_NODE) {
    await import('./harness-contract-test.mjs')
    writeFileSync(join(dir, 'passed'), 'ok')
    return
  }
  const test = fixture(dir)
  const { gateway, hub, store } = test
  gateway.start()
  const { win, wc, downloads, failures, js, click, fill, wait, resize, capture } = openPhone(BrowserWindow)
  try {
    await until('网关监听', () => gateway.server?.address()?.port)
    const base = 'http://127.0.0.1:' + gateway.server.address().port
    const token = store.remote.token
    const chatRow = '.session-row'
    const connected = `q('#view-main').dataset.link === 'online' && !q('#view-main').hidden && document.querySelectorAll('.session-row').length >= 7`
    const listOpen = `!q('#view-main').classList.contains('in-chat')`
    const chatOpen = `q('#view-main').classList.contains('in-chat') && !q('#btn-chat-model').disabled`
    await win.loadURL(base + '/')
    await wait(`q('#conn-server').value.startsWith('http')`)
    await fill('#conn-server', '')
    await capture('connect')
    await resize(320, 568)
    await capture('connect-small')
    await click('#btn-scan')
    await wait(`q('#sheet').open && !q('#scan-panel').hidden`)
    await click('#btn-sheet-close')
    await resize(390, 844)
    await fill('#conn-server', base)
    const releaseCatalog = test.holdCatalog()
    await fill('#conn-token', token)
    await click('#btn-connect')
    await until('慢连接', () => test.last('models.catalog'))
    await click('#btn-connect')
    assert.equal(await js("q('#conn-server').disabled"), false)
    releaseCatalog()
    await fill('#conn-token', 'invalid')
    await click('#btn-connect')
    await wait(`q('#conn-status').textContent.includes('令牌无效')`)
    await fill('#conn-server', base.slice(7))
    await fill('#conn-token', token)
    await click('#btn-connect')
    await wait(connected)
    assert.equal(await js("localStorage.getItem('dsh-token')"), null)
    await wait("!q('#wallpaper').hidden && q('#wallpaper').src.startsWith('blob:')")
    await capture('sessions')
    assert.equal(store.remote.approvedDevices.length, 1)
    await fill('#session-search', '轻舟')
    assert.equal(await js("document.querySelectorAll('.session-row').length"), 2)
    await fill('#session-search', '没有这段文本')
    await wait(`q('#workspace-list').innerText.includes('没有匹配')`)
    await capture('no-results')
    await click('#workspace-list .empty button')
    await click(chatRow)
    await wait(chatOpen + ` && !!q('.code-wrap pre')`)
    assert.ok(!await js(`q('#messages').innerText.includes('不可见')`))
    await capture('chat')
    console.log('✓ 手机慢连接取消、鉴权、会话搜索、Markdown 历史与代码块')
    await fill('#chat-input', '一份草稿')
    await click('#btn-menu')
    await wait(listOpen)
    await click('.session-row:nth-child(2)')
    await wait(chatOpen)
    assert.equal(await js("q('#chat-input').value"), '')
    await click('#btn-menu')
    await wait(listOpen)
    await click(chatRow)
    await wait(chatOpen)
    assert.equal(await js("q('#chat-input').value"), '一份草稿')
    await click('#btn-chat-model')
    await wait("!!q('#model-list button')")
    await capture('models')
    await click('#model-list button:last-child')
    await wait("!q('#sheet').open && q('#btn-chat-model').innerText.includes('Flash')")
    assert.deepEqual(test.last('session.selectModel'), { sessionId: 'chat', provider: 'deepseek', model: 'deepseek-v4-flash' })
    await click('#btn-more')
    await click('#btn-chat-export')
    await until('导出会话', () => downloads.includes('chat.md'))
    await wait("q('#toast-host').textContent.includes('导出不完整')")
    await wait("!q('#sheet').open")
    console.log('✓ 草稿分离、切换模型与 Markdown 导出')
    test.fail(true)
    await click('#btn-chat-send')
    await wait("q('#toast-host').textContent.includes('发送失败')")
    assert.equal(await js("q('#chat-input').value"), '一份草稿')
    test.fail(false)
    await fill('#chat-input', '加一组小标题色')
    await click('#btn-chat-send')
    await wait("q('#chat-input').value === ''")
    assert.deepEqual(test.last('session.prompt'), {
      sessionId: 'chat', mode: 'queue', content: [{ type: 'text', text: '加一组小标题色' }],
    })
    test.event('turn/start', {}, 5)
    test.event('user/message', test.userData('加一组小标题色'), 6)
    const delta = text => test.event('assistant/chunk', { chunk: { type: 'text-delta', text } })
    delta('建议用**')
    delta('雾蓝**')
    await wait(`q('.streaming strong')?.textContent === '雾蓝'`)
    await resize(320, 568)
    await fill('#chat-input', '先预览一下')
    assert.ok(await js("q('#btn-chat-model > span').scrollWidth <= q('#btn-chat-model > span').clientWidth"))
    await capture('stream-small')
    await click('#btn-chat-steer')
    await wait("q('#chat-input').value === ''")
    assert.equal(test.last('session.prompt').mode, 'steer')
    await fill('#chat-input', '顺便做一份浅色版')
    await click('#btn-chat-send')
    await wait("q('#chat-input').value === ''")
    assert.equal(test.last('session.prompt').mode, 'queue')
    await click('#btn-chat-stop')
    await until('停止生成', () => test.last('session.cancel')?.sessionId === 'chat')
    test.event('assistant/message', test.replyData('建议用**雾蓝**。'), 7)
    test.event('turn/end', { reason: { kind: 'aborted' } }, 8)
    await wait("q('#btn-chat-stop').hidden && q('#messages').innerText.includes('已停止生成')")
    assert.equal(await js("document.querySelectorAll('.msg-assistant').length"), 2)
    await resize(390, 844)
    console.log('✓ 发送失败保留原文、无序号流式增量、插入、排队与停止')
    test.emit('approval/requested', { approvalId: 'one', toolName: 'Shell', reason: 'npm run preview' }, 'approve')
    await wait("!!q('.approval')")
    await wait("q('.approval .primary').getBoundingClientRect().bottom <= q('#chat-stream').getBoundingClientRect().bottom")
    await wait("!q('#toast-host').childElementCount")
    await capture('approval')
    gateway.disconnect()
    await wait("q('#view-main').dataset.link === 'retrying'")
    await wait(connected + " && !!q('.approval') && !q('#interactions').inert")
    assert.equal(await js("document.querySelectorAll('.approval').length"), 1)
    assert.equal(await js("document.querySelectorAll('.msg-assistant').length"), 2)
    await js("q('#chat-stream').scrollTop = 0")
    await wait("!q('#btn-latest').hidden")
    await click('#btn-latest')
    await wait("q('.approval .primary').getBoundingClientRect().bottom <= q('#chat-stream').getBoundingClientRect().bottom")
    await click('.approval .primary')
    await wait("!q('.approval')")
    assert.deepEqual(test.answers[0], {
      rpcId: 'approve', result: { ok: true, value: { sessionId: 'chat', approvalId: 'one', outcome: 'allowed-once' } },
    })
    test.emit('question/requested', { questions: [
      { id: 'a', question: '喜欢哪种色调？', options: [{ label: '冷色' }, { label: '暖色' }] },
      { id: 'b', question: '还有其他建议吗？' },
    ] }, 'ask')
    await wait("!!q('.question')")
    await click('.question input[type=radio]')
    await fill('.question fieldset:nth-of-type(2) .input-line', '降低亮度')
    await click('.question button')
    await wait("!q('.question')")
    assert.deepEqual(test.answers[1].result.value.answer.answers, [
      { id: 'a', selected: ['冷色'] }, { id: 'b', selected: [], custom: '降低亮度' },
    ])
    assert.equal(hub.pending.size, 0)
    await resize(1100, 780)
    await wait("!q('#toast-host').childElementCount")
    await capture('wide')
    await resize(390, 844)
    console.log('✓ SSE 重连、历史去重、待处理卡片恢复与实际响应协议')
    const sends = test.calls.filter(c => c.method === 'session.prompt').length
    const catalogCalls = test.calls.filter(c => c.method === 'models.catalog').length
    await fill('#chat-input', '断线草稿')
    test.emit('approval/requested', { approvalId: 'old', toolName: 'test' }, 'old-request')
    await wait("!!q('.approval')")
    test.status('stopped')
    await wait("q('#view-main').dataset.link === 'upstream' && q('#btn-chat-send').disabled && !q('.approval')")
    assert.equal(gateway.activeSse.size, 1, '网关仍连接，只有上游不可用')
    assert.equal(hub.pending.size, 0)
    assert.equal(await js("q('#wallpaper').hasAttribute('src')"), false)
    test.addOffline(9, 83)
    test.status('running')
    await wait(connected + " && !q('#btn-chat-send').disabled && !q('.approval')")
    const offline = () => js("Array.from(document.querySelectorAll('.msg-user'), row => row.textContent).filter(t => t.startsWith('offline_'))")
    assert.deepEqual(await offline(), Array.from({ length: 83 }, (_, i) => 'offline_' + (i + 9)))
    await until('上游恢复后重读模型', () => test.calls.filter(c => c.method === 'models.catalog').length > catalogCalls)
    assert.equal(await js("q('#chat-input').value"), '断线草稿')
    assert.equal(test.calls.filter(c => c.method === 'session.prompt').length, sends)
    console.log('✓ 手机保持打开，上游断开时清空审批、停发，重连恢复模型与草稿且不重发')
    test.status('stopped')
    await wait("q('#view-main').dataset.link === 'upstream'")
    test.addOffline(92, 42)
    test.failHistory(true)
    test.status('running')
    await wait("!!q('#messages .empty button') && q('#btn-chat-send').disabled")
    test.event('user/message', test.userData('offline_133'), 133)
    test.failHistory(false)
    await click('#messages .empty button')
    await wait("!q('#btn-chat-send').disabled")
    assert.deepEqual(await offline(), Array.from({ length: 125 }, (_, i) => 'offline_' + (i + 9)))
    assert.equal(await js("q('#chat-input').value"), '断线草稿')
    assert.equal(test.calls.filter(c => c.method === 'session.prompt').length, sends)
    test.status('stopped')
    await wait("q('#view-main').dataset.link === 'upstream'")
    test.addOffline(134, 350)
    test.status('running')
    await wait("q('#messages').innerText.includes('较早消息') && !q('#btn-chat-send').disabled")
    const recent = await offline()
    assert.deepEqual(recent, Array.from({ length: 300 }, (_, i) => 'offline_' + (i + 184)))
    console.log('✓ 手机断线跨 40 条补页、失败后重试无缺口、超出 300 条时明确提示范围')
    await click('#btn-more')
    await click('#btn-archive')
    await wait("!q('#sheet').open")
    assert.equal(test.last('workspace.archiveSession').sessionId, 'chat')
    await click('#btn-more')
    await click('#btn-archive')
    await wait("!q('#sheet').open")
    assert.equal(test.last('workspace.unarchiveSession').sessionId, 'chat')
    for (const [option, expected] of [['', {}], ['0', { workspaceId: 'docs' }], ['3', { cwd: test.preset }]]) {
      await click('#btn-menu')
      await wait(listOpen)
      await click('#btn-new-session')
      await wait("!q('#btn-newsess-create').disabled && q('#newsess-workspace').options.length === 5")
      await fill('#newsess-workspace', option)
      if (option === '') await capture('new-session')
      await click('#btn-newsess-create')
      await wait(chatOpen + " && !q('#sheet').open && !q('#chat-empty').hidden")
      assert.deepEqual(test.last('session.create'), expected)
    }
    await wait("!q('#toast-host').childElementCount")
    await capture('empty')
    await click('#chat-status')
    await click('[data-theme="tide"]')
    await capture('appearance')
    assert.equal(await js("document.documentElement.dataset.theme"), 'tide')
    await click('#btn-forget')
    await wait("!q('#view-connect').hidden")
    assert.equal(await js("q('#wallpaper').hasAttribute('src')"), false)
    assert.equal(await js("localStorage.getItem('dsh-token')"), null)
    assert.equal(await js("q('#messages').childElementCount"), 0)
    console.log('✓ 归档与恢复、三种新对话目录、切换主题与清除连接')
    await wait(`'serviceWorker' in navigator && !!navigator.serviceWorker.controller`)
    await win.loadURL(base + '/?token=' + token)
    await wait("!q('#view-connect').hidden && q('#conn-token').value && !q('#remember').checked && !q('#remember').disabled")
    assert.equal(wc.getURL(), base + '/')
    assert.equal(await js("localStorage.getItem('dsh-token')"), null)
    await click('#remember')
    await click('#btn-connect')
    await wait(connected)
    assert.equal(await js("localStorage.getItem('dsh-token')"), token)
    await win.loadURL(base + '/')
    await wait(connected)
    assert.equal(wc.getURL(), base + '/')
    assert.ok(await js(`caches.keys().then(async keys => {
      const urls = (await Promise.all(keys.map(async key => (await caches.open(key)).keys()))).flat().map(r => new URL(r.url))
      return urls.some(url => url.pathname === '/app.js') && urls.every(url => !url.search && !url.pathname.startsWith('/api/'))
    })`))
    await click('#btn-open-settings')
    await click('#btn-disconnect')
    await wait("!q('#view-connect').hidden")
    await fill('#conn-server', 'http://localhost')
    assert.equal(await js("q('#conn-token').value.length"), 0)
    await fill('#conn-server', base + '/#token=' + token)
    assert.equal(await js("q('#remember').checked"), false)
    await click('#btn-connect')
    await wait(connected)
    assert.equal(await js("localStorage.getItem('dsh-token')"), null)
    console.log('✓ 配对链接、外壳缓存隔离、切换主机与免保存连接')
    assert.deepEqual(failures, [])
    writeFileSync(join(dir, 'passed'), 'ok')
  } catch (error) {
    console.error('运行时错误', failures)
    console.error(await js(`(() => {
      const list = q('#chat-stream')
      return { top: list.scrollTop, max: list.scrollHeight - list.clientHeight, sticky: q('#btn-latest').hidden,
        target: q('.approval .primary')?.getBoundingClientRect().bottom, bottom: list.getBoundingClientRect().bottom }
    })()`).catch(() => ''))
    console.error(await js("document.body.innerText.slice(-650)").catch(() => '无可用页面'))
    throw error
  } finally {
    win.destroy()
    gateway.stop()
    hub.dispose()
  }
}

if (!process.versions.electron) isolated()
else {
  const { app, BrowserWindow } = require('electron')
  void exercise(app, BrowserWindow, process.env.DSH_PWA_TEST_DIR).catch(error => {
    console.error(error)
    process.exitCode = 1
  }).finally(() => app.quit())
}
