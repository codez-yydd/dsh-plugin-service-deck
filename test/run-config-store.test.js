import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { RunConfigStore, RUN_CONFIG_FILE } from '../lib/run-config-store.js'
import { makeTempDirectory } from './helpers.js'

function clone(id, name = id) {
  return {
    id,
    sourceId: 'svc-source',
    name,
    profiles: [],
    jvmOptions: [],
    programArgs: [],
    env: [],
    sourceSnapshot: { name: 'Main', group: 'java', relativePath: 'app' },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

test('the private store writes atomically with restrictive permissions and reloads through a new instance', { skip: process.platform === 'win32' }, async (t) => {
  const root = await makeTempDirectory('run-config-store-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const directory = path.join(root, 'private-data')
  await assert.rejects(fs.access(directory))
  const store = new RunConfigStore({ directory })
  await store.load()
  await assert.rejects(fs.access(directory), 'loading an empty store must not create the directory')

  await Promise.all([
    store.mutate('ws-a', (draft) => { draft.clones['cfg-a'] = clone('cfg-a', 'Alpha') }),
    store.mutate('ws-a', (draft) => { draft.clones['cfg-b'] = clone('cfg-b', 'Beta') }),
  ])
  const file = path.join(directory, RUN_CONFIG_FILE)
  const directoryMode = (await fs.stat(directory)).mode & 0o777
  const fileMode = (await fs.stat(file)).mode & 0o777
  assert.equal(directoryMode, 0o700)
  assert.equal(fileMode, 0o600)
  assert.deepEqual((await fs.readdir(directory)).sort(), [RUN_CONFIG_FILE])
  const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
  assert.deepEqual(Object.keys(parsed.workspaces['ws-a'].clones).sort(), ['cfg-a', 'cfg-b'])

  const otherWorkspace = await store.mutate('ws-b', (draft) => {
    draft.clones['cfg-b-only'] = clone('cfg-b-only', 'Other module')
    return 'saved'
  })
  assert.equal(otherWorkspace, 'saved')
  assert.deepEqual(Object.keys((await store.workspace('ws-a')).clones).sort(), ['cfg-a', 'cfg-b'])
  assert.deepEqual(Object.keys((await store.workspace('ws-b')).clones), ['cfg-b-only'])

  const reloaded = new RunConfigStore({ directory })
  assert.deepEqual(Object.keys((await reloaded.workspace('ws-a')).clones).sort(), ['cfg-a', 'cfg-b'])
  assert.equal((await reloaded.workspace('ws-a')).clones['cfg-b'].name, 'Beta')

  const before = await fs.readFile(file, 'utf8')
  await assert.rejects(store.mutate('ws-a', () => { throw new Error('abort write') }), /abort write/)
  assert.equal(await fs.readFile(file, 'utf8'), before)
  assert.deepEqual(Object.keys((await store.workspace('ws-a')).clones).sort(), ['cfg-a', 'cfg-b'])
})

test('a malformed private store file is rejected instead of being partially trusted', async (t) => {
  const root = await makeTempDirectory('run-config-corrupt-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.writeFile(path.join(root, RUN_CONFIG_FILE), '{not json', { mode: 0o600 })
  await assert.rejects(new RunConfigStore({ directory: root }).load(), (error) => error.code === 'CONFIG_STORE_CORRUPT')

  await fs.writeFile(path.join(root, RUN_CONFIG_FILE), JSON.stringify({
    version: 1,
    workspaces: { 'ws-a': { defaults: {}, clones: { 'cfg-a': { id: 'cfg-b', name: 'bad' } } } },
  }), { mode: 0o600 })
  await assert.rejects(new RunConfigStore({ directory: root }).load(), (error) => error.code === 'CONFIG_STORE_CORRUPT')
})
