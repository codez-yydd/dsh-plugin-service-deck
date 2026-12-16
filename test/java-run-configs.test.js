import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { handleApiRequest } from '../lib/api.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { makeTempDirectory, makeWorkspace, waitFor } from './helpers.js'

function javaFiles(prefix = 'ALPHA') {
  return {
    'one/src/main/java/demo/AlphaApplication.java': `package demo;
      public class AlphaApplication {
        public static void main(String[] args) throws Exception {
          System.out.println("ALPHA_READY prop=" + System.getProperty("preview.flag")
            + " args=" + String.join("|", args)
            + " envOk=" + "secret-mode".equals(System.getenv("ALPHA_MODE")));
          while (true) { Thread.sleep(80); }
        }
      }`,
    'two/src/main/java/demo/BetaApplication.java': `package demo;
      public class BetaApplication {
        public static void main(String[] args) throws Exception {
          System.out.println("BETA_READY " + String.join("|", args));
          while (true) { Thread.sleep(80); }
        }
      }`,
  }
}

async function setupHost(t, spec) {
  const roots = {}
  const workspaces = []
  for (const [key, workspace] of Object.entries(spec.workspaces)) {
    const made = await makeWorkspace(workspace.files, `java-config-${key}-`)
    t.after(() => made.cleanup())
    roots[key] = made.root
    workspaces.push({
      id: workspace.id || `ws-${key}`,
      title: key,
      path: made.root,
      sessionIds: workspace.sessions,
    })
  }
  const tempRoot = await makeTempDirectory('java-config-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const configDirectory = path.join(tempRoot, 'private-configs')
  const sessions = new Map()
  for (const workspace of workspaces) {
    for (const sessionId of workspace.sessionIds) sessions.set(sessionId, { id: sessionId })
  }
  const resolveWorkspace = createWorkspaceResolver({
    sessions: { get: (sessionId) => sessions.get(sessionId) },
    workspaceRegistry: { list: () => workspaces },
  })
  const managers = []
  function newManager() {
    const manager = new ServiceProcessManager({
      tempRoot: path.join(tempRoot, `manager-${managers.length + 1}`),
      graceMs: 500,
      killGraceMs: 500,
    })
    managers.push(manager)
    t.after(() => manager.dispose())
    return manager
  }
  const manager = newManager()
  const makeCall = (deck) => async (body) => {
    const response = await handleApiRequest(new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }), deck)
    return { status: response.status, payload: await response.json() }
  }
  function createDeck(managerToUse = manager) {
    const deck = createServiceDeckService({ resolveWorkspace, manager: managerToUse, configDirectory })
    return { deck, call: makeCall(deck) }
  }
  const first = createDeck()
  return {
    roots,
    manager,
    deck: first.deck,
    call: first.call,
    configDirectory,
    configFile: path.join(configDirectory, 'java-run-configs.json'),
    tempRoot,
    workspaceIdByKey: Object.fromEntries(Object.entries(spec.workspaces).map(([key, workspace]) => [key, workspace.id || `ws-${key}`])),
    createDeck,
    newManager,
  }
}

function ok(result) {
  assert.equal(result.status, 200, JSON.stringify(result.payload))
  assert.equal(result.payload.ok, true)
  return result.payload.data
}

function fields(overrides = {}) {
  return {
    name: 'Alpha Run',
    profiles: '',
    jvmOptions: '-Dpreview.flag="本地 值"',
    programArgs: '--mode=local\n--greeting="你好 世界"',
    env: [{ key: 'ALPHA_MODE', value: 'secret-mode' }],
    ...overrides,
  }
}

function serviceAt(catalog, relativePath) {
  const service = catalog.services.find((candidate) => candidate.relativePath === relativePath)
  assert.ok(service, `service at ${relativePath} should be scanned`)
  return service
}

function logsOf(manager, scopeId, serviceId) {
  const state = manager.state(scopeId, serviceId)
  return manager.logs(scopeId, serviceId, { epoch: state.logEpoch }).logs.entries.map((entry) => entry.text).join('\n')
}

test('Java config API: copy/edit/name validation, reset, persistence, workspace isolation and no env leak', { timeout: 60000 }, async (t) => {
  const host = await setupHost(t, {
    workspaces: {
      one: { sessions: ['s1'], files: javaFiles() },
      two: { sessions: ['s2'], files: javaFiles() },
    },
  })
  const { call, manager, workspaceIdByKey } = host
  const firstCatalog = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const alpha = serviceAt(firstCatalog, 'one')
  const beta = serviceAt(firstCatalog, 'two')
  assert.equal(alpha.group, 'java')
  assert.equal(alpha.runConfig.kind, 'default')
  assert.equal(alpha.runConfig.mainClass, 'demo.AlphaApplication')
  assert.equal(alpha.runConfig.capabilities.profiles, false)
  assert.equal(alpha.runConfig.capabilities.jvmOptions, true)
  assert.equal(alpha.runConfig.envKeyCount, 0)

  const initialDetail = ok(await call({ action: 'configGet', sessionId: 's1', serviceId: alpha.id }))
  assert.equal(initialDetail.mainClass, 'demo.AlphaApplication')
  assert.equal(initialDetail.module, 'one')
  assert.equal(initialDetail.kind, 'default')
  assert.equal(initialDetail.resetAvailable, false)
  assert.equal(initialDetail.capabilityNotes.profiles, 'configNoteProfilesSpringBootOnly')

  const saved = ok(await call({ action: 'configSave', sessionId: 's1', serviceId: alpha.id, ...fields({ name: 'Alpha Local' }) }))
  assert.equal(saved.customized, true)
  const afterSave = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const editedAlpha = serviceAt(afterSave, 'one')
  assert.equal(editedAlpha.name, 'Alpha Local')
  assert.equal(editedAlpha.runConfig.customized, true)
  assert.deepEqual(editedAlpha.runConfig.envKeys, ['ALPHA_MODE'])
  assert.ok(!JSON.stringify(afterSave).includes('secret-mode'))
  assert.ok(!JSON.stringify(afterSave).includes('本地 值'))

  const detail = ok(await call({ action: 'configGet', sessionId: 's1', serviceId: alpha.id }))
  assert.equal(detail.name, 'Alpha Local')
  assert.equal(detail.jvmOptions, '"-Dpreview.flag=本地 值"')
  assert.equal(detail.env[0].value, 'secret-mode')

  const clone = ok(await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: alpha.id, ...fields({ name: 'Alpha Run' }) }))
  assert.match(clone.serviceId, /^cfg-/)
  assert.equal(clone.sourceId, alpha.id)
  const withClone = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(withClone.services.filter((service) => service.relativePath === 'one').length, 2)
  const cloneService = withClone.services.find((service) => service.id === clone.serviceId)
  assert.equal(cloneService.runConfig.kind, 'clone')
  assert.equal(cloneService.runConfig.sourceId, alpha.id)
  assert.equal(cloneService.runConfig.mainClass, 'demo.AlphaApplication')
  assert.equal(cloneService.runConfig.canCopy, true)
  assert.equal(cloneService.runConfig.canDelete, true)
  assert.equal(cloneService.runConfig.canReset, false)

  const cloneOfClone = ok(await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: clone.serviceId, ...fields({ name: 'Alpha Run Copy' }) }))
  assert.equal(cloneOfClone.sourceId, alpha.id)
  assert.notEqual(cloneOfClone.serviceId, clone.serviceId)
  assert.equal((await call({ action: 'configGet', sessionId: 's1', serviceId: cloneOfClone.serviceId })).payload.data.kind, 'clone')

  const duplicateClone = await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: alpha.id, ...fields({ name: 'Alpha Local' }) })
  assert.equal(duplicateClone.status, 409)
  assert.equal(duplicateClone.payload.error.code, 'CONFIG_NAME_DUPLICATE')
  const duplicateSave = await call({ action: 'configSave', sessionId: 's1', serviceId: clone.serviceId, ...fields({ name: 'Alpha Local' }) })
  assert.equal(duplicateSave.status, 409)
  assert.equal(duplicateSave.payload.error.code, 'CONFIG_NAME_DUPLICATE')
  const duplicateDefaultName = await call({ action: 'configSave', sessionId: 's1', serviceId: alpha.id, ...fields({ name: 'Alpha Run' }) })
  assert.equal(duplicateDefaultName.status, 409)
  assert.equal(duplicateDefaultName.payload.error.code, 'CONFIG_NAME_DUPLICATE')

  // Same name in a different module/source is allowed.
  const betaClone = ok(await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: beta.id, ...fields({ name: 'Alpha Local' }) }))
  assert.notEqual(betaClone.serviceId, clone.serviceId)
  assert.equal(serviceAt(ok(await call({ action: 'catalog', sessionId: 's1' })), 'two').runConfig.canCopy, true)

  for (const [patch, code] of [
    [{ name: 'x', profiles: 'dev', jvmOptions: '', programArgs: '', env: [] }, 'CONFIG_OPTION_UNSUPPORTED'],
    [{ name: 'x', profiles: '', jvmOptions: '-javaagent:/tmp/agent.jar', programArgs: '', env: [] }, 'CONFIG_JVM_OPTION_UNSUPPORTED'],
    [{ name: 'x', profiles: '', jvmOptions: '', programArgs: '', env: [{ key: 'PATH', value: '/tmp' }] }, 'CONFIG_ENV_RESERVED'],
  ]) {
    const result = await call({ action: 'configSave', sessionId: 's1', serviceId: alpha.id, ...patch })
    assert.equal(result.status, 400, JSON.stringify(result.payload))
    assert.equal(result.payload.error.code, code)
  }
  const extraField = await call({ action: 'configSave', sessionId: 's1', serviceId: alpha.id, ...fields(), mainClass: 'demo.Other' })
  assert.equal(extraField.status, 400)
  assert.equal(extraField.payload.error.code, 'VALIDATION_ERROR')

  const defaultDelete = await call({ action: 'configDelete', sessionId: 's1', serviceId: alpha.id })
  assert.equal(defaultDelete.status, 409)
  assert.equal(defaultDelete.payload.error.code, 'CONFIG_DEFAULT_IMMUTABLE')
  const reset = ok(await call({ action: 'configReset', sessionId: 's1', serviceId: alpha.id }))
  assert.equal(reset.customized, false)
  assert.equal(reset.name, 'AlphaApplication')
  const afterReset = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(serviceAt(afterReset, 'one').name, 'AlphaApplication')
  assert.equal(serviceAt(afterReset, 'one').runConfig.customized, false)

  const fileStat = await fs.stat(host.configFile)
  assert.equal(fileStat.mode & 0o777, 0o600)
  assert.equal((await fs.stat(host.configDirectory)).mode & 0o777, 0o700)
  assert.ok(!path.relative(host.roots.one, host.configFile).split(path.sep)[0].localeCompare('..'))

  // A fresh store instance reads the same private file. A different workspace
  // sees neither the clone IDs nor their values.
  const restarted = host.createDeck(host.newManager())
  const persisted = ok(await restarted.call({ action: 'catalog', sessionId: 's1' }))
  assert.ok(persisted.services.some((service) => service.id === clone.serviceId))
  const persistedDetail = ok(await restarted.call({ action: 'configGet', sessionId: 's1', serviceId: clone.serviceId }))
  assert.equal(persistedDetail.env[0].value, 'secret-mode')
  const otherWorkspace = ok(await restarted.call({ action: 'catalog', sessionId: 's2' }))
  assert.ok(!otherWorkspace.services.some((service) => service.id === clone.serviceId))
  const otherDetail = await restarted.call({ action: 'configGet', sessionId: 's2', serviceId: clone.serviceId })
  assert.equal(otherDetail.status, 404)
  assert.equal(otherDetail.payload.error.code, 'CONFIG_NOT_FOUND')

  // Configuration can be edited while a process runs; deletion is refused.
  assert.equal(ok(await call({ action: 'start', sessionId: 's1', serviceId: clone.serviceId })) && true, true)
  const scope = workspaceIdByKey.one
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'running'
    && logsOf(manager, scope, clone.serviceId).includes('ALPHA_READY'), { timeoutMs: 20000 })
  const runningDelete = await call({ action: 'configDelete', sessionId: 's1', serviceId: clone.serviceId })
  assert.equal(runningDelete.status, 409)
  assert.equal(runningDelete.payload.error.code, 'CONFIG_ACTIVE')
  const savedWhileRunning = ok(await call({ action: 'configSave', sessionId: 's1', serviceId: clone.serviceId, ...fields({ name: 'Alpha Run' }) }))
  assert.equal(savedWhileRunning.customized, true)
  assert.equal(manager.state(scope, clone.serviceId).status, 'running')
  await call({ action: 'stop', sessionId: 's1', serviceId: clone.serviceId })
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'stopped', { timeoutMs: 10000 })
})

test('real plain Java clone receives JVM options, quoted Chinese args, and env without leaking env into command/log', { timeout: 60000 }, async (t) => {
  const host = await setupHost(t, { workspaces: { one: { sessions: ['s1'], files: javaFiles() } } })
  const { call, manager, workspaceIdByKey } = host
  const scope = workspaceIdByKey.one
  const alpha = serviceAt(ok(await call({ action: 'catalog', sessionId: 's1' })), 'one')
  const clone = ok(await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: alpha.id, ...fields() }))
  const started = ok(await call({ action: 'start', sessionId: 's1', serviceId: clone.serviceId }))
  assert.ok(started.states[clone.serviceId])
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'running'
    && logsOf(manager, scope, clone.serviceId).includes('ALPHA_READY'), { timeoutMs: 25000 })
  const log = logsOf(manager, scope, clone.serviceId)
  assert.match(log, /ALPHA_READY prop=本地 值 args=--mode=local\|--greeting=你好 世界 envOk=true/)
  assert.ok(!log.includes('secret-mode'), 'the plugin must not echo the env value into its launch line')
  const state = manager.state(scope, clone.serviceId)
  const systemLog = manager.logs(scope, clone.serviceId, { epoch: state.logEpoch }).logs.entries
    .filter((entry) => entry.stream === 'system').map((entry) => entry.text).join('\n')
  assert.match(systemLog, /\$ java -cp <classes> demo\.AlphaApplication \(\+1 JVM options, \+2 program args\)/)
  assert.ok(!systemLog.includes('-Dpreview.flag'))
  assert.ok(!systemLog.includes('--greeting'))

  const deleteWhileRunning = await call({ action: 'configDelete', sessionId: 's1', serviceId: clone.serviceId })
  assert.equal(deleteWhileRunning.status, 409)
  assert.equal(deleteWhileRunning.payload.error.code, 'CONFIG_ACTIVE')
  await call({ action: 'stop', sessionId: 's1', serviceId: clone.serviceId })
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'stopped', { timeoutMs: 10000 })
  ok(await call({ action: 'configDelete', sessionId: 's1', serviceId: clone.serviceId }))
  const afterDelete = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.ok(!afterDelete.services.some((service) => service.id === clone.serviceId))
})

test('deleting a Java source makes clones unstartable but keeps the running clone stoppable', { timeout: 60000 }, async (t) => {
  const host = await setupHost(t, { workspaces: { one: { sessions: ['s1'], files: javaFiles() } } })
  const { call, manager, workspaceIdByKey } = host
  const scope = workspaceIdByKey.one
  const alpha = serviceAt(ok(await call({ action: 'catalog', sessionId: 's1' })), 'one')
  const clone = ok(await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: alpha.id, ...fields({ name: 'Alpha Orphan' }) }))
  ok(await call({ action: 'start', sessionId: 's1', serviceId: clone.serviceId }))
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'running'
    && logsOf(manager, scope, clone.serviceId).includes('ALPHA_READY'), { timeoutMs: 20000 })

  await fs.rm(path.join(host.roots.one, 'one/src/main/java/demo/AlphaApplication.java'))
  const catalog = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const orphan = catalog.services.find((service) => service.id === clone.serviceId)
  assert.ok(orphan, 'the saved clone remains listed after its source disappears')
  assert.equal(orphan.runConfig.sourceAvailable, false)
  assert.equal(orphan.runConfig.canCopy, false)
  assert.equal(orphan.runConfig.canEdit, true)
  assert.equal(catalog.states[clone.serviceId].status, 'running')
  const start = await call({ action: 'start', sessionId: 's1', serviceId: clone.serviceId })
  assert.equal(start.status, 409)
  assert.equal(start.payload.error.code, 'CONFIG_SOURCE_UNAVAILABLE')
  const restart = await call({ action: 'restart', sessionId: 's1', serviceId: clone.serviceId })
  assert.equal(restart.status, 409)
  assert.equal(restart.payload.error.code, 'CONFIG_SOURCE_UNAVAILABLE')
  assert.equal(manager.state(scope, clone.serviceId).status, 'running', 'a refused restart must not kill the old process')

  ok(await call({ action: 'stop', sessionId: 's1', serviceId: clone.serviceId }))
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'stopped', { timeoutMs: 10000 })
  const afterStop = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.ok(afterStop.services.some((service) => service.id === clone.serviceId))
  const deadStart = await call({ action: 'start', sessionId: 's1', serviceId: clone.serviceId })
  assert.equal(deadStart.payload.error.code, 'CONFIG_SOURCE_UNAVAILABLE')
  ok(await call({ action: 'configDelete', sessionId: 's1', serviceId: clone.serviceId }))
})

test('manually edited stored fields are revalidated before catalog/start', { timeout: 30000 }, async (t) => {
  const host = await setupHost(t, { workspaces: { one: { sessions: ['s1'], files: javaFiles() } } })
  const { call, manager } = host
  const alpha = serviceAt(ok(await call({ action: 'catalog', sessionId: 's1' })), 'one')
  const clone = ok(await call({ action: 'configCreate', sessionId: 's1', sourceServiceId: alpha.id, ...fields({ name: 'Alpha Tamper' }) }))
  const persisted = JSON.parse(await fs.readFile(host.configFile, 'utf8'))
  const stored = persisted.workspaces[host.workspaceIdByKey.one].clones[clone.serviceId]
  stored.jvmOptions = ['-javaagent:/tmp/evil.jar']
  stored.env = [{ key: 'PATH', value: '/tmp/evil' }]
  await fs.writeFile(host.configFile, JSON.stringify(persisted), { mode: 0o600 })

  const restarted = host.createDeck()
  const catalog = ok(await restarted.call({ action: 'catalog', sessionId: 's1' }))
  const tampered = catalog.services.find((service) => service.id === clone.serviceId)
  assert.equal(tampered.runConfig.invalid, true)
  assert.equal(tampered.runConfig.sourceAvailable, true)
  assert.ok(!JSON.stringify(catalog).includes('/tmp/evil'))
  const start = await restarted.call({ action: 'start', sessionId: 's1', serviceId: clone.serviceId })
  assert.equal(start.status, 409)
  assert.equal(start.payload.error.code, 'CONFIG_STORED_INVALID')
  assert.equal(manager.state(host.workspaceIdByKey.one, clone.serviceId).status, 'idle')

  const detail = ok(await restarted.call({ action: 'configGet', sessionId: 's1', serviceId: clone.serviceId }))
  assert.equal(detail.invalid, true)
  const repaired = ok(await restarted.call({
    action: 'configSave',
    sessionId: 's1',
    serviceId: clone.serviceId,
    ...fields({ name: 'Alpha Tamper', jvmOptions: '-Xmx128m', programArgs: '--safe=1', env: [] }),
  }))
  assert.equal(repaired.name, 'Alpha Tamper')
  const repairedCatalog = ok(await restarted.call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(repairedCatalog.services.find((service) => service.id === clone.serviceId).runConfig.invalid, false)
})
