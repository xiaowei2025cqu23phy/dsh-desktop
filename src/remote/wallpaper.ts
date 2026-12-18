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
  let server = ''
  function apply(): void {
    wallpaper.hidden = true
    if (server && enabled.checked) wallpaper.src = server + '/wallpaper?t=' + Date.now()
    else wallpaper.removeAttribute('src')
  }
  wallpaper.onload = () => { wallpaper.hidden = !enabled.checked || !server }
  wallpaper.onerror = () => { wallpaper.hidden = true }
  enabled.onchange = () => { save('dsh-use-wallpaper', enabled.checked ? '1' : '0'); apply() }
  return (api, position) => {
    server = api?.server ?? ''
    const { x, y } = position ?? { x: .5, y: .5 }
    wallpaper.style.setProperty('--wallpaper-position', `${x * 100}% ${y * 100}%`)
    apply()
  }
}
