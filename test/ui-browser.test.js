import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPreviewDependencies, runPreviewSuite } from './preview/harness.mjs'

test('real client.js React view renders in a host-like browser with a floating composer', { timeout: 180000 }, async (t) => {
  const dependencies = await loadPreviewDependencies()
  if (!dependencies) {
    t.skip('temporary playwright-core/react UMD dependencies or local Chrome are unavailable; see README UI preview setup')
    return
  }
  const report = await runPreviewSuite(dependencies)
  assert.ok(report.screenshots.length >= 30)
  assert.ok(report.checks.length >= 60)
  assert.ok(report.screenshots.every((file) => file.endsWith('.png')))
  assert.ok(report.checks.every((check) => check.viewAreaScrollHeight === check.viewAreaClientHeight))
})
