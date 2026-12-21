/** rc.4 的实时帧与历史快照共享同一份用量。只保存本月的数字、模型和序号，不存消息正文。 */
import { evictOldest, isRecord } from './remote-util'

type Model = { provider: string; model: string }
type Counts = { input: number; output: number; cache: number; calls: number }
export type ModelTokens = Model & Counts
type Bucket = ModelTokens & { day: number }
type Event = Record<string, unknown>
type StreamUsage = { after: number; step?: string; time?: number; amounts: Counts }
const UNKNOWN = { provider: '未知', model: '未知' }

function stepOf(event: Event): string | undefined {
  const data = event.data
  return isRecord(data) && typeof data.turn === 'number' && typeof data.step === 'number'
    ? `${data.turn}:${data.step}` : undefined
}

function sequence(seq: unknown): seq is number {
  return typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0
}

function modelOf(event: Event): Model | undefined {
  const data = isRecord(event.data) ? event.data : event
  const header = isRecord(data.header) ? data.header : event.header
  const config = isRecord(header) ? header.config : undefined
  if (isRecord(config) && typeof config.provider === 'string' && typeof config.model === 'string') {
    return { provider: config.provider, model: config.model }
  }
  return undefined
}

function count(value: unknown): number {
  return typeof value === 'number' && value >= 0 && Number.isFinite(value) ? value : 0
}

function usageOf(event: Event): Counts | undefined {
  const data = isRecord(event.data) ? event.data : event
  const chunk = isRecord(data.chunk) ? data.chunk : undefined
  const usage = event.type === 'assistant/message' ? data.usage
    : event.type === 'assistant/chunk' && chunk?.type === 'usage' ? chunk.usage : undefined
  if (!isRecord(usage)) return undefined
  return { input: count(usage.inputTokens), output: count(usage.outputTokens), cache: count(usage.cacheReadTokens), calls: 0 }
}

const CALL = { input: 0, output: 0, cache: 0, calls: 1 }

function add(buckets: Map<string, Bucket>, model: Model, time: number, amounts: Counts): string {
  const day = new Date(time).setHours(0, 0, 0, 0)
  const key = `${day}:${model.provider}/${model.model}`
  const bucket = buckets.get(key)
  if (!bucket) {
    buckets.set(key, { ...model, day, ...amounts })
    return key
  }
  bucket.input += amounts.input
  bucket.output += amounts.output
  bucket.cache += amounts.cache
  bucket.calls += amounts.calls
  return key
}

export class SessionUsage {
  readonly buckets = new Map<string, Bucket>()
  /** 仅保留曾在该统计窗口列出的会话。目录短暂漏项时不能扣掉已发生的费用。 */
  lastListedAt = 0
  private seen = new Set<number>()
  private through = -1
  private model?: Model
  private modelSeq = -1
  private latestSeq = -1
  private step?: string
  private streamed?: StreamUsage
  private readonly chunks = new Map<string, true>()
  private approximate = false

  /** 实时事件可能先到，因此第一次读历史时不能简单跳过所有小于最新实时序号的事件。 */
  private claim(seq: number): boolean {
    if (seq <= this.through || this.seen.has(seq)) return false
    this.latestSeq = Math.max(this.latestSeq, seq)
    this.seen.add(seq)
    if (this.seen.size > 1024) {
      // 长会话压缩旧序号，保留按日和模型累计的数字。迟到的旧页不会重复计费。
      const ordered = [...this.seen].sort((a, b) => a - b)
      this.through = ordered[511]
      this.seen = new Set(ordered.slice(512))
      this.approximate = true
    }
    return true
  }

  /** 流式用量已经入账。只有同一步且晚于该流起点的定稿才能结算它，不能靠数值相等猜测。 */
  private settle(event: Event, amounts: Counts): Counts | undefined {
    const pending = this.streamed
    if (!pending || event.type !== 'assistant/message') return amounts
    if (sequence(event.seq) && event.seq <= pending.after) return amounts
    if (typeof event.time === 'number' && pending.time !== undefined && event.time < pending.time) return amounts
    const step = stepOf(event)
    if (pending.step && step && pending.step !== step) return amounts
    const { input, output, cache } = pending.amounts
    if (amounts.input !== input || amounts.output !== output || amounts.cache !== cache) {
      if (!step || !pending.step) return amounts
      this.approximate = true
      this.streamed = undefined
      return {
        input: Math.max(0, amounts.input - input), output: Math.max(0, amounts.output - output),
        cache: Math.max(0, amounts.cache - cache), calls: 0,
      }
    }
    this.streamed = undefined
    return undefined
  }

  live(event: Event): boolean {
    if (event.type === 'step/start') {
      if (sequence(event.seq)) this.latestSeq = Math.max(this.latestSeq, event.seq)
      this.step = stepOf(event)
      return false
    }
    const header = event.type === 'request/header' ? modelOf(event) : undefined
    const amounts = header ? CALL : usageOf(event)
    if (!amounts) return false
    const { seq, data, time } = event
    if (sequence(seq) && !this.claim(seq)) return false
    if (event.type === 'assistant/chunk') {
      if (isRecord(data) && typeof data.attemptId === 'string' && sequence(data.index)) {
        const key = `${data.attemptId}:${data.index}`
        if (this.chunks.has(key)) return false
        this.chunks.set(key, true)
        evictOldest(this.chunks, 256)
      }
      if (this.streamed) this.approximate = true
      this.streamed = { after: this.latestSeq, step: this.step, time: typeof time === 'number' ? time : undefined, amounts }
    } else if (!sequence(seq)) this.approximate = true
    if (header) {
      this.model = header
      this.modelSeq = sequence(seq) ? seq : Infinity
    }
    const delta = this.settle(event, amounts)
    if (!this.model || typeof time !== 'number' || !Number.isFinite(time)) this.approximate = true
    if (delta) add(this.buckets, this.model ?? UNKNOWN, typeof time === 'number' && Number.isFinite(time) ? time : Date.now(), delta)
    return true
  }

  /** 合并最近一页。解析历史时使用该页自己的模型上下文，避免旧请求覆盖更新的实时模型。 */
  mergeHistory(events: unknown[]): boolean {
    let model: Model | undefined
    let partial = false
    const page = new Map<string, Bucket>()
    const unnumbered = new Set<string>()
    const pageSeqs = new Set<number>()
    let stream: { event: Event; usage: Counts } | undefined
    const record = (event: Event, amounts: Counts): void => {
      const { seq, time } = event
      if (typeof time !== 'number' || !Number.isFinite(time)) { partial = true; return }
      if (!model) partial = true
      if (!sequence(seq)) {
        partial = true
        unnumbered.add(add(page, model ?? UNKNOWN, time, amounts))
        return
      }
      if (pageSeqs.has(seq)) return
      pageSeqs.add(seq)
      if (this.claim(seq)) {
        const delta = this.settle(event, amounts)
        if (delta) add(this.buckets, model ?? UNKNOWN, time, delta)
      }
      add(page, model ?? UNKNOWN, time, amounts)
    }
    for (const row of events) {
      if (!isRecord(row)) { partial = true; continue }
      const event = isRecord(row.event) ? row.event : row
      if (event.type === 'request/header') {
        if (stream) record(stream.event, stream.usage)
        stream = undefined
        model = modelOf(event)
        if (!model) { partial = true; continue }
        if (!this.model || (typeof event.seq === 'number' && event.seq > this.modelSeq)) {
          this.model = model
          this.modelSeq = typeof event.seq === 'number' ? event.seq : -1
        }
        record(event, CALL)
      } else {
        const usage = usageOf(event)
        if (!usage) {
          if (event.type === 'assistant/message') partial = true
          continue
        }
        if (event.type === 'assistant/chunk') stream = { event, usage }
        else {
          stream = undefined
          record(event, usage)
        }
      }
    }
    if (stream) record(stream.event, stream.usage)
    // 无序号的旧历史无法证明和实时帧互不重叠。只补足该页可确认的下限，避免每次查询重复累加。
    for (const key of unnumbered) {
      const row = page.get(key)!
      const known = this.buckets.get(key)
      if (!known) this.buckets.set(key, row)
      else {
        for (const field of ['input', 'output', 'cache', 'calls'] as const) known[field] = Math.max(known[field], row[field])
      }
    }
    return partial || this.approximate || this.streamed !== undefined
  }

  prune(monthStart: number): void {
    for (const [key, bucket] of this.buckets) if (bucket.day < monthStart) this.buckets.delete(key)
  }
}
