/** 0.3.0-rc.4 的参数、鉴权、重连及托管生命周期。只使用临时目录和自建回环服务。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocketServer } from 'ws'

const require = createRequire(import.meta.url)
const { toWireMethod, toWirePayload, HARNESS_COMMAND } = require('../dist/main/rpc-protocol.js')
const { HarnessManager, managedCommand, parseLaunchLine } = require('../dist/main/harness.js')
const { HarnessClient, HarnessError } = require('../dist/main/client.js')
const { EventHub } = require('../dist/main/event-hub.js')

const sessionId = 'session-test'
const address = { kind: 'session', sessionId }
assert.equal(toWireMethod('session.prompt'), 'session/prompt')
assert.equal(toWireMethod('session/list'), 'session/list')
assert.equal(toWireMethod('session.history'), 'session/events')
for (const method of ['llm.models', 'session.models', 'session.modelCatalog', 'host.describe']) {
  assert.equal(toWireMethod(method), 'models/catalog')
}
assert.equal(toWireMethod('llm.providers'), 'llm/listConfigurableProviders')
assert.deepEqual(toWirePayload('session/list'), { args: { _request: {} } })
for (const method of ['session/create', 'session/cancel', 'session/rename', 'session/selectModel',
  'session/updateQueue', 'session/attachment', 'workspace/archiveSession', 'workspace/unarchiveSession', 'skills/list']) {
  assert.deepEqual(toWirePayload(method, { sessionId }), { args: { request: { sessionId } } })
}
assert.deepEqual(toWirePayload('session/events', { sessionId, maxMessages: 40 }), { args: { request: { address, maxMessages: 40 } } })
assert.deepEqual(toWirePayload('session/follow', { address }), { args: { request: { address } } })
for (const method of ['settings/describe', 'models/catalog', 'llm/listProviders', 'session/control', 'workspace/follow']) {
  assert.deepEqual(toWirePayload(method), { args: {} })
}
assert.deepEqual(toWirePayload('settings/update', { ns: 'agent-default-model', patch: {} }),
  { args: { ns: 'agent-default-model', patch: {} } })
assert.deepEqual(toWirePayload('credentials/describe'), { args: { refs: [] } })
assert.deepEqual(toWirePayload('settings/replace', { ns: 'agent-default-model', section: { provider: 'x', model: 'y' } }),
  { args: { ns: 'agent-default-model', section: { provider: 'x', model: 'y' } } })
const prompt = { sessionId, mode: 'steer', content: [], requestId: 'supplied' }
assert.deepEqual(toWirePayload('session/prompt', prompt), { args: { request: prompt } })
const queued = { sessionId, content: [{ type: 'text', text: '继续' }], requestId: 'mobile' }
assert.deepEqual(toWirePayload('session/prompt', queued), { args: { request: { ...queued, mode: 'queue' } } })
const generated = toWirePayload('session/prompt', { sessionId }).args.request
assert.ok('requestId' in generated && typeof generated.requestId === 'string')
assert.match(generated.requestId, /^[\da-f-]{36}$/)
assert.equal(managedCommand('npx --yes @deepseek-ai/dsh@0.1.7-rc.2 web --port {port} --no-open'), HARNESS_COMMAND)
assert.equal(managedCommand('npx --yes @deepseek-ai/dsh@latest web --port=9999'), HARNESS_COMMAND)
assert.equal(managedCommand('node "local cli.js" web --open --port 4411'), 'node "local cli.js" web --port 0 --no-open')
const token = 'x'.repeat(43)
const launch = 'dsh web: http://127.0.0.1:42223/?token=' + token
assert.deepEqual(parseLaunchLine(launch), { baseUrl: 'http://127.0.0.1:42223', token })
for (const line of [launch.slice(1), launch.slice(0, -1), launch + 'x', launch.replace('127.0.0.1', 'example.org'),
  launch.replace('42223', '65536'), launch.replace('42223', '0'), 'npm notice ' + launch]) {
  assert.equal(parseLaunchLine(line), null)
}
console.log('✓ 0.3 参数、兼容别名、命令迁移与启动行校验')

async function until(description, check, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (check()) return
    await delay(20)
  }
  assert.fail('超时 ' + description)
}

// 同一客户端并发登录、401 最多重试一次、校验 rpcId。GET / 不触发慢列表。
const requests = []
const results = []
let logins = 0
let rootStatus = 200
let resets = 0
const record = seq => ({ type: 'event', event: { type: 'session/title', seq, data: { title: 'v' + seq } } })
const server = createServer(async (req, res) => {
  if (req.url === '/?token=' + token) {
    logins++
    res.writeHead(303, { 'Set-Cookie': ['other=ignored', 'dsh-auth-test=v1.' + logins + '; HttpOnly'] }).end()
    return
  }
  assert.equal(req.headers.cookie, 'dsh-auth-test=v1.' + logins)
  if (req.url === '/') { res.writeHead(rootStatus).end(); return }
  let body = ''
  for await (const part of req) body += part
  const message = JSON.parse(body)
  const { method, payload, rpcId } = message
  requests.push(message)
  assert.equal(message.type, 'client-request')
  assert.equal(req.url, '/api/' + method)
  if (resets > 0) {
    resets--
    req.socket.destroy()
    return
  }
  if (method === 'session/list') return // 模拟长请求，dispose 必须中止它。
  if (method === 'session/events') {
    assert.deepEqual(payload.args.request, { address, throughSeq: 6, maxMessages: 2 })
    await delay(80)
    const value = { records: [record(5), record(6)], cursor: 6, hasMore: true }
    res.end(JSON.stringify({ type: 'server-response', rpcId, result: { ok: true, value } }))
    return
  }
  if (method === 'session/cancel' || (method === 'session/prompt' && logins === 1)) {
    res.writeHead(401).end()
    return
  }
  if (method === '$events/result') results.push(payload.args)
  const result = method === 'session/rename'
    ? { ok: false, error: { code: 'session/not-found', message: 'missing', details: { sessionId } } }
    : { ok: true, value: { accepted: true } }
  res.end(JSON.stringify({ type: 'server-response', rpcId: method === 'session/state' ? 'wrong' : rpcId, result }))
})
const wss = new WebSocketServer({ server, path: '/api/remote.mux' })
let connections = 0
const cancelled = []
wss.on('connection', (socket, req) => {
  connections++
  assert.equal(req.url, '/api/remote.mux')
  assert.equal(req.headers.cookie, 'dsh-auth-test=v1.' + logins)
  assert.equal(req.headers.origin, 'http://' + req.headers.host)
  socket.on('message', (raw) => {
    const { type, streamId, endpoint, payload } = JSON.parse(raw.toString())
    const send = (value) => socket.send(JSON.stringify({ type: 'item', streamId, value }))
    if (type === 'cancel') { cancelled.push(streamId); return }
    assert.equal(type, 'open')
    assert.ok(streamId)
    if (endpoint !== 'session/follow') assert.deepEqual(payload, { args: {} })
    if (endpoint === '$events') {
      send({ type: 'ready', clientId: 'peer-' + connections, host: {} })
      if (connections === 1) {
        send({ type: 'waterfall', event: 'approval/request', agentId: sessionId, eventId: 'a1',
          request: { toolName: 'example' } })
      }
    } else if (endpoint === 'workspace/follow') {
      send({ type: 'baseline', value: { items: [{ workspaceId: 'id' }], archivedSessionIds: [sessionId] } })
    } else if (endpoint === 'session/control') {
      send({ type: 'baseline', value: { projections: {
        [sessionId]: { asOfSeq: connections === 1 ? 3 : 7 },
        child: { asOfSeq: 10, values: { subagent: { mode: 'continuable' } } },
      } } })
      send({ type: 'projection', sessionId: 'child', seq: 11 })
    } else {
      assert.equal(endpoint, 'session/follow')
      assert.deepEqual(payload.args.request.address, address)
      assert.equal(payload.args.request.assistantStream, true)
      assert.notEqual(payload.args.request.activate, true)
      const cursor = connections === 1 ? 3 : 7
      send({ type: 'snapshot', cursor, records: [record(cursor)], hasMore: true })
      send(record(cursor + 1))
      send(record(cursor + 1))
      send({ type: 'assistant-stream', frame: { type: 'chunk', attemptId: 'reply-' + connections, index: 0,
        chunk: { type: 'text-delta', text: '手机增量' } } })
    }
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)))
const bound = server.address()
assert.ok(bound && typeof bound !== 'string')
const client = new HarnessClient('http://127.0.0.1:' + bound.port, () => token)
try {
  assert.ok((await Promise.all([client.probe(), client.probe(), client.probe()])).every(Boolean))
  rootStatus = 503
  assert.equal(await client.probe(), false)
  rootStatus = 200
  assert.equal(logins, 1)
  assert.equal(requests.length, 0)
  assert.deepEqual(await client.rpc('session.prompt', { sessionId, content: [] }), { accepted: true })
  assert.equal(logins, 2)
  assert.deepEqual(requests[0], requests[1])
  await assert.rejects(client.rpc('session.cancel', { sessionId }), { code: 'http-401' })
  assert.equal(requests.filter(r => r.method === 'session/cancel').length, 2)
  await assert.rejects(client.rpc('session.rename'), e => e instanceof HarnessError &&
    e.code === 'session/not-found' && e.details.sessionId === sessionId)
  await assert.rejects(client.rpc('session.state'), { code: 'bad-response' })
  console.log('✓ Cookie 复用、就绪检查、有界重试、响应关联与业务错误')

  const beforeReset = requests.length
  resets = 1
  await client.rpc('models.catalog')
  assert.equal(requests.length, beforeReset + 2)
  assert.deepEqual(requests.at(-1), requests.at(-2))
  resets = 2
  await assert.rejects(client.rpc('llm.providers'), TypeError)
  assert.equal(requests.length, beforeReset + 4)
  for (const method of ['session.prompt', 'session.rename', 'session.cancel']) {
    const count = requests.length
    resets = 1
    await assert.rejects(client.rpc(method, { sessionId }), TypeError)
    assert.equal(requests.length, count + 1)
  }
  console.log('✓ HTTP 连接重置后只读查询最多重试一次，写操作不重发')

  const frames = []
  const statuses = []
  const stop = client.openMux((f) => { frames.push(f) }, (connected) => statuses.push(connected))
  const events = () => frames.filter(f => f.method === 'session/event')
  const seqs = () => events().map(f => f.payload.event.seq).filter(seq => seq !== undefined)
  const chunks = () => events().filter(f => f.payload.event.type === 'assistant/chunk')
  await until('首个增量', () => chunks().length > 0)
  assert.equal(chunks()[0].rpcId, 'reply-1:0')
  assert.equal(chunks()[0].payload.event.seq, undefined)
  assert.equal(chunks()[0].payload.event.data.chunk.text, '手机增量')
  assert.deepEqual(seqs(), [4])
  const approval = frames.find(f => f.method === 'approval/requested')
  assert.equal(approval.payload.approvalId, 'a1')
  assert.equal((await client.respond('a1', { ok: true, value: { sessionId: 'wrong' } })).accepted, false)
  const decision = { sessionId, approvalId: 'a1', outcome: 'rejected' }
  assert.equal((await client.respond('a1', { ok: true, value: decision })).accepted, true)
  assert.deepEqual(results, [{ clientId: 'peer-1', eventId: 'a1', outcome: { kind: 'result', value: 'rejected' } }])
  assert.equal(frames.at(-1).method, 'approval/resolved')
  assert.deepEqual((await client.rpc('workspace.list')).archivedSessionIds, [sessionId])
  await until('取消临时工作区流', () => cancelled.length === 1)
  for (const socket of wss.clients) socket.terminate()
  await until('重连补发', () => seqs().includes(8) && chunks().length === 2)
  assert.equal(chunks()[1].rpcId, 'reply-2:0')
  assert.deepEqual(statuses, [true, false, true])
  assert.deepEqual(seqs(), [4, 5, 6, 7, 8])
  assert.equal(requests.filter(r => r.method === 'session/events').length, 1)
  stop()
  await until('所有流已停止', () => wss.clients.size === 0)
  assert.equal(connections, 2)
  assert.equal((await client.rpc('workspace.list')).items[0].workspaceId, 'id')
  await until('无订阅者时的临时连接已释放', () => wss.clients.size === 0)
  assert.equal(connections, 3)
  console.log('✓ WebSocket 带 Cookie、工作区快照、审批应答、重连补发和去重')
  const pending = client.rpc('session.list')
  await until('长请求已发出', () => requests.at(-1).method === 'session/list')
  client.dispose()
  await assert.rejects(pending, { code: 'disposed' })
  await assert.rejects(client.login(), { code: 'disposed' })
  await assert.rejects(client.rpc('session.list'), { code: 'disposed' })
  assert.throws(() => client.openMux(() => {}), { code: 'disposed' })
  assert.equal(requests.filter(r => r.method === 'session/list').length, 1)
  console.log('✓ 进程退出后中止在途请求、禁止复用旧地址')
} finally {
  client.dispose()
  for (const socket of wss.clients) socket.terminate()
  wss.close()
  server.close()
  server.closeAllConnections()
}

const temp = mkdtempSync(join(tmpdir(), 'dsh-process-test-'))
const fixture = join(temp, 'test cli.cjs')
// 旧配置指向另一个活着的服务。记录所有 TCP 连接，连 HTTP 请求前的试连也能捕获。
const unrelated = createServer((_req, res) => res.writeHead(503).end())
let unwantedConnections = 0
unrelated.on('connection', () => { unwantedConnections++ })
await new Promise(resolve => unrelated.listen(0, '127.0.0.1', () => resolve(undefined)))
const oldAddress = unrelated.address()
assert.ok(oldAddress && typeof oldAddress !== 'string')
// 启动行跨两次读，任何提前发出的请求都会令子进程退出。
writeFileSync(fixture, `
  const assert = require('node:assert/strict')
  const { createServer } = require('node:http')
  const { WebSocketServer } = require(${JSON.stringify(require.resolve('ws'))})
  const token = require('node:crypto').randomBytes(32).toString('base64url')
  assert.equal(process.env.DSH_HOME, __dirname)
  assert.deepEqual(process.argv.slice(2), ['web', '--port', '0', '--no-open'])
  let announced = false
  const server = createServer((req, res) => {
    assert.ok(announced)
    if (req.url === '/?token=' + token) {
      res.writeHead(303, { 'Set-Cookie': 'dsh-auth-test=v1.' + token }).end()
    } else if (req.url === '/crash') {
      res.end('stopping', () => process.exit(17))
    } else {
      assert.equal(req.url, '/')
      assert.equal(req.headers.cookie, 'dsh-auth-test=v1.' + token)
      res.end('ready')
    }
  })
  const wss = new WebSocketServer({ server, path: '/api/remote.mux' })
  wss.on('connection', (socket) => socket.on('message', (raw) => {
    const { type, streamId, endpoint } = JSON.parse(raw.toString())
    if (type !== 'open') return
    const value = endpoint === '$events' ? { type: 'ready', clientId: 'fixture' }
      : { type: 'baseline', value: { projections: {} } }
    socket.send(JSON.stringify({ type: 'item', streamId, value }))
    if (endpoint === '$events') {
      socket.send(JSON.stringify({ type: 'item', streamId, value: {
        type: 'waterfall', event: 'user-questions/request', agentId: 's1', eventId: 'q1', request: { questions: [] },
      } }))
    }
  }))
  server.listen(0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/?token=' + token
    console.error('dsh web: ' + url)
    console.log('not a launch line ' + url)
    process.stdout.write('dsh web: ' + url.slice(0, -6))
    setTimeout(() => { announced = true; console.log(url.slice(-6)) }, 450)
  })
`)
const manager = new HarnessManager({
  command: `"${process.execPath}" "${fixture}" web --port {port}`, cwd: temp, dshHome: temp,
  mode: 'external', port: oldAddress.port, url: 'http://127.0.0.1:' + oldAddress.port, launchToken: 'old',
  autoStart: true, restartOnCrash: true, stopOnQuit: true,
})
const states = []
manager.on('status', (status) => states.push(status.state))
const activities = new Map()
const hub = new EventHub(manager, {
  activities: () => [...activities.values()],
  upsertActivity: (row) => activities.set(row.id, row),
})
try {
  assert.equal(manager.baseUrl(), '')
  assert.equal(manager.webUiUrl(), null)
  await manager.start()
  await until('测试进程就绪', () => hub.isConnected())
  await until('外部 Node 版本', () => manager.runtimeDiagnostics()?.externalNode)
  assert.deepEqual(manager.runtimeDiagnostics(), {
    launcher: 'node', externalNode: process.version, nodeSource: 'command', dshHome: temp,
    settings: 'off', settingsReason: null,
  })
  const first = manager.client()
  assert.equal(first, manager.client())
  await until('等待提问', () => activities.get('activity-live-s1')?.status === 'waiting')
  const previous = manager.getLaunchToken()
  assert.equal(manager.webUiUrl(), first.baseUrl + '/?token=' + previous)
  assert.ok(!JSON.stringify([manager.logs, manager.status()]).includes(previous))
  await fetch(first.baseUrl + '/crash')
  await until('旧进程断开', () => manager.state === 'error')
  assert.equal(manager.baseUrl(), '')
  assert.equal(manager.getLaunchToken(), null)
  assert.equal(hub.isConnected(), false)
  assert.equal(activities.get('activity-live-s1')?.status, 'failed')
  await assert.rejects(first.rpc('session.list'), { code: 'disposed' })
  assert.throws(() => manager.client(), { code: 'not-ready' })
  await until('崩溃后重启并重新订阅', () => hub.isConnected(), 20000)
  assert.notEqual(first, manager.client())
  assert.notEqual(previous, manager.getLaunchToken())
  assert.deepEqual(states.slice(0, 5), ['starting', 'running', 'error', 'starting', 'running'])
  await manager.stop()
  assert.equal(hub.isConnected(), false)
  assert.equal(manager.status().pid, null)
  assert.equal(manager.webUiUrl(), null)
  console.log('✓ 分段启动行、日志脱敏、崩溃重启、事件连接换代与主动停止')
  // 模拟 rc.4 在叠加层出错时提前退出。即使关闭崩溃重启，也只应去掉插件重试一次。
  const cli = join(temp, '@deepseek-ai', 'dsh', 'lib')
  mkdirSync(cli, { recursive: true })
  const bin = join(cli, 'bin.js')
  writeFileSync(bin, "if (process.argv.includes('--patch')) process.exit(42)\n" + readFileSync(fixture, 'utf8'))
  const fallback = new HarnessManager({
    command: `"${process.execPath}" "${bin}" web`, cwd: temp, dshHome: cli,
    autoStart: true, restartOnCrash: false, stopOnQuit: true,
  }, join(import.meta.dirname, '..', 'plugins', 'dsh-desktop-settings'))
  try {
    await fallback.start()
    await until('不带设置插件重新启动', () => fallback.state === 'running', 20000)
    assert.equal(fallback.logs.filter(line => line.includes('不带桌面端设置插件重试')).length, 1)
    assert.ok(fallback.logs.some(line => line.includes('退出 (42)')))
    const runtime = fallback.runtimeDiagnostics()
    assert.equal(runtime.settings, 'fallback')
    assert.match(runtime.settingsReason, /退出 \(42\)/)
    assert.equal(runtime.externalNode, process.version)
  } finally {
    await fallback.stop()
  }
  console.log('✓ 设置插件导致启动失败时只去掉本次叠加层重试一次')
  writeFileSync(fixture, 'setInterval(() => {}, 10000)')
  const now = Date.now
  try {
    await manager.start()
    Date.now = () => now() + 301000
    await until('未收到启动行时终止子进程', () => manager.state === 'error')
    assert.match(manager.error, /未收到 dsh web 启动地址/)
    assert.equal(manager.status().pid, null)
    assert.equal(manager.baseUrl(), '')
  } finally {
    Date.now = now
  }
  console.log('✓ 启动超时后清理进程、令牌和地址')
  assert.equal(unwantedConnections, 0)
  console.log('✓ 对旧配置中的可达端口零连接')
} finally {
  unrelated.close()
  unrelated.closeAllConnections()
  hub.dispose()
  await manager.stop()
  rmSync(temp, { force: true, recursive: true, maxRetries: 3 })
}
