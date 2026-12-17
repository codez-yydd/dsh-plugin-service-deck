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

test('sidebar language groups merge Java tooling, pair JavaScript/TypeScript, and split .NET only from authoritative language evidence', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  const services = [
    { id: 'boot-maven', group: 'spring-boot-maven', technology: 'Spring Boot', description: 'Spring Boot · Maven' },
    { id: 'boot-gradle', group: 'spring-boot-gradle', technology: 'Spring Boot', description: 'Spring Boot · Gradle' },
    { id: 'java-maven', group: 'java-maven', technology: 'Java', description: 'Java · Maven exec' },
    { id: 'java-gradle', group: 'java-gradle', technology: 'Java', description: 'Java · Gradle application' },
    { id: 'plain-java', group: 'java', technology: 'Java', description: 'Java · compile and run' },
    { id: 'node', group: 'node', groupLabel: 'Node.js', technology: 'Node.js', description: 'Node.js · scripts.dev' },
    { id: 'python', group: 'python', technology: 'FastAPI' },
    { id: 'go', group: 'go', technology: 'Go' },
    { id: 'rust', group: 'rust', technology: 'Rust' },
    { id: 'php', group: 'php', technology: 'Laravel' },
    { id: 'ruby', group: 'ruby', technology: 'Rails' },
    {
      id: 'csharp',
      group: 'dotnet',
      groupLabel: '.NET',
      technology: '.NET',
      description: 'C# · ASP.NET Core',
      name: 'fsharp-visual-basic',
      relativePath: 'tools/Visual Basic FSharp/fsharp',
    },
    { id: 'fsharp', group: 'dotnet', technology: '.NET', description: 'F# · .NET executable' },
    { id: 'vbnet', group: 'dotnet', technology: '.NET', description: 'VB.NET · ASP.NET Core' },
    { id: 'dotnet-legacy', group: 'dotnet', groupLabel: '.NET', technology: '.NET' },
    { id: 'elixir', group: 'elixir', groupLabel: 'Elixir', technology: 'Mix' },
    { id: 'mystery', group: '' },
  ]
  const groups = helpers.groupServices(services)
  assert.deepEqual(JSON.parse(JSON.stringify(groups.map((group) => [
    group.key, group.icons, group.services.map((service) => service.id),
  ]))), [
    ['java', ['java'], ['boot-maven', 'boot-gradle', 'java-maven', 'java-gradle', 'plain-java']],
    ['node', ['javascript', 'typescript'], ['node']],
    ['python', ['python'], ['python']],
    ['go', ['go'], ['go']],
    ['rust', ['rust'], ['rust']],
    ['php', ['php'], ['php']],
    ['ruby', ['ruby'], ['ruby']],
    ['csharp', ['csharp'], ['csharp']],
    ['fsharp', ['fsharp'], ['fsharp']],
    ['vbnet', ['vbnet'], ['vbnet']],
    ['dotnet', ['dotnet'], ['dotnet-legacy']],
    ['group:elixir', [], ['elixir']],
    ['group:', [], ['mystery']],
  ])
  assert.equal(helpers.dotnetLanguage(services[11]), 'csharp', 'names and paths that mention F# or Visual Basic must not override the C# description prefix')
  assert.equal(helpers.dotnetLanguage({ projectLanguage: 'F#', description: 'C# · ASP.NET Core' }), 'fsharp')
  assert.equal(helpers.dotnetLanguage({ description: '  VB.NET · .NET executable' }), 'vbnet')
  assert.equal(helpers.dotnetLanguage({ description: 'Helper for F# · internal tooling' }), 'dotnet')
  assert.equal(helpers.dotnetLanguage({ technology: 'F#', name: 'fsharp', relativePath: 'Visual Basic' }), 'dotnet')
  assert.equal(helpers.dotnetLanguage({}), 'dotnet')

  const zh = (key) => helpers.dictionaries.zh[key] ?? key
  const en = (key) => helpers.dictionaries.en[key] ?? key
  assert.equal(helpers.languageGroupLabel(zh, groups[1]), 'JavaScript / TypeScript')
  assert.equal(helpers.languageGroupLabel(en, groups[10]), '.NET')
  assert.equal(helpers.languageGroupLabel(zh, groups[12]), '其他')
  assert.equal(helpers.languageGroupLabel(en, groups[12]), 'Other')
  for (const language of ['zh', 'en']) {
    for (const key of [
      'language.java', 'language.node', 'language.python', 'language.go', 'language.rust',
      'language.php', 'language.ruby', 'language.csharp', 'language.fsharp', 'language.vbnet',
      'language.dotnet', 'language.other', 'groupCount', 'groupServices',
    ]) {
      assert.equal(typeof helpers.dictionaries[language][key], 'string', `${language} ${key}`)
    }
  }

  assert.equal(helpers.serviceSecondary(services[0]), 'Spring Boot · Maven')
  assert.equal(helpers.serviceSecondary(services[1]), 'Spring Boot · Gradle')
  assert.equal(helpers.serviceSecondary(services[2]), 'Maven')
  assert.equal(helpers.serviceSecondary(services[3]), 'Gradle')
  assert.equal(helpers.serviceSecondary(services[4]), 'javac')
  assert.equal(helpers.serviceSecondary(services[5]), 'Node.js')
  assert.equal(helpers.serviceSecondary(services[6]), 'FastAPI')
  assert.equal(helpers.serviceSecondary(services[7]), '')
  assert.equal(helpers.serviceSecondary(services[9]), 'Laravel')
  assert.equal(helpers.serviceSecondary(services[10]), 'Rails')
  assert.equal(helpers.serviceSecondary(services[11]), 'ASP.NET Core')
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

test('incremental log cache parses only new suffixes, preserves retained ANSI state across hundreds of lines, and drops evicted or old-owner rows', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  const entries = [
    { seq: 1, stream: 'stdout', text: '\u001b[31mred-start' },
    { seq: 2, stream: 'stderr', text: 'plain-stderr' },
    { seq: 3, stream: 'system', text: '\u001b[32msystem-only' },
    { seq: 4, stream: 'stdout', text: 'still-red-from-one' },
    { seq: 5, stream: 'stdout', text: '\u001b[0mplain-after-reset' },
    { seq: 6, stream: 'stderr', text: '\u001b[1mstderr-owned-state' },
    { seq: 7, stream: 'stderr', text: 'still-bold-stderr' },
  ]
  const built = helpers.buildLogParts(entries)
  const cache = helpers.createLogRowCache()
  const first = helpers.syncLogRowCache(cache, entries, 'svc-a|0|0')
  assert.equal(first.length, entries.length)
  for (let index = 0; index < entries.length; index += 1) {
    assert.equal(first[index].entry, entries[index])
    assert.deepEqual(first[index].parts, built[index].parts)
  }
  // A suffix append reuses every retained row object and continues the
  // per-stream ANSI state without reparsing the history.
  entries.push({ seq: 8, stream: 'stdout', text: 'plain-stdout-after-reset' })
  entries.push({ seq: 9, stream: 'stderr', text: 'still-bold-stderr-2' })
  const appended = helpers.syncLogRowCache(cache, entries, 'svc-a|0|0')
  for (let index = 0; index < first.length; index += 1) assert.equal(appended[index], first[index])
  assert.equal(appended[7].parts[0].style, undefined)
  assert.equal(appended[8].parts[0].style.fontWeight, 650)
  assert.equal(cache.rows.size, entries.length)

  // Hundreds of retained plain lines must not reset stream state.
  const bulk = [{ seq: 10, stream: 'stdout', text: '\u001b[36mcyan-across-hundreds' }]
  for (let seq = 11; seq <= 350; seq += 1) bulk.push({ seq, stream: 'stdout', text: `plain-${seq}` })
  const withBulk = entries.concat(bulk)
  helpers.syncLogRowCache(cache, withBulk, 'svc-a|0|0')
  assert.equal(cache.rows.get(350).parts[0].style.color, 'var(--sd-ansi-cyan)')
  // Prefix eviction keeps the still-retained parsed objects and keeps using
  // the stream state established before the evicted prefix.
  const retained = withBulk.slice(120)
  const evicted = helpers.syncLogRowCache(cache, retained, 'svc-a|0|0')
  assert.equal(evicted[0].entry.seq, 121)
  assert.equal(evicted[0].parts[0].style.color, 'var(--sd-ansi-cyan)')
  assert.equal(cache.rows.size, retained.length)
  assert.equal(cache.rows.has(1), false)
  retained.push({ seq: 351, stream: 'stdout', text: 'still-cyan-after-eviction' })
  const afterEviction = helpers.syncLogRowCache(cache, retained, 'svc-a|0|0')
  assert.equal(afterEviction[afterEviction.length - 1].parts[0].style.color, 'var(--sd-ansi-cyan)')
  assert.equal(cache.rows.size, retained.length)

  // Clear resets streams even when the same key later receives higher seqs.
  const cleared = helpers.syncLogRowCache(cache, [], 'svc-a|0|0')
  assert.equal(cleared.length, 0)
  assert.equal(cache.rows.size, 0)
  assert.equal(cache.states.stdout.fg, null)
  assert.equal(cache.states.stderr.bold, false)
  const restarted = helpers.syncLogRowCache(cache, [{ seq: 1001, stream: 'stdout', text: 'fresh-no-style' }], 'svc-a|0|0')
  assert.equal(restarted[0].parts[0].style, undefined)

  // A new owner/reset key releases all rows and states for the old owner.
  helpers.syncLogRowCache(cache, withBulk, 'svc-b|1|1')
  assert.equal(cache.key, 'svc-b|1|1')
  assert.equal(cache.rows.size, withBulk.length)
  const owner = helpers.syncLogRowCache(cache, [
    { seq: 1, stream: 'stdout', text: '\u001b[31mowner-b-red' },
  ], 'svc-b|1|1')
  assert.equal(owner.length, 1)
  assert.equal(owner[0].parts[0].style.color, 'var(--sd-ansi-red)')
  helpers.resetLogRowCache(cache, 'svc-c|2|2')
  assert.equal(cache.rows.size, 0)
  assert.equal(cache.lastSeq, null)
})

test('incremental log cache resets both ANSI streams at sequence gaps while preserving cached rows and continuous prefix-eviction state', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  const cache = helpers.createLogRowCache()
  const key = 'svc-gap|1|0'
  const initial = [
    { seq: 1, stream: 'stdout', text: '\u001b[31mred-before-gap' },
    { seq: 2, stream: 'stderr', text: '\u001b[1mbold-before-gap' },
  ]
  const before = helpers.syncLogRowCache(cache, initial, key)
  assert.equal(before[0].parts[0].style.color, 'var(--sd-ansi-red)')
  assert.equal(before[1].parts[0].style.fontWeight, 650)

  // The observation jumps from seq 2 to seq 10/11: lines in between may have
  // contained an SGR reset, so new stdout/stderr text must start unstyled.
  // The retained rows before the gap keep their parsed styles/identity.
  const gap = [
    ...initial,
    { seq: 10, stream: 'stdout', text: 'plain-stdout-after-gap' },
    { seq: 11, stream: 'stderr', text: 'plain-stderr-after-gap' },
  ]
  const afterGap = helpers.syncLogRowCache(cache, gap, key)
  assert.equal(afterGap[0], before[0])
  assert.equal(afterGap[1], before[1])
  assert.equal(afterGap[0].parts[0].style.color, 'var(--sd-ansi-red)')
  assert.equal(afterGap[1].parts[0].style.fontWeight, 650)
  assert.equal(afterGap[2].parts[0].style, undefined)
  assert.equal(afterGap[3].parts[0].style, undefined)
  assert.equal(cache.states.stdout.fg, null)
  assert.equal(cache.states.stderr.bold, false)

  // A new suffix after the gap establishes fresh state; subsequent continuous
  // lines inherit it. Later prefix eviction (no seq jump) keeps that state.
  const continued = [
    ...gap,
    { seq: 12, stream: 'stdout', text: '\u001b[36mcyan-after-gap' },
    { seq: 13, stream: 'stdout', text: 'cyan-continuation' },
  ]
  const afterContinue = helpers.syncLogRowCache(cache, continued, key)
  assert.equal(afterContinue[0], before[0])
  assert.equal(afterContinue[4].parts[0].style.color, 'var(--sd-ansi-cyan)')
  assert.equal(afterContinue[5].parts[0].style.color, 'var(--sd-ansi-cyan)')
  const evicted = continued.slice(2)
  const afterEvict = helpers.syncLogRowCache(cache, evicted, key)
  assert.equal(afterEvict[0].entry.seq, 10)
  assert.equal(afterEvict.at(-1).parts[0].style.color, 'var(--sd-ansi-cyan)')
  const appended = [...evicted, { seq: 14, stream: 'stdout', text: 'still-cyan-after-evict' }]
  const afterAppend = helpers.syncLogRowCache(cache, appended, key)
  assert.equal(afterAppend.at(-1).parts[0].style.color, 'var(--sd-ansi-cyan)')
  assert.equal(cache.rows.has(2), false, 'evicted prefix rows are released')
  assert.equal(cache.rows.size, appended.length)

  // An interior jump within one snapshot also resets the state at that row.
  const interiorKey = 'svc-interior|1|0'
  const interior = helpers.syncLogRowCache(cache, [
    { seq: 100, stream: 'stdout', text: '\u001b[31mred' },
    { seq: 102, stream: 'stdout', text: 'after-missing-101' },
  ], interiorKey)
  assert.equal(interior[0].parts[0].style.color, 'var(--sd-ansi-red)')
  assert.equal(interior[1].parts[0].style, undefined)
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

test('script directory tree counts real relative folders, puts root scripts in the workspace-root group, and traverses only expanded dirs', async () => {
  const { plugin } = await loadClient()
  const helpers = plugin.__test
  const scripts = [
    { id: 'matrix-run-bat', fileName: 'run.bat', relativePath: 'projA/scripts/run.bat', script: { directory: 'projA/scripts' } },
    { id: 'matrix-run-sh', fileName: 'run.sh', relativePath: 'projA/scripts/run.sh', script: { directory: 'projA/scripts' } },
    { id: 'matrix-deploy', fileName: 'deploy.sh', relativePath: 'projA/scripts/deploy/deploy.sh', script: { directory: 'projA/scripts/deploy' } },
    { id: 'server-run-bat', fileName: 'run.bat', relativePath: 'projB/scripts/run.bat', script: { directory: 'projB/scripts' } },
    { id: 'root-run-sh', fileName: 'run.sh', relativePath: 'run.sh', script: { directory: '.' } },
  ]
  const plain = (value) => JSON.parse(JSON.stringify(value))
  const tree = plain(helpers.buildScriptDirectoryTree(scripts))
  assert.deepEqual(tree.children.map((node) => [node.kind, node.key, node.count, node.isWorkspaceRoot || false]), [
    ['dir', 'projA', 3, false],
    ['dir', 'projB', 1, false],
    ['dir', '.', 1, true],
  ])
  const projA = tree.children[0]
  const scriptsDir = projA.children[0]
  assert.equal(scriptsDir.name, 'scripts')
  assert.deepEqual(scriptsDir.children.map((node) => node.kind === 'dir' ? [node.kind, node.name, node.count] : [node.kind, node.name]), [
    ['dir', 'deploy', 1],
    ['script', 'run.bat'],
    ['script', 'run.sh'],
  ])
  assert.equal(scriptsDir.children[0].children[0].name, 'deploy.sh')
  assert.equal(scriptsDir.children[0].children[0].relativePath, 'projA/scripts/deploy/deploy.sh')
  assert.equal(tree.children[2].name, null)
  assert.equal(tree.children[2].children[0].relativePath, 'run.sh')
  assert.deepEqual(plain(helpers.scriptDirectoryAncestorKeys('projA/scripts/deploy')), ['projA', 'projA/scripts', 'projA/scripts/deploy'])
  assert.deepEqual(plain(helpers.scriptDirectoryAncestorKeys('.')), ['.'])

  assert.deepEqual(plain(helpers.visibleScriptIdsFromTree(tree, () => false)), [])
  const openAll = new Set(['projA', 'projA/scripts', 'projA/scripts/deploy', 'projB', 'projB/scripts', '.'])
  assert.deepEqual(plain(helpers.visibleScriptIdsFromTree(tree, (node) => openAll.has(node.key))), [
    'matrix-deploy', 'matrix-run-bat', 'matrix-run-sh', 'server-run-bat', 'root-run-sh',
  ])
  const openWithoutDeploy = new Set([...openAll].filter((key) => key !== 'projA/scripts/deploy'))
  assert.deepEqual(plain(helpers.visibleScriptIdsFromTree(tree, (node) => openWithoutDeploy.has(node.key))), [
    'matrix-run-bat', 'matrix-run-sh', 'server-run-bat', 'root-run-sh',
  ])
  const openWithoutProject = new Set(['projB', 'projB/scripts', '.'])
  assert.deepEqual(plain(helpers.visibleScriptIdsFromTree(tree, (node) => openWithoutProject.has(node.key))), [
    'server-run-bat', 'root-run-sh',
  ])
})
