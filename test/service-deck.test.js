import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { handleApiRequest } from '../lib/api.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import { findExecutable } from '../lib/tooling.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { makeTempDirectory, makeWorkspace, waitFor } from './helpers.js'

async function setupHost(t, spec) {
  const roots = {}
  const workspaces = []
  const workspaceIdByKey = {}
  for (const [key, workspace] of Object.entries(spec.workspaces)) {
    const made = await makeWorkspace(workspace.files, `deck-${key}-`)
    t.after(() => made.cleanup())
    roots[key] = made.root
    workspaceIdByKey[key] = workspace.id || `ws-${key}`
    workspaces.push({
      id: workspaceIdByKey[key],
      title: workspace.title || key,
      path: made.root,
      sessionIds: workspace.sessions,
    })
  }

  const tempRoot = await makeTempDirectory('deck-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 500, killGraceMs: 500 })
  t.after(() => manager.dispose())
  const sessions = new Map()
  const sessionWorkspace = new Map()
  for (const [key, workspace] of Object.entries(spec.workspaces)) {
    for (const sessionId of workspace.sessions) {
      sessions.set(sessionId, { id: sessionId })
      sessionWorkspace.set(sessionId, key)
    }
  }
  for (const sessionId of spec.extraSessions ?? []) sessions.set(sessionId, { id: sessionId })
  const overrides = spec.overrides ?? {}
  const resolveWorkspace = createWorkspaceResolver({
    sessions: { get: (id) => sessions.get(id) },
    workspaceRegistry: { list: () => workspaces },
    workingDirectory: {
      get: (session) => overrides[session.id]?.cwd ?? roots[sessionWorkspace.get(session.id)] ?? path.dirname(roots[Object.keys(roots)[0]]),
      host: (session) => overrides[session.id]?.host,
    },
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
  return { roots, manager, deck, call, workspaceIdByKey, tempRoot, resolveWorkspace }
}

async function waitForState(manager, scopeId, serviceId, status, timeoutMs = 10000) {
  await waitFor(() => manager.state(scopeId, serviceId).status === status, {
    timeoutMs,
    message: `service ${serviceId} did not reach ${status}`,
  })
}

test('host resolves Session workspace, shares one runtime across chats, and isolates different workspaces', { timeout: 40000 }, async (t) => {
  const host = await setupHost(t, {
    workspaces: {
      alpha: {
        title: 'Alpha workspace',
        sessions: ['a1', 'a2'],
        files: {
          'svc/package.json': JSON.stringify({ name: 'svc', scripts: { dev: 'node server.cjs' } }),
          'svc/server.cjs': `console.log('ALPHA_READY'); let n=0; setInterval(()=>console.log('ALPHA_TICK '+(++n)),50);`,
        },
      },
      beta: {
        title: 'Beta workspace',
        sessions: ['b1'],
        files: {
          'svc/package.json': JSON.stringify({ name: 'svc', scripts: { dev: 'node server.cjs' } }),
          'svc/server.cjs': `console.log('BETA_READY'); let n=0; setInterval(()=>console.log('BETA_TICK '+(++n)),50);`,
        },
      },
    },
    extraSessions: ['orphan'],
  })
  const { call, manager, workspaceIdByKey } = host
  const catalog = await call({ action: 'catalog', sessionId: 'a1' })
  assert.equal(catalog.status, 200)
  assert.equal(catalog.payload.ok, true)
  assert.equal(catalog.payload.data.workspace.name, 'Alpha workspace')
  assert.equal(catalog.payload.data.services.length, 1)
  const service = catalog.payload.data.services[0]
  assert.equal(service.removed, false)
  assert.deepEqual(Object.keys(service).sort(), [
    'command', 'description', 'group', 'groupLabel', 'hints', 'id', 'missingTools',
    'name', 'package', 'relativePath', 'removed', 'technology',
  ])
  assert.deepEqual(Object.keys(service.package).sort(), [
    'available', 'command', 'expectedOutput', 'kind', 'missingTools', 'reason', 'supported', 'tool',
  ])
  assert.equal('args' in service.package, false)
  const serialized = JSON.stringify(catalog.payload)
  for (const forbidden of ['"launch"', '"cwd"', '"sources"', '"signature"', '"packagePlan"', '"args"']) {
    assert.ok(!serialized.includes(forbidden))
  }

  assert.equal((await call({ action: 'start', sessionId: 'a1', serviceId: service.id })).status, 200)
  const alphaScope = workspaceIdByKey.alpha
  await waitForState(manager, alphaScope, service.id, 'running')
  await waitFor(() => manager.logs(alphaScope, service.id, { epoch: manager.state(alphaScope, service.id).logEpoch })
    .logs.entries.some((entry) => entry.text.includes('ALPHA_READY')))

  const alphaState = manager.state(alphaScope, service.id)
  const shared = await call({
    action: 'sync', sessionId: 'a2', watch: { serviceId: service.id, after: 0, epoch: alphaState.logEpoch },
  })
  assert.equal(shared.status, 200)
  assert.equal(shared.payload.data.watch.state.status, 'running')
  assert.equal(shared.payload.data.watch.state.pid, alphaState.pid)
  assert.ok(shared.payload.data.watch.logs.entries.some((entry) => entry.text.includes('ALPHA_READY')))
  assert.ok(!shared.payload.data.watch.logs.entries.some((entry) => entry.text.includes('BETA_')))

  assert.equal((await call({ action: 'catalog', sessionId: 'b1' })).payload.data.workspace.name, 'Beta workspace')
  const betaService = (await call({ action: 'catalog', sessionId: 'b1' })).payload.data.services[0]
  assert.equal(betaService.id, service.id)
  assert.equal((await call({ action: 'start', sessionId: 'b1', serviceId: betaService.id })).status, 200)
  const betaScope = workspaceIdByKey.beta
  await waitForState(manager, betaScope, betaService.id, 'running')
  await waitFor(() => manager.logs(betaScope, betaService.id, { epoch: manager.state(betaScope, betaService.id).logEpoch })
    .logs.entries.some((entry) => entry.text.includes('BETA_READY')))
  assert.notEqual(manager.state(alphaScope, service.id).pid, manager.state(betaScope, betaService.id).pid)

  const betaLog = await call({
    action: 'sync', sessionId: 'b1', watch: { serviceId: betaService.id, after: 0, epoch: manager.state(betaScope, betaService.id).logEpoch },
  })
  assert.ok(betaLog.payload.data.watch.logs.entries.some((entry) => entry.text.includes('BETA_READY')))
  assert.ok(!betaLog.payload.data.watch.logs.entries.some((entry) => entry.text.includes('ALPHA_')))

  // A different chat in Alpha can stop the runtime that a1 started.
  assert.equal((await call({ action: 'stop', sessionId: 'a2', serviceId: service.id })).status, 200)
  await waitForState(manager, alphaScope, service.id, 'stopped')
  assert.equal(manager.state(betaScope, betaService.id).status, 'running')
  assert.equal((await call({ action: 'stop', sessionId: 'b1', serviceId: betaService.id })).status, 200)
  await waitForState(manager, betaScope, betaService.id, 'stopped')

  const orphan = await call({ action: 'catalog', sessionId: 'orphan' })
  assert.equal(orphan.status, 409)
  assert.equal(orphan.payload.error.code, 'WORKSPACE_NOT_ASSOCIATED')
  const unknown = await call({ action: 'catalog', sessionId: 'missing-session' })
  assert.equal(unknown.status, 409)
  assert.equal(unknown.payload.error.code, 'SESSION_NOT_LIVE')
})

test('passing a directory, command, workspace id, or extra keys is rejected before dispatch', async (t) => {
  const host = await setupHost(t, {
    workspaces: {
      one: {
        sessions: ['s1'],
        files: {
          'svc/package.json': JSON.stringify({ scripts: { dev: 'node server.cjs' } }),
          'svc/server.cjs': 'console.log("READY"); setInterval(()=>{},1000);',
        },
      },
    },
  })
  const { call } = host
  const service = (await call({ action: 'catalog', sessionId: 's1' })).payload.data.services[0]
  const invalid = [
    { action: 'catalog', sessionId: 's1', path: '/tmp/elsewhere' },
    { action: 'catalog', sessionId: 's1', command: 'sh -c id' },
    { action: 'catalog', sessionId: 's1', workspaceId: 'ws-one' },
    { action: 'start', sessionId: 's1', serviceId: service.id, cwd: '/tmp' },
    { action: 'start', sessionId: 's1', serviceId: service.id, args: ['-c', 'id'] },
    { action: 'sync', sessionId: 's1', watch: { serviceId: service.id, extra: true } },
    { action: 'start', sessionId: 's1', serviceId: 'nope' },
  ]
  for (const body of invalid.slice(0, 6)) {
    const result = await call(body)
    assert.equal(result.status, 400, JSON.stringify(body))
    assert.equal(result.payload.error.code, 'VALIDATION_ERROR')
  }
  const missingService = await call(invalid[6])
  assert.equal(missingService.status, 404)
  assert.equal(missingService.payload.error.code, 'SERVICE_NOT_FOUND')

  const getResponse = await handleApiRequest(new Request('http://localhost/api/serviceDeck'), host.deck)
  assert.equal(getResponse.status, 405)
  const wrongType = await handleApiRequest(new Request('http://localhost/api/serviceDeck', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}',
  }), host.deck)
  assert.equal(wrongType.status, 415)
  assert.equal((await call({ action: 'unknown', sessionId: 's1' })).status, 400)
  assert.equal(managerIdle(host.manager, 'ws-one'), true)
})

function managerIdle(manager, scopeId) {
  return Object.keys(manager.states(scopeId)).length === 0
}

test('a running service removed from the scan stays available for stop and logs, but cannot restart', { timeout: 30000 }, async (t) => {
  const host = await setupHost(t, {
    workspaces: {
      one: {
        sessions: ['s1'],
        files: {
          'svc/package.json': JSON.stringify({ name: 'svc', scripts: { dev: 'node server.cjs' } }),
          'svc/server.cjs': `console.log('REMOVED_READY'); let n=0; setInterval(()=>console.log('REMOVED_TICK '+(++n)),40);`,
        },
      },
    },
  })
  const { call, manager, roots, workspaceIdByKey } = host
  const scopeId = workspaceIdByKey.one
  const initial = await call({ action: 'catalog', sessionId: 's1' })
  const service = initial.payload.data.services[0]
  assert.equal((await call({ action: 'start', sessionId: 's1', serviceId: service.id })).status, 200)
  await waitForState(manager, scopeId, service.id, 'running')
  await waitFor(() => manager.logs(scopeId, service.id, { epoch: manager.state(scopeId, service.id).logEpoch })
    .logs.entries.some((entry) => entry.text.includes('REMOVED_READY')))

  await fs.rm(path.join(roots.one, 'svc', 'package.json'))
  const refreshed = await call({ action: 'catalog', sessionId: 's1' })
  assert.equal(refreshed.status, 200)
  assert.equal(refreshed.payload.data.services.length, 1)
  const stale = refreshed.payload.data.services[0]
  assert.equal(stale.id, service.id)
  assert.equal(stale.removed, true)
  assert.equal(refreshed.payload.data.states[stale.id].status, 'running')
  assert.ok(!JSON.stringify(refreshed.payload).includes('"launch"'))

  const logs = await call({
    action: 'sync', sessionId: 's1', watch: {
      serviceId: stale.id, after: 0, epoch: manager.state(scopeId, stale.id).logEpoch,
    },
  })
  assert.equal(logs.status, 200)
  assert.ok(logs.payload.data.watch.logs.entries.some((entry) => entry.text.includes('REMOVED_READY')))
  const startAgain = await call({ action: 'start', sessionId: 's1', serviceId: stale.id })
  assert.equal(startAgain.status, 404)
  assert.equal(startAgain.payload.error.code, 'SERVICE_NOT_FOUND')
  const restart = await call({ action: 'restart', sessionId: 's1', serviceId: stale.id })
  assert.equal(restart.status, 404)
  assert.equal(restart.payload.error.code, 'SERVICE_NOT_FOUND')

  assert.equal((await call({ action: 'stop', sessionId: 's1', serviceId: stale.id })).status, 200)
  await waitForState(manager, scopeId, stale.id, 'stopped')
  const afterStop = await call({ action: 'catalog', sessionId: 's1' })
  assert.equal(afterStop.payload.data.services.length, 0)
  assert.equal(afterStop.payload.data.states[stale.id].status, 'stopped')
})

test('the host enforces workspace membership matches and refuses remote or escaped working directories', async (t) => {
  const host = await setupHost(t, {
    workspaces: {
      one: { sessions: ['ok', 'remote', 'outside', 'dupe'], files: {} },
      two: { sessions: ['dupe'], files: {} },
    },
    overrides: {
      remote: { host: { id: 'ssh:example', cwd: '/srv/repo' } },
      outside: { cwd: path.dirname(path.resolve('.')) },
    },
  })
  const { resolveWorkspace, roots } = host
  const ok = await resolveWorkspace('ok')
  assert.equal(ok.title, 'one')
  assert.equal(ok.path, roots.one)
  await assert.rejects(resolveWorkspace('remote'), (error) => error.code === 'WORKSPACE_REMOTE_UNSUPPORTED')
  await assert.rejects(resolveWorkspace('outside'), (error) => error.code === 'WORKSPACE_MISMATCH')
  await assert.rejects(resolveWorkspace('dupe'), (error) => error.code === 'WORKSPACE_AMBIGUOUS')
  await assert.rejects(resolveWorkspace('nope'), (error) => error.code === 'SESSION_NOT_LIVE')
})

test('real Java main and npm dev run at the same time with separate logs and independent stop', { timeout: 45000 }, async (t) => {
  if (!(await findExecutable('npm')) || !(await findExecutable('java')) || !(await findExecutable('javac'))) {
    t.skip('npm, java, and javac are required for this integration test')
    return
  }
  const host = await setupHost(t, {
    workspaces: {
      one: {
        sessions: ['s1'],
        files: {
          'java/src/main/java/demo/Main.java': `package demo;
            public class Main {
              public static void main(String[] args) throws Exception {
                System.out.println("JAVA_READY");
                int n = 0;
                while (true) {
                  Thread.sleep(50);
                  System.out.println("JAVA_TICK " + (++n));
                }
              }
            }`,
          'web/package.json': JSON.stringify({ name: 'web', scripts: { dev: 'node server.cjs' } }),
          'web/server.cjs': `console.log('NPM_READY'); console.error('NPM_ERR_READY'); let n=0; setInterval(()=>console.log('NPM_TICK '+(++n)),50);`,
        },
      },
    },
  })
  const { call, manager, workspaceIdByKey, tempRoot } = host
  const scopeId = workspaceIdByKey.one
  const catalog = await call({ action: 'catalog', sessionId: 's1' })
  assert.equal(catalog.status, 200)
  const javaService = catalog.payload.data.services.find((service) => service.group === 'java')
  const npmService = catalog.payload.data.services.find((service) => service.group === 'node')
  assert.ok(javaService)
  assert.ok(npmService)
  assert.equal(javaService.relativePath, 'java')
  assert.match(javaService.command, /^javac -d <classes>/)
  assert.ok(!javaService.missingTools.includes('javac'))

  assert.equal((await call({ action: 'start', sessionId: 's1', serviceId: javaService.id })).status, 200)
  assert.equal((await call({ action: 'start', sessionId: 's1', serviceId: npmService.id })).status, 200)
  await waitForState(manager, scopeId, javaService.id, 'running', 20000)
  await waitForState(manager, scopeId, npmService.id, 'running')
  const text = (serviceId) => manager.logs(scopeId, serviceId, { epoch: manager.state(scopeId, serviceId).logEpoch })
    .logs.entries.map((entry) => entry.text).join('\n')
  await waitFor(() => text(javaService.id).includes('JAVA_READY') && text(npmService.id).includes('NPM_READY'), { timeoutMs: 15000 })
  assert.ok(!text(javaService.id).includes('NPM_READY') && !text(javaService.id).includes('NPM_TICK'))
  assert.ok(!text(npmService.id).includes('JAVA_READY') && !text(npmService.id).includes('JAVA_TICK'))
  assert.match(text(npmService.id), /NPM_ERR_READY/)

  const javaPid = manager.state(scopeId, javaService.id).pid
  const npmPid = manager.state(scopeId, npmService.id).pid
  assert.notEqual(javaPid, npmPid)
  const npmTicks = (text(npmService.id).match(/NPM_TICK/g) || []).length
  assert.equal((await call({ action: 'stop', sessionId: 's1', serviceId: javaService.id })).status, 200)
  await waitForState(manager, scopeId, javaService.id, 'stopped', 15000)
  assert.equal(manager.state(scopeId, npmService.id).status, 'running')
  assert.throws(() => process.kill(javaPid, 0))
  await waitFor(() => (text(npmService.id).match(/NPM_TICK/g) || []).length > npmTicks)
  assert.ok(!text(npmService.id).includes('JAVA_'))
  assert.equal((await call({ action: 'stop', sessionId: 's1', serviceId: npmService.id })).status, 200)
  await waitForState(manager, scopeId, npmService.id, 'stopped')
  await waitFor(async () => (await fs.readdir(tempRoot)).length === 0, { message: 'the temporary Java classes directory should be removed' })
})
