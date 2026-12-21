/**
 * 审批/提问应答流集成测试(用假 harness,无需 Electron)。
 * 覆盖:审批帧 → 推送通知 → 回复提示 → 「允许/拒绝」应答 → respond 载荷;
 *       提问帧 → 选择题分步回答 → 全部答完提交。
 * 用法:node scripts/approval-flow-test.mjs
 */

import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { RemoteCommandProcessor } = require('../dist/main/remote-commands.js')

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

function makeHarness(log) {
  const sessions = []
  return {
    client() {
      return {
        async rpc(method, payload) {
          log.push(['rpc', method, payload])
          if (method === 'workspace.list') {
            return { items: [{ workspaceId: 'w1', title: 'ws1', path: 'D:/x' }] }
          }
          if (method === 'session.list') return { items: sessions }
          if (method === 'session.create') {
            const session = { sessionId: `session-test-${sessions.length + 1}` }
            sessions.push(session)
            return session
          }
          return {}
        },
        async respond(rpcId, result) {
          log.push(['respond', rpcId, result])
          return { accepted: true }
        },
      }
    },
  }
}

// ---- 审批流 ----
{
  const log = []
  const pushes = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  processor.setPush((channel, userId, text, meta) => pushes.push([channel, userId, text, meta]))

  const entered = await processor.handleText('telegram', '42', '进入 ws1')
  check('进入工作区', entered.startsWith('已进入工作区'), true)

  // 低风险审批(read_file):聊天内一键应答。
  processor.handleInteractionFrame({
    type: 'server-request',
    rpcId: 'r1',
    method: 'approval/requested',
    payload: { sessionId: 'session-test-1', approvalId: 'a1', toolName: 'read_file', reason: '读取 src/a.ts' },
  })
  check('审批帧推送通知', pushes.length, 1)
  check('通知含工具名', pushes[0][2].includes('read_file'), true)
  check('通知含原因', pushes[0][2].includes('读取 src/a.ts'), true)

  const statusReply = await processor.handleText('telegram', '42', '状态')
  check('回复附加待审批提示', statusReply.includes('待审批'), true)

  // 其他用户不能应答
  const otherReply = await processor.handleText('telegram', '99', '允许')
  check('非发起者无待审批', otherReply, '当前没有待审批项。收到审批通知后回复「允许」或「拒绝」即可。')

  const allowReply = await processor.handleText('telegram', '42', '允许')
  check('允许回复', allowReply.startsWith('✓ 已允许:read_file'), true)
  const respondCall = log.find(([kind]) => kind === 'respond')
  check('respond 载荷', respondCall[1], 'r1')
  check('approval 值', respondCall[2], { ok: true, value: { sessionId: 'session-test-1', approvalId: 'a1', outcome: 'allowed-once' } })
  const statusReply2 = await processor.handleText('telegram', '42', '状态')
  check('应答后无待审批提示', statusReply2.includes('待审批'), false)

  // 低风险拒绝流
  processor.handleInteractionFrame({
    type: 'server-request',
    rpcId: 'r2',
    method: 'approval/requested',
    payload: { sessionId: 'session-test-1', approvalId: 'a2', toolName: 'glob', reason: '查找文件' },
  })
  const rejectReply = await processor.handleText('telegram', '42', '拒绝 session-test-1')
  check('拒绝回复', rejectReply.startsWith('✗ 已拒绝:glob'), true)
  const rejectCall = log.filter(([kind]) => kind === 'respond').pop()
  check('reject 载荷', rejectCall[2], { ok: true, value: { sessionId: 'session-test-1', approvalId: 'a2', outcome: 'rejected' } })

  // 高风险审批(write_file):转桌面端,聊天侧「允许」无效、不提供应答按钮。
  pushes.length = 0
  processor.handleInteractionFrame({
    type: 'server-request',
    rpcId: 'r3',
    method: 'approval/requested',
    payload: { sessionId: 'session-test-1', approvalId: 'a3', toolName: 'write_file', reason: '写入 src/a.ts' },
  })
  check('高风险-转桌面端提示', pushes.length === 1 && pushes[0][2].includes('已转交桌面端确认'), true)
  check('高风险-无应答按钮', pushes[0][3] === undefined, true)
  const denyHigh = await processor.handleText('telegram', '42', '允许 session-test-1')
  check('高风险-聊天允许无效', denyHigh.includes('高风险'), true)

  // 应答被拒(回执 accepted:false):harness 拒绝时应把真实原因带回给用户,
  // 而不是让「允许」看起来生效了。先进入工作区确立会话属主,归属校验才放行。
  const log2 = []
  const p2 = new RemoteCommandProcessor(makeHarness(log2))
  p2.handleInteractionFrame({
    type: 'server-request',
    rpcId: 'r-rej',
    method: 'approval/requested',
    payload: { sessionId: 'session-rejected', approvalId: 'a-rej', toolName: 'read_file', reason: '读取文件' },
  })
  const p2Owner = await p2.handleText('telegram', '42', '进入 ws1')
  check('回执被拒-先确立会话属主', p2Owner.startsWith('已进入工作区'), true)
  const rejected = await p2.handleText('telegram', '42', '允许 session-rejected')
  check('回执被拒-不谎报成功', rejected.includes('已允许') || rejected.includes('✓'), false)
  check('回执被拒-给出可读回复', rejected.length > 0, true)
}

// ---- 提问流 ----
{
  const log = []
  const pushes = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  processor.setPush((channel, userId, text) => pushes.push([channel, userId, text]))
  await processor.handleText('telegram', '42', '进入 ws1')

  processor.handleInteractionFrame({
    type: 'server-request',
    rpcId: 'q1',
    method: 'question/requested',
    payload: {
      sessionId: 'session-test-1',
      questions: [
        { id: 'qq1', question: '是否继续?', options: [{ label: '是' }, { label: '否' }] },
        { id: 'qq2', question: '选择目标', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] },
      ],
    },
  })
  check('提问帧推送通知', pushes.length, 1)
  check('通知含选项', pushes[0][2].includes('(1) 是'), true)
  check('通知含多选标记', pushes[0][2].includes('多选'), true)

  const r1 = await processor.handleText('telegram', '42', '选 2')
  check('部分回答提示', r1.includes('1/2'), true)

  const r2 = await processor.handleText('telegram', '42', '#2 选 1 自定义:补充说明')
  check('提交完成提示', r2.startsWith('✓ 已回答 2 个问题'), true)
  const respondCall = log.find(([kind]) => kind === 'respond')
  check('question rpcId', respondCall[1], 'q1')
  check('question 值', respondCall[2], {
    ok: true,
    value: {
      sessionId: 'session-test-1',
      answer: {
        answers: [
          { id: 'qq1', selected: ['否'] },
          { id: 'qq2', selected: ['A'], custom: '补充说明' },
        ],
      },
    },
  })
}

// ---- 纯对话(无工作区) ----
{
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  const entered = await processor.handleText('telegram', '7', '进入')
  check('裸进入-纯对话', entered.startsWith('已进入对话模式 ✓(纯对话'), true)
  // 0.6.0 起:纯对话会话自动落到「机器人对话」目录(带默认 cwd),不再是无参 {};只断言「不含用户指定的工作区/目录」。
  const createCall = log.find(([kind, method]) => kind === 'rpc' && method === 'session.create')
  check('裸进入-无工作区参数', createCall !== undefined && createCall[2].workspaceId === undefined && (createCall[2].cwd === undefined || String(createCall[2].cwd).includes('机器人对话')), true)
  const reply = await processor.handleText('telegram', '7', '你好')
  check('纯对话发消息-静默', reply, '')
}

// ---- 默认对话模式(autoChat) ----
{
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  processor.setAutoChat('telegram', true)
  const first = await processor.handleText('telegram', '8', '你好呀')
  check('autoChat-自动进入纯对话', first.includes('已进入对话模式'), true)
  check('autoChat-首条仅进入提示', first.includes('✓ 已发送'), false)
  const second = await processor.handleText('telegram', '8', '再聊一句')
  check('autoChat-复用会话不重复进入', second.includes('已进入对话模式'), false)
  check('autoChat-第二句静默', second, '')
  // 指令仍优先于对话
  const cmd = await processor.handleText('telegram', '8', '状态')
  check('autoChat-指令优先', cmd.includes('harness:'), true)
  // 退出后再次发消息会新建对话
  await processor.handleText('telegram', '8', '退出')
  const after = await processor.handleText('telegram', '8', '又来了')
  check('autoChat-退出后可重新进入', after.includes('已进入对话模式'), true)
}

// ---- 主动汇报(任务完成/失败) ----
{
  const pushes = []
  const processor = new RemoteCommandProcessor(makeHarness([]))
  processor.setPush((channel, userId, text) => pushes.push([channel, userId, text]))
  await processor.handleText('telegram', '42', '任务 干活', undefined)
  pushes.length = 0
  // 未开启汇报:不推送
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-t1', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'ok' } } } },
  })
  check('汇报-默认关闭不推送', pushes.length, 0)
  processor.setReport('telegram', true)
  // 前一任务已收尾，新的完成或失败事件需要有对应的新任务。
  await processor.handleText('telegram', '42', '任务 第二个', undefined)
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-t2', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'ok' } } } },
  })
  check('汇报-完成推送', pushes.length, 1)
  check('汇报-完成文本', pushes[0][2].includes('任务完成'), true)
  // 失败
  pushes.length = 0
  await processor.handleText('telegram', '42', '任务 第三个', undefined)
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-t3', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'error', error: { message: '磁盘满了' } } } } },
  })
  check('汇报-失败推送', pushes.length, 1)
  check('汇报-失败文本', pushes[0][2].includes('任务失败') && pushes[0][2].includes('磁盘满了'), true)
  // 非 turn/end 不推送
  pushes.length = 0
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-t4', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'assistant/message', data: {} } },
  })
  check('汇报-其他事件不推送', pushes.length, 0)
}

// ---- 群场景:只聊天,不执行任务指令(群里发「任务」不再启动任务) ----
{
  const pushes = []
  const processor = new RemoteCommandProcessor(makeHarness([]))
  processor.setPush((channel, userId, text, meta, target) => pushes.push([channel, userId, text, meta, target]))
  processor.setReport('qq', true)
  // 群里发「任务」(带群推送目标)→ 只聊天,不启动任务,返回安全提醒。
  const entered = await processor.handleText('qq', 'member-openid-1', '任务 写首诗', { scope: 'group', targetId: 'GROUP_OPENID_9' })
  check('群-任务不启动', entered.includes('任务已启动'), false)
  check('群-任务返回安全提醒', entered.includes('安全提醒'), true)
  // 群里没有任务 → turn/end 不推「任务完成」。
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-g1', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'ok' } } } },
  })
  check('群-无任务汇报不推送', pushes.length, 0)
  // 审批(低风险 read_file)→ 推送目标同样是群,带 meta 按钮。
  pushes.length = 0
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-g2', method: 'approval/requested',
    payload: { sessionId: 'session-test-1', approvalId: 'ga1', toolName: 'read_file', reason: '读文件' },
  })
  check('群-审批推送目标', pushes.length === 1 && pushes[0][3] !== undefined && pushes[0][4].targetId === 'GROUP_OPENID_9', true)
  // 私聊对照:无 pushTarget → 回调 target 为 undefined
  pushes.length = 0
  const pv = new RemoteCommandProcessor(makeHarness([]))
  pv.setPush((channel, userId, text, meta, target) => pushes.push([channel, userId, text, meta, target]))
  pv.setReport('qq', true)
  await pv.handleText('qq', 'private-openid-2', '任务 再来一首', undefined)
  pv.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-g3', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'ok' } } } },
  })
  check('私聊-无显式目标', pushes.length === 1 && pushes[0][4] === undefined, true)
}

// ---- 汇报去重:同一会话多轮 turn/end 只推一次 ----
{
  const pushes = []
  const processor = new RemoteCommandProcessor(makeHarness([]))
  processor.setPush((channel, userId, text) => pushes.push([channel, userId, text]))
  processor.setReport('qq', true)
  await processor.handleText('qq', 'u-dedupe', '任务 干活', undefined)
  const frame = (rpcId, reason) => ({
    type: 'server-request', rpcId, method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason } } },
  })
  processor.handleInteractionFrame(frame('r-d1', { kind: 'ok' }))
  processor.handleInteractionFrame(frame('r-d2', { kind: 'ok' }))
  processor.handleInteractionFrame(frame('r-d3', { kind: 'ok' }))
  check('汇报-三轮只推一次', pushes.length, 1)
  // 同一描述的新任务可独立失败，重复的结束帧仍然只汇报一次。
  pushes.length = 0
  await processor.handleText('qq', 'u-dedupe', '任务 干活', undefined)
  processor.handleInteractionFrame(frame('r-d4', { kind: 'error', error: { message: 'boom' } }))
  processor.handleInteractionFrame(frame('r-d5', { kind: 'error', error: { message: 'boom' } }))
  check('汇报-失败两次只推一次', pushes.length, 1)
  check('汇报-失败文本', pushes[0][2].includes('任务失败'), true)
}

// ---- 提问按钮应答(单选单问题) ----
{
  const log = []
  const pushes = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  processor.setPush((channel, userId, text, meta) => pushes.push([channel, userId, text, meta]))
  await processor.handleText('telegram', '42', '进入 ws1')
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'q-b1', method: 'question/requested',
    payload: {
      sessionId: 'session-test-1',
      questions: [{ id: 'color', question: '喜欢什么颜色?', options: [{ label: '蓝' }, { label: '绿' }] }],
    },
  })
  check('提问按钮-推送带 meta', pushes.length === 1 && pushes[0][3] !== undefined && pushes[0][3].kind === 'question', true)
  check('提问按钮-选项数组', pushes[0][3].question.options.join(','), '蓝,绿')
  const result = await processor.respondQuestion('telegram', '42', 'session-test-1', 'color', 1)
  check('提问按钮-应答结果', result.startsWith('✓ 已选择:绿'), true)
  const respondCall = log.find(([kind]) => kind === 'respond')
  check('提问按钮-提交载荷', JSON.stringify(respondCall[2]), JSON.stringify({ ok: true, value: { sessionId: 'session-test-1', answer: { answers: [{ id: 'color', selected: ['绿'] }] } } }))
  // 多选问题不生成按钮 meta
  pushes.length = 0
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'q-b2', method: 'question/requested',
    payload: {
      sessionId: 'session-test-1',
      questions: [{ id: 'multi', question: '多选?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] }],
    },
  })
  check('提问按钮-多选无 meta', pushes.length === 1 && pushes[0][3] === undefined, true)
}

// ---- 任务操作按钮(停止/进展/打开) ----
{
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  await processor.handleText('telegram', '42', '任务 干活', undefined)
  const r1 = await processor.handleButtonAction('telegram', '42', 'session-test-1', 'progress')
  check('操作按钮-进展', r1.includes('最新输出') || r1.includes('会话'), true)
  const r2 = await processor.handleButtonAction('telegram', '42', 'session-test-1', 'stop')
  check('操作按钮-停止', r2.includes('已请求停止'), true)
  const r3 = await processor.handleButtonAction('telegram', '42', 'session-test-1', 'open')
  check('操作按钮-打开', r3.includes('会话'), true)
  // 非发起者无权
  const r4 = await processor.handleButtonAction('telegram', '99', 'session-test-1', 'stop')
  check('操作按钮-非发起者拒绝', r4.includes('无权'), true)
}

// ---- 会话归属:文本指令(停止/打开/进展/导出/恢复)只允许发起者操作 ----
{
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  await processor.handleText('telegram', '42', '任务 干活', undefined)
  const stop = await processor.handleText('telegram', '99', '停止 session-test-1', undefined)
  check('文本停止-非发起者拒绝', stop.includes('无权'), true)
  const open = await processor.handleText('telegram', '99', '打开 session-test-1', undefined)
  check('文本打开-非发起者拒绝', open.includes('无权'), true)
  const progress = await processor.handleText('telegram', '99', '进展 session-test-1', undefined)
  check('文本进展-非发起者拒绝', progress.includes('无权'), true)
  const exp = await processor.handleText('telegram', '99', '导出 session-test-1', undefined)
  check('文本导出-非发起者拒绝', exp.includes('无权'), true)
  const restore = await processor.handleText('telegram', '99', '恢复 session-test-1', undefined)
  check('文本恢复-非发起者拒绝', restore.includes('无权'), true)
  // 发起者可正常操作
  const stop2 = await processor.handleText('telegram', '42', '停止 session-test-1', undefined)
  check('文本停止-发起者可用', stop2.includes('已请求停止'), true)
}

// ---- 提示词注入(任务=助手,对话=朋友)与对话会话持久化 ----
{
  // 假 config:记录 chatSessions 更新
  const stored = {}
  const fakeConfig = {
    get: () => ({ bot: { taskPrompt: '助手提示', chatPrompt: '朋友提示' }, chatSessions: stored }),
    update: (key, value) => { if (key === 'chatSessions') { Object.keys(stored).forEach((k) => delete stored[k]); Object.assign(stored, value) } return undefined },
  }
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log), fakeConfig)
  // 对话模式消息应注入朋友提示词
  await processor.handleText('telegram', '42', '进入', undefined)
  await processor.handleText('telegram', '42', '今天天气如何', undefined)
  const chatPrompt = log.find(([kind, m, p]) => kind === 'rpc' && m === 'session.prompt')
  check('对话注入朋友提示词', chatPrompt[2].content[0].text.includes('朋友提示'), true)
  // 任务模式不再叠加「助手提示」角色壳:透传原文(harness 自带系统提示词)。
  log.length = 0
  await processor.handleText('telegram', '42', '任务 写报告', undefined)
  const taskPrompt = log.find(([kind, m, p]) => kind === 'rpc' && m === 'session.prompt')
  check('纯对话和任务使用独立会话', taskPrompt[2].sessionId !== chatPrompt[2].sessionId, true)
  check('任务模式透传原文，不附加助手提示或工作区记忆', taskPrompt[2].content[0].text, '写报告')
  // 对话会话持久化:新实例恢复同一会话
  const processor2 = new RemoteCommandProcessor(makeHarness([]), fakeConfig)
  const reply2 = await processor2.handleText('telegram', '42', '继续聊', undefined)
  check('持久化-恢复对话会话', reply2, '')
  // 对话会话的 turn/end 不推送"任务完成"汇报
  const pushes3 = []
  const processor3 = new RemoteCommandProcessor(makeHarness([]))
  processor3.setPush((channel, userId, text) => pushes3.push([channel, userId, text]))
  processor3.setReport('telegram', true)
  await processor3.handleText('telegram', '42', '进入', undefined)
  processor3.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-chat1', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'ok' } } } },
  })
  check('对话回合不推完成汇报', pushes3.length, 0)
  // 对话回复推送:发消息后回合结束,推 agent 回复文本
  const log4 = []
  const pushes4 = []
  const processor4 = new RemoteCommandProcessor({
    client: () => ({
      async rpc(method, payload) {
        log4.push([method, payload])
        if (method === 'session.create') return { sessionId: 'session-test-1' }
        if (method === 'session.history') {
          return { events: [{ event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '你好呀朋友!' }] } } } }] }
        }
        return {}
      },
      async respond() { return { accepted: true } },
    }),
  })
  processor4.setPush((channel, userId, text) => pushes4.push([channel, userId, text]))
  await processor4.handleText('telegram', '42', '进入', undefined)
  await processor4.handleText('telegram', '42', '在吗', undefined)
  processor4.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-chat2', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'ok' } } } },
  })
  // 回复推送是异步的(session.history 后 push)
  await new Promise((resolve) => setTimeout(resolve, 50))
  check('对话回复推送', pushes4.length === 1 && pushes4[0][2].includes('你好呀朋友'), true)
}

// ---- 对话流式输出(QQ 私聊:c2c + sink → chunk 实时,回合结束 onEnd) ----
{
  const deltas = []
  const ends = []
  const processor = new RemoteCommandProcessor(makeHarness([]))
  processor.setChatStream({
    onDelta: (channel, userId, delta, target) => deltas.push([channel, userId, delta, target && target.targetId]),
    onEnd: (channel, userId, target) => ends.push([channel, userId, target && target.targetId]),
  })
  await processor.handleText('qq', 'u-stream', '进入', { scope: 'c2c', targetId: 'OPENID_STREAM' })
  await processor.handleText('qq', 'u-stream', '讲个笑话', { scope: 'c2c', targetId: 'OPENID_STREAM' })
  const frame = (rpcId, event, sessionId = 'session-test-1') => ({
    type: 'server-request', rpcId, method: 'session/event',
    payload: { sessionId, event },
  })
  processor.handleInteractionFrame(frame('r-s1', { type: 'assistant/chunk', data: { chunk: { type: 'text-delta', text: '哈' } } }))
  processor.handleInteractionFrame(frame('r-s2', { type: 'assistant/chunk', data: { chunk: { type: 'text-delta', text: '哈' } } }))
  processor.handleInteractionFrame(frame('r-s3', { type: 'assistant/chunk', data: { chunk: { type: 'reasoning-delta', text: '思考' } } }))
  processor.handleInteractionFrame(frame('r-s4', { type: 'turn/end', data: { reason: { kind: 'ok' } } }))
  check('流式-增量实时下发', deltas.length === 2 && deltas[0][2] === '哈' && deltas[0][3] === 'OPENID_STREAM', true)
  check('流式-回合结束回调', ends.length === 1, true)
  // 群/无 sink:走整段缓冲推送
  const pushes = []
  const groupLog = []
  const p2 = new RemoteCommandProcessor(makeHarness(groupLog))
  p2.setPush((channel, userId, text) => pushes.push([channel, userId, text]))
  await p2.handleText('qq', 'u-group', '进入', undefined)
  await p2.handleText('qq', 'u-group', '大家好', { scope: 'group', targetId: 'GROUP_X' })
  const groupId = groupLog.find(([, method]) => method === 'session.prompt')[2].sessionId
  check('群场景-独立于先前的私聊会话', groupId, 'session-test-2')
  p2.handleInteractionFrame(frame('r-s5', { type: 'assistant/chunk', data: { chunk: { type: 'text-delta', text: '大家好呀' } } }, groupId))
  p2.handleInteractionFrame(frame('r-s6', { type: 'turn/end', data: { reason: { kind: 'ok' } } }, groupId))
  check('群场景-整段缓冲推送', pushes.length === 1 && pushes[0][2].includes('大家好呀'), true)
}

// ---- 模型切换命令 ----
{
  const log = []
  const processor = new RemoteCommandProcessor({
    client: () => ({
      async rpc(method, payload) {
        log.push([method, payload])
        if (method === 'session.create') return { sessionId: 'session-test-1' }
        if (method === 'llm.models') {
          return { groups: [{ id: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', name: 'DeepSeek-V4-Flash' }] }, { id: 'gpt', models: [{ id: 'gpt-5.6' }] }] }
        }
        return {}
      },
      async respond() { return { accepted: true } },
    }),
  })
  await processor.handleText('telegram', '42', '进入', undefined)
  const r1 = await processor.handleText('telegram', '42', '模型 deepseek', undefined)
  check('模型切换-前缀匹配', r1.includes('deepseek-v4-flash'), true)
  check('模型切换-调用 selectModel', log.some(([m, p]) => m === 'session.selectModel' && p.provider === 'deepseek-official' && p.model === 'deepseek-v4-flash'), true)
  const r2 = await processor.handleText('telegram', '42', '模型 不存在模型', undefined)
  check('模型切换-未找到', r2.includes('未找到模型'), true)
  const r3 = await processor.handleText('telegram', '7', '模型 deepseek', undefined)
  check('模型切换-需对话模式', r3.includes('先发「进入」'), true)
}

// ---- 定时任务:添加/触发/取消 ----
{
  const stored = { scheduledTasks: [] }
  const fakeConfig = {
    get: () => ({ bot: { taskPrompt: '助手', chatPrompt: '朋友' }, chatSessions: {}, scheduledTasks: stored.scheduledTasks }),
    update: (key, value) => { if (key === 'scheduledTasks') stored.scheduledTasks = value },
  }
  const pushes = []
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log), fakeConfig)
  processor.setPush((channel, userId, text) => pushes.push([channel, userId, text]))
  // 添加
  const added = await processor.handleText('telegram', '42', '定时 1分钟 检查更新', undefined)
  check('定时-添加成功', added.includes('定时任务已添加'), true)
  check('定时-持久化', stored.scheduledTasks.length, 1)
  // 触发(把 nextAt 改到过去)
  stored.scheduledTasks[0].nextAt = Date.now() - 1000
  await processor.tickScheduled()
  check('定时-触发通知', pushes.some((p) => p[2].includes('定时任务已触发')), true)
  check('定时-触发后执行任务', log.some(([k, m]) => k === 'rpc' && m === 'session.prompt'), true)
  check('定时-一次性任务已删除', stored.scheduledTasks.length, 0)
  // 每日任务保留并顺延
  await processor.handleText('telegram', '42', '定时 每天23:59 打卡', undefined)
  stored.scheduledTasks[0].nextAt = Date.now() - 1000
  await processor.tickScheduled()
  check('定时-每日任务保留', stored.scheduledTasks.length, 1)
  check('定时-每日顺延', stored.scheduledTasks[0].nextAt > Date.now(), true)
  // 列表/取消
  const list = await processor.handleText('telegram', '42', '定时列表', undefined)
  check('定时-列表', list.includes('每天 23:59'), true)
  const removed = await processor.handleText('telegram', '42', '取消定时 1', undefined)
  check('定时-取消', removed.includes('已取消'), true)
  check('定时-取消后空', stored.scheduledTasks.length, 0)
}

// ---- 目录浏览:白名单校验 ----
{
  const tempDir = require('node:fs').mkdtempSync(require('node:os').tmpdir() + '/dsh-ls-')
  require('node:fs').writeFileSync(tempDir + '/hello.txt', '你好')
  const processor = new RemoteCommandProcessor({
    client: () => ({
      async rpc(method) {
        if (method === 'workspace.list') return { items: [{ path: tempDir }] }
        return {}
      },
      async respond() { return { accepted: true } },
    }),
  })
  const ls = await processor.handleText('telegram', '42', '目录 ' + tempDir, undefined)
  check('目录-列出', ls.includes('hello.txt'), true)
  const cat = await processor.handleText('telegram', '42', '文件 ' + tempDir + '/hello.txt', undefined)
  check('文件-内容', cat.includes('你好'), true)
  const denied = await processor.handleText('telegram', '42', '目录 C:/Windows/System32', undefined)
  check('目录-白名单外拒绝', denied.includes('已拒绝访问'), true)
  require('node:fs').rmSync(tempDir, { recursive: true, force: true })
}

// ---- cwd 白名单:任务/进入带越权目录被拒绝,不产生 session.create ----
{
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log))
  const runReply = await processor.handleText('telegram', '42', '任务 目录:C:/Windows 系统', undefined)
  check('任务-越权目录拒绝', runReply.includes('已拒绝访问') || runReply.includes('不存在'), true)
  check('任务-越权目录不创建会话', log.some(([kind, method]) => kind === 'rpc' && method === 'session.create'), false)
  const enterReply = await processor.handleText('telegram', '42', '进入 C:/Windows', undefined)
  check('进入-越权目录拒绝', enterReply.includes('已拒绝访问') || enterReply.includes('不存在'), true)
  check('进入-越权目录不创建会话', log.some(([kind, method]) => kind === 'rpc' && method === 'session.create'), false)
}

// ---- 会话导出 + 用量 + TRANSPORT 自动重试 ----
{
  const log = []
  const pushes = []
  const processor = new RemoteCommandProcessor({
    client: () => ({
      async rpc(method, payload) {
        log.push([method, payload])
        if (method === 'session.create') return { sessionId: 'session-test-1' }
        if (method === 'session.history' && payload && payload.sessionId === 'session-test-1') {
          return { events: [
            { event: { type: 'user/message', data: { message: { content: [{ type: 'text', text: '你好' }] } } } },
            { event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '嗨!' }] } } } },
          ] }
        }
        if (method === 'session.list') {
          return { items: [{ sessionId: 'session-test-1', updatedAt: Date.now(), projections: { values: { sessionStats: { turns: 3, llmMs: 120000 } } } }] }
        }
        return {}
      },
      async respond() { return { accepted: true } },
    }),
  })
  processor.setPush((channel, userId, text) => pushes.push([channel, userId, text]))
  processor.setReport('telegram', true)
  await processor.handleText('telegram', '42', '任务 干活', undefined)
  // TRANSPORT 失败 → 自动重试(同会话再次 prompt)
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-tr', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'error', code: 'TRANSPORT', error: { message: 'Stream ended without finish_reason' } } } } },
  })
  check('重试-推送提示', pushes.some((p) => p[2].includes('自动重试')), true)
  check('重试-再次 prompt', log.filter(([m]) => m === 'session.prompt').length, 2)
  // 第二次 TRANSPORT 不再重试(限一次),失败汇报附排查提示
  pushes.length = 0
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-tr2', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'turn/end', data: { reason: { kind: 'error', code: 'TRANSPORT', error: { message: 'x' } } } } },
  })
  check('重试-只重试一次', pushes.some((p) => p[2].includes('自动重试')), false)
  check('重试-失败汇报', pushes.some((p) => p[2].startsWith('❌ 任务失败')), true)
  check('重试-排查提示', pushes.some((p) => p[2].includes('🔧') && p[2].includes('read_timeout')), true)
  // 导出
  const exported = await processor.exportSession('session-test-1')
  check('导出-markdown 含消息', exported.markdown.includes('你好') && exported.markdown.includes('嗨!'), true)
  check('导出-条数', exported.count, 2)
  // 用量
  // 之前的断言已读过报告，在这里重新取样。
  processor.invalidateUsageReport()
  const usage = await processor.handleText('telegram', '42', '用量', undefined)
  check('用量-今日会话', usage.includes('今日会话:1 个'), true)
  check('用量-回合', usage.includes('回合'), true)
  // 用量结构化:模型分组 + 费用估算(request/header 记录模型,usage 事件累计 token)
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-um', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'request/header', data: { header: { config: { provider: 'deepseek', model: 'deepseek-v4-pro' } } } } },
  })
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-ut', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'assistant/chunk', data: { chunk: { type: 'usage', usage: { inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 100 } } } } },
  })
  // 同一会话中途切 Gemini:后续 usage 必须进入独立模型桶。
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-gm', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'request/header', data: { header: { config: { provider: 'google', model: 'gemini-3.6-flash' } } } } },
  })
  processor.handleInteractionFrame({
    type: 'server-request', rpcId: 'r-gu', method: 'session/event',
    payload: { sessionId: 'session-test-1', event: { type: 'assistant/chunk', data: { chunk: { type: 'usage', usage: { inputTokens: 500, outputTokens: 250, cacheReadTokens: 0 } } } } },
  })
  // 上面刚注入了新的 usage/模型事件 → 失效缓存后再取,断言才反映本次注入。
  processor.invalidateUsageReport()
  const report = await processor.usageReport()
  check('用量-模型分组', report.byModel.some((m) => m.provider === 'deepseek' && m.model === 'deepseek-v4-pro' && m.input === 1000 && m.output === 2000 && m.cache === 100 && m.calls === 1), true)
  check('用量-同会话切模型分开', report.byModel.some((m) => m.provider === 'google' && m.model === 'gemini-3.6-flash' && m.input === 500 && m.output === 250 && m.calls === 1), true)
  check('用量-费用估算', report.cost.total > 0, true)
  check('用量-倍率默认1', report.prices.multiplier, 1)
  check('用量-费用计算', report.cost.total, (1500 / 1e6 * 2 + 2250 / 1e6 * 8 + 100 / 1e6 * 0.5))
  processor.invalidateUsageReport()
  check('用量-文本含费用', (await processor.handleText('telegram', '42', '用量', undefined)).includes('💰'), true)
}

// ---- 角色扮演:设定 → 对话注入角色设定 → 清除 ----
{
  const stored = {}
  const fakeConfig = {
    get: () => ({ bot: { character: stored.character ?? '', chatPrompt: '朋友提示' }, chatSessions: stored }),
    update: (key, value) => { if (key === 'bot') { stored.character = value.character } return undefined },
  }
  const log = []
  const processor = new RemoteCommandProcessor(makeHarness(log), fakeConfig)
  // 设定角色
  const setReply = await processor.handleText('telegram', '42', '角色 你是温柔的英语老师', undefined)
  check('角色-设定回复', setReply.startsWith('🎭 角色已设定'), true)
  // 对话消息注入 [角色设定]
  await processor.handleText('telegram', '42', '进入', undefined)
  await processor.handleText('telegram', '42', '教我一句英语', undefined)
  const chatPrompt = log.find(([kind, m, p]) => kind === 'rpc' && m === 'session.prompt')
  check('角色-对话注入', chatPrompt[2].content[0].text.includes('[角色设定]\n你是温柔的英语老师'), true)
  check('角色-叠加模式设定', chatPrompt[2].content[0].text.includes('[模式设定]\n朋友提示'), true)
  // 任务模式不注入角色
  log.length = 0
  await processor.handleText('telegram', '42', '任务 写代码', undefined)
  const taskPrompt = log.find(([kind, m, p]) => kind === 'rpc' && m === 'session.prompt')
  check('角色-任务不注入', taskPrompt[2].content[0].text.includes('[角色设定]'), false)
  // 清除角色
  const clearReply = await processor.handleText('telegram', '42', '角色 无', undefined)
  check('角色-清除回复', clearReply.includes('已清除角色设定'), true)
  log.length = 0
  await processor.handleText('telegram', '42', '接着聊', undefined)
  const chatPrompt2 = log.find(([kind, m, p]) => kind === 'rpc' && m === 'session.prompt')
  check('角色-清除后不注入', chatPrompt2[2].content[0].text.includes('[角色设定]'), false)
}

console.log(failures === 0 ? '\n全部通过 ✓' : `\n${failures} 个失败 ✗`)
process.exit(failures === 0 ? 0 : 1)
