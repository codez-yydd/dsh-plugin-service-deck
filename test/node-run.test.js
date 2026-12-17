import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { handleApiRequest } from '../lib/api.js'
import { nodeRunPlan, resolveNodeRunLaunch } from '../lib/package-plan.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { scanWorkspace } from '../lib/scanner.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { makeTempDirectory, waitFor, writeFiles } from './helpers.js'

function winEnv(pathValue) {
  return { PATH: pathValue, PATHEXT: '.COM;.EXE;.BAT;.CMD' }
}

function nodeProject(files) {
  return {
    'package.json': JSON.stringify({ name: 'app', scripts: { dev: 'node server.cjs' }, devDependencies: { vite: '^6' } }),
    'index.html': '<div id="app"></div>\n',
    ...files,
  }
}

async function resolveFake(plan, toolDir, root) {
  return resolveNodeRunLaunch(plan, {
    platform: 'win32',
    env: winEnv(toolDir),
    envPath: toolDir,
    cwd: plan.cwd,
    workspaceRoot: root,
  })
}

test('Windows Node run resolution reuses installed pnpm/npm/yarn layouts and requires only a native bun.exe', async (t) => {
  const root = await makeTempDirectory('node-run-resolver-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const project = path.join(root, 'project space & app')
  await writeFiles(project, nodeProject({}))

  // Installed pnpm.cmd -> node_modules/pnpm bin entry: native exe or JS CLI.
  const cliTool = path.join(root, 'tool dir & pnpm cli')
  await writeFiles(cliTool, {
    'pnpm.cmd': '@echo off\r\n',
    'node.exe': '',
    'node_modules/pnpm/package.json': JSON.stringify({ name: 'pnpm', bin: { pnpm: 'bin/pnpm.cjs' } }),
    'node_modules/pnpm/bin/pnpm.cjs': '// pnpm cli\n',
  })
  const cliPlan = nodeRunPlan({ cwd: project, projectRoot: 'apps/web', packageManager: 'pnpm', script: 'dev' })
  const cli = await resolveFake(cliPlan, cliTool, root)
  assert.equal(cli.ok, true, JSON.stringify(cli))
  assert.equal(cli.launch.nodeRuntime.via, 'pnpm-cli')
  assert.equal(await fs.realpath(cli.launch.executable), await fs.realpath(path.join(cliTool, 'node.exe')))
  assert.deepEqual(cli.launch.args, [await fs.realpath(path.join(cliTool, 'node_modules/pnpm/bin/pnpm.cjs')), 'run', 'dev'])
  assert.equal(cli.launch.nodeRuntime.toolPath, path.join(cliTool, 'pnpm.cmd'))

  const nativeTool = path.join(root, 'tool dir & pnpm native')
  await writeFiles(nativeTool, {
    'pnpm.cmd': '@echo off\r\n',
    'node.exe': '',
    'node_modules/pnpm/package.json': JSON.stringify({ name: 'pnpm', bin: { pnpm: 'pnpm.exe' } }),
    'node_modules/pnpm/pnpm.exe': '',
  })
  const native = await resolveFake(cliPlan, nativeTool, root)
  assert.equal(native.ok, true, JSON.stringify(native))
  assert.equal(native.launch.nodeRuntime.via, 'pnpm-exe')
  assert.equal(await fs.realpath(native.launch.executable), await fs.realpath(path.join(nativeTool, 'node_modules/pnpm/pnpm.exe')))
  assert.deepEqual(native.launch.args, ['run', 'dev'])

  for (const pm of ['npm', 'yarn']) {
    const tool = path.join(root, `tool dir & ${pm}`)
    await writeFiles(tool, {
      [`${pm}.cmd`]: '@echo off\r\n',
      'node.exe': '',
      [`node_modules/${pm}/package.json`]: JSON.stringify({ name: pm, bin: { [pm]: `bin/${pm}.js` } }),
      [`node_modules/${pm}/bin/${pm}.js`]: `// ${pm} cli\n`,
    })
    const plan = nodeRunPlan({ cwd: project, projectRoot: 'apps/web', packageManager: pm, script: 'dev' })
    const resolved = await resolveFake(plan, tool, root)
    assert.equal(resolved.ok, true, `${pm}: ${JSON.stringify(resolved)}`)
    assert.equal(resolved.launch.nodeRuntime.via, `${pm}-cli`)
    assert.equal(await fs.realpath(resolved.launch.args[0]), await fs.realpath(path.join(tool, `node_modules/${pm}/bin/${pm}.js`)))
    assert.deepEqual(resolved.launch.args.slice(1), ['run', 'dev'])
  }
  const yarnFallbackTool = path.join(root, 'tool dir & yarn fallback')
  await writeFiles(yarnFallbackTool, {
    'yarn.cmd': '@echo off\r\n',
    'node.exe': '',
    'node_modules/yarn/bin/yarn.js': '// yarn cli without package bin metadata\n',
  })
  const yarnFallback = await resolveFake(
    nodeRunPlan({ cwd: project, projectRoot: 'apps/web', packageManager: 'yarn', script: 'dev' }),
    yarnFallbackTool,
    root,
  )
  assert.equal(yarnFallback.ok, true, JSON.stringify(yarnFallback))
  assert.equal(yarnFallback.launch.nodeRuntime.via, 'yarn-cli')
  assert.equal(await fs.realpath(yarnFallback.launch.args[0]), await fs.realpath(path.join(yarnFallbackTool, 'node_modules/yarn/bin/yarn.js')))

  const corepackTool = path.join(root, 'tool dir & corepack')
  await writeFiles(corepackTool, {
    'pnpm.cmd': '@echo off\r\n',
    'node.exe': '',
    'node_modules/corepack/dist/pnpm.js': '// corepack pnpm\n',
  })
  const corepack = await resolveFake(cliPlan, corepackTool, root)
  assert.equal(corepack.ok, true, JSON.stringify(corepack))
  assert.equal(corepack.launch.nodeRuntime.via, 'corepack-pnpm')
  assert.equal(await fs.realpath(corepack.launch.args[0]), await fs.realpath(path.join(corepackTool, 'node_modules/corepack/dist/pnpm.js')))

  // Native bun.exe runs without Node at all; direct executable routes do not
  // invent a Node requirement. Missing npm/pnpm projects still report both.
  const bunTool = path.join(root, 'tool dir & bun')
  await writeFiles(bunTool, { 'bun.exe': '' })
  const bunPlan = nodeRunPlan({ cwd: project, projectRoot: 'apps/web', packageManager: 'bun', script: 'dev' })
  const bun = await resolveFake(bunPlan, bunTool, root)
  assert.equal(bun.ok, true, JSON.stringify(bun))
  assert.equal(bun.launch.nodeRuntime.via, 'direct-exe')
  assert.equal(bun.launch.nodeRuntime.nodePath, null)
  assert.equal(await fs.realpath(bun.launch.executable), await fs.realpath(path.join(bunTool, 'bun.exe')))

  const emptyTool = path.join(root, 'empty tools')
  await fs.mkdir(emptyTool, { recursive: true })
  const missingPnpm = await resolveFake(cliPlan, emptyTool, root)
  assert.equal(missingPnpm.ok, false)
  assert.deepEqual(missingPnpm.missingTools, ['pnpm', 'node'])
  const missingBun = await resolveFake(bunPlan, emptyTool, root)
  assert.equal(missingBun.ok, false)
  assert.deepEqual(missingBun.missingTools, ['bun'])
})

test('catalog uses the shared Node resolver for ancestor packageManager and native bun, and matches Host validation', async (t) => {
  const root = await makeTempDirectory('node-run-catalog-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await writeFiles(root, {
    'package.json': JSON.stringify({ name: 'root', private: true, packageManager: 'pnpm@10.30.3' }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    'apps/web-ele/package.json': JSON.stringify({
      name: '@test/web-ele',
      scripts: { dev: 'pnpm node server.cjs' },
      devDependencies: { vite: '^6' },
    }),
    'apps/web-ele/index.html': '<div id="app"></div>\n',
    'apps/bun-app/package.json': JSON.stringify({
      name: 'bun-app',
      packageManager: 'bun@1.2.0',
      scripts: { dev: 'bun run server.ts' },
      devDependencies: { vite: '^6' },
    }),
    'apps/bun-app/index.html': '<div id="app"></div>\n',
  })
  const bunTool = path.join(root, 'bun-tool')
  await writeFiles(bunTool, { 'bun.exe': '' })
  const bunScan = await scanWorkspace(root, {
    platform: 'win32',
    env: winEnv(bunTool),
    envPath: bunTool,
  })
  const bunService = bunScan.services.find((service) => service.relativePath === 'apps/bun-app')
  assert.ok(bunService)
  assert.equal(bunService.command, 'bun run dev')
  assert.deepEqual(bunService.missingTools, [])
  assert.deepEqual(bunService.hints, [])
  assert.equal(bunService.launch.kind, 'node')
  assert.equal(bunService.launch.nodeRuntime.via, 'direct-exe')
  assert.equal(bunService.launch.nodeRuntime.nodePath, null)

  // Package-manager declaration on an ancestor workspace root pins pnpm even
  // when the app itself has no lockfile or packageManager field.
  const pnpmScan = await scanWorkspace(root)
  const web = pnpmScan.services.find((service) => service.relativePath === 'apps/web-ele')
  assert.ok(web)
  assert.equal(web.command, 'pnpm run dev')
  assert.deepEqual(web.missingTools, [])
  assert.deepEqual(web.hints, [])
  assert.equal(web.launch.kind, 'node')
  assert.equal(web.launch.nodeRuntime.packageManager, 'pnpm')
  assert.equal(web.launch.nodeRuntime.script, 'dev')
  assert.equal(web.launch.cwd, path.join(root, 'apps', 'web-ele'))

  // The catalog does not expose resolved paths or runtime metadata.
  const publicWeb = pnpmScan.publicServices.find((service) => service.relativePath === 'apps/web-ele')
  assert.ok(publicWeb)
  assert.ok(!JSON.stringify(publicWeb).includes('nodeRuntime'))
  assert.ok(!JSON.stringify(publicWeb).includes('toolPath'))

  // Tampered launches are rejected before any process is spawned.
  const manager = new ServiceProcessManager({ tempRoot: path.join(root, 'run'), graceMs: 300, killGraceMs: 300 })
  t.after(() => manager.dispose())
  const baseService = { id: web.id, name: web.name, command: web.command }
  const tampered = [
    { ...web.launch, executable: path.join(root, 'bun-tool', 'bun.exe'), args: ['run', 'dev'] },
    { ...web.launch, args: ['run', 'build'] },
    {
      ...web.launch,
      args: [path.join(root, 'package.json'), 'run', 'dev'],
    },
    {
      ...web.launch,
      nodeRuntime: { ...web.launch.nodeRuntime, via: 'unknown-route' },
    },
    {
      ...web.launch,
      nodeRuntime: { ...web.launch.nodeRuntime, entryPath: path.join(root, 'package.json') },
    },
  ]
  for (const launch of tampered) {
    await assert.rejects(
      manager.start('scope', { ...baseService, launch }, root),
      (error) => error.code === 'LAUNCH_PATH_REJECTED',
    )
  }
})

function httpGet(port) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path: '/', timeout: 3000 }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, body }))
    })
    request.on('timeout', () => request.destroy(new Error('HTTP timeout')))
    request.on('error', reject)
  })
}

test('real Windows Host runs nested pnpm from a spaced monorepo cwd, returns HTTP, restarts with a new PID, and stops on loopback', { timeout: 120000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows package-manager launch validation')
    return
  }
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'sd node run-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = path.join(base, 'workspace & apps')
  const app = path.join(root, 'apps', 'web ele')
  const server = String.raw`const http = require('http')
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('NODE_RUN_OK ' + JSON.stringify({ cwd: process.cwd(), pid: process.pid, agent: process.env.npm_config_user_agent || '' }))
})
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address()
  console.log('NODE_RUN_READY ' + JSON.stringify({ port, pid: process.pid, cwd: process.cwd(), agent: process.env.npm_config_user_agent || '' }))
})
setInterval(() => {}, 1000)
`
  await writeFiles(root, {
    'package.json': JSON.stringify({ name: 'mono-root', private: true, packageManager: 'pnpm@10.30.3' }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'apps/web ele/package.json': JSON.stringify({
      name: '@test/web-ele',
      private: true,
      scripts: { dev: 'pnpm node server.cjs', build: 'pnpm node build.cjs' },
      devDependencies: { vite: '^6' },
    }),
    'apps/web ele/index.html': '<div id="app"></div>\n',
    'apps/web ele/server.cjs': server,
  })

  const scan = await scanWorkspace(root)
  const service = scan.services.find((item) => item.relativePath === 'apps/web ele')
  if (!service || service.launch.kind !== 'node') {
    t.skip('No resolvable native pnpm installation is available on this machine')
    return
  }
  // The machine's installed pnpm can be newer; from the app cwd it must obey
  // the workspace root packageManager declaration without any manual env.
  const version = spawnSync(service.launch.executable, ['--version'], {
    cwd: service.launch.cwd,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  })
  assert.equal(version.status, 0, version.stderr)
  assert.equal(version.stdout.trim(), '10.30.3')
  assert.deepEqual(service.missingTools, [])
  assert.deepEqual(service.hints, [])
  assert.equal(service.launch.nodeRuntime.packageManager, 'pnpm')
  assert.equal(service.launch.cwd, path.join(app))

  const scope = 'ws-node-real'
  const sessionId = 's-node-real'
  const tempRoot = await makeTempDirectory('node-run-temp-')
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 800 })
  let serviceId = null
  t.after(async () => {
    if (serviceId) {
      try { await manager.stop(scope, serviceId) } catch {}
    }
    await manager.dispose()
    await fs.rm(tempRoot, { recursive: true, force: true })
  })
  const workspaces = [{ id: scope, title: 'node run', path: root, sessionIds: [sessionId] }]
  const resolveWorkspace = createWorkspaceResolver({
    sessions: { get: (id) => id === sessionId ? { id } : undefined },
    workspaceRegistry: { list: () => workspaces },
    workingDirectory: { get: () => root, host: () => undefined },
  })
  const deck = createServiceDeckService({ resolveWorkspace, manager })
  const call = async (body) => {
    const request = new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const response = await handleApiRequest(request, deck)
    return { status: response.status, payload: await response.json() }
  }

  const catalog = await call({ action: 'catalog', sessionId })
  assert.equal(catalog.status, 200)
  const listed = catalog.payload.data.services.find((item) => item.relativePath === 'apps/web ele')
  assert.ok(listed)
  serviceId = listed.id
  assert.deepEqual(listed.missingTools, [])
  assert.deepEqual(listed.hints, [])
  assert.ok(!JSON.stringify(catalog.payload).includes('nodeRuntime'))
  const deniedArgs = await call({ action: 'start', sessionId, serviceId, args: ['run', 'evil'] })
  assert.equal(deniedArgs.status, 400)
  assert.equal(manager.state(scope, serviceId).status, 'idle')

  async function waitReady(timeoutMs = 90000) {
    return waitFor(async () => {
      const state = manager.state(scope, serviceId)
      if (state.status !== 'running') return null
      const logs = manager.logs(scope, serviceId, { epoch: state.logEpoch, after: 0 }).logs.entries
      for (let index = logs.length - 1; index >= 0; index -= 1) {
        const marker = logs[index].text.indexOf('NODE_RUN_READY ')
        if (marker !== -1) {
          try {
            return JSON.parse(logs[index].text.slice(marker + 'NODE_RUN_READY '.length))
          } catch {}
        }
      }
      return null
    }, { timeoutMs, intervalMs: 50, message: 'The Node run did not announce its loopback port' })
  }
  async function portClosed(port) {
    await waitFor(async () => {
      try {
        await httpGet(port)
        return false
      } catch {
        return true
      }
    }, { timeoutMs: 10000, intervalMs: 100, message: `Port ${port} was not released` })
  }

  const started = await call({ action: 'start', sessionId, serviceId })
  assert.equal(started.status, 200, JSON.stringify(started.payload))
  const first = await waitReady()
  assert.equal(first.cwd, await fs.realpath(app))
  assert.match(first.agent, /pnpm\/10\.30\.3/)
  const firstResponse = await httpGet(first.port)
  assert.equal(firstResponse.status, 200)
  assert.ok(firstResponse.body.startsWith('NODE_RUN_OK '))
  assert.ok(firstResponse.body.includes(`\"pid\":${first.pid}`))

  const restarted = await call({ action: 'restart', sessionId, serviceId })
  assert.equal(restarted.status, 200, JSON.stringify(restarted.payload))
  const second = await waitFor(async () => {
    const ready = await waitReady()
    return ready && ready.pid !== first.pid ? ready : null
  }, { timeoutMs: 90000, intervalMs: 50, message: 'The restarted Node run did not produce a new PID' })
  assert.notEqual(second.pid, first.pid)
  assert.equal(second.cwd, await fs.realpath(app))
  assert.match(second.agent, /pnpm\/10\.30\.3/)
  const secondResponse = await httpGet(second.port)
  assert.equal(secondResponse.status, 200)
  assert.ok(secondResponse.body.includes(`\"pid\":${second.pid}`))
  await portClosed(first.port)

  const stopped = await call({ action: 'stop', sessionId, serviceId })
  assert.equal(stopped.status, 200)
  await waitFor(() => manager.state(scope, serviceId).status === 'stopped', { timeoutMs: 10000 })
  await portClosed(second.port)
})

test('real Host lifecycle calls start, restart and stop only the addressed selected Node service', { timeout: 120000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows package-manager launch validation')
    return
  }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-node-selected-'))
  const tempRoot = await makeTempDirectory('node-selected-temp-')
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 800 })
  t.after(async () => {
    await manager.dispose()
    await fs.rm(tempRoot, { recursive: true, force: true })
    await fs.rm(root, { recursive: true, force: true })
  })
  const serverScript = (label) => `const http = require('http')
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' })
  res.end('${label} ' + process.pid)
})
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address()
  console.log('BULK_READY ' + JSON.stringify({ label: '${label}', port, pid: process.pid }))
})
setInterval(() => {}, 1000)
`
  await writeFiles(root, {
    'package.json': JSON.stringify({
      name: 'selected-root',
      private: true,
      workspaces: ['apps/*'],
      scripts: { dev: 'turbo run dev' },
    }),
    'package-lock.json': JSON.stringify({ name: 'selected-root', lockfileVersion: 3, packages: {} }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    'apps/one/package.json': JSON.stringify({ name: 'one', private: true, scripts: { dev: 'node server.cjs' } }),
    'apps/one/server.cjs': serverScript('ONE'),
    'apps/two/package.json': JSON.stringify({ name: 'two', private: true, scripts: { dev: 'node server.cjs' } }),
    'apps/two/server.cjs': serverScript('TWO'),
  })
  const scope = 'ws-selected'
  const sessionId = 's-selected'
  const workspaces = [{ id: scope, title: 'selected', path: root, sessionIds: [sessionId] }]
  const resolveWorkspace = createWorkspaceResolver({
    sessions: { get: (id) => id === sessionId ? { id } : undefined },
    workspaceRegistry: { list: () => workspaces },
    workingDirectory: { get: () => root, host: () => undefined },
  })
  const deck = createServiceDeckService({ resolveWorkspace, manager })
  const call = async (body) => {
    const request = new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const response = await handleApiRequest(request, deck)
    return { status: response.status, payload: await response.json() }
  }
  const catalog = await call({ action: 'catalog', sessionId })
  assert.equal(catalog.status, 200)
  const one = catalog.payload.data.services.find((item) => item.relativePath === 'apps/one')
  const two = catalog.payload.data.services.find((item) => item.relativePath === 'apps/two')
  assert.ok(one && two)
  assert.deepEqual(one.missingTools, [])
  assert.deepEqual(two.missingTools, [])

  const waitReady = (serviceId, notPid = null) => waitFor(async () => {
    const state = manager.state(scope, serviceId)
    if (state.status !== 'running') return null
    const logs = manager.logs(scope, serviceId, { epoch: state.logEpoch, after: 0 }).logs.entries
    for (let index = logs.length - 1; index >= 0; index -= 1) {
      const marker = logs[index].text.indexOf('BULK_READY ')
      if (marker === -1) continue
      const parsed = JSON.parse(logs[index].text.slice(marker + 'BULK_READY '.length))
      if (notPid === null || parsed.pid !== notPid) return parsed
    }
    return null
  }, { timeoutMs: 60000, intervalMs: 40, message: `Service ${serviceId} did not start` })
  const portClosed = (port) => waitFor(async () => {
    try {
      await httpGet(port)
      return false
    } catch {
      return true
    }
  }, { timeoutMs: 10000, intervalMs: 100, message: `Port ${port} did not close` })

  assert.equal((await call({ action: 'start', sessionId, serviceId: one.id })).status, 200)
  const firstOne = await waitReady(one.id)
  assert.equal((await httpGet(firstOne.port)).status, 200)
  assert.equal(manager.state(scope, two.id).status, 'idle', 'starting one selected service must not start the other')

  assert.equal((await call({ action: 'start', sessionId, serviceId: two.id })).status, 200)
  const firstTwo = await waitReady(two.id)
  assert.equal((await httpGet(firstTwo.port)).status, 200)

  assert.equal((await call({ action: 'stop', sessionId, serviceId: one.id })).status, 200)
  await waitFor(() => manager.state(scope, one.id).status === 'stopped', { timeoutMs: 10000 })
  await portClosed(firstOne.port)
  assert.equal(manager.state(scope, two.id).status, 'running', 'stopping one selected service must not stop the other')
  assert.equal((await httpGet(firstTwo.port)).status, 200)

  // Restart on a stopped service starts it directly, matching the shared
  // single/bulk predicate and Host restart semantics.
  assert.equal((await call({ action: 'restart', sessionId, serviceId: one.id })).status, 200)
  const secondOne = await waitReady(one.id, firstOne.pid)
  assert.notEqual(secondOne.pid, firstOne.pid)
  assert.equal((await httpGet(secondOne.port)).status, 200)
  assert.equal(manager.state(scope, two.id).status, 'running')
  assert.equal((await httpGet(firstTwo.port)).status, 200)

  assert.equal((await call({ action: 'stop', sessionId, serviceId: one.id })).status, 200)
  assert.equal((await call({ action: 'stop', sessionId, serviceId: two.id })).status, 200)
  await portClosed(secondOne.port)
  await portClosed(firstTwo.port)
})
