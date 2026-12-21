/**
 * 真实 0.3.0-rc.4 合约，独立运行 node scripts/harness-contract-test.mjs。
 * 可设置 DSH_DESKTOP_DSH_BIN 指向已安装的 @deepseek-ai/dsh/lib/bin.js。
 * 创建临时 HOME、DSH_HOME 和工作区，唯一的模型是本进程的回环 HTTP 测试服务。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
// 始终编译工作树中的主进程代码，避免用过期 dist 验证另一份协议实现。
const node = process.versions.electron ? process.env.DSH_TEST_NODE : process.execPath
assert.ok(node)
execFileSync(node, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.json'], {
  cwd: root, windowsHide: true, stdio: 'inherit',
})
const { HarnessManager } = require('../dist/main/harness.js')
const { HARNESS_COMMAND, HARNESS_VERSION } = require('../dist/main/rpc-protocol.js')
const { EventHub } = require('../dist/main/event-hub.js')
const { LocalDb } = require('../dist/main/db.js')
const { ModelManager } = require('../dist/main/models.js')
const { RemoteCommandProcessor } = require('../dist/main/remote-commands.js')
const { RemoteGateway } = require('../dist/main/gateway.js')

function command() {
  if (process.argv.includes('--npx')) return HARNESS_COMMAND
  const installed = join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  const scratch = join('dsh-overhaul-scratch', 'h030', installed)
  const override = process.env.DSH_DESKTOP_DSH_BIN
  const bin = override ? resolve(override) : [
    join(root, installed), resolve(root, '../../..', scratch), join(homedir(), scratch),
  ].find(existsSync)
  if (!bin) return HARNESS_COMMAND
  const pkg = JSON.parse(readFileSync(join(dirname(bin), '..', 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@deepseek-ai/dsh')
  assert.equal(pkg.version, HARNESS_VERSION)
  return `"${node}" "${bin}" web --port 0 --no-open`
}

const template = command()
// --live 的临时目录位于外层测试创建的独立用户目录中，Windows 要等 Electron 退出后才能删除它。
const cleanupByParent = !!process.versions.electron
if (cleanupByParent) assert.equal(resolve(tmpdir()), resolve(process.env.DSH_PWA_TEST_DIR))
const temp = mkdtempSync(join(tmpdir(), 'dsh-desktop-contract-'))
const home = join(temp, 'home')
const cwd = join(temp, 'workspace')
for (const path of [home, cwd]) mkdirSync(path)
for (const key of Object.keys(process.env)) {
  if (/^DSH_|DEEPSEEK|API_KEY|^OPENAI|^ANTHROPIC/i.test(key)) delete process.env[key]
}
Object.assign(process.env, {
  DSH_HOME: home, USERPROFILE: temp, HOME: temp, APPDATA: temp, LOCALAPPDATA: temp, TEMP: temp, TMP: temp, TMPDIR: temp,
  NO_PROXY: '127.0.0.1,localhost',
})

// 模拟 OpenAI 的流式上游。客户端、CLI、存储、HTTP 与 WebSocket 均使用真实实现。
let modelCalls = 0
let nextReply = 'text'
const model = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'local-test', object: 'model' }] }))
    return
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404).end()
    return
  }
  req.resume()
  modelCalls++
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const chunk = (delta, finish = null) => {
    const data = { id: 'chatcmpl-contract', object: 'chat.completion.chunk', model: 'local-test',
      created: Math.floor(Date.now() / 1000), choices: [{ index: 0, delta, finish_reason: finish }] }
    res.write('data: ' + JSON.stringify(data) + '\n\n')
  }
  if (nextReply === 'question') {
    nextReply = 'text'
    const questions = [{ id: 'q1', question: 'Test?', options: [{ label: 'OK' }] }]
    chunk({ role: 'assistant', tool_calls: [{
      index: 0, id: 'call_contract', type: 'function',
      function: { name: 'ask_user_question', arguments: JSON.stringify({ questions }) },
    }] })
    chunk({}, 'tool_calls')
    res.end('data: [DONE]\n\n')
    return
  }
  chunk({ role: 'assistant', content: 'hello ' })
  if (nextReply === 'hold') return
  await delay(50)
  chunk({ content: 'contract' })
  chunk({}, 'stop')
  res.write('data: ' + JSON.stringify({ id: 'chatcmpl-contract', choices: [],
    usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } }) + '\n\n')
  res.end('data: [DONE]\n\n')
})
const harness = new HarnessManager({
  command: template, cwd, dshHome: home, autoStart: true, restartOnCrash: false, stopOnQuit: true,
}, join(root, 'plugins/dsh-desktop-settings'))
const activities = new Map()
const hub = new EventHub(harness, {
  activities: () => [...activities.values()],
  upsertActivity: (activity) => activities.set(activity.id, activity),
})
const frames = []
const commands = new RemoteCommandProcessor(harness)
hub.subscribe((frame) => commands.handleInteractionFrame(frame))
hub.subscribe((frame) => frames.push(frame))
const remote = {
  enabled: true, port: 0, bindHost: '127.0.0.1', paused: false, token: randomUUID(),
  expiresAt: null, approvedDevices: [], blacklistedDevices: [], presetWorkspaceRoots: [],
}
const gateway = new RemoteGateway({
  get: () => ({
    remote, chatSessions: {},
    appearance: { phone: { path: null }, window: { path: null, position: { x: .5, y: .5 } } },
  }),
  update: (_section, patch) => Object.assign(remote, patch),
  appendAudit: () => {},
}, harness, hub, commands)

async function until(what, check, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (harness.state === 'error') throw new Error(harness.error + '\n' + harness.logs.slice(-10).join('\n'))
    const found = check()
    if (found) return found
    await delay(50)
  }
  throw new Error(`超时，未收到${what}，最近事件 ${frames.slice(-8).map(f => f.payload.event?.type ?? f.method)}`)
}

try {
  await new Promise((resolve, reject) => {
    model.once('error', reject)
    model.listen(0, '127.0.0.1', () => resolve(undefined))
  })
  const address = model.address()
  assert.ok(address && typeof address !== 'string')
  console.log(`启动隔离的 @deepseek-ai/dsh@${HARNESS_VERSION} (${template === HARNESS_COMMAND ? 'npx' : '本地安装'}) …`)
  await harness.start()
  await until('启动 URL 和鉴权', () => harness.state === 'running', 22 * 60_000)
  const client = harness.client()
  assert.ok(harness.logs.some(line => line.includes('本次启动加载桌面端设置插件')))
  const launch = harness.runtimeDiagnostics()
  assert.equal(launch.settings, 'patch')
  assert.equal(launch.settingsReason, null)
  assert.equal(launch.dshHome, home)
  assert.match(launch.externalNode, /^v\d+\./)
  console.log('✓ 启动诊断', launch.launcher, launch.externalNode, launch.nodeSource, launch.settings)
  assert.ok(!harness.logs.some(line => line.includes('不带桌面端设置插件重试')))
  assert.ok(!readFileSync(join(home, 'profiles/web/package.json'), 'utf8').includes('@dsh-desktop/settings'))
  assert.match(client.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(harness.getLaunchToken()?.length === 43)
  assert.ok(!JSON.stringify([harness.status(), harness.logs]).includes(harness.getLaunchToken()))
  assert.ok((await client.login())?.startsWith('dsh-auth-'))
  assert.equal(await client.probe(), true)
  assert.deepEqual((await client.rpc('session.list')).items, [])
  await until('Remote mux 就绪', () => hub.isConnected())
  console.log('✓ 动态地址、Cookie、session/list、Remote mux')

  const settings = await client.rpc('settings.describe')
  assert.ok(settings.namespaces.some(n => n.ns === 'agent-default-model'))
  assert.deepEqual(await client.rpc('credentials.describe'), {})
  const models = new ModelManager(() => client)
  const baseURL = `http://127.0.0.1:${address.port}/v1`
  // 测试夹具直接走官方 RPC。桌面端只消费配置好的目录和默认值。
  const discovered = await client.rpc('llm.discoverModels', {
    settingsNs: 'llm-pi-ai', request: { baseURL, api: 'openai-completions', apiKey: 'dummy' },
  })
  assert.equal(discovered[0].id, 'local-test')
  const revision = harness.status().modelsRevision
  await client.rpc('credentials.set', { ref: 'CONTRACT_KEY', value: 'dummy' })
  await client.rpc('settings.update', {
    ns: 'llm-pi-ai', patch: { providers: { contract: {
      displayName: 'Contract', api: 'openai-completions', baseURL, apiKeyEnv: 'CONTRACT_KEY',
      models: [{ id: 'local-test', contextWindow: 128000 }],
    } } },
  })
  const selection = { provider: 'contract', model: 'local-test' }
  await until('官方设置触发顶栏模型目录刷新', () => harness.status().modelsRevision > revision)
  assert.ok((await client.rpc('llm.providers')).providers.some(p => p.provider === selection.provider))
  assert.ok((await models.models()).groups.some(g => g.id === selection.provider))
  const beforeSelection = harness.status().modelsRevision
  await models.setDefault(selection.provider, selection.model)
  await until('默认模型刷新', () => harness.status().modelsRevision > beforeSelection)
  assert.deepEqual((await client.rpc('models.catalog')).default, selection)
  console.log('✓ settings、credentials、模型发现、目录和默认选择')

  const blank = await client.rpc('session.create')
  const named = await client.rpc('session.rename', { sessionId: blank.sessionId, title: '无工作区' })
  await until('默认会话事件', () => frames.some(f => f.payload.sessionId === blank.sessionId &&
    f.payload.event?.type === 'session/title' && f.payload.event.seq === named.seq))
  const older = await client.rpc('session.events', { sessionId: blank.sessionId, beforeSeq: named.seq })
  assert.ok(older.records.every(record => record.event.seq < named.seq))
  await assert.rejects(client.rpc('session.events', { sessionId: blank.sessionId, throughSeq: 999999 }),
    { code: 'gateway/bad-request' })
  console.log('✓ 默认目录会话、历史分页和无效序号错误')
  const { workspaceId } = await client.rpc('workspace.create', { path: cwd })
  assert.ok(workspaceId)
  const { sessionId } = await client.rpc('session.create', { workspaceId })
  const events = () => frames.filter(f => f.method === 'session/event' && f.payload.sessionId === sessionId).map(f => f.payload.event)
  const title = '临时合约会话'
  const renamed = await client.rpc('session.rename', { sessionId, title })
  const event = await until('改名事件', () => events().find(e => e.type === 'session/title'))
  assert.equal(event.seq, renamed.seq)
  assert.equal(event.data.title, title)
  assert.ok((await client.rpc('session.list')).items.some(s => s.sessionId === sessionId && s.projections.values.title === title))
  const page = await client.rpc('session.events', { sessionId, throughSeq: renamed.seq })
  assert.equal(page.cursor, renamed.seq)
  assert.deepEqual(page.records.at(-1).event, event)
  assert.ok((await client.rpc('workspace.list')).items.some(ws => ws.workspaceId === workspaceId && ws.sessionIds.includes(sessionId)))
  assert.ok((await client.rpc('workspace.archiveSession', { sessionId })).archivedSessionIds.includes(sessionId))
  assert.ok(!(await client.rpc('workspace.unarchiveSession', { sessionId })).archivedSessionIds.includes(sessionId))
  console.log('✓ 工作区快照、会话创建、实时改名与历史序号一致、归档和恢复')

  const chosen = await client.rpc('session.selectModel', { sessionId, ...selection })
  assert.deepEqual(chosen.selected, selection)
  const prompt = { sessionId, mode: 'queue', content: [{ type: 'text', text: 'contract' }] }
  assert.equal((await client.rpc('session.prompt', prompt)).accepted, true)
  const end = await until('turn/end', () => events().find(e => e.type === 'turn/end'), 60000)
  assert.equal(end.data.reason.kind, 'completed')
  assert.ok(modelCalls > 0)
  const chunks = events().filter(e => e.type === 'assistant/chunk' && e.data.chunk.type === 'text-delta')
  assert.equal(chunks.map(e => e.data.chunk.text).join(''), 'hello contract')
  assert.ok(chunks.every(e => e.seq === undefined))
  const history = await client.rpc('session.history', { sessionId, maxMessages: 40 })
  const message = history.events.find(r => r.event.type === 'assistant/message')
  assert.equal(message.event.data.message.content[0].text, 'hello contract')
  assert.equal(message.event.data.usage.inputTokens, 7)
  const report = await commands.usageReport()
  assert.equal(report.tokens.input, 7, '最终消息的用量只计入一次')
  assert.ok(events().some(e => e.seq === message.event.seq && e.type === 'assistant/message'))
  assert.equal(activities.get('activity-live-' + sessionId)?.status, 'completed')
  const exported = await commands.exportSession(sessionId)
  assert.equal(exported.count, 2)
  assert.equal(exported.truncated, false)
  assert.ok(exported.markdown.includes('hello contract'))
  console.log('✓ 会话选模、prompt、实时文本块、完整消息、用量、活动状态和导出')

  // 手机侧仍用自己的 Bearer 和 SSE。不能把这些凭据带到 Harness。
  gateway.start()
  const gatewayAddress = await until('本机测试网关', () => gateway.server?.address())
  assert.equal(gatewayAddress.address, '127.0.0.1')
  const url = `http://127.0.0.1:${gatewayAddress.port}/api`
  const post = (path, body = {}) => fetch(url + path, {
    method: 'POST', headers: {
      authorization: 'Bearer ' + remote.token, 'x-dsh-device': 'contract-phone', 'content-type': 'application/json',
    },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  })
  const catalog = await (await post('/rpc', { method: 'models.catalog', payload: {} })).json()
  assert.deepEqual(catalog.value.default, selection)
  assert.equal((await fetch(url + '/rpc', { method: 'POST' })).status, 401)
  const mobileExport = await (await post('/action', { action: 'session.export', sessionId })).json()
  assert.ok(mobileExport.ok)
  assert.equal(mobileExport.markdown, exported.markdown)
  assert.equal(mobileExport.truncated, false)
  for (const method of ['settings.describe', 'credentials.set', '$events.result']) {
    assert.equal((await post('/rpc', { method, payload: {} })).status, 403)
  }
  const ticketResult = await post('/events/ticket')
  assert.equal(ticketResult.status, 200)
  const { ticket } = await ticketResult.json()
  assert.equal(typeof ticket, 'string')
  const sse = await fetch(url + '/events?ticket=' + ticket, { signal: AbortSignal.timeout(60000) })
  assert.equal(sse.status, 200)
  const reader = sse.body.pipeThrough(new TextDecoderStream()).getReader()
  nextReply = 'question'
  await client.rpc('session.prompt', prompt)
  const question = await until('提问', () => frames.find(f => f.method === 'question/requested'))
  assert.equal(question.payload.sessionId, sessionId)
  const pending = commands.pendingInteractions()[0]
  assert.ok(pending && 'questionId' in pending)
  assert.equal(pending.questionId, 'q1')
  assert.equal(activities.get('activity-live-' + sessionId)?.status, 'waiting')
  let buffer = ''
  while (!buffer.includes(question.rpcId)) {
    const { value, done } = await reader.read()
    assert.equal(done, false)
    buffer += value
  }
  await reader.cancel()
  assert.ok(buffer.includes('"method":"question/requested"'))
  assert.ok(!buffer.includes(harness.getLaunchToken()))
  // 已用的票不再有效，重连后仍然能在对应的聊天中回答未决问题。
  assert.equal((await fetch(url + '/events?ticket=' + ticket)).status, 401)
  const nextTicket = await (await post('/events/ticket')).json()
  const resumed = await fetch(url + '/events?ticket=' + nextTicket.ticket, { signal: AbortSignal.timeout(15000) })
  assert.equal(resumed.status, 200)
  const resumedReader = resumed.body.pipeThrough(new TextDecoderStream()).getReader()
  let replay = ''
  while (!replay.includes(question.rpcId)) {
    const { value, done } = await resumedReader.read()
    assert.equal(done, false)
    replay += value
  }
  await resumedReader.cancel()
  assert.ok(replay.includes('"method":"question/requested"'))
  const answer = { answers: [{ id: 'q1', selected: ['OK'] }] }
  const receipt = await (await post('/respond', {
    type: 'client-response', rpcId: question.rpcId, result: { ok: true, value: { sessionId, answer } },
  })).json()
  assert.equal(receipt.accepted, true)
  await until('提问回执', () => frames.find(f => f.method === 'question/resolved' && f.rpcId === question.rpcId))
  const answered = await until('提问回合结束', () => events().find(e => e.type === 'turn/end' && e.seq > end.seq))
  assert.equal(answered.data.reason.kind, 'completed')
  assert.equal(commands.pendingInteractions().length, 0)
  console.log('✓ 网关白名单、真实提问、手机 SSE、$events/result 应答及回合结束')

  nextReply = 'hold'
  const previousCalls = modelCalls
  await client.rpc('session.prompt', prompt)
  await until('正在生成的回复', () => modelCalls > previousCalls)
  assert.equal((await client.rpc('session.cancel', { sessionId })).accepted, true)
  const aborted = await until('取消回执', () => events().find(e => e.type === 'turn/end' && e.seq > answered.seq))
  assert.equal(aborted.data.reason.kind, 'aborted')
  assert.equal(activities.get('activity-live-' + sessionId)?.status, 'cancelled')
  const seqs = events().map(e => e.seq).filter(seq => typeof seq === 'number')
  assert.deepEqual(seqs, [...new Set(seqs)].sort((a, b) => a - b))
  console.log('✓ 运行中 cancel、aborted、活动收尾和事件序号去重')

  // --live 由 check-ui.mjs 在独立 Electron 配置中启动，访问的仍是本测试刚建立的回环网关。
  if (process.versions.electron) {
    const { exerciseLivePhone } = await import('./phone-browser.mjs')
    await exerciseLivePhone(require('electron').BrowserWindow, {
      origin: new URL(url).origin, token: remote.token, title, gateway, reply: kind => { nextReply = kind },
      restart: async offline => {
        const count = modelCalls
        await harness.stop()
        await offline()
        await harness.start(true)
        await until('手机保持打开时恢复上游', () => harness.state === 'running' && hub.isConnected(), 22 * 60_000)
        assert.equal(modelCalls, count)
      },
    })
  }

  const token = harness.getLaunchToken()
  await harness.restart()
  await assert.rejects(client.rpc('session.list'), { code: 'disposed' })
  await until('重启后重新鉴权并订阅', () => harness.state === 'running' && hub.isConnected(), 22 * 60_000)
  assert.ok(harness.getLaunchToken() && token !== harness.getLaunchToken())
  const fresh = harness.client()
  const persisted = await fresh.rpc('session.list')
  assert.ok(persisted.items.some(item => item.sessionId === sessionId))
  const restored = await fresh.rpc('session.rename', { sessionId, title: '重启后' })
  await until('重启后的会话事件', () => events().some(e =>
    e.seq === restored.seq && e.type === 'session/title' && e.data.title === '重启后'))
  console.log('✓ 重启后旧客户端失效、新令牌登录、会话持久化与订阅恢复')
  const reloaded = new ModelManager(() => fresh)
  assert.deepEqual((await reloaded.models()).default, selection)
  // 只在隔离的测试模型与 SQLite 上验证任务链。第二次提交在到达服务前明确拒绝。
  nextReply = 'text'
  const db = new LocalDb(temp)
  const stored = {}
  const taskConfig = {
    get: () => stored,
    update: (key, value) => { stored[key] = value },
    taskQueue: () => db.taskQueue(),
    upsertTaskQueueEntry: entry => db.upsertTaskQueueEntry(entry),
  }
  const submissions = []
  const taskHarness = { client: () => ({
    async rpc(method, payload) {
      if (method === 'session.prompt') {
        submissions.push(payload.content[0].text)
        if (submissions.length === 2) throw new Error('测试拒绝提交')
      }
      return fresh.rpc(method, payload)
    },
  }) }
  let tasks = new RemoteCommandProcessor(taskHarness, taskConfig)
  const unsubscribe = hub.subscribe(frame => tasks.handleInteractionFrame(frame))
  try {
    const owner = { channel: 'webhook', userId: 'client' }
    const run = text => tasks.handleText(owner.channel, owner.userId, '任务 ' + text)
    assert.match(await run('A'), /任务已启动/)
    const a = await until('首个任务收尾', () => db.taskQueue().find(row => row.status === 'completed'), 60000)
    assert.match(await run('B'), /测试拒绝提交/)
    const b = db.taskQueue().find(row => row.status === 'failed')
    assert.ok(b && b.id !== a.id && b.sessionId === a.sessionId && b.nextAttemptAt !== null)
    db.upsertTaskQueueEntry({ ...b, nextAttemptAt: Date.now() - 1 })
    tasks = new RemoteCommandProcessor(taskHarness, taskConfig)
    tasks.recoverQueue()
    await tasks.tickQueue()
    await until('重试任务收尾', () => db.taskQueue().find(row => row.id === b.id && row.status === 'completed'), 60000)
    assert.deepEqual(submissions, ['A', 'B', 'B'])
    const usage = await tasks.usageReport(owner)
    assert.equal(usage.tokens.input, 14, '两个回合的历史与实时帧不能丢失或重复')
    assert.equal(usage.tokens.output, 4)
    console.log('✓ 同会话 A、B、B 重试，重建处理器后真实回合收尾，历史与实时用量合并')
  } finally {
    unsubscribe()
    db.close()
  }
  await fresh.rpc('settings.mutate', { ns: 'llm-pi-ai', ops: [{ op: 'unset', path: ['providers', selection.provider] }] })
  assert.ok(!(await reloaded.models()).groups.some(group => group.id === selection.provider))
  console.log('✓ 默认模型持久化，settings/mutate 移除测试供应商')
} finally {
  gateway.stop()
  hub.dispose()
  await harness.stop()
  model.closeAllConnections()
  model.close()
  if (!cleanupByParent) rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
assert.equal(harness.status().state, 'stopped')
assert.equal(harness.baseUrl(), '')
assert.equal(harness.getLaunchToken(), null)
console.log(cleanupByParent ? '✓ 服务已停止' : '✓ 服务已停止，临时数据已清理')
