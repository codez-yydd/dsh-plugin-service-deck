import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { testRoot } from './helpers.js'

async function readJson(relative) {
  return JSON.parse(await fs.readFile(path.join(testRoot, relative), 'utf8'))
}

test('package manifest is a DSH bundle with the native web client and required display resources', async () => {
  const pkg = await readJson('package.json')
  assert.equal(pkg.name, 'dsh-plugin-service-deck')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './host.js')
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.3')
  assert.equal(pkg.dsh.bundle.patch, './service-deck.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  for (const file of ['host.js', 'client.js', 'service-deck.yml', 'icon.svg', 'locale/zh.json', 'locale/en.json']) {
    await fs.access(path.join(testRoot, file))
  }

  const zh = await readJson('locale/zh.json')
  const en = await readJson('locale/en.json')
  assert.equal(zh.meta.title, '服务')
  assert.equal(en.meta.title, 'Services')
  assert.ok(zh.meta.description.length > 20)
  assert.ok(en.meta.description.length > 20)
  assert.equal('detail' in zh.meta, false)
  assert.equal('detail' in en.meta, false)

  const icon = await fs.readFile(path.join(testRoot, 'icon.svg'), 'utf8')
  assert.match(icon, /width="36" height="36" viewBox="0 0 36 36"/)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
  assert.equal(/<script|<image|<foreignObject/i.test(icon), false)
  const patch = await fs.readFile(path.join(testRoot, 'service-deck.yml'), 'utf8')
  assert.match(patch, /name:\s*dsh-plugin-service-deck/)

  const clientSource = await fs.readFile(path.join(testRoot, 'client.js'), 'utf8')
  assert.ok(!clientSource.includes('@deepseek-ai/dsh-client-ui-primitives'))
  assert.ok(!clientSource.includes('conversation.session.header.views.actions'))
  assert.ok(!clientSource.includes('document.body.appendChild'))
})

test('npm pack --dry-run includes the runtime, locales, icon, and docs and excludes tests and temporary files', { timeout: 30000 }, async (t) => {
  const npmCli = process.env.npm_execpath
  const args = ['pack', '--dry-run', '--json', '--ignore-scripts']
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...args], { cwd: testRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: testRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32' })
  if (result.error) {
    t.skip('npm is not available: ' + result.error.message)
    return
  }
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.length, 1)
  const packed = new Set(report[0].files.map((file) => file.path))
  for (const required of [
    'package.json', 'README.md', 'LICENSE', 'host.js', 'client.js',
    'lib/scanner.js', 'lib/process-manager.js', 'lib/api.js', 'lib/workspace.js',
    'lib/service-deck.js', 'lib/log-store.js', 'lib/tooling.js', 'lib/parsers.js',
    'lib/gradle-init.js', 'lib/errors.js', 'service-deck.yml',
    'locale/zh.json', 'locale/en.json', 'icon.svg',
  ]) {
    assert.ok(packed.has(required), `packed output should include ${required}`)
  }
  for (const pathName of packed) {
    assert.equal(pathName.startsWith('test/'), false, `test file should not be packed: ${pathName}`)
    assert.equal(pathName.startsWith('.test-tmp/'), false, `temporary file should not be packed: ${pathName}`)
    assert.equal(pathName.endsWith('.tgz'), false)
  }
})
