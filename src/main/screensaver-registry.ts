/** 只访问 Windows 当前用户的三项屏保设置。空字符串沿用旧备份的“未设置”约定。 */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const keys = ['SCRNSAVE.EXE', 'ScreenSaveActive', 'ScreenSaveTimeOut'] as const
export type SaverSnapshot = Record<typeof keys[number], string>
export interface SaverRegistry {
  read(): Promise<SaverSnapshot>
  write(expected: SaverSnapshot, next: SaverSnapshot, restore?: boolean): Promise<void>
}

export function validSnapshot(value: Record<string, string> | null): value is SaverSnapshot {
  return value !== null && keys.every(key => Object.hasOwn(value, key) && typeof value[key] === 'string')
}

/** 完整匹配本版本实际写入的命令。开发版还必须是同一个应用目录。 */
export function saverOwner(value: string, command: string): 'own' | 'other' | 'unset' {
  const normalize = (line: string): string => line.trim().replaceAll('/', '\\').toLowerCase()
  const current = normalize(value)
  if (!current) return 'unset'
  const expected = normalize(command)
  return current === expected || (/^"[^"]+"$/.test(expected) && current === expected.slice(1, -1)) ? 'own' : 'other'
}

// reg query 的退出码不能区分键缺失和拒绝访问，且本地代码页可能损坏非 ASCII 路径。
// 值只作 JSON 数据传递。写入前在同一进程里复核快照，避免覆盖用户刚切换的屏保。
const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$request = ConvertFrom-Json -InputObject $env:DSH_DESKTOP_REGISTRY
$write = $null -ne $request.next
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Control Panel\Desktop', $write)
if ($null -eq $key) { throw 'Desktop registry key unavailable' }
try {
  $names = 'SCRNSAVE.EXE','ScreenSaveActive','ScreenSaveTimeOut'
  $current = @{}
  foreach ($name in $names) {
    $value = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($null -ne $value -and $key.GetValueKind($name) -ne [Microsoft.Win32.RegistryValueKind]::String) {
      throw 'Unexpected screensaver value type'
    }
    $current[$name] = [string]$value
    if ($write -and $current[$name] -cne $request.expected.$name) { throw 'Screensaver settings changed' }
  }
  if ($write) {
    # 取消时最后归还程序路径。中途失败时仍能识别归属并重试。
    if ($request.next.'SCRNSAVE.EXE' -cne $current['SCRNSAVE.EXE'] -and $request.restore) {
      $names = 'ScreenSaveActive','ScreenSaveTimeOut','SCRNSAVE.EXE'
    }
    foreach ($name in $names) {
      $value = $request.next.$name
      if ($value -ceq $current[$name]) { continue }
      if ($value -ceq '') { $key.DeleteValue($name, $false) }
      else { $key.SetValue($name, $value, [Microsoft.Win32.RegistryValueKind]::String) }
    }
  }
  ConvertTo-Json -InputObject $current -Compress
} finally { $key.Dispose() }
`

async function registryRequest(request: object): Promise<SaverSnapshot> {
  if (process.platform !== 'win32') throw new Error('仅 Windows 支持系统屏保注册')
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const { stdout } = await promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 10000, env: { ...process.env, DSH_DESKTOP_REGISTRY: JSON.stringify(request) },
  })
  const values = JSON.parse(stdout.trim())
  if (!validSnapshot(values)) throw new Error('无法读取完整的系统屏保设置')
  return values
}

export const windowsSaverRegistry: SaverRegistry = {
  read: () => registryRequest({}),
  async write(expected, next, restore) {
    await registryRequest({ expected, next, restore })
  },
}
