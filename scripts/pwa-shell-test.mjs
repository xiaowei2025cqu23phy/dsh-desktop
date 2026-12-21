/** 离线核对手机外壳、esbuild 产物与网关协议。浏览器交互另由 check-ui.mjs 覆盖。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { groupKey, groupSessions, parseAddress, EventDecoder, readHistoryWindow } = require('../dist/remote/pure.js')
const read = (path) => readFileSync(path, 'utf8')
const html = read('src/remote/index.html')
const css = read('src/remote/app.css')
const bundle = read('dist/remote/app.js')
const files = readdirSync('src/remote').filter(name => name.endsWith('.ts') && name !== 'pure.ts')
const source = files.map(name => read('src/remote/' + name)).join('\n')

execFileSync(process.execPath, ['--check', 'dist/remote/app.js'], { stdio: 'pipe' })
execFileSync(process.execPath, ['--check', 'dist/remote/sw.js'], { stdio: 'pipe' })
assert.ok(!read('dist/remote/sw.js').includes('__DSH_CACHE_VERSION__'))
assert.equal(html, read('dist/remote/index.html'))
assert.equal(css, read('dist/remote/app.css'))
for (const file of files) {
  assert.ok(bundle.includes('src/remote/' + file), '未打包模块 ' + file)
}

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1])
const all = new Set(ids)
assert.equal(ids.length, all.size, 'HTML id 必须唯一')
const refs = new Set([...source.matchAll(/(?:\$(?:<[^>]+>)?|getElementById)\(\s*'([^']+)'\s*\)/g)].map(m => m[1]))
for (const m of html.matchAll(/(?:href="#|aria-labelledby="|for=")([^"]+)"/g)) refs.add(m[1])
for (const m of source.matchAll(/icon\('([^']+)'\)/g)) refs.add('i-' + m[1])
// 列表按分组动态选择图标。
for (const name of ['archive', 'model', 'folder']) refs.add('i-' + name)
assert.deepEqual([...refs].filter(id => !all.has(id)), [], '引用了不存在的元素')
assert.deepEqual(ids.filter(id => !refs.has(id) && !new RegExp('#' + id + '(?![\\w-])').test(css)), [], '无引用的元素')
for (const id of ['view-connect', 'btn-scan', 'conn-server', 'conn-token', 'btn-connect', 'link-state',
  'session-search', 'workspace-list', 'btn-new-session', 'btn-newsess-create', 'messages', 'interactions',
  'chat-input', 'btn-chat-model', 'btn-chat-send', 'btn-chat-steer', 'btn-chat-stop', 'btn-chat-export']) {
  assert.ok(all.has(id), '核心交互缺少 ' + id)
}
for (const id of ['status-strip', 'view-fs', 'view-fspreview', 'view-health', 'view-queue', 'new-task']) {
  assert.ok(!all.has(id), '遗留的管理面板 ' + id)
}
for (const needle of ['&amp;', 'reasoning-text', 'toast-host', 'md-code', '--wallpaper-position',
  'x-dsh-device', '/api/events/ticket', '/api/events?ticket=', '/api/rpc', '/api/action', '/api/respond',
  'session.prompt', 'session.cancel', 'session.create', 'session.selectModel', 'session.export']) {
  assert.ok(bundle.includes(needle), '产物缺少 ' + needle)
}
console.log(`✓ 手机外壳与打包产物一致，${all.size} 个元素，${files.length} 个模块`)

// 断线期间新增消息超过最近一屏时，一直倒读到旧水位。首屏仍只读一页。
for (const size of [0, 40, 41, 200, 201, 301, 360]) {
  const history = Array.from({ length: size }, (_, n) => ({ event: { type: 'user/message', seq: n + 1 } }))
  let calls = 0
  const readPage = async beforeSeq => {
    calls++
    const eligible = history.filter(row => beforeSeq === undefined || row.event.seq < beforeSeq)
    return { events: eligible.slice(-40), hasMore: eligible.length > 40, cursor: size }
  }
  const first = await readHistoryWindow(readPage, -1)
  assert.equal(calls, 1)
  assert.equal(first.clipped, size > 40)
  assert.equal(first.events.length, Math.min(40, size))
  calls = 0
  const resumed = await readHistoryWindow(readPage, 0)
  assert.equal(resumed.clipped, size > 320)
  assert.deepEqual(resumed.events.map(event => event.seq), history.slice(-320).map(row => row.event.seq))
  assert.ok(calls <= 8)
}
await assert.rejects(readHistoryWindow(async () => ({
  events: [{ event: { type: 'user/message', seq: 80 } }], hasMore: true,
}), 2), /未读到更早/)
console.log('✓ 手机首屏单页、断线补页、停滞拒绝和有界显示')

assert.equal(groupKey('C:\\Users\\x'), 'c:/users/x')
assert.equal(groupKey('C:/Users/x'), 'c:/users/x')
assert.equal(groupKey('C:\\Users\\x'), groupKey('C:/Users/x'))
assert.equal(groupKey('C:/Users/x/'), 'c:/users/x')
assert.equal(groupKey('C:/Users/X'), groupKey('c:/users/x'))
assert.equal(groupKey(''), '')
assert.equal(groupKey('\\\\server\\Share'), '//server/Share')
const index = {
  workspaces: [
    { path: 'C:\\Work', title: '项目', sessionIds: ['bound'] },
    { path: 'c:/work/website/', title: '官网' },
  ],
  items: [
    { sessionId: 'a', cwd: 'C:\\WORK\\Website\\docs', title: 'API 文档', updatedAt: 10 },
    { sessionId: 'bot', cwd: 'C:\\WORK', updatedAt: 2 },
    { sessionId: 'b', cwd: 'C:/work/website', updatedAt: 20, projections: { values: { title: '发布' } } },
    { sessionId: 'other', cwd: 'c:/workshop', updatedAt: 9 },
    { sessionId: 'bound', cwd: 'C:\\work\\website', updatedAt: 5 },
    { sessionId: 'archived', cwd: 'c:/work', updatedAt: 50 },
    { sessionId: 'sub', origin: 'child' }, { sessionId: 'blank', blank: true },
  ],
  archived: new Set(['archived']), bots: new Set(['bot']),
}
const groups = query => groupSessions(index, query).map(g => [g.title, ...g.sessions.map(s => s.sessionId)])
assert.deepEqual(groups(''), [['机器人对话', 'bot'], ['官网', 'b', 'a'], ['其他会话', 'other'], ['项目', 'bound'], ['已归档', 'archived']])
assert.deepEqual(groups(' 官网 '), [['官网', 'b', 'a']])
assert.deepEqual(groups('api 文档'), [['官网', 'a']])
assert.deepEqual(groups('发布'), [['官网', 'b']])
assert.deepEqual(groups('不存在的项目'), [])
console.log('✓ 工作区归属、路径、分组排序与搜索')

assert.deepEqual(parseAddress(' 192.168.0.1:3083 '), { server: 'http://192.168.0.1:3083', token: '' })
assert.deepEqual(parseAddress('https://example.org/index.html?token=a%2Bb'), { server: 'https://example.org', token: 'a+b' })
assert.deepEqual(parseAddress('https://example.org/#token=abc'), { server: 'https://example.org', token: 'abc' })
for (const raw of ['', 'file:///foo', 'ftp://host', 'http://user:secret@host', 'https://example.org/path']) {
  assert.throws(() => parseAddress(raw))
}
console.log('✓ 配对地址解析、令牌解码与协议限制')

const event = { rpcId: 'test', method: 'session/event', payload: { sessionId: 's', event: { type: 'assistant/chunk', data: { text: '半个汉字🌊' } } } }
const frame = 'data: ' + JSON.stringify(event) + '\r\n\r\n'
const stream = Buffer.from(': ping\n\ndata: {bad json}\n\ndata: {}\n\n' + frame + frame)
for (const step of [1, 5, 77, stream.length]) {
  const decoder = new EventDecoder()
  const frames = []
  for (let i = 0; i < stream.length; i += step) frames.push(...decoder.push(stream.subarray(i, i + step)))
  assert.deepEqual(frames, [event, event])
}
console.log('✓ SSE 跨块 UTF-8、连续帧、注释心跳及坏帧容错')
const decoder = new EventDecoder()
assert.deepEqual(decoder.push(Buffer.from(': connected\n\n: ping\n\nevent: upst')), [])
assert.deepEqual(decoder.push(Buffer.from('ream\ndata: false\n\n: ping\n\nevent: upstream\ndata: true\n\n' + frame)),
  [{ upstream: false }, { upstream: true }, event])
console.log('✓ 网关心跳和上游连接状态分开解码，恢复后保留事件顺序')
