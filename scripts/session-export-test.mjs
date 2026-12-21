/** 仿照 rc.4 session/events 的倒查契约，校验页边界、乱序、重叠和中途失败。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { RemoteCommandProcessor } = require('../dist/main/remote-commands.js')
const id = 'session-fixture'
const entry = (seq, text = 'item_' + seq) => ({
  event: { seq, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } },
})
const create = history => new RemoteCommandProcessor({ client: () => ({
  async rpc(method, payload, timeout) {
    assert.equal(method, 'session.history')
    assert.equal(payload.sessionId, id)
    assert.equal(payload.maxMessages, 200)
    assert.ok(timeout > 0 && timeout <= 30000)
    return history(payload.beforeSeq)
  },
}) })
for (const size of [201, 0, 40, 41, 200, 301, 623]) {
  const events = Array.from({ length: size }, (_, i) => entry(i + 1))
  const calls = []
  const processor = create(beforeSeq => {
    calls.push(beforeSeq)
    const older = events.filter(item => beforeSeq === undefined || item.event.seq < beforeSeq)
    return { events: older.slice(-200), hasMore: older.length > 200, cursor: size }
  })
  const output = await processor.exportSession(id)
  assert.equal(output.count, size, '必须导出所有文本，含第一条')
  assert.equal(output.truncated, false)
  assert.deepEqual(output.markdown.match(/item_\d+/g) ?? [], events.map(item => 'item_' + item.event.seq))
  assert.equal(calls.length, Math.max(1, Math.ceil(size / 200)))
  if (size === 201) assert.deepEqual(calls, [undefined, 2])
}
console.log('✓ 0、40、41、200、201、301、623 条消息逐项核对，无漏项或重复')

const overlap = await create(beforeSeq => beforeSeq === undefined
  ? { events: [entry(4), entry(3), entry(3)], hasMore: true }
  : { events: [entry(3), entry(1), entry(2)], hasMore: false }).exportSession(id)
assert.equal(overlap.truncated, false)
assert.deepEqual(overlap.markdown.match(/item_\d+/g), ['item_1', 'item_2', 'item_3', 'item_4'])
const filtered = await create(() => ({ events: [
  { event: { type: 'user/message', seq: 1, data: { source: { kind: 'system' }, content: [{ text: 'private' }] } } },
  { event: { type: 'assistant/message', seq: 2, data: { message: { content: [
    { type: 'thinking', text: 'private' }, { type: 'text', text: 'public' },
  ] } } } },
], hasMore: false })).exportSession(id)
assert.equal(filtered.count, 1)
assert.doesNotMatch(filtered.markdown, /private/)
assert.match(filtered.markdown, /public/)

for (const mode of ['failed', 'stalled', 'empty', 'limit']) {
  let calls = 0
  const processor = create(beforeSeq => {
    calls++
    if (beforeSeq === undefined) return { events: [entry(1000)], hasMore: true }
    if (mode === 'failed') throw new Error('private error')
    if (mode === 'empty') return { events: [], hasMore: true }
    return { events: [entry(mode === 'limit' ? beforeSeq - 1 : beforeSeq)], hasMore: true }
  })
  const output = await processor.exportSession(id)
  assert.equal(output.truncated, true, mode)
  assert.match(output.markdown.split('item_')[0], /导出不完整/)
  assert.doesNotMatch(output.markdown, /private error/)
  assert.ok(calls > 1 && calls <= 50)
  assert.equal(output.count, mode === 'limit' ? 50 : 1)
}
await assert.rejects(create(() => { throw new Error('unavailable') }).exportSession(id), /unavailable/)
assert.ok(!('backfillSessionTitles' in RemoteCommandProcessor.prototype), '不能批量修改普通无标题会话')
const large = await create(() => ({ events: [entry(1, 'A'.repeat(16 * 1024 * 1024)), entry(2)], hasMore: false })).exportSession(id)
assert.equal(large.truncated, true)
assert.equal(large.count, 1)
assert.match(large.markdown, /大小上限/)
assert.match(large.markdown, /item_2/)
console.log('✓ 分页重叠、隐藏上下文、首读失败、进度停滞和部分导出明确标注')
