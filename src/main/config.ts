/**
 * 应用配置持久化(userData/config.json)。
 * 配置项:harness 托管、AI 屏保、窗口尺寸。
 */

import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { LocalDb } from './db'
import { managedCommand } from './harness'
import { HARNESS_COMMAND } from './rpc-protocol'

export interface HarnessConfig {
  /** 官方 CLI 或本地兼容脚本，端口由操作系统分配。 */
  command: string
  /** 仅用于无有效备份时的本机修复，绝不执行。 */
  repairCommand?: string
  /** 应用启动时自动启动托管服务。 */
  autoStart: boolean
  /** 托管进程意外退出后自动重启。 */
  restartOnCrash: boolean
  /** 退出应用时关闭托管服务。 */
  stopOnQuit: boolean
  /** 可选的 DSH_HOME 环境变量覆盖。 */
  dshHome: string | null
  /** 托管进程的工作目录(agent 无工作区任务的默认落点);空 = 主目录下的 dsh-workspace。 */
  cwd: string | null
}

export interface ScreensaverConfig {
  /** 空闲检测开启。 */
  enabled: boolean
  /** 空闲多少分钟后进入屏保。 */
  idleMinutes: number
  /** 注册系统屏保前备份的原注册表值,取消注册时恢复。内部字段,不暴露给 UI。 */
  systemScreensaverBackup: Record<string, string> | null
}

export interface AppearanceConfig {
  /** 主窗口壁纸(裁剪后的图片 + cover 布设偏移)。 */
  window: WallpaperSpec
  /** 手机端 PWA 壁纸。 */
  phone: WallpaperSpec
  /** 屏保壁纸。 */
  screensaver: WallpaperSpec
  /** 壁纸遮罩强度 0~0.9(保证文字可读)。 */
  mask: number
}

export interface WallpaperSpec {
  /** 壁纸文件路径(裁剪后的成品,null = 默认深色)。 */
  path: string | null
  /** cover 模式下布设偏移(0~1,0.5 = 居中)。 */
  position: { x: number; y: number }
}

export interface RemoteConfig {
  /** 局域网远程网关开关。 */
  enabled: boolean
  /** 网关监听端口。 */
  port: number
  /** 监听地址:0.0.0.0 = 全部网卡(默认);或具体局域网 IP = 只暴露该网卡。 */
  bindHost: string
  /** 用 HTTPS(自签证书)提供远程访问:手机信任证书后才能注册 PWA 离线外壳。 */
  https: boolean
  /** 桌面端一键暂停:临时断开所有远程连接(保留令牌与设备,恢复后原样可用)。 */
  paused: boolean
  /** 锁屏/睡眠时自动暂停远程访问(解锁后需桌面端手动恢复)。 */
  pauseOnLock: boolean
  /** 被桌面端拉黑的设备:令牌正确也拒绝(识别依赖客户端自报的设备标识)。 */
  blacklistedDevices: Array<{ id: string; label: string; address: string; blockedAt: number }>
  /** Bearer 令牌(首次启用时自动生成)。 */
  token: string
  /** 远程访问过期时间;null 表示不自动过期(不建议长期启用)。 */
  expiresAt: number | null
  /** 已连接过的远程设备(paused = 桌面端已暂停该设备;blacklistedDevices 为拉黑名单)。 */
  approvedDevices: Array<{ id: string; label: string; address: string; approvedAt: number; lastSeenAt: number; paused?: boolean }>
  /** 手机新对话可直接选择的目录，已有工作区另由 Harness 提供。 */
  presetWorkspaceRoots: string[]
}

export interface QQBotConfig {
  /** QQ 机器人开关(需在 QQ 开放平台注册并填入 appId/appSecret)。 */
  enabled: boolean
  /** QQ 开放平台机器人 AppID。 */
  appId: string
  /** QQ 开放平台机器人 AppSecret。 */
  appSecret: string
  /**
   * 允许的用户 openid(逗号分隔)。**留空 = 不限制**(放行所有能发消息给机器人的人)。
   *
   * QQ 开放平台的 openid 识别需要企业主体,个人主体拿不到自己的 openid,若留空即锁死
   * 则机器人对普通用户永远不可用。因此留空时的访问控制落在平台侧——必须关闭机器人的
   * 「允许被添加为好友」,见 acknowledgedFriendSetting。
   * 已配置 = 只放行名单内的 openid,其余静默忽略并记入审计/自检。
   */
  allowedUserIds: string
  /**
   * 是否已确认在 QQ 开放平台关闭了机器人的「允许被添加为好友」。
   *
   * 这是 QQ 通道对普通用户(个人主体)唯一可用的访问控制:只有电脑主人能把机器人
   * 加入好友/群,陌生人无法主动私聊。未确认时机器人不启动服务,桌面端首次启用 QQ
   * 时会强制确认一次。
   */
  acknowledgedFriendSetting: boolean
  /**
   * QQ 任务默认工作区/目录:任务命令未指定 @工作区 或 目录: 时使用。
   * 填目录路径(含 / 或 \)按 cwd 处理,否则按工作区标题/ID 匹配。
   */
  defaultTarget: string
  /** 默认对话模式:非指令消息自动进入纯对话(无需先发「进入」)。 */
  autoChat: boolean
  /** 主动汇报:机器人发起的任务完成/失败时主动推送通知。 */
  report: boolean
}

export interface TelegramConfig {
  /** Telegram 机器人开关(需向 @BotFather 申请 token)。 */
  enabled: boolean
  /** BotFather 颁发的机器人 token。 */
  token: string
  /**
   * 允许的用户 ID(逗号分隔)。**留空 = 锁定**:机器人不服务任何聊天、不执行任何指令
   * (私聊等于远程操控电脑,只允许桌面端主人自己的 ID;首次使用走「绑定我的 ID」流程)。
   */
  allowedUserIds: string
  /** 默认对话模式:非指令消息自动进入纯对话(无需先发「进入」)。 */
  autoChat: boolean
  /** 主动汇报:机器人发起的任务完成/失败时主动推送通知。 */
  report: boolean
}

export interface UpdaterConfig {
  /** 启动后自动检查新版本。 */
  autoCheck: boolean
}

export interface BotPromptConfig {
  /** 工作模式(任务/指令)提示词:agent 以助手身份工作。空 = 不注入。 */
  taskPrompt: string
  /** 对话模式提示词:agent 以朋友身份聊天。空 = 不注入。 */
  chatPrompt: string
  /** 自定义角色设定(对话模式时叠加在 chatPrompt 前);空 = 不启用。 */
  character: string
}

export interface UsageConfig {
  /** 费用倍率(1 = 官方价;自定义中转站可按实际价格调整)。 */
  multiplier: number
  /** 输入单价 ¥/百万 token(默认 DeepSeek 官方价)。 */
  inputPricePerM: number
  /** 输出单价 ¥/百万 token(默认 DeepSeek 官方价)。 */
  outputPricePerM: number
  /** 缓存命中单价 ¥/百万 token(默认 DeepSeek 官方价)。 */
  cachePricePerM: number
  /**
   * 每日预算上限(元,与上面的单价同口径;**0 = 不限额**,默认不限额,不锁住现有用户)。
   * 按**本地日期**跨天重置(不是固定 86400 秒累加);达到 80% 提醒一次,超限按 onExceed 处理。
   */
  dailyBudget: number
  /** 每月预算上限(元;0 = 不限额),按**本地月份**跨月重置。 */
  monthlyBudget: number
  /** 超限动作:notify = 只提醒;block = 提醒并拒绝新的任务启动(机器人 / 队列 / 定时)。 */
  onExceed: 'notify' | 'block'
}

export interface ActivityRecord {
  id: string
  type: 'task' | 'chat' | 'scheduled' | 'screensaver' | 'workflow'
  /**
   * 来源:desktop = 桌面端发起的任务;pwa = 手机 PWA;qq / telegram = 机器人通道;
   * system = 无归属任务;**web = 内嵌 Web UI / 手机网页里直接发起的会话**——这类会话不经过
   * 命令处理器,活动行由事件中枢(见 event-hub.ts)派生,事件流区分不出内嵌页与手机页,
   * 故合并为一种来源。
   */
  source: 'desktop' | 'pwa' | 'qq' | 'telegram' | 'system' | 'web'
  workspace: string | null
  sessionId: string | null
  status: 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'
  title: string
  lastEvent: string
  createdAt: number
  updatedAt: number
}

export interface WorkspaceMemory {
  enabled: boolean
  summary: string
  conventions: string
  commands: string
  notes: string
  updatedAt: number
}

export interface AuditEntry {
  id: string
  time: number
  type: string
  sessionId?: string
  activityId?: string
  detail: string
}

export interface NotificationConfig {
  enabled: boolean
  approval: boolean
  question: boolean
  taskDone: boolean
  taskFail: boolean
  /** 发现新版本可用时提示。 */
  update: boolean
  quietHoursEnabled: boolean
  quietStart: number
  quietEnd: number
  urgentBypassQuiet: boolean
}

export interface TaskQueueEntry {
  id: string
  description: string
  sessionId: string | null
  status: 'queued' | 'running' | 'failed' | 'completed' | 'cancelled'
  attempts: number
  maxAttempts: number
  nextAttemptAt: number | null
  error?: string
  workspace: string | null
  source: string
  channel: string
  userId: string
  pushTarget?: { scope: string; targetId: string } | null
  createdAt: number
  updatedAt: number
}

export interface AppConfig {
  harness: HarnessConfig
  screensaver: ScreensaverConfig
  appearance: AppearanceConfig
  remote: RemoteConfig
  qq: QQBotConfig
  telegram: TelegramConfig
  updater: UpdaterConfig
  window: { width: number; height: number }
  /** 机器人对话模式持久化:channel:userId → 固定对话会话(重启后继续同一会话)。 */
  chatSessions: Record<string, { sessionId: string; label: string }>
  /** 无工作区任务的"默认任务会话"映射(channel:userId → 固定会话;重启后继续复用,不再另开)。 */
  defaultTaskSessions: Record<string, { sessionId: string }>
  /** 已自动命名过的对话会话(进程内去重;重启后保留,避免重复用新首句覆盖标题)。 */
  namedChatSessions: string[]
  bot: BotPromptConfig
  /** 定时任务(桌面端调度,重启保留)。 */
  scheduledTasks: Array<{
    id: string
    channel: string
    userId: string
    pushTarget?: { scope: string; targetId: string } | null
    description: string
    delay: { kind: 'once'; delayMs: number } | { kind: 'daily'; hours: number; minutes: number }
    nextAt: number
  }>
  /** 用量与费用估算配置。 */
  usage: UsageConfig
  /** 任务执行记录,用于队列状态/失败重试/历史展示。 */
  taskHistory: Array<{
    id: string
    description: string
    sessionId: string | null
    status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
    attempts: number
    error?: string
    createdAt: number
    updatedAt: number
  }>
  notifications: NotificationConfig
  /** 任务调度队列(串行执行 + 失败指数退避重试,重启保留)。 */
  taskQueue: TaskQueueEntry[]
  /** 跨入口统一活动记录。 */
  activities: ActivityRecord[]
  /** 工作区路径到本地记忆的映射。 */
  workspaceMemories: Record<string, WorkspaceMemory>
  /** 本地审计时间线,不含模型请求正文。 */
  auditLog: AuditEntry[]
}

const DEFAULTS: AppConfig = {
  harness: {
    command: HARNESS_COMMAND,
    autoStart: true,
    restartOnCrash: true,
    stopOnQuit: true,
    dshHome: null,
    // 默认工作目录:独立目录,避免 agent 把产物写进应用安装目录或主目录。
    cwd: join(homedir(), 'dsh-workspace'),
  },
  screensaver: {
    enabled: false,
    idleMinutes: 5,
    systemScreensaverBackup: null,
  },
  appearance: {
    window: { path: null, position: { x: 0.5, y: 0.5 } },
    phone: { path: null, position: { x: 0.5, y: 0.5 } },
    screensaver: { path: null, position: { x: 0.5, y: 0.5 } },
    mask: 0.55,
  },
  remote: {
    enabled: false,
    port: 3082,
    bindHost: '0.0.0.0',
    https: false,
    paused: false,
    pauseOnLock: true,
    blacklistedDevices: [],
    token: '',
    expiresAt: null,
    approvedDevices: [],
    presetWorkspaceRoots: [],
  },
  qq: {
    enabled: false,
    appId: '',
    appSecret: '',
    allowedUserIds: '',
    acknowledgedFriendSetting: false,
    defaultTarget: '',
    autoChat: false,
    report: false,
  },
  telegram: {
    enabled: false,
    token: '',
    allowedUserIds: '',
    autoChat: false,
    report: false,
  },
  updater: {
    autoCheck: true,
  },
  window: { width: 1280, height: 800 },
  chatSessions: {},
  defaultTaskSessions: {},
  namedChatSessions: [],
  scheduledTasks: [],
  bot: {
    taskPrompt: '',
    chatPrompt: '你现在是用户的朋友。请用轻松、亲切、口语化的语气聊天,像朋友一样自然,不要过于正式。',
    character: '',
  },
  usage: {
    multiplier: 1,
    inputPricePerM: 2,
    outputPricePerM: 8,
    cachePricePerM: 0.5,
    // 默认不限额:预算闸门只对显式设置了上限的用户生效(见 remote-commands 的预算评估)。
    dailyBudget: 0,
    monthlyBudget: 0,
    onExceed: 'notify',
  },
  taskHistory: [],
  notifications: { enabled: true, approval: true, question: true, taskDone: true, taskFail: true, update: true, quietHoursEnabled: false, quietStart: 22, quietEnd: 8, urgentBypassQuiet: true },
  taskQueue: [],
  activities: [],
  workspaceMemories: {},
  auditLog: [],
}

/**
 * 进程内当前配置仓库。
 *
 * 不持有配置的转发层(如 EventHub)需要读写活动表,而它们的构造点在入口文件里、只拿到
 * harness;这里由 ConfigStore 在构造时登记自己,让这类层按需取用,不必为了一个引用去改
 * 入口的装配顺序。同一进程只会创建一个 ConfigStore(入口 whenReady 里一次)。
 */
let activeStore: ConfigStore | null = null

/** 当前进程的配置仓库(尚未创建时返回 null)。 */
export function activeConfigStore(): ConfigStore | null {
  return activeStore
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function merge<T>(base: T, patch: Partial<T>): T {
  const out = { ...base } as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    const previous = out[key]
    out[key] = record(previous) && record(value) ? merge(previous, value) : value
  }
  return out as T
}

// 只冻结自己的副本。读配置的高频路径（例如网关认证）无需每次都复制任务和历史记录。
function freezeSnapshot<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSnapshot(child)
    Object.freeze(value)
  }
  return value
}

function checkShape(value: unknown, defaults: unknown, path = 'config'): void {
  if (defaults === null) return // 可空字段在下面逐项检查
  if (Array.isArray(defaults)) {
    if (Array.isArray(value)) return
  } else if (record(defaults)) {
    if (record(value)) {
      for (const [key, sample] of Object.entries(defaults)) checkShape(value[key], sample, path + '.' + key)
      return
    }
  } else if (typeof value === typeof defaults && (typeof value !== 'number' || Number.isFinite(value))) return
  throw new Error(`配置字段 ${path} 格式错误`)
}

/** 主文件、轮换备份、导入和更新共用迁移和校验，绝不在正式配置上迁移。 */
function prepare(raw: unknown, repair = false): AppConfig {
  if (!record(raw) || !Object.keys(DEFAULTS).some(key => Object.hasOwn(raw, key))) {
    throw new Error('文件中没有可用的配置分区')
  }
  const config = merge(structuredClone(DEFAULTS), structuredClone(raw) as Partial<AppConfig>)
  Reflect.deleteProperty(config, 'preview')
  // 兼容曾把定时任务数组写成 {0:...} 的旧版本。
  if (record(config.scheduledTasks)) config.scheduledTasks = Object.values(config.scheduledTasks) as AppConfig['scheduledTasks']
  checkShape(config, DEFAULTS)
  const { harness, remote, appearance, screensaver, window } = config
  for (const key of ['mode', 'port', 'url', 'launchToken']) Reflect.deleteProperty(harness, key)
  if (!record(raw.qq) || !Object.hasOwn(raw.qq, 'acknowledgedFriendSetting')) {
    config.qq.acknowledgedFriendSetting = config.qq.enabled
  }
  const legacy = record(raw.appearance) ? raw.appearance : {}
  if (appearance.window.path === null && typeof legacy.windowWallpaper === 'string') appearance.window.path = legacy.windowWallpaper
  if (appearance.screensaver.path === null && typeof legacy.screensaverWallpaper === 'string') appearance.screensaver.path = legacy.screensaverWallpaper
  Reflect.deleteProperty(appearance, 'windowWallpaper')
  Reflect.deleteProperty(appearance, 'screensaverWallpaper')

  if (![harness.cwd, harness.dshHome, appearance.phone.path, appearance.screensaver.path, appearance.window.path]
    .every(path => path === null || typeof path === 'string')) throw new Error('配置中的目录或壁纸路径无效')
  const backup = screensaver.systemScreensaverBackup
  if (backup !== null && (!record(backup) || !Object.values(backup).every(v => typeof v === 'string'))) {
    throw new Error('系统屏保备份无效')
  }
  if (![window.width, window.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 65535) ||
      appearance.mask < 0 || appearance.mask > 0.9 || screensaver.idleMinutes <= 0) throw new Error('窗口、屏保或遮罩设置无效')
  if (!Number.isInteger(remote.port) || remote.port < 1 || remote.port > 65535 || !remote.bindHost.trim() ||
      (remote.expiresAt !== null && !Number.isFinite(remote.expiresAt))) throw new Error('远程访问设置无效')
  for (const device of [...remote.approvedDevices, ...remote.blacklistedDevices]) {
    if (!record(device) || typeof device.id !== 'string' || !device.id ||
        ('paused' in device && typeof device.paused !== 'boolean')) throw new Error('设备列表无效')
  }
  if (![...remote.presetWorkspaceRoots, ...config.namedChatSessions].every(v => typeof v === 'string') ||
      ![...Object.values(config.chatSessions), ...Object.values(config.defaultTaskSessions),
        ...Object.values(config.workspaceMemories), ...config.activities, ...config.auditLog,
        ...config.taskQueue, ...config.taskHistory].every(record)) throw new Error('配置列表格式无效')
  for (const task of config.scheduledTasks) {
    if (!record(task) || !record(task.delay) || !Number.isFinite(task.nextAt) || typeof task.description !== 'string' ||
        typeof task.channel !== 'string' || typeof task.userId !== 'string' || typeof task.id !== 'string' ||
        !(task.delay.kind === 'once' ? Number.isFinite(task.delay.delayMs) :
          task.delay.kind === 'daily' && Number.isFinite(task.delay.hours) && Number.isFinite(task.delay.minutes))) {
      throw new Error('定时任务无效')
    }
  }
  if (harness.repairCommand !== undefined && typeof harness.repairCommand !== 'string') throw new Error('待修复命令格式无效')
  try {
    harness.command = managedCommand(harness.command)
  } catch (error) {
    if (!repair) throw error
    // 没有可用备份时保留原文给本地抽屉修复。窗口尺寸等无关写入仍能正常完成。
    harness.repairCommand = harness.command
    harness.command = HARNESS_COMMAND
  }
  if (harness.repairCommand !== undefined) harness.autoStart = false
  return freezeSnapshot(config)
}

function readConfig(path: string, repair = false): AppConfig {
  return prepare(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')), repair)
}

/** 可分享文件只包含这些无自由文本的偏好。导入同样只接收这些字段，避免混入本机状态。 */
function portableSettings(raw: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const fields = {
    window: ['width', 'height'],
    appearance: ['mask'],
    screensaver: ['enabled', 'idleMinutes'],
    notifications: Object.keys(DEFAULTS.notifications),
    updater: ['autoCheck'],
  }
  for (const [section, keys] of Object.entries(fields)) {
    const source = raw[section]
    if (source === undefined) continue
    if (!record(source)) throw new Error('配置分区格式错误 ' + section)
    const entries = keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]])
    if (entries.length > 0) result[section] = Object.fromEntries(entries)
  }
  return result
}

export class ConfigStore {
  /** 只有从有效主文件读取或成功写入后，才可以轮换上一版。 */
  private rotate = false
  private config: AppConfig
  private readonly path: string
  private readonly db: LocalDb
  /** 本次启动是否发生了配置恢复(损坏隔离 / 备份回退),供界面提示用户。 */
  private recoveryNotice: string | null = null

  constructor() {
    this.path = join(app.getPath('userData'), 'config.json')
    this.config = this.load()
    this.db = new LocalDb(app.getPath('userData'))
    // 登记为进程内当前实例(见上方 activeConfigStore 的说明)。入口现在会显式把
    // config 注入 EventHub,这条是给"只拿到 harness 的转发层"兜底用的;漏掉赋值会让
    // activeConfigStore() 恒为 null,派生活动静默不落库。
    activeStore = this
    // 本地库损坏被隔离重建时,把两处提示合并——用户需要知道"历史记录被重置了、原文件在哪"。
    const dbRecovered = this.db.recoveredFrom()
    if (dbRecovered !== null) {
      const dbNotice = `本地数据库损坏,已隔离到 ${dbRecovered} 并重建(活动记录、审计与任务队列历史已重置)。`
      this.recoveryNotice = this.recoveryNotice === null ? dbNotice : `${this.recoveryNotice}\n${dbNotice}`
    }
    try {
      this.migrateLegacyData()
    } catch (error) {
      console.error('[config] 旧数据迁移失败', String(error))
      this.recoveryNotice = [this.recoveryNotice, '旧数据未完成迁移，请检查数据目录。'].filter(Boolean).join('\n')
    }
  }

  /** 配置恢复提示(无恢复时返回 null)。界面据此告知用户文件已隔离、旧文件在哪。 */
  takeRecoveryNotice(): string | null {
    const notice = this.recoveryNotice
    this.recoveryNotice = null
    return notice
  }

  /** 首次启用 SQLite 时,把旧 JSON 中的活动/审计/队列一次性导入,之后数据源切换为 local.db。 */
  private migrateLegacyData(): void {
    if (this.config.activities.length === 0 && this.config.auditLog.length === 0 && this.config.taskQueue.length === 0) return
    this.db.migrateFromLegacy(this.config.activities, this.config.auditLog, this.config.taskQueue)
    if (this.db.activities().length > 0 || this.db.auditList().length > 0 || this.db.taskQueue().length > 0) {
      // 导入成功后清空 JSON 中的重复数据,避免双重维护。
      this.commit({ ...this.config, activities: [], auditLog: [], taskQueue: [] })
    }
  }

  private load(): AppConfig {
    const backup = this.path + '.bak'
    if (!existsSync(this.path) && !existsSync(backup)) return freezeSnapshot(structuredClone(DEFAULTS))
    let detail = '主配置文件缺失。'
    if (existsSync(this.path)) {
      try {
        const config = readConfig(this.path)
        this.rotate = true
        if (config.harness.repairCommand !== undefined) this.recoveryNotice = '启动命令待修复，请在本地设置的「Harness 服务」中修改。'
        return config
      } catch (error) {
        console.error('[config] 配置校验失败', String(error))
        const broken = this.path + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-')
        try {
          copyFileSync(this.path, broken)
          detail = `主配置无效，原文件已另存到 ${broken}。`
        } catch {
          detail = '主配置无法读取或校验失败，未能另存原文件。'
        }
      }
    }
    if (existsSync(backup)) {
      try {
        const config = readConfig(backup)
        this.recoveryNotice = detail + '已从上一次备份恢复设置。请复核远程访问和启动设置。'
        return config
      } catch (error) {
        console.warn('[config] 备份校验失败', String(error))
      }
    }
    this.recoveryNotice = detail + '没有可用备份，已停用自动启动。请在本地设置的「Harness 服务」中修复。'
    try {
      return readConfig(this.path, true)
    } catch {
      const defaults = structuredClone(DEFAULTS)
      defaults.harness.autoStart = false
      return freezeSnapshot(defaults)
    }
  }

  get(): AppConfig {
    return this.config
  }

  /** 配置文件路径,仅用于本地备份与诊断元数据。 */
  filePath(): string {
    return this.path
  }

  exportSafe(target: string): void {
    const preferences = portableSettings({ ...this.config })
    writeFileSync(target, JSON.stringify(preferences, null, 2), 'utf8')
  }

  /** 跨机默认只导入偏好。可信本机恢复须显式选择，始终保留本机凭据、访问授权和系统屏保备份。 */
  importSafe(source: string, mode: 'portable' | 'local' = 'portable'): AppConfig {
    const raw: unknown = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''))
    if (!record(raw)) throw new Error('文件内容不是配置对象')
    const patch = portableSettings(raw)
    if (mode === 'local') {
      for (const key of ['harness', 'appearance', 'usage', 'bot', 'workspaceMemories', 'scheduledTasks',
        'chatSessions', 'defaultTaskSessions', 'namedChatSessions', 'taskHistory']) {
        if (Object.hasOwn(raw, key)) patch[key] = raw[key]
      }
      if (record(raw.remote) && Object.hasOwn(raw.remote, 'presetWorkspaceRoots')) {
        patch.remote = { presetWorkspaceRoots: raw.remote.presetWorkspaceRoots }
      }
    }
    if (!Object.keys(patch).length) throw new Error('文件中没有可用的配置分区，已取消导入')
    const next = merge(this.config, patch as Partial<AppConfig>)
    if (record(patch.harness) && Object.hasOwn(patch.harness, 'command') && patch.harness.repairCommand === undefined) {
      delete next.harness.repairCommand
    }
    return this.commit(next)
  }

  /** 本地文件可能含路径、任务和会话标识，不能当作可分享的偏好。 */
  backup(): string {
    const target = join(dirname(this.path), `config.backup-local-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    const local = structuredClone(this.config)
    local.remote.token = ''
    local.qq.appSecret = ''
    local.telegram.token = ''
    writeFileSync(target, JSON.stringify(local, null, 2), 'utf8')
    return target
  }

  /** 返回最近活动,供远程网关和任务恢复使用(SQLite)。 */
  activities(): ActivityRecord[] {
    return [...this.db.activities()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** 更新或创建一条活动(SQLite)。 */
  upsertActivity(activity: ActivityRecord): void {
    this.db.upsertActivity(activity)
  }

  /** 添加本地审计摘要,不记录请求正文(SQLite)。 */
  appendAudit(entry: Omit<AuditEntry, 'id'>): void {
    this.db.appendAudit(entry)
  }

  /** 审计时间线列表(SQLite)。 */
  auditList(): AuditEntry[] {
    return this.db.auditList()
  }

  /** 读取指定工作区的本地记忆。 */
  memory(path: string): WorkspaceMemory {
    return this.config.workspaceMemories[path] ?? { enabled: false, summary: '', conventions: '', commands: '', notes: '', updatedAt: 0 }
  }

  /** 任务调度队列(按创建时间排序,活跃项在前;SQLite)。 */
  taskQueue(): TaskQueueEntry[] {
    return this.db.taskQueue()
  }

  /** 更新或插入一条队列项。活跃项全保留;已结束项只留最近 100 条(SQLite)。 */
  upsertTaskQueueEntry(entry: TaskQueueEntry): void {
    this.db.upsertTaskQueueEntry(entry)
  }

  /** 调用方拿到结果时，磁盘和内存均已确认。数组分区整体替换。 */
  update<K extends keyof AppConfig>(section: K, patch: Partial<AppConfig[K]>): AppConfig[K] {
    const next = { ...this.config }
    next[section] = (Array.isArray(patch) ? patch : merge(this.config[section], patch)) as AppConfig[K]
    if (section === 'harness' && Object.hasOwn(patch, 'command')) delete next.harness.repairCommand
    return this.commit(next)[section]
  }

  private commit(next: AppConfig): AppConfig {
    const candidate = prepare(next)
    if (!this.save(candidate)) throw new Error('桌面端设置未保存，请检查数据目录是否可写。')
    this.config = candidate
    this.rotate = true
    return candidate
  }

  /** 轮换已校验的内存快照，绝不重新复制可能已损坏的主文件。两次替换都在同目录完成。 */
  private save(candidate: AppConfig): boolean {
    const tmp = this.path + '.tmp'
    const backup = this.path + '.bak'
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      writeFileSync(tmp, JSON.stringify(candidate, null, 2), { flush: true })
      if (this.rotate) {
        writeFileSync(backup + '.tmp', JSON.stringify(this.config, null, 2), { flush: true })
        renameSync(backup + '.tmp', backup)
      }
      renameSync(tmp, this.path)
      return true
    } catch (error) {
      console.error('[config] 保存失败', String(error))
      for (const path of [tmp, backup + '.tmp']) {
        try { rmSync(path, { force: true }) } catch { /* 保留原始错误 */ }
      }
      return false
    }
  }

  /** 应用退出时关闭 SQLite 连接。 */
  close(): void {
    this.db.close()
  }
}
