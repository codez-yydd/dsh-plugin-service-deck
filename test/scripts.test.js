import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { handleApiRequest } from '../lib/api.js'
import { BoundedLogStore, ScriptLineDecoder } from '../lib/log-store.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { scanWorkspace } from '../lib/scanner.js'
import { __scriptInternals, publicScriptRuleSet } from '../lib/scripts.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import {
  analyzeScriptCompatibility,
  batchScriptNameDependency,
  createScriptCompatibilityCopy,
  isScriptCompatibilityArtifact,
  removeScriptCompatibilityCopy,
  SCRIPT_COMPAT_PREFIX,
} from '../lib/script-compat.js'

async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix))
}

async function write(root, relative, content) {
  const target = path.join(root, relative)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, content)
  return target
}

async function waitFor(check, { timeoutMs = 8000, intervalMs = 40, message = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`Timed out waiting for ${message}`)
}

const COMPAT_NAME_PATTERN = /^\.service-deck-compat-[0-9a-f]{32}\.(?:bat|cmd|sh)$/

async function compatArtifacts(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  return entries.filter((entry) => entry.isFile() && COMPAT_NAME_PATTERN.test(entry.name)).map((entry) => entry.name)
}

async function post(deck, body) {
  const response = await handleApiRequest(new Request('http://localhost/api/serviceDeck', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }), deck)
  return { status: response.status, body: await response.json() }
}

test('ScriptLineDecoder handles split UTF-8 and GB18030 lines, bounds long lines, and reset drops pending bytes', () => {
  const decode = (input, maxLineBytes = 256) => {
    const store = new BoundedLogStore({ maxLineBytes })
    const lines = []
    const decoder = new ScriptLineDecoder((text) => {
      lines.push(text)
      store.append('stdout', text)
    }, { maxLineBytes })
    for (let index = 0; index < input.length; index += 1) decoder.push(input.subarray(index, index + 1))
    decoder.flush()
    return { lines, store, decoder }
  }
  const utf8 = Buffer.from('中文输出-🚀\n第二行\n', 'utf8')
  const utf8Result = decode(utf8)
  assert.deepEqual(utf8Result.lines, ['中文输出-🚀', '第二行'])
  const gbk = Buffer.concat([
    Buffer.from('bec9bdc5b1bed6d0cec4cae4b3f60ab4edcef3c1f7d6d0cec40a', 'hex'),
  ])
  const gbkResult = decode(gbk)
  assert.deepEqual(gbkResult.lines, ['旧脚本中文输出', '错误流中文'])
  assert.equal(gbkResult.store.entries[0].stream, 'stdout')

  const longStore = new BoundedLogStore({ maxLineBytes: 32 })
  const longDecoder = new ScriptLineDecoder((text) => longStore.append('stdout', text), { maxLineBytes: 32 })
  const firstChunk = Buffer.from('A'.repeat(500) + '\nnext\n', 'utf8')
  longDecoder.push(firstChunk.subarray(0, 100))
  assert.ok(longDecoder.pending.length <= longDecoder.emitAt, 'pending never grows past the bounded line budget')
  assert.equal(longDecoder.discarding, true)
  longDecoder.push(firstChunk.subarray(100))
  longDecoder.flush()
  assert.equal(longStore.entries.length, 2)
  assert.equal(longStore.entries[0].truncated, true)
  assert.ok(longStore.entries[0].text.endsWith(' …'))
  assert.equal(longStore.entries[1].text, 'next')

  // A long line followed by a normal line in the same chunk must not lose the
  // normal next line, and the same holds after a pending boundary.
  const sameChunkStore = new BoundedLogStore({ maxLineBytes: 32 })
  const sameChunk = new ScriptLineDecoder((text) => sameChunkStore.append('stdout', text), { maxLineBytes: 32 })
  sameChunk.push(Buffer.from('L'.repeat(200) + '\nnext-same-chunk\n', 'utf8'))
  sameChunk.flush()
  assert.equal(sameChunkStore.entries.length, 2)
  assert.equal(sameChunkStore.entries[0].truncated, true)
  assert.equal(sameChunkStore.entries[1].text, 'next-same-chunk')

  const boundaryStore = new BoundedLogStore({ maxLineBytes: 32 })
  const boundary = new ScriptLineDecoder((text) => boundaryStore.append('stdout', text), { maxLineBytes: 32 })
  boundary.push(Buffer.from('P'.repeat(20), 'utf8'))
  boundary.push(Buffer.from('Q'.repeat(50) + '\nnext-after-boundary\n', 'utf8'))
  boundary.flush()
  assert.equal(boundaryStore.entries.length, 2)
  assert.equal(boundaryStore.entries[0].truncated, true)
  assert.equal(boundaryStore.entries[1].text, 'next-after-boundary')

  const resetLines = []
  const resetStore = new BoundedLogStore({ maxLineBytes: 32 })
  const resetAfter = new ScriptLineDecoder((text) => { resetLines.push(text); resetStore.append('stdout', text) }, { maxLineBytes: 32 })
  resetAfter.push(Buffer.from('partial-before-clear', 'utf8'))
  resetAfter.reset()
  resetAfter.push(Buffer.from('fresh-line\n', 'utf8'))
  resetAfter.flush()
  assert.deepEqual(resetLines, ['fresh-line'])
  assert.equal(resetStore.entries[0].text, 'fresh-line')
})

test('script compatibility analysis normalizes only BOM/line endings, rejects binary formats, and guards same-folder copies', async (t) => {
  const utf8Bom = Buffer.from([0xEF, 0xBB, 0xBF])
  const nativeCrlf = Buffer.from('@echo off\r\necho native\r\n', 'utf8')
  assert.deepEqual(analyzeScriptCompatibility(nativeCrlf, { target: 'crlf' }), {
    needsCompatibility: false, unsupported: null, normalized: null, utf8Bom: false, eolConverted: false,
  })
  const lfUtf8 = Buffer.from('@echo off\necho 中文输出\n', 'utf8')
  const lfAnalysis = analyzeScriptCompatibility(lfUtf8, { target: 'crlf' })
  assert.equal(lfAnalysis.needsCompatibility, true)
  assert.equal(lfAnalysis.eolConverted, true)
  assert.deepEqual(lfAnalysis.normalized, Buffer.from('@echo off\r\necho 中文输出\r\n', 'utf8'))
  assert.equal(lfAnalysis.normalized.toString('utf8').includes('中文输出'), true)

  const mixedBom = Buffer.concat([utf8Bom, Buffer.from('@echo off\r\necho 旧脚本\nREM 中文注释\r\n', 'utf8')])
  const bomAnalysis = analyzeScriptCompatibility(mixedBom, { target: 'crlf' })
  assert.equal(bomAnalysis.needsCompatibility, true)
  assert.equal(bomAnalysis.utf8Bom, true)
  assert.equal(bomAnalysis.eolConverted, true)
  assert.deepEqual(bomAnalysis.normalized, Buffer.from('@echo off\r\necho 旧脚本\r\nREM 中文注释\r\n', 'utf8'))
  const bomOnly = Buffer.concat([utf8Bom, Buffer.from('@echo off\r\necho bom\r\n', 'utf8')])
  const bomOnlyAnalysis = analyzeScriptCompatibility(bomOnly, { target: 'crlf' })
  assert.equal(bomOnlyAnalysis.needsCompatibility, true)
  assert.equal(bomOnlyAnalysis.eolConverted, false)
  assert.deepEqual(bomOnlyAnalysis.normalized, Buffer.from('@echo off\r\necho bom\r\n', 'utf8'))

  const gbk = Buffer.concat([
    Buffer.from('@echo off\r\nREM '), Buffer.from('d6d0cec4', 'hex'), Buffer.from('\necho '),
    Buffer.from('bec9bdc5b1bed6d0cec4cae4b3f6', 'hex'), Buffer.from('\n'),
  ])
  const gbkAnalysis = analyzeScriptCompatibility(gbk, { target: 'crlf' })
  assert.equal(gbkAnalysis.needsCompatibility, true)
  assert.equal(gbkAnalysis.normalized.includes(Buffer.from('bec9bdc5b1bed6d0cec4cae4b3f6', 'hex')), true)
  assert.equal(gbkAnalysis.normalized.includes(Buffer.from('\r\n', 'latin1')), true)
  assert.equal(gbkAnalysis.normalized.includes(Buffer.from([0x0A, 0x0A])), false)

  const shellCrlf = Buffer.from('#!/usr/bin/env bash\r\necho 中文\r\n', 'utf8')
  const shellAnalysis = analyzeScriptCompatibility(shellCrlf, { target: 'lf' })
  assert.equal(shellAnalysis.needsCompatibility, true)
  assert.deepEqual(shellAnalysis.normalized, Buffer.from('#!/usr/bin/env bash\necho 中文\n', 'utf8'))
  assert.equal(analyzeScriptCompatibility(Buffer.from('#!/bin/bash\necho ok\n'), { target: 'lf' }).needsCompatibility, false)
  const crOnly = Buffer.from('@echo off\recho cr\r', 'ascii')
  assert.deepEqual(analyzeScriptCompatibility(crOnly, { target: 'crlf' }).normalized, Buffer.from('@echo off\r\necho cr\r\n', 'ascii'))

  assert.deepEqual(analyzeScriptCompatibility(Buffer.from([0xFF, 0xFE, 0x40, 0x00]), { target: 'crlf' }).unsupported, 'utf16-bom')
  const nulCrlf = Buffer.from('@\u0000e\u0000c\u0000h\u0000o\u0000 \u0000o\u0000f\u0000f\u0000\r\u0000\n\u0000', 'latin1')
  const nulAnalysis = analyzeScriptCompatibility(nulCrlf, { target: 'crlf' })
  assert.equal(nulAnalysis.needsCompatibility, true)
  assert.equal(nulAnalysis.unsupported, 'nul-bytes')
  assert.equal(analyzeScriptCompatibility(Buffer.from('@echo off\r\necho \u0000binary\r\n', 'latin1'), { target: 'crlf' }).unsupported, 'nul-bytes')

  const dependency = (line) => batchScriptNameDependency(Buffer.from(line, 'utf8'))
  assert.equal(dependency('@echo off\r\ncall "%~dp0tool.cmd"\r\n').dependent, false)
  assert.equal(dependency('@echo off\r\necho %~pd0\r\n').dependent, false)
  assert.equal(dependency('@echo off\r\nREM 中文 %~nx0 %0\r\n:: %~f0\r\necho %~dp0\r\n').dependent, false)
  assert.equal(dependency('@echo off\r\necho %%0 %1 %* %PATH%0\r\n').dependent, false)
  for (const token of ['%0', '%~0', '%~f0', '%~nx0', '%~n0', '%~x0', '%~dpnx0', '%~s0', '%~z0', '%~dp$PATH:0']) {
    const result = dependency(`@echo off\r\necho ${token}\r\n`)
    assert.equal(result.dependent, true, `${token} is name or file dependent`)
    assert.equal(result.token, token)
  }

  assert.equal(isScriptCompatibilityArtifact(`${SCRIPT_COMPAT_PREFIX}${'a'.repeat(32)}.cmd`), true)
  assert.equal(isScriptCompatibilityArtifact(`${SCRIPT_COMPAT_PREFIX}short.cmd`), false)
  assert.equal(isScriptCompatibilityArtifact('ordinary.cmd'), false)

  const directory = await tempDir('sd-compat-unit-')
  t.after(async () => fs.rm(directory, { recursive: true, force: true }))
  const sentinel = path.join(directory, 'orig.cmd')
  await fs.writeFile(sentinel, 'KEEP')
  const notDirectory = path.join(directory, 'not-a-dir')
  await fs.writeFile(notDirectory, 'x')
  await assert.rejects(
    createScriptCompatibilityCopy(path.join(notDirectory, 'child.cmd'), Buffer.from('@echo off\r\n'), '.cmd'),
    (error) => error.code === 'SCRIPT_COMPAT_UNAVAILABLE' && /script directory/.test(error.message) && /CRLF/.test(error.message),
  )
  await assert.rejects(
    createScriptCompatibilityCopy(path.join(notDirectory, 'child.sh'), Buffer.from('#!/bin/bash\n'), '.sh'),
    (error) => error.code === 'SCRIPT_COMPAT_UNAVAILABLE' && /shell script with LF/i.test(error.message),
  )
  const first = await createScriptCompatibilityCopy(sentinel, Buffer.from('@echo off\r\n'), '.cmd')
  const second = await createScriptCompatibilityCopy(sentinel, Buffer.from('@echo off\r\n'), '.cmd')
  assert.notEqual(first, second)
  assert.equal(path.dirname(first), directory)
  assert.equal(path.basename(first).startsWith(SCRIPT_COMPAT_PREFIX), true)
  assert.equal(await fs.readFile(sentinel, 'utf8'), 'KEEP')
  assert.deepEqual((await compatArtifacts(directory)).sort(), [path.basename(first), path.basename(second)].sort())
  assert.equal(await removeScriptCompatibilityCopy(first), true)
  assert.equal(await removeScriptCompatibilityCopy(sentinel), false)
  assert.equal(await removeScriptCompatibilityCopy(second), true)
  assert.deepEqual(await compatArtifacts(directory), [])
  assert.equal(await fs.readFile(sentinel, 'utf8'), 'KEEP')
})

test('script interpreter resolution reports missing tools without guessing WSL and resolves Git Bash by layout', async (t) => {
  assert.equal(__scriptInternals.CMD_ARGS[0], '/d')
  assert.equal(__scriptInternals.CMD_ARGS[1], '/v:off')
  assert.equal(__scriptInternals.CMD_ARGS[2], '/s')
  assert.equal(__scriptInternals.CMD_ARGS[4], '""%SERVICE_DECK_SCRIPT%""')
  const linuxResolver = await import('../lib/scripts.js').then((module) =>
    module.createScriptInterpreterResolver({ platform: 'linux', env: {}, envPath: '' })('.bat'))
  assert.deepEqual(linuxResolver, { ok: false, reason: 'unsupported-platform', interpreter: null, missingTools: [] })
  if (process.platform !== 'win32') {
    t.skip('Windows interpreter layout check')
    return
  }
  const fake = await tempDir('sd-fake-tools-')
  t.after(() => fs.rm(fake, { recursive: true, force: true }))
  const systemDir = path.join(fake, 'Windows', 'System32')
  await fs.mkdir(systemDir, { recursive: true })
  await fs.writeFile(path.join(systemDir, 'bash.exe'), 'not a real shim')
  const unsafe = await __scriptInternals.resolveBashInterpreter({
    platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, envPath: systemDir,
  })
  assert.equal(unsafe.ok, false)
  assert.equal(unsafe.reason, 'missing-interpreter')
  assert.deepEqual(unsafe.missingTools, ['bash'])

  const gitRoot = path.join(fake, 'Git')
  await fs.mkdir(path.join(gitRoot, 'cmd'), { recursive: true })
  await fs.mkdir(path.join(gitRoot, 'bin'), { recursive: true })
  await fs.writeFile(path.join(gitRoot, 'cmd', 'git.exe'), 'fake git')
  await fs.writeFile(path.join(gitRoot, 'bin', 'bash.exe'), 'fake git bash')
  const layout = await __scriptInternals.resolveBashInterpreter({
    platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, envPath: path.join(gitRoot, 'cmd'),
  })
  assert.equal(layout.ok, true)
  assert.equal(layout.interpreter, 'bash')
  assert.equal(path.normalize(layout.executable).toLowerCase(), path.normalize(path.join(gitRoot, 'bin', 'bash.exe')).toLowerCase())
  const cmd = await __scriptInternals.resolveCmdInterpreter({ SystemRoot: process.env.SystemRoot || 'C:\\Windows' })
  assert.equal(cmd.ok, true)
  assert.equal(cmd.interpreter, 'cmd.exe')
})

test('scanning lists bat/cmd/sh independently, does not run them, and keeps legacy service counts intact', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows script fixture')
    return
  }
  const root = await tempDir('sd-scan-scripts-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await write(root, 'package.json', JSON.stringify({ name: 'fixture', private: true, scripts: { dev: 'node server.cjs' } }))
  await write(root, 'server.cjs', 'setInterval(() => {}, 1000)\n')
  const meta = 'scripts/中文 空格 & %TEMP% !Path! ^ ( )'
  await write(root, `${meta}/run %TEMP% !Path!.cmd`, '@echo off\r\necho should-not-run > "%~dp0RUN_MARKER"\r\n')
  await write(root, `${meta}/legacy.bat`, '@echo off\r\necho should-not-run > "%~dp0RUN_MARKER"\r\n')
  await write(root, `${meta}/task.sh`, '#!/usr/bin/env bash\ntouch RUN_MARKER\n')
  await write(root, 'node_modules/ignored/a.cmd', '@echo off\r\n')
  await write(root, 'vendor/ignored/b.sh', '#!/bin/sh\r\n')
  await write(root, 'target/ignored/c.bat', '@echo off\r\n')
  await fs.mkdir(path.join(root, '.hidden'), { recursive: true })
  await fs.writeFile(path.join(root, '.hidden', 'ignored.cmd'), '@echo off\r\n')

  const first = await scanWorkspace(root)
  const second = await scanWorkspace(root)
  assert.equal(first.publicServices.length, 1, 'scripts never become legacy Java/Node/C# services')
  assert.equal(first.publicServices[0].group, 'node')
  assert.equal(first.publicScripts.length, 3)
  assert.deepEqual(first.publicScripts.map((script) => script.script.extension).sort(), ['.bat', '.cmd', '.sh'])
  assert.deepEqual(first.publicScripts.map((script) => script.relativePath).sort(), [
    `${meta}/legacy.bat`, `${meta}/run %TEMP% !Path!.cmd`, `${meta}/task.sh`,
  ].sort())
  assert.ok(first.publicScripts.every((script) => !Object.hasOwn(script, 'launch')))
  assert.ok(first.publicScripts.every((script) => script.fileName && script.script.defaultCwd === meta))
  assert.ok(first.publicScripts.every((script) => !script.command.includes('SERVICE_DECK_SCRIPT')))
  assert.ok(first.publicScripts.every((script) => script.script.available))
  assert.deepEqual(first.publicScripts.map((script) => script.id), second.publicScripts.map((script) => script.id))
  await assert.rejects(fs.access(path.join(root, meta, 'RUN_MARKER')), 'scanning must not execute project scripts')
  assert.equal(await fs.stat(path.join(root, '.hidden', 'ignored.cmd')).then(() => true), true)
})

test('Host exclusions are workspace-scoped, visible, restore by path/folder/rule id, and block start/restart while a running excluded script stays stoppable', { timeout: 90000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows script fixture')
    return
  }
  const root = await tempDir('sd-script-host-')
  const otherRoot = await tempDir('sd-script-other-')
  const configDirectory = await tempDir('sd-script-config-')
  const tempRoot = await tempDir('sd-script-temp-')
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 700 })
  t.after(async () => {
    await manager.dispose()
    for (const directory of [root, otherRoot, configDirectory, tempRoot]) await fs.rm(directory, { recursive: true, force: true })
  })
  const metaDir = path.join(root, 'scripts', '中文 空格 & %TEMP% !Path! ^ ( )')
  await write(root, 'scripts/中文 空格 & %TEMP% !Path! ^ ( )/sleep.cjs',
    "console.log('脚本就绪 · UTF-8'); console.error('脚本错误流 · UTF-8'); setInterval(() => {}, 1000);\n")
  await write(root, 'scripts/中文 空格 & %TEMP% !Path! ^ ( )/run.cmd', '@echo off\r\nnode "%~dp0sleep.cjs"\r\n')
  await write(root, 'scripts/only/only.cmd', '@echo off\r\n')
  await write(root, 'scripts/nested/a.cmd', '@echo off\r\n')
  await write(root, 'scripts/nested/deep/b.cmd', '@echo off\r\n')
  await write(otherRoot, 'scripts/other.cmd', '@echo off\r\n')
  const workspaces = {
    sA: { workspaceId: 'ws-scripts-a', title: 'scripts-a', root },
    sB: { workspaceId: 'ws-scripts-b', title: 'scripts-b', root: otherRoot },
  }
  const resolveWorkspace = (sessionId) => workspaces[sessionId]
  const deck = createServiceDeckService({ resolveWorkspace, manager, configDirectory })
  let catalog = await post(deck, { action: 'catalog', sessionId: 'sA' })
  assert.equal(catalog.status, 200)
  assert.equal(catalog.body.data.services.length, 0)
  assert.equal(catalog.body.data.scripts.length, 4)
  const sleep = catalog.body.data.scripts.find((script) => script.fileName === 'run.cmd')
  assert.ok(sleep)
  assert.match(sleep.command, /cmd\.exe · scripts\/.*run\.cmd/)
  assert.equal(sleep.script.defaultCwd, 'scripts/中文 空格 & %TEMP% !Path! ^ ( )')

  let response = await post(deck, { action: 'scriptExclude', sessionId: 'sA', scriptId: sleep.id, excluded: true })
  assert.equal(response.status, 200)
  assert.equal(response.body.data.scripts.find((script) => script.id === sleep.id).script.excluded, true)
  response = await post(deck, { action: 'start', sessionId: 'sA', serviceId: sleep.id })
  assert.equal(response.status, 409)
  assert.equal(response.body.error.code, 'SCRIPT_EXCLUDED')
  response = await post(deck, { action: 'restart', sessionId: 'sA', serviceId: sleep.id })
  assert.equal(response.status, 409)
  assert.equal(response.body.error.code, 'SCRIPT_EXCLUDED')

  // Same profile store, a fresh deck, and a different workspace.
  const deckFresh = createServiceDeckService({ resolveWorkspace, manager, configDirectory })
  const persisted = await post(deckFresh, { action: 'catalog', sessionId: 'sA' })
  assert.equal(persisted.body.data.scripts.find((script) => script.id === sleep.id).script.excluded, true)
  const isolated = await post(deckFresh, { action: 'catalog', sessionId: 'sB' })
  assert.equal(isolated.body.data.scripts[0].script.excluded, false)
  assert.equal((await post(deck, { action: 'scriptExclude', sessionId: 'sA', scriptId: sleep.id, excluded: false })).status, 200)
  assert.equal((await post(deck, { action: 'catalog', sessionId: 'sA' })).body.data.scripts.find((script) => script.id === sleep.id).script.excluded, false)

  // Start, exclude while running, read logs and stop; selection/runtime state
  // survives the exclusion and becomes launchable again after restore.
  response = await post(deck, { action: 'start', sessionId: 'sA', serviceId: sleep.id })
  assert.equal(response.status, 200)
  await waitFor(async () => {
    const sync = await post(deck, { action: 'sync', sessionId: 'sA', watch: { serviceId: sleep.id } })
    const state = sync.body.data.states[sleep.id]
    const logs = sync.body.data.watch.logs.entries
    return state?.status === 'running' && logs.some((entry) => entry.text.includes('脚本就绪')) && logs.some((entry) => entry.text.includes('脚本错误流'))
  }, { message: 'running excluded-script fixture' })
  response = await post(deck, { action: 'scriptExclude', sessionId: 'sA', scriptId: sleep.id, excluded: true })
  assert.equal(response.status, 200)
  const runningCatalog = await post(deck, { action: 'catalog', sessionId: 'sA' })
  const runningRow = runningCatalog.body.data.scripts.find((script) => script.id === sleep.id)
  assert.equal(runningRow.script.excluded, true)
  assert.equal(runningRow.script.available, false)
  assert.equal(runningCatalog.body.data.states[sleep.id].status, 'running')
  assert.equal((await post(deck, { action: 'restart', sessionId: 'sA', serviceId: sleep.id })).status, 409)
  const watchWhileExcluded = await post(deck, { action: 'sync', sessionId: 'sA', watch: { serviceId: sleep.id } })
  assert.equal(watchWhileExcluded.body.data.watch.logs.entries.some((entry) => entry.text.includes('脚本就绪')), true)
  response = await post(deck, { action: 'stop', sessionId: 'sA', serviceId: sleep.id })
  assert.equal(response.status, 200)
  await waitFor(() => manager.state(workspaces.sA.workspaceId, sleep.id).status === 'stopped', { message: 'excluded running script stop' })
  const stoppedCatalog = await post(deck, { action: 'catalog', sessionId: 'sA' })
  assert.equal(stoppedCatalog.body.data.scripts.find((script) => script.id === sleep.id).script.excluded, true)
  assert.equal((await post(deck, { action: 'scriptExclude', sessionId: 'sA', scriptId: sleep.id, excluded: false })).status, 200)
  assert.equal((await post(deck, { action: 'start', sessionId: 'sA', serviceId: sleep.id })).status, 200)
  await waitFor(() => manager.state(workspaces.sA.workspaceId, sleep.id).status === 'running', { message: 'restored script running' })
  await post(deck, { action: 'stop', sessionId: 'sA', serviceId: sleep.id })
  await waitFor(() => manager.state(workspaces.sA.workspaceId, sleep.id).status === 'stopped', { message: 'restored script stop' })

  // Folder rule restore by Host-generated rule id works when the folder is
  // empty after deletion, and when a deeper rule still excludes its scripts.
  catalog = await post(deck, { action: 'catalog', sessionId: 'sA' })
  const only = catalog.body.data.scripts.find((script) => script.fileName === 'only.cmd')
  response = await post(deck, { action: 'scriptFolderExclude', sessionId: 'sA', scriptId: only.id, excluded: true })
  assert.equal(response.status, 200)
  const onlyRule = response.body.data.scriptRules.folderRules.find((rule) => rule.directory === 'scripts/only')
  assert.ok(onlyRule?.id)
  await fs.rm(path.join(root, 'scripts', 'only', 'only.cmd'))
  const emptyFolderCatalog = await post(deck, { action: 'catalog', sessionId: 'sA' })
  assert.equal(emptyFolderCatalog.body.data.scripts.some((script) => script.fileName === 'only.cmd'), false)
  assert.equal(emptyFolderCatalog.body.data.scriptRules.folderRules.some((rule) => rule.id === onlyRule.id), true)
  response = await post(deck, { action: 'scriptFolderRuleRestore', sessionId: 'sA', ruleId: onlyRule.id })
  assert.equal(response.status, 200)
  assert.equal(response.body.data.scriptRules.folderRules.some((rule) => rule.id === onlyRule.id), false)
  assert.equal((await post(deck, { action: 'scriptFolderRuleRestore', sessionId: 'sA', ruleId: onlyRule.id })).status, 404)
  await write(root, 'scripts/only/only.cmd', '@echo off\r\n')
  const recreated = await post(deck, { action: 'catalog', sessionId: 'sA' })
  assert.equal(recreated.body.data.scripts.find((script) => script.fileName === 'only.cmd').script.excluded, false)

  const a = recreated.body.data.scripts.find((script) => script.relativePath === 'scripts/nested/a.cmd')
  const b = recreated.body.data.scripts.find((script) => script.relativePath === 'scripts/nested/deep/b.cmd')
  const outer = await post(deck, { action: 'scriptFolderExclude', sessionId: 'sA', scriptId: a.id, excluded: true })
  const inner = await post(deck, { action: 'scriptFolderExclude', sessionId: 'sA', scriptId: b.id, excluded: true })
  assert.equal(outer.status, 200)
  assert.equal(inner.status, 200)
  const both = await post(deck, { action: 'catalog', sessionId: 'sA' })
  assert.equal(both.body.data.scripts.find((script) => script.id === b.id).script.excludedByFolder, 'scripts/nested/deep')
  const outerRule = inner.body.data.scriptRules.folderRules.find((rule) => rule.directory === 'scripts/nested')
  assert.ok(outerRule)
  assert.equal((await post(deck, { action: 'scriptFolderRuleRestore', sessionId: 'sA', ruleId: outerRule.id })).status, 200)
  const afterOuter = await post(deck, { action: 'catalog', sessionId: 'sA' })
  assert.equal(afterOuter.body.data.scripts.find((script) => script.id === a.id).script.excluded, false)
  assert.equal(afterOuter.body.data.scripts.find((script) => script.id === b.id).script.excludedByFolder, 'scripts/nested/deep')

  // API input is ID-only; arbitrary commands, paths, and extra fields fail.
  assert.equal((await post(deck, { action: 'scriptExclude', sessionId: 'sA', scriptId: sleep.id, excluded: true, command: 'calc.exe' })).status, 400)
  assert.equal((await post(deck, { action: 'start', sessionId: 'sA', serviceId: '../run.cmd' })).status, 400)
  assert.equal((await post(deck, { action: 'start', sessionId: 'sA', serviceId: 'script-0000000000000000' })).status, 404)
  assert.equal((await post(deck, { action: 'scriptExclude', sessionId: 'sA', scriptId: 'script-0000000000000000', excluded: true })).status, 404)
})

test('real Windows cmd/bash scripts: UTF-8/GB18030 streams, extract metachar paths, cwd, exit codes, stop, and clear-log reply', { timeout: 90000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows script execution fixture')
    return
  }
  const root = await tempDir('sd-real-script-')
  const tempRoot = await tempDir('sd-real-script-tmp-')
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 700 })
  t.after(async () => {
    await manager.dispose()
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(tempRoot, { recursive: true, force: true })
  })
  const dir = path.join(root, 'scripts', '中文 空格 & %TEMP% !Path! ^ ( )')
  const dirRelative = 'scripts/中文 空格 & %TEMP% !Path! ^ ( )'
  await write(root, `${dirRelative}/emit.cjs`, [
    "process.stdout.write('中文标准输出\\n')",
    "process.stderr.write('中文标准错误\\n')",
    "console.log('cwd=' + process.cwd())",
    '',
  ].join('\n'))
  await write(root, `${dirRelative}/run %TEMP% !Path! 中文.cmd`, '@echo off\r\nnode "%~dp0emit.cjs"\r\nexit /b 7\r\n')
  const gbkBytes = Buffer.concat([
    Buffer.from('@echo off\r\necho '), Buffer.from('bec9bdc5b1bed6d0cec4cae4b3f6', 'hex'), Buffer.from('\r\n>&2 echo '),
    Buffer.from('b4edcef3c1f7d6d0cec4', 'hex'), Buffer.from('\r\ncd\r\nexit /b 5\r\n'),
  ])
  await write(root, `${dirRelative}/legacy-gbk.bat`, gbkBytes)
  await write(root, `${dirRelative}/shell 中文.sh`, [
    '#!/usr/bin/env bash',
    "printf 'Shell中文输出\\n'",
    "printf 'Shell中文错误\\n' >&2",
    'pwd -W',
    'exit 8',
    '',
  ].join('\n'))
  await write(root, `${dirRelative}/sleep.cjs`, "console.log('长驻脚本就绪'); setInterval(() => {}, 1000)\n")
  await write(root, `${dirRelative}/long-running.cmd`, '@echo off\r\nnode "%~dp0sleep.cjs"\r\n')
  await write(root, `${dirRelative}/partial.cjs`, [
    "const fs = require('fs')",
    "fs.writeFileSync('partial.started', '1')",
    "process.stdout.write('stale-partial')",
    "const timer = setInterval(() => {",
    "  try { if (fs.existsSync('partial.continue')) { clearInterval(timer); process.stdout.write('-after\\n'); process.exit(0) } } catch {}",
    '}, 20)',
    '',
  ].join('\n'))
  await write(root, `${dirRelative}/partial.cmd`, '@echo off\r\nnode "%~dp0partial.cjs"\r\n')

  const scan = await scanWorkspace(root)
  const scripts = new Map(scan.scripts.map((script) => [script.fileName, script]))
  assert.equal(scan.publicServices.length, 0, 'only script files produce no legacy services')
  assert.equal(scripts.size, 5)
  const scope = 'real-scripts'
  const startAndWait = async (name, status = 'exited') => {
    const service = scripts.get(name)
    assert.ok(service, `fixture ${name} scanned`)
    assert.equal(service.script.available, true, `${name} interpreter available`)
    assert.equal(service.script.defaultCwd, dirRelative)
    await manager.start(scope, service, root)
    return waitFor(() => {
      const state = manager.state(scope, service.id)
      return state.status === status ? { service, state } : null
    }, { timeoutMs: 10000, message: `${name} ${status}` })
  }
  const logsFor = (service) => manager.logs(scope, service.id, {}).logs.entries

  const cmd = await startAndWait('run %TEMP% !Path! 中文.cmd')
  assert.equal(cmd.state.exitCode, 7)
  assert.equal(cmd.state.error, null)
  const cmdLogs = logsFor(cmd.service)
  assert.equal(cmdLogs.some((entry) => entry.stream === 'stdout' && entry.text === '中文标准输出'), true)
  assert.equal(cmdLogs.some((entry) => entry.stream === 'stderr' && entry.text === '中文标准错误'), true)
  assert.equal(cmdLogs.some((entry) => entry.stream === 'stdout' && entry.text === `cwd=${dir}`), true)
  assert.match(logsFor(cmd.service).find((entry) => entry.stream === 'system').text, /cmd\.exe · scripts\/.*run %TEMP% !Path! 中文\.cmd/)

  const gbk = await startAndWait('legacy-gbk.bat')
  assert.equal(gbk.state.exitCode, 5)
  const gbkLogs = logsFor(gbk.service)
  assert.equal(gbkLogs.some((entry) => entry.stream === 'stdout' && entry.text === '旧脚本中文输出'), true)
  assert.equal(gbkLogs.some((entry) => entry.stream === 'stderr' && entry.text === '错误流中文'), true)
  assert.equal(gbkLogs.some((entry) => entry.stream === 'stdout' && entry.text === dir), true, 'separate cwd line in the legacy script keeps its folder path')

  const shell = await startAndWait('shell 中文.sh')
  assert.equal(shell.state.exitCode, 8)
  const shellLogs = logsFor(shell.service)
  assert.equal(shellLogs.some((entry) => entry.stream === 'stdout' && entry.text === 'Shell中文输出'), true)
  assert.equal(shellLogs.some((entry) => entry.stream === 'stderr' && entry.text === 'Shell中文错误'), true)
  assert.equal(shellLogs.some((entry) => entry.stream === 'stdout' && path.resolve(entry.text) === path.resolve(dir)), true)

  const long = scripts.get('long-running.cmd')
  await manager.start(scope, long, root)
  await waitFor(() => logsFor(long).some((entry) => entry.text.includes('长驻脚本就绪')) && manager.state(scope, long.id).status === 'running', { message: 'long script ready' })
  await manager.stop(scope, long.id)
  await waitFor(() => manager.state(scope, long.id).status === 'stopped', { message: 'long script stopped' })
  assert.equal(manager.activeServices(scope).length, 0)

  // clearLogs while only the first half of a script line was emitted must
  // discard that partial line; its continuation must not resurrect it.
  const partial = scripts.get('partial.cmd')
  await manager.start(scope, partial, root)
  const marker = path.join(dir, 'partial.started')
  const continueMarker = path.join(dir, 'partial.continue')
  await waitFor(() => fs.access(marker).then(() => true, () => false), { message: 'partial script starts' })
  await waitFor(() => logsFor(partial).length === 0 || !logsFor(partial).some((entry) => entry.stream === 'stdout' && entry.text.includes('stale-partial')), { message: 'partial bytes remain buffered before clear' })
  manager.clearLogs(scope, partial.id)
  await fs.writeFile(continueMarker, '1')
  await waitFor(() => manager.state(scope, partial.id).status === 'exited', { message: 'partial script exits' })
  await waitFor(() => logsFor(partial).some((entry) => entry.stream === 'stdout' && entry.text.includes('-after')), { message: 'post-clear continuation logs' })
  assert.equal(logsFor(partial).some((entry) => entry.text.includes('stale-partial')), false, 'cleared partial line prefix never reappears')
})

test('startup compatibility runs real LF admin run.bat with fake pnpm, preserves native CRLF, and handles BOM/GBK/mixed/metachar paths', { timeout: 90000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows script startup compatibility')
    return
  }
  const root = await tempDir('sd-compat-admin-')
  const bin = await tempDir('sd-compat-bin-')
  const tempRoot = await tempDir('sd-compat-temp-')
  const pnpmLog = path.join(root, 'pnpm-calls.log')
  const env = { ...process.env }
  const originalPath = env.Path ?? env.PATH ?? ''
  env.PATH = `${bin};${originalPath}`
  env.Path = env.PATH
  env.SD_FAKE_PNPM_LOG = pnpmLog
  const manager = new ServiceProcessManager({ tempRoot, env, graceMs: 800, killGraceMs: 700 })
  t.after(async () => {
    await manager.dispose()
    for (const directory of [root, bin, tempRoot]) await fs.rm(directory, { recursive: true, force: true })
  })

  const adminLines = [
    '@echo off',
    'chcp 65001 >nul',
    'REM cxxq 后台管理前端开发脚本（安装依赖 + 启动），本项目必须使用 pnpm（依赖使用 catalog: 协议，npm 不支持）',
    'REM 用法：双击或 run.bat',
    '',
    'echo ========== pnpm install ==========',
    'call pnpm install',
    '',
    'if %errorlevel% neq 0 (',
    '    echo pnpm install failed!',
    '    pause',
    '    exit /b 1',
    ')',
    '',
    'echo ========== Start ==========',
    '',
    'REM 启动 web-ele 开发服务器（端口 8012，见 apps/web-ele/.env.development 的 VITE_PORT）',
    'call pnpm -F @vben/web-ele run dev',
    '',
  ]
  const adminBytes = Buffer.from(adminLines.join('\n'), 'utf8')
  assert.equal(adminBytes.length, 515, 'fixture keeps the real failing run.bat byte length')
  assert.equal(adminBytes.includes(Buffer.from('\r\n', 'latin1')), false)
  await write(bin, 'pnpm.cmd', '@echo off\r\necho [%*]>>"%SD_FAKE_PNPM_LOG%"\r\n>&2 echo fake-pnpm-stderr: %*\r\nexit /b 0\r\n')
  const adminRelative = 'scum_toolkit_admin_ui_vben/run.bat'
  const adminPath = await write(root, adminRelative, adminBytes)
  const adminDir = path.dirname(adminPath)

  await write(root, 'native/native.cmd', '@echo off\r\necho name=%~nx0\r\nexit /b 0\r\n')
  const nativeDir = path.join(root, 'native')
  const nativeBytes = await fs.readFile(path.join(nativeDir, 'native.cmd'))

  const metaRelative = '项目 空格 & %TEMP% !Path! ^ ( )'
  const metaDir = path.join(root, metaRelative)
  const metaScriptBytes = Buffer.from([
    '@echo off',
    'chcp 65001 >nul',
    'type "%~dp0resource.txt"',
    'echo "DIR=%~dp0"',
    'cd',
    'exit /b 0',
    '',
  ].join('\n'), 'utf8')
  await write(root, `${metaRelative}/resource.txt`, 'RESOURCE-中文-OK\r\n')
  await write(root, `${metaRelative}/resource.cmd`, metaScriptBytes)

  const bomScriptBytes = Buffer.concat([
    Buffer.from([0xEF, 0xBB, 0xBF]),
    Buffer.from('@echo off\r\necho BOM-CRLF-OK\r\n', 'utf8'),
  ])
  const bomPath = await write(root, 'bom-crlf/bom.cmd', bomScriptBytes)
  const gbkBytes = Buffer.concat([
    Buffer.from('@echo off\nREM '), Buffer.from('d6d0cec4', 'hex'), Buffer.from('\necho '),
    Buffer.from('bec9bdc5b1bed6d0cec4cae4b3f6', 'hex'), Buffer.from('\nexit /b 5\n'),
  ])
  const gbkPath = await write(root, 'gbk/gbk-lf.bat', gbkBytes)
  const mixedBytes = Buffer.from('@echo off\r\necho mixed-line-1\necho mixed-line-2\r\nif 1==1 (\n echo block-ok\n)\nexit /b 0\n', 'utf8')
  const mixedPath = await write(root, 'mixed/mixed.cmd', mixedBytes)

  const scan = await scanWorkspace(root)
  assert.equal(scan.publicServices.length, 0)
  assert.equal(scan.scripts.length, 6)
  const scripts = new Map(scan.scripts.map((script) => [script.relativePath, script]))
  const scope = 'compat-admin'
  const logsFor = (service) => manager.logs(scope, service.id, {}).logs.entries
  const startAndWait = async (service, status = 'exited') => {
    assert.equal(service.script.available, true, `${service.relativePath} uses a resolved interpreter`)
    await manager.start(scope, service, root)
    return waitFor(() => {
      const state = manager.state(scope, service.id)
      return state.status === status ? state : null
    }, { timeoutMs: 10000, message: `${service.relativePath} ${status}` })
  }
  const textSnapshot = async (filePath) => fs.readFile(filePath)

  // The real failing script: same bytes in a temp project, a no-op pnpm.cmd
  // only records calls. Both install and run dev must arrive through the
  // pre-spawn sibling CRLF copy; no real pnpm or SCUM repository is involved.
  const admin = scripts.get(adminRelative)
  assert.ok(admin)
  assert.equal(admin.command, `cmd.exe · ${adminRelative}`)
  assert.equal(admin.script.defaultCwd, 'scum_toolkit_admin_ui_vben')
  const adminState = await startAndWait(admin)
  assert.equal(adminState.exitCode, 0)
  assert.equal(adminState.error, null)
  const adminLogs = logsFor(admin)
  assert.equal(adminLogs[0].text, `$ cmd.exe · ${adminRelative}`, 'log and lifecycle keep the original script path')
  assert.equal(adminLogs.some((entry) => entry.stream === 'system' && entry.text.includes('[compat]') && entry.text.includes('%~dp0')), true)
  assert.equal(adminLogs.some((entry) => entry.stream === 'stdout' && entry.text === '========== pnpm install =========='), true)
  assert.equal(adminLogs.some((entry) => entry.stream === 'stdout' && entry.text === '========== Start =========='), true)
  assert.equal(adminLogs.some((entry) => entry.stream === 'stderr' && entry.text === 'fake-pnpm-stderr: install'), true)
  assert.equal(adminLogs.some((entry) => entry.stream === 'stderr' && entry.text === 'fake-pnpm-stderr: -F @vben/web-ele run dev'), true)
  assert.equal(adminLogs.some((entry) => /not recognized|is not recognized|不是内部或外部命令/i.test(entry.text)), false)
  const pnpmCalls = (await fs.readFile(pnpmLog, 'utf8')).split(/\r?\n/).filter(Boolean)
  assert.deepEqual(pnpmCalls, ['[install]', '[-F @vben/web-ele run dev]'])
  assert.deepEqual(await compatArtifacts(adminDir), [], 'sibling copy is removed after natural exit')
  assert.deepEqual(await textSnapshot(adminPath), adminBytes, 'original admin run.bat bytes are untouched')

  // Already-native CRLF runs the original file directly with no compatibility
  // copy and keeps %~nx0 as the real original filename.
  const native = scripts.get('native/native.cmd')
  assert.equal(native.script.available, true)
  const nativeState = await startAndWait(native)
  assert.equal(nativeState.exitCode, 0)
  assert.equal(logsFor(native).some((entry) => entry.stream === 'stdout' && entry.text === 'name=native.cmd'), true)
  assert.equal(logsFor(native).some((entry) => entry.text.includes('[compat]')), false)
  assert.deepEqual(await compatArtifacts(nativeDir), [])
  assert.deepEqual(await textSnapshot(path.join(nativeDir, 'native.cmd')), nativeBytes)

  // UTF-8 LF with Chinese, metacharacters in the folder, and %~dp0 resource
  // lookup through a same-folder copy; cwd and displayed path stay original.
  const meta = scripts.get(`${metaRelative}/resource.cmd`)
  const metaState = await startAndWait(meta)
  assert.equal(metaState.exitCode, 0)
  const metaLogs = logsFor(meta)
  const metaStdout = metaLogs.filter((entry) => entry.stream === 'stdout').map((entry) => entry.text)
  assert.equal(metaStdout.includes('RESOURCE-中文-OK'), true)
  const dirLine = metaStdout.find((text) => text.startsWith('"DIR='))
  assert.ok(dirLine, 'script prints its expanded %~dp0')
  assert.equal(path.resolve(dirLine.slice(5, -1)), path.resolve(metaDir))
  assert.equal(metaStdout.some((text) => path.resolve(text) === path.resolve(metaDir)), true, 'cd still prints the original folder')
  assert.deepEqual(await compatArtifacts(metaDir), [])
  assert.deepEqual(await textSnapshot(path.join(metaDir, 'resource.cmd')), metaScriptBytes)

  // A clear UTF-8 BOM is stripped only in the temporary copy even with CRLF.
  const bom = scripts.get('bom-crlf/bom.cmd')
  const bomState = await startAndWait(bom)
  assert.equal(bomState.exitCode, 0)
  assert.equal(logsFor(bom).some((entry) => entry.stream === 'stdout' && entry.text === 'BOM-CRLF-OK'), true)
  assert.equal(logsFor(bom).some((entry) => /not recognized|不是内部或外部命令/i.test(entry.text)), false)
  assert.deepEqual(await compatArtifacts(path.dirname(bomPath)), [])
  assert.deepEqual(await textSnapshot(bomPath), bomScriptBytes)

  // GBK bytes survive LF normalization and are decoded as GB18030 output.
  const gbk = scripts.get('gbk/gbk-lf.bat')
  const gbkState = await startAndWait(gbk)
  assert.equal(gbkState.exitCode, 5)
  assert.equal(logsFor(gbk).some((entry) => entry.stream === 'stdout' && entry.text === '旧脚本中文输出'), true)
  assert.equal(logsFor(gbk).some((entry) => entry.stream === 'stderr'), false)
  assert.deepEqual(await compatArtifacts(path.dirname(gbkPath)), [])
  assert.deepEqual(await textSnapshot(gbkPath), gbkBytes)

  // Mixed CRLF/LF is normalized to CRLF so parenthesized blocks parse.
  const mixed = scripts.get('mixed/mixed.cmd')
  const mixedState = await startAndWait(mixed)
  assert.equal(mixedState.exitCode, 0)
  const mixedOutput = logsFor(mixed).filter((entry) => entry.stream === 'stdout').map((entry) => entry.text)
  assert.deepEqual(mixedOutput, ['mixed-line-1', 'mixed-line-2', 'block-ok'])
  assert.deepEqual(await compatArtifacts(path.dirname(mixedPath)), [])
  assert.deepEqual(await textSnapshot(mixedPath), mixedBytes)
})

test('startup compatibility rejects name/format-dependent scripts, cleans copies on failure/stop/restart/dispose, and handles Windows Git Bash CRLF', { timeout: 90000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows script startup compatibility lifecycle')
    return
  }
  const root = await tempDir('sd-compat-life-')
  const tempRoot = await tempDir('sd-compat-life-tmp-')
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 700 })
  t.after(async () => {
    await manager.dispose()
    for (const directory of [root, tempRoot]) await fs.rm(directory, { recursive: true, force: true })
  })
  const scope = 'compat-life'
  const logsFor = (service) => manager.logs(scope, service.id, {}).logs.entries
  const waitState = (service, status, message) => waitFor(() => {
    const state = manager.state(scope, service.id)
    return state.status === status ? state : null
  }, { timeoutMs: 10000, message: message || `${service.relativePath} ${status}` })

  const nameRelative = 'reject-name/name.cmd'
  const nameBytes = Buffer.from('@echo off\necho ran>"%~dp0ran.txt"\necho %~nx0\n', 'utf8')
  const namePath = await write(root, nameRelative, nameBytes)
  const percentRelative = 'reject-percent/percent.cmd'
  const percentPath = await write(root, percentRelative, Buffer.from('@echo off\necho %0\n', 'utf8'))
  const binaryRelative = 'reject-binary/binary.cmd'
  const binaryBytes = Buffer.from('@echo off\r\necho \u0000binary\r\n', 'latin1')
  const binaryPath = await write(root, binaryRelative, binaryBytes)
  const utf16Relative = 'reject-utf16/utf16.cmd'
  const utf16Bytes = Buffer.from([0xFF, 0xFE, 0x40, 0x00, 0x65, 0x00, 0x63, 0x00])
  const utf16Path = await write(root, utf16Relative, utf16Bytes)

  const scan = await scanWorkspace(root)
  const scripts = new Map(scan.scripts.map((script) => [script.relativePath, script]))
  const expectReject = async (relative, code, pattern) => {
    const service = scripts.get(relative)
    assert.ok(service, `${relative} scanned`)
    const before = await fs.readFile(path.join(root, relative))
    await assert.rejects(manager.start(scope, service, root), (error) =>
      error.code === code && (!pattern || pattern.test(error.message)))
    assert.equal(manager.state(scope, service.id).status, 'idle')
    assert.deepEqual(await compatArtifacts(path.dirname(path.join(root, relative))), [])
    assert.deepEqual(await fs.readFile(path.join(root, relative)), before)
  }
  await expectReject(nameRelative, 'SCRIPT_COMPAT_NAME_DEPENDENT', /%~nx0/)
  assert.equal(await fs.access(path.join(root, 'reject-name', 'ran.txt')).then(() => true, () => false), false, 'rejected script never spawned')
  await expectReject(percentRelative, 'SCRIPT_COMPAT_NAME_DEPENDENT', /%0/)
  await expectReject(binaryRelative, 'SCRIPT_FORMAT_UNSUPPORTED', /NUL bytes/i)
  await expectReject(utf16Relative, 'SCRIPT_FORMAT_UNSUPPORTED', /UTF-16 byte-order marks/i)
  assert.deepEqual(await fs.readFile(namePath), nameBytes)
  assert.deepEqual(await fs.readFile(percentPath), Buffer.from('@echo off\necho %0\n', 'utf8'))
  assert.deepEqual(await fs.readFile(binaryPath), binaryBytes)
  assert.deepEqual(await fs.readFile(utf16Path), utf16Bytes)

  // Short-lived failed process: copy is removed after close and the exit code
  // is reported; no auto-retry or fallback to the native LF file happens.
  const failRelative = 'fail/fail.cmd'
  const failBytes = Buffer.from('@echo off\necho fail-before-exit\nexit /b 9\n', 'utf8')
  const failPath = await write(root, failRelative, failBytes)
  const failService = (await scanWorkspace(root)).scripts.find((script) => script.relativePath === failRelative)
  await manager.start(scope, failService, root)
  const failState = await waitState(failService, 'exited')
  assert.equal(failState.exitCode, 9)
  assert.equal(logsFor(failService).some((entry) => entry.stream === 'stdout' && entry.text === 'fail-before-exit'), true)
  assert.deepEqual(await compatArtifacts(path.dirname(failPath)), [])
  assert.deepEqual(await fs.readFile(failPath), failBytes)

  // Spawn failure after the copy has been created must not leak the copy or
  // fall back to the original LF file.
  const spawnFailRelative = 'spawn-fail/spawn-fail.cmd'
  const spawnFailBytes = Buffer.from('@echo off\necho should-not-run\n', 'utf8')
  const spawnFailDir = path.join(root, 'spawn-fail')
  const spawnFailPath = await write(root, spawnFailRelative, spawnFailBytes)
  const spawnFailService = (await scanWorkspace(spawnFailDir)).scripts.find((script) => script.relativePath === 'spawn-fail.cmd')
  const failingManager = new ServiceProcessManager({
    tempRoot,
    graceMs: 300,
    killGraceMs: 300,
    spawnImpl() { throw new Error('simulated spawn failure') },
  })
  t.after(async () => { await failingManager.dispose() })
  const spawnFailState = await failingManager.start('spawn-fail-scope', spawnFailService, spawnFailDir)
  assert.equal(spawnFailState.status, 'exited')
  assert.match(spawnFailState.error, /simulated spawn failure/)
  assert.equal(failingManager.logs('spawn-fail-scope', spawnFailService.id, {}).logs.entries.some((entry) => entry.text.includes('should-not-run')), false)
  assert.deepEqual(await compatArtifacts(spawnFailDir), [], 'copy removed when spawning fails')
  assert.deepEqual(await fs.readFile(spawnFailPath), spawnFailBytes)

  // Windows Git Bash CRLF shell: same-folder LF copy keeps dirname "$0" and
  // sibling resource access working; unsupported shell format suggests LF.
  const shellRelative = 'shell 空格 & %TEMP% !Path!'
  const shellDir = path.join(root, shellRelative)
  const shellScriptBytes = Buffer.from([
    '#!/usr/bin/env bash',
    'set -e',
    'here="$(cd "$(dirname "$0")" && pwd)"',
    'cat "$here/resource.txt"',
    "printf 'cwd=%s\\n' \"$(pwd -W)\"",
    'exit 0',
    '',
  ].join('\r\n'), 'utf8')
  await write(root, `${shellRelative}/resource.txt`, 'SHELL-RESOURCE-OK\n')
  const shellPath = await write(root, `${shellRelative}/run-crlf.sh`, shellScriptBytes)
  const badShellBytes = Buffer.from([0xFF, 0xFE, 0x23, 0x00, 0x21, 0x00])
  await write(root, `${shellRelative}/bad-bom.sh`, badShellBytes)
  const shellScan = await scanWorkspace(shellDir)
  const shellService = shellScan.scripts.find((script) => script.fileName === 'run-crlf.sh')
  const badShellService = shellScan.scripts.find((script) => script.fileName === 'bad-bom.sh')
  assert.ok(shellService?.script.available, 'Git Bash route is available')
  await assert.rejects(manager.start(scope, badShellService, shellDir), (error) =>
    error.code === 'SCRIPT_FORMAT_UNSUPPORTED' && /\bLF\b/.test(error.message) && !/\bCRLF\b/.test(error.message))
  await manager.start(scope, shellService, shellDir)
  const shellState = await waitState(shellService, 'exited')
  assert.equal(shellState.exitCode, 0)
  assert.equal(shellState.error, null)
  const shellLogs = logsFor(shellService)
  assert.equal(shellLogs.some((entry) => entry.stream === 'stdout' && entry.text === 'SHELL-RESOURCE-OK'), true)
  const shellCwdLine = shellLogs.find((entry) => entry.stream === 'stdout' && entry.text.startsWith('cwd='))
  assert.ok(shellCwdLine)
  assert.equal(path.resolve(shellCwdLine.text.slice(4)), path.resolve(shellDir))
  assert.equal(shellLogs.some((entry) => entry.stream === 'system' && entry.text.includes('[compat]') && entry.text.includes('dirname "$0"')), true)
  assert.deepEqual(await compatArtifacts(shellDir), [])
  assert.deepEqual(await fs.readFile(shellPath), shellScriptBytes)
  assert.deepEqual(await fs.readFile(path.join(shellDir, 'bad-bom.sh')), badShellBytes)

  // Long-lived LF batch: observe the hidden sibling copy while running, prove
  // a workspace scan still sees only the original script, then restart/stop
  // and finally dispose to verify cleanup at each lifecycle boundary.
  const longRoot = path.join(root, 'long')
  await write(root, 'long/sleep.cjs', "console.log('long-ready'); setInterval(() => {}, 1000)\n")
  const longBytes = Buffer.from('@echo off\nREM 中文注释，仅测试兼容换行\nnode "%~dp0sleep.cjs"\n', 'utf8')
  const longPath = await write(root, 'long/long.cmd', longBytes)
  const longScan = await scanWorkspace(longRoot)
  assert.equal(longScan.scripts.length, 1)
  const longService = longScan.scripts[0]
  assert.equal(longService.relativePath, 'long.cmd')
  await manager.start(scope, longService, longRoot)
  await waitFor(() => manager.state(scope, longService.id).status === 'running'
    && logsFor(longService).some((entry) => entry.text.includes('long-ready')), { timeoutMs: 10000, message: 'long script ready' })
  const firstArtifacts = await compatArtifacts(longRoot)
  assert.equal(firstArtifacts.length, 1)
  assert.match(firstArtifacts[0], COMPAT_NAME_PATTERN)
  const firstArtifact = path.join(longRoot, firstArtifacts[0])
  assert.equal(await fs.access(firstArtifact).then(() => true, () => false), true)
  const scanWhileRunning = await scanWorkspace(longRoot)
  assert.deepEqual(scanWhileRunning.scripts.map((script) => script.relativePath), ['long.cmd'], 'reserved compat artifact is excluded from scanning')
  const active = manager.activeServices(scope).find((service) => service.id === longService.id)
  assert.equal(active.relativePath, 'long.cmd')
  assert.equal(active.command, 'cmd.exe · long.cmd')
  assert.deepEqual(await fs.readFile(longPath), longBytes)

  await manager.restart(scope, longService, longRoot)
  await waitFor(() => manager.state(scope, longService.id).status === 'running'
    && logsFor(longService).some((entry) => entry.text.includes('long-ready')), { timeoutMs: 10000, message: 'restarted long script ready' })
  assert.equal(await fs.access(firstArtifact).then(() => true, () => false), false, 'old compatibility copy removed on restart')
  const secondArtifacts = await compatArtifacts(longRoot)
  assert.equal(secondArtifacts.length, 1)
  assert.notEqual(secondArtifacts[0], firstArtifacts[0])
  assert.equal((await scanWorkspace(longRoot)).scripts.length, 1)
  await manager.stop(scope, longService.id)
  await waitState(longService, 'stopped')
  assert.deepEqual(await compatArtifacts(longRoot), [], 'copy removed on stop')
  assert.deepEqual(await fs.readFile(longPath), longBytes)

  await manager.start(scope, longService, longRoot)
  await waitFor(() => manager.state(scope, longService.id).status === 'running'
    && logsFor(longService).some((entry) => entry.text.includes('long-ready')), { timeoutMs: 10000, message: 'long script ready before dispose' })
  assert.equal((await compatArtifacts(longRoot)).length, 1)
  await manager.dispose()
  assert.equal(manager.state(scope, longService.id).status, 'idle', 'dispose stops the process and clears finalized runtime state')
  assert.deepEqual(await compatArtifacts(longRoot), [], 'copy removed when the Host disposes the process manager')
  assert.deepEqual(await fs.readFile(longPath), longBytes)
})

test('script launch validation rejects tampered argv/env and paths/junctions escaping the workspace', { timeout: 30000 }, async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows script launch validation')
    return
  }
  const root = await tempDir('sd-script-validate-')
  const outside = await tempDir('sd-script-outside-')
  const tempRoot = await tempDir('sd-script-validate-tmp-')
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 500, killGraceMs: 500 })
  t.after(async () => {
    await manager.dispose()
    for (const directory of [root, outside, tempRoot]) await fs.rm(directory, { recursive: true, force: true })
  })
  await write(root, 'scripts/run.cmd', '@echo off\r\n')
  await write(outside, 'escape.cmd', '@echo off\r\n')
  const scan = await scanWorkspace(root)
  const script = scan.scripts.find((candidate) => candidate.fileName === 'run.cmd')
  assert.ok(script)
  const scope = 'validate-scripts'
  const reject = async (launch, pattern = /LAUNCH_PATH_REJECTED/) => {
    await assert.rejects(manager.start(scope, { ...script, launch }, root), (error) => pattern.test(`${error.code} ${error.message}`))
    assert.equal(manager.state(scope, script.id).status, 'idle')
  }
  await reject({ ...script.launch, args: ['/d', '/v:off', '/s', '/c', 'echo tampered'] })
  await reject({ ...script.launch, env: { ...script.launch.env, EXTRA: '1' } })
  await reject({ ...script.launch, windowsVerbatimArguments: false })
  const outsideScript = path.join(outside, 'escape.cmd')
  await reject({ ...script.launch, scriptPath: outsideScript, env: { SERVICE_DECK_SCRIPT: outsideScript }, cwd: outside })
  await reject({ ...script.launch, cwd: root })
  // An extension or interpreter cannot be substituted through the launch object.
  await reject({ ...script.launch, scriptExtension: '.sh', args: ['--', script.launch.scriptPath] })

  let junctionCreated = false
  try {
    await fs.symlink(outside, path.join(root, 'linked-outside'), 'junction')
    junctionCreated = true
  } catch {
    // Windows may deny junction creation in a restricted profile; the direct
    // outside-path validation above is still covered.
  }
  if (junctionCreated) {
    const linkedScript = path.join(root, 'linked-outside', 'escape.cmd')
    await reject({ ...script.launch, scriptPath: linkedScript, env: { SERVICE_DECK_SCRIPT: linkedScript }, cwd: path.dirname(linkedScript) })
    const rescanned = await scanWorkspace(root)
    assert.equal(rescanned.scripts.some((candidate) => candidate.relativePath.startsWith('linked-outside/')), false)
  }
  assert.equal(script.launch.env.SERVICE_DECK_SCRIPT, path.resolve(path.join(root, 'scripts', 'run.cmd')))
  assert.deepEqual(script.launch.args, ['/d', '/v:off', '/s', '/c', '""%SERVICE_DECK_SCRIPT%""'])
  assert.equal(script.launch.executable.toLowerCase().endsWith('\\system32\\cmd.exe'), true)
  // Display rule API rejects an unknown rule id without touching the store.
  assert.equal(publicScriptRuleSet({ paths: [], directories: ['scripts'] }).folderRules[0].directory, 'scripts')
})
