import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { handleApiRequest, MAX_REQUEST_BYTES } from '../lib/api.js'
import { MAX_BATCH_SERVICE_IDS } from '../lib/batch-input.js'
import { ServiceDeckError } from '../lib/errors.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { scanWorkspace } from '../lib/scanner.js'
import { BATCH_CONCURRENCY, createServiceDeckService } from '../lib/service-deck.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { makeTempDirectory, makeWorkspace, waitFor } from './helpers.js'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function nodeWorkspaceFiles(names) {
  const files = {}
  for (const name of names) {
    files[`${name}/package.json`] = JSON.stringify({ name, scripts: { dev: 'node server.cjs' } })
    files[`${name}/server.cjs`] = "console.log('READY'); setInterval(() => {}, 1000)\n"
  }
  return files
}

async function makeBatchHost(t, { workspaces, manager = null, createManager = null, wrapManager = null, scanCounter = null }) {
  const roots = {}
  const registry = []
  const sessions = new Map()
  const sessionWorkspace = {}
  const cleanups = []
  for (const [key, spec] of Object.entries(workspaces)) {
    const made = await makeWorkspace(spec.files, `batch-${key}-`)
    cleanups.push(() => made.cleanup())
    roots[key] = made.root
    registry.push({
      id: spec.id || `ws-${key}`,
      title: spec.title || key,
      path: made.root,
      sessionIds: spec.sessions,
    })
    for (const sessionId of spec.sessions) {
      sessions.set(sessionId, { id: sessionId })
      sessionWorkspace[sessionId] = key
    }
  }
  const configDirectory = await makeTempDirectory('batch-config-')
  cleanups.push(() => fs.rm(configDirectory, { recursive: true, force: true }))
  const tempRoot = await makeTempDirectory('batch-temp-')
  cleanups.push(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const baseResolve = createWorkspaceResolver({
    sessions: { get: (id) => sessions.get(id) },
    workspaceRegistry: { list: () => registry },
    workingDirectory: {
      get: (session) => roots[sessionWorkspace[session.id]],
    },
  })
  const counts = { resolve: 0, scan: 0, resolveBySession: new Map(), scanRoots: [] }
  const resolveWorkspace = async (sessionId) => {
    counts.resolve += 1
    counts.resolveBySession.set(sessionId, (counts.resolveBySession.get(sessionId) || 0) + 1)
    return baseResolve(sessionId)
  }
  const scan = async (root, options) => {
    counts.scan += 1
    counts.scanRoots.push(root)
    if (scanCounter) await scanCounter(root, options)
    return scanWorkspace(root, options)
  }
  const actualManager = manager || (createManager ? createManager({ tempRoot }) : null)
  // One cleanup hook: always stop child process trees before deleting the
  // fixture directories, even when an assertion above fails.
  t.after(async () => {
    try {
      if (actualManager?.dispose && !manager) await actualManager.dispose()
    } finally {
      for (const cleanup of cleanups) await cleanup().catch(() => {})
    }
  })
  const effectiveManager = wrapManager ? wrapManager(actualManager) : actualManager
  const deck = createServiceDeckService({
    resolveWorkspace,
    manager: effectiveManager,
    scan,
    configDirectory,
  })
  const call = async (body) => {
    const request = new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const response = await handleApiRequest(request, deck)
    return { status: response.status, payload: await response.json() }
  }
  return { roots, deck, manager: actualManager, counts, call, configDirectory, tempRoot }
}

test('batchRun resolves/scans once per wave, bounds concurrency, preserves input order and partial failures, and reads final states after the slowest item', { timeout: 30000 }, async (t) => {
  const files = nodeWorkspaceFiles(['svc-a', 'svc-b', 'svc-c', 'svc-d', 'svc-e'])
  const stateMap = new Map()
  const calls = []
  let activeCalls = 0
  let maxActiveCalls = 0
  let nextPid = 4000
  let slowId = 'slow-placeholder'
  let fastId = 'fast-placeholder'
  let failingId = 'fail-placeholder'
  const fakeManager = {
    calls,
    activeServices() { return [] },
    state(scopeId, serviceId) {
      return stateMap.get(`${scopeId}\u0000${serviceId}`) || {
        status: 'idle', pid: null, startedAt: null, endedAt: null, exitCode: null, signal: null, error: null, phase: null,
      }
    },
    statesForScope(scopeId) {
      const output = {}
      for (const [key, value] of stateMap) {
        const [scope, serviceId] = key.split('\u0000')
        if (scope === scopeId) output[serviceId] = value
      }
      return output
    },
    states(scopeId) { return this.statesForScope(scopeId) },
    async start(scopeId, service, root) {
      calls.push({ kind: 'start', scopeId, id: service.id, root, command: service.command })
      activeCalls += 1
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls)
      const key = `${scopeId}\u0000${service.id}`
      try {
        if (service.id === failingId) {
          await delay(55)
          throw new ServiceDeckError('PREVIEW_ITEM_FAILED', 'This target failed inside the batch.', { status: 409 })
        }
        const state = { status: 'starting', pid: ++nextPid, startedAt: Date.now(), endedAt: null, exitCode: null, signal: null, error: null, phase: null }
        stateMap.set(key, state)
        if (service.id === slowId) {
          await delay(110)
          stateMap.set(key, { ...state, status: 'running' })
        } else {
          await delay(25)
          stateMap.set(key, { ...state, status: 'running' })
          if (service.id === fastId) {
            setTimeout(() => {
              stateMap.set(key, { ...state, status: 'exited', exitCode: 0, endedAt: Date.now() })
            }, 20)
          }
        }
      } finally {
        activeCalls -= 1
      }
    },
    async restart(scopeId, service, root) {
      calls.push({ kind: 'restart', scopeId, id: service.id, root, command: service.command })
      activeCalls += 1
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls)
      const key = `${scopeId}\u0000${service.id}`
      try {
        await delay(35)
        stateMap.set(key, { status: 'running', pid: ++nextPid, startedAt: Date.now(), endedAt: null, exitCode: null, signal: null, error: null, phase: null })
      } finally {
        activeCalls -= 1
      }
    },
    async stop(scopeId, serviceId) {
      const key = `${scopeId}\u0000${serviceId}`
      const previous = stateMap.get(key)
      stateMap.set(key, { ...(previous || {}), status: 'stopped', pid: null })
    },
    dispose() { return Promise.resolve() },
  }

  const host = await makeBatchHost(t, { workspaces: { alpha: { id: 'ws-alpha', sessions: ['s1'], files } }, manager: fakeManager })
  const catalog = await host.call({ action: 'catalog', sessionId: 's1' })
  assert.equal(catalog.status, 200)
  assert.equal(catalog.payload.data.services.length, 5)
  const byPath = new Map(catalog.payload.data.services.map((service) => [service.relativePath, service]))
  const ids = {
    a: byPath.get('svc-a').id,
    b: byPath.get('svc-b').id,
    c: byPath.get('svc-c').id,
    d: byPath.get('svc-d').id,
    e: byPath.get('svc-e').id,
  }
  fastId = ids.a
  failingId = ids.b
  slowId = ids.c
  const missingId = 'svc-ffffffffffffffffffffffff'
  host.counts.resolve = 0
  host.counts.scan = 0
  host.counts.scanRoots.length = 0

  // Wave 1: start. Input order is deliberately not catalog order.
  const wave1Ids = [ids.d, ids.a, missingId, ids.b, ids.c, ids.e]
  const wave1 = await host.call({ action: 'batchStart', sessionId: 's1', serviceIds: wave1Ids })
  assert.equal(wave1.status, 200)
  assert.equal(wave1.payload.ok, true)
  const batch = wave1.payload.data
  assert.equal(batch.action, 'start')
  assert.deepEqual(batch.results.map((item) => item.serviceId), wave1Ids, 'results follow input order even with partial failures')
  assert.equal(host.counts.resolve, 1, 'one workspace resolution for the whole batch')
  assert.equal(host.counts.scan, 1, 'one fresh scan for the whole batch')
  assert.ok(host.counts.scanRoots[0] === host.roots.alpha)
  assert.equal(maxActiveCalls, BATCH_CONCURRENCY, 'batch concurrency is capped at 3 and uses available parallelism')
  assert.ok(maxActiveCalls <= BATCH_CONCURRENCY)
  assert.equal(fakeManager.calls.length, 5, 'missing and failing targets are isolated; valid targets still call the single-service manager')
  assert.equal(fakeManager.calls.some((entry) => entry.id === missingId), false)
  const resultById = new Map(batch.results.map((item) => [item.serviceId, item]))
  assert.equal(resultById.get(missingId).ok, false)
  assert.equal(resultById.get(missingId).error.code, 'SERVICE_NOT_FOUND')
  assert.equal(resultById.get(ids.b).ok, false)
  assert.equal(resultById.get(ids.b).error.code, 'PREVIEW_ITEM_FAILED')
  for (const id of [ids.a, ids.c, ids.d, ids.e]) {
    assert.equal(resultById.get(id).ok, true)
    assert.equal(resultById.get(id).error, undefined)
  }
  assert.equal(resultById.get(ids.a).state.status, 'exited', 'fast target exited while a slower target was still running')
  assert.equal(resultById.get(ids.c).state.status, 'running')
  assert.deepEqual(Object.keys(batch.states), [ids.d, ids.a, ids.c, ids.e], 'states contain only successful targets, in input order')
  assert.equal(batch.states[ids.a].status, 'exited', 'batch end reads the latest state, not the worker completion snapshot')
  assert.equal(batch.states[ids.c].status, 'running')
  assert.equal(Object.prototype.hasOwnProperty.call(batch.states, missingId), false)
  assert.equal(Object.prototype.hasOwnProperty.call(batch.states, ids.b), false)

  // Wave 2: restart with a service removed after the first scan; the batch
  // must use a fresh scan/effective directory, not the previous wave's state.
  await fs.rm(path.join(host.roots.alpha, 'svc-e', 'package.json'))
  fakeManager.calls.length = 0
  const wave2Ids = [ids.a, ids.e, ids.b]
  const wave2 = await host.call({ action: 'batchRestart', sessionId: 's1', serviceIds: wave2Ids })
  assert.equal(wave2.status, 200)
  assert.equal(wave2.payload.data.action, 'restart')
  assert.equal(host.counts.resolve, 2)
  assert.equal(host.counts.scan, 2)
  assert.deepEqual(wave2.payload.data.results.map((item) => item.serviceId), wave2Ids)
  assert.equal(wave2.payload.data.results[0].ok, true)
  assert.equal(wave2.payload.data.results[1].ok, false)
  assert.equal(wave2.payload.data.results[1].error.code, 'SERVICE_NOT_FOUND')
  assert.equal(wave2.payload.data.results[2].ok, true)
  assert.deepEqual(fakeManager.calls.map((entry) => [entry.kind, entry.id]), [
    ['restart', ids.a], ['restart', ids.b],
  ])
  assert.deepEqual(Object.keys(wave2.payload.data.states), [ids.a, ids.b])
  assert.equal(Object.prototype.hasOwnProperty.call(wave2.payload.data.states, ids.e), false)

  // Wave 3: another start, still exactly one resolve and one scan.
  fakeManager.calls.length = 0
  const wave3Ids = [ids.c, ids.d]
  const wave3 = await host.call({ action: 'batchStart', sessionId: 's1', serviceIds: wave3Ids })
  assert.equal(wave3.status, 200)
  assert.equal(host.counts.resolve, 3)
  assert.equal(host.counts.scan, 3)
  assert.deepEqual(wave3.payload.data.results.map((item) => [item.serviceId, item.ok]), [
    [ids.c, true], [ids.d, true],
  ])
  assert.deepEqual(Object.keys(wave3.payload.data.states), wave3Ids)
  assert.deepEqual(fakeManager.calls.map((entry) => entry.kind), ['start', 'start'])

  // Stop stays on the legacy single-service path and performs zero scans.
  const scansBeforeStop = host.counts.scan
  const stopped = await host.call({ action: 'stop', sessionId: 's1', serviceId: ids.c })
  assert.equal(stopped.status, 200)
  assert.equal(host.counts.scan, scansBeforeStop, 'stop must not scan the workspace')
  assert.equal(fakeManager.state('ws-alpha', ids.c).status, 'stopped')
})

test('batch API is bounded by one shared service-ID rule, accepts >200 real-format IDs in one request, and rejects overflow without scanning', { timeout: 30000 }, async (t) => {
  const realFormatIds = (count) => Array.from({ length: count }, (_, index) =>
    `cfg-${String(index).padStart(8, '0')}-1234-4abc-8def-${String(index).padStart(12, '0')}`)
  const ids700 = realFormatIds(MAX_BATCH_SERVICE_IDS)
  assert.equal(ids700[0].length, 40)
  const body700 = { action: 'batchStart', sessionId: 'schema-test', serviceIds: ids700 }
  assert.ok(Buffer.byteLength(JSON.stringify(body700), 'utf8') < MAX_REQUEST_BYTES)

  const schemaDeckCalls = []
  const schemaDeck = {
    async batchRun(sessionId, action, serviceIds) {
      schemaDeckCalls.push({ sessionId, action, serviceIds })
      return { action, results: [], states: {} }
    },
  }
  const post = async (body) => {
    const response = await handleApiRequest(new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }), schemaDeck)
    return { status: response.status, payload: await response.json() }
  }
  const accepted = await post(body700)
  assert.equal(accepted.status, 200)
  assert.equal(schemaDeckCalls.length, 1)
  assert.equal(schemaDeckCalls[0].serviceIds.length, 700)
  assert.deepEqual(schemaDeckCalls[0].serviceIds, ids700, 'all IDs are forwarded once in input order')

  for (const [body, code] of [
    [{ action: 'batchStart', sessionId: 's', serviceIds: realFormatIds(MAX_BATCH_SERVICE_IDS + 1) }, 'VALIDATION_ERROR'],
    [{ action: 'batchRestart', sessionId: 's', serviceIds: [] }, 'VALIDATION_ERROR'],
    [{ action: 'batchStart', sessionId: 's', serviceIds: [ids700[0], ids700[0]] }, 'VALIDATION_ERROR'],
    [{ action: 'batchStart', sessionId: 's', serviceIds: [ids700[0], 'bad id'] }, 'VALIDATION_ERROR'],
    [{ action: 'batchStart', sessionId: 's', serviceIds: [ids700[0]], extra: true }, 'VALIDATION_ERROR'],
    [{ action: 'batchStop', sessionId: 's', serviceIds: [ids700[0]] }, 'VALIDATION_ERROR'],
    [{ action: 'batchStart', sessionId: 's', serviceIds: Array.from({ length: 300 }, (_, i) => `svc-${String(i).padStart(196, '0')}`) }, 'REQUEST_TOO_LARGE'],
  ]) {
    const rejected = await post(body)
    assert.equal(rejected.payload.ok, false)
    assert.equal(rejected.payload.error.code, code)
    if (code === 'VALIDATION_ERROR') assert.equal(rejected.status, 400)
    else assert.equal(rejected.status, 413)
  }
  assert.equal(schemaDeckCalls.length, 1, 'overflow/invalid requests never reach deck.batchRun')

  // >200 actual service IDs through the real deck with an actual scan: one
  // workspace resolve and one scan, with per-target errors in input order.
  const host = await makeBatchHost(t, {
    workspaces: { alpha: { id: 'ws-alpha', sessions: ['s1'], files: nodeWorkspaceFiles(['svc-a']) } },
    manager: {
      activeServices() { return [] },
      state() { return { status: 'idle' } },
      states() { return {} },
      async start() { throw new Error('unexpected start') },
      async restart() { throw new Error('unexpected restart') },
      async stop() {},
      dispose() { return Promise.resolve() },
    },
  })
  const manyIds = Array.from({ length: 300 }, (_, index) => `svc-${index.toString(16).padStart(24, '0')}`)
  const manyBody = { action: 'batchStart', sessionId: 's1', serviceIds: manyIds }
  assert.ok(Buffer.byteLength(JSON.stringify(manyBody), 'utf8') < MAX_REQUEST_BYTES)
  const many = await host.call(manyBody)
  assert.equal(many.status, 200)
  assert.equal(host.counts.resolve, 1)
  assert.equal(host.counts.scan, 1, '>200 IDs are still one scan, never silently split')
  assert.equal(many.payload.data.results.length, 300)
  assert.deepEqual(many.payload.data.results.map((item) => item.serviceId), manyIds)
  assert.ok(many.payload.data.results.every((item) => !item.ok && item.error.code === 'SERVICE_NOT_FOUND'))
  assert.deepEqual(many.payload.data.states, {})
})

test('parallel batch sessions resolve and scan their own workspace and merge only their own target states', { timeout: 30000 }, async (t) => {
  const states = new Map()
  const starts = []
  let active = 0
  let maxActive = 0
  const manager = {
    activeServices() { return [] },
    state(scopeId, serviceId) { return states.get(`${scopeId}\u0000${serviceId}`) || { status: 'idle', pid: null } },
    states(scopeId) {
      const output = {}
      for (const [key, value] of states) {
        const [scope, serviceId] = key.split('\u0000')
        if (scope === scopeId) output[serviceId] = value
      }
      return output
    },
    async start(scopeId, service, root) {
      active += 1
      maxActive = Math.max(maxActive, active)
      starts.push({ scopeId, serviceId: service.id, root, relativePath: service.relativePath })
      try {
        await delay(70)
        states.set(`${scopeId}\u0000${service.id}`, { status: 'running', pid: starts.length, scopeId })
      } finally {
        active -= 1
      }
    },
    async restart() { throw new Error('unexpected restart') },
    async stop() {},
    dispose() { return Promise.resolve() },
  }
  const host = await makeBatchHost(t, {
    workspaces: {
      alpha: { id: 'ws-alpha', sessions: ['a-session'], files: nodeWorkspaceFiles(['same-app']) },
      beta: { id: 'ws-beta', sessions: ['b-session'], files: nodeWorkspaceFiles(['same-app']) },
    },
    manager,
    scanCounter: () => delay(80),
  })
  const alphaCatalog = await host.call({ action: 'catalog', sessionId: 'a-session' })
  const betaCatalog = await host.call({ action: 'catalog', sessionId: 'b-session' })
  const alphaId = alphaCatalog.payload.data.services[0].id
  const betaId = betaCatalog.payload.data.services[0].id
  assert.equal(alphaId, betaId, 'same relative service path has the same opaque ID in both workspaces')
  host.counts.resolve = 0
  host.counts.scan = 0
  host.counts.resolveBySession.clear()
  host.counts.scanRoots.length = 0
  states.clear()
  starts.length = 0
  const [alpha, beta] = await Promise.all([
    host.call({ action: 'batchStart', sessionId: 'a-session', serviceIds: [alphaId] }),
    host.call({ action: 'batchStart', sessionId: 'b-session', serviceIds: [betaId] }),
  ])
  assert.equal(alpha.status, 200)
  assert.equal(beta.status, 200)
  assert.equal(host.counts.resolve, 2, 'one resolve per concurrent batch')
  assert.equal(host.counts.scan, 2, 'one scan per concurrent batch')
  assert.equal(host.counts.resolveBySession.get('a-session'), 1)
  assert.equal(host.counts.resolveBySession.get('b-session'), 1)
  assert.equal(new Set(host.counts.scanRoots).size, 2)
  assert.equal(new Set(host.counts.scanRoots).has(host.roots.alpha), true)
  assert.equal(new Set(host.counts.scanRoots).has(host.roots.beta), true)
  assert.equal(starts.length, 2)
  const alphaStart = starts.find((entry) => entry.scopeId === 'ws-alpha')
  const betaStart = starts.find((entry) => entry.scopeId === 'ws-beta')
  assert.ok(alphaStart && betaStart)
  assert.equal(alphaStart.root, host.roots.alpha)
  assert.equal(betaStart.root, host.roots.beta)
  assert.notEqual(alphaStart.root, betaStart.root)
  assert.equal(alpha.payload.data.results.length, 1)
  assert.equal(alpha.payload.data.results[0].state.scopeId, 'ws-alpha')
  assert.equal(beta.payload.data.results[0].state.scopeId, 'ws-beta')
  assert.deepEqual(Object.keys(alpha.payload.data.states), [alphaId])
  assert.deepEqual(Object.keys(beta.payload.data.states), [betaId])
  assert.equal(states.get(`ws-alpha\u0000${alphaId}`).scopeId, 'ws-alpha')
  assert.equal(states.get(`ws-beta\u0000${betaId}`).scopeId, 'ws-beta')
  assert.ok(maxActive <= 2, 'each batch has its own bounded worker pool')
})

test('real manager batch validates each target launch independently on short-lived scripts and keeps partial success', { timeout: 30000 }, async (t) => {
  const extension = process.platform === 'win32' ? '.cmd' : '.sh'
  const script = (label) => process.platform === 'win32'
    ? `@echo off\r\necho ${label}\r\nexit /b 0\r\n`
    : `#!/bin/sh\necho ${label}\nexit 0\n`
  const files = {
    [`a${extension}`]: script('A'),
    [`b${extension}`]: script('B'),
    [`c${extension}`]: script('C'),
  }
  let tamperTarget = null
  const host = await makeBatchHost(t, {
    workspaces: { alpha: { id: 'ws-alpha', sessions: ['s1'], files } },
    createManager: ({ tempRoot }) => new ServiceProcessManager({ tempRoot, graceMs: 500, killGraceMs: 500 }),
    wrapManager: (real) => ({
      activeServices: (...args) => real.activeServices(...args),
      state: (...args) => real.state(...args),
      states: (...args) => real.states(...args),
      logs: (...args) => real.logs(...args),
      clearLogs: (...args) => real.clearLogs(...args),
      dispose: (...args) => real.dispose(...args),
      stop: (...args) => real.stop(...args),
      start: async (scopeId, service, root) => {
        if (service.id === tamperTarget) {
          return real.start(scopeId, { ...service, launch: { ...service.launch, args: ['tampered'] } }, root)
        }
        return real.start(scopeId, service, root)
      },
      restart: (...args) => real.restart(...args),
    }),
  })
  const catalog = await host.call({ action: 'catalog', sessionId: 's1' })
  const scripts = catalog.payload.data.scripts
  assert.equal(scripts.length, 3)
  const [a, b, c] = scripts.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
  host.counts.resolve = 0
  host.counts.scan = 0
  tamperTarget = b.id

  // Deck invokes manager.start once per target; the real manager validates
  // each launch independently. Only b is rejected; a and c run normally.
  const partial = await host.call({ action: 'batchStart', sessionId: 's1', serviceIds: [a.id, b.id, c.id] })
  assert.equal(partial.status, 200)
  assert.equal(host.counts.resolve, 1)
  assert.equal(host.counts.scan, 1)
  assert.deepEqual(partial.payload.data.results.map((item) => item.serviceId), [a.id, b.id, c.id])
  assert.deepEqual(partial.payload.data.results.map((item) => item.ok), [true, false, true])
  assert.equal(partial.payload.data.results[1].error.code, 'LAUNCH_PATH_REJECTED')
  assert.deepEqual(Object.keys(partial.payload.data.states), [a.id, c.id])
  assert.equal(host.manager.state('ws-alpha', b.id).status, 'idle')
  await waitFor(() => [a.id, c.id].every((id) => ['exited', 'running'].includes(host.manager.state('ws-alpha', id).status)),
    { timeoutMs: 8000, message: 'short-lived valid targets ran' })

  tamperTarget = null
  const before = { resolve: host.counts.resolve, scan: host.counts.scan }
  const all = await host.call({ action: 'batchStart', sessionId: 's1', serviceIds: [c.id, b.id, a.id] })
  assert.equal(all.status, 200)
  assert.equal(host.counts.resolve, before.resolve + 1)
  assert.equal(host.counts.scan, before.scan + 1)
  assert.deepEqual(all.payload.data.results.map((item) => item.serviceId), [c.id, b.id, a.id])
  assert.ok(all.payload.data.results.every((item) => item.ok))
  assert.deepEqual(Object.keys(all.payload.data.states), [c.id, b.id, a.id])
  await waitFor(() => [a.id, b.id, c.id].every((id) => ['exited', 'running'].includes(host.manager.state('ws-alpha', id).status)),
    { timeoutMs: 8000, message: 'all short-lived scripts ran' })
})
