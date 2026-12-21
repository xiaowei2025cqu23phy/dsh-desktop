/** 真 ConfigStore + 临时 SQLite，RPC、消息推送和会话目录全在内存里。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const electron = require('electron')
const cached = require.cache[require.resolve('electron')]
assert.ok(cached)
let userData
cached.exports = { app: { getPath: () => userData } }
const { ConfigStore } = require('../dist/main/config.js')
const { EventHub } = require('../dist/main/event-hub.js')
const { RemoteCommandProcessor } = require('../dist/main/remote-commands.js')
cached.exports = electron

function deferred() {
  /** @type {(value?: unknown) => void} */
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, resolve: release }
}

function setup(t) {
  const dir = userData = mkdtempSync(join(tmpdir(), 'dsh-tasks-'))
  const prompts = []
  const pushes = []
  const sessions = []
  const archivedSessionIds = []
  const history = { events: [], hasMore: false }
  // 带推送目标的任务有现场播报计时器。即使断言失败也不会遗留活跃定时器。
  t.mock.timers.enable({ apis: ['setInterval'] })
  const api = {
    async create() {
      const session = { sessionId: 'session-' + (sessions.length + 1) }
      sessions.push(session)
      return session
    },
    async submit(_payload) { return { accepted: true } },
    async rpc(method, payload) {
      if (method === 'workspace.list') return { items: [{ workspaceId: 'ws', path: dir }], archivedSessionIds }
      if (method === 'session.list') return { items: sessions }
      if (method === 'session.history') return history
      if (method === 'session.create') return api.create()
      if (method === 'session.prompt') {
        prompts.push(payload)
        return api.submit(payload)
      }
      if (method === 'session.rename' || method === 'session.cancel') return {}
      throw new Error('未预期的 RPC ' + method)
    },
  }
  let config = new ConfigStore()
  function processor() {
    const p = new RemoteCommandProcessor({ client: () => api }, config)
    p.setPush((channel, userId, text, meta, target) => pushes.push({ channel, userId, text, meta, target }))
    return p
  }
  let p = processor()
  t.after(() => {
    config.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    api, dir, prompts, pushes, sessions, archivedSessionIds, history,
    get store() { return config },
    get processor() { return p },
    restart() {
      config.close()
      config = new ConfigStore()
      p = processor()
      p.recoverQueue()
    },
    run: (text, userId = '42', target = undefined) => p.handleText('telegram', userId, '任务 ' + text, target),
    queue: () => config.taskQueue(),
    texts: () => prompts.map(row => row.content[0].text),
    due(row) { config.upsertTaskQueueEntry({ ...row, nextAttemptAt: Date.now() - 1 }) },
    end(sessionId, kind = 'completed', extra = {}, seq = undefined) {
      p.handleInteractionFrame({
        type: 'server-request', rpcId: 'end', method: 'session/event',
        payload: { sessionId, event: { type: 'turn/end', seq, data: { reason: { kind, ...extra } } } },
      })
    },
  }
}

test('E1 同一默认会话的 A、B 各自记账，失败重试只提交 B', async t => {
  const f = setup(t)
  await f.run('A')
  f.end('session-1')
  await f.run('B')
  f.end('session-1', 'error', { message: '暂时不可用' })
  f.due(f.queue().find(row => row.status === 'failed'))
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['A', 'B', 'B'])
  assert.equal(f.sessions.length, 1)
  const a = f.queue().find(row => row.description === 'A')
  const b = f.queue().find(row => row.description === 'B')
  assert.notEqual(a.id, b.id)
  assert.deepEqual([a.status, a.attempts, b.status, b.attempts], ['completed', 1, 'running', 2])
  f.end('session-1')
  assert.deepEqual(f.store.get().taskHistory.map(r => [r.description, r.status]), [['B', 'completed'], ['A', 'completed']])
  assert.equal(f.queue().find(row => row.id === b.id).error, undefined)
})

test('E1 会话/归属有冲突或旧记录描述不符时终止自动重试', async t => {
  for (const field of ['userId', 'sessionId', 'description']) {
    await t.test(field, async t => {
      const f = setup(t)
      await f.run('原任务')
      f.end('session-1', 'error')
      f.due({ ...f.queue()[0], [field]: field === 'sessionId' ? null : '不再匹配' })
      f.restart()
      await f.processor.tickQueue()
      await f.processor.tickQueue()
      const row = f.queue()[0]
      assert.deepEqual(f.texts(), ['原任务'])
      assert.equal(row.status, 'failed')
      assert.equal(row.nextAttemptAt, null)
      assert.match(row.error, /会话|归属|不匹配|核对/)
    })
  }
})

test('E1 旧队列和独立生成的历史 ID 内容冲突时不重发也不推送', async t => {
  const f = setup(t)
  await f.run('A', '42', { scope: 'c2c', targetId: '42' })
  f.end('session-1', 'error')
  f.store.update('taskHistory', [{ ...f.store.get().taskHistory[0], id: '旧历史', description: 'B' }])
  f.due(f.queue()[0])
  f.restart()
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['A'])
  assert.deepEqual(f.pushes, [])
  assert.equal(f.queue()[0].nextAttemptAt, null)
  assert.match(f.queue()[0].error, /归属|核对/)
})

// 0.7.3 的队列和历史分别调用 Date.now() 和 Math.random()，两条 ID 通常不同。
function legacyFailure(f, withHistory) {
  const now = Date.now()
  const sessionId = 'session-old'
  const history = {
    id: 'task-1700000000000-bbb222', sessionId, description: '旧任务', status: 'failed',
    attempts: 1, createdAt: now - 60000, updatedAt: now - 40000,
  }
  f.sessions.push({ sessionId })
  f.store.update('defaultTaskSessions', { 'telegram:42': { sessionId } })
  f.store.upsertTaskQueueEntry({
    ...history, id: 'queue-task-1700000000001-aaa111', attempts: 2, maxAttempts: 3,
    source: 'telegram', userId: '42', channel: 'telegram', workspace: null, nextAttemptAt: now - 1,
  })
  if (withHistory) {
    f.store.update('taskHistory', [history])
    f.store.upsertActivity({
      id: 'activity-' + history.id, type: 'task', source: 'telegram', workspace: null, sessionId,
      status: 'failed', title: '旧任务', lastEvent: '失败', createdAt: history.createdAt, updatedAt: history.updatedAt,
    })
  }
  f.restart()
  return history
}

test('E1/E3 旧版可唯一核对的队列重试沿用原历史和活动 ID', async t => {
  const f = setup(t)
  const old = legacyFailure(f, true)
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['旧任务'])
  f.end(old.sessionId)
  assert.equal(f.queue()[0].status, 'completed')
  assert.deepEqual(f.store.get().taskHistory.map(row => [row.id, row.status]), [[old.id, 'completed']])
  assert.deepEqual(f.store.activities().map(row => [row.id, row.status]), [['activity-' + old.id, 'completed']])
})

test('E1 旧任务 ID 可重试有唯一对应关系的队列，只有旧历史不能重放', async t => {
  const f = setup(t)
  const old = legacyFailure(f, true)
  const retry = id => f.processor.handleText('telegram', '42', '重试 ' + id)
  assert.match(await retry(old.id), /已重新执行/)
  f.end(old.sessionId)
  f.store.update('taskHistory', [{ ...old, id: 'unlinked', description: '不应重放' }])
  await retry('unlinked')
  assert.deepEqual(f.texts(), ['旧任务'])
})

test('E1 旧版按会话更新过的队列缺历史佐证，不自动重放描述', async t => {
  const f = setup(t)
  legacyFailure(f, false)
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), [])
  assert.equal(f.queue()[0].status, 'failed')
  assert.equal(f.queue()[0].nextAttemptAt, null)
  assert.match(f.queue()[0].error, /归属|核对/)
})

test('E1 另开的会话没有默认映射，重启后也能识别换了属主的队列行', async t => {
  const f = setup(t)
  await f.run('新:单独执行')
  f.end('session-1', 'error')
  f.due({ ...f.queue()[0], userId: '99' })
  f.restart()
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['单独执行'])
  assert.equal(f.queue()[0].status, 'failed')
  assert.equal(f.queue()[0].nextAttemptAt, null)
})

test('E1 旧记录的目标会话属于另一人的纯对话时禁止重试', async t => {
  const f = setup(t)
  await f.run('新:单独执行')
  f.end('session-1', 'error')
  f.store.update('taskHistory', [])
  f.store.update('chatSessions', { 'telegram:99': { sessionId: 'session-1', label: '纯对话' } })
  f.due(f.queue()[0])
  f.restart()
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['单独执行'])
  assert.match(f.queue()[0].error, /归属|核对/)
})

test('E1 重试前已归档的会话保持失败，不另找默认会话', async t => {
  const f = setup(t)
  await f.run('归档前')
  f.end('session-1', 'error')
  f.archivedSessionIds.push('session-1')
  f.due(f.queue()[0])
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['归档前'])
  assert.equal(f.queue()[0].nextAttemptAt, null)
  assert.match(f.queue()[0].error, /归档|会话/)
})

test('E1 多条失败不能靠会话猜测，任务 ID 只允许发起人重试', async t => {
  const f = setup(t)
  await f.run('甲')
  f.end('session-1', 'error')
  await f.run('乙')
  f.end('session-1', 'error')
  const [a, b] = f.queue()
  const retry = (id, who = '42') => f.processor.handleText('telegram', who, '重试 ' + id)
  assert.match(await retry('session-1'), /指定任务 ID/)
  assert.match(await retry(a.id, '99'), /无权/)
  assert.deepEqual(f.texts(), ['甲', '乙'])
  assert.match(await retry(b.id), /已重新执行/)
  assert.deepEqual(f.texts(), ['甲', '乙', '乙'])
  f.end('session-1')
  assert.equal(f.queue().find(row => row.id === a.id).status, 'failed')
})

test('E1 EventHub 不能在复用会话时回写旧任务的活动行', async t => {
  const f = setup(t)
  let send
  const hub = new EventHub({
    on() {}, off() {}, status: () => ({ state: 'running' }),
    client: () => ({ openMux(receive) { send = receive; return () => {} } }),
  }, f.store)
  hub.subscribe(frame => f.processor.handleInteractionFrame(frame))
  const emit = (type, seq, data) => send({
    type: 'server-request', rpcId: 'event-' + seq, method: 'session/event',
    payload: { sessionId: 'session-1', event: { type, seq, data } },
  })
  try {
    await f.run('A')
    emit('turn/start', 1, { turn: 1 })
    emit('turn/end', 2, { turn: 1, reason: { kind: 'completed' } })
    await f.run('B')
    emit('turn/start', 3, { turn: 2 })
    const status = name => f.store.activities().find(row => row.title === name).status
    assert.equal(status('A'), 'completed')
    emit('turn/end', 4, { turn: 2, reason: { kind: 'error', message: '失败' } })
    assert.equal(status('B'), 'failed')
    assert.equal(status('A'), 'completed')
  } finally {
    hub.dispose()
  }
})

test('E1 重复序号和其他请求的结束事件不能结束当前任务', async t => {
  const f = setup(t)
  await f.run('甲')
  f.end('session-1', 'completed', {}, 5)
  await f.run('乙')
  f.end('session-1', 'error', {}, 5)
  const emit = (type, seq, data) => f.processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'ev-' + seq, method: 'session/event',
    payload: { sessionId: 'session-1', event: { type, seq, data } },
  })
  emit('turn/start', 6, { turn: 2 })
  emit('user/message', 7, { source: { kind: 'user', rpcId: '其他请求' } })
  emit('turn/end', 8, { turn: 2, reason: { kind: 'error' } })
  const status = () => f.queue().find(row => row.description === '乙').status
  assert.equal(status(), 'running')
  assert.notEqual(f.prompts[1].requestId, f.prompts[0].requestId)
  emit('turn/start', 9, { turn: 3 })
  emit('user/message', 10, { source: { kind: 'user', rpcId: f.prompts[1].requestId } })
  emit('turn/end', 11, { turn: 3, reason: { kind: 'completed' } })
  assert.equal(status(), 'completed')
})

test('E1 取消一条运行任务后，迟到的停止回执不能把接着启动的任务取消', async t => {
  const f = setup(t)
  const emit = (type, seq, data) => f.processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'late-' + seq, method: 'session/event',
    payload: { sessionId: 'session-1', event: { type, seq, data } },
  })
  await f.run('取消这条')
  emit('turn/start', 1, { turn: 1 })
  emit('user/message', 2, { source: { kind: 'user', rpcId: f.prompts[0].requestId } })
  await f.run('不要取消这条')
  await f.processor.cancelQueueEntry(f.queue().find(row => row.status === 'running').id)
  await flush()
  assert.deepEqual(f.texts(), ['取消这条', '不要取消这条'])
  emit('turn/end', 3, { turn: 1, reason: { kind: 'aborted' } })
  const status = () => f.queue().find(row => row.description === '不要取消这条').status
  assert.equal(status(), 'running')
  emit('turn/start', 4, { turn: 2 })
  emit('turn/end', 5, { turn: 2, reason: { kind: 'completed' } })
  assert.equal(status(), 'completed')
})

test('E2 两轮重叠只触发一次，等待提交时的新增和删除都保留', async t => {
  const f = setup(t)
  const p = f.processor
  const started = deferred()
  const response = deferred()
  f.api.submit = () => { started.resolve(); return response.promise }
  p.addScheduled('telegram', '42', { kind: 'once', delayMs: 0 }, '只跑一次')
  p.addScheduled('telegram', '42', { kind: 'once', delayMs: 900000 }, '等待删除')
  const first = p.tickScheduled()
  await started.promise
  try {
    await p.tickScheduled()
    const index = p.listScheduled().findIndex(row => row.description === '等待删除')
    assert.ok(p.removeScheduled(index))
    p.addScheduled('telegram', '42', { kind: 'once', delayMs: 120000 }, '后来新增')
  } finally {
    response.resolve({ accepted: true })
    await first
  }
  assert.deepEqual(f.texts(), ['只跑一次'])
  assert.deepEqual(f.queue().map(row => row.status), ['running'])
  assert.equal(f.pushes.filter(item => item.text.includes('定时任务已触发')).length, 1)
  assert.deepEqual(p.listScheduled().map(row => row.description), ['后来新增'])
})

test('E2 每日项先顺延，等回复期间删除当天的另一到期项后不再触发', async t => {
  const f = setup(t)
  const p = f.processor
  const started = deferred()
  const response = deferred()
  f.api.submit = () => { started.resolve(); return response.promise }
  p.addScheduled('telegram', '42', { kind: 'daily', hours: 9, minutes: 0 }, '每日')
  p.addScheduled('telegram', '42', { kind: 'once', delayMs: 0 }, '撤销')
  f.store.update('scheduledTasks', f.store.get().scheduledTasks.map((row, i) => ({ ...row, id: 's' + i, nextAt: 1 })))
  const first = p.tickScheduled()
  await started.promise
  const daily = p.listScheduled().find(r => r.description === '每日')
  p.removeScheduled(p.listScheduled().findIndex(r => r.description === '撤销'))
  response.resolve({ accepted: true })
  await first
  assert.deepEqual(f.queue().map(row => row.description), ['每日'])
  assert.ok(daily.nextAt > Date.now())
  assert.deepEqual(p.listScheduled(), [daily])
})

test('E2 领取保存失败不通知也不提交，恢复写入后仅执行一次', async t => {
  const f = setup(t)
  const p = f.processor
  p.addScheduled('telegram', '42', { kind: 'once', delayMs: 0 }, '保存保护')
  const update = t.mock.method(f.store, 'update', () => { throw new Error('模拟写入失败') })
  await assert.rejects(p.tickScheduled(), /模拟写入失败/)
  update.mock.restore()
  assert.equal(p.listScheduled().length, 1)
  assert.deepEqual(f.texts(), [])
  assert.deepEqual(f.pushes, [])
  await Promise.all([p.tickScheduled(), p.tickScheduled()])
  assert.deepEqual(f.texts(), ['保存保护'])
  assert.deepEqual(p.listScheduled(), [])
})

test('E2 重试正等待会话校验时，相邻 tick 与新任务也只能占一个执行位', async t => {
  const f = setup(t)
  await f.run('待重试')
  f.end('session-1', 'error')
  f.due(f.queue()[0])
  const hold = deferred()
  const started = deferred()
  const rpc = f.api.rpc
  f.api.rpc = async (method, payload) => {
    if (method === 'session.list') { started.resolve(); await hold.promise }
    return rpc(method, payload)
  }
  const first = f.processor.tickQueue()
  await started.promise
  await f.processor.tickQueue()
  assert.match(await f.run('别的任务', '99'), /已排队/)
  hold.resolve()
  await first
  assert.deepEqual(f.texts(), ['待重试', '待重试'])
  assert.equal(f.queue().filter(row => row.status === 'running').length, 1)
  f.end('session-1')
  await flush()
  assert.deepEqual(f.texts(), ['待重试', '待重试', '别的任务'])
})

test('E3 重启后自动重试仍按原属主处理审批、完成汇报和后续排队任务', async t => {
  const f = setup(t)
  const target = { scope: 'c2c', targetId: '42' }
  await f.run('重启前', '42', target)
  f.end('session-1', 'error')
  f.due(f.queue()[0])
  f.restart()
  f.processor.setReport('telegram', true)
  await f.processor.tickQueue()
  f.processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'approval', method: 'approval/requested',
    payload: { sessionId: 'session-1', approvalId: 'a', toolName: 'read_file' },
  })
  await f.run('后续', '99')
  f.end('session-1')
  await flush()
  assert.equal(f.queue().find(row => row.description === '重启前').status, 'completed')
  assert.deepEqual(f.texts(), ['重启前', '重启前', '后续'])
  assert.equal(f.queue().find(row => row.description === '后续').status, 'running')
  assert.ok(f.pushes.some(item => item.userId === '42' && item.meta?.approvalId === 'a' && item.target.targetId === '42'))
  assert.ok(f.pushes.some(item => item.userId === '42' && item.text.includes('任务完成')))
  f.end('session-2')
})

test('E3 重启恢复只关闭中断任务自己的等待活动和历史，手动重试能结束', async t => {
  const f = setup(t)
  await f.run('已完成')
  f.end('session-1')
  await f.run('等待审批')
  const mine = f.store.activities().find(row => row.title === '等待审批')
  f.store.upsertActivity({ ...mine, status: 'waiting' })
  f.store.upsertActivity({ ...mine, id: 'other', title: '其他活动', status: 'running' })
  f.restart()
  const status = id => f.store.activities().find(row => row.id === id)?.status
  assert.equal(status(mine.id), 'failed')
  assert.equal(status('other'), 'running')
  assert.deepEqual(f.store.get().taskHistory.map(row => [row.description, row.status, row.attempts]),
    [['等待审批', 'failed', 1], ['已完成', 'completed', 1]])
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['已完成', '等待审批'])
  assert.match(await f.processor.retryQueueEntry(f.queue()[0].id), /已重新执行/)
  f.end('session-1')
  assert.equal(status(mine.id), 'completed')
  assert.equal(f.store.get().taskHistory[0].attempts, 2)
})

test('E3 活跃重试不能被其他会话挤出内存后漏掉收尾', async t => {
  const f = setup(t)
  await f.run('勿淘汰')
  f.end('session-1', 'error')
  f.due(f.queue()[0])
  f.restart()
  await f.processor.tickQueue()
  for (let i = 0; i < 501; i++) f.processor.session('session-other-' + i)
  f.end('session-1')
  assert.equal(f.queue()[0].status, 'completed')
})

test('E3 重启后转排队的重试关闭汇报也能结束并继续执行', async t => {
  const f = setup(t)
  await f.run('需重试')
  f.end('session-1', 'error')
  f.due(f.queue()[0])
  f.restart()
  await f.run('占用', '99')
  await f.processor.tickQueue()
  await f.run('最后', '99')
  f.end('session-2')
  await flush()
  f.end('session-1')
  await flush()
  assert.deepEqual(f.texts(), ['需重试', '占用', '需重试', '最后'])
  assert.equal(f.queue().find(row => row.description === '需重试').status, 'completed')
})

test('E4 排队项建会话成功后提交失败，原记录带会话退避，再次提交能完成', async t => {
  const f = setup(t)
  await f.run('占用')
  await f.run('等候', '99')
  f.api.submit = async () => { throw new Error('提交失败') }
  f.end('session-1')
  await flush()
  const failed = f.queue().find(row => row.description === '等候')
  assert.equal(failed.sessionId, 'session-2')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.nextAttemptAt, failed.updatedAt + 30000)
  f.sessions[1].blank = true // 首次提交失败时，新会话仍可能为空
  f.api.submit = async () => ({ accepted: true })
  f.due(failed)
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['占用', '等候', '等候'])
  assert.deepEqual(f.prompts.map(row => row.sessionId), ['session-1', 'session-2', 'session-2'])
  f.end('session-2')
  assert.ok(f.queue().every(row => row.status === 'completed'))
})

test('E4 模型流中断的即时重试抛错后退避，继续下一个任务', async t => {
  const f = setup(t)
  await f.run('模型流')
  await f.run('接着执行', '99')
  f.api.submit = async payload => {
    if (payload.sessionId === 'session-1') throw new Error('再次提交失败')
    return { accepted: true }
  }
  f.end('session-1', 'error', { code: 'TRANSPORT' })
  await flush()
  const failed = f.queue().find(row => row.description === '模型流')
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /再次提交失败/)
  assert.ok(failed.nextAttemptAt > Date.now())
  assert.deepEqual(f.texts(), ['模型流', '模型流', '接着执行'])
  assert.equal(f.store.get().taskHistory.find(row => row.description === '模型流').status, 'failed')
})

test('E4 rc.4 嵌套错误码也只即时重试一次，旧回合与后续回合独立收尾', async t => {
  const f = setup(t)
  await f.run('模型流')
  const failure = { error: { code: 'TRANSPORT', message: '连接中断' } }
  f.end('session-1', 'error', failure, 4)
  f.end('session-1', 'error', failure, 4)
  await flush()
  assert.deepEqual(f.texts(), ['模型流', '模型流'])
  assert.notEqual(f.prompts[0].requestId, f.prompts[1].requestId)
  f.end('session-1', 'error', failure, 9)
  assert.equal(f.queue()[0].status, 'failed')
  assert.equal(f.queue()[0].attempts, 2)
  assert.equal(f.prompts.length, 2)
  await f.run('后续任务')
  f.end('session-1', 'error', failure, 15)
  await flush()
  assert.deepEqual(f.texts(), ['模型流', '模型流', '后续任务', '后续任务'])
  f.end('session-1', 'completed', {}, 24)
  assert.equal(f.queue().find(row => row.description === '后续任务').status, 'completed')
})

test('E4 不确定是否送达的超时保留供核对，不自动重发', async t => {
  const f = setup(t)
  f.api.submit = async () => { throw new DOMException('模拟超时', 'TimeoutError') }
  assert.match(await f.run('可能已入队'), /核对/)
  const row = f.queue()[0]
  assert.equal(row.status, 'failed')
  assert.equal(row.nextAttemptAt, null)
  assert.match(row.error, /核对/)
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['可能已入队'])
})

test('E4 响应解析损坏或网关超时时不能假设请求未送达', async t => {
  const f = setup(t)
  for (const error of [new SyntaxError('响应被截断'), Object.assign(new Error('HTTP 504'), { code: 'http-504' })]) {
    f.api.submit = async () => { throw error }
    assert.match(await f.run('请核对' + error.message), /提交结果未知/)
  }
  assert.equal(f.queue().length, 2)
  assert.ok(f.queue().every(row => row.status === 'failed' && row.nextAttemptAt === null))
})

test('E4 已取消的任务收到迟到的失败或结束帧不能再排重试', async t => {
  const f = setup(t)
  const requested = deferred()
  const reply = deferred()
  f.api.submit = async () => {
    requested.resolve()
    await reply.promise
    throw new Error('迟到的提交失败')
  }
  const first = f.run('等回复')
  await requested.promise
  await f.processor.cancelQueueEntry(f.queue()[0].id)
  reply.resolve()
  await first
  f.end('session-1', 'error')
  assert.equal(f.queue()[0].status, 'cancelled')
  assert.equal(f.queue()[0].nextAttemptAt, null)
})

test('E5 已超预算时自动重试和普通排队都等待，解除限制后继续原任务', async t => {
  const f = setup(t)
  f.history.hasMore = true
  f.history.events.push({ type: 'assistant/message', seq: 5, time: Date.now(), data: { usage: { inputTokens: 150 } } })
  await f.run('到期重试')
  f.end('session-1', 'error')
  f.sessions[0].updatedAt = Date.now()
  f.due(f.queue()[0])
  const original = f.store.get().usage
  f.store.update('usage', { ...original, dailyBudget: 100, inputPricePerM: 1_000_000, onExceed: 'block' })
  await f.processor.tickQueue()
  const failed = f.queue()[0]
  assert.equal(failed.status, 'failed')
  assert.equal(failed.attempts, 2)
  assert.match(failed.error, /部分统计/)
  assert.ok(failed.nextAttemptAt > Date.now())
  f.store.upsertTaskQueueEntry({
    ...failed, id: 'queue-other', description: '普通排队', status: 'queued', sessionId: null, nextAttemptAt: null, attempts: 0,
  })
  await f.processor.tickQueue()
  const queued = f.queue().find(row => row.id === 'queue-other')
  assert.equal(queued.status, 'queued')
  assert.match(queued.error, /预算/)
  assert.deepEqual(f.texts(), ['到期重试'])
  f.store.update('usage', original)
  f.processor.invalidateUsageReport()
  f.due(failed)
  await f.processor.tickQueue()
  f.end('session-1')
  await flush()
  assert.deepEqual(f.texts(), ['到期重试', '到期重试', '普通排队'])
})

test('F2 即使旧配置仍可读，目录任务直发、排队和重试只发送任务原文', async t => {
  const f = setup(t)
  let reads = 0
  Object.assign(f.store, {
    memory() {
      reads++
      return { enabled: true, summary: '旧简介', conventions: '旧约定', commands: '旧命令', notes: '旧笔记' }
    },
  })
  // 默认目标即目录，临时路径含空格时也不依赖命令行分词。
  f.processor.defaultTarget = f.dir
  await f.run('直接提交')
  await f.run('排队提交')
  f.end('session-1')
  await flush()
  f.end('session-2', 'error')
  f.due(f.queue().find(row => row.status === 'failed'))
  await f.processor.tickQueue()
  assert.deepEqual(f.texts(), ['直接提交', '排队提交', '排队提交'])
  assert.equal(reads, 0)
  assert.ok(!f.store.auditList().some(row => row.type === 'memory.injected'))
})
