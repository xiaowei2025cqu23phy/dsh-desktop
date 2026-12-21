import { Gateway, save, stored } from './api'
import { parseAddress, type Catalog } from './sessions'
import { $, closeSheet, errorMessage, showSheet, toast } from './util'

/** 浏览器具备原生二维码识别时才请求相机，其余环境用系统相机打开配对链接。 */
function initScanner(pair: (raw: string) => void): void {
  const video = $<HTMLVideoElement>('scanner')
  const button = $<HTMLButtonElement>('btn-camera')
  const dialog = $<HTMLDialogElement>('sheet')
  const Detector = (window as Window & {
    BarcodeDetector?: new (options: { formats: string[] }) => { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> }
  }).BarcodeDetector
  $('btn-scan').onclick = () => showSheet($('scan-panel'), '扫码连接')
  if (!Detector || !navigator.mediaDevices?.getUserMedia) return
  button.hidden = false
  let epoch = 0
  let stream: MediaStream | undefined
  function stop(): void {
    epoch++
    stream?.getTracks().forEach(track => track.stop())
    stream = undefined
    video.srcObject = null
    video.hidden = true
    button.disabled = false
  }
  dialog.addEventListener('close', stop)
  document.addEventListener('visibilitychange', () => { if (document.hidden && button.disabled) stop() })
  button.onclick = async () => {
    const attempt = ++epoch
    button.disabled = true
    try {
      const detector = new Detector({ formats: ['qr_code'] })
      const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
      if (attempt !== epoch) {
        camera.getTracks().forEach(track => track.stop())
        return
      }
      stream = camera
      video.srcObject = camera
      video.hidden = false
      await video.play()
      while (epoch === attempt && dialog.open) {
        const [code] = await detector.detect(video)
        if (attempt !== epoch) return
        if (code) {
          stop()
          pair(code.rawValue)
          return
        }
        await new Promise(resolve => setTimeout(resolve, 200))
      }
    } catch {
      if (attempt !== epoch) return
      stop()
      toast('无法使用网页相机，请用系统相机扫码', true)
    }
  }
}

export function initPairing(connected: (api: Gateway, catalog: Catalog) => void): (forget: boolean) => void {
  const url = new URL(location.href)
  const hash = new URLSearchParams(url.hash.slice(1))
  const supplied = (name: string) => url.searchParams.get(name) ?? hash.get(name)
  const fromLink = supplied('token') !== null || supplied('server') !== null
  if (fromLink) history.replaceState(null, '', url.pathname)

  const form = $<HTMLFormElement>('connect-form')
  const server = $<HTMLInputElement>('conn-server')
  const token = $<HTMLInputElement>('conn-token')
  const remember = $<HTMLInputElement>('remember')
  const status = $('conn-status')
  const submit = $<HTMLButtonElement>('btn-connect')
  const reveal = $<HTMLButtonElement>('btn-reveal')
  const scan = $<HTMLButtonElement>('btn-scan')
  const label = submit.querySelector('span')!
  const glyph = submit.querySelector('use')!
  let connecting: Gateway | undefined

  function showProgress(api?: Gateway): void {
    connecting = api
    server.disabled = token.disabled = remember.disabled = reveal.disabled = scan.disabled = !!api
    label.textContent = api ? '正在连接，点击取消' : '连接'
    glyph.setAttribute('href', api ? '#i-close' : '#i-arrow')
    form.setAttribute('aria-busy', String(!!api))
  }

  function mask(show: boolean): void {
    token.type = show ? 'text' : 'password'
    reveal.setAttribute('aria-pressed', String(show))
    reveal.setAttribute('aria-label', show ? '隐藏令牌' : '显示令牌')
  }
  function report(message: string): void {
    status.hidden = !message
    status.textContent = message
  }
  function forget(): void {
    save('dsh-token', '')
    save('dsh-server', '')
  }
  let autofilled = false
  function remembered(): boolean {
    return Boolean(token.value && stored('dsh-server') === server.value && stored('dsh-token') === token.value)
  }
  function offerPairing(): void {
    autofilled = !!token.value
    remember.checked = remembered()
    mask(false)
    if (remember.checked) void connect()
    else if (token.value) report('配对信息已填入。默认仅本次连接，确认后点击「连接」。')
  }

  async function connect(): Promise<void> {
    if (connecting) {
      connecting.close()
      showProgress()
      server.focus()
      return
    }
    let api: Gateway | undefined
    try {
      const address = parseAddress(server.value)
      server.value = address.server
      if (address.token) token.value = address.token
      if (!token.value.trim()) throw new Error('请填写访问令牌')
      api = new Gateway(address.server, token.value.trim())
      report('')
      mask(false)
      showProgress(api)
      const catalog = await api.rpc('models.catalog')
      if (api.closed) return
      if (!Array.isArray(catalog?.groups)) throw new Error('无法读取模型目录，请确认 Harness 已启动')
      if (remember.checked) {
        save('dsh-server', address.server)
        save('dsh-token', token.value.trim())
      } else if (stored('dsh-server') === address.server) forget()
      token.value = ''
      connected(api, catalog)
    } catch (error) {
      if (api?.closed) return
      api?.close()
      report(errorMessage(error))
    } finally {
      if (connecting === api) showProgress()
    }
  }

  function pair(raw: string): void {
    try {
      const link = parseAddress(raw)
      if (!link.token) throw new Error('请扫描手机访问页面中的二维码')
      closeSheet()
      server.value = link.server
      token.value = link.token
      offerPairing()
    } catch (error) {
      toast(errorMessage(error), true)
    }
  }

  form.onsubmit = event => { event.preventDefault(); void connect() }
  reveal.onclick = () => mask(token.type === 'password')
  token.oninput = () => { if (autofilled) remember.checked = false; autofilled = false; report('') }
  server.oninput = () => {
    // 不将上一个地址的令牌带给用户新填写的主机。
    if (autofilled) { token.value = ''; remember.checked = false }
    autofilled = false
    report('')
    if (server.value.includes('token=')) {
      try {
        const link = parseAddress(server.value)
        if (link.token) {
          server.value = link.server
          token.value = link.token
          autofilled = true
          mask(false)
        }
      } catch { /* 表单提交时显示地址错误 */ }
    }
  }
  initScanner(pair)
  // 配对链接绝不拼接已保存的另一台电脑的令牌，且只自动连接提供页面的网关。
  if (fromLink) {
    server.value = url.origin
    token.value = supplied('token') ?? ''
    offerPairing()
  } else {
    server.value = stored('dsh-server') || url.origin
    token.value = stored('dsh-token')
    offerPairing()
  }
  return clear => {
    if (clear) forget()
    mask(false)
    report('')
    server.value = stored('dsh-server') || location.origin
    token.value = stored('dsh-token')
    autofilled = !!token.value
    remember.checked = remembered()
  }
}
