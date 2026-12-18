/** DOM 辅助方法和不依赖第三方库的 Markdown 子集。 */
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error('找不到页面元素 #' + id)
  return element as T
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

export function icon(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#i-' + name)
  svg.setAttribute('aria-hidden', 'true')
  svg.appendChild(use)
  return svg
}

export function toast(message: string, error = false): void {
  const host = document.querySelector('dialog[open] .feedback') ?? $('toast-host')
  const node = element('div', error ? 'toast error' : 'toast', message)
  host.replaceChildren(node)
  setTimeout(() => node.remove(), 3600)
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export interface ImagePart {
  attachment?: Record<string, unknown>
  dataUrl?: string
  mediaType?: string
  name?: string
}

export function blocksParts(blocks: unknown): { text: string; images: ImagePart[] } {
  if (typeof blocks === 'string') return { text: blocks, images: [] }
  const text: string[] = []
  const images: ImagePart[] = []
  if (Array.isArray(blocks)) {
    for (const block of blocks) {
      if (!isRecord(block) || block.type === 'reasoning' || block.type === 'thinking' || block.type === 'reasoning-text') continue
      if (block.type === 'image') {
        const ref = block.attachment
        if (isRecord(ref) && typeof ref.attachmentId === 'string') {
          images.push({ attachment: ref, name: String(ref.name ?? '图片'), mediaType: String(ref.mediaType ?? 'image/png') })
        } else if (typeof block.data === 'string' && block.data) {
          const dataUrl = block.data.startsWith('data:') ? block.data : 'data:image/png;base64,' + block.data
          if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(dataUrl)) images.push({ dataUrl })
        }
      } else if (typeof block.text === 'string') text.push(block.text)
      else if (block.content) {
        const part = blocksParts(block.content)
        if (part.text) text.push(part.text)
        images.push(...part.images)
      }
    }
  }
  return { text: text.join('\n'), images }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// 每段只走一次行内匹配。代码和链接不再经过强调替换，原始 HTML 一律转义。
function inline(value: string): string {
  return escapeHtml(value).replace(
    /`([^`\n]+)`|\[([^\]\n[]+)\]\((https?:\/\/[^)\s]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|~~([^~\n]+)~~/g,
    (_match, code, label, url, strong, em, del) => {
      if (code) return '<code>' + code + '</code>'
      if (url) return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
      if (strong) return '<strong>' + strong + '</strong>'
      if (em) return '<em>' + em + '</em>'
      return '<del>' + del + '</del>'
    },
  )
}

/** 按行处理块元素。尚未闭合的流式围栏直接显示代码，避免先解析成普通 Markdown。 */
export function renderMarkdown(src: unknown): string {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n')
  const html: string[] = []
  const paragraph: string[] = []
  const flush = (): void => {
    if (paragraph.length) html.push('<p>' + paragraph.splice(0).map(inline).join('<br />') + '</p>')
  }
  const cells = (row: string): string[] => row.trim().slice(1, -1).split('|').map(cell => cell.trim())
  const list = /^\s*([-+*]|\d+\.)\s+(.+)$/
  for (let i = 0; i < lines.length;) {
    const line = lines[i++]
    const fence = /^\s*```\s*([\w+#.-]*)[^\n]*$/.exec(line)
    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    const item = list.exec(line)
    if (!line.trim()) { flush(); continue }
    if (fence) {
      flush()
      const code: string[] = []
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++])
      i++
      const lang = fence[1] ? ' lang-' + fence[1].toLowerCase() : ''
      html.push('<pre class="md-code' + lang + '"><code>' + escapeHtml(code.join('\n')) + '</code></pre>')
    } else if (heading) {
      flush()
      const tag = 'h' + Math.min(6, heading[1].length + 1)
      html.push('<' + tag + '>' + inline(heading[2]) + '</' + tag + '>')
    } else if (/^(?:---|\*\*\*|___)\s*$/.test(line)) {
      flush()
      html.push('<hr />')
    } else if (line.startsWith('>')) {
      flush()
      const quote = [line]
      while (lines[i]?.startsWith('>')) quote.push(lines[i++])
      html.push('<blockquote>' + quote.map(row => inline(row.replace(/^>\s?/, ''))).join('<br />') + '</blockquote>')
    } else if (item) {
      flush()
      const ordered = /^\d/.test(item[1])
      const tag = ordered ? 'ol' : 'ul'
      html.push('<' + tag + '><li>' + inline(item[2]) + '</li>')
      while (i < lines.length) {
        const next = list.exec(lines[i])
        if (!next || /^\d/.test(next[1]) !== ordered) break
        html.push('<li>' + inline(next[2]) + '</li>')
        i++
      }
      html.push('</' + tag + '>')
    } else if (/^\|.*\|\s*$/.test(line) && /^\|.*\|\s*$/.test(lines[i]) &&
        cells(lines[i]).every(cell => /^:?-+:?$/.test(cell))) {
      flush()
      i++
      html.push('<table class="md-table"><thead><tr>' + cells(line).map(c => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>')
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
        html.push('<tr>' + cells(lines[i++]).map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>')
      }
      html.push('</tbody></table>')
    } else paragraph.push(line)
  }
  flush()
  return html.join('')
}

export function showSheet(panel: HTMLElement, title: string): void {
  const dialog = $<HTMLDialogElement>('sheet')
  for (const section of dialog.querySelectorAll<HTMLElement>('.sheet-body > section')) section.hidden = section !== panel
  $('sheet-title').textContent = title
  dialog.querySelector('.feedback')?.replaceChildren()
  dialog.showModal()
  dialog.querySelector('.sheet-body')?.scrollTo(0, 0)
}

export function closeSheet(): void {
  $<HTMLDialogElement>('sheet').close()
}
