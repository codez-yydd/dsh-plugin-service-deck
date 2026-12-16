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
    useMemo(factory) { return factory() },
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

test('ANSI log parsing is stateful per stream, strips unsafe controls, and keeps the visible text', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  const first = helpers.parseAnsiSegments('\u001b[31mred\u001b[0m plain', helpers.createAnsiState())
  assert.equal(first.segments.map((segment) => segment.text).join(''), 'red plain')
  assert.equal(first.segments[0].style.color, 'var(--sd-ansi-red)')
  assert.equal(first.segments[1].style, null)
  assert.equal(first.state.fg, null)

  const bright = helpers.parseAnsiSegments('\u001b[1;92mbright\u001b[0m', helpers.createAnsiState())
  assert.equal(bright.segments[0].style.color, 'var(--sd-ansi-bright-green)')
  assert.equal(bright.segments[0].style.fontWeight, 650)
  assert.equal(helpers.parseAnsiSegments('\u001b[0mx', { ...helpers.createAnsiState(), fg: 'red' }).segments[0].style, null)
  assert.equal(helpers.parseAnsiSegments('\u001b[38;5;196mextended\u001b[0m', helpers.createAnsiState()).segments[0].style, null)
  assert.equal(helpers.sanitizeLogFragment('\u001b]0;title\u0007safe\u0000\u001b[2K'), 'safe')

  const rows = helpers.buildLogParts([
    { seq: 1, stream: 'stdout', text: '\u001b[31mred-start' },
    { seq: 2, stream: 'stderr', text: 'plain-stderr' },
    { seq: 3, stream: 'stdout', text: 'still-red' },
    { seq: 4, stream: 'system', text: '\u001b[32msystem-must-not-inherit' },
  ])
  assert.equal(rows[0].parts[0].style.color, 'var(--sd-ansi-red)')
  assert.equal(rows[1].parts[0].style, undefined)
  assert.equal(rows[2].parts[0].style.color, 'var(--sd-ansi-red)')
  assert.equal(rows[3].parts[0].style, undefined)
  assert.equal(rows[3].parts[0].text, 'system-must-not-inherit')
})

test('plain Spring Boot and Maven lines get timestamp, thread, level, logger, and stack styling without changing text', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  const line = '04:03:51.495 [restartedMain] DEBUG c.s.t.f.c.Mapper - SELECT id FROM orders WHERE id = ?'
  const parts = helpers.plainLogParts(line)
  assert.equal(parts.map((part) => part.text).join(''), line)
  const find = (className) => parts.find((part) => part.className.split(' ').includes(className))
  assert.equal(find('sd-log-time').text, '04:03:51.495')
  assert.equal(find('sd-log-thread').text, '[restartedMain]')
  assert.equal(find('sd-log-level-debug').text, 'DEBUG')
  assert.equal(find('sd-log-logger').text, 'c.s.t.f.c.Mapper')
  for (const level of ['INFO', 'WARN', 'ERROR']) {
    const lineParts = helpers.plainLogParts(`04:03:51.495 [main] ${level} c.e.Service - message`)
    assert.equal(lineParts.find((part) => part.className.split(' ').includes('sd-log-level-' + level.toLowerCase())).text, level)
  }
  assert.equal(helpers.plainLogParts('java.lang.IllegalStateException: boom')[0].className, 'sd-log-stack')
  assert.equal(helpers.plainLogParts('    at c.e.OrderService.run(OrderService.java:42)')[0].className, 'sd-log-stack')
  const maven = helpers.plainLogParts('[INFO] BUILD SUCCESS')
  assert.equal(maven[0].text, '[INFO]')
  assert.ok(maven[0].className.includes('sd-log-level-info'))
})
