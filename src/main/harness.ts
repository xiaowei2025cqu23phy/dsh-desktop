/** 每次启动都只信任本次子进程的 dsh web 启动行。 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { closeSync, existsSync, mkdirSync, openSync, readSync, unlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import { HarnessClient, HarnessError } from './client'
import type { HarnessConfig } from './config'
import { HARNESS_VERSION } from './rpc-protocol'
import { installSettingsBundle, resolvedDshHome, webPatchIndex } from './settings-bundle'

export type HarnessState = 'idle' | 'starting' | 'running' | 'stopping' | 'stopped' | 'error'

// Windows 上 npm 首次解析 0.3 包的依赖树可能超过 5 分钟。URL 到达后单独计登录超时。
const INSTALL_TIMEOUT_MS = 20 * 60_000
const LAUNCH_TIMEOUT_MS = 5 * 60_000
const LOGIN_TIMEOUT_MS = 60_000

export interface HarnessStatus {
  state: HarnessState
  /** 不带查询参数。启动行到达前和进程结束后为空。 */
  baseUrl: string
  error: string | null
  managed: boolean
  pid: number | null
  modelsRevision: number
}

interface LaunchDiagnostics {
  launcher: 'node' | 'npx' | 'dsh' | 'custom'
  externalNode: string | null
  nodeSource: 'command' | 'PATH' | null
  dshHome: string
  settings: 'patch' | 'profile' | 'fallback' | 'off'
  settingsReason: string | null
}

/** 路径探测不能误执行工作区或应用目录里同名的 node。 */
function nodeFromPath(): string | undefined {
  const binary = process.platform === 'win32' ? 'node.exe' : 'node'
  return (process.env.PATH ?? '').split(delimiter).map(dir => dir.replace(/^"(.*)"$/, '$1'))
    .filter(isAbsolute).map(dir => join(dir, binary)).find(path => existsSync(path))
}

interface ManagedProcess {
  child: ChildProcess
  testingSettings: boolean
  file: string
  offset: number
  partial: Buffer
  timer?: NodeJS.Timeout
  endpoint?: { client: HarnessClient; token: string }
}

export class HarnessManager extends EventEmitter {
  state: HarnessState = 'idle'
  error: string | null = null
  readonly logs: string[] = []
  private current: ManagedProcess | null = null
  private restartTimer?: NodeJS.Timeout
  private restartAttempts = 0
  private transition = Promise.resolve()
  private settingsFailure: string | null = null
  private launch: LaunchDiagnostics | null = null

  /** 只报告本次实际选择的启动方式，绝不为诊断重放用户自定义命令或参数。 */
  runtimeDiagnostics(): LaunchDiagnostics | null {
    return this.launch ? { ...this.launch } : null
  }

  constructor(private config: HarnessConfig, private readonly settingsBundle?: string) {
    super()
  }

  /** HTTP、事件中枢和交互应答都需要同一个进程的 Cookie 与 clientId。 */
  client(): HarnessClient {
    const client = this.current?.endpoint?.client
    if (!client || this.state !== 'running') throw new HarnessError('not-ready', '托管服务尚未就绪')
    return client
  }

  getLaunchToken(): string | null {
    return this.current?.endpoint?.token ?? null
  }

  baseUrl(): string {
    return this.current?.endpoint?.client.baseUrl ?? ''
  }

  /** 地址与令牌一起读取，避免重启或切换预览时串用其他进程的凭据。 */
  webUiUrl(): string | null {
    const endpoint = this.current?.endpoint
    return this.state === 'running' && endpoint ? `${endpoint.client.baseUrl}/?token=${endpoint.token}` : null
  }

  status(): HarnessStatus {
    return {
      state: this.state, baseUrl: this.baseUrl(), error: this.error,
      managed: true, pid: this.current?.child.pid ?? null,
      modelsRevision: this.current?.endpoint?.client.modelsRevision ?? 0,
    }
  }

  private report(state: HarnessState, error: string | null = null): void {
    this.state = state
    this.error = error
    this.emit('status', this.status())
  }

  updateConfig(next: HarnessConfig): void {
    const restart = next.command !== this.config.command || next.repairCommand !== this.config.repairCommand ||
      next.dshHome !== this.config.dshHome || next.cwd !== this.config.cwd
    this.config = next
    if (restart && (this.current || next.autoStart)) void this.restart()
  }

  /** 串行化设置变更、重启和退出，旧进程的 exit/异步就绪检查不能修改新状态。 */
  start(manual = false): Promise<void> {
    this.transition = this.transition.then(() => {
      if (manual || this.config.autoStart) this.spawnManaged()
    })
    return this.transition
  }

  restart(): Promise<void> {
    this.transition = this.transition.then(async () => {
      await this.stopManaged()
      this.settingsFailure = null
      this.spawnManaged()
    })
    return this.transition
  }

  stop(): Promise<void> {
    this.transition = this.transition.then(() => this.stopManaged())
    return this.transition
  }

  private async stopManaged(failure?: string): Promise<void> {
    clearTimeout(this.restartTimer)
    this.restartTimer = undefined
    const run = this.current
    if (run) {
      this.current = null
      clearTimeout(run.timer)
      run.endpoint?.client.dispose()
      this.report('stopping')
      await terminate(run.child)
      removeOutput(run.file)
    }
    if (failure) this.report('error', failure)
    else this.report('stopped')
  }

  private spawnManaged(): void {
    if (this.current) return
    this.launch = null
    clearTimeout(this.restartTimer)
    this.restartTimer = undefined
    // npx/CLI 在 Windows 使用管道时可能不输出登录 URL。每次独占新文件，避免复用旧凭据。
    const file = join(tmpdir(), `dsh-desktop-${randomUUID()}.out.log`)
    try {
      if (this.config.repairCommand !== undefined) throw new Error('请先在桌面设置中修复启动命令')
      const template = managedCommand(this.config.command)
      const [command, ...args] = splitCommand(template)
      const cwd = this.config.cwd?.trim() || join(homedir(), 'dsh-workspace')
      mkdirSync(cwd, { recursive: true })
      const env = { ...process.env }
      if (this.config.dshHome) env.DSH_HOME = this.config.dshHome
      // 桌面端也可能是在另一个 dsh 会话中启动的。
      delete env.DSH_WEB_URL
      delete env.DSH_SESSION_ID
      delete env.DSH_PROFILE_DIR
      delete env.DSH_PROFILE
      const launcher = /(?:^|[\\/])node(?:\.exe)?$/i.test(command) ? 'node'
        : /(?:^|[\\/])npx(?:\.cmd)?$/i.test(command) ? 'npx'
          : /(?:^|[\\/])dsh(?:\.cmd)?$/i.test(command) ? 'dsh' : 'custom'
      const launch: LaunchDiagnostics = {
        launcher, externalNode: null, nodeSource: launcher === 'node' ? 'command' : launcher === 'custom' ? null : 'PATH',
        dshHome: resolvedDshHome(env.DSH_HOME, cwd),
        settings: this.settingsBundle ? 'fallback' : 'off',
        settingsReason: this.settingsFailure ?? (this.settingsBundle ? '自定义命令不支持自动注入设置插件' : null),
      }
      this.launch = launch
      this.log(`启动托管服务（${launcher}）`)
      const installing = launcher === 'npx' && args.includes(`@deepseek-ai/dsh@${HARNESS_VERSION}`)
      if (installing) {
        this.log('首次安装固定版本可能需要几分钟，请等待 dsh web 报告地址')
        env.npm_config_prefer_offline ??= 'true'
      }
      let testingSettings = false
      const index = webPatchIndex(command, args)
      if (this.settingsBundle && !this.settingsFailure && index !== undefined) {
        try {
          const patch = installSettingsBundle(this.settingsBundle, env.DSH_HOME, cwd)
          if (patch) {
            if (process.platform === 'win32' && /[%!\r\n"]/.test(patch)) throw new Error('插件路径包含命令行特殊字符')
            args.splice(index, 0, '--patch', patch)
            testingSettings = true
            this.log('本次启动加载桌面端设置插件')
          }
          launch.settings = patch ? 'patch' : 'profile'
          launch.settingsReason = null
        } catch (error) {
          launch.settingsReason = error instanceof Error ? error.message : String(error)
          this.log(`桌面端设置插件不可用，保留本地设置抽屉。原因 ${String(error)}`)
        }
      }
      const fd = openSync(file, 'wx', 0o600)
      let child: ChildProcess
      try {
        const options = { env, cwd, windowsHide: true, stdio: ['ignore', fd, 'pipe'] as ['ignore', number, 'pipe'] }
        // npx.cmd 和批处理需要 cmd；node.exe 直启不经过 shell。
        const batch = process.platform === 'win32' && /(?:\.(cmd|bat)$|^(?:npx|npm|pnpm|yarn)$)/i.test(command)
        child = batch
          ? spawn([command, ...args].map(quote).join(' '), { ...options, shell: true })
          : spawn(command, args, options)
      } finally {
        closeSync(fd)
      }
      const run: ManagedProcess = { child, file, offset: 0, partial: Buffer.alloc(0), testingSettings }
      this.current = run
      // npx 和 dsh 启动器可能另外选择解释器，将 PATH 探测与直启的 Node 明确区分。
      const node = launch.nodeSource === 'command' ? command : launch.nodeSource === 'PATH' ? nodeFromPath() : null
      if (node) {
        const probeEnv = { ...env }
        delete probeEnv.NODE_OPTIONS
        execFile(node, ['--version'], { cwd, env: probeEnv, windowsHide: true, timeout: 4000 }, (error, stdout) => {
          if (!error && /^v\d+\.\d+\.\d+$/.test(stdout.trim())) launch.externalNode = stdout.trim()
        })
      }
      // stderr 只供诊断。即使包含形似启动行的警告，也不能成为登录目的地。
      if (child.stderr) {
        createInterface({ input: child.stderr }).on('line', (line) => {
          if (this.current === run) this.log(stripVTControlCharacters(line))
        })
      }
      child.once('error', (error) => this.exited(run, `托管进程错误 ${error.message}`))
      child.once('exit', (code, signal) => this.exited(run, `托管进程退出 (${code ?? signal})`))
      this.report('starting')
      void this.waitReady(run, Date.now() + (installing ? INSTALL_TIMEOUT_MS : LAUNCH_TIMEOUT_MS))
    } catch (error) {
      removeOutput(file)
      this.report('error', `托管进程启动失败，${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private exited(run: ManagedProcess, reason: string): void {
    if (this.current !== run) {
      removeOutput(run.file)
      return
    }
    clearTimeout(run.timer)
    this.readManagedOutputOnce(run)
    removeOutput(run.file)
    this.current = null
    run.endpoint?.client.dispose()
    this.log(reason)
    if (run.testingSettings) {
      this.retryWithoutSettings(reason)
      return
    }
    if (!this.config.restartOnCrash) {
      this.report('error', reason)
      return
    }
    const delay = Math.min(1000 * 2 ** Math.min(++this.restartAttempts, 5), 30000)
    this.report('error', `${reason}，${delay / 1000} 秒后重启`)
    this.restartTimer = setTimeout(() => { void this.start(true) }, delay)
  }

  /** 启动失败时只移除桌面端自己的叠加层。自动重启沿用降级状态，手动重启再尝试。 */
  private retryWithoutSettings(reason: string): void {
    this.settingsFailure = reason
    this.log('服务未就绪，将不带桌面端设置插件重试。可从顶栏打开本地设置。')
    this.spawnManaged()
  }

  private async waitReady(run: ManagedProcess, deadline: number): Promise<void> {
    if (this.current !== run) return
    if (!run.endpoint) {
      this.readManagedOutputOnce(run)
      if (run.endpoint) deadline = Date.now() + LOGIN_TIMEOUT_MS
    }
    if (run.endpoint && await run.endpoint.client.probe()) {
      if (this.current !== run) return
      this.restartAttempts = 0
      run.testingSettings = false
      removeOutput(run.file)
      this.report('running')
      return
    }
    if (this.current !== run) return
    if (Date.now() >= deadline) {
      const error = run.endpoint ? '托管服务登录检查超时，请查看日志' : '启动超时，未收到 dsh web 启动地址，请查看日志'
      this.transition = this.transition.then(async () => {
        if (this.current !== run) return
        if (run.testingSettings) {
          this.log(error)
          await this.stopManaged()
          this.retryWithoutSettings(error)
        } else await this.stopManaged(error)
      })
      return
    }
    run.timer = setTimeout(() => { void this.waitReady(run, deadline) }, run.endpoint ? 800 : 250)
  }

  /** 只处理完整行。跨读取块的 UTF-8 或 token 不能被截断写入日志。 */
  private readManagedOutputOnce(run: ManagedProcess): void {
    let fd: number | undefined
    try {
      fd = openSync(run.file, 'r')
      const buffer = Buffer.allocUnsafe(65536)
      for (;;) {
        const count = readSync(fd, buffer, 0, buffer.length, run.offset)
        if (!count) break
        run.offset += count
        const pending = Buffer.concat([run.partial, buffer.subarray(0, count)])
        let start = 0
        for (let end = pending.indexOf(10); end >= 0; end = pending.indexOf(10, start)) {
          const line = stripVTControlCharacters(pending.toString('utf8', start, end)).trim()
          start = end + 1
          if (!line) continue
          const endpoint = parseLaunchLine(line)
          if (!run.endpoint && endpoint) {
            const { baseUrl, token } = endpoint
            run.endpoint = { token, client: new HarnessClient(baseUrl, () => token) }
          }
          this.log(line)
        }
        run.partial = Buffer.from(pending.subarray(start))
        if (count < buffer.length) break
      }
    } catch (error) {
      if (!run.endpoint) this.log(`读取启动输出失败 ${String(error)}`)
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }

  private log(text: string): void {
    const token = this.getLaunchToken()
    const scrubbed = text.replace(/([?&]token=)[^\s&]*/gi, '$1<redacted-token>')
    const message = token ? scrubbed.replaceAll(token, '<redacted-token>') : scrubbed
    const entry = `[${new Date().toLocaleTimeString()}] ${message}`
    this.logs.push(entry)
    if (this.logs.length > 400) this.logs.shift()
    this.emit('log', entry)
  }
}

/** 只识别 CLI 的权威回环 URL，忽略 npm 输出、任意链接及不完整的 token。 */
export function parseLaunchLine(line: string): { baseUrl: string; token: string } | null {
  const match = /^dsh web:\s+(http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5}))\/\?token=([\w-]{43})$/.exec(line)
  if (!match || Number(match[2]) === 0 || Number(match[2]) > 65535) return null
  return { baseUrl: new URL(match[1]).origin, token: match[3] }
}

function removeOutput(path: string): void {
  // Windows 若仍有写句柄，在进程退出时再次清理。
  try { unlinkSync(path) } catch { /* 已删除或尚未释放 */ }
}

async function terminate(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') {
    // npx 和 cmd 会产生子进程。只终止本次 spawn 的进程树。
    await new Promise<void>((resolve) => {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, (error) => {
        if (error && child.exitCode === null) child.kill()
        resolve()
      })
    })
  } else {
    child.kill()
  }
}

/** 迁移已保存的官方 npx 命令，保留自定义可执行文件和参数。 */
export function managedCommand(template: string): string {
  if (/[\r\n\0]/.test(template) || /["']/.test(template.replace(/"[^"]*"|'[^']*'/g, ''))) {
    throw new Error('启动命令包含换行、空字符或未闭合的引号')
  }
  const parts = splitCommand(template.trim())
  // 先检验原始程序名。剥离受托管的选项后，绝不能把参数提升为可执行文件。
  if (!parts[0]?.trim()) throw new Error('启动命令为空')
  if (parts[0].trimStart().startsWith('-')) throw new Error('启动命令缺少可执行文件')
  const result: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const arg = parts[i]
    if (arg === '--port' || arg.startsWith('--port=')) {
      const port = arg === '--port' ? parts[++i] : arg.slice('--port='.length)
      if (!/^(?:\d+|\{port\})$/.test(port)) throw new Error('启动命令中的 --port 需要数字或 {port}')
      continue
    }
    if (arg === '--open' || arg === '--no-open') continue
    result.push(/^@deepseek-ai\/dsh(?:@.*)?$/.test(arg)
      ? `@deepseek-ai/dsh@${HARNESS_VERSION}`
      : arg)
  }
  return [...result, '--port', '0', '--no-open'].map(quote).join(' ')
}

function splitCommand(template: string): string[] {
  return [...template.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
}

function quote(token: string): string {
  return /^[A-Za-z0-9_./:=@%+\\-]+$/.test(token) ? token : '"' + token.replace(/"/g, '""') + '"'
}
