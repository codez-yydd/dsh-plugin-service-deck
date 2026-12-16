import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import path from 'node:path'
import { testRoot } from './helpers.js'

async function loadClient() {
  const source = await fs.readFile(path.join(testRoot, 'client.js'), 'utf8')
  let loaded
  const context = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          loaded = definition
        },
      },
    },
  }
  vm.runInNewContext(source, context, { filename: 'client.js' })
  assert.ok(loaded)
  const fakeReact = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    useEffect() {},
    useId() { return 'test' },
    useRef(value) { return { current: value } },
    useState(value) { return [typeof value === 'function' ? value() : value, () => {}] },
  }
  const plugin = loaded.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected import: ' + name)
  })
  return { loaded, plugin }
}

test('browser entry is loaded under the package id and returns a native slot plugin', async () => {
  const { loaded, plugin } = await loadClient()
  assert.equal(loaded.id, 'dsh-plugin-service-deck')
  assert.deepEqual(JSON.parse(JSON.stringify(plugin.inject)), ['slots', 'locale'])
  assert.equal(typeof plugin.apply, 'function')
  assert.equal(typeof plugin.meta, 'function')
  assert.deepEqual(JSON.parse(JSON.stringify(plugin.meta())), { stylesheets: {} })
})

test('apply registers one native conversation.view tab at order 20 and nothing in the header actions menu', async () => {
  const { plugin } = await loadClient()
  const localeDictionaries = {}
  let currentLocale = 'zh'
  const injections = []
  const registrations = []
  const effects = []
  const ctx = {
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return dispose
    },
    locale: {
      register(namespace, dictionaries) {
        localeDictionaries[namespace] = dictionaries
        return () => {}
      },
      bind(namespace) {
        return (key) => localeDictionaries[namespace]?.[currentLocale]?.[key] ?? key
      },
      getSnapshot() { return { active: currentLocale } },
      subscribe() { return () => {} },
    },
    slots: {
      inject(key, callback) { injections.push({ key, callback }) },
      register(options, component) {
        const entry = { options, component, active: true }
        registrations.push(entry)
        return () => { entry.active = false }
      },
    },
  }
  plugin.apply(ctx)

  assert.equal(effects.length, 1)
  assert.equal(effects[0].label, 'service-deck: dictionaries')
  assert.deepEqual(Object.keys(localeDictionaries), ['serviceDeck'])
  assert.equal(localeDictionaries.serviceDeck.zh.viewLabel, '服务')
  assert.equal(localeDictionaries.serviceDeck.en.viewLabel, 'Services')

  assert.deepEqual(injections.map((entry) => entry.key), ['conversation.view'])
  for (const injection of injections) injection.callback()
  assert.equal(registrations.length, 1)
  const { options, component, active } = registrations[0]
  assert.equal(active, true)
  assert.deepEqual({ ...options, label: undefined }, {
    name: 'conversation.view',
    id: 'service-deck',
    order: 20,
    locale: 'serviceDeck',
    label: undefined,
  })
  assert.equal(typeof component, 'function')
  assert.equal(options.label(), '服务')
  currentLocale = 'en'
  assert.equal(options.label(), 'Services')
  assert.equal(injections.some((entry) => entry.key.includes('header') || entry.key.includes('views.actions')), false)
})

test('client helpers preserve grouping, status tones, width bounds, and localization fallbacks', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  assert.equal(helpers.VIEW_ID, 'service-deck')
  assert.equal(helpers.VIEW_ORDER, 20)
  assert.equal(helpers.API_PATH, 'api/serviceDeck')
  assert.equal(typeof helpers.ServiceDeckView, 'function')
  assert.equal(helpers.clampWidth(10), 190)
  assert.equal(helpers.clampWidth(1000), 560)
  assert.equal(helpers.clampWidth(Number.NaN), 292)
  assert.equal(helpers.activeState({ status: 'running' }), true)
  assert.equal(helpers.activeState({ status: 'exited' }), false)
  assert.equal(helpers.stateTone({ status: 'running' }), 'success')
  assert.equal(helpers.stateTone({ status: 'starting' }), 'warn')
  assert.equal(helpers.stateTone({ status: 'exited', exitCode: 2 }), 'error')
  assert.equal(helpers.stateTone({ status: 'exited', exitCode: 0 }), 'idle')
  assert.equal(helpers.stateTone({ status: 'stopped' }), 'idle')

  const groups = helpers.groupServices([
    { group: 'java', groupLabel: 'Java', id: '1' },
    { group: 'node', groupLabel: 'Node.js', id: '2' },
    { group: 'java', groupLabel: 'Java', id: '3' },
  ])
  assert.deepEqual(JSON.parse(JSON.stringify(groups.map((group) => [group.key, group.services.map((service) => service.id)]))), [
    ['java', ['1', '3']],
    ['node', ['2']],
  ])

  const zh = (key) => helpers.dictionaries.zh[key] ?? key
  assert.equal(helpers.stateLabel(zh, { status: 'running' }), '运行中')
  assert.equal(helpers.stateLabel(zh, { status: 'idle' }), '未运行')
  assert.equal(helpers.stateLabel(zh, { status: 'exited', exitCode: 7 }), '已退出 (7)')
  assert.equal(helpers.stateLabel(zh, { status: 'starting', phase: 'compile' }), '编译中')
  assert.equal(helpers.errorText(zh, { code: 'SERVICE_NOT_FOUND' }), '该服务已不在工作区中，请刷新列表。')
  assert.equal(helpers.errorText(zh, { code: 'MISSING_TOOL', details: { missingTools: ['go'] } }), '缺少工具：go')
  assert.equal(helpers.errorText(zh, { code: 'UNLISTED', message: 'backend said no' }), 'backend said no')
  for (const language of ['zh', 'en']) {
    for (const hint of Object.values(helpers.hintKeys)) {
      assert.equal(typeof helpers.dictionaries[language][hint], 'string', `${language} ${hint}`)
    }
  }
})
