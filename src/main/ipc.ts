/**
 * IPC 装配:把 harness / models / screensaver 的能力暴露给渲染进程。
 */

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { AppearanceManager } from './appearance'
import { type ConfigStore, type UsageConfig } from './config'
import type { RemoteGateway } from './gateway'
import type { HarnessManager } from './harness'
import type { ModelManager } from './models'
import type { QQBotAdapter } from './qq-bot'
import type { RemoteCommandProcessor } from './remote-commands'
import type { ScreensaverController } from './screensaver'
import type { TelegramBotAdapter } from './telegram-bot'
import type { UpdateChecker } from './updater'

export interface IpcDeps {
  config: ConfigStore
  harness: HarnessManager
  models: ModelManager
  screensaver: ScreensaverController
  appearance: AppearanceManager
  gateway?: RemoteGateway
  qqBot?: QQBotAdapter
  telegramBot?: TelegramBotAdapter
  updater?: UpdateChecker
  commands?: RemoteCommandProcessor
  diagnostics?: () => Record<string, unknown>
}

export function registerIpc(deps: IpcDeps): void {
  const harnessReady = (): boolean => {
    const state = deps.harness.status().state
    return state === 'running'
  }
  // ---- harness ----
  ipcMain.handle('harness:getStatus', () => deps.harness.status())
  ipcMain.handle('harness:webUiUrl', () => deps.harness.webUiUrl())
  ipcMain.handle('harness:getConfig', () => deps.config.get().harness)
  ipcMain.handle('harness:setConfig', (_event, patch: object) => {
    const next = deps.config.update('harness', patch)
    deps.harness.updateConfig(next)
    return deps.harness.status()
  })
  ipcMain.handle('harness:restart', () => deps.harness.restart())
  ipcMain.handle('harness:getLogs', () => deps.harness.logs.slice(-200))
  ipcMain.handle('harness:openWebUi', () => {
    const url = deps.harness.webUiUrl()
    if (url) void shell.openExternal(url)
  })

  // ---- models ----
  const readModels = async () => {
    const models = await deps.models.models()
    return { groups: models.groups, failures: models.failures, selected: models.default ?? null }
  }
  // 合并同一进程的模型目录请求，重启时不能复用上一进程的结果。
  const loading = new WeakMap<ReturnType<HarnessManager['client']>, ReturnType<typeof readModels>>()
  ipcMain.handle('models:list', async () => {
    const empty = { groups: [], failures: [], selected: null }
    if (!harnessReady()) return empty
    const client = deps.harness.client()
    let request = loading.get(client)
    if (!request) {
      request = readModels().finally(() => loading.delete(client))
      loading.set(client, request)
    }
    try {
      return await request
    } catch (error) {
      if (!harnessReady() || client !== deps.harness.client()) return empty
      throw error
    }
  })
  ipcMain.handle('models:setDefault', (_event, provider: string, model: string) =>
    deps.models.setDefault(provider, model))

  // ---- 远程网关 ----
  if (deps.gateway !== undefined) {
    const gateway = deps.gateway
    ipcMain.handle('remote:getConfig', () => gateway.getConfig())
    ipcMain.handle('remote:setConfig', (_event, patch: object) => gateway.setConfig(patch))
    ipcMain.handle('remote:lanAddresses', () => gateway.lanAddresses())
    // 运行时监听状态:配置里的 bindHost 是"想监听什么",这里是"实际监听到了什么"。
    // 换网络导致写死的局域网 IP 失效时,两者不一致,界面据此如实提示(而不是静默显示已启用)。
    ipcMain.handle('remote:state', () => gateway.state())
    ipcMain.handle('remote:httpsCertInfo', () => gateway.httpsCertInfo())
    ipcMain.handle('remote:pairUrl', () => gateway.pairUrl())
    ipcMain.handle('remote:qrDataUrls', () => gateway.qrDataUrls())
    ipcMain.handle('remote:approvedDevices', () => gateway.approvedDevices())
    ipcMain.handle('remote:revokeDevice', (_event, id: string) => gateway.revokeDevice(id))
    ipcMain.handle('remote:setPaused', (_event, paused: boolean) => gateway.setPaused(paused))
    ipcMain.handle('remote:pauseDevice', (_event, id: string) => gateway.pauseDevice(id))
    ipcMain.handle('remote:resumeDevice', (_event, id: string) => gateway.resumeDevice(id))
    ipcMain.handle('remote:blacklistDevice', (_event, id: string) => gateway.blacklistDevice(id))
    ipcMain.handle('remote:unblacklistDevice', (_event, id: string) => gateway.unblacklistDevice(id))
    ipcMain.handle('remote:blacklistedDevices', () => gateway.blacklistedDevices())
    // 用系统文件资源管理器挑选预设工作区根目录(多选)。
    ipcMain.handle('dialog:pickDirectories', async (event) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.OpenDialogOptions = {
        title: '选择预设工作区根目录',
        buttonLabel: '添加',
        properties: ['openDirectory', 'multiSelections'],
      }
      const result = win === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options)
      return result.canceled ? [] : result.filePaths
    })
  }

  // ---- QQ 机器人 ----
  if (deps.qqBot !== undefined) {
    const qqBot = deps.qqBot
    ipcMain.handle('qq:getConfig', () => qqBot.getConfig())
    ipcMain.handle('qq:setConfig', (_event, patch: object) => qqBot.setConfig(patch))
    ipcMain.handle('qq:diag', () => qqBot.diag())
    ipcMain.handle('qq:onboardStart', () => qqBot.onboardStart())
    ipcMain.handle('qq:onboardStatus', () => qqBot.onboardStatus())
    ipcMain.handle('qq:onboardCancel', () => qqBot.onboardCancel())
  }

  // ---- Telegram 机器人 ----
  if (deps.telegramBot !== undefined) {
    const telegramBot = deps.telegramBot
    ipcMain.handle('telegram:getConfig', () => telegramBot.getConfig())
    ipcMain.handle('telegram:setConfig', (_event, patch: object) => telegramBot.setConfig(patch))
    ipcMain.handle('telegram:diag', () => telegramBot.diag())
    ipcMain.handle('telegram:bindStart', () => telegramBot.bindStart())
    ipcMain.handle('telegram:bindCancel', () => telegramBot.bindCancel())
  }

  // ---- 机器人提示词(工作=助手 / 对话=朋友,桌面端自定义) ----
  ipcMain.handle('bot:getConfig', () => deps.config.get().bot)
  ipcMain.handle('bot:setConfig', (_event, patch: { taskPrompt?: string; chatPrompt?: string }) => {
    deps.config.update('bot', patch)
    return deps.config.get().bot
  })
  // ---- 用量费用配置(倍率 / 每日·每月预算;默认官方价、默认不限额) ----
  ipcMain.handle('usage:getConfig', () => deps.config.get().usage)
  ipcMain.handle('usage:setConfig', (_event, patch: Record<string, unknown>) => {
    deps.config.update('usage', sanitizeUsagePatch(patch))
    deps.commands?.invalidateUsageReport()
    return deps.config.get().usage
  })
  ipcMain.handle('notifications:getConfig', () => deps.config.get().notifications)
  ipcMain.handle('notifications:setConfig', (_event, patch: object) => deps.config.update('notifications', patch))
  ipcMain.handle('diagnostics:collect', () => deps.diagnostics?.() ?? { error: '诊断不可用' })
  ipcMain.handle('diagnostics:export', async () => {
    const result = await dialog.showSaveDialog({ title: '导出脱敏诊断报告', defaultPath: 'dsh-diagnostics.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (result.canceled || result.filePath === undefined) return null
    const { writeFileSync } = await import('node:fs')
    writeFileSync(result.filePath, JSON.stringify(deps.diagnostics?.() ?? {}, null, 2), 'utf8')
    return result.filePath
  })
  ipcMain.handle('config:backup', () => deps.config.backup())
  ipcMain.handle('config:exportSafe', async () => {
    const result = await dialog.showSaveDialog({ title: '导出可分享偏好', defaultPath: 'dsh-preferences.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (result.canceled || result.filePath === undefined) return null
    deps.config.exportSafe(result.filePath)
    return result.filePath
  })
  ipcMain.handle('config:importSafe', async (_event, mode?: string) => {
    const local = mode === 'local'
    const result = await dialog.showOpenDialog({
      title: local ? '恢复可信的本机备份' : '导入可分享偏好',
      defaultPath: local ? app.getPath('userData') : undefined,
      properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    const source = result.filePaths[0]
    if (result.canceled || !source) return null
    if (local) {
      const choice = await dialog.showMessageBox({
        type: 'warning', buttons: ['取消', '信任并恢复'], defaultId: 0, cancelId: 0,
        message: '只恢复自己在本机创建的备份。',
        detail: `${source}\n可能执行其中的启动命令和定时任务，并恢复路径和会话映射。保留当前凭据、访问授权和系统屏保备份。`,
      })
      if (choice.response !== 1) return null
    }
    const imported = deps.config.importSafe(source, local ? 'local' : 'portable')
    if (local) deps.harness.updateConfig(imported.harness)
    deps.commands?.invalidateUsageReport()
    return true
  })
  // ---- 机器人指令集(桌面端可查看) ----
  ipcMain.handle('bot:help', () => deps.commands?.fullHelp() ?? '(指令集不可用)')

  // ---- 外观 ----
  ipcMain.handle('appearance:pickSource', async (_event, kind: string) => {
    if (!isWallpaperKind(kind)) throw new Error('未知的壁纸类型')
    return deps.appearance.pickSource(kind)
  })
  ipcMain.handle('appearance:saveWallpaper', async (_event, kind: string, dataUrl: string, position: { x: number; y: number }) => {
    if (!isWallpaperKind(kind)) throw new Error('未知的壁纸类型')
    return deps.appearance.saveWallpaper(kind, dataUrl, position)
  })
  ipcMain.handle('appearance:clear', (_event, kind: string) => {
    if (!isWallpaperKind(kind)) throw new Error('未知的壁纸类型')
    return deps.appearance.clear(kind)
  })
  ipcMain.handle('appearance:setMask', (_event, mask: number) => deps.appearance.setMask(mask))
  ipcMain.handle('appearance:listPacks', () => deps.appearance.listPacks())
  ipcMain.handle('appearance:applyPack', (_event, id: string) => deps.appearance.applyPack(id))
  // ---- 更新 ----
  if (deps.updater !== undefined) {
    const updater = deps.updater
    ipcMain.handle('updater:getInfo', () => updater.getInfo())
    ipcMain.handle('updater:check', () => updater.check())
    ipcMain.handle('updater:getConfig', () => deps.config.get().updater)
    ipcMain.handle('updater:setConfig', (_event, patch: { autoCheck?: boolean }) => {
      deps.config.update('updater', patch)
      return deps.config.get().updater
    })
    ipcMain.handle('updater:openRelease', async () => {
      const info = updater.getInfo()
      if (info.url !== null) await shell.openExternal(info.url)
    })
  }

  // ---- 应用 ----
  // 配置恢复提示:损坏隔离 / 备份回退后告知用户,避免"设置莫名重置"无解释。
  ipcMain.handle('app:recoveryNotice', () => deps.config.takeRecoveryNotice())

  ipcMain.handle('app:info', () => {
    try {
      const stamp = join(__dirname, 'build-info.json')
      if (existsSync(stamp)) {
        return JSON.parse(readFileSync(stamp, 'utf8')) as { version: string; commit: string; builtAt: number }
      }
    } catch {
      // 回退到 package.json。
    }
    try {
      const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string }
      return { version: pkg.version ?? '', commit: '', builtAt: 0 }
    } catch {
      return { version: '', commit: '', builtAt: 0 }
    }
  })
  // 应用自己的数据目录，Harness 无法启动时仍能查看日志。
  ipcMain.handle('app:openDataFolder', async () => {
    const dir = app.getPath('userData')
    const error = await shell.openPath(dir)
    return { opened: error === '' ? true : false, path: dir, error }
  })
  // 导出日志:把轮转后的两份 desktop.log 复制到用户选定位置,便于发给他人排查。
  ipcMain.handle('app:exportLogs', async () => {
    const dir = app.getPath('userData')
    const result = await dialog.showOpenDialog({ title: '选择日志导出到的文件夹', properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || result.filePaths[0] === undefined) return null
    const target = join(result.filePaths[0], `dsh-logs-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    try {
      mkdirSync(target, { recursive: true })
      const copied: string[] = []
      for (const name of ['desktop.log', 'desktop.log.1']) {
        const from = join(dir, name)
        if (existsSync(from)) {
          copyFileSync(from, join(target, name))
          copied.push(name)
        }
      }
      return { ok: true, target, copied }
    } catch (error) {
      return { ok: false, target, copied: [], error: error instanceof Error ? error.message : String(error) }
    }
  })
}

/** 独立屏保也只需读取外观，不依赖服务、机器人或设置写入通道。 */
export function registerWallpaperIpc(appearance: AppearanceManager): void {
  ipcMain.handle('appearance:getConfig', () => appearance.getConfig())
  // 指定端壁纸的 data URL + 布设偏移:供内嵌 harness Web UI 作为背景注入。
  ipcMain.handle('appearance:wallpaperData', (_event, kind: string) => {
    if (!isWallpaperKind(kind)) return { dataUrl: null, position: { x: 0.5, y: 0.5 } }
    const spec = appearance.getConfig()[kind]
    const path = spec.path
    if (path === null || !existsSync(path)) return { dataUrl: null }
    const types: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    }
    const mime = types[extname(path).toLowerCase()]
    if (mime === undefined) return { dataUrl: null }
    const buffer = readFileSync(path)
    // 防御性上限 20MB;渲染端注入前会用 canvas 压缩,避免超大 data URL 拖慢内嵌页面。
    if (buffer.byteLength > 20 * 1024 * 1024) return { dataUrl: null }
    return { dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, position: spec.position }
  })
}

function isWallpaperKind(kind: string): kind is 'window' | 'phone' | 'screensaver' {
  return kind === 'window' || kind === 'phone' || kind === 'screensaver'
}

/**
 * 用量配置补丁白名单:只接受已知字段并归一化。
 *
 * 预算是钱的口径,不能把渲染进程送来的任意值合并进配置——负数/NaN 会让闸门永远判不出超限,
 * 未知的 onExceed 会让行为不可预期。未知字段直接丢弃,负预算按 0(= 不限额)处理。
 */
function sanitizeUsagePatch(patch: Record<string, unknown>): Partial<UsageConfig> {
  const next: Partial<UsageConfig> = {}
  const positive = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
  const multiplier = positive(patch.multiplier)
  if (multiplier !== undefined) next.multiplier = multiplier
  for (const key of ['dailyBudget', 'monthlyBudget'] as const) {
    const value = patch[key]
    if (typeof value === 'number' && Number.isFinite(value)) next[key] = Math.max(0, value)
  }
  if (patch.onExceed === 'notify' || patch.onExceed === 'block') next.onExceed = patch.onExceed
  return next
}
