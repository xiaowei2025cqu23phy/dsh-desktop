/**
 * 离线封存已验证的 Windows x64 组合，不下载、不启动 DSH、不读取用户 profile。
 * 命令和隔离恢复演练见 docs/RECOVERY.md。只接收单独 npm ci 的 rc.4 运行目录。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const cli = '@deepseek-ai/dsh'
const version = '0.3.0-rc.4'
const nodeVersion = '26.13.1'
const nodeArchive = `node-v${nodeVersion}-win-x64.zip`
// https://nodejs.org/dist/v26.13.1/SHASUMS256.txt
const nodeDigest = 'e2edda75bfb089654705cf65a13b58933bfd5f57148e8ebda916f58a2474f1f7'
const materials = ['desktop.zip', nodeArchive, 'dsh-runtime.zip', 'manifest.json', 'RECOVERY.md']
const json = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** 只从锁文件和已安装包读取版本，不从未经验证的目录加载可执行模块。 */
export function inspectRuntime(dir) {
  const modules = join(dir, 'node_modules')
  assert.ok(lstatSync(modules).isDirectory(), 'node_modules 必须为普通目录')
  for (const file of ['package.json', 'package-lock.json', 'node_modules/.package-lock.json']) {
    assert.ok(lstatSync(join(dir, file)).isFile(), '清单必须为普通文件 ' + file)
  }
  const lock = json(join(dir, 'package-lock.json')).packages
  const installed = json(join(modules, '.package-lock.json')).packages
  const pkg = json(join(dir, 'package.json'))
  assert.ok(!pkg.devDependencies && !pkg.optionalDependencies && !pkg.scripts && !pkg.workspaces, '请使用独立的最小运行目录')
  assert.deepEqual(pkg.dependencies, { [cli]: version }, '请只安装固定版本的 CLI')
  assert.deepEqual(lock[''].dependencies, pkg.dependencies, '根依赖必须与锁文件一致')
  const versions = {}
  for (const [key, entry] of Object.entries(lock)) {
    if (!key) continue
    assert.ok(/^node_modules\//.test(key) && !key.split('/').includes('..') && !key.includes('\\') &&
      !entry.link && entry.integrity && entry.resolved?.startsWith('https://registry.npmjs.org/'), '只接受注册表锁定的包 ' + key)
    const native = entry.os?.includes('win32') && (!entry.cpu || entry.cpu.includes('x64'))
    if (!entry.optional || native) assert.ok(Object.hasOwn(installed, key), '缺少依赖 ' + key)
  }
  for (const [key, entry] of Object.entries(installed)) {
    assert.ok(Object.hasOwn(lock, key) && key && entry.integrity === lock[key].integrity, '安装清单与锁文件不符 ' + key)
    const actual = json(join(dir, key, 'package.json'))
    assert.equal(actual.version, lock[key].version, '依赖版本错误 ' + key)
    versions[key] = actual.version
  }
  const dsh = json(join(modules, cli, 'package.json'))
  assert.equal(dsh.name, cli)
  assert.equal(dsh.version, version)
  assert.equal(versions['node_modules/' + cli], version)
  assert.equal(dsh.engines.node, '^24.22.3 || >=26.13.1', '上游引擎范围有变，请重新核对封存组合')
  assert.ok(lstatSync(join(modules, cli, 'lib/bin.js')).isFile(), '缺少 CLI 入口')
  for (const item of readdirSync(modules, { recursive: true, withFileTypes: true })) {
    assert.ok(!item.isSymbolicLink(), '运行目录存在外部链接，请用 npm ci 建立独立目录')
    assert.ok(!/^(?:\.env(?:\..*)?|\.npmrc|\.credentials\.yaml|\.dsh|local\.db|sessions\.sqlite|https-key\.pem)$/i.test(item.name),
      '发现不应封存的本机文件 ' + item.name)
  }
  return { name: cli, version, engines: dsh.engines.node, packages: versions }
}

export async function verifyKit(dir) {
  const lines = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/)
  assert.equal(lines.length, materials.length, '校验清单不完整')
  for (const [index, name] of materials.entries()) {
    const file = join(dir, name)
    assert.ok(lstatSync(file).isFile(), '恢复包仅允许普通文件 ' + name)
    const hash = await digest(file)
    assert.equal(lines[index], hash + '  ' + name, '校验失败 ' + name)
    if (name === nodeArchive) assert.equal(hash, nodeDigest, 'Node 压缩包与官方校验值不符')
  }
  return json(join(dir, 'manifest.json'))
}

function inspectDesktop(zip, dir) {
  const asar = require('@electron/asar')
  execFileSync('tar.exe', ['-xf', zip, '-C', dir], { windowsHide: true })
  for (const file of ['DeepSeek Harness Desktop.exe', 'resources/app.asar', 'icudtl.dat']) {
    assert.ok(lstatSync(join(dir, file)).isFile(), '缺少桌面运行文件 ' + file)
  }
  const archive = join(dir, 'resources/app.asar')
  const read = file => JSON.parse(asar.extractFile(archive, file).toString('utf8'))
  const build = read(join('dist', 'main', 'build-info.json'))
  const app = read('package.json')
  assert.equal(app.name, 'dsh-desktop')
  assert.equal(app.version, json(join(root, 'package.json')).version)
  assert.equal(build.version, app.version)
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
  assert.ok(/^[0-9a-f]{7,40}$/.test(build.commit) && commit.startsWith(build.commit), '桌面 ZIP 不是当前提交，请重新构建')
  const plugin = read(join('plugins', 'dsh-desktop-settings', 'package.json'))
  assert.equal(plugin.engines.dsh, version, '桌面设置插件与 CLI 版本不符')
  assert.ok(asar.extractFile(archive, join('dist', 'main', 'rpc-protocol.js')).includes(version))
  execFileSync(process.execPath, [join(root, 'scripts/pack-sanity-test.mjs'), '--unpacked', dir], {
    cwd: root, windowsHide: true, stdio: 'inherit',
  })
  return { version: app.version, commit, builtAt: new Date(build.builtAt).toISOString(), settingsPlugin: plugin.version }
}

async function buildKit(options) {
  assert.equal(process.platform, 'win32', '该脚本封存 Windows x64 环境')
  for (const key of ['out', 'runtime', 'node-zip', 'desktop']) assert.ok(options[key], '缺少参数 --' + key)
  const dest = resolve(options.out)
  const runtime = resolve(options.runtime)
  assert.ok(!existsSync(dest), '目标目录已存在，请指定新目录')
  const output = relative(runtime, dest)
  assert.ok(output.startsWith('..' + sep) || isAbsolute(output),
    '输出目录不能位于运行目录内')
  assert.equal(await digest(options['node-zip']), nodeDigest, '请提供官方 ' + nodeArchive)
  const harness = inspectRuntime(runtime)
  mkdirSync(dirname(dest), { recursive: true })
  const stage = mkdtempSync(join(dirname(dest), '.recovery-'))
  try {
    const desktopZip = join(stage, 'desktop.zip')
    copyFileSync(options.desktop, desktopZip)
    const unpacked = mkdtempSync(join(stage, 'test-'))
    const desktop = inspectDesktop(desktopZip, unpacked)
    rmSync(unpacked, { recursive: true, force: true, maxRetries: 4 })
    copyFileSync(options['node-zip'], join(stage, nodeArchive))
    copyFileSync(join(root, 'docs/RECOVERY.md'), join(stage, 'RECOVERY.md'))
    const archive = join(stage, 'dsh-runtime.zip')
    execFileSync('tar.exe', [
      '-acf', archive, '--exclude=*.log', '-C', runtime, 'package.json', 'package-lock.json', 'node_modules',
    ], { windowsHide: true, stdio: 'inherit' })
    const manifest = {
      createdAt: new Date().toISOString(), platform: 'win32-x64', desktop,
      node: { version: nodeVersion, file: nodeArchive, source: `https://nodejs.org/dist/v${nodeVersion}/${nodeArchive}` },
      harness,
    }
    writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    const sums = []
    for (const name of materials) sums.push(await digest(join(stage, name)) + '  ' + name)
    writeFileSync(join(stage, 'SHA256SUMS.txt'), sums.join('\n') + '\n')
    await verifyKit(stage)
    renameSync(stage, dest)
    console.log('恢复包已校验', dest, '桌面端', desktop.version, desktop.commit, 'Node', nodeVersion,
      'DSH', version, '安装包数量', Object.keys(harness.packages).length)
  } finally {
    if (existsSync(stage)) rmSync(stage, { recursive: true, force: true, maxRetries: 4 })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    desktop: { type: 'string' }, 'node-zip': { type: 'string' }, runtime: { type: 'string' },
    out: { type: 'string' }, verify: { type: 'string' }, help: { type: 'boolean' },
  } })
  if (values.help) console.log('node scripts/make-recovery-kit.mjs --desktop ZIP --node-zip ZIP --runtime DIR --out NEW_DIR\n或 --verify DIR')
  else if (values.verify) {
    const manifest = await verifyKit(resolve(values.verify))
    console.log('校验通过', manifest.desktop.version, manifest.desktop.commit, manifest.node.version, manifest.harness.version)
  } else await buildKit(values)
}
