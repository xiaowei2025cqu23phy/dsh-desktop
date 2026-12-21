/**
 * 网关「真正断开」与「访问判定」离线测试(用假 harness/config/events,无需 Electron 运行)。
 * 覆盖:建立 SSE 连接后 setPaused(true) → 该响应被 end 且 EventHub 订阅归零;
 *       blacklistDevice 只断开被拉黑设备的连接;
 *       令牌即访问权(带令牌首次连接直接可用)、被暂停/被拉黑设备仍被拒绝。
 * 用法:node scripts/gateway-stop-test.mjs
 */

import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)
require('electron')
const cached = require.cache[require.resolve('electron')]
assert.ok(cached)
cached.exports = { app: { getVersion: () => 'test' } }
const { RemoteGateway } = require('../dist/main/gateway.js')

let failures = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    console.log(`✓ ${name}`)
  } else {
    failures++
    console.log(`✗ ${name}\n    期望 ${e}\n    实际 ${a}`)
  }
}

function makeConfig() {
  const store = {
    remote: {
      enabled: true, port: 0, bindHost: '127.0.0.1', paused: false,
      token: 'test-token', expiresAt: null, blacklistedDevices: [],
      approvedDevices: [], presetWorkspaceRoots: [],
    },
    appearance: { phone: { path: null, position: { x: 0.5, y: 0.5 } }, window: { path: null, position: { x: 0.5, y: 0.5 } } },
    chatSessions: {},
  }
  return {
    get: () => store,
    update: (section, patch) => { if (section === 'remote') store.remote = { ...store.remote, ...patch }; return store.remote },
    appendAudit: () => {},
  }
}

let subCount = 0
const events = { subscribe: () => { subCount += 1; return () => { subCount -= 1 } } }
const harness = { client: () => ({}), status: () => ({ state: 'stopped' }), baseUrl: () => 'http://x' }

// ---- setPaused(true) 断开 SSE ----
{
  const gateway = new RemoteGateway(makeConfig(), harness, events)
  gateway.start()
  // listen(0) 由系统分配端口,需等待监听就绪。
  let port = null
  for (let i = 0; i < 200 && port === null; i++) {
    const addr = gateway.server !== null ? gateway.server.address() : null
    port = addr !== null && typeof addr.port === 'number' ? addr.port : null
    if (port === null) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  check('网关监听就绪', port !== null, true)

  const preflight = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
    method: 'OPTIONS', headers: { origin: `http://127.0.0.1:${port}` },
  })
  const allowed = preflight.headers.get('access-control-allow-headers') ?? ''
  check('浏览器预检允许设备标识与名称', ['x-dsh-device', 'x-dsh-device-label'].every(key => allowed.split(/,\s*/).includes(key)), true)

  const ticketRes = await fetch(`http://127.0.0.1:${port}/api/events/ticket`, {
    method: 'POST',
    headers: { authorization: 'Bearer test-token', 'x-dsh-device': 'dev-A' },
  })
  const ticket = await ticketRes.json()
  check('ticket 签发', typeof ticket.ticket, 'string')

  const sseRes = await fetch(`http://127.0.0.1:${port}/api/events?ticket=${ticket.ticket}`)
  const reader = sseRes.body.getReader()
  // 读取首帧(连接确认)。
  const first = await reader.read()
  check('SSE 首帧 connected', new TextDecoder().decode(first.value ?? new Uint8Array()).includes('connected'), true)
  check('订阅建立', subCount, 1)

  // 暂停 → 真正断开:该响应被 end,订阅归零。
  gateway.setPaused(true)
  let sawEnd = false
  for (let i = 0; i < 20; i++) {
    const { done } = await reader.read()
    if (done) { sawEnd = true; break }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  check('暂停后 SSE 被 end', sawEnd, true)
  check('暂停后订阅归零', subCount, 0)
  gateway.stop()
}

// 保持两个真实的 SSE 连接，分别验证已有连接、未用票和恢复后的行为。
{
  const config = makeConfig()
  const listeners = new Set()
  const outcomes = []
  const gateway = new RemoteGateway(config, harness, {
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
    isConnected: () => true,
  }, { respondApprovalDesktop: (_sid, _id, outcome) => { outcomes.push(outcome); return 'ok' } })
  gateway.start()
  try {
    await once(gateway.server, 'listening')
    const origin = 'http://127.0.0.1:' + gateway.server.address().port
    const headers = id => ({ authorization: 'Bearer ' + config.get().remote.token, 'x-dsh-device': id })
    const request = (route, init = {}) => fetch(origin + route, { ...init, signal: AbortSignal.timeout(8000) })
    const issue = async id => {
      const res = await request('/api/events/ticket', { method: 'POST', headers: headers(id) })
      assert.equal(res.status, 200)
      return (await res.json()).ticket
    }
    const stream = ticket => request('/api/events?ticket=' + ticket)
    const open = async id => {
      const res = await stream(await issue(id))
      assert.equal(res.status, 200)
      const reader = res.body.getReader()
      assert.match(new TextDecoder().decode((await reader.read()).value), /connected/)
      return reader
    }
    const first = await open('A')
    const second = await open('B')
    const ticketA = await issue('A')
    const ticketB = await issue('B')
    gateway.mediaTickets.set('media-A', { deviceId: 'A', expiresAt: Date.now() + 30000 })
    gateway.mediaTickets.set('media-B', { deviceId: 'B', expiresAt: Date.now() + 30000 })
    gateway.pauseDevice('A')
    assert.equal(listeners.size, 1, '暂停 A 必须立即退订，保留 B')
    assert.equal(gateway.activeSse.size, 1)
    for (const send of listeners) send({ rpcId: 'next-output', method: 'session/event', payload: { sessionId: 'test' } })
    assert.equal((await first.read()).done, true)
    assert.match(new TextDecoder().decode((await second.read()).value), /next-output/)
    assert.equal(gateway.mediaTickets.has('media-A'), false)
    assert.equal(gateway.mediaTickets.has('media-B'), true)
    gateway.resumeDevice('A')
    assert.equal((await stream(ticketA)).status, 401, '恢复后旧票也作废')
    assert.ok(gateway.sseTickets.has(ticketB))
    const again = await open('A')
    const stale = await issue('A')
    gateway.blacklistDevice('A')
    assert.equal((await again.read()).done, true)
    gateway.unblacklistDevice('A')
    assert.equal((await stream(stale)).status, 401)
    assert.equal(gateway.activeSse.size, 1)
    const forgotten = await issue('A')
    gateway.revokeDevice('A')
    assert.equal((await stream(forgotten)).status, 401)
    const server = gateway.server
    gateway.setConfig({ presetWorkspaceRoots: ['test'], pauseOnLock: false, expiresAt: Date.now() + 60000 })
    assert.equal(gateway.server, server)
    assert.ok(gateway.sseTickets.has(ticketB))
    assert.equal(listeners.size, 1)
    gateway.setConfig({ token: 'rotated' })
    assert.equal(listeners.size, 0)
    assert.equal(gateway.sseTickets.size + gateway.mediaTickets.size, 0)
    assert.equal((await stream(ticketB)).status, 401)
    console.log('✓ B1 双设备暂停、拉黑、撤销、令牌轮换与未用票失效')

    const action = outcome => request('/api/action', {
      method: 'POST', headers: headers('B'),
      body: JSON.stringify({ action: 'interactions.respondApproval', sessionId: 's', approvalId: 'a', outcome }),
    })
    for (const value of [undefined, null, 'approve', '', 1, true, ['allowed-once']]) assert.equal((await action(value)).status, 400)
    assert.deepEqual(outcomes, [])
    for (const value of ['allowed-once', 'rejected']) assert.equal((await action(value)).status, 200)
    assert.deepEqual(outcomes, ['allowed-once', 'rejected'])
    console.log('✓ F1 无效审批值不会向上游发送应答')

    const data = config.get()
    Object.assign(data, { workspaceMemories: { demo: { enabled: true, notes: '旧笔记' } } })
    const legacy = await request('/api/action', {
      method: 'POST', headers: headers('B'), body: JSON.stringify({ action: 'memory.getAll' }),
    })
    assert.equal(legacy.status, 200)
    assert.deepEqual(await legacy.json(), { ok: true, items: {} })
    console.log('✓ F2 旧版网关查询保留响应结构，且不返回工作区记忆')

    data.chatSessions = { sample: { label: '(纯对话) test', sessionId: 'private-session' } }
    data.appearance.window.path = resolve('assets/icon.png')
    for (const url of ['/wallpaper', '/api/info', '/api/wallpapers']) {
      assert.equal((await request(url)).status, 401)
    }
    assert.equal((await request('/')).status, 200)
    const authorized = { headers: headers('B') }
    assert.equal((await request('/wallpaper', authorized)).status, 404, '手机不沿用桌面壁纸')
    const info = await request('/api/info', authorized)
    assert.deepEqual((await info.json()).chatSessionIds, ['private-session'])
    assert.equal(info.headers.get('cache-control'), 'no-store')
    data.appearance.phone.path = data.appearance.window.path
    const image = await request('/wallpaper', authorized)
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('cache-control'), 'no-store')
    await image.arrayBuffer()
    gateway.pauseDevice('B')
    assert.equal((await request('/wallpaper', authorized)).status, 401)
    gateway.resumeDevice('B')
    await issue('B')
    gateway.stop()
    assert.equal(gateway.sseTickets.size + gateway.mediaTickets.size, 0)
    console.log('✓ F3 通用外壳公开，个人信息和手机壁纸需要授权且不缓存')
  } finally { gateway.stop() }
}

// 用真实 EventHub 测试已打开的 SSE。心跳和网关连接不能替代上游会话订阅。
{
  const { EventHub } = require('../dist/main/event-hub.js')
  const links = []
  const manager = Object.assign(new EventEmitter(), {
    status: () => ({ state: 'running' }),
    client: () => ({
      openMux: (emit, status) => { links.push({ emit, status }); return () => {} },
    }),
  })
  const hub = new EventHub(manager)
  const gateway = new RemoteGateway(makeConfig(), manager, hub)
  gateway.start()
  try {
    await once(gateway.server, 'listening')
    const base = 'http://127.0.0.1:' + gateway.server.address().port + '/api/events'
    const headers = { authorization: 'Bearer test-token', 'x-dsh-device': 'status' }
    const { ticket } = await (await fetch(base + '/ticket', { method: 'POST', headers })).json()
    const response = await fetch(base + '?ticket=' + ticket, { signal: AbortSignal.timeout(5000) })
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    const untilFrame = async expected => {
      while (!buffer.includes(expected)) {
        const next = await reader.read()
        assert.equal(next.done, false)
        buffer += next.value
      }
      buffer = buffer.slice(buffer.indexOf(expected) + expected.length)
    }
    await untilFrame('event: upstream\ndata: false')
    links[0].status(true)
    await untilFrame('event: upstream\ndata: true')
    links[0].emit({ method: 'approval/requested', rpcId: 'old', payload: { sessionId: 'chat' } })
    await untilFrame('"old"')
    manager.emit('status', { state: 'stopped' })
    await untilFrame('event: upstream\ndata: false')
    manager.emit('status', { state: 'running' })
    links[0].status(true)
    assert.equal(hub.isConnected(), false, '忽略旧进程迟到的就绪回调')
    assert.equal(hub.pending.size, 0)
    links[1].status(true)
    await untilFrame('event: upstream\ndata: true')
    links[1].status(false)
    await untilFrame('event: upstream\ndata: false')
    assert.equal(gateway.activeSse.size, 1)
    gateway.stop()
    assert.equal(hub.connectionListeners.size, 0)
    console.log('✓ B3 手机保持连接时上游独立重启、短暂掉线、旧审批清理与状态退订')
  } finally { gateway.stop(); hub.dispose() }
}

// ---- blacklistDevice 只断开目标设备 ----
{
  const gateway = new RemoteGateway(makeConfig(), harness, events)
  const ended = []
  const unsubbed = []
  const fakeEntry = (deviceId) => ({
    deviceId,
    unsubscribe: () => unsubbed.push(deviceId),
    res: { destroyed: false, end: () => ended.push(deviceId) },
  })
  gateway.activeSse.add(fakeEntry('dev-A'))
  gateway.activeSse.add(fakeEntry('dev-B'))

  gateway.blacklistDevice('dev-A')
  check('拉黑只断开目标设备 end', ended.join(','), 'dev-A')
  check('拉黑只断开目标设备 unsubscribe', unsubbed.join(','), 'dev-A')
  check('其他设备连接保留', gateway.activeSse.size, 1)
}

// ---- 令牌即访问权:无设备标识直接放行;暂停/拉黑/错误令牌仍拒绝 ----
{
  const config = makeConfig()
  const gateway = new RemoteGateway(config, harness, events)
  gateway.start()
  let port = null
  for (let i = 0; i < 200 && port === null; i++) {
    const addr = gateway.server !== null ? gateway.server.address() : null
    port = addr !== null && typeof addr.port === 'number' ? addr.port : null
    if (port === null) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  // 用 /api/rpc 探测鉴权结果:401 = 拒绝;其他状态码 = 已通过鉴权进入业务处理。
  const rpcStatus = async (headers) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ method: 'session.list', payload: {} }),
    })
    return res.status
  }
  const token = { authorization: 'Bearer test-token' }

  check('无令牌被拒', await rpcStatus({}), 401)
  check('错误令牌被拒', await rpcStatus({ authorization: 'Bearer wrong-token' }), 401)
  check('有效令牌无设备标识直接放行', await rpcStatus(token), 200)
  check('有效令牌 + 首次连接的设备标识直接放行', await rpcStatus({ ...token, 'x-dsh-device': 'dev-new' }), 200)
  check(
    '首次连接的设备自动登记为已连接设备',
    config.get().remote.approvedDevices.some((device) => device.id === 'dev-new'),
    true,
  )

  // 桌面端暂停该设备:令牌正确也拒绝。
  gateway.pauseDevice('dev-new')
  check('已暂停设备被拒(令牌正确)', await rpcStatus({ ...token, 'x-dsh-device': 'dev-new' }), 401)
  gateway.resumeDevice('dev-new')
  check('恢复后同一设备可用', await rpcStatus({ ...token, 'x-dsh-device': 'dev-new' }), 200)

  // 拉黑:令牌正确也拒绝,且优先于一切。
  gateway.blacklistDevice('dev-new')
  check('已拉黑设备被拒(令牌正确)', await rpcStatus({ ...token, 'x-dsh-device': 'dev-new' }), 401)

  // 全局暂停兜底:config.paused 为 true 时,请求打到仍在监听的服务器也一律拒绝(竞态窗口兜底)。
  config.update('remote', { paused: true })
  check('全局暂停后拒绝', await rpcStatus(token), 503)
  config.update('remote', { paused: false })
  gateway.stop()
}

// 只用回环真实监听。通过模拟网卡验证指定 IP、主动选择全部网卡及地址失效。
{
  const config = makeConfig()
  config.update('remote', { enabled: false, bindHost: '203.0.113.7' })
  const gateway = new RemoteGateway(config, harness, events)
  gateway.start()
  assert.equal(gateway.state().label, '未启用')
  assert.equal(gateway.state().listenHost, null)
  assert.deepEqual(await gateway.qrDataUrls(), [])
  assert.equal(gateway.pairUrl(), '')
  gateway.setConfig({ enabled: true })
  const state = gateway.state()
  assert.equal(state.listenHost, null)
  assert.equal(state.paused, true)
  assert.match(state.lastError, /203\.0\.113\.7.*重新选择/)
  assert.equal(gateway.server, null)
  assert.equal(config.get().remote.bindHost, '203.0.113.7')
  assert.throws(() => gateway.setPaused(false), /重新选择/)
  gateway.setConfig({ bindHost: '127.0.0.1' })
  assert.equal(gateway.server, null, '重选地址后由主人显式恢复')
  gateway.setPaused(false)
  await once(gateway.server, 'listening')
  assert.equal(gateway.state().listenHost, '127.0.0.1')
  assert.equal(gateway.state().label, '已监听')
  assert.equal(gateway.pairUrl(), '', '仅回环不显示手机二维码')
  assert.ok(gateway.state().port > 0)
  const ips = ['192.168.1.2', '10.10.0.2', '192.168.30.2', '192.168.99.9']
  gateway.lanAddresses = () => ips
  gateway.canBind = () => true
  config.update('remote', { bindHost: ips[3] })
  gateway.listeningHost = ips[3]
  assert.deepEqual((await gateway.qrDataUrls()).map(item => item.address), [ips[3]])
  assert.equal(new URL(gateway.pairUrl()).hostname, ips[3])
  config.update('remote', { bindHost: '0.0.0.0' })
  gateway.listeningHost = '0.0.0.0'
  assert.deepEqual((await gateway.qrDataUrls()).map(item => item.address), ips)
  config.update('remote', { bindHost: ips[3] })
  gateway.canBind = () => false
  assert.equal(gateway.revalidateBinding(), false)
  assert.equal(gateway.state().paused, true)
  assert.equal(gateway.state().listenHost, null)
  assert.deepEqual(await gateway.qrDataUrls(), [])
  assert.equal(gateway.server, null)
  gateway.stop()
  console.log('✓ B2/B5 未启用、实际绑定地址二维码、启动或运行中换网暂停且不扩大监听')
}

// 写盘失败时不能把拒绝访问交给下次重启。
{
  const config = makeConfig()
  const gateway = new RemoteGateway(config, harness, events)
  config.update('remote', { approvedDevices: [{ id: 'A', label: 'test', address: '', lastSeenAt: Date.now() }] })
  gateway.start()
  await once(gateway.server, 'listening')
  const update = config.update
  config.update = () => { throw new Error('只读') }
  const url = new URL('http://127.0.0.1/')
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { authorization: 'Bearer test-token', 'x-dsh-device': 'A' } }
  try {
    assert.throws(() => gateway.pauseDevice('A'), /重启/)
    assert.equal(gateway.authorized(url, req), false)
    assert.equal(gateway.approvedDevices()[0].paused, true)
    assert.equal(config.get().remote.approvedDevices[0].paused, undefined)
    assert.throws(() => gateway.setPaused(true), /未保存/)
    assert.equal(config.get().remote.paused, false)
    assert.match(gateway.state().lastError, /重启/)
    assert.equal(gateway.server, null)
    config.update = update
    gateway.setConfig({ port: 0, pauseOnLock: true })
    gateway.restart()
    assert.equal(gateway.server, null, '临时暂停不能因无关保存和内部重启被解除')
    gateway.resumeDevice('A')
    gateway.setPaused(false)
    await once(gateway.server, 'listening')
    assert.equal(gateway.state().lastError, null)
    config.update('remote', { expiresAt: Date.now() - 1 })
    config.update = () => { throw new Error('只读') }
    assert.equal(gateway.state().enabled, false)
    assert.equal(gateway.server, null)
    assert.equal(gateway.authorized(url, req), false)
    assert.match(gateway.state().lastError, /重启/)
  } finally { gateway.stop() }
  console.log('✓ A2/B1 暂停设备、全局暂停和到期写盘失败仍阻止访问并显示复核提示')
}

// ---- 端口被占用时:不谎报"已监听",且失败后可重试 ----
{
  const blocked = new RemoteGateway(makeConfig(), harness, events)
  blocked.start()
  let port = null
  for (let i = 0; i < 200 && port === null; i++) {
    const addr = blocked.server !== null ? blocked.server.address() : null
    port = addr !== null && typeof addr.port === 'number' ? addr.port : null
    if (port === null) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  check('占用测试:先占住一个端口', port !== null, true)

  const clashConfig = makeConfig()
  clashConfig.update('remote', { bindHost: '127.0.0.1', port })
  const clash = new RemoteGateway(clashConfig, harness, events)
  clash.start()
  let cs = clash.state()
  for (let i = 0; i < 200 && cs.lastError === null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    cs = clash.state()
  }
  check('端口冲突被识别', typeof cs.lastError === 'string' && cs.lastError.includes('失败'), true)
  check('端口冲突时不谎报已监听', cs.listenHost, null)
  // 关键:失败后引用已清,再次 start 会真的重试(而不是 return)。
  clash.start()
  await new Promise((resolve) => setTimeout(resolve, 50))
  check('失败后仍可重试(start 不早退)', clash.state().lastError !== null, true)

  blocked.stop()
  clash.stop()
}

// ---- HTTPS 证书跟随:地址未变时不应重签 ----
// 重签会写盘并让调用方重启监听,若判定写错就会每分钟无谓地重签+重启。
// (重签成功路径依赖 Electron app.getPath,纯 Node 下无法验证,故这里只覆盖判定分支。)
{
  const config = makeConfig()
  const gateway = new RemoteGateway(config, harness, events)
  config.update('remote', { https: false })
  check('HTTPS 关闭时不做证书跟随', gateway.revalidateHttpsCert(), false)

  config.update('remote', { https: true })
  // 把地址源统一到桩上(实现内部也是调 lanAddresses,桩在 prototype 上才对两者都生效)。
  const saved = RemoteGateway.prototype.lanAddresses
  RemoteGateway.prototype.lanAddresses = () => []
  // 地址为空 → 没有任何 missing → 不应重签。
  check('地址集合为空时不重签', gateway.revalidateHttpsCert(), false)
  RemoteGateway.prototype.lanAddresses = saved
}

console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 个失败 ✗`)
process.exit(failures === 0 ? 0 : 1)
