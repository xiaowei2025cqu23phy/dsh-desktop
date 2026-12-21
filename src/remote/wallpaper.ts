import { save, stored, type Gateway } from './api'
import { $ } from './util'

/** 主题只保存在这台手机上。壁纸和裁剪位置沿用桌面端的手机设置。 */
export function initAppearance(): (api?: Gateway, position?: { x: number; y: number }) => void {
  const themes = document.querySelectorAll<HTMLButtonElement>('.themes button')
  const wallpaper = $<HTMLImageElement>('wallpaper')
  const enabled = $<HTMLInputElement>('opt-wallpaper')
  enabled.checked = stored('dsh-use-wallpaper') !== '0'
  function select(theme: string): void {
    document.documentElement.dataset.theme = theme
    for (const item of themes) item.setAttribute('aria-pressed', String(item.dataset.theme === theme))
  }
  for (const item of themes) {
    item.onclick = () => {
      const theme = item.dataset.theme!
      select(theme)
      save('dsh-theme', theme)
    }
  }
  select(stored('dsh-theme') || 'aurora')
  let connection: Gateway | undefined
  let url: string | undefined
  let revision = 0
  function apply(): void {
    const id = ++revision
    wallpaper.hidden = true
    wallpaper.removeAttribute('src')
    if (url) URL.revokeObjectURL(url)
    url = undefined
    const api = connection
    if (!api || !enabled.checked) return
    void api.wallpaper().then(image => {
      if (!image || id !== revision || api.closed) return
      url = URL.createObjectURL(image)
      wallpaper.src = url
    }).catch(() => { /* 无图片或认证已失效，保留主题背景 */ })
  }
  wallpaper.onload = () => { wallpaper.hidden = !enabled.checked || !url || wallpaper.src !== url }
  wallpaper.onerror = () => { wallpaper.hidden = true }
  enabled.onchange = () => { save('dsh-use-wallpaper', enabled.checked ? '1' : '0'); apply() }
  return (api, position) => {
    connection = api
    const { x, y } = position ?? { x: .5, y: .5 }
    wallpaper.style.setProperty('--wallpaper-position', `${x * 100}% ${y * 100}%`)
    apply()
  }
}
