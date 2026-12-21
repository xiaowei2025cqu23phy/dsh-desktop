/** 只用伪造的最小安装树验证拒绝分支，不依赖网络、真实恢复包或用户目录。 */
import assert from 'node:assert/strict'
import { createPackage } from '@electron/asar'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inspectRuntime, verifyKit } from './make-recovery-kit.mjs'

const dir = mkdtempSync(join(tmpdir(), 'dsh-recovery-kit-'))
const save = (name, data) => {
  const file = join(dir, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
}

try {
  const name = '@deepseek-ai/dsh'
  const version = '0.3.0-rc.4'
  const cli = 'node_modules/' + name
  const dep = 'node_modules/native'
  const pkg = { dependencies: { [name]: version } }
  const source = { resolved: 'https://registry.npmjs.org/example/-/example.tgz', integrity: 'sha512-test' }
  const packages = {
    [cli]: { ...source, version },
    [dep]: { ...source, version: '1.0.0', optional: true, os: ['win32'], cpu: ['x64'] },
  }
  const info = { name, version, engines: { node: '^24.22.3 || >=26.13.1' } }
  save('package.json', pkg)
  save('package-lock.json', { packages: { '': pkg, ...packages } })
  save('node_modules/.package-lock.json', { packages })
  save(cli + '/package.json', info)
  save(cli + '/lib/bin.js', '')
  save(dep + '/package.json', packages[dep])
  assert.deepEqual(inspectRuntime(dir).packages, { [cli]: version, [dep]: '1.0.0' })
  save('node_modules/.package-lock.json', { packages: { [cli]: packages[cli] } })
  assert.throws(() => inspectRuntime(dir), /缺少依赖 node_modules\/native/)
  save('node_modules/.package-lock.json', { packages })
  save(cli + '/package.json', { ...info, version: '0.3.0-rc.5' })
  assert.throws(() => inspectRuntime(dir), /依赖版本错误/)
  save(cli + '/package.json', { ...info, engines: { node: '>=27' } })
  assert.throws(() => inspectRuntime(dir), /引擎范围/)
  save(cli + '/package.json', info)
  save('node_modules/example/.credentials.yaml', 'dummy')
  assert.throws(() => inspectRuntime(dir), /不应封存/)
  save('SHA256SUMS.txt', '')
  await assert.rejects(verifyKit(dir), /清单不完整/)
  save('desktop.zip', 'modified')
  save('SHA256SUMS.txt', '0  desktop.zip\n'.repeat(5))
  await assert.rejects(verifyKit(dir), /校验失败 desktop.zip/)
  const missing = spawnSync(process.execPath, [join(import.meta.dirname, 'pack-sanity-test.mjs'), '--unpacked', dir],
    { windowsHide: true, encoding: 'utf8' })
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /当次打包产物缺失/)
  // 提供可读归档和完整的目录结构，但让二维码模块返回错误内容。
  const unpacked = 'resources/app.asar.unpacked/node_modules/'
  save(unpacked + '@tencent-connect/qqbot-nodejs/dist/index.js', 'exports.QQBot = class {}')
  save(unpacked + 'ws/index.js', 'module.exports = {}')
  save(unpacked + 'qrcode/index.js', '')
  save('fake/node_modules/qrcode/index.js', 'exports.toDataURL = async () => "not a PNG"')
  await createPackage(join(dir, 'fake'), join(dir, 'resources/app.asar'))
  const broken = spawnSync(process.execPath, [join(import.meta.dirname, 'pack-sanity-test.mjs'), '--unpacked', dir],
    { windowsHide: true, encoding: 'utf8', timeout: 20000 })
  assert.notEqual(broken.status, 0)
  assert.match(broken.stdout, /✗ .*二维码生成/)
  console.log('✓ 封存检查拒绝版本漂移、缺少原生依赖、个人文件、损坏材料、缺失产物和无法生成二维码的包')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
