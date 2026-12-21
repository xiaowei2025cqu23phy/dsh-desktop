/** 只为本次 dsh web 进程叠加设置插件。独立浏览器启动不改变，profile 的用户层也不改写。 */
import { createHash } from 'node:crypto'
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { HARNESS_VERSION } from './rpc-protocol'

const PACKAGE = '@dsh-desktop/settings'
const PATCH = 'cordis.patch.yml'
const FILES = ['package.json', 'index.js', 'client.js', PATCH, 'icon.svg', 'locale/en.json', 'locale/zh.json']
const MARKER = '.dsh-desktop-sha256'

/** rc.4 只在首个 Web 参数之前解析 --patch。不要给任意兼容脚本或其它 profile 加参数。 */
export function webPatchIndex(command: string, args: string[]): number | undefined {
  let start: number
  if (/(?:^|[\\/])npx(?:\.cmd)?$/i.test(command)) {
    const spec = args.indexOf(`@deepseek-ai/dsh@${HARNESS_VERSION}`)
    if (spec < 0) return
    start = spec + 1
  } else if (/(?:^|[\\/])node(?:\.exe)?$/i.test(command) &&
    /(?:^|[\\/])@deepseek-ai[\\/]dsh[\\/]lib[\\/]bin\.js$/i.test(args[0] ?? '')) {
    start = 1
  } else if (/(?:^|[\\/])dsh(?:\.cmd)?$/i.test(command)) {
    start = 0
  } else return
  if (args[start] === '--profile') start++
  if (args[start] === 'web') return start + 1
}

/** 与 dsh-home-paths 一致，子进程以自己的工作目录解析相对路径。 */
export function resolvedDshHome(home: string | undefined, cwd: string): string {
  const path = home?.trim() ? home : '~/.dsh'
  const expanded = /^~(?:[\\/]|$)/.test(path) ? join(homedir(), path.slice(1)) : path
  return resolve(cwd, expanded)
}

function readBundle(dir: string) {
  const hash = createHash('sha256')
  const files = FILES.map(name => {
    const path = join(dir, name)
    if (!lstatSync(path).isFile()) throw new Error(`无效的插件资源 ${name}`)
    const data = readFileSync(path)
    hash.update(name).update(String(data.length)).update(data)
    return { name, data }
  })
  return { files, digest: hash.digest('hex') }
}

/**
 * 外部 node 不能读取 Electron 的 asar。仅复制本应用拥有的包，发布完整目录后再传 --patch。
 * 既有本地安装、符号链接及用户修改过的副本都不能被覆盖。
 */
export function installSettingsBundle(source: string, home: string | undefined, cwd: string): string | undefined {
  const profile = join(resolvedDshHome(home, cwd), 'profiles', 'web')
  const manifest = join(profile, 'package.json')
  if (existsSync(manifest)) {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    if (pkg.dsh?.profile?.bundles?.includes(PACKAGE)) return // 已由用户选择，不能重复 insert
    if (Object.hasOwn(pkg.dependencies ?? {}, PACKAGE)) throw new Error('同名依赖由用户管理')
  }

  const target = join(profile, 'node_modules', PACKAGE)
  const patch = join(target, PATCH)
  const scope = dirname(target)
  for (const dir of [dirname(scope), scope, target]) {
    const info = lstatSync(dir, { throwIfNoEntry: false })
    if (info && !info.isDirectory()) throw new Error('插件路径已被占用或指向链接')
  }
  const bundle = readBundle(source)
  const updating = existsSync(target)
  if (updating) {
    const current = readFileSync(join(target, MARKER), 'utf8')
    if (current !== readBundle(target).digest) throw new Error('桌面端插件已被修改，保留现有文件')
    if (current === bundle.digest) return patch
  }
  mkdirSync(scope, { recursive: true })
  const staging = mkdtempSync(join(scope, '.settings-'))
  try {
    mkdirSync(join(staging, 'locale'))
    for (const { name, data } of bundle.files) writeFileSync(join(staging, name), data)
    writeFileSync(join(staging, MARKER), bundle.digest)
    const backup = updating ? join(mkdtempSync(join(profile, '.desktop-settings-backup-')), 'settings') : undefined
    if (backup) renameSync(target, backup)
    try {
      renameSync(staging, target)
    } catch (error) {
      if (backup && !existsSync(target)) renameSync(backup, target)
      throw error
    }
  } finally {
    // staging 是本次创建的唯一临时目录，成功改名后原路径已不存在。
    rmSync(staging, { recursive: true, force: true })
  }
  return patch
}
