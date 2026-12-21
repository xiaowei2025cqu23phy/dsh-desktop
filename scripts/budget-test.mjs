/**
 * Token 预算闸门离线测试(假 harness,无需 Electron / 无需真实网络)。
 *
 * 覆盖:未设预算不拦截、达到 80% 只告警一次、超限且 block 时拒绝新的任务启动、
 *       超限且 notify 时照常放行、本地日期跨天重置(昨日用量不计入今日)、
 *       月度预算按本地自然月聚合与跨月重置。
 *
 * 金额口径:假配置把单价设成 ¥1,000,000/百万 token(= 1 token 恰好 ¥1),
 * 于是"喂进去的 token 数"就是"花掉的钱",断言可以直读。
 *
 * 用法:node scripts/budget-test.mjs
 */

import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { RemoteCommandProcessor, BUDGET_DENY_PREFIX } = require('../dist/main/remote-commands.js')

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

/** 金额断言:浮点乘法会有极小误差,按分比较。 */
function checkMoney(name, actual, expected) {
  check(name, Math.round(actual * 100) / 100, expected)
}

const PRICES = { inputPricePerM: 1_000_000, outputPricePerM: 1_000_000, cachePricePerM: 1_000_000, multiplier: 1 }

/** 假 harness:session.list 返回给定会话(带 updatedAt,用于划分今日/本月窗口)。 */
function makeHarness(log, sessions) {
  let counter = 0
  return {
    client() {
      return {
        async rpc(method, payload) {
          log.push(['rpc', method, payload])
          if (method === 'workspace.list') return { items: [] }
          if (method === 'session.list') return { items: sessions }
          if (method === 'session.create') return { sessionId: `session-test-${++counter}` }
          if (method === 'session.history') return { events: [] }
          return {}
        },
        async respond() {
          return { accepted: true }
        },
      }
    },
  }
}

/** 假配置仓库:只实现被测路径用到的部分(与 task-queue-test.mjs 同风格)。 */
function makeConfig(usage) {
  const store = { taskQueue: [], taskHistory: [], activities: [] }
  return {
    get: () => ({
      usage,
      bot: { taskPrompt: '', chatPrompt: '', character: '' },
      chatSessions: {},
      defaultTaskSessions: {},
      namedChatSessions: [],
      scheduledTasks: [],
      taskHistory: store.taskHistory,
      taskQueue: store.taskQueue,
      activities: store.activities,
    }),
    update: (key, value) => {
      if (key === 'taskQueue') store.taskQueue = value
      if (key === 'taskHistory') store.taskHistory = value
      return undefined
    },
    taskQueue: () => [...store.taskQueue],
    upsertTaskQueueEntry: (entry) => {
      store.taskQueue = [entry, ...store.taskQueue.filter((item) => item.id !== entry.id)].slice(0, 200)
    },
    activities: () => [...store.activities],
    upsertActivity: (activity) => {
      store.activities = [activity, ...store.activities.filter((item) => item.id !== activity.id)]
    },
    appendAudit: () => {},
  }
}

/** 把 token 计入某会话(模拟 harness 的 usage 事件;只对"今日有活动"的会话生效)。 */
function feedTokens(processor, sessionId, tokens) {
  processor.handleInteractionFrame({
    type: 'server-request',
    rpcId: `r-usage-${sessionId}`,
    method: 'session/event',
    payload: {
      sessionId,
      event: { type: 'assistant/chunk', data: { chunk: { type: 'usage', usage: { inputTokens: tokens, outputTokens: 0, cacheReadTokens: 0 } } } },
    },
  })
}

/** 组装一个处理器:假 harness + 假配置 + 通知替身。 */
function makeProcessor({ log = [], sessions = [], usage }) {
  const notices = []
  const processor = new RemoteCommandProcessor(makeHarness(log, sessions), makeConfig({ ...PRICES, ...usage }))
  processor.setNotifier((kind, title, body) => notices.push({ kind, title, body }))
  return { processor, notices, log }
}

const rpcMethods = (log) => log.filter(([kind]) => kind === 'rpc').map(([, method]) => method)

// ---- 未设预算:不拦截、不告警、报表里没有预算块 ----
{
  const today = [{ sessionId: 'session-a', updatedAt: Date.now() }]
  const { processor, notices } = makeProcessor({ sessions: today, usage: { dailyBudget: 0, monthlyBudget: 0, onExceed: 'block' } })
  feedTokens(processor, 'session-a', 500)

  const report = await processor.usageReport()
  check('未设预算:报表不含预算判定', report.budget, null)
  check('未设预算:不产生通知', notices.length, 0)

  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('未设预算:任务照常启动', reply.includes('任务已启动'), true)
}

// ---- 达到 80%:提醒一次(同一本地日内不重复打扰) ----
{
  const today = [{ sessionId: 'session-a', updatedAt: Date.now() }]
  const { processor, notices } = makeProcessor({ sessions: today, usage: { dailyBudget: 10, monthlyBudget: 0, onExceed: 'notify' } })
  feedTokens(processor, 'session-a', 8)

  const report = await processor.usageReport()
  checkMoney('达到 80%:今日已用金额', report.budget.daily.spent, 8)
  check('达到 80%:warn 标记', report.budget.daily.warn, true)
  check('达到 80%:尚未超限', report.budget.daily.exceeded, false)
  check('达到 80%:不拦截', report.budget.blocked, false)
  check('达到 80%:发出一次通知', notices.length, 1)
  check('达到 80%:通知走 taskFail 分级', notices[0].kind, 'taskFail')
  check('达到 80%:通知内容含提醒线', notices[0].body.includes('已达 80% 提醒线'), true)

  await processor.usageReport()
  check('达到 80%:重复评估不再通知', notices.length, 1)

  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('达到 80%:任务仍可启动', reply.includes('任务已启动'), true)
}

// ---- 超限 + block:拒绝新的任务启动,并给出明确原因 ----
{
  const today = [{ sessionId: 'session-a', updatedAt: Date.now() }]
  const { processor, notices, log } = makeProcessor({ sessions: today, usage: { dailyBudget: 10, monthlyBudget: 0, onExceed: 'block' } })
  feedTokens(processor, 'session-a', 12)

  const report = await processor.usageReport()
  checkMoney('超限 block:今日已用金额', report.budget.daily.spent, 12)
  check('超限 block:判定超限', report.budget.exceeded, true)
  check('超限 block:判定拒绝', report.budget.blocked, true)
  check('超限 block:原因以固定前缀开头', report.budget.message.startsWith(BUDGET_DENY_PREFIX), true)
  check('超限 block:通知说明会拒绝启动', notices.some((item) => item.body.includes('新的任务启动已被拒绝')), true)

  log.length = 0
  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('超限 block:任务被拒绝', reply.startsWith(BUDGET_DENY_PREFIX), true)
  check('超限 block:拒绝文本说明未启动', reply.includes('本次任务未启动'), true)
  check('超限 block:拒绝文本给出恢复方式', reply.includes('设置 → 桌面端 → 用量预算'), true)
  check('超限 block:没有创建会话', rpcMethods(log).includes('session.create'), false)
  check('超限 block:没有下发提示词', rpcMethods(log).includes('session.prompt'), false)
}

// ---- 超限 + notify:只提醒,任务照常执行 ----
{
  const today = [{ sessionId: 'session-a', updatedAt: Date.now() }]
  const { processor, notices, log } = makeProcessor({ sessions: today, usage: { dailyBudget: 10, monthlyBudget: 0, onExceed: 'notify' } })
  feedTokens(processor, 'session-a', 12)

  const report = await processor.usageReport()
  check('超限 notify:判定超限', report.budget.exceeded, true)
  check('超限 notify:不拒绝', report.budget.blocked, false)
  check('超限 notify:通知说明仅提醒', notices.some((item) => item.body.includes('仅提醒')), true)

  log.length = 0
  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('超限 notify:任务照常启动', reply.includes('任务已启动'), true)
  check('超限 notify:下发了提示词', rpcMethods(log).includes('session.prompt'), true)
}

// ---- 跨天重置:昨天的花费不算今天(本地日期边界,而非固定 86400 秒累加) ----
{
  const yesterday = Date.now() - 86_400_000
  const sessions = [{ sessionId: 'session-a', updatedAt: yesterday }]
  const { processor, notices } = makeProcessor({ sessions, usage: { dailyBudget: 10, monthlyBudget: 0, onExceed: 'block' } })
  feedTokens(processor, 'session-a', 500)

  const report = await processor.usageReport()
  checkMoney('跨天重置:今日已用金额归零', report.budget.daily.spent, 0)
  check('跨天重置:今日未超限', report.budget.daily.exceeded, false)
  check('跨天重置:不拦截', report.budget.blocked, false)
  check('跨天重置:不产生通知', notices.length, 0)

  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('跨天重置:任务照常启动', reply.includes('任务已启动'), true)
}

// ---- 月度预算:按本地自然月聚合,超限同样能拒绝启动 ----
{
  const today = [{ sessionId: 'session-a', updatedAt: Date.now() }]
  const { processor } = makeProcessor({ sessions: today, usage: { dailyBudget: 0, monthlyBudget: 10, onExceed: 'block' } })
  feedTokens(processor, 'session-a', 12)

  const report = await processor.usageReport()
  check('月度预算:未设日预算时不含日判定', report.budget.daily, null)
  checkMoney('月度预算:本月已用金额', report.budget.monthly.spent, 12)
  check('月度预算:判定超限', report.budget.monthly.exceeded, true)
  check('月度预算:拒绝启动', report.budget.blocked, true)

  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('月度预算:拒绝文本指向本月', reply.includes('本月'), true)
}

// ---- 跨月重置:上月(31 天前)的花费不计入本月 ----
{
  const lastMonth = Date.now() - 31 * 86_400_000
  const sessions = [{ sessionId: 'session-a', updatedAt: lastMonth }]
  const { processor, notices } = makeProcessor({ sessions, usage: { dailyBudget: 0, monthlyBudget: 10, onExceed: 'block' } })
  feedTokens(processor, 'session-a', 500)

  const report = await processor.usageReport()
  checkMoney('跨月重置:本月已用金额归零', report.budget.monthly.spent, 0)
  check('跨月重置:不拦截', report.budget.blocked, false)
  check('跨月重置:不产生通知', notices.length, 0)

  const reply = await processor.handleText('telegram', '42', '任务 分析仓库', undefined)
  check('跨月重置:任务照常启动', reply.includes('任务已启动'), true)
}

// 无桌面状态栏时，只对设置了预算的回合做全局检查。使用与 rc.4 一致的最终消息。
{
  const sessionId = 'mobile'
  const sessions = [{ sessionId, updatedAt: Date.now() }]
  const emit = (processor, type, data, time = Date.now()) => processor.handleInteractionFrame({
    type: 'server-request', rpcId: type, method: 'session/event', payload: { sessionId, event: { type, time, data } },
  })
  const off = makeProcessor({ sessions, usage: { dailyBudget: 0, monthlyBudget: 0 } })
  emit(off.processor, 'turn/end', {})
  check('无预算时回合结束不查询目录', rpcMethods(off.log), [])

  const { processor, notices, log } = makeProcessor({ sessions, usage: { dailyBudget: 10, monthlyBudget: 0, onExceed: 'block' } })
  const previous = new Date()
  previous.setHours(-1, 30, 0, 0)
  emit(processor, 'assistant/message', { usage: { inputTokens: 100 } }, previous.getTime())
  emit(processor, 'request/header', { header: { config: { provider: 'test', model: 'one' } } })
  emit(processor, 'assistant/message', { usage: { inputTokens: 8 } })
  emit(processor, 'turn/end', {})
  await new Promise(resolve => setImmediate(resolve))
  check('回合结束自动提醒且同会话昨日用量已排除', notices.length, 1)
  check('每个回合只需一次全量会话查询，并回读一次同会话历史', rpcMethods(log), ['session.list', 'session.history'])
  const other = { channel: 'telegram', userId: 'other' }
  check('个人查询不会使用全局缓存', (await processor.usageReport(other)).tokens.total, 0)
  checkMoney('个人查询不覆盖全局预算', (await processor.usageReport()).budget.daily.spent, 8)

  emit(processor, 'request/header', { header: { config: { provider: 'test', model: 'two' } } })
  feedTokens(processor, sessionId, 4)
  emit(processor, 'assistant/message', { usage: { inputTokens: 4 } })
  emit(processor, 'turn/end', {})
  const report = await processor.usageReport()
  checkMoney('实时帧与最终消息同时带用量只计算一次', report.budget.daily.spent, 12)
  check('新回合结束刷新拦截判定', report.budget.blocked, true)
}

// E5 同一会话的历史和实时事件可以重叠，按持久序号去重。历史读失败也不能冲掉已读基数。
{
  const sessionId = 'session-usage'
  const time = Date.now()
  const header = (seq, model) => ({ type: 'request/header', seq, time, data: { header: { config: { provider: 'p', model } } } })
  const message = (seq, inputTokens) => ({ type: 'assistant/message', seq, time, data: { usage: { inputTokens } } })
  const events = [header(1, 'one'), message(2, 90)]
  const sessions = [{ sessionId, updatedAt: time }]
  let unavailable = false
  let hasMore = false
  const config = makeConfig({ ...PRICES, dailyBudget: 100, monthlyBudget: 100, onExceed: 'block' })
  const harness = { client: () => ({
    async rpc(method) {
      if (method === 'session.list') return { items: sessions }
      if (method === 'session.create') return { sessionId }
      if (method === 'session.history') {
        if (unavailable) throw new Error('模拟历史暂时不可用')
        return { hasMore, events: events.map(event => ({ event })) }
      }
      return {}
    },
  }) }
  const processor = new RemoteCommandProcessor(harness, config)
  const emit = event => processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'test', method: 'session/event', payload: { sessionId, event },
  })
  const refresh = () => { processor.invalidateUsageReport(); return processor.usageReport() }
  const base = await refresh()
  check('E5 历史基数 90', base.tokens.input, 90)
  check('E5 历史完整时不标部分统计', base.partial, false)
  emit(header(3, 'two'))
  emit(message(4, 10))
  const combined = await processor.usageReport()
  check('E5 90 历史 + 10 实时 = 100', combined.tokens.input, 100)
  checkMoney('E5 月度预算沿用同一统计', combined.budget.monthly.spent, 100)
  check('E5 合计达到日限额后闸门拦截', combined.budget.blocked, true)
  check('E5 旧模型与新模型分别累计', combined.byModel.map(m => [m.model, m.input, m.calls]), [['one', 90, 1], ['two', 10, 1]])
  events.push(header(3, 'two'), message(4, 10))
  emit(message(4, 10))
  check('E5 重复实时包和重叠历史都不重复累计', (await refresh()).tokens.input, 100)
  unavailable = true
  const partial = await refresh()
  check('E5 历史暂不可用仍保留已知用量', partial.tokens.input, 100)
  check('E5 历史失败返回部分统计标记', partial.partial, true)
  unavailable = false
  events.splice(0, 2)
  hasMore = true
  const short = await refresh()
  check('E5 历史翻出最近一页仍保留基数', short.tokens.input, 100)
  check('E5 有未读历史时标明部分统计', short.partial, true)
  events.shift()
  const noHeader = await refresh()
  check('E5 翻页丢失模型头，同一序号不在未知模型重算', noHeader.tokens.input, 100)
  check('E5 月度金额不受截断历史重叠影响', noHeader.budget.monthly.spent, 100)
  sessions.length = 0
  const missing = await refresh()
  check('E5 本轮目录缺少已计费会话时保留同日下限', missing.tokens.input, 100)
  check('E5 目录不全时月度累计也保留', missing.budget.monthly.spent, 100)
  check('E5 目录不全时明确标部分统计', missing.partial, true)
  sessions.push({ sessionId, updatedAt: time })
  const another = new RemoteCommandProcessor(harness, config)
  await another.handleText('telegram', '42', '任务 示例')
  check('E5 机器人用量显示部分统计', (await another.handleText('telegram', '42', '用量')).includes('部分统计'), true)
}

// E5 旧记录可能没有序号，或只提供用量块。至少保留已经读取的下限。
{
  const sessionId = 'legacy'
  const time = Date.now()
  const events = [
    { event: { type: 'request/header', time, data: { header: { config: { provider: 'p', model: 'm' } } } } },
    { event: { type: 'assistant/message', time, data: { usage: { inputTokens: 90 } } } },
  ]
  const harness = { client: () => ({
    async rpc(method) {
      if (method === 'session.list') return { items: [{ sessionId, updatedAt: time }] }
      return { events, hasMore: false }
    },
  }) }
  const processor = new RemoteCommandProcessor(harness)
  const first = await processor.usageReport()
  check('E5 旧记录缺序号标部分统计', first.partial, true)
  check('E5 无序号历史仍能读取', first.tokens.input, 90)
  feedTokens(processor, sessionId, 10)
  check('E5 无序号历史与新帧保留累计', (await processor.usageReport()).tokens.input, 100)
  processor.invalidateUsageReport()
  check('E5 无序号历史再次读取不双算', (await processor.usageReport()).tokens.input, 100)
}

// E5 先收到实时消息再读历史，同一请求的流式帧与定稿、每日与每月查询各自只记一次。
{
  const sessionId = 'session-history'
  const time = Date.now()
  const data = { usage: { inputTokens: 10, outputTokens: 3, cacheReadTokens: 2 } }
  const stream = { type: 'assistant/chunk', time, data: { chunk: { type: 'usage', ...data } } }
  const header = { type: 'request/header', seq: 3, time, data: { header: { config: { provider: 'p', model: 'm' } } } }
  const final = { type: 'assistant/message', seq: 4, time, data }
  const events = [
    { ...header, seq: 1 },
    { type: 'assistant/message', seq: 2, time, data: { usage: { inputTokens: 90 } } },
    header, stream, final,
  ]
  const harness = { client: () => ({
    async rpc(method) {
      if (method === 'session.list') return { items: [{ sessionId, updatedAt: time }] }
      return { events: events.map(event => ({ event })), hasMore: false }
    },
  }) }
  const processor = new RemoteCommandProcessor(harness, makeConfig({ ...PRICES, monthlyBudget: 500 }))
  for (const event of [header, stream, final]) {
    processor.handleInteractionFrame({ type: 'server-request', rpcId: 'r', method: 'session/event', payload: { sessionId, event } })
  }
  const report = await processor.usageReport()
  check('E5 先实时再历史，流式与定稿不双算', report.tokens, { input: 100, output: 3, cache: 2, total: 105 })
  check('E5 请求头重叠不重复计次', report.byModel[0]?.calls, 2)
  checkMoney('E5 月度统计没有重复累加', report.budget.monthly.spent, 105)
}

// E5 临时帧有自己的 attemptId/index。两个回合用量完全相同，也不能据此合并。
{
  const sessionId = 'equal-usage'
  const time = Date.now()
  const data = { usage: { inputTokens: 10 } }
  const header = { type: 'request/header', seq: 1, time, data: { header: { config: { provider: 'p', model: 'm' } } } }
  const message = (seq, turn) => ({ type: 'assistant/message', seq, time, data: { ...data, turn, step: 1 } })
  /** @type {Array<{type: string, seq: number, time: number, data: Record<string, unknown>}>} */
  const events = [header, message(2, 1)]
  const processor = new RemoteCommandProcessor({ client: () => ({
    async rpc(method) {
      if (method === 'session.list') return { items: [{ sessionId, updatedAt: time }] }
      return { events, hasMore: false }
    },
  }) })
  const emit = event => processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'test', method: 'session/event', payload: { sessionId, event },
  })
  const refresh = () => { processor.invalidateUsageReport(); return processor.usageReport() }
  emit(header)
  emit({ type: 'step/start', seq: 3, time, data: { turn: 2, step: 1 } })
  const stream = { type: 'assistant/chunk', time, data: { attemptId: 'second', index: 7, chunk: { type: 'usage', ...data } } }
  emit(stream)
  const pending = await refresh()
  check('E5 相同用量的旧定稿不能吞掉新回合的流式用量', pending.tokens.input, 20)
  check('E5 暂无持久定稿时标注部分统计', pending.partial, true)
  emit(stream)
  check('E5 同一临时帧重复到达只计算一次', (await refresh()).tokens.input, 20)
  events.push(message(4, 2))
  check('E5 历史先拿到定稿也不重复计算临时帧', (await refresh()).tokens.input, 20)
  emit(message(4, 2))
  emit(stream)
  check('E5 迟到的实时定稿和已结算临时帧也不重复计费', (await refresh()).tokens.input, 20)
  check('E5 已拿到完整定稿后解除临时标记', (await refresh()).partial, false)
  events.push({ type: 'assistant/message', seq: 5, time, data: { turn: 3, step: 1 } })
  check('E5 供应商未提供用量时明确标注部分统计', (await refresh()).partial, true)
}

// E5 每轮有固定回读上限，超出上限的会话保留已知基数并标注部分统计。
{
  const time = Date.now()
  const sessions = Array.from({ length: 12 }, (_, i) => ({ sessionId: 's-' + i, updatedAt: time }))
  const calls = []
  const harness = { client: () => ({
    async rpc(method, args) {
      if (method === 'session.list') return { items: sessions }
      calls.push(args)
      return { events: [
        { type: 'request/header', seq: 1, time, data: { header: { config: { provider: 'p', model: 'm' } } } },
        { type: 'assistant/message', seq: 2, time, data: { usage: { inputTokens: 1 } } },
      ], hasMore: false }
    },
  }) }
  const processor = new RemoteCommandProcessor(harness, makeConfig({ ...PRICES, monthlyBudget: 500 }))
  check('E5 在回读范围内可完整统计', (await processor.usageReport()).tokens.input, 12)
  sessions.unshift({ sessionId: 'new', updatedAt: time })
  calls.length = 0
  processor.invalidateUsageReport()
  const report = await processor.usageReport()
  check('E5 每轮最多读 12 个会话，每会话最多 20 条消息', [calls.length, calls.every(args => args.maxMessages === 20)], [12, true])
  check('E5 会话移出查询范围不丢历史用量', report.tokens.input, 13)
  check('E5 覆盖不全时日月窗口分别提示', [report.partial, report.budget.monthly.partial], [true, true])
}

if (failures > 0) {
  console.error(`\n${failures} 项失败`)
  process.exit(1)
}
console.log('\n全部通过 ✓')
