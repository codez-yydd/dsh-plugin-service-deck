import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeTempDirectory, makeWorkspace, waitFor } from './helpers.js'
import { ServiceProcessManager } from '../lib/process-manager.js'

function nodeService(root, id, directory = 'svc', script = 'server.cjs', name = id) {
  return {
    id,
    name,
    group: 'node',
    groupLabel: 'Node.js',
    technology: 'Node.js',
    relativePath: directory,
    description: 'test service',
    command: `node ${script}`,
    missingTools: [],
    hints: [],
    launch: { kind: 'spawn', executable: 'node', args: [script], cwd: path.join(root, directory) },
  }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function entries(manager, scopeId, serviceId) {
  const state = manager.state(scopeId, serviceId)
  return manager.logs(scopeId, serviceId, { epoch: state.logEpoch }).logs.entries
}

function textOf(manager, scopeId, serviceId) {
  return entries(manager, scopeId, serviceId).map((entry) => entry.text).join('\n')
}

async function managerFor(t, options = {}) {
  const tempRoot = await makeTempDirectory('process-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const manager = new ServiceProcessManager({ tempRoot, ...options })
  t.after(() => manager.dispose())
  return manager
}

test('two real services run concurrently with independent stdout/stderr, stop, and restart', { timeout: 30000 }, async (t) => {
  const manager = await managerFor(t, { graceMs: 500, killGraceMs: 500 })
  const made = await makeWorkspace({
    'a/server.cjs': `console.log('A_READY'); console.error('A_ERR_READY'); let n=0; setInterval(()=>console.log('A_TICK '+(++n)),40); process.on('SIGTERM',()=>{console.log('A_STOPPING'); process.exit(0)});`,
    'b/server.cjs': `console.log('B_READY'); console.error('B_ERR_READY'); let n=0; setInterval(()=>console.log('B_TICK '+(++n)),40); process.on('SIGTERM',()=>{console.log('B_STOPPING'); process.exit(0)});`,
  }, 'process-a-')
  t.after(() => made.cleanup())
  const a = nodeService(made.root, 'svc-a', 'a', 'server.cjs', 'A')
  const b = nodeService(made.root, 'svc-b', 'b', 'server.cjs', 'B')

  await manager.start('scope-one', a, made.root)
  await manager.start('scope-one', b, made.root)
  await waitFor(() => manager.state('scope-one', 'svc-a').status === 'running'
    && manager.state('scope-one', 'svc-b').status === 'running'
    && textOf(manager, 'scope-one', 'svc-a').includes('A_TICK 2')
    && textOf(manager, 'scope-one', 'svc-b').includes('B_TICK 2'), { timeoutMs: 7000 })

  const logsA = entries(manager, 'scope-one', 'svc-a')
  const logsB = entries(manager, 'scope-one', 'svc-b')
  assert.ok(logsA.some((entry) => entry.stream === 'stderr' && entry.text === 'A_ERR_READY'))
  assert.ok(logsB.some((entry) => entry.stream === 'stderr' && entry.text === 'B_ERR_READY'))
  assert.ok(!logsA.some((entry) => entry.text.includes('B_READY') || entry.text.includes('B_TICK')))
  assert.ok(!logsB.some((entry) => entry.text.includes('A_READY') || entry.text.includes('A_TICK')))

  const pidA = manager.state('scope-one', 'svc-a').pid
  const pidB = manager.state('scope-one', 'svc-b').pid
  assert.ok(alive(pidA) && alive(pidB))
  await manager.stop('scope-one', 'svc-a')
  await waitFor(() => manager.state('scope-one', 'svc-a').status === 'stopped')
  assert.equal(alive(pidA), false)
  assert.equal(manager.state('scope-one', 'svc-b').status, 'running')
  const ticksBefore = entries(manager, 'scope-one', 'svc-b').filter((entry) => entry.text.startsWith('B_TICK')).length
  await waitFor(() => entries(manager, 'scope-one', 'svc-b').filter((entry) => entry.text.startsWith('B_TICK')).length > ticksBefore)
  assert.ok(!entries(manager, 'scope-one', 'svc-b').some((entry) => entry.text.includes('A_STOPPING')))

  const oldEpoch = manager.state('scope-one', 'svc-b').logEpoch
  await manager.restart('scope-one', b, made.root)
  await waitFor(() => manager.state('scope-one', 'svc-b').status === 'running'
    && manager.state('scope-one', 'svc-b').pid !== pidB
    && textOf(manager, 'scope-one', 'svc-b').includes('B_READY'), { timeoutMs: 7000 })
  const afterRestart = manager.state('scope-one', 'svc-b')
  assert.notEqual(afterRestart.pid, pidB)
  assert.equal(alive(pidB), false)
  assert.ok(afterRestart.logEpoch > oldEpoch)
  assert.ok(!textOf(manager, 'scope-one', 'svc-b').includes('A_READY'))
  await manager.stop('scope-one', 'svc-b')
  await waitFor(() => manager.state('scope-one', 'svc-b').status === 'stopped')
  assert.equal(alive(afterRestart.pid), false)
})

test('scope ids isolate states and logs when the same service object runs twice', { timeout: 30000 }, async (t) => {
  const manager = await managerFor(t, { graceMs: 400, killGraceMs: 400 })
  const made = await makeWorkspace({
    'svc/server.cjs': `console.log(process.argv[1]+'_READY'); setInterval(()=>console.log(process.argv[1]+'_TICK'),50);`,
  }, 'process-scope-')
  t.after(() => made.cleanup())
  const service = nodeService(made.root, 'svc-same')

  await manager.start('scope-left', service, made.root)
  await manager.start('scope-right', service, made.root)
  await waitFor(() => manager.state('scope-left', service.id).status === 'running'
    && manager.state('scope-right', service.id).status === 'running'
    && textOf(manager, 'scope-left', service.id).includes('server.cjs_READY')
    && textOf(manager, 'scope-right', service.id).includes('server.cjs_READY'))
  const leftPid = manager.state('scope-left', service.id).pid
  const rightPid = manager.state('scope-right', service.id).pid
  assert.notEqual(leftPid, rightPid)
  assert.deepEqual(Object.keys(manager.states('scope-left')), [service.id])

  await manager.stop('scope-left', service.id)
  await waitFor(() => manager.state('scope-left', service.id).status === 'stopped')
  assert.equal(alive(leftPid), false)
  assert.equal(manager.state('scope-right', service.id).status, 'running')
  assert.equal(alive(rightPid), true)
  await manager.stop('scope-right', service.id)
  await waitFor(() => manager.state('scope-right', service.id).status === 'stopped')
  assert.equal(alive(rightPid), false)
})

test('a parent that exits while a stdio-disconnected child ignores SIGTERM is still cleaned up', { skip: process.platform === 'win32', timeout: 30000 }, async (t) => {
  const manager = await managerFor(t, { graceMs: 150, killGraceMs: 500 })
  const made = await makeWorkspace({
    'svc/parent.cjs': `const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
      const child=spawn(process.execPath,[path.join(__dirname,'child.cjs')],{stdio:'ignore'});
      fs.writeFileSync(path.join(__dirname,'child.pid'),String(child.pid));
      const timer=setInterval(()=>{if(fs.existsSync(path.join(__dirname,'child.ready')) && fs.existsSync(path.join(__dirname,'parent.exit'))){clearInterval(timer);console.log('PARENT_DONE');process.exit(0)}},20);`,
    'svc/child.cjs': `const fs=require('node:fs'),path=require('node:path'); process.on('SIGTERM',()=>{}); setInterval(()=>{},1000); fs.writeFileSync(path.join(__dirname,'child.ready'),'yes');`,
  }, 'process-orphan-')
  t.after(() => made.cleanup())
  const service = nodeService(made.root, 'svc-parent', 'svc', 'parent.cjs', 'Parent')

  await manager.start('scope-orphan', service, made.root)
  await waitFor(async () => {
    try {
      await fs.access(path.join(made.root, 'svc', 'child.ready'))
      await fs.access(path.join(made.root, 'svc', 'child.pid'))
      return true
    } catch {
      return false
    }
  }, { timeoutMs: 7000 })
  const childPid = Number(await fs.readFile(path.join(made.root, 'svc', 'child.pid'), 'utf8'))
  assert.ok(alive(childPid))
  await fs.writeFile(path.join(made.root, 'svc', 'parent.exit'), 'now')
  await waitFor(() => manager.state('scope-orphan', service.id).status === 'exited', { timeoutMs: 7000 })
  await waitFor(() => !alive(childPid), { timeoutMs: 3000, message: 'the orphan child should be gone after the group cleanup' })
  const log = textOf(manager, 'scope-orphan', service.id)
  assert.match(log, /PARENT_DONE/)
  assert.match(log, /process group ignored SIGTERM; sending SIGKILL/)
  assert.equal(manager.state('scope-orphan', service.id).pid, null)
})

test('stop escalates a SIGTERM-ignoring leader to SIGKILL and confirms exit', { skip: process.platform === 'win32', timeout: 30000 }, async (t) => {
  const manager = await managerFor(t, { graceMs: 180, killGraceMs: 700 })
  const made = await makeWorkspace({
    'svc/server.cjs': `process.on('SIGTERM',()=>{}); console.log('STUBBORN_READY'); setInterval(()=>{},1000);`,
  }, 'process-stubborn-')
  t.after(() => made.cleanup())
  const service = nodeService(made.root, 'svc-stubborn')

  await manager.start('scope-stubborn', service, made.root)
  await waitFor(() => manager.state('scope-stubborn', service.id).status === 'running'
    && textOf(manager, 'scope-stubborn', service.id).includes('STUBBORN_READY'), { timeoutMs: 7000 })
  const pid = manager.state('scope-stubborn', service.id).pid
  const stopped = await manager.stop('scope-stubborn', service.id)
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.signal, 'SIGKILL')
  assert.equal(alive(pid), false)
})

test('an unconfirmed stop is not reported as exited and restart is refused', { skip: process.platform === 'win32', timeout: 30000 }, async (t) => {
  const manager = await managerFor(t, { graceMs: 70, killGraceMs: 130 })
  const made = await makeWorkspace({
    'svc/server.cjs': `process.on('SIGTERM',()=>{}); console.log('HARD_CHILD_READY'); setInterval(()=>{},1000);`,
  }, 'process-unconfirmed-')
  t.after(() => made.cleanup())
  const service = nodeService(made.root, 'svc-hard')
  t.after(() => { manager.killImpl = process.kill })

  await manager.start('scope-hard', service, made.root)
  await waitFor(() => manager.state('scope-hard', service.id).status === 'running'
    && textOf(manager, 'scope-hard', service.id).includes('HARD_CHILD_READY'), { timeoutMs: 7000 })
  const pid = manager.state('scope-hard', service.id).pid
  manager.killImpl = (target, signal) => {
    if (signal === 0) return process.kill(target, 0)
    // Simulate a process group that refuses every signal for the duration of
    // this assertion, leaving the real child alive until cleanup.
    return true
  }

  const pending = await manager.stop('scope-hard', service.id)
  assert.equal(pending.status, 'stopping')
  assert.match(pending.error, /Could not confirm/)
  assert.ok(alive(pid))
  await assert.rejects(
    manager.restart('scope-hard', service, made.root),
    (error) => error?.code === 'SERVICE_STOP_UNCONFIRMED',
  )
  assert.equal(manager.state('scope-hard', service.id).status, 'stopping')
  assert.equal(alive(pid), true)

  manager.killImpl = process.kill
  const stopped = await manager.stop('scope-hard', service.id)
  assert.equal(stopped.status, 'stopped')
  assert.equal(alive(pid), false)
})

test('clearLogs rotates the epoch, clears entries, and keeps stream identity for new output', { timeout: 30000 }, async (t) => {
  const manager = await managerFor(t, { graceMs: 400, killGraceMs: 400 })
  const made = await makeWorkspace({
    'svc/server.cjs': `console.log('FIRST_OUT'); console.error('FIRST_ERR'); let n=0; setInterval(()=>{console.log('AFTER_TICK '+(++n))},60);`,
  }, 'process-clear-')
  t.after(() => made.cleanup())
  const service = nodeService(made.root, 'svc-clear')

  await manager.start('scope-clear', service, made.root)
  await waitFor(() => textOf(manager, 'scope-clear', service.id).includes('FIRST_ERR'))
  const before = manager.state('scope-clear', service.id)
  assert.ok(entries(manager, 'scope-clear', service.id).some((entry) => entry.stream === 'stderr'))
  const cleared = manager.clearLogs('scope-clear', service.id)
  assert.ok(cleared.logs.epoch > before.logEpoch)
  assert.deepEqual(cleared.logs.entries, [])
  await waitFor(() => manager.logs('scope-clear', service.id, {
    epoch: manager.state('scope-clear', service.id).logEpoch, after: 0,
  }).logs.entries.some((entry) => entry.text.startsWith('AFTER_TICK')), { timeoutMs: 5000 })
  const after = entries(manager, 'scope-clear', service.id)
  assert.ok(!after.some((entry) => entry.text.includes('FIRST_OUT') || entry.text.includes('FIRST_ERR')))
  assert.ok(after.some((entry) => entry.stream === 'stdout' && entry.text.startsWith('AFTER_TICK')))
  await manager.stop('scope-clear', service.id)
})

test('start re-validates cwd and executable after scanning, rejecting a symlink that escapes the workspace', { timeout: 30000 }, async (t) => {
  const outside = await makeTempDirectory('process-outside-')
  t.after(() => fs.rm(outside, { recursive: true, force: true }))
  const escaped = path.join(outside, 'escape.sh')
  await fs.writeFile(escaped, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const made = await makeWorkspace({
    'svc/run.sh': { symlink: escaped, type: 'file' },
  }, 'process-escape-')
  t.after(() => made.cleanup())
  const manager = await managerFor(t, { graceMs: 100, killGraceMs: 100 })
  const service = {
    ...nodeService(made.root, 'svc-escape'),
    launch: { kind: 'spawn', executable: path.join(made.root, 'svc', 'run.sh'), args: [], cwd: path.join(made.root, 'svc') },
  }
  await assert.rejects(
    manager.start('scope-escape', service, made.root),
    (error) => error?.code === 'LAUNCH_PATH_REJECTED',
  )
  assert.equal(manager.state('scope-escape', 'svc-escape').status, 'idle')

  const outsideCwd = nodeService(made.root, 'svc-outside')
  outsideCwd.launch.cwd = outside
  await assert.rejects(
    manager.start('scope-escape', outsideCwd, made.root),
    (error) => error?.code === 'LAUNCH_PATH_REJECTED',
  )
})
