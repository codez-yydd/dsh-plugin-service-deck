import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeTempDirectory, makeWorkspace, waitFor } from './helpers.js'
import { ServiceProcessManager, buildChildEnvironment } from '../lib/process-manager.js'

const COLOR_SCRIPT = `
  const { styleText } = require('node:util')
  console.log('COLOR_ENV ' + JSON.stringify({
    force: Object.prototype.hasOwnProperty.call(process.env, 'FORCE_COLOR') ? process.env.FORCE_COLOR : null,
    noColor: Object.prototype.hasOwnProperty.call(process.env, 'NO_COLOR'),
    clicolorForce: Object.prototype.hasOwnProperty.call(process.env, 'CLICOLOR_FORCE') ? process.env.CLICOLOR_FORCE : null,
  }))
  console.log('COLOR_READY ' + styleText('green', 'GREEN_TEXT'))
`

function nodeService(root, id) {
  return {
    id,
    name: id,
    group: 'node',
    groupLabel: 'Node.js',
    technology: 'Node.js',
    relativePath: 'svc',
    description: 'color environment test',
    command: 'node color.cjs',
    missingTools: [],
    hints: [],
    launch: { kind: 'spawn', executable: 'node', args: ['color.cjs'], cwd: path.join(root, 'svc') },
  }
}

function parentEnvironment(overrides = {}) {
  const env = { ...process.env }
  for (const name of ['FORCE_COLOR', 'NO_COLOR', 'CLICOLOR', 'CLICOLOR_FORCE', 'NODE_DISABLE_COLORS']) delete env[name]
  env.TERM = 'xterm-256color'
  return { ...env, ...overrides }
}

async function runColorProcess(t, env) {
  const tempRoot = await makeTempDirectory('color-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const made = await makeWorkspace({ 'svc/color.cjs': COLOR_SCRIPT }, 'color-')
  t.after(() => made.cleanup())
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 400, killGraceMs: 400, env })
  t.after(() => manager.dispose())
  const service = nodeService(made.root, 'svc-color')
  await manager.start('color-scope', service, made.root)
  await waitFor(() => {
    const state = manager.state('color-scope', service.id)
    const logs = manager.logs('color-scope', service.id, { epoch: state.logEpoch }).logs.entries
    return state.status === 'exited' && logs.some((entry) => entry.text.includes('GREEN_TEXT'))
  }, { timeoutMs: 8000, message: 'the real color child did not exit with output' })
  const state = manager.state('color-scope', service.id)
  const entries = manager.logs('color-scope', service.id, { epoch: state.logEpoch }).logs.entries
  return { entries, text: entries.map((entry) => entry.text).join('\n') }
}

test('by default, a real piped child receives color encouragement and its ANSI is preserved', { timeout: 20000 }, async (t) => {
  const { text } = await runColorProcess(t, parentEnvironment())
  assert.match(text, /"force":"1"/)
  assert.match(text, /"clicolorForce":"1"/)
  assert.match(text, /"noColor":false/)
  assert.match(text, /\u001b\[32mGREEN_TEXT\u001b\[39m/)
})

test('an explicit NO_COLOR parent preference is respected by a real child', { timeout: 20000 }, async (t) => {
  const { text } = await runColorProcess(t, parentEnvironment({ NO_COLOR: '1' }))
  assert.match(text, /"noColor":true/)
  assert.match(text, /"force":null/)
  assert.ok(!text.includes('\u001b['), 'NO_COLOR should leave real child output uncolored')
  assert.match(text, /COLOR_READY GREEN_TEXT/)
})

test('an explicit FORCE_COLOR=0 parent preference is respected by a real child', { timeout: 20000 }, async (t) => {
  const { text } = await runColorProcess(t, parentEnvironment({ FORCE_COLOR: '0' }))
  assert.match(text, /"force":"0"/)
  assert.ok(!text.includes('\u001b['), 'FORCE_COLOR=0 should leave real child output uncolored')
  assert.match(text, /COLOR_READY GREEN_TEXT/)
})

test('color environment construction preserves explicit preferences and only fills absent ones', () => {
  const colored = buildChildEnvironment({ PATH: '/bin', TERM: 'xterm-256color' })
  assert.equal(colored.FORCE_COLOR, '1')
  assert.equal(colored.CLICOLOR_FORCE, '1')
  assert.equal('NO_COLOR' in colored, false)

  const disabledByNoColor = buildChildEnvironment({ NO_COLOR: '' })
  assert.equal('FORCE_COLOR' in disabledByNoColor, false)
  assert.equal('CLICOLOR_FORCE' in disabledByNoColor, false)
  assert.equal(disabledByNoColor.NO_COLOR, '')

  const explicitlyDisabled = buildChildEnvironment({ FORCE_COLOR: '0', CLICOLOR: '0' })
  assert.equal(explicitlyDisabled.FORCE_COLOR, '0')
  assert.equal('CLICOLOR_FORCE' in explicitlyDisabled, false)

  const explicitlyRich = buildChildEnvironment({ FORCE_COLOR: '3' })
  assert.equal(explicitlyRich.FORCE_COLOR, '3')
  assert.equal(buildChildEnvironment({ TERM: 'dumb' }).TERM, 'dumb')
  assert.equal('FORCE_COLOR' in buildChildEnvironment({ TERM: 'dumb' }), false)
  assert.equal('FORCE_COLOR' in buildChildEnvironment({ NODE_DISABLE_COLORS: '1' }), false)
})
