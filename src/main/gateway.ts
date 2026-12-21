/**
 * 局域网远程网关:手机 PWA 通过它访问 harness。
 *
 * - Bearer token 认证(首次生成,设置面板显示 + 二维码配对)。
 * - POST /api/rpc:白名单 RPC 转发到本机 harness。
 * - POST /api/command:Webhook 命令端点 —— 任意 HTTP 客户端(脚本/钉钉群机器人/
 *   Home Assistant 等)POST { text: "指令" } 即可执行远程命令并返回结果。
 * - GET /api/events:SSE 事件流(共享 EventHub 广播,断线重连)。
 * - GET /:伺服手机 PWA 静态页面。
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { createReadStream, readFileSync, existsSync, mkdirSync, readdirSync, writeFileSync, statSync, accessSync, constants, statfsSync } from 'node:fs'
import { dirname, extname, join, resolve, basename } from 'node:path'
import { app, nativeImage } from 'electron'
import type { ConfigStore } from './config'
import type { EventHub } from './event-hub'
import type { HarnessManager } from './harness'
import { parseSchedDelay } from './qq-commands'
import type { RemoteCommandProcessor } from './remote-commands'
import { isRecord } from './remote-util'
import { generateSelfSignedCert, certFingerprint, certCoversHosts } from './tls-cert'
import { isPathAllowed, isSameOrUnder, normPath } from './path-policy'

/** 远程访问配置:直接复用 ConfigStore 的完整结构(监听地址/暂停/黑名单等)。 */
export type RemoteConfig = ReturnType<ConfigStore['get']>['remote']

/** 手机端只放行会话、工作区和模型目录。设置、凭据和 $events/result 不开放透传。 */
const ALLOWED_METHODS = new Set([
  'session.list',
  'session.history',
  'session.events',
  'session.attachment',
  'session.create',
  'session.prompt',
  'session.cancel',
  'session.rename',
  'session.selectModel',
  'models.catalog',
  'session.models',
  'workspace.list',
  'workspace.create',
  'workspace.rename',
  'workspace.archiveSession',
  'workspace.unarchiveSession',
  'llm.models',
  'llm.providers',
  'host.describe',
])

interface RpcBody {
  method?: unknown
  payload?: unknown
}

export class RemoteGateway {
  private server: ReturnType<typeof createServer> | ReturnType<typeof createHttpsServer> | null = null
  private expiryTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * 真正绑定成功的监听地址(null = 未监听)。
   *
   * 单独记一个字段而不是靠 `server !== null` 判断:listen 失败时 server 对象也已创建,
   * 用它判断会把"启动失败"显示成"已监听"。
   */
  private listeningHost: string | null = null
  /** 持久化失败时独立保留拒绝状态，不修改 ConfigStore 的已确认快照。 */
  private runtimeBlock: 'disabled' | 'paused' | null = null
  private temporaryDenied = new Map<string, 'pause' | 'blacklist'>()
  private activeRequests = new Map<ServerResponse, string>()
  onChange?: () => void
  /** 最近一次监听失败的原因。 */
  private lastListenError: string | null = null
  private sseTickets = new Map<string, { deviceId: string; expiresAt: number }>()
  /**
   * 媒体预览 ticket:浏览器 <img>/<video>/<audio>/<a> 无法携带自定义头,只能把凭据放 URL。
   * 因此签发短时效、绑定路径的 ticket 代替全权 token。注意:媒体元素会发多次 Range 请求
   * (拖动进度条/下载),故不能严格「用一次即删」,靠 60 秒 TTL + 路径绑定限制暴露面。
   */
  private mediaTickets = new Map<string, { deviceId: string; path: string; expiresAt: number }>()
  /** 媒体 ticket 有效期(毫秒)。 */
  private static readonly MEDIA_TICKET_TTL_MS = 60_000
  /** 活跃 SSE 连接:暂停/拉黑/撤销/过期时真正断开(否则已建立的连接会继续收到 agent 输出与审批)。 */
  private activeSse = new Set<{ res: ServerResponse; unsubscribe: () => void; deviceId: string }>()
  /** 并发 SSE 连接数上限:超出拒绝并记审计,防止单设备/恶意来源占满。 */
  private static readonly MAX_SSE = 8
  private remoteDir: string
  /** 认证失败计数(防暴力尝试):ip → {count, until}。 */
  private authFails = new Map<string, { count: number; until: number }>()
  /** 已知设备表上限:设备 id 由客户端提供,不设上限会被随机 id 撑爆配置。 */
  private static readonly MAX_KNOWN_DEVICES = 32

  constructor(
    private config: ConfigStore,
    private harness: HarnessManager,
    private events: EventHub,
    private commands?: RemoteCommandProcessor,
  ) {
    this.remoteDir = join(__dirname, '..', 'remote')
  }

  getConfig(): RemoteConfig {
    const config = this.config.get().remote
    if (!this.runtimeBlock && config.expiresAt !== null && Date.now() >= config.expiresAt) this.expire()
    return this.config.get().remote
  }

  /** 只有监听参数变化才重建服务器。令牌轮换在原端口断流并清票。 */
  setConfig(patch: Partial<RemoteConfig>): RemoteConfig {
    const previous = this.getConfig()
    const change = { ...patch }
    if ((change.enabled ?? previous.enabled) && !(change.token ?? previous.token)) {
      change.token = randomBytes(16).toString('hex')
    }
    let next: RemoteConfig
    try {
      next = this.config.update('remote', change)
    } catch (error) {
      // 收紧访问失败时仍在本进程立即生效；不要让一次无关保存悄悄恢复访问。
      if (patch.enabled === false || patch.paused === true || patch.token !== undefined) {
        this.runtimeBlock = patch.enabled === false ? 'disabled' : 'paused'
        this.stop()
        throw new Error('已临时断开，但设置未保存。重启后请复核远程访问。', { cause: error })
      }
      throw error
    }
    const blocked = this.runtimeBlock
    if (patch.enabled !== undefined || patch.paused !== undefined) {
      this.runtimeBlock = null
    }
    if (previous.bindHost !== next.bindHost || previous.port !== next.port || previous.https !== next.https ||
        previous.enabled !== next.enabled || previous.paused !== next.paused || blocked !== this.runtimeBlock) {
      this.restart()
    } else {
      if (previous.token !== next.token) this.disconnect()
      if (previous.expiresAt !== next.expiresAt) this.scheduleExpiry()
    }
    this.onChange?.()
    return this.config.get().remote
  }

  private expire(): void {
    try {
      this.config.update('remote', { enabled: false, expiresAt: null })
    } catch (error) {
      this.runtimeBlock = 'disabled'
      console.error('[gateway] 到期状态未保存，重启后请复核远程访问', String(error))
    }
    this.stop()
  }

  private scheduleExpiry(): void {
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer)
    this.expiryTimer = null
    const { enabled, expiresAt } = this.config.get().remote
    if (!enabled || this.runtimeBlock || expiresAt === null) return
    const delay = expiresAt - Date.now()
    if (delay <= 0) this.expire()
    else this.expiryTimer = setTimeout(() => this.scheduleExpiry(), Math.min(delay, 2_147_483_647))
  }

  /** 局域网可达地址列表(供设置面板显示与二维码)。 */
  lanAddresses(): string[] {
    const result: string[] = []
    for (const [name, entries] of Object.entries(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === 'IPv4' && !entry.internal && usableLanAddress(entry.address, name)) {
          result.push(entry.address)
        }
      }
    }
    return result
  }

  /** 抽屉、托盘、Webhook 和二维码共用实际监听状态。listen 回调之前不发布地址。 */
  state() {
    const config = this.getConfig()
    const enabled = config.enabled && this.runtimeBlock !== 'disabled'
    const paused = config.paused || this.runtimeBlock === 'paused'
    const listenHost = enabled && !paused ? this.listeningHost : null
    const unavailable = enabled && !this.canBind(config.bindHost)
    const error = unavailable ? `原地址 ${config.bindHost} 已不属于本机，请重新选择局域网 IP 后恢复。` : this.lastListenError
    const label = !enabled ? '未启用' : paused ? '已暂停' : error ? '监听失败'
      : listenHost ? '已监听' : this.server ? '正在启动' : '未监听'
    const warning = this.runtimeBlock || this.temporaryDenied.size
      ? '访问限制仅在本次运行生效，未保存到磁盘。重启后请复核。' : null
    const bound = this.server?.address()
    const port = bound && typeof bound === 'object' ? bound.port : config.port
    const addresses = !listenHost || unavailable ? [] :
      listenHost === '0.0.0.0' || listenHost === '::' ? this.lanAddresses() :
        ['127.0.0.1', '::1', 'localhost'].includes(listenHost) ? [] : [listenHost]
    return {
      enabled, paused, label, listenHost, port, addresses, bindHost: config.bindHost,
      https: config.https === true, expiresAt: config.expiresAt,
      lastError: [warning, enabled ? error : null].filter(Boolean).join(' ') || null,
    }
  }

  /** 换网后仅允许原接口，禁止把用户指定的地址自动扩大到所有网卡。 */
  private canBind(host: string): boolean {
    if (['0.0.0.0', '::', 'localhost', '127.0.0.1', '::1'].includes(host)) return true
    return Object.values(networkInterfaces()).some(entries => entries?.some(entry => entry.address === host))
  }

  revalidateBinding(): boolean {
    const { enabled, bindHost } = this.getConfig()
    if (!enabled || this.paused() || this.runtimeBlock) return false
    if (this.canBind(bindHost)) return true
    try {
      this.setPaused(true)
    } catch (error) {
      console.warn('[gateway] 监听地址失效，已临时暂停', String(error))
    }
    return false
  }

  setPaused(paused: boolean): void {
    if (!this.runtimeBlock && this.config.get().remote.paused === paused) return
    if (!paused && !this.canBind(this.config.get().remote.bindHost)) throw new Error('原监听地址已失效，请重新选择局域网 IP 后恢复。')
    this.setConfig({ paused })
    this.config.appendAudit({ time: Date.now(), type: 'remote.paused', detail: paused ? '桌面端暂停远程访问' : '桌面端恢复远程访问' })
  }

  paused(): boolean {
    return this.config.get().remote.paused === true || this.runtimeBlock === 'paused'
  }

  /** 暂停 ↔ 恢复(托盘快捷开关)。 */
  togglePause(): void {
    this.setPaused(!this.paused())
  }

  /** 先截断连接并作废签发的票。若写盘失败，用独立的临时拒绝表保护本次运行。 */
  private restrictDevice(id: string, action: 'pause' | 'blacklist', patch: Partial<RemoteConfig>): void {
    this.disconnect(id)
    try {
      this.config.update('remote', patch)
      this.temporaryDenied.delete(id)
    } catch (error) {
      this.temporaryDenied.set(id, action)
      throw new Error('已临时阻止该设备，设置未保存。重启后请复核。', { cause: error })
    } finally {
      this.onChange?.()
    }
  }

  pauseDevice(id: string): void {
    const remote = this.config.get().remote
    this.restrictDevice(id, 'pause', {
      approvedDevices: remote.approvedDevices.map(device => device.id === id ? { ...device, paused: true } : device),
    })
    this.config.appendAudit({ time: Date.now(), type: 'remote.device.paused', detail: `暂停设备:${id}` })
  }

  resumeDevice(id: string): void {
    const remote = this.config.get().remote
    this.config.update('remote', { approvedDevices: remote.approvedDevices.map(device => device.id === id ? { ...device, paused: false } : device) })
    if (this.temporaryDenied.get(id) === 'pause') this.temporaryDenied.delete(id)
    this.config.appendAudit({ time: Date.now(), type: 'remote.device.resumed', detail: `恢复设备:${id}` })
  }

  blacklistDevice(id: string): void {
    const remote = this.config.get().remote
    const known = remote.approvedDevices.find((device) => device.id === id)
    const entry = { id, label: known?.label ?? '未知设备', address: known?.address ?? '', blockedAt: Date.now() }
    this.restrictDevice(id, 'blacklist', {
      approvedDevices: remote.approvedDevices.filter((device) => device.id !== id),
      blacklistedDevices: [...remote.blacklistedDevices.filter((device) => device.id !== id), entry],
    })
    this.config.appendAudit({ time: Date.now(), type: 'remote.device.blacklisted', detail: `拉黑设备:${entry.label} ${entry.address}` })
  }

  unblacklistDevice(id: string): void {
    const remote = this.config.get().remote
    this.config.update('remote', { blacklistedDevices: remote.blacklistedDevices.filter((device) => device.id !== id) })
    if (this.temporaryDenied.get(id) === 'blacklist') this.temporaryDenied.delete(id)
    this.config.appendAudit({ time: Date.now(), type: 'remote.device.unblacklisted', detail: `解除拉黑设备:${id}` })
  }

  blacklistedDevices(): RemoteConfig['blacklistedDevices'] {
    const remote = this.config.get().remote
    const extra = remote.approvedDevices.filter(d => this.temporaryDenied.get(d.id) === 'blacklist')
      .map(d => ({ id: d.id, address: d.address, label: d.label, blockedAt: Date.now() }))
    return [...remote.blacklistedDevices, ...extra]
  }

  /** 认证失败计数(防暴力尝试):同一来源短时间内多次令牌错误 → 拉黑 15 分钟。 */
  private authFailBlocked(remote: string): boolean {
    const entry = this.authFails.get(remote)
    if (entry === undefined) return false
    if (Date.now() >= entry.until) {
      this.authFails.delete(remote)
      return false
    }
    return true
  }

  private noteAuthFail(remote: string): void {
    const entry = this.authFails.get(remote) ?? { count: 0, until: 0 }
    entry.count += 1
    if (entry.count >= 8) {
      entry.count = 0
      entry.until = Date.now() + 15 * 60 * 1000
      console.warn(`[gateway] 远程访问认证失败过多,来源 ${remote} 已临时封锁 15 分钟`)
      this.config.appendAudit({ time: Date.now(), type: 'remote.brute-blocked', detail: `认证失败过多,临时封锁来源:${remote}` })
    }
    this.authFails.set(remote, entry)
    if (this.authFails.size > 200) {
      const now = Date.now()
      for (const [key, value] of this.authFails) {
        if (now >= value.until) this.authFails.delete(key)
      }
    }
  }

  private pairLinks(): Array<{ address: string; url: string }> {
    const { addresses, port } = this.state()
    const { token, https } = this.config.get().remote
    if (!token) return []
    return addresses.map(address => {
      const host = address.includes(':') ? '[' + address + ']' : address
      const server = `${https ? 'https' : 'http'}://${host}:${port}`
      return { address, url: `${server}/?server=${encodeURIComponent(server)}&token=${encodeURIComponent(token)}` }
    })
  }

  pairUrl(): string {
    return this.pairLinks()[0]?.url ?? ''
  }

  async qrDataUrls(): Promise<Array<{ address: string; url: string; dataUrl: string | null }>> {
    const links = this.pairLinks()
    if (!links.length) return []
    const QRCode = require('qrcode') as { toDataURL: (text: string, opts?: object) => Promise<string> }
    const results = await Promise.all(links.map(async link => {
      try {
        return { ...link, dataUrl: await QRCode.toDataURL(link.url, { width: 180, margin: 1 }) }
      } catch {
        return { ...link, dataUrl: null }
      }
    }))
    // 编码期间可能暂停或换令牌。
    const current = new Set(this.pairLinks().map(item => item.url))
    return results.filter(item => current.has(item.url))
  }

  /**
   * 生成/读取 HTTPS 自签证书(缓存到 userData,手机只需信任一次)。
   *
   * 缓存必须按「当前局域网地址是否仍被 SAN 覆盖」校验:换网络/DHCP 续租后 IP 变了,
   * 旧证书的 SAN 不再匹配,手机访问新地址会直接 TLS 失败,而且会连带让 Service Worker
   * (离线外壳)注册不上——界面上的开关却仍显示已启用。因此 SAN 不覆盖当前地址时重新签发。
   */
  private httpsCert(): { key: string; cert: string; fingerprint: string; hosts: string[]; regenerated: boolean } {
    const dir = app.getPath('userData')
    const keyPath = join(dir, 'https-key.pem')
    const certPath = join(dir, 'https-cert.pem')
    const metaPath = join(dir, 'https-cert.json')
    const hosts: Array<{ kind: 'ip' | 'dns'; value: string }> = [
      { kind: 'ip', value: '127.0.0.1' },
      { kind: 'dns', value: 'localhost' },
      ...this.lanAddresses().map((ip) => ({ kind: 'ip' as const, value: ip })),
    ]
    const currentIps = hosts.filter((h) => h.kind === 'ip').map((h) => h.value)

    try {
      if (existsSync(keyPath) && existsSync(certPath) && existsSync(metaPath)) {
        const key = readFileSync(keyPath, 'utf8')
        const cert = readFileSync(certPath, 'utf8')
        const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { ips?: unknown }
        const cached = Array.isArray(meta.ips) ? meta.ips.filter((v): v is string => typeof v === 'string') : []
        if (certCoversHosts(cached, currentIps)) {
          return { key, cert, fingerprint: certFingerprint(cert), hosts: cached, regenerated: false }
        }
        console.log(`[gateway] 局域网地址变化,重新签发 HTTPS 证书(原覆盖 ${cached.join(',') || '无'};现需 ${currentIps.join(',')})`)
      }
    } catch {
      /* 读取/解析失败则重新生成。 */
    }

    const { key, cert } = generateSelfSignedCert(hosts)
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(keyPath, key, 'utf8')
      writeFileSync(certPath, cert, 'utf8')
      writeFileSync(metaPath, JSON.stringify({ ips: currentIps, generatedAt: Date.now() }), 'utf8')
    } catch (error) {
      console.warn('[gateway] HTTPS 证书写盘失败(下次仍会重新生成):', error instanceof Error ? error.message : String(error))
    }
    return { key, cert, fingerprint: certFingerprint(cert), hosts: currentIps, regenerated: true }
  }

  /**
   * 供设置面板显示:当前证书覆盖哪些地址、指纹是什么(手机侧据此核对所信任的证书)。
   *
   * 只读——需要时由 `start()` 签发。这样查看设置面板(含未真正监听时,如已暂停)
   * 不会触发 RSA 生成或写盘。
   */
  httpsCertInfo(): { enabled: boolean; fingerprint: string | null; hosts: string[] } {
    const config = this.getConfig()
    if (config.https !== true) return { enabled: false, fingerprint: null, hosts: [] }
    const dir = app.getPath('userData')
    try {
      const certPath = join(dir, 'https-cert.pem')
      const metaPath = join(dir, 'https-cert.json')
      if (!existsSync(certPath)) return { enabled: true, fingerprint: null, hosts: [] }
      const cert = readFileSync(certPath, 'utf8')
      let hosts: string[] = []
      try {
        const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as { ips?: unknown }
        hosts = Array.isArray(meta.ips) ? meta.ips.filter((v): v is string => typeof v === 'string') : []
      } catch {
        hosts = []
      }
      return { enabled: true, fingerprint: certFingerprint(cert), hosts }
    } catch (error) {
      console.warn('[gateway] 读取 HTTPS 证书信息失败:', error instanceof Error ? error.message : String(error))
      return { enabled: true, fingerprint: null, hosts: [] }
    }
  }

  /**
   * 网络地址变化时让 HTTPS 证书跟上。
   *
   * 为什么需要:证书只在 `start()` 时校验/重签(见 httpsCert 的注释)。若运行中某张
   * 网卡连上并拿到新地址(WLAN 接入、DHCP 续租),证书的 SAN 不覆盖该地址,用新地址
   * 访问会 TLS 失败——而 SAN 不匹配还会连带让 Service Worker(离线外壳)注册不上。
   * 用户不该为了这个去重启应用。
   *
   * 行为:地址集合变化才重新签发;返回 true 表示发生重签,调用方应重启网关让新证书生效
   * (已建立的连接需要重新握手,所以必须重启监听而不是热替换)。
   */
  revalidateHttpsCert(): boolean {
    const config = this.getConfig()
    if (config.https !== true) return false
    const current = this.lanAddresses()
    let cached: string[] = []
    try {
      const meta = JSON.parse(readFileSync(join(app.getPath('userData'), 'https-cert.json'), 'utf8')) as { ips?: unknown }
      cached = Array.isArray(meta.ips) ? meta.ips.filter((v): v is string => typeof v === 'string') : []
    } catch {
      // 没有元数据 —— 走 httpsCert() 的重新签发路径。
    }
    // cached 需要覆盖 current 中的每一个实际局域网地址(127.0.0.1 由 httpsCert 固定加入)。
    const missing = current.filter((ip) => !cached.includes(ip))
    if (missing.length === 0) return false
    console.log(`[gateway] 检测到新的局域网地址 ${missing.join(',')},重新签发 HTTPS 证书`)
    // 注意:httpsCert() 内部对写盘失败只 warn 不抛,所以不能用 try/catch 判断成败 ——
    // 必须回读证书里的 SAN 确认新地址真的写进去了,否则会返回 true 让调用方做无谓的重启。
    try {
      const renewed = this.httpsCert()
      const covered = renewed.hosts
      return missing.every((ip) => covered.includes(ip))
    } catch (error) {
      console.warn('[gateway] 证书重签失败:', error instanceof Error ? error.message : String(error))
      return false
    }
  }

  start(): void {
    if (this.server !== null) return
    let config = this.getConfig()
    if (!config.enabled || config.paused || this.runtimeBlock || !this.revalidateBinding()) return
    const bindHost = config.bindHost
    this.lastListenError = null
    try {
      if (!config.token) config = this.config.update('remote', { token: randomBytes(16).toString('hex') })
      const tls = config.https === true ? this.httpsCert() : null
      const server = tls !== null
        ? createHttpsServer({ key: tls.key, cert: tls.cert }, (req, res) => void this.handle(req, res))
        : createServer((req, res) => void this.handle(req, res))
      this.server = server
      server.on('error', (error) => {
        if (this.server === server) this.listenFailed(bindHost, config.port, error)
      })
      server.listen(config.port, bindHost, () => {
        // stop / restart 可以先于异步 listen 回调发生。
        if (this.server !== server) { server.close(); return }
        const address = server.address()
        this.listeningHost = address && typeof address !== 'string' ? address.address : bindHost
        this.onChange?.()
      })
      this.scheduleExpiry()
    } catch (error) {
      this.listenFailed(bindHost, config.port, error)
    }
  }

  private listenFailed(host: string, port: number, error: unknown): void {
    this.lastListenError = `监听 ${host}:${port} 失败，${error instanceof Error ? error.message : String(error)}`
    this.stop()
    console.error('[gateway]', this.lastListenError)
    this.config.appendAudit({ time: Date.now(), type: 'remote.listen-error', detail: this.lastListenError })
  }

  stop(): void {
    const server = this.server
    this.server = null
    this.listeningHost = null
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer)
    this.expiryTimer = null
    this.disconnect()
    server?.close()
    server?.closeAllConnections()
    this.onChange?.()
  }

  /** 退订与清票共用设备范围；全局暂停、停止及令牌轮换不保留任何旧票。 */
  private disconnect(deviceId?: string): void {
    for (const tickets of [this.sseTickets, this.mediaTickets]) {
      for (const [key, value] of tickets) {
        if (deviceId === undefined || value.deviceId === deviceId) tickets.delete(key)
      }
    }
    for (const [res, id] of this.activeRequests) {
      if (deviceId === undefined || id === deviceId) {
        this.activeRequests.delete(res)
        res.destroy()
      }
    }
    for (const entry of this.activeSse) {
      if (deviceId !== undefined && entry.deviceId !== deviceId) continue
      try { entry.unsubscribe() } catch { /* 退订失败仍需关闭响应 */ }
      try { if (!entry.res.destroyed) entry.res.end() } catch { /* 已关闭 */ }
      this.activeSse.delete(entry)
    }
  }

  restart(): void {
    this.lastListenError = null
    this.stop()
    this.start()
  }

  // ---- 内部 ----

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://remote.local')
      // 手动连接另一台网关时，允许浏览器预检设备标识与名称。
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-dsh-device, x-dsh-device-label')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      const remote = this.getConfig()
      if (!remote.enabled || remote.paused || this.runtimeBlock) {
        // 桌面端暂停期间一律拒绝(通常服务器已停止,这里是竞态窗口内的兜底)。
        this.json(res, 503, { error: 'remote access paused by desktop' })
        return
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      const path = url.pathname

      if (req.method === 'GET' && (path === '/' || path === '/index.html' || path === '/app.js' ||
          path === '/app.css' || path === '/manifest.webmanifest' || path === '/icon.png' ||
          path === '/icon-192.png' || path === '/icon-512.png' || path === '/icon-maskable.png' ||
          path === '/sw.js')) {
        this.serveStatic(path, res)
        return
      }
      res.setHeader('Cache-Control', 'no-store')
      if (path !== '/api/events') {
        this.activeRequests.set(res, this.deviceId(url, req))
        const forget = (): void => { this.activeRequests.delete(res) }
        res.once('finish', forget)
        res.once('close', forget)
      }
      if (req.method === 'GET' && (path === '/wallpaper' || path === '/api/info') && !this.authorized(url, req)) {
        this.json(res, 401, { error: 'unauthorized' })
        return
      }
      if (req.method === 'GET' && path === '/wallpaper') {
        this.serveWallpaper(res)
        return
      }
      if (req.method === 'GET' && path === '/api/wallpapers') {
        this.serveWallpaperList(url, req, res)
        return
      }
      if (req.method === 'POST' && path === '/api/events/ticket') {
        await this.issueSseTicket(url, req, res)
        return
      }
      if (req.method === 'GET' && path === '/api/events') {
        this.serveEvents(url, req, res)
        return
      }
      if (req.method === 'POST' && path === '/api/rpc') {
        await this.handleRpc(url, req, res)
        return
      }
      if (req.method === 'POST' && path === '/api/command' && this.commands !== undefined) {
        await this.handleCommand(url, req, res)
        return
      }
      if (req.method === 'POST' && path === '/api/respond') {
        // 审批/提问应答:关联到当前 $events 连接。
        await this.handleRespond(url, req, res)
        return
      }
      if (req.method === 'POST' && path === '/api/fs/ticket') {
        await this.issueFsTicket(url, req, res)
        return
      }
      if (req.method === 'GET' && path === '/api/fs/stream') {
        await this.serveFsStream(url, req, res)
        return
      }
      if (req.method === 'GET' && path === '/api/tasks') {
        this.serveTaskList(url, req, res)
        return
      }
      if (req.method === 'POST' && path === '/api/action') {
        await this.handleAction(url, req, res)
        return
      }
      if (req.method === 'GET' && path === '/api/info') {
        const spec = this.config.get().appearance.phone
        // 机器人通道的固定对话会话(手机端置顶展示):只认"纯对话"条目,
        // 过滤历史版本误写入的工作区会话(标签不是 (纯对话… 前缀)。
        const chatSessions = this.config.get().chatSessions ?? {}
        const botChatIds = Object.entries(chatSessions)
          .filter(([, e]) => typeof e?.label === 'string' && e.label.startsWith('(纯对话'))
          .map(([, e]) => e.sessionId)
        this.json(res, 200, {
          name: 'dsh-desktop-remote',
          version: app.getVersion(),
          wallpaperPosition: spec.position,
          chatSessionIds: botChatIds,
        })
        return
      }
      // 兼容旧客户端的诊断上报。
      if (req.method === 'POST' && path === '/api/diag' && this.authorization(url, req) === 'ok') {
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(chunk as Buffer)
          if (Buffer.concat(chunks).byteLength > 64 * 1024) break
        }
        let detail = 'pwa diag'
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { error?: unknown; sessionId?: unknown }
          detail = `pwa ${String(req.socket.remoteAddress ?? '?')}: ${String(body.error ?? '').slice(0, 400)}`
        } catch {
          // 非 JSON 上报,保留原始标记。
        }
        this.config.appendAudit({ time: Date.now(), type: 'remote.pwa-diag', detail })
        this.json(res, 200, { ok: true })
        return
      }
      this.json(res, 404, { error: 'not found' })
    } catch (error) {
      this.json(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private authToken(url: URL, req: IncomingMessage): string | null {
    // 优先 Authorization header:令牌不落入 URL(地址栏/浏览器历史/请求日志)更安全。
    const header = req.headers.authorization
    if (header !== undefined && header.startsWith('Bearer ')) return header.slice(7)
    // 兼容保留:部分旧客户端/脚本仍把 token 放 query(如配对链接、媒体流)。风险是 token 会
    // 出现在地址栏与访问日志中,且手机截屏/浏览器历史可能泄露——默认不主动生成这类链接。
    const query = url.searchParams.get('token')
    if (query !== null && query !== '') return query
    return null
  }

  private auditRemote(req: IncomingMessage, detail: string): void {
    this.config.appendAudit({ time: Date.now(), type: 'remote.request', detail: `局域网 ${req.socket.remoteAddress ?? '?'}: ${detail}`.slice(0, 300) })
  }

  /**
   * 访问判定:**有效令牌即访问权**,结果只有 'ok' / 'denied'。
   *
   * 令牌本身就等于完整控制权(能驱动 agent、读文件、应答审批),所以访问与否只由令牌决定;
   * 真正的边界是:仅可信局域网可达(trustedLanClient)、令牌保密、桌面端暂停/拉黑、到期自动关闭。
   * 设备 id(x-dsh-device)只服务两个**桌面端主动动作**:暂停单个设备、拉黑。
   */
  private authorization(url: URL, req: IncomingMessage): 'ok' | 'denied' {
    const remote = req.socket.remoteAddress ?? ''
    if (!trustedLanClient(remote)) return 'denied'
    const token = this.authToken(url, req)
    if (token === null) return 'denied'
    const config = this.getConfig()
    if (!config.enabled || config.paused || this.runtimeBlock) return 'denied'
    if (this.authFailBlocked(remote)) return 'denied'
    if (config.token === '' || token !== config.token) {
      // 令牌错误:计数,短时间多次 → 临时封锁该来源(防暴力尝试)。
      this.noteAuthFail(remote)
      return 'denied'
    }
    this.authFails.delete(remote)
    const deviceId = this.deviceId(url, req)
    if (this.temporaryDenied.has(deviceId)) return 'denied'
    // 黑名单优先于一切(本机回环也不例外):令牌正确也拒绝。
    if (deviceId !== '' && config.blacklistedDevices.some((device) => device.id === deviceId)) {
      this.config.appendAudit({ time: Date.now(), type: 'remote.request', detail: `已拉黑设备尝试连接:${deviceId}` })
      return 'denied'
    }
    // 不带设备 id 的客户端(webhook 脚本/Home Assistant 等)直接放行:令牌即访问权,无需登记。
    if (deviceId === '') return 'ok'
    const known = config.approvedDevices.find((device) => device.id === deviceId)
    // 桌面端暂停了该设备:即使令牌正确也拒绝(恢复后同一设备可继续使用)。
    if (known?.paused === true) {
      this.config.appendAudit({ time: Date.now(), type: 'remote.request', detail: `已暂停设备尝试连接:${deviceId}` })
      return 'denied'
    }
    const labelHeader = req.headers['x-dsh-device-label']
    const label = typeof labelHeader === 'string' && labelHeader !== '' ? labelHeader.slice(0, 80) : '未命名设备'
    if (known === undefined) this.auditRemote(req, `新设备首次连接:${label}(令牌有效)`)
    this.noteDeviceSeen(deviceId, label, remote.replace(/^::ffff:/i, ''))
    return 'ok'
  }

  /**
   * 登记/刷新「已连接设备」:设备 id 是桌面端暂停与拉黑的锚点,首次带 id 连接即自动登记。
   *
   * 写盘节流:lastSeenAt 只用于展示,同一设备 60 秒内的后续请求不重复写配置(手机会频繁发请求)。
   */
  private noteDeviceSeen(deviceId: string, label: string, address: string): void {
    const remote = this.config.get().remote
    const known = remote.approvedDevices.find((device) => device.id === deviceId)
    if (known !== undefined) {
      if (Date.now() - known.lastSeenAt < 60_000 && known.label === label && known.address === address) return
      this.config.update('remote', {
        approvedDevices: remote.approvedDevices.map(device =>
          device.id === deviceId ? { ...device, lastSeenAt: Date.now(), label, address } : device),
      })
      return
    }
    // approvedAt 是配置里的历史字段名,含义为设备首次登记时间。
    const entry: RemoteConfig['approvedDevices'][number] = { id: deviceId, label, address, approvedAt: Date.now(), lastSeenAt: Date.now() }
    const next = [...remote.approvedDevices, entry]
      // 暂停是访问限制，不能因为有新设备到访就被自动淘汰。
      .sort((a, b) => Number(b.paused === true) - Number(a.paused === true) || b.lastSeenAt - a.lastSeenAt)
      .slice(0, RemoteGateway.MAX_KNOWN_DEVICES)
    this.config.update('remote', { approvedDevices: next })
  }

  private deviceId(url: URL, req: IncomingMessage): string {
    const id = req.headers['x-dsh-device'] ?? url.searchParams.get('device')
    return typeof id === 'string' ? id.trim().slice(0, 120) : ''
  }

  private ticketAllowed(req: IncomingMessage, id: string): boolean {
    const config = this.getConfig()
    return trustedLanClient(req.socket.remoteAddress ?? '') && config.enabled && !config.paused &&
      !this.runtimeBlock && !this.temporaryDenied.has(id) && !config.blacklistedDevices.some(d => d.id === id) &&
      !config.approvedDevices.some(d => d.id === id && d.paused)
  }

  private authorized(url: URL, req: IncomingMessage): boolean {
    return this.authorization(url, req) === 'ok'
  }

  /** 已连接(已知)设备列表:桌面端据此暂停/拉黑(授权只由令牌决定)。 */
  approvedDevices(): RemoteConfig['approvedDevices'] {
    return this.config.get().remote.approvedDevices.filter(d => this.temporaryDenied.get(d.id) !== 'blacklist')
      .map(d => this.temporaryDenied.get(d.id) === 'pause' ? { ...d, paused: true } : d)
  }

  /**
   * 断开并移除一个设备的记录(桌面端「断开」按钮)。
   *
   * 语义:立即断开连接并清掉这条记录;该设备下次带令牌连接会被重新登记,要永久拒绝请用拉黑。
   */
  revokeDevice(id: string): void {
    const remote = this.config.get().remote
    this.disconnect(id)
    const device = remote.approvedDevices.find((item) => item.id === id)
    this.config.update('remote', { approvedDevices: remote.approvedDevices.filter((item) => item.id !== id) })
    if (device !== undefined) this.config.appendAudit({ time: Date.now(), type: 'remote.device.revoked', detail: `断开并移除设备记录:${device.label} ${device.address}` })
    if (this.temporaryDenied.get(id) === 'pause') this.temporaryDenied.delete(id)
  }

  private serveStatic(path: string, res: ServerResponse): void {
    const name = path === '/' ? 'index.html' : path.slice(1)
    const file = join(this.remoteDir, name)
    if (!existsSync(file)) {
      this.json(res, 404, { error: 'not found' })
      return
    }
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.webmanifest': 'application/manifest+json',
      '.png': 'image/png',
    }
    res.writeHead(200, {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    res.end(readFileSync(file))
  }

  private async issueSseTicket(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    const deviceId = this.deviceId(url, req)
    if (!deviceId) {
      this.json(res, 400, { error: 'device id required' })
      return
    }
    const ticket = randomBytes(24).toString('hex')
    this.pruneExpiredTickets()
    this.sseTickets.set(ticket, { deviceId, expiresAt: Date.now() + 60_000 })
    this.json(res, 200, { ok: true, ticket })
  }

  /** 清理过期的 SSE/媒体 ticket,并给 ticket 表设上限(防止未使用的 ticket 无限累积)。 */
  private pruneExpiredTickets(): void {
    const now = Date.now()
    for (const [key, value] of this.sseTickets) {
      if (now >= value.expiresAt) this.sseTickets.delete(key)
    }
    for (const [key, value] of this.mediaTickets) {
      if (now >= value.expiresAt) this.mediaTickets.delete(key)
    }
    const cap = 1000
    for (const map of [this.sseTickets, this.mediaTickets]) {
      while (map.size > cap) {
        const oldest = map.keys().next().value as string | undefined
        if (oldest === undefined) break
        map.delete(oldest)
      }
    }
  }

  private async handleRpc(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    this.auditRemote(req, 'rpc')
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(chunk as Buffer)
      if (Buffer.concat(chunks).byteLength > 1024 * 1024) {
        this.config.appendAudit({ time: Date.now(), type: 'remote.rpc-skip', detail: 'payload too large' })
        this.json(res, 413, { error: 'payload too large' })
        return
      }
    }
    let body: RpcBody
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RpcBody
    } catch {
      this.config.appendAudit({ time: Date.now(), type: 'remote.rpc-skip', detail: 'invalid json' })
      this.json(res, 400, { error: 'invalid json' })
      return
    }
    if (typeof body.method !== 'string' || body.payload === undefined || body.payload === null) {
      this.config.appendAudit({ time: Date.now(), type: 'remote.rpc-skip', detail: 'missing method/payload' })
      this.json(res, 400, { error: 'method and payload required' })
      return
    }
    if (!ALLOWED_METHODS.has(body.method)) {
      this.config.appendAudit({ time: Date.now(), type: 'remote.rpc-skip', detail: `method not allowed: ${body.method}` })
      this.json(res, 403, { error: `method not allowed: ${body.method}` })
      return
    }
    // 会话 cwd 只能落在工作区或预设根内(预设根本身可直接作为工作区)。
    if (body.method === 'session.create') {
      const payload = body.payload as { cwd?: unknown }
      if (typeof payload.cwd === 'string' && payload.cwd.trim() !== '' && !(await this.fsAllowed(payload.cwd))) {
        this.config.appendAudit({ time: Date.now(), type: 'remote.rpc-skip', detail: 'cwd not allowed' })
        this.json(res, 403, { error: 'cwd not allowed: 仅限工作区或预设根目录' })
        return
      }
    }
    const timeoutMs = body.method === 'session.prompt' ? 120_000 : undefined
    try {
      const value = await this.harness.client().rpc(body.method, body.payload, timeoutMs)
      this.json(res, 200, { ok: true, value })
    } catch (error) {
      this.config.appendAudit({ time: Date.now(), type: 'remote.rpc-fail', detail: `${body.method}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) })
      this.json(res, 200, {
        ok: false,
        error: { code: (error as { code?: string }).code ?? 'internal', message: error instanceof Error ? error.message : String(error) },
      })
    }
  }

  /** Webhook 命令端点:POST { text } → 统一命令处理器 → 返回 { reply }。 */
  private async handleCommand(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    this.auditRemote(req, 'command')
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(chunk as Buffer)
      if (Buffer.concat(chunks).byteLength > 256 * 1024) {
        this.json(res, 413, { error: 'payload too large' })
        return
      }
    }
    let body: { text?: unknown }
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text?: unknown }
    } catch {
      this.json(res, 400, { error: 'invalid json' })
      return
    }
    if (typeof body.text !== 'string' || body.text.trim() === '') {
      this.json(res, 400, { error: 'text required (JSON body: {"text": "状态"})' })
      return
    }
    if (this.commands === undefined) {
      this.json(res, 500, { error: 'command processor unavailable' })
      return
    }
    try {
      const reply = await this.commands.handleText('webhook', 'client', body.text)
      this.json(res, 200, { ok: true, reply })
    } catch (error) {
      this.json(res, 200, {
        ok: false,
        error: { code: (error as { code?: string }).code ?? 'internal', message: error instanceof Error ? error.message : String(error) },
      })
    }
  }

  /** 审批/提问应答端点:用本进程的 $events 连接回传结果。 */
  private async handleRespond(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    this.auditRemote(req, 'respond')
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(chunk as Buffer)
      if (Buffer.concat(chunks).byteLength > 256 * 1024) {
        this.json(res, 413, { error: 'payload too large' })
        return
      }
    }
    const body = Buffer.concat(chunks)
    let parsed: unknown
    try {
      parsed = JSON.parse(body.toString('utf8'))
    } catch {
      this.json(res, 400, { error: 'invalid json' })
      return
    }
    if (!isRecord(parsed) || parsed.type !== 'client-response' || typeof parsed.rpcId !== 'string' ||
        !isRecord(parsed.result) || parsed.result.ok !== true) {
      this.json(res, 400, { error: 'client-response with rpcId and result required' })
      return
    }
    try {
      const receipt = await this.harness.client().respond(parsed.rpcId, { ok: true, value: parsed.result.value })
      this.json(res, 200, receipt)
    } catch (error) {
      this.json(res, 502, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 手机端可执行的控制动作(白名单,与 RPC 白名单同样受 token 保护)。 */
  private async handleAction(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    this.auditRemote(req, 'action')
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(chunk as Buffer)
    }
    let body: { action?: unknown }
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { action?: unknown }
    } catch {
      this.json(res, 400, { error: 'invalid json' })
      return
    }
    if (body.action === 'harness.restart') {
      this.json(res, 403, { error: '此危险操作必须在桌面端确认' })
      return
    }
    if (body.action === 'workspace.subdirs') {
      this.json(res, 200, { ok: true, roots: this.listPresetSubdirs() })
      return
    }
    if (body.action === 'workspace.health') {
      await this.serveWorkspaceHealth(res)
      return
    }
    if (body.action === 'workspace.changes') {
      await this.serveWorkspaceChanges(res, body as { path?: unknown; diff?: unknown })
      return
    }
    if (body.action === 'fs.list') {
      await this.serveFsList(res, body as { path?: unknown })
      return
    }
    if (body.action === 'fs.read') {
      await this.serveFsRead(res, body as { path?: unknown })
      return
    }
    if (body.action === 'fs.addRoot') {
      await this.serveFsAddRoot(res, body as { path?: unknown })
      return
    }
    if (body.action === 'fs.removeRoot') {
      this.json(res, 403, { error: '移除预设根目录必须在桌面端确认' })
      return
    }
    if (body.action === 'workspace.createNew') {
      await this.createPresetWorkspace(res, body as { action?: string; root?: unknown; name?: unknown })
      return
    }
    if (body.action === 'appearance.setPhoneWallpaper') {
      const path = typeof (body as { path?: unknown }).path === 'string' ? (body as { path: string }).path : ''
      if (path === '' || !this.wallpaperEntries().some((w) => w.path === path)) {
        this.json(res, 403, { error: 'wallpaper path not allowed' })
        return
      }
      this.config.update('appearance', { phone: { path, position: { x: 0.5, y: 0.5 } } })
      this.json(res, 200, { ok: true })
      return
    }
    if (body.action === 'appearance.uploadPhoneWallpaper') {
      await this.uploadPhoneWallpaper(res, body as { data?: unknown })
      return
    }
    if (body.action === 'appearance.clearPhoneWallpaper') {
      this.config.update('appearance', { phone: { path: null, position: { x: 0.5, y: 0.5 } } })
      this.json(res, 200, { ok: true })
      return
    }
    if (body.action === 'sched.add') {
      const expr = typeof (body as { expr?: unknown }).expr === 'string' ? (body as { expr: string }).expr.trim() : ''
      const description = typeof (body as { description?: unknown }).description === 'string' ? (body as { description: string }).description.trim() : ''
      const delay = parseSchedDelay(expr)
      if (delay === null || description === '') {
        this.json(res, 400, { error: 'expr or description invalid(如:10分钟 / 每天9:00)' })
        return
      }
      const result = this.commands?.addScheduled('pwa', 'desktop', delay, description)
      this.json(res, 200, { ok: true, message: result })
      return
    }
    if (body.action === 'sched.remove') {
      const index = typeof (body as { index?: unknown }).index === 'number' ? (body as { index: number }).index : -1
      const ok = this.commands?.removeScheduled(index) === true
      this.json(res, ok ? 200 : 400, ok ? { ok: true } : { error: 'invalid index' })
      return
    }
    if (body.action === 'session.export') {
      const sessionId = typeof (body as { sessionId?: unknown }).sessionId === 'string' ? (body as { sessionId: string }).sessionId : ''
      if (sessionId === '') {
        this.json(res, 400, { error: 'sessionId required' })
        return
      }
      try {
        const result = await this.commands?.exportSession(sessionId)
        this.json(res, 200, { ok: true, ...result })
      } catch (error) {
        this.json(res, 502, { error: error instanceof Error ? error.message : String(error) })
      }
      return
    }
    if (body.action === 'usage.get') {
      try {
        const report = await this.commands?.usageReport()
        this.json(res, 200, { ok: true, report })
      } catch (error) {
        this.json(res, 502, { error: error instanceof Error ? error.message : String(error) })
      }
      return
    }
    if (body.action === 'interactions.get') {
      this.json(res, 200, { ok: true, items: this.commands?.pendingInteractions() ?? [] })
      return
    }
    if (body.action === 'interactions.respondApproval') {
      const b = body as { sessionId?: unknown; approvalId?: unknown; outcome?: unknown }
      if ((b.outcome !== 'allowed-once' && b.outcome !== 'rejected') ||
          typeof b.sessionId !== 'string' || !b.sessionId || typeof b.approvalId !== 'string' || !b.approvalId) {
        this.json(res, 400, { error: 'invalid approval response' })
        return
      }
      const result = await this.commands?.respondApprovalDesktop(b.sessionId, b.approvalId, b.outcome)
      this.json(res, 200, { ok: true, result })
      return
    }
    if (body.action === 'interactions.respondQuestion') {
      const b = body as { sessionId?: unknown; questionId?: unknown; optionIndex?: unknown }
      const result = await this.commands?.respondQuestionDesktop(String(b.sessionId ?? ''), String(b.questionId ?? ''), Number(b.optionIndex))
      this.json(res, 200, { ok: true, result })
      return
    }
    if (body.action === 'tasks.get') {
      this.json(res, 200, { ok: true, items: this.config.get().taskHistory ?? [] })
      return
    }
    if (body.action === 'queue.get') {
      this.json(res, 200, { ok: true, items: this.commands?.queueList() ?? [] })
      return
    }
    if (body.action === 'activity.get') {
      this.json(res, 200, { ok: true, items: this.config.activities() })
      return
    }
    if (body.action === 'audit.get') {
      this.json(res, 200, { ok: true, items: this.config.auditList() })
      return
    }
    if (body.action === 'memory.getAll') {
      this.json(res, 200, { ok: true, items: this.config.get().workspaceMemories ?? {} })
      return
    }
    if (body.action === 'diagnostics.get') {
      const config = this.config.get().remote
      this.json(res, 200, { ok: true, report: { schemaVersion: 1, harness: this.harness.status(), gateway: { enabled: config.enabled, port: config.port, addresses: this.lanAddresses() }, pendingInteractions: this.commands?.pendingInteractions().length ?? 0 } })
      return
    }
    this.json(res, 403, { error: `action not allowed: ${String(body.action)}` })
  }

  /** 定时任务列表（保留网关接口）。 */
  private serveTaskList(url: URL, req: IncomingMessage, res: ServerResponse): void {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    this.json(res, 200, { ok: true, items: this.commands?.listScheduled() ?? [] })
  }

  /** 预设根目录及其直接子目录(手机端"新建工作区"的可选路径)。 */
  private listPresetSubdirs(): Array<{ root: string; dirs: Array<{ path: string; name: string }> }> {
    const roots = this.presetRoots()
    const result: Array<{ root: string; dirs: Array<{ path: string; name: string }> }> = []
    for (const root of roots) {
      const dirs: Array<{ path: string; name: string }> = []
      try {
        for (const entry of readdirSync(root, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue
          dirs.push({ path: join(root, entry.name), name: entry.name })
        }
      } catch {
        // 根目录不存在/不可读:忽略该根。
      }
      result.push({ root, dirs })
    }
    return result
  }

  /** 规范化后的预设根目录列表。 */
  private presetRoots(): string[] {
    const list = this.config.get().remote.presetWorkspaceRoots ?? []
    const seen = new Set<string>()
    const roots: string[] = []
    for (const raw of list) {
      const normalized = resolve(raw.trim())
      if (normalized === '' || seen.has(normalized)) continue
      seen.add(normalized)
      roots.push(normalized)
    }
    return roots
  }

  // ---- 手机端文件夹浏览与预设根管理(只读白名单:工作区路径 + 预设根) ----

  /** 目标路径是否在某个工作区路径或预设根目录之下(白名单判定见 path-policy)。 */
  private async fsAllowed(target: string): Promise<boolean> {
    if (target === '') return false
    let roots = this.presetRoots()
    try {
      const client = this.harness.client()
      const ws = await client.rpc<{ items: Array<{ path?: string }> }>('workspace.list', {}, 20000)
      roots = [...(ws.items ?? []).map((w) => w.path).filter((p): p is string => typeof p === 'string'), ...roots]
    } catch {
      // workspace.list 失败时仍允许预设根下的路径。
    }
    // 两侧都解析真实路径(工作区内指向外部的符号链接不放行),win32 折叠大小写,前缀要求 `/` 边界。
    return isPathAllowed(target, roots)
  }

  /** 可浏览的根:工作区路径 + 预设根(去重,标记是否预设根)。 */
  private async fsRoots(): Promise<Array<{ path: string; name: string; isPreset: boolean }>> {
    const seen = new Set<string>()
    const roots: Array<{ path: string; name: string; isPreset: boolean }> = []
    const preset = new Set(this.presetRoots())
    try {
      const client = this.harness.client()
      const ws = await client.rpc<{ items: Array<{ path?: string }> }>('workspace.list', {}, 20000)
      for (const w of ws.items ?? []) {
        if (typeof w.path !== 'string') continue
        const r = resolve(w.path)
        if (seen.has(r)) continue
        seen.add(r)
        roots.push({ path: r, name: basename(r), isPreset: preset.has(r) })
      }
    } catch {
      // workspace.list 失败:仍列出预设根。
    }
    for (const raw of this.presetRoots()) {
      if (seen.has(raw)) continue
      seen.add(raw)
      roots.push({ path: raw, name: basename(raw), isPreset: true })
    }
    return roots
  }

  private async healthReport(timeoutMs: number): Promise<Array<{ workspaceId: string | null; title: string; path: string; exists: boolean; readable: boolean; writable: boolean; freeBytes: number | null; sessions: number | null }>> {
    const workspaces = await this.harness.client().rpc<{ items: Array<{ workspaceId?: string; title?: string; path?: string; sessionIds?: string[] }> }>('workspace.list', {}, timeoutMs)
    return (workspaces.items ?? []).map((workspace) => {
      const path = workspace.path ?? ''
      let exists = false
      let readable = false
      let writable = false
      let freeBytes: number | null = null
      try {
        exists = path !== '' && existsSync(path)
        if (exists) {
          accessSync(path, constants.R_OK)
          readable = true
          accessSync(path, constants.W_OK)
          writable = true
          const fs = statfsSync(path)
          freeBytes = fs.bavail * fs.bsize
        }
      } catch {
        // 权限或磁盘信息不可用时保留明确的 false/null 状态。
      }
      return { workspaceId: workspace.workspaceId ?? null, title: workspace.title ?? path, path, exists, readable, writable, freeBytes, sessions: workspace.sessionIds?.length ?? null }
    })
  }

  private async serveWorkspaceChanges(res: ServerResponse, body: { path?: unknown; diff?: unknown }): Promise<void> {
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    if (!(await this.fsAllowed(path))) {
      this.json(res, 403, { error: 'path not allowed' })
      return
    }
    try {
      if (!existsSync(path) || !statSync(path).isDirectory()) {
        this.json(res, 400, { error: 'not a directory' })
        return
      }
      const args = body.diff === true ? ['-C', path, 'diff', '--no-ext-diff', '--stat', '--', '.'] : ['-C', path, 'status', '--short']
      const text = execFileSync('git', args, { encoding: 'utf8', timeout: 5000, maxBuffer: 128 * 1024, windowsHide: true })
      if (body.diff === true) {
        const diff = execFileSync('git', ['-C', path, 'diff', '--no-ext-diff', '--', '.'], { encoding: 'utf8', timeout: 5000, maxBuffer: 128 * 1024, windowsHide: true })
        this.json(res, 200, { ok: true, path, summary: text.slice(0, 16000), diff: diff.slice(0, 64 * 1024), truncated: diff.length > 64 * 1024 })
      } else {
        this.json(res, 200, { ok: true, path, status: text.slice(0, 16000) })
      }
    } catch (error) {
      this.json(res, 200, { ok: true, path, status: '', unavailable: true, message: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160) })
    }
  }

  private async serveWorkspaceHealth(res: ServerResponse): Promise<void> {
    try {
      this.json(res, 200, { ok: true, items: await this.healthReport(20000) })
    } catch (error) {
      this.json(res, 502, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async serveFsList(res: ServerResponse, body: { path?: unknown }): Promise<void> {
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    if (path === '') {
      this.json(res, 200, { ok: true, path: '', roots: await this.fsRoots() })
      return
    }
    if (!(await this.fsAllowed(path))) {
      this.json(res, 403, { error: 'path not allowed' })
      return
    }
    if (!existsSync(path)) {
      this.json(res, 404, { error: '目录不存在' })
      return
    }
    try {
      if (!statSync(path).isDirectory()) {
        this.json(res, 400, { error: 'not a directory' })
        return
      }
      const entries = readdirSync(path, { withFileTypes: true })
      const list: Array<{ name: string; path: string; isDir: boolean; size: number }> = []
      for (const entry of entries) {
        const full = join(path, entry.name)
        if (entry.isDirectory()) {
          list.push({ name: entry.name, path: full, isDir: true, size: 0 })
        } else if (entry.isFile()) {
          let size = 0
          try { size = statSync(full).size } catch { size = 0 }
          list.push({ name: entry.name, path: full, isDir: false, size })
        }
      }
      list.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
      const parent = dirname(path)
      const parentAllowed = parent !== path && (await this.fsAllowed(parent))
      this.json(res, 200, {
        ok: true,
        path,
        parent: parentAllowed ? parent : '',
        entries: list.slice(0, 200),
        truncated: list.length > 200,
      })
    } catch (error) {
      this.json(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 读取文件用于预览:文本支持 offset/length 分片(单次 ≤64KB);图片返回 data URL(≤2MB)。 */
  private async serveFsRead(res: ServerResponse, body: { path?: unknown; offset?: unknown; length?: unknown }): Promise<void> {
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    const offset = typeof body.offset === 'number' && Number.isFinite(body.offset) && body.offset >= 0 ? Math.floor(body.offset) : 0
    const length = typeof body.length === 'number' && Number.isFinite(body.length) && body.length > 0 ? Math.min(Math.floor(body.length), 64 * 1024) : 64 * 1024
    if (!(await this.fsAllowed(path))) {
      this.json(res, 403, { error: 'path not allowed' })
      return
    }
    if (!existsSync(path)) {
      this.json(res, 404, { error: '文件不存在' })
      return
    }
    try {
      if (!statSync(path).isFile()) {
        this.json(res, 400, { error: 'not a file' })
        return
      }
      const size = statSync(path).size
      const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(extname(path).toLowerCase())
      if (isImage) {
        if (size > 2 * 1024 * 1024) {
          this.json(res, 400, { error: `图片过大(${Math.round(size / 1024)}KB),仅支持 2MB 以内预览` })
          return
        }
        const data = readFileSync(path)
        const mime = extname(path).toLowerCase() === '.jpg' ? 'jpeg' : extname(path).toLowerCase().slice(1)
        this.json(res, 200, { ok: true, path, name: basename(path), size, image: true, dataUrl: `data:image/${mime};base64,${data.toString('base64')}` })
        return
      }
      // 文本:按字节分片,避免超大文件一次性读入。
      const buffer = readFileSync(path)
      const chunk = buffer.subarray(offset, offset + length)
      const nextOffset = offset + chunk.length
      this.json(res, 200, {
        ok: true,
        path,
        name: basename(path),
        size,
        offset,
        length: chunk.length,
        text: chunk.toString('utf8'),
        truncated: nextOffset < size,
        nextOffset: nextOffset < size ? nextOffset : null,
      })
    } catch (error) {
      this.json(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 签发媒体预览 ticket(短时效、绑定路径、绑定设备):令牌不落入 URL,只换一次 ticket。 */
  private async issueFsTicket(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(chunk as Buffer)
      if (Buffer.concat(chunks).byteLength > 64 * 1024) {
        this.json(res, 413, { error: 'payload too large' })
        return
      }
    }
    let body: { path?: unknown }
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { path?: unknown }
    } catch {
      this.json(res, 400, { error: 'invalid json' })
      return
    }
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    if (path === '') {
      this.json(res, 400, { error: 'path required' })
      return
    }
    if (!(await this.fsAllowed(path))) {
      this.json(res, 403, { error: 'path not allowed' })
      return
    }
    const deviceId = this.deviceId(url, req)
    // 目录校验期间可能撤销访问或轮换令牌。
    if (res.destroyed || !this.ticketAllowed(req, deviceId) || this.authToken(url, req) !== this.getConfig().token) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    const ticket = randomBytes(24).toString('hex')
    this.pruneExpiredTickets()
    this.mediaTickets.set(ticket, { deviceId, path, expiresAt: Date.now() + RemoteGateway.MEDIA_TICKET_TTL_MS })
    this.json(res, 200, { ok: true, ticket })
  }

  /** 媒体流:用 ticket(而非全权 token)访问;ticket 绑定路径 + 短 TTL。 */
  private async serveFsStream(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ticket = url.searchParams.get('ticket')
    if (ticket === null) {
      this.json(res, 401, { error: 'media ticket required' })
      return
    }
    const media = this.mediaTickets.get(ticket)
    if (!media || Date.now() >= media.expiresAt || !this.ticketAllowed(req, media.deviceId)) {
      this.json(res, 401, { error: 'invalid or expired media ticket' })
      return
    }
    // 路径绑定:ticket 只能流它签发时绑定的那个文件,不接受 URL 里的任意 path。
    const path = media.path
    let size: number
    try {
      const info = statSync(path)
      if (!info.isFile()) {
        this.json(res, 400, { error: 'not a file' })
        return
      }
      size = info.size
    } catch {
      this.json(res, 404, { error: 'file not found' })
      return
    }
    const mimeByExt: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.m4v': 'video/x-m4v',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
    }
    const contentType = mimeByExt[extname(path).toLowerCase()] ?? 'application/octet-stream'
    const range = req.headers.range
    let start = 0
    let end = Math.max(0, size - 1)
    if (range !== undefined) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (match === null || size === 0) {
        res.writeHead(416, { 'content-range': `bytes */${size}` })
        res.end()
        return
      }
      if (match[1] !== '') start = Number(match[1])
      if (match[2] !== '') end = Number(match[2])
      else end = Math.min(size - 1, start + 1024 * 1024 - 1)
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
        res.writeHead(416, { 'content-range': `bytes */${size}` })
        res.end()
        return
      }
      end = Math.min(end, size - 1)
    }
    const length = size === 0 ? 0 : end - start + 1
    res.writeHead(range === undefined ? 200 : 206, {
      'content-type': contentType,
      'content-length': length,
      'accept-ranges': 'bytes',
      ...(range === undefined ? {} : { 'content-range': `bytes ${start}-${end}/${size}` }),
      'cache-control': 'no-store',
    })
    if (size === 0) {
      res.end()
      return
    }
    this.activeRequests.set(res, media.deviceId)
    const stream = createReadStream(path, { start, end })
    res.once('close', () => stream.destroy())
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500)
      res.destroy()
    }).pipe(res)
  }

  /** 把目录添加为预设工作区根(仅限可浏览目录;去重)。 */
  private async serveFsAddRoot(res: ServerResponse, body: { path?: unknown }): Promise<void> {
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    if (!(await this.fsAllowed(path))) {
      this.json(res, 403, { error: 'path not allowed' })
      return
    }
    try {
      if (!statSync(path).isDirectory()) {
        this.json(res, 400, { error: 'not a directory' })
        return
      }
    } catch {
      this.json(res, 403, { error: 'path not allowed' })
      return
    }
    const current = this.config.get().remote.presetWorkspaceRoots ?? []
    const normalized = resolve(path)
    if (!current.some((p) => resolve(p) === normalized)) {
      this.config.update('remote', { presetWorkspaceRoots: [...current, normalized] })
    }
    const roots = (this.config.get().remote.presetWorkspaceRoots ?? [])
      .filter((p): p is string => typeof p === 'string')
      .map((p) => resolve(p))
    this.json(res, 200, { ok: true, roots })
  }

  /**
   * 在预设根目录下新建文件夹工作区(远程端仅允许此路径;防越权校验):
   * root 必须是预设根目录之一,name 不能含路径分隔符/.. /以点开头。
   */
  private async createPresetWorkspace(
    res: ServerResponse,
    body: { action?: string; root?: unknown; name?: unknown },
  ): Promise<void> {
    const root = typeof body.root === 'string' ? body.root.trim() : ''
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (root === '' || name === '') {
      this.json(res, 400, { error: 'root and name required' })
      return
    }
    const normalizedRoot = normPath(resolve(root))
    if (!this.presetRoots().some((r) => normPath(resolve(r)) === normalizedRoot)) {
      this.json(res, 403, { error: 'root is not in preset workspace roots' })
      return
    }
    if (name.includes('/') || name.includes('\\') || name === '.' || name === '..' || name.startsWith('.')) {
      this.json(res, 400, { error: 'invalid folder name' })
      return
    }
    const realTarget = resolve(join(resolve(root), name))
    // 双重校验:解析后的目标必须仍在预设根目录之下(normPath 折叠大小写,前缀要求 `/` 边界)。
    if (!isSameOrUnder(realTarget, normalizedRoot)) {
      this.json(res, 403, { error: 'path escapes preset root' })
      return
    }
    try {
      mkdirSync(realTarget, { recursive: true })
    } catch (error) {
      this.json(res, 500, { error: `mkdir failed: ${error instanceof Error ? error.message : String(error)}` })
      return
    }
    const client = this.harness.client()
    try {
      const created = await client.rpc<{ workspaceId: string }>('workspace.create', { path: realTarget }, 30000)
      this.json(res, 200, { ok: true, workspaceId: created.workspaceId, path: realTarget })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 目录已建但注册失败:保留目录,报错由前端提示。
      this.json(res, 502, { error: `workspace.create failed: ${message}` })
    }
  }

  /** 可用的手机壁纸列表(内置包 + 用户本地包 + 自定义壁纸;带缩略图，保留旧客户端接口)。 */
  private serveWallpaperList(url: URL, req: IncomingMessage, res: ServerResponse): void {
    if (!this.authorized(url, req)) {
      this.json(res, 401, { error: 'unauthorized' })
      return
    }
    const entries = this.wallpaperEntries()
    const current = this.config.get().appearance.phone.path
    const currentBase = current !== null ? basename(current) : ''
    // 桌面端「应用壁纸包」会把副本存为 pack-<id>-phone.png,与列表项路径不同,按包名匹配高亮。
    const appliedPack = /^pack-(.+)-(?:phone|window)\.[^.]+$/.exec(currentBase)
    const items = [
      { id: 'default', name: '默认壁纸', path: '', thumb: '', active: current === null },
      ...entries.map((entry) => {
        let thumb = ''
        try {
          const image = nativeImage.createFromPath(entry.path)
          if (!image.isEmpty()) thumb = image.resize({ width: 240 }).toDataURL()
        } catch {
          // 缩略图生成失败:忽略该项的 thumb,前端仍可展示名称。
        }
        const active = entry.path === current ||
          (appliedPack !== null && entry.id === appliedPack[1])
        return { id: entry.id, name: entry.name, path: entry.path, thumb, active }
      }),
    ]
    this.json(res, 200, { ok: true, items })
  }

  /**
   * 扫描壁纸:内置包(assets/wallpapers)+ 用户本地包(userData/wallpapers 下 pack-* 子目录)
   * + 自定义壁纸(userData/wallpapers 根目录的 phone-、window- 前缀图片,桌面端保存的成品)。
   */
  private wallpaperEntries(): Array<{ id: string; name: string; path: string }> {
    const entries: Array<{ id: string; name: string; path: string }> = []
    const collect = (root: string, isUserPack: boolean): void => {
      if (!existsSync(root)) return
      for (const name of readdirSync(root)) {
        const dir = join(root, name)
        try {
          if (!statSync(dir).isDirectory()) continue
        } catch {
          continue
        }
        if (isUserPack && !name.startsWith('pack-')) continue
        const phone = join(dir, 'phone.png')
        const window_ = join(dir, 'window.png')
        const file = existsSync(phone) ? phone : existsSync(window_) ? window_ : null
        if (file !== null) entries.push({ id: name, name, path: file })
      }
    }
    collect(join(app.getAppPath(), 'assets', 'wallpapers'), false)
    collect(join(app.getPath('userData'), 'wallpapers'), true)
    // 自定义壁纸(桌面端「外观」保存的成品,位于 wallpapers 根目录)。
    const userRoot = join(app.getPath('userData'), 'wallpapers')
    if (existsSync(userRoot)) {
      for (const name of readdirSync(userRoot)) {
        const file = join(userRoot, name)
        try {
          if (!statSync(file).isFile()) continue
        } catch {
          continue
        }
        if (/^(phone|window)-.+\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(name)) {
          entries.push({ id: `custom-${name}`, name: `自定义·${name}`, path: file })
        }
      }
    }
    return entries
  }

  /**
   * Upload a phone wallpaper picked from the device's own photo library.
   * The body carries a base64 data URL; size and image magic are validated,
   * the decoded bytes are saved under the userData wallpapers folder as a
   * `phone-<ts>.<ext>` file, and it becomes the active phone wallpaper.
   */
  private async uploadPhoneWallpaper(res: ServerResponse, body: { data?: unknown }): Promise<void> {
    if (typeof body.data !== 'string' || body.data === '') {
      this.json(res, 400, { error: 'data URL required' })
      return
    }
    const match = /^data:(image\/(?:png|jpeg|webp|gif|bmp));base64,([A-Za-z0-9+/=]+)$/.exec(body.data)
    if (match === null) {
      this.json(res, 400, { error: 'unsupported image format (png/jpeg/webp/gif/bmp)' })
      return
    }
    const ext: Record<string, string> = {
      'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
      'image/gif': 'gif', 'image/bmp': 'bmp',
    }
    let bytes: Buffer
    try {
      bytes = Buffer.from(match[2]!, 'base64')
    } catch {
      this.json(res, 400, { error: 'invalid base64 payload' })
      return
    }
    if (bytes.length === 0 || bytes.length > 12 * 1024 * 1024) {
      this.json(res, 400, { error: 'image size must be between 1 byte and 12 MB' })
      return
    }
    // Magic-byte guard so a non-image payload cannot be persisted as wallpaper.
    const sig = bytes.subarray(0, 8)
    const isPng = sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47
    const isJpeg = sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff
    const isGif = sig[0] === 0x47 && sig[1] === 0x49 && sig[2] === 0x46 && sig[3] === 0x38
    const isWebp = sig[0] === 0x52 && sig[1] === 0x49 && sig[2] === 0x46 && sig[3] === 0x46
    const isBmp = sig[0] === 0x42 && sig[1] === 0x4d
    if (!isPng && !isJpeg && !isGif && !isWebp && !isBmp) {
      this.json(res, 400, { error: 'payload is not a recognized image' })
      return
    }
    const userRoot = join(app.getPath('userData'), 'wallpapers')
    mkdirSync(userRoot, { recursive: true })
    const file = join(userRoot, `phone-${Date.now()}.${ext[match[1]!] ?? 'png'}`)
    writeFileSync(file, bytes)
    this.config.update('appearance', { phone: { path: file, position: { x: 0.5, y: 0.5 } } })
    this.config.appendAudit({ time: Date.now(), type: 'remote.wallpaper-upload', detail: '手机端上传了自定义壁纸' })
    this.json(res, 200, { ok: true, path: file })
  }

  /** 只向授权客户端提供独立设置的手机壁纸。 */
  private serveWallpaper(res: ServerResponse): void {
    const appearance = this.config.get().appearance
    const file = appearance.phone.path
    if (file === null || !existsSync(file)) {
      this.json(res, 404, { error: 'no wallpaper' })
      return
    }
    const types: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    }
    const ext = extname(file).toLowerCase()
    res.writeHead(200, {
      'content-type': types[ext] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    res.end(readFileSync(file))
  }

  private serveEvents(url: URL, req: IncomingMessage, res: ServerResponse): void {
    const ticket = url.searchParams.get('ticket')
    const session = ticket === null ? undefined : this.sseTickets.get(ticket)
    if (!session || Date.now() >= session.expiresAt || !this.ticketAllowed(req, session.deviceId)) {
      this.json(res, 401, { error: 'invalid or expired event ticket' })
      return
    }
    this.sseTickets.delete(ticket as string)
    // 并发上限:超出拒绝并记审计,防止单设备/恶意来源占满 SSE 连接。
    if (this.activeSse.size >= RemoteGateway.MAX_SSE) {
      this.config.appendAudit({ time: Date.now(), type: 'remote.sse-limit', detail: `SSE 并发超限(${RemoteGateway.MAX_SSE}),拒绝新连接` })
      this.json(res, 429, { error: 'too many concurrent event streams' })
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    res.write(': connected\n\n')
    const deviceId = session.deviceId
    const unsubscribe = this.events.subscribe((frame) => {
      if (res.destroyed) return
      res.write(`data: ${JSON.stringify(frame)}\n\n`)
    }, {
      replayPending: true,
      onConnection: connected => {
        if (!res.destroyed) res.write(`event: upstream\ndata: ${connected}\n\n`)
      },
    })
    // SSE 心跳:每 15s 发一行注释 ping,防止中间代理/手机休眠静默关闭半开连接(客户端据此判断连接存活)。
    const heartbeat = setInterval(() => {
      if (!res.destroyed) res.write(': ping\n\n')
    }, 15_000)
    // entry.unsubscribe 是幂等的收尾函数:连接自然关闭(req close/error)与主动断开(disconnect)
    // 都会调用它,保证 EventHub 订阅只退订一次、activeSse 不残留、心跳定时器被清除。
    const entry: { res: ServerResponse; unsubscribe: () => void; deviceId: string } = {
      res,
      deviceId,
      unsubscribe: () => {},
    }
    let cleaned = false
    entry.unsubscribe = (): void => {
      if (cleaned) return
      cleaned = true
      clearInterval(heartbeat)
      unsubscribe()
      this.activeSse.delete(entry)
    }
    this.activeSse.add(entry)
    req.on('close', entry.unsubscribe)
    req.on('error', entry.unsubscribe)
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(text)
  }
}

/**
 * 过滤不适合手机局域网访问的地址:
 * - 198.18.0.0/15:代理软件(Clash/sing-box 等)fake-ip 保留段,只存在于本机 TUN 隧道,手机无法路由;
 * - 169.254.x.x:链路本地;
 * - 虚拟网卡(WSL/Hyper-V/Docker/VMware/VirtualBox/TUN 等)的接口名。
 */
function trustedLanClient(address: string): boolean {
  const value = address.replace(/^::ffff:/i, '')
  if (value === '127.0.0.1' || value === '::1') return true
  const parts = value.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  return parts[0] === 10 || parts[0] === 192 && parts[1] === 168 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31
}

function usableLanAddress(address: string, interfaceName: string): boolean {
  if (/virtual|vethernet|wsl|hyper-v|docker|vmware|virtualbox|loopback|bluetooth|tun|tap|utun|ppp|meta/i.test(interfaceName)) {
    return false
  }
  const parts = address.split('.').map(Number)
  if (parts.length !== 4) return false
  const first = parts[0]
  if (first === 169) return false // 169.254 链路本地
  if (first === 198 && (parts[1] === 18 || parts[1] === 19)) return false // 代理 fake-ip
  return true
}
