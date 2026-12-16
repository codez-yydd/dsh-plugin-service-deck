import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { temporaryRoot, testRoot } from '../helpers.js'
import { buildPreviewModel } from './model.mjs'

export const previewRoot = path.join(temporaryRoot, 'ui-preview')
export const screenshotRoot = path.join(previewRoot, 'screenshots')
const dependenciesRoot = process.env.DSH_UI_PREVIEW_DEPS || path.join(temporaryRoot, 'ui-preview-deps')

export async function loadPreviewDependencies() {
  try {
    const require = createRequire(path.join(dependenciesRoot, 'package.json'))
    const playwright = require('playwright-core')
    const reactPackage = require.resolve('react/package.json')
    const reactDomPackage = require.resolve('react-dom/package.json')
    const reactUmd = path.join(path.dirname(reactPackage), 'umd', 'react.development.js')
    const reactDomUmd = path.join(path.dirname(reactDomPackage), 'umd', 'react-dom.development.js')
    await fs.access(reactUmd)
    await fs.access(reactDomUmd)
    const chromeCandidates = [
      process.env.DSH_UI_PREVIEW_CHROME,
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ].filter(Boolean)
    let chrome = null
    for (const candidate of chromeCandidates) {
      try {
        await fs.access(candidate)
        chrome = candidate
        break
      } catch {
        // Try the next known Chrome installation.
      }
    }
    if (!chrome) return null
    return { playwright, reactUmd, reactDomUmd, chrome, dependenciesRoot }
  } catch {
    return null
  }
}

function hostTokens(theme) {
  if (theme === 'light') {
    return `
      --dsw-alias-bg-base: #ffffff;
      --dsw-alias-bg-layer-1: #f5f6f8;
      --dsw-alias-bg-layer-2: #ebeef3;
      --dsw-alias-border-l1: #d4d8e0;
      --dsw-alias-border-l2: #bcc4d0;
      --dsw-alias-label-primary: #1c2430;
      --dsw-alias-label-secondary: #5c6573;
      --dsw-alias-brand-primary: #245fcf;
      --dsw-alias-state-error-primary: #c32b35;
      --dsw-alias-state-success-primary: #19733f;
      --dsw-alias-state-warn-primary: #9b5b00;
      --dsw-alias-state-idle-primary: #6b7280;
    `
  }
  return `
    --dsw-alias-bg-base: #16161a;
    --dsw-alias-bg-layer-1: #1d1e24;
    --dsw-alias-bg-layer-2: #282a33;
    --dsw-alias-border-l1: #343640;
    --dsw-alias-border-l2: #494c59;
    --dsw-alias-label-primary: #ececf1;
    --dsw-alias-label-secondary: #a2a4b0;
    --dsw-alias-brand-primary: #82a5ff;
    --dsw-alias-state-error-primary: #ff8182;
    --dsw-alias-state-success-primary: #62d28d;
    --dsw-alias-state-warn-primary: #f3b55c;
    --dsw-alias-state-idle-primary: #8e91a0;
  `
}

function hostHtml(theme) {
  return `<!doctype html>
<html lang="zh-CN" data-theme="${theme}">
<head>
<meta charset="utf-8">
<base href="http://preview.local/">
<style>
  html { color-scheme: ${theme === 'light' ? 'light' : 'dark'}; ${hostTokens(theme)} }
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
  #host { height: 100%; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); }
  .host-top { flex: 0 0 46px; display: flex; align-items: center; gap: 16px; padding: 0 20px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); font-size: 13px; }
  .host-brand { flex: none; font-weight: 650; letter-spacing: 0.02em; }
  .host-tabs { display: flex; flex: none; gap: 16px; margin-left: 12px; color: var(--dsw-alias-label-secondary); }
  .host-tabs .active { color: var(--dsw-alias-label-primary); font-weight: 650; text-decoration: underline; text-underline-offset: 5px; text-decoration-color: var(--dsw-alias-brand-primary); }
  .host-meta { min-width: 0; margin-left: auto; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
  /* Mirrors DSH ConversationRoot: active phase makes .viewArea flexible only
     when the view carries data-conversation-composer-overlay. */
  .host-session { position: relative; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; --dsh-composer-height: 152px; }
  .scrollBody { position: relative; flex: 1 1 0; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
  .viewArea { display: flex; flex-direction: column; flex: 1 0 auto; min-height: auto; overflow: visible; }
  .scrollBody:has([data-conversation-composer-overlay]) > .viewArea { flex: 1 1 0; min-height: 0; overflow: hidden; }
  .composerSeat { position: absolute; left: 0; right: 0; bottom: 0; z-index: 10; height: var(--dsh-composer-height); display: flex; align-items: flex-end; justify-content: center; padding: 0 22px 8px; pointer-events: none; }
  .composer { width: min(760px, 100%); height: 106px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px; background: var(--dsw-alias-bg-layer-2); box-shadow: 0 10px 34px rgba(0, 0, 0, 0.28); pointer-events: auto; display: flex; flex-direction: column; justify-content: space-between; padding: 12px 16px 10px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
  .composer-note { opacity: 0.85; }
  .composer-type { margin-top: 2px; color: var(--dsw-alias-label-primary); font-size: 14px; }
  .composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .composer-submit { flex: none; width: 27px; height: 27px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-weight: 700; }
  @media (max-width: 720px) { .host-meta { display: none; } .host-top { padding: 0 12px; gap: 10px; } .host-tabs { gap: 12px; margin-left: 4px; } }
</style>
</head>
<body>
<div id="host">
  <header class="host-top">
    <span class="host-brand">Preview Session</span>
    <span class="host-tabs"><span>对话</span><span>轨迹</span><span class="active">服务</span></span>
    <span class="host-meta">conversation.view 测试宿主 · 浮动输入框遮罩</span>
  </header>
  <div class="host-session">
    <div class="scrollBody" id="scrollBody"><div class="viewArea" id="viewArea"></div></div>
    <div class="composerSeat"><div class="composer">
      <div><div class="composer-note">测试宿主模拟 · 浮动输入框</div><div class="composer-type">给服务控制台发消息…</div></div>
      <div class="composer-foot"><span>输入区由 Host 悬浮覆盖；插件通过 --dsh-composer-height 预留高度</span><span class="composer-submit">↑</span></div>
    </div></div>
  </div>
</div>
</body>
</html>`
}

async function openScenario(browser, dependencies, scenario) {
  const context = await browser.newContext({
    viewport: { width: scenario.width, height: scenario.height },
    deviceScaleFactor: 1,
    colorScheme: scenario.theme,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text())
  })
  await page.route('http://preview.local/', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: hostHtml(scenario.theme),
  }))
  await page.goto('http://preview.local/', { waitUntil: 'load' })
  if (scenario.storedWidth) {
    await page.evaluate((value) => {
      window.localStorage.setItem('dsh-plugin-service-deck.left-width', String(value))
    }, scenario.storedWidth)
  }
  await page.addScriptTag({ path: dependencies.reactUmd })
  await page.addScriptTag({ path: dependencies.reactDomUmd })
  await page.evaluate(() => {
    window.__previewDefinition = null
    window.__ModuleLoader__ = {
      load(definition) { window.__previewDefinition = definition },
    }
  })
  await page.addScriptTag({ path: path.join(testRoot, 'client.js') })
  const model = buildPreviewModel(scenario.mode)
  await page.evaluate(({ model, locale }) => {
    const definition = window.__previewDefinition
    const plugin = definition.factory((name) => {
      if (name === 'react') return window.React
      throw new Error('unexpected import: ' + name)
    })
    const helpers = plugin.__test
    const dictionary = helpers.dictionaries[locale] || helpers.dictionaries.zh
    const t = (key) => dictionary[key] ?? key
    const preview = {
      model,
      baseServices: model.services,
      states: model.states,
      logsByService: model.logsByService,
      epochs: model.epochs,
      droppedByService: model.droppedByService,
      defaults: {},
      clones: {},
      nextClone: 1,
      configRequests: [],
    }
    window.__preview = preview
    window.__previewHelpers = helpers
    const response = (data) => new Response(JSON.stringify({ ok: true, data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
    const failure = (code, message, status = 400) => new Response(JSON.stringify({ ok: false, error: { code, message } }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
    const emptyFields = (base) => ({ name: base.name, profiles: '', jvmOptions: '', programArgs: '', env: [] })
    const cloneFields = (fields) => ({
      name: fields.name,
      profiles: fields.profiles,
      jvmOptions: fields.jvmOptions,
      programArgs: fields.programArgs,
      env: (fields.env || []).map(({ key, value }) => ({ key, value })),
    })
    const countLines = (text) => String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).length
    const uniqueCopyName = (name, names) => {
      const root = name.length > 68 ? name.slice(0, 68) : name
      let candidate = `${root} 副本`
      if (!names.has(candidate)) return candidate
      for (let index = 2; index < 1000; index += 1) {
        candidate = `${root} 副本 ${index}`
        if (!names.has(candidate)) return candidate
      }
      return `${root} 副本`
    }
    const summaryFor = (base, fields, kind, customized) => {
      const profiles = String(fields.profiles || '').split(',').map((item) => item.trim()).filter(Boolean)
      const env = fields.env || []
      return {
        kind,
        sourceId: base.id,
        sourceName: base.name,
        mainClass: base.runConfig.mainClass,
        module: base.runConfig.module,
        capabilities: base.runConfig.capabilities,
        profiles,
        jvmOptionCount: countLines(fields.jvmOptions),
        programArgCount: countLines(fields.programArgs),
        envKeyCount: env.length,
        envKeys: env.map(({ key }) => key),
        customized,
        sourceAvailable: true,
        invalid: false,
        canEdit: true,
        canCopy: true,
        canDelete: kind === 'clone',
        canReset: kind === 'default' && customized,
      }
    }
    const buildServices = () => {
      const services = []
      for (const base of preview.baseServices) {
        if (!base.runConfig) {
          services.push(base)
          continue
        }
        const override = preview.defaults[base.id]
        const fields = override || emptyFields(base)
        services.push({ ...base, name: fields.name, runConfig: summaryFor(base, fields, 'default', Boolean(override)) })
        for (const record of Object.values(preview.clones)) {
          if (record.sourceId !== base.id) continue
          services.push({
            ...base,
            id: record.id,
            name: record.fields.name,
            runConfig: summaryFor(base, record.fields, 'clone', true),
          })
        }
      }
      return services
    }
    const detailFor = (service, services) => {
      const base = preview.baseServices.find((candidate) => candidate.id === service.runConfig.sourceId)
      const fields = service.runConfig.kind === 'clone'
        ? cloneFields(preview.clones[service.id].fields)
        : cloneFields(preview.defaults[service.id] || emptyFields(base))
      const capabilities = base.runConfig.capabilities
      const capabilityNotes = {}
      if (!capabilities.profiles) capabilityNotes.profiles = 'configNoteProfilesSpringBootOnly'
      if (!capabilities.jvmOptions) capabilityNotes.jvmOptions = 'configNoteJvmMavenExecUnsupported'
      const names = new Set(services.filter((candidate) => candidate.runConfig).map((candidate) => candidate.name))
      const state = preview.states[service.id]
      return {
        serviceId: service.id,
        kind: service.runConfig.kind,
        sourceId: base.id,
        sourceName: base.name,
        mainClass: base.runConfig.mainClass,
        module: base.runConfig.module,
        name: fields.name,
        profiles: fields.profiles,
        jvmOptions: fields.jvmOptions,
        programArgs: fields.programArgs,
        env: fields.env,
        capabilities,
        capabilityNotes,
        customized: service.runConfig.customized,
        sourceAvailable: true,
        active: Boolean(state && ['starting', 'running', 'stopping'].includes(state.status)),
        status: state ? state.status : 'idle',
        invalid: false,
        invalidMessage: null,
        deletable: service.runConfig.kind === 'clone',
        resetAvailable: service.runConfig.kind === 'default' && Boolean(preview.defaults[service.id]),
        suggestedCopyName: uniqueCopyName(service.name, names),
      }
    }
    const fieldsFromBody = (body) => cloneFields({
      name: body.name,
      profiles: body.profiles,
      jvmOptions: body.jvmOptions,
      programArgs: body.programArgs,
      env: body.env,
    })
    const logsFor = (serviceId) => preview.logsByService[serviceId] || []
    const watchFor = (serviceId, after = 0) => {
      const logs = logsFor(serviceId)
      const entries = after > 0 ? logs.filter((entry) => entry.seq > after) : logs
      return {
        state: preview.states[serviceId] || { status: 'idle', pid: null, phase: null },
        logs: {
          epoch: preview.epochs[serviceId] ?? 1,
          entries,
          cursor: logs.length ? logs[logs.length - 1].seq : 0,
          dropped: preview.droppedByService[serviceId] || 0,
          retained: logs.length,
          bytes: logs.reduce((total, entry) => total + new TextEncoder().encode(entry.text).length, 0),
          limit: { entries: 2000, bytes: 262144, lineBytes: 32768 },
        },
      }
    }
    window.fetch = async (url, init = {}) => {
      const body = JSON.parse(init.body || '{}')
      if (body.action === 'catalog') {
        return response({
          services: buildServices(),
          states: preview.states,
          workspace: preview.model.workspace,
          stats: preview.model.stats,
          warnings: [],
        })
      }
      if (body.action === 'sync') {
        if (!body.watch) return response({ states: preview.states })
        return response({
          states: preview.states,
          watch: watchFor(body.watch.serviceId, Number.isFinite(body.watch.after) ? body.watch.after : 0),
        })
      }
      if (body.action === 'clear') {
        preview.logsByService[body.serviceId] = []
        preview.droppedByService[body.serviceId] = 0
        return response({ states: preview.states, watch: watchFor(body.serviceId, 0) })
      }
      if (body.action === 'configGet') {
        preview.configRequests.push({ action: 'configGet', serviceId: body.serviceId })
        const services = buildServices()
        const service = services.find((candidate) => candidate.id === body.serviceId)
        if (!service) return failure('CONFIG_NOT_FOUND', 'The run configuration no longer exists.', 404)
        if (!service.runConfig) return failure('CONFIG_UNSUPPORTED', 'Only Java services have run configurations.')
        return response(detailFor(service, services))
      }
      if (body.action === 'configSave') {
        const service = buildServices().find((candidate) => candidate.id === body.serviceId)
        if (!service || !service.runConfig) return failure('CONFIG_NOT_FOUND', 'The run configuration no longer exists.', 404)
        const fields = fieldsFromBody(body)
        if (service.runConfig.kind === 'clone') preview.clones[body.serviceId].fields = fields
        else preview.defaults[body.serviceId] = fields
        return response({ serviceId: body.serviceId, kind: service.runConfig.kind, name: fields.name, customized: true })
      }
      if (body.action === 'configCreate') {
        const source = buildServices().find((candidate) => candidate.id === body.sourceServiceId)
        if (!source || !source.runConfig) return failure('CONFIG_NOT_FOUND', 'The source Java configuration no longer exists.', 404)
        const id = `cfg-preview-${preview.nextClone++}`
        const fields = fieldsFromBody(body)
        preview.clones[id] = { id, sourceId: source.runConfig.sourceId, fields }
        return response({ serviceId: id, kind: 'clone', sourceId: source.runConfig.sourceId, name: fields.name })
      }
      if (body.action === 'configReset') {
        delete preview.defaults[body.serviceId]
        const service = buildServices().find((candidate) => candidate.id === body.serviceId)
        return response({ serviceId: body.serviceId, kind: 'default', name: service ? service.name : '', customized: false })
      }
      if (body.action === 'configDelete') {
        if (!preview.clones[body.serviceId]) return failure('CONFIG_NOT_FOUND', 'The run configuration no longer exists.', 404)
        if (preview.states[body.serviceId] && ['starting', 'running', 'stopping'].includes(preview.states[body.serviceId].status)) {
          return failure('CONFIG_ACTIVE', 'The run configuration is active.', 409)
        }
        delete preview.clones[body.serviceId]
        return response({ deleted: true, serviceId: body.serviceId })
      }
      return response({ states: preview.states })
    }
    window.__previewSetState = (serviceId, status) => {
      preview.states[serviceId] = { status, pid: status === 'running' ? 89123 : null, phase: null, exitCode: null, logEpoch: preview.epochs[serviceId] ?? 1 }
    }
    window.__previewAddLogs = (serviceId, count) => {
      const logs = preview.logsByService[serviceId] || (preview.logsByService[serviceId] = [])
      let sequence = logs.reduce((highest, entry) => Math.max(highest, entry.seq), 0)
      for (let index = 0; index < count; index += 1) {
        sequence += 1
        logs.push({
          seq: sequence,
          stream: 'stdout',
          text: `04:09:59.${String(100 + index).padStart(3, '0')} [preview-stream] INFO com.example.orders.OrderStream - preview-follow-line ${sequence} added while the console is open`,
          at: 0,
        })
      }
      return logs.length
    }
    window.__previewRoot = window.ReactDOM.createRoot(document.getElementById('viewArea'))
    window.__previewRoot.render(window.React.createElement(helpers.ServiceDeckView, {
      sessionId: 'browser-preview',
      t,
      localeService: null,
    }))
  }, { model, locale: 'zh' })
  return { context, page, errors }
}

async function waitForBottom(page) {
  await page.waitForFunction(() => {
    const viewport = document.querySelector('.sd-log-viewport')
    return Boolean(viewport && viewport.scrollHeight > viewport.clientHeight
      && viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1)
  }, { timeout: 15000 })
}

async function collectMetrics(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const box = element.getBoundingClientRect()
      return { top: box.top, right: box.right, bottom: box.bottom, left: box.left, width: box.width, height: box.height }
    }
    const scroll = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const style = getComputedStyle(element)
      return {
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollTop: element.scrollTop,
        scrollLeft: element.scrollLeft,
        overflowY: style.overflowY,
        overflowX: style.overflowX,
      }
    }
    const root = document.querySelector('.sd-root')
    const viewArea = document.querySelector('#viewArea')
    const scrollBody = document.querySelector('#scrollBody')
    const log = document.querySelector('.sd-log-viewport')
    const last = document.querySelector('.sd-log-line:last-child')
    const rootStyle = getComputedStyle(root)
    const logStyle = getComputedStyle(log)
    const logTextStyle = getComputedStyle(document.querySelector('.sd-log-text'))
    const levelColors = {}
    for (const level of ['debug', 'info', 'warn', 'error']) {
      const node = document.querySelector('.sd-log-level-' + level)
      levelColors[level] = node ? getComputedStyle(node).color : null
    }
    const ansiColors = [...new Set([...document.querySelectorAll('.sd-log-ansi')].slice(0, 300)
      .map((node) => getComputedStyle(node).color).filter(Boolean))]
    const viewStyle = getComputedStyle(viewArea)
    return {
      serviceCount: document.querySelectorAll('.sd-service').length,
      logLineCount: document.querySelectorAll('.sd-log-line').length,
      summaryText: document.querySelector('.sd-summary')?.textContent || '',
      selectedName: document.querySelector('.sd-detail-name')?.textContent || '',
      rootAttributes: {
        overlay: root.getAttribute('data-conversation-composer-overlay'),
        overscroll: root.getAttribute('data-conversation-overscroll'),
        anchor: root.getAttribute('data-conversation-scroll-anchor'),
      },
      root: {
        ...scroll('.sd-root'),
        paddingBottom: parseFloat(rootStyle.paddingBottom),
        color: rootStyle.color,
        backgroundColor: rootStyle.backgroundColor,
      },
      viewArea: {
        ...scroll('#viewArea'),
        flexGrow: viewStyle.flexGrow,
        flexShrink: viewStyle.flexShrink,
        flexBasis: viewStyle.flexBasis,
        minHeight: viewStyle.minHeight,
      },
      scrollBody: scroll('#scrollBody'),
      window: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollY: window.scrollY,
        documentScrollHeight: document.documentElement.scrollHeight,
        documentScrollWidth: document.documentElement.scrollWidth,
      },
      tree: scroll('.sd-tree'),
      log: {
        ...scroll('.sd-log-viewport'),
        fontSize: parseFloat(logStyle.fontSize),
        lineHeight: logStyle.lineHeight,
        whiteSpace: logTextStyle.whiteSpace,
        backgroundColor: logStyle.backgroundColor,
        textColor: logTextStyle.color,
        nowrap: log.classList.contains('sd-log-nowrap'),
      },
      logHeadRect: rect('.sd-log-head'),
      detailHeadRect: rect('.sd-detail-head'),
      hostTopHeight: rect('.host-top').height,
      sidebarRect: rect('.sd-sidebar'),
      resizerDisplay: getComputedStyle(document.querySelector('.sd-resizer')).display,
      logRect: rect('.sd-log-viewport'),
      footRect: rect('.sd-log-foot'),
      composerRect: rect('.composer'),
      lastLine: last ? { text: last.textContent, rect: (() => {
        const box = last.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, width: box.width, height: box.height }
      })() } : null,
      hasDetailSpacer: Boolean(document.querySelector('.sd-detail-spacer')),
      hasCommandBody: Boolean(document.querySelector('.sd-command-body')),
      commandExpanded: document.querySelector('.sd-command-toggle')?.getAttribute('aria-expanded'),
      outBadges: [...document.querySelectorAll('.sd-log-stream')].filter((node) => node.textContent === 'OUT').length,
      errBadges: [...document.querySelectorAll('.sd-log-stream')].filter((node) => node.textContent === 'ERR').length,
      truncatedHints: [...document.querySelectorAll('.sd-log-truncated')].map((node) => node.textContent),
      rawEscapeInText: document.querySelector('.sd-log-viewport').textContent.includes('\u001b'),
      ansiSpanCount: document.querySelectorAll('.sd-log-ansi').length,
      ansiColors,
      levelColors,
      timeCount: document.querySelectorAll('.sd-log-time').length,
      threadCount: document.querySelectorAll('.sd-log-thread').length,
      loggerCount: document.querySelectorAll('.sd-log-logger').length,
      stackCount: document.querySelectorAll('.sd-log-stack').length,
      logTextCount: document.querySelectorAll('.sd-log-text').length,
    }
  })
}

function assertBaseMetrics(metrics, scenario) {
  const label = scenario.name
  assert.equal(metrics.serviceCount, 13, `${label}: service count`)
  assert.equal(metrics.selectedName, 'CatalogApplication', `${label}: selected service`)
  assert.ok(metrics.summaryText.includes('13 个服务'), `${label}: summary shows 13 services`)
  assert.equal(metrics.rootAttributes.overlay, '', `${label}: composer overlay marker`)
  assert.equal(metrics.rootAttributes.overscroll, 'none', `${label}: overscroll marker`)
  assert.equal(metrics.rootAttributes.anchor, 'none', `${label}: anchor marker`)
  assert.ok(Math.abs(metrics.root.paddingBottom - 160) <= 1, `${label}: composer padding ${metrics.root.paddingBottom}`)
  assert.equal(metrics.hasDetailSpacer, false, `${label}: detail spacer must be gone`)
  assert.equal(metrics.commandExpanded, 'false', `${label}: command starts collapsed`)
  assert.equal(metrics.hasCommandBody, false, `${label}: command body starts hidden`)
  assert.equal(metrics.outBadges, 0, `${label}: repeated OUT badges must be gone`)
  assert.ok(metrics.errBadges > 0, `${label}: stderr badge should exist`)
  assert.equal(metrics.rawEscapeInText, false, `${label}: no raw ESC in rendered text`)
  assert.ok(metrics.truncatedHints.some((hint) => hint.includes('…')), `${label}: truncation hint remains`)
  assert.ok(metrics.truncatedHints.every((hint) => hint.trim() === '…'), `${label}: one ellipsis only`)
  assert.equal(metrics.viewArea.scrollHeight, metrics.viewArea.clientHeight, `${label}: viewArea scrollHeight=clientHeight`)
  assert.equal(metrics.scrollBody.scrollHeight, metrics.scrollBody.clientHeight, `${label}: scrollBody scrollHeight=clientHeight`)
  assert.ok(Math.abs(metrics.scrollBody.clientHeight + metrics.hostTopHeight - metrics.window.innerHeight) <= 1,
    `${label}: real host scrollBody fills the height below the top bar`)
  assert.equal(metrics.scrollBody.clientHeight, metrics.viewArea.clientHeight, `${label}: viewArea fills scrollBody`)
  assert.equal(metrics.root.scrollHeight, metrics.root.clientHeight, `${label}: root scrollHeight=clientHeight`)
  assert.equal(metrics.window.scrollY, 0, `${label}: window does not scroll`)
  assert.equal(metrics.window.documentScrollHeight, metrics.window.innerHeight, `${label}: document height`)
  assert.ok(metrics.window.documentScrollWidth <= metrics.window.innerWidth, `${label}: no document horizontal overflow`)
  assert.equal(metrics.viewArea.flexGrow, '1', `${label}: active flex grow`)
  assert.equal(metrics.viewArea.flexShrink, '1', `${label}: active flex shrink`)
  assert.equal(parseFloat(metrics.viewArea.flexBasis), 0, `${label}: active flex basis 0`)
  assert.equal(metrics.viewArea.minHeight, '0px', `${label}: active min height 0`)
  assert.equal(metrics.viewArea.overflowY, 'hidden', `${label}: active overflow hidden`)
  assert.ok(metrics.tree.scrollHeight > metrics.tree.clientHeight + 1, `${label}: sidebar tree scrolls (${metrics.tree.scrollHeight}/${metrics.tree.clientHeight})`)
  assert.ok(metrics.log.scrollHeight > metrics.log.clientHeight + 1, `${label}: log scrolls (${metrics.log.scrollHeight}/${metrics.log.clientHeight})`)
  assert.ok(metrics.log.scrollTop + metrics.log.clientHeight >= metrics.log.scrollHeight - 1, `${label}: log follows tail`)
  assert.ok(metrics.log.clientHeight >= 90, `${label}: log viewport has usable height ${metrics.log.clientHeight}`)
  if (scenario.width <= 640) {
    assert.ok(metrics.logRect.width >= 240, `${label}: narrow console keeps usable width ${metrics.logRect.width}`)
    assert.ok(metrics.log.clientHeight >= 180, `${label}: narrow console keeps usable height`)
  }
  if (scenario.storedWidth) {
    assert.ok(metrics.sidebarRect.width < scenario.storedWidth - 10, `${label}: saved ${scenario.storedWidth}px tree is capped by the shell width (${metrics.sidebarRect.width})`)
    assert.ok(metrics.logRect.width >= 240, `${label}: console stays usable after restoring a wide saved tree (${metrics.logRect.width})`)
    if (scenario.width <= 760) {
      assert.ok(metrics.sidebarRect.width <= 300, `${label}: saved tree is capped by the 42% container-narrow layout (${metrics.sidebarRect.width})`)
      assert.equal(metrics.resizerDisplay, 'none', `${label}: resizer hides in the container-narrow layout`)
    }
  }
  assert.ok(metrics.log.fontSize >= 12 && metrics.log.fontSize <= 13, `${label}: console font ${metrics.log.fontSize}`)
  assert.ok(metrics.lastLine && metrics.lastLine.text.includes('Preview worker ready on port 4310'), `${label}: latest log is the last row`)
  assert.ok(metrics.lastLine.rect.bottom <= metrics.logRect.bottom + 1 && metrics.lastLine.rect.top >= metrics.logRect.top, `${label}: latest row is visible`)
  assert.ok(metrics.logRect.bottom <= metrics.composerRect.top - 4, `${label}: console clears the floating composer`)
  assert.ok(metrics.footRect.bottom <= metrics.composerRect.top - 2, `${label}: footer clears the floating composer`)
  assert.ok(metrics.logRect.top - metrics.logHeadRect.bottom <= 8, `${label}: no giant gap above the console`)
  assert.ok(metrics.logRect.top >= 0 && metrics.logRect.bottom <= metrics.window.innerHeight, `${label}: console is inside the viewport`)
  assert.ok(metrics.detailHeadRect.top >= 0 && metrics.detailHeadRect.bottom <= metrics.logHeadRect.top + 1, `${label}: detail header is above the fixed log toolbar`)
  if (scenario.mode === 'ansi') {
    assert.ok(metrics.ansiSpanCount > 50, `${label}: ANSI spans rendered`)
    assert.ok(metrics.ansiColors.length >= 3, `${label}: ANSI palette is visible (${metrics.ansiColors.join(', ')})`)
  } else {
    assert.equal(metrics.ansiSpanCount, 0, `${label}: plain fixture has no ANSI spans`)
    assert.ok(metrics.timeCount > 30 && metrics.threadCount > 30 && metrics.loggerCount > 30, `${label}: timestamp/thread/logger spans`)
    assert.ok(metrics.stackCount >= 3, `${label}: stack spans`)
    for (const level of ['debug', 'info', 'warn', 'error']) {
      assert.ok(metrics.levelColors[level], `${label}: ${level} level span`)
    }
    assert.ok(new Set(Object.values(metrics.levelColors)).size >= 4, `${label}: four distinct level colors ${JSON.stringify(metrics.levelColors)}`)
  }
  const white = (metrics) => metrics === 'rgb(255, 255, 255)'
  assert.equal(white(metrics.root.backgroundColor), scenario.theme === 'light', `${label}: host theme applied`)
  assert.notEqual(metrics.root.color, metrics.root.backgroundColor, `${label}: readable root text`)
  assert.notEqual(metrics.log.backgroundColor, 'rgba(0, 0, 0, 0)', `${label}: visible log background`)
  assert.notEqual(metrics.log.textColor, metrics.log.backgroundColor, `${label}: readable log text`)
  assert.ok(metrics.logTextCount > 100, `${label}: many log rows rendered`)
}

async function assertInactiveLayoutReturns(page) {
  const result = await page.evaluate(async () => {
    const root = document.querySelector('.sd-root')
    const viewArea = document.querySelector('#viewArea')
    root.removeAttribute('data-conversation-composer-overlay')
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const style = getComputedStyle(viewArea)
    const inactive = { flexGrow: style.flexGrow, flexShrink: style.flexShrink, flexBasis: style.flexBasis, minHeight: style.minHeight, overflow: style.overflow }
    root.setAttribute('data-conversation-composer-overlay', '')
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return inactive
  })
  assert.equal(result.flexGrow, '1')
  assert.equal(result.flexShrink, '0', 'host must not constrain without the overlay marker')
  assert.equal(result.minHeight, 'auto', 'host min-height returns to auto without the overlay marker')
  assert.notEqual(result.overflow, 'hidden', 'host overflow returns when marker is absent')
}

async function assertFallbackColors(page) {
  const result = await page.evaluate(() => {
    const style = document.createElement('style')
    style.id = 'preview-remove-theme-tokens'
    style.textContent = `.sd-root { ${[
      'label-primary', 'label-secondary', 'bg-base', 'bg-layer-1', 'bg-layer-2',
      'border-l1', 'border-l2', 'brand-primary', 'state-error-primary',
      'state-success-primary', 'state-warn-primary',
    ].map((token) => `--dsw-alias-${token}: initial !important;`).join(' ')} }`
    document.head.appendChild(style)
    const root = document.querySelector('.sd-root')
    const log = document.querySelector('.sd-log-viewport')
    return {
      rootColor: getComputedStyle(root).color,
      rootBackground: getComputedStyle(root).backgroundColor,
      logColor: getComputedStyle(log).color,
      logBackground: getComputedStyle(log).backgroundColor,
    }
  })
  assert.notEqual(result.rootColor, 'rgba(0, 0, 0, 0)')
  assert.notEqual(result.rootBackground, 'rgba(0, 0, 0, 0)')
  assert.notEqual(result.rootColor, result.rootBackground)
  assert.notEqual(result.logColor, result.logBackground)
}

async function runInteractions(page) {
  const toggleButtons = page.locator('.sd-log-controls button.sd-toggle')
  assert.equal(await toggleButtons.count(), 2)
  const followButton = toggleButtons.nth(0)
  const wrapButton = toggleButtons.nth(1)

  await page.locator('.sd-command-toggle').click()
  await page.waitForSelector('.sd-command-body')
  assert.equal(await page.locator('.sd-command-toggle').getAttribute('aria-expanded'), 'true')
  assert.ok((await page.locator('.sd-command-body code').innerText()).includes('spring-boot:run'))
  await page.locator('.sd-command-toggle').click()
  assert.equal(await page.locator('.sd-command-body').count(), 0)

  assert.equal(await wrapButton.getAttribute('aria-pressed'), 'true')
  await wrapButton.click()
  assert.ok(await page.locator('.sd-log-viewport.sd-log-nowrap').count() === 1)
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sd-log-text')).whiteSpace), 'pre')
  await wrapButton.click()
  assert.equal(await page.locator('.sd-log-viewport.sd-log-nowrap').count(), 0)
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sd-log-text')).whiteSpace), 'pre-wrap')

  const beforeScroll = await collectMetrics(page)
  await page.evaluate(() => {
    const viewport = document.querySelector('.sd-log-viewport')
    viewport.scrollTop = 0
    viewport.dispatchEvent(new Event('scroll', { bubbles: true }))
  })
  await page.waitForTimeout(120)
  const atTop = await collectMetrics(page)
  assert.ok(Math.abs(atTop.logHeadRect.top - beforeScroll.logHeadRect.top) <= 1, 'log toolbar stays fixed while console scrolls')
  assert.ok(Math.abs(atTop.detailHeadRect.top - beforeScroll.detailHeadRect.top) <= 1, 'detail toolbar stays fixed while console scrolls')
  assert.ok(atTop.log.scrollTop <= 1, 'console can scroll to the top')

  if (await followButton.getAttribute('aria-pressed') === 'true') await followButton.click()
  assert.equal(await followButton.getAttribute('aria-pressed'), 'false')
  const beforeAdd = await page.locator('.sd-log-line').count()
  await page.evaluate(() => window.__previewAddLogs('svc-catalog', 5))
  await page.waitForFunction((expected) => document.querySelectorAll('.sd-log-line').length >= expected, beforeAdd + 5)
  await page.waitForTimeout(180)
  const paused = await collectMetrics(page)
  assert.ok(paused.log.scrollHeight - paused.log.clientHeight - paused.log.scrollTop > 40, 'paused follow does not jump to the tail')
  assert.ok((await page.locator('.sd-log-viewport').innerText()).includes('preview-follow-line'), 'new log lines arrived while paused')
  await followButton.click()
  assert.equal(await followButton.getAttribute('aria-pressed'), 'true')
  await waitForBottom(page)

  const wheel = await page.evaluate(() => {
    window.__previewWheelLeaks = 0
    document.querySelector('#scrollBody').addEventListener('wheel', () => { window.__previewWheelLeaks += 1 }, { passive: true })
    return true
  })
  assert.equal(wheel, true)
  const logBox = await page.locator('.sd-log-viewport').boundingBox()
  await page.mouse.move(logBox.x + logBox.width / 2, logBox.y + logBox.height / 2)
  await page.mouse.wheel(0, 700)
  await page.waitForTimeout(100)
  let leaked = await page.evaluate(() => window.__previewWheelLeaks)
  assert.equal(leaked, 0, 'wheel at the console tail must not reach the host scroll port')
  const afterWheel = await collectMetrics(page)
  assert.equal(afterWheel.window.scrollY, 0)
  assert.equal(afterWheel.scrollBody.scrollTop, 0)
  assert.equal(afterWheel.viewArea.scrollTop, 0)
  const headBox = await page.locator('.sd-log-head').boundingBox()
  await page.mouse.move(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2)
  await page.mouse.wheel(0, 500)
  await page.waitForTimeout(80)
  leaked = await page.evaluate(() => window.__previewWheelLeaks)
  assert.equal(leaked, 0, 'wheel over fixed toolbars must not reach the host scroll port')
  assert.equal((await collectMetrics(page)).window.scrollY, 0)

  const services = page.locator('.sd-service')
  await services.nth(1).click()
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'OrdersApplication')
  await page.waitForFunction(() => (document.querySelector('.sd-log-viewport')?.innerText || '').includes('ORDERS_ONLY'))
  const secondLog = await page.locator('.sd-log-viewport').innerText()
  assert.ok(secondLog.includes('ORDERS_ONLY sample line'), 'switching services loads the other log')
  assert.ok(!secondLog.includes('Preview worker ready on port 4310'), 'logs from the previous service do not bleed into the new selection')
  await services.nth(0).click()
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'CatalogApplication')
  await page.waitForFunction(() => document.querySelectorAll('.sd-log-line').length >= 400)
  await waitForBottom(page)

  const resizer = page.locator('.sd-resizer')
  const resizerBox = await resizer.boundingBox()
  const widthBefore = Number(await resizer.getAttribute('aria-valuenow'))
  await page.mouse.move(resizerBox.x + resizerBox.width / 2, resizerBox.y + resizerBox.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(60)
  await page.mouse.move(resizerBox.x + resizerBox.width / 2 + 230, resizerBox.y + resizerBox.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction((before) => Number(document.querySelector('.sd-resizer')?.getAttribute('aria-valuenow')) > before + 100, widthBefore)
  await waitForBottom(page)
  const widened = await collectMetrics(page)
  assert.ok(Number(await resizer.getAttribute('aria-valuenow')) > widthBefore + 100, 'dragging the separator widens the service tree')
  assert.ok(widened.logLineCount >= 400, 'logs stay rendered after widening the service tree')
  assert.ok(widened.log.clientHeight >= 90, 'log viewport keeps height after widening the tree')
  assert.ok(widened.logRect.width >= 240, 'log viewport keeps width after widening the tree')
  assert.equal(widened.scrollBody.scrollHeight, widened.scrollBody.clientHeight, 'host scrollBody stays constrained after resizing')
  assert.equal(widened.viewArea.scrollHeight, widened.viewArea.clientHeight, 'viewArea stays constrained after resizing')
  assert.ok(Math.abs(widened.scrollBody.clientHeight + widened.hostTopHeight - widened.window.innerHeight) <= 1, 'host scrollBody height still fills the viewport below the top bar')
  assert.equal(widened.window.scrollY, 0, 'resizing the tree does not scroll the page')
  assert.ok(widened.lastLine && widened.lastLine.text.includes('preview-follow-line'), 'latest log survives widening')
  assert.ok(widened.lastLine.rect.bottom <= widened.logRect.bottom + 1, 'latest row stays visible after widening')
}

async function prepareScreenshotState(page) {
  await page.evaluate(() => {
    const tree = document.querySelector('.sd-tree')
    if (tree) tree.scrollTop = 0
  })
  await page.waitForTimeout(80)
}

async function capture(page, name) {
  const file = path.join(screenshotRoot, name + '.png')
  await page.screenshot({ path: file })
  return file
}

async function configModalGeometry(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const box = element.getBoundingClientRect()
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width, height: box.height }
    }
    const body = document.querySelector('.sd-config-modal .sd-modal-body')
    return {
      viewportHeight: window.innerHeight,
      composer: rect('.composer'),
      modal: rect('.sd-config-modal'),
      save: rect('.sd-config-save'),
      cancel: rect('.sd-config-cancel'),
      name: rect('.sd-config-name'),
      body: body ? {
        top: body.getBoundingClientRect().top,
        bottom: body.getBoundingClientRect().bottom,
        scrollTop: body.scrollTop,
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
      } : null,
    }
  })
}

function assertModalAboveComposer(geometry, label) {
  assert.ok(geometry.save, `${label}: save button exists`)
  assert.ok(geometry.cancel, `${label}: cancel button exists`)
  assert.ok(geometry.composer, `${label}: composer exists`)
  assert.ok(geometry.save.bottom <= geometry.composer.top - 4, `${label}: save button clears the composer`)
  assert.ok(geometry.cancel.bottom <= geometry.composer.top - 4, `${label}: cancel button clears the composer`)
  assert.ok(geometry.save.top >= geometry.modal.top && geometry.save.bottom <= geometry.modal.bottom + 1, `${label}: save stays inside the dialog`)
  assert.ok(geometry.cancel.top >= geometry.modal.top && geometry.cancel.bottom <= geometry.modal.bottom + 1, `${label}: cancel stays inside the dialog`)
  assert.ok(geometry.modal.top >= 0 && geometry.modal.bottom <= geometry.viewportHeight, `${label}: dialog stays inside the viewport`)
}

async function runConfigFlow(page) {
  const screenshots = []
  const take = async (name) => screenshots.push(await capture(page, name))
  const firstRow = page.locator('.sd-service-row').first()
  const rowAction = firstRow.locator('.sd-service-config-actions')
  const hiddenAction = await rowAction.evaluate((element) => {
    const style = getComputedStyle(element)
    return { opacity: style.opacity, pointerEvents: style.pointerEvents, position: style.position }
  })
  assert.equal(hiddenAction.opacity, '0', 'tree row config actions are hidden by default')
  assert.equal(hiddenAction.pointerEvents, 'none')
  assert.equal(hiddenAction.position, 'absolute', 'hidden actions do not take width from the class name')
  const initialDetailText = await page.locator('.sd-detail').innerText()
  assert.ok(!initialDetailText.includes('扫描默认配置'), 'the default detail does not repeat the scanned-default label')
  assert.ok(!initialDetailText.includes('下次启动或重启时生效'), 'the next-start note stays inside the edit dialog')
  await firstRow.locator('.sd-service-config-copy').focus()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.sd-service-row .sd-service-config-actions')).opacity === '1')
  await page.evaluate(() => document.activeElement?.blur())
  await firstRow.hover()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.sd-service-row .sd-service-config-actions')).opacity === '1')
  await firstRow.locator('.sd-service-config-copy').click()
  await page.waitForSelector('.sd-config-modal .sd-config-name')
  await page.waitForFunction(() => document.querySelector('.sd-config-name')?.value === 'CatalogApplication 副本')
  assert.equal(await page.locator('.sd-config-readonly').innerText(), '主类（只读）\ncom.example.CatalogApplication\n模块（只读）\nservices/catalog')
  assert.ok((await page.locator('.sd-config-modal').innerText()).includes('预填自「CatalogApplication」'))

  await page.fill('.sd-config-name', 'Catalog Local')
  await page.fill('.sd-config-profiles', 'dev,local')
  await page.fill('.sd-config-jvm', '-Dpreview.sys="本地 系统 值"')
  await page.fill('.sd-config-args', '--server.port=0\n--app.message="你好 世界"')
  await page.evaluate(() => { const body = document.querySelector('.sd-config-modal .sd-modal-body'); if (body) body.scrollTop = 0 })
  const copyGeometry = await configModalGeometry(page)
  assertModalAboveComposer(copyGeometry, 'copy dialog')
  assert.ok(copyGeometry.name && copyGeometry.name.top >= copyGeometry.body.top - 1, 'name is the first editable field on the first screen')
  await take('preview-config-copy-dialog')

  await page.click('.sd-config-add-env')
  const envRow = page.locator('.sd-config-env-row').last()
  await envRow.locator('.sd-config-env-key').fill('APP_MODE')
  const envValue = envRow.locator('.sd-config-env-value')
  await envValue.fill('本地 明文值')
  assert.equal(await envValue.getAttribute('type'), 'password', 'env values are masked by default')
  const modalText = await page.locator('.sd-config-modal').innerText()
  assert.ok(modalText.includes('本机明文保存，不写入项目。插件不主动回显变量值，应用自身可能输出。'))
  assert.ok(!modalText.includes('本地 明文值'), 'a masked env value is not rendered as text')
  await envRow.locator('.sd-config-env-toggle').click()
  await page.waitForFunction(() => document.querySelector('.sd-config-env-value')?.getAttribute('type') === 'text')
  assert.equal(await envValue.inputValue(), '本地 明文值')
  await envRow.locator('.sd-config-env-toggle').click()
  await page.waitForFunction(() => document.querySelector('.sd-config-env-value')?.getAttribute('type') === 'password')
  await page.evaluate(() => { const body = document.querySelector('.sd-config-modal .sd-modal-body'); if (body) body.scrollTop = body.scrollHeight })
  await take('preview-config-env-masked')
  await page.click('.sd-config-save')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'Catalog Local')
  assert.equal(await page.locator('.sd-service').count(), 14)
  assert.equal(await page.evaluate(() => Object.keys(window.__preview.clones).length), 1)
  assert.ok(!(await page.locator('body').innerText()).includes('本地 明文值'), 'saved env values are not echoed in the catalog UI')
  assert.ok(await page.locator('.sd-command-config-actions .sd-config-edit').isVisible())
  await page.click('.sd-command-config-actions .sd-config-copy')
  await page.waitForSelector('.sd-config-modal .sd-config-name')
  assert.equal(await page.locator('.sd-config-name').inputValue(), 'Catalog Local 副本')
  assert.equal(await page.locator('.sd-config-profiles').inputValue(), 'dev,local')
  assert.equal(await page.locator('.sd-config-jvm').inputValue(), '-Dpreview.sys="本地 系统 值"')
  assert.ok((await page.locator('.sd-config-args').inputValue()).includes('--app.message="你好 世界"'))
  assert.equal(await page.locator('.sd-config-env-key').inputValue(), 'APP_MODE')
  assert.equal(await page.locator('.sd-config-env-value').inputValue(), '本地 明文值')
  assert.equal(await page.locator('.sd-config-env-value').getAttribute('type'), 'password')
  assert.equal(await page.locator('.sd-config-delete').count(), 0, 'copying a saved clone must not offer delete for its source')
  assert.equal(await page.locator('.sd-config-reset').count(), 0, 'copying a saved clone must not offer reset for its source')
  await take('preview-config-copy-from-clone')
  await page.click('.sd-config-cancel')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  const cloneId = await page.evaluate(() => Object.keys(window.__preview.clones)[0])
  const editRequests = await page.evaluate(() => {
    window.__preview.configRequests.length = 0
    return window.__preview.configRequests.length
  })
  assert.equal(editRequests, 0)
  await page.evaluate((id) => window.__previewSetState(id, 'running'), cloneId)
  await page.click('.sd-command-config-actions .sd-config-edit')
  await page.waitForSelector('.sd-config-modal .sd-config-name')
  const requests = await page.evaluate(() => window.__preview.configRequests.slice())
  assert.equal(requests.length, 1, 'opening edit fetches only the selected configuration')
  assert.equal(requests[0].action, 'configGet')
  assert.equal(requests[0].serviceId, cloneId)
  assert.equal(await page.locator('.sd-config-name').inputValue(), 'Catalog Local')
  assert.equal(await page.locator('.sd-config-profiles').inputValue(), 'dev,local')
  assert.equal(await page.locator('.sd-config-jvm').inputValue(), '-Dpreview.sys="本地 系统 值"')
  assert.ok((await page.locator('.sd-config-modal').innerText()).includes('当前进程不会受保存影响；下次启动或重启时生效。'))
  assert.equal(await page.locator('.sd-config-delete').isDisabled(), true, 'an active clone cannot be deleted')
  assert.equal(await page.locator('.sd-config-env-value').getAttribute('type'), 'password')
  await page.evaluate(() => { const body = document.querySelector('.sd-config-modal .sd-modal-body'); if (body) body.scrollTop = 0 })
  const editGeometry = await configModalGeometry(page)
  assertModalAboveComposer(editGeometry, 'edit dialog')
  await take('preview-config-edit-running')
  await page.fill('.sd-config-name', 'Catalog Local Edited')
  await page.fill('.sd-config-args', '--server.port=0\n--app.message="你好 世界"\n--app.label="编辑 后"')
  await page.click('.sd-config-save')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'Catalog Local Edited')
  assert.equal(await page.evaluate((id) => window.__preview.clones[id].fields.jvmOptions, cloneId), '-Dpreview.sys="本地 系统 值"')
  assert.ok((await page.evaluate((id) => window.__preview.clones[id].fields.programArgs, cloneId)).includes('--app.label="编辑 后"'))

  await page.evaluate((id) => window.__previewSetState(id, 'stopped'), cloneId)
  await page.click('.sd-command-config-actions .sd-config-edit')
  await page.waitForFunction(() => document.querySelector('.sd-config-delete') && !document.querySelector('.sd-config-delete').disabled)
  await page.click('.sd-config-delete')
  await page.waitForSelector('.sd-confirm-backdrop .sd-confirm-accept')
  await take('preview-config-delete-confirm')
  await page.click('.sd-confirm-cancel')
  await page.waitForSelector('.sd-confirm-backdrop', { state: 'detached' })
  assert.ok(await page.locator('.sd-config-modal').isVisible(), 'cancelling the confirm returns to the edit dialog')
  assert.equal(await page.evaluate(() => Object.keys(window.__preview.clones).length), 1)
  await page.click('.sd-config-delete')
  await page.waitForSelector('.sd-confirm-backdrop .sd-confirm-accept')
  await page.click('.sd-confirm-accept')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  await page.waitForFunction(() => document.querySelectorAll('.sd-service').length === 13)
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'CatalogApplication')
  assert.equal(await page.evaluate(() => Object.keys(window.__preview.clones).length), 0)

  await page.locator('.sd-service').filter({ hasText: 'LegacyApplication' }).click()
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'LegacyApplication')
  await page.click('.sd-command-config-actions .sd-config-edit')
  await page.waitForSelector('.sd-config-modal .sd-config-name')
  assert.equal(await page.locator('.sd-config-profiles').isDisabled(), true)
  assert.equal(await page.locator('.sd-config-jvm').isDisabled(), true)
  const warningText = await page.locator('.sd-config-help-warn').allInnerTexts()
  assert.ok(warningText.some((text) => text.includes('仅 Spring Boot')))
  assert.ok(warningText.some((text) => text.includes('Maven exec:java')))
  await page.evaluate(() => { const body = document.querySelector('.sd-config-modal .sd-modal-body'); if (body) body.scrollTop = 0 })
  await take('preview-config-unsupported-options')
  await page.click('.sd-config-cancel')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  await page.locator('.sd-service').first().click()
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'CatalogApplication')
  await page.waitForFunction(() => document.querySelectorAll('.sd-log-line').length >= 400)
  await waitForBottom(page)
  const metrics = await collectMetrics(page)
  return { screenshots, metrics }
}

async function runNarrowConfigFlow(page) {
  const screenshots = []
  const take = async (name) => screenshots.push(await capture(page, name))
  await page.locator('.sd-service-row').first().hover()
  await page.locator('.sd-service-row').first().locator('.sd-service-config-copy').click()
  await page.waitForSelector('.sd-config-modal .sd-config-name')
  await page.fill('.sd-config-name', 'Catalog Narrow')
  const geometry = await configModalGeometry(page)
  assertModalAboveComposer(geometry, 'narrow copy dialog')
  assert.ok(geometry.body.scrollHeight > geometry.body.clientHeight, 'the narrow dialog body scrolls independently')
  assert.ok(geometry.name && geometry.name.top >= geometry.body.top - 1, 'the name field is visible on the first screen')
  await take('preview-640x744-config-dialog')
  await page.click('.sd-config-save')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'Catalog Narrow')
  assert.equal(await page.locator('.sd-service').count(), 14)
  await page.click('.sd-command-config-actions .sd-config-edit')
  await page.waitForSelector('.sd-config-modal .sd-config-name')
  await page.click('.sd-config-cancel')
  await page.waitForSelector('.sd-config-modal', { state: 'detached' })
  assert.equal(await page.locator('.sd-detail-name').innerText(), 'Catalog Narrow')
  assert.equal(await page.locator('.sd-service').count(), 14)
  await page.locator('.sd-service').first().click()
  await page.waitForFunction(() => document.querySelector('.sd-detail-name')?.textContent === 'CatalogApplication')
  await page.waitForFunction(() => document.querySelectorAll('.sd-log-line').length >= 400)
  await waitForBottom(page)
  const metrics = await collectMetrics(page)
  return { screenshots, metrics }
}

export async function runPreviewSuite(dependencies) {
  await fs.mkdir(screenshotRoot, { recursive: true })
  const browser = await dependencies.playwright.chromium.launch({
    executablePath: dependencies.chrome,
    headless: true,
  })
  const scenarios = [
    { name: 'preview-1000x744-dark-ansi', mode: 'ansi', theme: 'dark', width: 1000, height: 744, interactions: true },
    { name: 'preview-1000x744-light-plain', mode: 'plain', theme: 'light', width: 1000, height: 744 },
    { name: 'preview-1000x744-dark-plain', mode: 'plain', theme: 'dark', width: 1000, height: 744 },
    { name: 'preview-1000x744-light-ansi', mode: 'ansi', theme: 'light', width: 1000, height: 744 },
    { name: 'preview-640x744-dark-ansi', mode: 'ansi', theme: 'dark', width: 640, height: 744 },
    { name: 'preview-640x744-light-plain', mode: 'plain', theme: 'light', width: 640, height: 744 },
    { name: 'preview-650x744-dark-ansi-stored-560', mode: 'ansi', theme: 'dark', width: 650, height: 744, storedWidth: 560 },
    { name: 'preview-800x560-dark-plain', mode: 'plain', theme: 'dark', width: 800, height: 560 },
    { name: 'preview-800x560-dark-plain-stored-560', mode: 'plain', theme: 'dark', width: 800, height: 560, storedWidth: 560 },
  ]
  const screenshots = []
  const checks = []
  try {
    for (const scenario of scenarios) {
      const { context, page, errors } = await openScenario(browser, dependencies, scenario)
      try {
        await page.waitForFunction(() => document.querySelectorAll('.sd-service').length === 13, { timeout: 15000 })
        await page.waitForFunction(() => document.querySelectorAll('.sd-log-line').length >= 400, { timeout: 15000 })
        await waitForBottom(page)
        await page.waitForTimeout(100)
        if (scenario.interactions) await assertInactiveLayoutReturns(page)
        await waitForBottom(page)
        const metrics = await collectMetrics(page)
        assertBaseMetrics(metrics, scenario)
        await prepareScreenshotState(page)
        const screenshot = path.join(screenshotRoot, scenario.name + '.png')
        await page.screenshot({ path: screenshot })
        screenshots.push(screenshot)
        checks.push({
          name: scenario.name,
          mode: scenario.mode,
          theme: scenario.theme,
          viewport: `${scenario.width}x${scenario.height}`,
          services: metrics.serviceCount,
          logLines: metrics.logLineCount,
          ansiSpans: metrics.ansiSpanCount,
          logHeight: metrics.log.clientHeight,
          treeHeight: metrics.tree.clientHeight,
          treeScrollHeight: metrics.tree.scrollHeight,
          logScrollHeight: metrics.log.scrollHeight,
          viewAreaScrollHeight: metrics.viewArea.scrollHeight,
          viewAreaClientHeight: metrics.viewArea.clientHeight,
          composerTop: metrics.composerRect.top,
          consoleBottom: metrics.logRect.bottom,
          scrollBodyClientHeight: metrics.scrollBody.clientHeight,
          scrollBodyScrollHeight: metrics.scrollBody.scrollHeight,
          hostTopHeight: metrics.hostTopHeight,
          sidebarWidth: metrics.sidebarRect.width,
          consoleWidth: metrics.logRect.width,
          rootPaddingBottom: metrics.root.paddingBottom,
          consoleFontPx: metrics.log.fontSize,
        })
        if (scenario.interactions) {
          await runInteractions(page)
          await assertFallbackColors(page)
        }
        assert.deepEqual(errors, [], `${scenario.name}: browser errors`)
      } catch (error) {
        await page.screenshot({ path: path.join(screenshotRoot, scenario.name + '-failure.png') }).catch(() => {})
        throw error
      } finally {
        await context.close()
      }
    }
    const configFlows = [
      { name: 'preview-1000x744-dark-ansi-config-flow', mode: 'ansi', theme: 'dark', width: 1000, height: 744, run: runConfigFlow },
      { name: 'preview-640x744-dark-ansi-config-dialog', mode: 'ansi', theme: 'dark', width: 640, height: 744, run: runNarrowConfigFlow },
    ]
    for (const flow of configFlows) {
      const { context, page, errors } = await openScenario(browser, dependencies, flow)
      try {
        await page.waitForFunction(() => document.querySelectorAll('.sd-service').length === 13, { timeout: 15000 })
        await page.waitForFunction(() => document.querySelectorAll('.sd-log-line').length >= 400, { timeout: 15000 })
        await waitForBottom(page)
        const result = await flow.run(page)
        screenshots.push(...result.screenshots)
        assert.deepEqual(errors, [], `${flow.name}: browser errors`)
        checks.push({
          name: flow.name,
          mode: flow.mode,
          theme: flow.theme,
          viewport: `${flow.width}x${flow.height}`,
          services: result.metrics.serviceCount,
          logLines: result.metrics.logLineCount,
          logHeight: result.metrics.log.clientHeight,
          treeHeight: result.metrics.tree.clientHeight,
          viewAreaScrollHeight: result.metrics.viewAreaScrollHeight,
          viewAreaClientHeight: result.metrics.viewAreaClientHeight,
          composerTop: result.metrics.composerRect.top,
          consoleBottom: result.metrics.logRect.bottom,
          sidebarWidth: result.metrics.sidebarRect.width,
        })
      } catch (error) {
        await page.screenshot({ path: path.join(screenshotRoot, flow.name + '-failure.png') }).catch(() => {})
        throw error
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  const report = { generatedAt: new Date().toISOString(), screenshots, checks }
  await fs.writeFile(path.join(previewRoot, 'report.json'), JSON.stringify(report, null, 2))
  return report
}
