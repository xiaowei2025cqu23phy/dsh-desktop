import type { Frame, Gateway } from './api'
import { $, element, errorMessage, isRecord, toast } from './util'

/** 每个 rpcId 只有一张卡片。切换会话暂时移出 DOM，保留已填的答案。 */
export class Requests {
  private cards = new Map<string, { sessionId: string; card: HTMLElement }>()
  private current = ''

  constructor(private api: Gateway, private changed: () => void) {}

  waiting(sessionId: string): boolean {
    for (const item of this.cards.values()) if (item.sessionId === sessionId) return true
    return false
  }

  show(sessionId: string): void {
    this.current = sessionId
    const host = $('interactions')
    host.replaceChildren()
    for (const item of this.cards.values()) {
      if (item.sessionId === sessionId) host.append(item.card)
    }
  }

  clear(): void {
    this.cards.clear()
    $('interactions').replaceChildren()
  }

  private remove(id: string): void {
    this.cards.get(id)?.card.remove()
    if (this.cards.delete(id)) this.changed()
  }

  receive(frame: Frame): void {
    const { method, rpcId, payload } = frame
    if (!rpcId || !payload.sessionId) return
    if (method === 'approval/resolved' || method === 'question/resolved') {
      this.remove(rpcId)
      return
    }
    if (this.cards.has(rpcId)) return
    const card = method === 'approval/requested' ? this.approval(frame)
      : method === 'question/requested' ? this.question(frame) : null
    if (!card) return
    this.cards.set(rpcId, { sessionId: payload.sessionId, card })
    if (payload.sessionId === this.current) $('interactions').append(card)
    this.changed()
  }

  private async submit(card: HTMLElement, frame: Frame, answer: object): Promise<void> {
    const controls = card.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')
    controls.forEach(node => { node.disabled = true })
    try {
      await this.api.respond(frame.rpcId, { sessionId: frame.payload.sessionId, ...answer })
      if (this.api.closed) return
      this.remove(frame.rpcId)
      toast('已提交')
    } catch (error) {
      controls.forEach(node => { node.disabled = false })
      if (!this.api.closed) toast(errorMessage(error), true)
    }
  }

  private approval(frame: Frame): HTMLElement | null {
    const { approvalId, toolName, reason } = frame.payload
    if (typeof approvalId !== 'string' || !approvalId) return null
    const card = element('section', 'glass interaction approval')
    const actions = element('div', 'row')
    for (const outcome of ['rejected', 'allowed-once']) {
      const allow = outcome === 'allowed-once'
      const button = element('button', allow ? 'primary' : 'quiet danger', allow ? '允许一次' : '拒绝')
      button.onclick = () => void this.submit(card, frame, { approvalId, outcome })
      actions.append(button)
    }
    // 保留命令的原貌，包括引号、换行和 Markdown 特殊符号。
    card.append(element('h3', '', '需要你的批准'), element('p', '', String(toolName || '工具调用')),
      element('pre', '', String(reason || '未提供操作详情，请先在电脑端核实。')), actions)
    return card
  }

  private question(frame: Frame): HTMLElement | null {
    const questions = frame.payload.questions
    if (!Array.isArray(questions) || !questions.length) return null
    const card = element('form', 'glass interaction question')
    card.append(element('h3', '', '需要你的回答'))
    const read: Array<() => { id: unknown; selected: string[]; custom?: string }> = []
    for (const question of questions) {
      if (!isRecord(question) || typeof question.id !== 'string' || typeof question.question !== 'string') return null
      const field = element('fieldset', '')
      field.append(element('legend', '', question.question + (question.multiSelect ? '（可多选）' : '')))
      if (typeof question.detail === 'string') field.append(element('p', 'muted', question.detail))
      const inputs: HTMLInputElement[] = []
      for (const option of Array.isArray(question.options) ? question.options : []) {
        if (!isRecord(option) || typeof option.label !== 'string') continue
        const label = element('label', 'check-line')
        const input = element('input', '')
        input.type = question.multiSelect ? 'checkbox' : 'radio'
        input.name = 'q-' + read.length
        input.value = option.label
        label.append(input, option.label + (option.description ? ' · ' + option.description : ''))
        inputs.push(input)
        field.append(label)
      }
      const text = element('input', 'input-line')
      text.placeholder = inputs.length ? '或自行填写答案' : '输入回答'
      text.setAttribute('aria-label', question.question)
      if (!question.multiSelect) {
        text.oninput = () => { if (text.value) inputs.forEach(input => { input.checked = false }) }
        inputs.forEach(input => { input.onchange = () => { text.value = '' } })
      }
      field.append(text)
      card.append(field)
      read.push(() => ({
        id: question.id,
        selected: inputs.filter(input => input.checked).map(input => input.value),
        custom: text.value.trim() || undefined,
      }))
    }
    const submit = element('button', 'primary wide', '提交回答')
    card.append(submit)
    card.onsubmit = event => {
      event.preventDefault()
      const answers = read.map(get => get())
      if (answers.some(item => !item.selected.length && !item.custom)) {
        toast('请回答每个问题', true)
        return
      }
      void this.submit(card, frame, { answer: { answers } })
    }
    return card
  }
}
