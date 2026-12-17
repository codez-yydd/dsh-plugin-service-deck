import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { temporaryRoot, testRoot } from '../helpers.js'
import { buildPreviewModel, previewMavenInstallLogs, PREVIEW_SERVICE_COUNT, PREVIEW_LANGUAGE_GROUPS } from './model.mjs'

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
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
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
        // Try the next known browser installation.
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
  if (scenario.prepareModel) scenario.prepareModel(model)
  const mavenLogData = {}
  for (const root of model.mavenRoots || []) {
    mavenLogData[root.id] = { true: {}, false: {} }
    for (const skipTests of [true, false]) {
      for (const outcome of ['succeeded', 'failed']) {
        mavenLogData[root.id][String(skipTests)][outcome] = previewMavenInstallLogs(root, skipTests, outcome)
      }
    }
  }
  await page.evaluate(({ model, locale, mavenLogData }) => {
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
      packageStates: model.packageStates,
      logsByService: model.logsByService,
      packageLogsByService: model.packageLogsByService,
      epochs: model.epochs,
      packageEpochs: model.packageEpochs,
      droppedByService: model.droppedByService,
      packageDroppedByService: model.packageDroppedByService,
      maven: JSON.parse(JSON.stringify(model.maven)),
      mavenRoots: JSON.parse(JSON.stringify(model.mavenRoots)),
      mavenWorkbench: JSON.parse(JSON.stringify(model.mavenWorkbench)),
      mavenSettingsRequests: [],
      mavenPrefsRequests: [],
      mavenInstallRequests: [],
      holdMaven: false,
      defaults: {},
      clones: {},
      nextClone: 1,
      configRequests: [],
      packageRequests: [],
      actionRequests: [],
      batchRequests: [],
      actionHolds: new Map(),
      actionFailures: {},
      actionDelays: {},
      freezeTransitions: new Set(),
      holdNextSync: false,
      syncHolds: [],
      syncCount: 0,
      holdAction(action, serviceId) {
        const key = action + ':' + serviceId
        if (!preview.actionHolds.has(key)) {
          let release
          const promise = new Promise((resolve) => { release = resolve })
          preview.actionHolds.set(key, { promise, release })
        }
        return key
      },
      releaseAction(action, serviceId) {
        const key = action + ':' + serviceId
        const hold = preview.actionHolds.get(key)
        if (!hold) return false
        preview.actionHolds.delete(key)
        hold.release()
        return true
      },
      releaseSync() {
        const hold = preview.syncHolds.shift()
        if (!hold) return false
        hold.release()
        return true
      },
      holdPackage: false,
      packageTimers: new Map(),
      // Independent scripts fixture: never added to baseServices, so the
      // original 15-service and language-group counts stay unchanged.
      scriptRules: { paths: [], folders: [], nextRule: 1 },
      scriptTemplates: [
        {
          id: 'script-0000000000000001', fileName: 'run.bat',
          relativePath: 'scum_toolkit_matrix/scripts/run.bat', directory: 'scum_toolkit_matrix/scripts', extension: '.bat',
          interpreter: 'cmd.exe', interpreterAvailable: true, interpreterReason: null,
          missingTools: [], technology: 'Windows 批处理', command: 'cmd.exe · scum_toolkit_matrix/scripts/run.bat',
        },
        {
          id: 'script-0000000000000002', fileName: 'run.sh',
          relativePath: 'scum_toolkit_matrix/scripts/run.sh', directory: 'scum_toolkit_matrix/scripts', extension: '.sh',
          interpreter: 'bash', interpreterAvailable: true, interpreterReason: null,
          missingTools: [], technology: 'Shell (bash)', command: 'bash · scum_toolkit_matrix/scripts/run.sh',
        },
        {
          id: 'script-0000000000000003', fileName: 'deploy.sh',
          relativePath: 'scum_toolkit_matrix/scripts/deploy/deploy.sh', directory: 'scum_toolkit_matrix/scripts/deploy', extension: '.sh',
          interpreter: 'bash', interpreterAvailable: true, interpreterReason: null,
          missingTools: [], technology: 'Shell (bash)', command: 'bash · scum_toolkit_matrix/scripts/deploy/deploy.sh',
        },
        {
          id: 'script-0000000000000004', fileName: 'run.bat',
          relativePath: 'scum_toolkit_server/scripts/run.bat', directory: 'scum_toolkit_server/scripts', extension: '.bat',
          interpreter: 'cmd.exe', interpreterAvailable: true, interpreterReason: null,
          missingTools: [], technology: 'Windows 批处理', command: 'cmd.exe · scum_toolkit_server/scripts/run.bat',
        },
        {
          id: 'script-0000000000000005', fileName: 'broken.sh',
          relativePath: 'scum_toolkit_server/tools/broken.sh', directory: 'scum_toolkit_server/tools', extension: '.sh',
          interpreter: null, interpreterAvailable: false, interpreterReason: 'missing-interpreter',
          missingTools: ['bash'], technology: 'Shell (bash)', command: 'bash · scum_toolkit_server/tools/broken.sh',
        },
        {
          id: 'script-0000000000000006', fileName: 'run.sh',
          relativePath: 'run.sh', directory: '.', extension: '.sh',
          interpreter: 'bash', interpreterAvailable: true, interpreterReason: null,
          missingTools: [], technology: 'Shell (bash)', command: 'bash · run.sh',
        },
      ],
    }
    window.__preview = preview
    window.__previewHelpers = helpers
    window.__previewSetState = (id, status, patch = {}) => {
      preview.states[id] = { ...(preview.states[id] || { status: 'idle', pid: null, phase: null, exitCode: null }), ...patch, status }
      return preview.states[id]
    }
    const response = (data) => new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    const failure = (code, message, status = 400) => new Response(JSON.stringify({ ok: false, error: { code, message } }), { status, headers: { 'Content-Type': 'application/json' } })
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
          services.push({ ...base, id: record.id, name: record.fields.name, runConfig: summaryFor(base, record.fields, 'clone', true) })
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
    const fieldsFromBody = (body) => cloneFields({ name: body.name, profiles: body.profiles, jvmOptions: body.jvmOptions, programArgs: body.programArgs, env: body.env })
    const logsFor = (serviceId, kind) => {
      const store = kind === 'package' ? preview.packageLogsByService : preview.logsByService
      return store[serviceId] || []
    }
    const appendLog = (serviceId, kind, stream, text) => {
      const store = kind === 'package' ? preview.packageLogsByService : preview.logsByService
      const logs = store[serviceId] || (store[serviceId] = [])
      const nextSeq = logs.reduce((highest, entry) => Math.max(highest, entry.seq), 0) + 1
      logs.push({ seq: nextSeq, stream, text, at: Date.now() })
      return nextSeq
    }
    const watchFor = (serviceId, after = 0, kind = 'run') => {
      const logs = logsFor(serviceId, kind)
      const entries = after > 0 ? logs.filter((entry) => entry.seq > after) : logs
      const states = kind === 'package' ? preview.packageStates : preview.states
      const epochs = kind === 'package' ? preview.packageEpochs : preview.epochs
      const dropped = kind === 'package' ? preview.packageDroppedByService : preview.droppedByService
      return {
        state: states[serviceId] || { status: 'idle', pid: null, phase: null },
        logs: {
          epoch: epochs[serviceId] ?? 1,
          entries,
          cursor: logs.length ? logs[logs.length - 1].seq : 0,
          dropped: dropped[serviceId] || 0,
          retained: logs.length,
          bytes: logs.reduce((total, entry) => total + new TextEncoder().encode(entry.text).length, 0),
          limit: { entries: 2000, bytes: 262144, lineBytes: 32768 },
        },
      }
    }
    const scriptRuleSet = () => ({
      paths: [...preview.scriptRules.paths],
      directories: preview.scriptRules.folders.map((rule) => rule.directory),
      folderRules: preview.scriptRules.folders.map((rule) => ({ ...rule })),
    })
    const buildScripts = () => preview.scriptTemplates.map((base) => {
      const excludedByPath = preview.scriptRules.paths.includes(base.relativePath)
      const matchedFolder = preview.scriptRules.folders
        .map((rule) => rule.directory)
        .filter((directory) => directory === '.' || base.relativePath.startsWith(directory + '/'))
        .sort((left, right) => right.length - left.length || left.localeCompare(right))[0] || null
      const excluded = excludedByPath || Boolean(matchedFolder)
      const available = Boolean(base.interpreterAvailable) && !excluded
      return {
        id: base.id,
        name: base.fileName,
        fileName: base.fileName,
        group: 'scripts',
        groupLabel: '脚本',
        technology: base.technology,
        relativePath: base.relativePath,
        description: '自定义脚本 · ' + base.fileName,
        command: base.command,
        missingTools: [...base.missingTools],
        hints: [],
        removed: false,
        script: {
          extension: base.extension,
          directory: base.directory,
          defaultCwd: base.directory,
          interpreter: base.interpreter,
          interpreterAvailable: base.interpreterAvailable,
          interpreterReason: base.interpreterReason,
          excluded,
          excludedByPath,
          excludedByFolder: matchedFolder,
          available,
          reason: excluded ? (excludedByPath ? 'excluded' : 'excluded-folder') : base.interpreterReason,
        },
        package: {
          supported: false,
          available: false,
          reason: 'unsupported-script',
          missingTools: [],
          command: null,
          cwd: null,
          expectedOutput: null,
        },
      }
    })
    const findPreviewTarget = (serviceId) =>
      buildServices().find((candidate) => candidate.id === serviceId)
      || buildScripts().find((candidate) => candidate.id === serviceId)
    const packageLines = (service, outcome) => {
      if (service.package.kind === 'maven') {
        return [
          '[INFO] Scanning for projects...',
          `[INFO] Reactor Build Order for ${service.relativePath}`,
          '[INFO] --- maven-resources-plugin:3.3.1:resources (default-resources) ---',
          '[INFO] --- maven-compiler-plugin:3.13.0:compile (default-compile) ---',
          outcome === 'failed' ? '[ERROR] Failed to execute goal on a synthetic preview fixture' : '[INFO] Building jar: target/scum-toolkit-service-0.1.0-SNAPSHOT.jar',
          outcome === 'failed' ? '[ERROR] BUILD FAILURE' : '[INFO] --- spring-boot-maven-plugin:3.5.14:repackage (repackage) ---',
          outcome === 'failed' ? '' : '[INFO] BUILD SUCCESS',
        ].filter(Boolean)
      }
      if (service.package.kind === 'dotnet') {
        return [
          '  正在确定要还原的项目…',
          '  ScumPanel -> scum_toolkit_panel/bin/Release/net8.0/ScumPanel.dll',
          outcome === 'failed' ? '  合成预览：发布阶段返回错误。' : '  ScumPanel -> scum_toolkit_panel/bin/Release/net8.0/publish/',
        ]
      }
      const script = service.package.command.split(' run ')[1]
      return [
        `> ${service.package.tool || 'pnpm'} run ${script}`,
        'vite v7.1.7 building for production...',
        '✓ 1842 modules transformed.',
        'dist/index.html                           0.62 kB │ gzip:  0.34 kB',
        outcome === 'failed' ? 'error during build: synthetic preview fixture failed' : 'dist/assets/index-B7x1synthetic.js     428.30 kB │ gzip: 138.12 kB',
        outcome === 'failed' ? '' : '✓ built in 3.42s',
      ].filter(Boolean)
    }
    const activePackage = (state) => state && ['starting', 'running'].includes(state.status)
    const finishPackage = (serviceId, outcome = 'succeeded') => {
      const state = preview.packageStates[serviceId]
      if (!activePackage(state)) return false
      const service = buildServices().find((candidate) => candidate.id === serviceId)
      if (!service) return false
      const lines = packageLines(service, outcome)
      lines.forEach((line, index) => {
        appendLog(serviceId, 'package', 'stdout', index === lines.length - 1 && outcome === 'succeeded' ? `\u001b[32m${line}\u001b[0m` : line)
      })
      const code = outcome === 'failed' ? 4 : 0
      appendLog(serviceId, 'package', 'system', outcome === 'failed' ? `[package failed] exit code ${code}` : '[package succeeded] exit code 0')
      preview.packageStates[serviceId] = {
        ...state,
        status: outcome === 'failed' ? 'failed' : 'succeeded',
        pid: null,
        exitCode: code,
        signal: null,
        error: null,
        endedAt: Date.now(),
      }
      return true
    }
    const startPackage = (serviceId, hold = false) => {
      const service = buildServices().find((candidate) => candidate.id === serviceId)
      if (!service || !service.package || !service.package.supported || !service.package.available) return { error: 'PACKAGE_UNAVAILABLE' }
      if (activePackage(preview.packageStates[serviceId])) return { shared: true }
      const pid = 64000 + (serviceId.length * 37)
      preview.packageLogsByService[serviceId] = []
      preview.packageDroppedByService[serviceId] = 0
      preview.packageEpochs[serviceId] = (preview.packageEpochs[serviceId] || 1) + 1
      appendLog(serviceId, 'package', 'system', `$ ${service.package.command}`)
      appendLog(serviceId, 'package', 'system', `[package started] ${service.package.command} (pid ${pid})`)
      preview.packageStates[serviceId] = {
        status: 'starting',
        pid,
        startedAt: Date.now(),
        endedAt: null,
        exitCode: null,
        signal: null,
        error: null,
        logEpoch: preview.packageEpochs[serviceId],
      }
      if (!hold && !preview.holdPackage) {
        const timer = setTimeout(() => {
          if (!activePackage(preview.packageStates[serviceId])) return
          preview.packageStates[serviceId] = { ...preview.packageStates[serviceId], status: 'running' }
          const second = setTimeout(() => finishPackage(serviceId, 'succeeded'), 420)
          preview.packageTimers.set(serviceId, second)
        }, 240)
        preview.packageTimers.set(serviceId, timer)
      }
      return { shared: false }
    }
    const startRun = (serviceId) => {
      const state = preview.states[serviceId]
      if (state && ['starting', 'running', 'stopping'].includes(state.status)) return false
      const service = findPreviewTarget(serviceId)
      appendLog(serviceId, 'run', 'system', `$ ${service ? service.command : 'launch'}`)
      appendLog(serviceId, 'run', 'system', `[started] ${service ? service.command : 'launch'} (pid 89123)`)
      if (service?.script) {
        appendLog(serviceId, 'run', 'stdout', `${service.script.extension === '.sh' ? 'Shell' : '批处理'}输出 · 中文示例`)
        appendLog(serviceId, 'run', 'stderr', '标准错误流 · 中文示例')
      }
      preview.states[serviceId] = { status: 'starting', pid: 89123, phase: null, exitCode: null, error: null, logEpoch: preview.epochs[serviceId] || 1 }
      setTimeout(() => {
        if (!preview.freezeTransitions.has(serviceId) && preview.states[serviceId] && preview.states[serviceId].status === 'starting') {
          preview.states[serviceId] = { ...preview.states[serviceId], status: 'running' }
          appendLog(serviceId, 'run', 'stdout', 'Preview worker ready on port 8080')
        }
      }, 180)
      return true
    }
    const runActionOutcome = async (action, serviceId) => {
      const service = findPreviewTarget(serviceId)
      if (!service) return { ok: false, error: { code: 'SERVICE_NOT_FOUND', message: 'The service is no longer present.' } }
      const actionKey = action + ':' + serviceId
      const hold = preview.actionHolds.get(actionKey)
      if (hold) await hold.promise
      const delay = Number(preview.actionDelays[actionKey] || preview.actionDelays[action] || 0)
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      const failureSpec = preview.actionFailures[actionKey] || preview.actionFailures[action]
      if (failureSpec) {
        return {
          ok: false,
          error: {
            code: failureSpec.code || 'PREVIEW_ACTION_FAILED',
            message: failureSpec.message || 'Preview action failed.',
          },
        }
      }
      if (action !== 'stop' && service.script) {
        if (service.script.excluded) {
          return { ok: false, error: { code: 'SCRIPT_EXCLUDED', message: '该脚本已排除；恢复后再启动或重启。' } }
        }
        if (!service.script.interpreterAvailable) {
          return {
            ok: false,
            error: {
              code: service.missingTools?.length ? 'MISSING_TOOL' : 'SCRIPT_UNAVAILABLE',
              message: '脚本解释器不可用。',
            },
          }
        }
      }
      if (action === 'start') {
        if (!startRun(serviceId)) return { ok: false, error: { code: 'SERVICE_ALREADY_RUNNING', message: 'That service is already running.' } }
      } else if (action === 'stop') {
        const current = preview.states[serviceId]
        if (!current || !['starting', 'running', 'stopping'].includes(current.status)) {
          return { ok: false, error: { code: 'SERVICE_NOT_RUNNING', message: 'That service is not running.' } }
        }
        preview.states[serviceId] = { ...current, status: 'stopping' }
        setTimeout(() => {
          if (preview.freezeTransitions.has(serviceId)) return
          preview.states[serviceId] = { ...preview.states[serviceId], status: 'stopped', pid: null, exitCode: 0 }
          appendLog(serviceId, 'run', 'system', '[stopped] process tree exited')
        }, 120)
      } else {
        startRun(serviceId)
      }
      return { ok: true }
    }
    window.fetch = async (url, init = {}) => {
      const body = JSON.parse(init.body || '{}')
      if (body.action === 'catalog') {
        return response({
          services: buildServices(),
          states: preview.states,
          packageStates: preview.packageStates,
          workspace: preview.model.workspace,
          stats: preview.model.stats,
          warnings: preview.model.warnings,
          maven: preview.maven,
          mavenRoots: preview.mavenRoots,
          mavenWorkbench: preview.mavenWorkbench,
          scripts: buildScripts(),
          scriptRules: scriptRuleSet(),
        })
      }
      if (body.action === 'sync') {
        preview.syncCount += 1
        const snapshot = {
          states: JSON.parse(JSON.stringify(preview.states)),
          packageStates: JSON.parse(JSON.stringify(preview.packageStates)),
        }
        const data = { states: snapshot.states, packageStates: snapshot.packageStates }
        if (body.watch) data.watch = watchFor(body.watch.serviceId, Number.isFinite(body.watch.after) ? body.watch.after : 0, 'run')
        if (body.packageWatch) data.packageWatch = watchFor(body.packageWatch.serviceId, Number.isFinite(body.packageWatch.after) ? body.packageWatch.after : 0, 'package')
        if (preview.holdNextSync) {
          preview.holdNextSync = false
          let release
          const wait = new Promise((resolve) => { release = resolve })
          preview.syncHolds.push({ release })
          await wait
        }
        return response(data)
      }
      if (body.action === 'package') {
        preview.packageRequests.push(JSON.parse(JSON.stringify(body)))
        const allowed = Object.keys(body).every((key) => ['action', 'sessionId', 'serviceId'].includes(key))
        if (!allowed) return failure('VALIDATION_ERROR', 'Unexpected request field.', 400)
        const service = buildServices().find((candidate) => candidate.id === body.serviceId)
        if (!service) return failure('SERVICE_NOT_FOUND', 'The service is no longer present.', 404)
        if (!service.package || !service.package.supported || !service.package.available) {
          return failure('PACKAGE_UNAVAILABLE', 'Packaging is unavailable for this service.', 409)
        }
        const started = startPackage(body.serviceId)
        if (started.error) return failure(started.error, 'Packaging is unavailable for this service.', 409)
        return response({ shared: started.shared, packageStates: preview.packageStates, packageWatch: watchFor(body.serviceId, 0, 'package') })
      }
      if (body.action === 'packageClear') {
        preview.packageLogsByService[body.serviceId] = []
        preview.packageDroppedByService[body.serviceId] = 0
        return response({ packageStates: preview.packageStates, packageWatch: watchFor(body.serviceId, 0, 'package') })
      }
      if (body.action === 'start' || body.action === 'stop' || body.action === 'restart') {
        preview.actionRequests.push(JSON.parse(JSON.stringify(body)))
        const outcome = await runActionOutcome(body.action, body.serviceId)
        if (!outcome.ok) return failure(outcome.error.code, outcome.error.message, outcome.error.code === 'SERVICE_NOT_FOUND' ? 404 : 409)
        return response({ states: preview.states })
      }
      if (body.action === 'batchStart' || body.action === 'batchRestart') {
        const allowed = Object.keys(body).every((key) => ['action', 'sessionId', 'serviceIds'].includes(key))
        if (!allowed) return failure('VALIDATION_ERROR', 'Unexpected request field.', 400)
        const ids = body.serviceIds
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 700 || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) {
          return failure('VALIDATION_ERROR', 'Invalid serviceIds.', 400)
        }
        preview.batchRequests.push(JSON.parse(JSON.stringify(body)))
        const runAction = body.action === 'batchStart' ? 'start' : 'restart'
        const results = new Array(ids.length)
        let cursor = 0
        const worker = async () => {
          while (cursor < ids.length) {
            const index = cursor
            cursor += 1
            const outcome = await runActionOutcome(runAction, ids[index])
            results[index] = outcome.ok
              ? { serviceId: ids[index], ok: true }
              : { serviceId: ids[index], ok: false, error: outcome.error }
            // Yield between targets so independent per-target outcomes stay
            // observable while a held target keeps the report in-flight.
            await new Promise((resolve) => setTimeout(resolve, 12))
          }
        }
        await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker))
        const states = {}
        for (const result of results) {
          if (!result.ok) continue
          const latest = preview.states[result.serviceId] || { status: 'idle', pid: null }
          result.state = latest
          states[result.serviceId] = latest
        }
        return response({ action: runAction, results, states })
      }
      if (body.action === 'scriptExclude' || body.action === 'scriptFolderExclude') {
        const allowed = ['action', 'sessionId', 'scriptId', 'excluded']
        if (!Object.keys(body).every((key) => allowed.includes(key)) || typeof body.excluded !== 'boolean') {
          return failure('VALIDATION_ERROR', 'Invalid script exclusion request.', 400)
        }
        preview.scriptExclusionRequests = preview.scriptExclusionRequests || []
        preview.scriptExclusionRequests.push(JSON.parse(JSON.stringify(body)))
        const script = buildScripts().find((candidate) => candidate.id === body.scriptId)
        if (!script) return failure('SCRIPT_NOT_FOUND', '该脚本不在当前工作区的扫描结果中。', 404)
        if (body.action === 'scriptExclude') {
          const values = new Set(preview.scriptRules.paths)
          if (body.excluded) values.add(script.relativePath)
          else values.delete(script.relativePath)
          preview.scriptRules.paths = [...values].sort()
          return response({ scriptId: body.scriptId, scripts: buildScripts(), scriptRules: scriptRuleSet() })
        }
        if (body.excluded) {
          if (!preview.scriptRules.folders.some((rule) => rule.directory === script.script.directory)) {
            preview.scriptRules.folders.push({ id: `script-rule-${String(preview.scriptRules.nextRule++).padStart(4, '0')}`, directory: script.script.directory })
          }
        } else {
          const matched = preview.scriptRules.folders
            .filter((rule) => rule.directory === '.' || script.relativePath.startsWith(rule.directory + '/'))
            .sort((left, right) => right.directory.length - left.directory.length || left.directory.localeCompare(right.directory))[0]
          if (matched) preview.scriptRules.folders = preview.scriptRules.folders.filter((rule) => rule.id !== matched.id)
        }
        return response({ scriptId: body.scriptId, scripts: buildScripts(), scriptRules: scriptRuleSet() })
      }
      if (body.action === 'scriptFolderRuleRestore') {
        const allowed = ['action', 'sessionId', 'ruleId']
        if (!Object.keys(body).every((key) => allowed.includes(key))) return failure('VALIDATION_ERROR', 'Invalid rule restore request.', 400)
        const rule = preview.scriptRules.folders.find((candidate) => candidate.id === body.ruleId)
        if (!rule) return failure('SCRIPT_RULE_NOT_FOUND', '该文件夹排除规则已不存在。', 404)
        preview.scriptRules.folders = preview.scriptRules.folders.filter((candidate) => candidate.id !== rule.id)
        return response({ ruleId: body.ruleId, directory: rule.directory, scripts: buildScripts(), scriptRules: scriptRuleSet() })
      }
      if (body.action === 'clear') {
        preview.logsByService[body.serviceId] = []
        preview.droppedByService[body.serviceId] = 0
        return response({ states: preview.states, watch: watchFor(body.serviceId, 0, 'run') })
      }
      if (body.action === 'configGet') {
        preview.configRequests.push({ action: 'configGet', serviceId: body.serviceId })
        const services = buildServices()
        const service = services.find((candidate) => candidate.id === body.serviceId)
        if (!service) return failure('CONFIG_NOT_FOUND', 'The run configuration no longer exists.', 404)
        if (!service.runConfig) return failure('CONFIG_UNSUPPORTED', 'Only Java services have run configurations.', 400)
        return response(detailFor(service, services))
      }
      if (body.action === 'configSave') {
        const service = buildServices().find((candidate) => candidate.id === body.serviceId)
        if (!service || !service.runConfig) return failure('CONFIG_NOT_FOUND', 'The run configuration no longer exists.', 404)
        const fields = fieldsFromBody(body)
        if (!fields.name || !fields.name.trim()) return failure('CONFIG_NAME_INVALID', 'The configuration name must not be empty.', 400)
        if (service.runConfig.kind === 'clone') preview.clones[body.serviceId].fields = fields
        else preview.defaults[body.serviceId] = fields
        return response({ serviceId: body.serviceId, kind: service.runConfig.kind, name: fields.name, customized: true })
      }
      if (body.action === 'configCreate') {
        const services = buildServices()
        const source = services.find((candidate) => candidate.id === body.sourceServiceId)
        if (!source || !source.runConfig) return failure('CONFIG_NOT_FOUND', 'The source Java configuration no longer exists.', 404)
        const fields = fieldsFromBody(body)
        if (!fields.name || !fields.name.trim()) return failure('CONFIG_NAME_INVALID', 'The configuration name must not be empty.', 400)
        const id = `cfg-preview-${preview.nextClone++}`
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
      if (body.action === 'mavenSettingsSave') {
        const allowed = ['action', 'sessionId', 'mavenHome', 'javaHome', 'userSettings']
        if (!Object.keys(body).every((key) => allowed.includes(key))) return failure('VALIDATION_ERROR', 'Unexpected field for Maven settings.', 400)
        preview.mavenSettingsRequests.push(JSON.parse(JSON.stringify(body)))
        const settings = {
          mavenHome: String(body.mavenHome ?? '').trim(),
          javaHome: String(body.javaHome ?? '').trim(),
          userSettings: String(body.userSettings ?? '').trim(),
        }
        if (settings.mavenHome && /(?:invalid|not-a-maven)/i.test(settings.mavenHome)) {
          return new Response(JSON.stringify({ ok: false, error: { code: 'MAVEN_SETTINGS_INVALID', message: 'Maven 安装目录无效', details: { field: 'mavenHome', reason: 'invalid-maven-home' } } }), { status: 400, headers: { 'Content-Type': 'application/json' } })
        }
        preview.maven = {
          settings,
          resolved: {
            ok: true,
            reason: null,
            missingTools: [],
            field: null,
            message: null,
            mavenSource: settings.mavenHome ? 'configured' : 'path',
            mavenHome: settings.mavenHome || 'D:/synthetic/tools/apache-maven-3.10.1',
            mvnPath: `${settings.mavenHome || 'D:/synthetic/tools/apache-maven-3.10.1'}/bin/mvn.cmd`,
            route: 'classworlds',
            javaSource: settings.javaHome ? 'configured' : 'path',
            javaHome: settings.javaHome || null,
            userSettings: settings.userSettings || null,
          },
        }
        return response({ saved: true, maven: preview.maven })
      }
      if (body.action === 'mavenPrefsSave' || body.action === 'mavenInstall') {
        const allowed = ['action', 'sessionId', 'rootId', 'skipTests']
        if (!Object.keys(body).every((key) => allowed.includes(key)) || typeof body.skipTests !== 'boolean') {
          return failure('VALIDATION_ERROR', 'Invalid Maven workbench request.', 400)
        }
        const root = preview.mavenRoots.find((candidate) => candidate.id === body.rootId)
        if (!root) return failure('MAVEN_ROOT_NOT_FOUND', '该 Maven 根项目已不在工作区中。', 404)
        if (body.action === 'mavenPrefsSave') {
          preview.mavenPrefsRequests.push(JSON.parse(JSON.stringify(body)))
          preview.mavenWorkbench = { ...preview.mavenWorkbench, skipTests: body.skipTests, selectedRootId: root.id }
          return response({ mavenWorkbench: preview.mavenWorkbench })
        }
        preview.mavenInstallRequests.push(JSON.parse(JSON.stringify(body)))
        preview.mavenWorkbench = { ...preview.mavenWorkbench, skipTests: body.skipTests, selectedRootId: root.id }
        const epoch = (preview.packageEpochs[root.id] || 1) + 1
        preview.packageEpochs[root.id] = epoch
        const full = mavenLogData[root.id][String(body.skipTests)].succeeded
        const partial = full.slice(0, 10).map((entry) => ({ ...entry, seq: entry.seq + 1000 * epoch }))
        preview.packageLogsByService[root.id] = partial
        preview.packageDroppedByService[root.id] = 0
        preview.packageStates[root.id] = {
          status: 'running',
          pid: 65002,
          startedAt: Date.now(),
          endedAt: null,
          exitCode: null,
          signal: null,
          error: null,
          logEpoch: epoch,
        }
        const finish = (outcome = 'succeeded') => {
          if (!preview.packageStates[root.id] || !['starting', 'running'].includes(preview.packageStates[root.id].status)) return false
          const entries = mavenLogData[root.id][String(body.skipTests)][outcome].map((entry) => ({ ...entry, seq: entry.seq + 1000 * epoch }))
          preview.packageLogsByService[root.id] = entries
          preview.packageStates[root.id] = {
            ...preview.packageStates[root.id],
            status: outcome,
            pid: null,
            endedAt: Date.now(),
            exitCode: outcome === 'failed' ? 2 : 0,
          }
          return true
        }
        window.__previewFinishMaven = finish
        if (!preview.holdMaven) {
          const timer = setTimeout(() => finish('succeeded'), 700)
          preview.packageTimers.set(root.id, timer)
        }
        return response({
          rootId: root.id,
          skipTests: body.skipTests,
          shared: false,
          mavenWorkbench: preview.mavenWorkbench,
          packageStates: preview.packageStates,
          packageWatch: watchFor(root.id, 0, 'package'),
        })
      }
      return response({ states: preview.states, packageStates: preview.packageStates })
    }
    window.__previewSetState = (serviceId, status, options = {}) => {
      const pid = status === 'running' || status === 'starting' ? (options.pid || 89123) : null
      preview.states[serviceId] = {
        status,
        pid,
        phase: options.phase || null,
        exitCode: options.exitCode ?? (status === 'exited' ? 1 : null),
        error: options.error || null,
        logEpoch: preview.epochs[serviceId] ?? 1,
      }
    }
    window.__previewSetPackageState = (serviceId, status, withLogs = false) => {
      const service = buildServices().find((candidate) => candidate.id === serviceId)
      preview.packageStates[serviceId] = {
        status,
        pid: status === 'starting' || status === 'running' ? 65001 : null,
        startedAt: Date.now(),
        endedAt: null,
        exitCode: status === 'succeeded' ? 0 : status === 'failed' ? 4 : null,
        signal: null,
        error: null,
        logEpoch: preview.packageEpochs[serviceId] ?? 1,
      }
      if (withLogs && service && service.package) {
        preview.packageEpochs[serviceId] = (preview.packageEpochs[serviceId] || 1) + 1
        preview.packageLogsByService[serviceId] = []
        appendLog(serviceId, 'package', 'system', `$ ${service.package.command}`)
        appendLog(serviceId, 'package', 'system', `[package started] ${service.package.command} (pid 65001)`)
      }
    }
    window.__previewFinishPackage = finishPackage
    window.__previewAddRunLogs = (serviceId, count) => {
      const logs = preview.logsByService[serviceId] || (preview.logsByService[serviceId] = [])
      let sequence = logs.reduce((highest, entry) => Math.max(highest, entry.seq), 0)
      for (let index = 0; index < count; index += 1) {
        sequence += 1
        logs.push({ seq: sequence, stream: 'stdout', text: `19:25:${String(index % 60).padStart(2, '0')}.120 [preview-stream] INFO com.scum.toolkit.PreviewStream - preview-follow-line ${sequence}`, at: Date.now() })
      }
      return logs.length
    }
    window.__previewRoot = window.ReactDOM.createRoot(document.getElementById('viewArea'))
    window.__previewRoot.render(window.React.createElement(helpers.ServiceDeckView, {
      sessionId: 'browser-preview',
      t,
      localeService: null,
    }))
  }, { model, locale: scenario.locale || 'zh', mavenLogData })
  return { context, page, errors }
}

async function collectMetrics(page, name) {
  return page.evaluate((scenarioName) => {
    const rect = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const box = element.getBoundingClientRect()
      return { x: box.x, y: box.y, top: box.top, right: box.right, bottom: box.bottom, left: box.left, width: box.width, height: box.height }
    }
    const text = (selector) => document.querySelector(selector)?.innerText || ''
    const style = (selector) => {
      const element = document.querySelector(selector)
      return element ? window.getComputedStyle(element) : null
    }
    const viewArea = document.getElementById('viewArea')
    const scrollBody = document.querySelector('[data-conversation-scroll]')
    const root = document.querySelector('.sd-root')
    const sidebar = document.querySelector('.sd-sidebar')
    const detail = document.querySelector('.sd-work-main')
    const tree = document.querySelector('.sd-tree, .sd-maven-root-list')
    const log = document.querySelector('.sd-log-viewport')
    const workScroll = document.querySelector('.sd-work-scroll')
    const logPanel = document.querySelector('.sd-log-panel')
    const composer = document.querySelector('.composer')
    const rootStyle = root ? window.getComputedStyle(root) : null
    const logStyle = style('.sd-log-viewport')
    const groups = [...document.querySelectorAll('.sd-tree .sd-group')].map((group) => {
      const head = group.querySelector('.sd-group-head')
      const items = group.querySelector('.sd-group-items')
      return {
        key: group.getAttribute('data-language'),
        expanded: head?.getAttribute('aria-expanded'),
        active: head?.getAttribute('aria-pressed'),
        itemsHidden: items ? items.hidden : null,
        visibleRows: items ? [...items.querySelectorAll('.sd-service')].filter((node) => node.offsetParent !== null).length : 0,
      }
    })
    const serviceRows = [...document.querySelectorAll('.sd-service')].map((button) => ({
      id: button.closest('.sd-service-row')?.getAttribute('data-service-id'),
      visible: button.offsetParent !== null,
      name: button.querySelector('.sd-service-name')?.textContent || '',
      path: button.querySelector('.sd-service-path')?.textContent || '',
      nameTruncated: (() => {
        const label = button.querySelector('.sd-service-name')
        return label ? label.scrollWidth > label.clientWidth + 1 : false
      })(),
      selected: button.getAttribute('aria-current') === 'true',
    }))
    const scriptRows = [...document.querySelectorAll('.sd-script-row')].map((row) => {
      const button = row.querySelector('.sd-script-service')
      const name = row.querySelector('.sd-script-name')
      const quick = row.querySelector('.sd-script-row-action')
      const badge = row.querySelector('.sd-script-badge')
      const rowBox = row.getBoundingClientRect()
      const buttonBox = button?.getBoundingClientRect()
      const quickBox = quick?.getBoundingClientRect()
      return {
        id: row.getAttribute('data-script-id'),
        name: name?.textContent || '',
        dir: row.querySelector('.sd-script-dir')?.textContent || '',
        excluded: row.getAttribute('data-script-excluded'),
        badge: badge?.textContent || '',
        selected: button?.getAttribute('aria-current') === 'true',
        visible: row.offsetParent !== null,
        path: button?.getAttribute('aria-label') || '',
        nameTruncated: name ? name.scrollWidth > name.clientWidth + 1 : false,
        nameWidth: name?.clientWidth || 0,
        rowWidth: rowBox.width,
        rowHeight: rowBox.height,
        quickVisible: quick ? quick.offsetParent !== null : false,
        quickRight: quickBox?.right ?? null,
        rowRight: rowBox.right,
        quickLabel: quick?.innerText || '',
      }
    })
    const mavenRows = [...document.querySelectorAll('.sd-maven-root-row')].map((button) => ({
      text: button.innerText,
      active: button.getAttribute('aria-current') === 'true',
      disabled: button.disabled,
    }))
    return {
      name: scenarioName,
      view: document.querySelector('.sd-shell')?.getAttribute('data-sd-view') || null,
      viewAreaScrollHeight: viewArea?.scrollHeight || 0,
      viewAreaClientHeight: viewArea?.clientHeight || 0,
      viewAreaScrollWidth: viewArea?.scrollWidth || 0,
      viewAreaClientWidth: viewArea?.clientWidth || 0,
      scrollBodyScrollHeight: scrollBody?.scrollHeight || 0,
      scrollBodyClientHeight: scrollBody?.clientHeight || 0,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
      rootBackground: rootStyle?.backgroundColor || '',
      rootColor: rootStyle?.color || '',
      rootPaddingBottom: rootStyle?.paddingBottom || '',
      rootRect: rect('.sd-root'),
      toolbarRect: rect('.sd-toolbar'),
      sidebarRect: rect('.sd-sidebar'),
      detailRect: rect('.sd-work-main'),
      treeRect: rect('.sd-tree, .sd-maven-root-list'),
      logRect: rect('.sd-log-viewport'),
      logPanelRect: rect('.sd-log-panel'),
      workScrollRect: rect('.sd-work-scroll'),
      workScrollClientHeight: workScroll?.clientHeight ?? null,
      workScrollScrollHeight: workScroll?.scrollHeight ?? null,
      workScrollScrollTop: workScroll?.scrollTop ?? null,
      workScrollClientWidth: workScroll?.clientWidth ?? null,
      workScrollScrollWidth: workScroll?.scrollWidth ?? null,
      workScrollMaxHeight: workScroll ? window.getComputedStyle(workScroll).maxHeight : null,
      logClientHeight: log?.clientHeight ?? null,
      logScrollHeight: log?.scrollHeight ?? null,
      logClientWidth: log?.clientWidth ?? null,
      logScrollWidth: log?.scrollWidth ?? null,
      logScrollTop: log?.scrollTop ?? null,
      logScrollLeft: log?.scrollLeft ?? null,
      logWrapPressed: document.querySelector('.sd-log-wrap')?.getAttribute('aria-pressed') ?? null,
      logFollowPressed: document.querySelector('.sd-log-follow')?.getAttribute('aria-pressed') ?? null,
      logOverflowAnchor: logStyle?.overflowAnchor ?? '',
      logRowDomCount: document.querySelectorAll('.sd-log-viewport .sd-log-line').length,
      logRowFirstSeq: (() => {
        const row = document.querySelector('.sd-log-viewport .sd-log-line')
        return row ? Number(row.getAttribute('data-log-seq')) : null
      })(),
      logRowLastSeq: (() => {
        const rows = document.querySelectorAll('.sd-log-viewport .sd-log-line')
        return rows.length ? Number(rows[rows.length - 1].getAttribute('data-log-seq')) : null
      })(),
      logFirstVisibleSeq: (() => {
        if (!log) return null
        const top = log.getBoundingClientRect().top
        const row = [...document.querySelectorAll('.sd-log-viewport .sd-log-line')].find((candidate) => candidate.getBoundingClientRect().bottom > top)
        return row ? Number(row.getAttribute('data-log-seq')) : null
      })(),
      logFirstVisibleOffset: (() => {
        if (!log) return null
        const top = log.getBoundingClientRect().top
        const row = [...document.querySelectorAll('.sd-log-viewport .sd-log-line')].find((candidate) => candidate.getBoundingClientRect().bottom > top)
        return row ? Math.round((row.getBoundingClientRect().top - top) * 100) / 100 : null
      })(),
      logRedSeqs: [...document.querySelectorAll('.sd-log-viewport .sd-log-line')].filter((row) =>
        [...row.querySelectorAll('.sd-log-text span')].some((part) => (part.style.color || '').includes('--sd-ansi-red'))).map((row) => Number(row.getAttribute('data-log-seq'))),
      logGreenSeqs: [...document.querySelectorAll('.sd-log-viewport .sd-log-line')].filter((row) =>
        [...row.querySelectorAll('.sd-log-text span')].some((part) => (part.style.color || '').includes('--sd-ansi-green'))).map((row) => Number(row.getAttribute('data-log-seq'))),
      logFlexGrow: logPanel ? window.getComputedStyle(logPanel).flexGrow : null,
      logFlexBasis: logPanel ? window.getComputedStyle(logPanel).flexBasis : null,
      logViewportHeightStyle: log ? window.getComputedStyle(log).height : null,
      mavenLastModuleRect: rect('.sd-maven-modules > li:last-child'),
      mavenModulesRect: rect('.sd-maven-modules'),
      commandBodies: [...document.querySelectorAll('.sd-command-body')].map((element) => {
        const box = element.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, height: box.height }
      }),
      composerTop: composer ? composer.getBoundingClientRect().top : window.innerHeight,
      sidebarOverflow: sidebar ? sidebar.scrollWidth > sidebar.clientWidth + 1 : false,
      detailOverflow: detail ? detail.scrollWidth > detail.clientWidth + 1 : false,
      treeOverflow: tree ? tree.scrollWidth > tree.clientWidth + 1 : false,
      toolbarOverflow: (() => {
        const element = document.querySelector('.sd-toolbar')
        return element ? element.scrollWidth > element.clientWidth + 1 : false
      })(),
      toolbarText: text('.sd-toolbar'),
      toolbarSummaryCount: document.querySelectorAll('.sd-toolbar-summary').length,
      brandMarkCount: document.querySelectorAll('.sd-brand-mark').length,
      workspaceText: text('.sd-toolbar-workspace'),
      sideSummary: text('.sd-summary-text'),
      groups,
      serviceRows,
      visibleServiceRows: serviceRows.filter((row) => row.visible).length,
      scriptRows,
      scriptGroups: [...document.querySelectorAll('.sd-script-group')].map((section) => {
        const head = section.querySelector(':scope > .sd-script-group-head')
        return {
          key: section.getAttribute('data-script-dir'),
          label: head?.querySelector('.sd-group-label')?.textContent || '',
          expanded: head?.getAttribute('aria-expanded') || null,
          count: head?.querySelector('.sd-group-count')?.textContent || '',
          running: head?.querySelector('.sd-script-dir-running-text')?.textContent || '',
          visible: section.offsetParent !== null,
        }
      }),
      visibleScriptRows: [...document.querySelectorAll('.sd-script-row')].filter((row) => row.offsetParent !== null).length,
      scriptTabText: text('.sd-view-tab-scripts'),
      scriptOverviewText: text('.sd-script-overview'),
      scriptRuleTexts: [...document.querySelectorAll('.sd-script-rule-chip')].map((node) => node.innerText),
      scriptInfoGrid: [...document.querySelectorAll('.sd-script-info-item')].map((item) => {
        const label = item.querySelector('.sd-script-info-label')?.getBoundingClientRect()
        const value = item.querySelector('.sd-script-info-value')?.getBoundingClientRect()
        return {
          text: item.innerText,
          gap: label && value ? Math.max(0, value.top - label.bottom) : null,
          labelBottom: label?.bottom ?? null,
          valueTop: value?.top ?? null,
        }
      }),
      groupOverviewHeading: text('.sd-group-heading h3'),
      groupOverviewRows: [...document.querySelectorAll('.sd-service-list-row')].map((row) => row.innerText),
      selectedServiceId: detail?.getAttribute('data-service-id') || null,
      selectedServiceName: text('.sd-detail-name'),
      selectedPath: text('.sd-detail-path'),
      detailText: detail?.innerText || '',
      logPanelCount: document.querySelectorAll('.sd-log-panel').length,
      logLauncherText: text('.sd-log-launcher'),
      logLauncherLabelCount: document.querySelectorAll('.sd-log-launcher-label').length,
      logTabTexts: [...document.querySelectorAll('.sd-log-tab')].map((button) => button.innerText),
      activeLogTab: document.querySelector('.sd-log-tab.is-active')?.innerText || null,
      activeLogTabKind: document.querySelector('.sd-log-tab.is-active')?.classList.contains('sd-log-tab-package') ? 'package' : (document.querySelector('.sd-log-tab.is-active')?.classList.contains('sd-log-tab-run') ? 'run' : null),
      logText: log ? log.innerText : '',
      logFontSize: logStyle?.fontSize || '',
      logTabFontSize: style('.sd-log-line')?.fontSize || '',
      logBottom: log ? log.getBoundingClientRect().bottom : null,
      configCopyCount: document.querySelectorAll('.sd-config-copy').length,
      configEditCount: document.querySelectorAll('.sd-config-edit').length,
      runStartDisabled: document.querySelector('.sd-run-start')?.disabled ?? null,
      runStopDisabled: document.querySelector('.sd-run-stop')?.disabled ?? null,
      runRestartDisabled: document.querySelector('.sd-run-restart')?.disabled ?? null,
      packageActionDisabled: document.querySelector('.sd-package-action')?.disabled ?? null,
      bulkPinned: document.querySelector('.sd-bulk-main')?.getAttribute('data-multi-pinned') ?? null,
      bulkActionCount: document.querySelectorAll('.sd-bulk-action').length,
      bulkExitCount: document.querySelectorAll('.sd-bulk-exit').length,
      runCommandExpanded: document.querySelector('.sd-command-toggle-run')?.getAttribute('aria-expanded') || null,
      mavenRows,
      mavenHeading: text('.sd-maven-heading h3'),
      mavenHeadingMeta: text('.sd-maven-heading-meta'),
      mavenModuleRows: document.querySelectorAll('.sd-maven-module-row').length,
      mavenModulesSummary: text('.sd-maven-modules-summary'),
      mavenContext: text('.sd-maven-context'),
      mavenCommand: text('.sd-maven-command code'),
      mavenOutput: text('.sd-maven-output'),
      mavenInstallDisabled: document.querySelector('.sd-maven-install')?.disabled ?? null,
      mavenInstallText: text('.sd-maven-install'),
      mavenSkipChecked: document.querySelector('.sd-switch input')?.checked ?? null,
      mavenLogPanel: document.querySelectorAll('.sd-log-panel').length,
    }
  }, name)
}

function assertNoOverflow(metrics, label) {
  assert.equal(metrics.scrollY, 0, `${label}: page must not scroll vertically`)
  assert.ok(metrics.documentWidth <= metrics.innerWidth + 1, `${label}: document overflows horizontally (${metrics.documentWidth} > ${metrics.innerWidth})`)
  assert.ok(metrics.documentHeight <= metrics.innerHeight + 1, `${label}: document overflows vertically (${metrics.documentHeight} > ${metrics.innerHeight})`)
  assert.equal(metrics.viewAreaScrollHeight, metrics.viewAreaClientHeight, `${label}: host view area must contain its content`)
  assert.ok(metrics.viewAreaScrollWidth <= metrics.viewAreaClientWidth + 1, `${label}: host view area overflows horizontally`)
  assert.equal(metrics.sidebarOverflow, false, `${label}: sidebar overflows horizontally`)
  assert.equal(metrics.detailOverflow, false, `${label}: work pane overflows horizontally`)
  assert.equal(metrics.treeOverflow, false, `${label}: tree overflows horizontally`)
  assert.equal(metrics.toolbarOverflow, false, `${label}: toolbar overflows horizontally`)
  assert.ok(metrics.sidebarRect && metrics.sidebarRect.width >= 120, `${label}: sidebar must keep a usable width`)
  assert.ok(metrics.detailRect && metrics.detailRect.width >= 180, `${label}: work pane must keep a usable width`)
  assert.ok(metrics.sidebarRect.right <= metrics.detailRect.left + 1, `${label}: sidebar and work pane must not overlap`)
  if (metrics.logRect) {
    assert.ok(metrics.logRect.height >= 48, `${label}: log viewport must remain usable`)
    assert.ok(metrics.logRect.bottom <= metrics.composerTop + 1, `${label}: an open log viewport must not be covered by the composer`)
  }
}

async function withScenario(browser, dependencies, scenario, body, screenshots, checks, failures) {
  const scenarioName = scenario.scenarioName || scenario.name || 'scenario'
  const session = await openScenario(browser, dependencies, scenario)
  const { page } = session
  const shot = async (fileName) => {
    await page.screenshot({ path: path.join(screenshotRoot, fileName), fullPage: false })
    screenshots.push(fileName)
  }
  const measure = async (label = scenarioName) => {
    const metrics = await collectMetrics(page, label)
    checks.push(metrics)
    assertNoOverflow(metrics, label)
    return metrics
  }
  try {
    await body({ page, shot, measure, ...session })
    assert.deepEqual(session.errors, [], `${scenarioName}: browser errors`)
  } catch (error) {
    failures.push({ scenario: scenarioName, message: error?.stack || String(error) })
  } finally {
    await session.context.close()
  }
}

// Synthetic multi-select scenarios need a few genuinely runnable services;
// keep the preview's documented missing-tool cases where they are useful.
function prepareBulkModel(model) {
  const eligible = new Set([
    'svc-server', 'svc-api', 'svc-matrix', 'svc-gateway',
    'svc-web-ele-admin', 'svc-web-ele-matrix', 'svc-vben-admin', 'svc-mobile',
    'svc-desktop', 'svc-desktop-ui', 'svc-website', 'svc-admin-api-mock', 'svc-playground',
  ])
  for (const service of model.services) {
    if (eligible.has(service.id)) {
      service.missingTools = []
      service.hints = []
    }
    if (service.id === 'svc-docs') {
      service.missingTools = ['npm']
      service.hints = ['windows-shim-unsupported']
    }
  }
}

export async function runPreviewSuite(dependencies) {
  await fs.mkdir(screenshotRoot, { recursive: true })
  const screenshots = []
  const checks = []
  const failures = []
  const browser = await dependencies.playwright.chromium.launch({
    executablePath: dependencies.chrome,
    headless: true,
    args: ['--disable-gpu', '--hide-scrollbars'],
  })
  const base = { width: 1440, height: 900, theme: 'light', mode: 'plain', locale: 'zh', scenarioName: 'wide' }
  try {
    await withScenario(browser, dependencies, { ...base, scenarioName: 'services-idle-light' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3 && document.querySelectorAll('.sd-service-row').length === 15)
      await page.waitForFunction(() => document.querySelectorAll('.sd-service-list-row').length === 4)
      const initial = await measure()
      assert.equal(initial.view, 'services')
      assert.deepEqual(initial.groups.map((group) => group.key), ['java', 'node', 'csharp'])
      assert.deepEqual(initial.groups.map((group) => group.expanded), ['true', 'false', 'false'], 'the selected language group is open by default')
      assert.deepEqual(initial.groups.map((group) => group.visibleRows), [4, 0, 0])
      assert.equal(initial.visibleServiceRows, 4)
      assert.equal(initial.groupOverviewHeading, 'Java')
      assert.equal(initial.groupOverviewRows.length, 4, 'the default right pane lists the selected Java group compactly')
      assert.equal(initial.selectedServiceId, null, 'detail opens only after choosing one service row')
      assert.equal(initial.toolbarSummaryCount, 0, 'the toolbar must not repeat the sidebar summary')
      assert.equal(initial.brandMarkCount, 0, 'decorative brand lettering was removed')
      assert.equal(initial.workspaceText, 'scum-toolkit-synthetic')
      assert.equal(initial.toolbarText.includes('15 个服务'), false)
      assert.match(initial.sideSummary, /15 个服务 · 0 个运行中/)
      assert.equal(initial.logPanelCount + initial.logLauncherLabelCount, 0, 'idle service overview shows no log shell')
      assert.equal(initial.rootBackground, 'rgb(255, 255, 255)', 'DSH light theme background is preserved')
      assert.equal(initial.logRect, null)
      assert.deepEqual(initial.serviceRows.filter((row) => row.visible).map((row) => row.nameTruncated), [false, false, false, false], 'unique Java names use the available width without a path column')
      assert.deepEqual(initial.serviceRows.filter((row) => row.visible).map((row) => row.path), ['', '', '', ''], 'only duplicate names get a secondary context in the tree')
      await shot('services-idle-light.png')

      // Mouse: clicking a language group expands its compact subtree and selects the right overview.
      await page.click('.sd-group[data-language="node"] .sd-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="node"] .sd-group-items')?.hidden === false)
      assert.equal(await page.locator('.sd-group[data-language="node"] .sd-group-head').getAttribute('aria-expanded'), 'true')
      assert.equal(await page.locator('.sd-group[data-language="node"] .sd-service').evaluateAll((nodes) => nodes.filter((node) => node.offsetParent !== null).length), 10)
      assert.equal(await page.locator('.sd-group[data-language="java"] .sd-group-head').getAttribute('aria-expanded'), 'false')
      assert.match(await page.locator('.sd-group-heading h3').innerText(), /JavaScript|TypeScript/)
      assert.equal(await page.locator('.sd-service-list-row').count(), 10)
      assert.equal(await page.locator('.sd-service-row[data-service-id="svc-web-ele-admin"] .sd-service-path').innerText(), 'scum_toolkit_admin_ui_vben')
      assert.equal(await page.locator('.sd-service-row[data-service-id="svc-web-ele-matrix"] .sd-service-path').innerText(), 'scum_toolkit_matrix')
      assert.equal(await page.locator('.sd-service-row[data-service-id="svc-mobile"] .sd-service-path').count(), 0)
      // Keyboard: Enter/Space toggles and restores the Java group.
      await page.focus('.sd-group[data-language="node"] .sd-group-head')
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="node"] .sd-group-head')?.getAttribute('aria-expanded') === 'false')
      await page.focus('.sd-group[data-language="java"] .sd-group-head')
      await page.keyboard.press('Space')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="java"] .sd-group-head')?.getAttribute('aria-expanded') === 'true')
      assert.equal(await page.locator('.sd-group[data-language="java"] .sd-service').evaluateAll((nodes) => nodes.filter((node) => node.offsetParent !== null).length), 4)
      // Selecting an inline service opens detail; explicit collapse still wins over auto-expansion.
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-api"]')
      assert.equal(await page.locator('.sd-detail-name').innerText(), 'ScumApiApplication')
      assert.equal(await page.locator('.sd-detail-path').innerText(), 'scum_toolkit_server/scum_toolkit_api')
      assert.equal(await page.locator('.sd-group[data-language="java"] .sd-group-head').getAttribute('aria-expanded'), 'true')
      assert.equal(await page.locator('.sd-group[data-language="java"] .sd-group-head').getAttribute('aria-pressed'), 'true')
      await page.click('.sd-group[data-language="java"] .sd-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="java"] .sd-group-head')?.getAttribute('aria-expanded') === 'false')
      assert.equal(await page.locator('.sd-group[data-language="java"] .sd-service').evaluateAll((nodes) => nodes.filter((node) => node.offsetParent !== null).length), 0)
      assert.equal(await page.locator('.sd-detail').getAttribute('data-service-id'), null)
      await page.click('.sd-group[data-language="java"] .sd-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="java"] .sd-group-head')?.getAttribute('aria-expanded') === 'true')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, theme: 'dark', scenarioName: 'services-idle-dark' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3 && document.querySelectorAll('.sd-service-list-row').length === 4)
      const metrics = await measure()
      assert.equal(metrics.view, 'services')
      assert.deepEqual(metrics.groups.map((group) => group.visibleRows), [4, 0, 0])
      assert.equal(metrics.rootBackground, 'rgb(22, 22, 26)', 'DSH dark theme background is preserved')
      assert.equal(metrics.brandMarkCount, 0)
      assert.equal(metrics.toolbarSummaryCount, 0)
      assert.equal(metrics.visibleServiceRows, 4)
      await shot('services-idle-dark.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1280, height: 860, theme: 'dark', mode: 'ansi', scenarioName: 'service-running-dark' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.evaluate(() => { window.__previewSetState('svc-api', 'running', { pid: 52340, startedAt: Date.now() - 2000 }) })
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-api"]')
      await page.waitForSelector('.sd-log-panel .sd-log-viewport')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('ToolkitRuntime'))
      const metrics = await measure()
      assert.equal(metrics.selectedServiceId, 'svc-api')
      assert.equal(metrics.logPanelCount, 1, 'running service opens its own run log')
      assert.equal(metrics.logTabFontSize, '11px')
      assert.match(metrics.logText, /ToolkitRuntime/)
      assert.equal(metrics.runStartDisabled, true)
      assert.equal(metrics.runStopDisabled, false)
      assert.equal(metrics.configCopyCount, 1)
      assert.equal(metrics.configEditCount, 1)
      assert.ok(metrics.logBottom !== null)
      // Switching log tabs must not show run output under the package tab.
      await page.click('.sd-log-tab-package')
      await page.waitForFunction(() => document.querySelector('.sd-log-tab-package')?.getAttribute('aria-selected') === 'true')
      assert.equal(await page.locator('.sd-log-viewport').innerText().then((text) => text.includes('ToolkitRuntime')), false)
      await page.click('.sd-log-tab-run')
      await page.waitForFunction(() => document.querySelector('.sd-log-tab-run')?.getAttribute('aria-selected') === 'true')
      await shot('service-running-dark.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1280, height: 860, mode: 'ansi', scenarioName: 'node-package' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.click('.sd-group[data-language="node"] .sd-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="node"] .sd-group-items')?.hidden === false)
      await page.click('.sd-service-row[data-service-id="svc-mobile"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-mobile"]')
      await page.click('.sd-command-toggle-package')
      assert.match(await page.locator('.sd-commands').innerText(), /pnpm run build:mp-weixin/)
      await page.click('.sd-package-action')
      await page.waitForFunction(() => document.querySelector('.sd-log-panel .sd-log-viewport')?.innerText.includes('pnpm run build:mp-weixin'))
      const runningMetric = await measure()
      assert.equal(runningMetric.activeLogTabKind, 'package')
      assert.match(runningMetric.activeLogTab, /打包日志/)
      assert.equal(runningMetric.logTabTexts.some((text) => text.includes('打包')), true)
      assert.match(runningMetric.logText, /pnpm run build:mp-weixin/)
      await page.waitForFunction(() => document.querySelector('.sd-overview-package')?.innerText.includes('打包成功'), null, { timeout: 8000 })
      assert.equal(await page.evaluate(() => window.__preview.packageRequests.length), 1)
      assert.deepEqual(await page.evaluate(() => window.__preview.packageRequests[0]), { action: 'package', sessionId: 'browser-preview', serviceId: 'svc-mobile' })
      assert.match(await page.locator('.sd-overview-package').innerText(), /打包成功/)
      const metrics = await measure()
      assert.match(metrics.logText, /\[package succeeded\] exit code 0/)
      assert.match(metrics.logText, /\$ pnpm run build:mp-weixin/)
      await shot('node-package-succeeded.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1280, height: 860, mode: 'ansi', scenarioName: 'service-running-light', prepareModel: prepareBulkModel }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.evaluate(() => { window.__previewSetState('svc-api', 'running', { pid: 52340 }) })
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-api"]')
      await page.waitForSelector('.sd-log-panel .sd-log-viewport')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('ToolkitRuntime'))
      const metrics = await measure()
      assert.equal(metrics.logTabFontSize, '11px')
      assert.equal(metrics.logPanelCount, 1)
      assert.equal(metrics.runStartDisabled, true)
      assert.equal(metrics.runStopDisabled, false)
      assert.equal(metrics.runRestartDisabled, false)
      await shot('service-running-light.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, {
      ...base, width: 1440, height: 900, theme: 'light', mode: 'plain', scenarioName: 'multi-select-light', prepareModel: prepareBulkModel,
    }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.evaluate(() => {
        window.__previewSetState('svc-api', 'running', { pid: 52341 })
        window.__previewSetState('svc-web-ele-admin', 'stopped', { exitCode: 0 })
      })
      await page.click('.sd-multi-toggle')
      await page.waitForSelector('.sd-bulk-main[data-multi-pinned="true"]')
      await page.click('.sd-group[data-language="node"] .sd-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="node"] .sd-group-items')?.hidden === false)
      for (const id of ['svc-api', 'svc-web-ele-admin', 'svc-web-ele-matrix', 'svc-docs']) {
        await page.click(`.sd-service-row[data-service-id="${id}"] .sd-service`)
      }
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 4)
      const metrics = await measure()
      assert.equal(metrics.bulkPinned, 'true')
      assert.equal(metrics.bulkActionCount, 3)
      assert.equal(metrics.bulkExitCount, 1, 'there is one explicit exit control in the bulk header')
      assert.equal(await page.locator('.sd-multi-toggle').count(), 0)
      assert.equal(await page.locator('.sd-bulk-plans').count(), 0, 'no repeated preflight rows')
      assert.equal(await page.locator('.sd-bulk-scope-note').count(), 0)
      assert.equal(await page.locator('.sd-bulk-restart-hint').count(), 1)
      assert.match(await page.locator('.sd-bulk-restart-hint').innerText(), /2/)
      assert.equal(await page.locator('.sd-bulk-action.sd-btn-primary').count(), 0, 'bulk actions stay quiet instead of a full-width primary bar')
      assert.ok(await page.locator('.sd-service-check.is-pinned').count() >= 14)
      assert.equal(await page.locator('.sd-service-check.is-checked').count(), 4)
      const bar = await page.locator('.sd-bulk-actionbar').boundingBox()
      const actionBoxes = await page.locator('.sd-bulk-action').evaluateAll((nodes) => nodes.map((node) => {
        const box = node.getBoundingClientRect()
        return { x: box.x, width: box.width, right: box.right, text: node.innerText }
      }))
      assert.equal(actionBoxes.length, 3)
      assert.ok(actionBoxes[2].right < bar.x + bar.width * 0.62, 'desktop bulk actions are compact and left aligned')
      assert.match(actionBoxes[0].text, /运行 \(2\)/)
      assert.match(actionBoxes[1].text, /停止 \(1\)/)
      assert.match(actionBoxes[2].text, /重启 \(3\)/)
      for (const action of ['start', 'stop', 'restart']) {
        const button = page.locator(`.sd-bulk-action[data-bulk-action="${action}"]`)
        assert.equal(await button.isDisabled(), false)
        assert.match(await button.getAttribute('title'), /可操作|跳过/)
      }
      assert.match(await page.locator('.sd-bulk-action[data-bulk-action="start"]').getAttribute('title'), /2 项可操作，2 项将跳过/)
      const selectedText = await page.locator('.sd-bulk-selection-list').innerText()
      assert.ok(selectedText.includes('web-ele · dev'))
      assert.ok(selectedText.includes('scum_toolkit_admin_ui_vben/apps/web-ele'))
      assert.ok(selectedText.includes('scum_toolkit_matrix/apps/web-ele'))
      assert.ok(selectedText.includes('scum_toolkit_mobile/uniapp') === false)
      const treeName = await page.locator('.sd-service-row[data-service-id="svc-web-ele-matrix"] .sd-service-name').evaluate((element) => ({
        text: element.innerText,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }))
      assert.equal(treeName.text, 'web-ele · dev')
      assert.ok(treeName.scrollWidth <= treeName.clientWidth + 1, 'duplicate selected tree name stays readable before its path')
      await shot('multi-select-light.png')

      await page.setViewportSize({ width: 430, height: 760 })
      await page.waitForTimeout(120)
      const narrow = await measure('multi-select-narrow')
      assert.equal(narrow.bulkPinned, 'true')
      assert.equal(await page.locator('.sd-bulk-selection-row').count(), 4)
      await shot('multi-select-narrow.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, {
      ...base, width: 1440, height: 900, theme: 'dark', mode: 'plain', scenarioName: 'multi-select-dark', prepareModel: prepareBulkModel,
    }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.evaluate(() => {
        window.__previewSetState('svc-api', 'running', { pid: 52342 })
        window.__previewSetState('svc-web-ele-admin', 'stopped', { exitCode: 0 })
        window.__preview.actionFailures['restart:svc-web-ele-admin'] = {
          code: 'SERVICE_STOP_UNCONFIRMED',
          message: 'The previous process tree could not be confirmed gone.',
        }
      })
      await page.click('.sd-multi-toggle')
      await page.waitForSelector('.sd-bulk-main[data-multi-pinned="true"]')
      await page.click('.sd-group[data-language="node"] .sd-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-group[data-language="node"] .sd-group-items')?.hidden === false)
      for (const id of ['svc-docs', 'svc-web-ele-admin', 'svc-api', 'svc-web-ele-matrix']) {
        await page.click(`.sd-service-row[data-service-id="${id}"] .sd-service`)
      }
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 4)
      await page.click('.sd-bulk-action[data-bulk-action="restart"]')
      await page.waitForSelector('.sd-bulk-report[data-bulk-status="finished"]')
      const resultStatuses = await page.locator('.sd-bulk-result').evaluateAll((rows) => Object.fromEntries(rows.map((row) => [
        row.getAttribute('data-result-service-id'), row.getAttribute('data-result-status'),
      ])))
      assert.deepEqual(resultStatuses, {
        'svc-api': 'succeeded',
        'svc-web-ele-admin': 'failed',
        'svc-web-ele-matrix': 'succeeded',
        'svc-docs': 'skipped',
      })
      const reportText = await page.locator('.sd-bulk-report').innerText()
      assert.match(reportText, /已发出 2 · 已跳过 1 · 失败 1/)
      assert.match(reportText, /未能确认旧进程树已退出/)
      assert.match(reportText, /缺少工具/)
      assert.match(reportText, /scum_toolkit_matrix\/apps\/web-ele/)
      assert.match(reportText, /scum_toolkit_admin_ui_vben\/apps\/web-ele/)
      assert.equal(await page.locator('.sd-bulk-result[data-result-service-id="svc-docs"]').getAttribute('data-result-status'), 'skipped')
      const requests = await page.evaluate(() => window.__preview.batchRequests)
      assert.equal(requests.length, 1, 'one bulk restart request covers the whole eligible selection')
      assert.equal(requests[0].action, 'batchRestart')
      assert.deepEqual([...requests[0].serviceIds].sort(), ['svc-api', 'svc-web-ele-admin', 'svc-web-ele-matrix'])
      assert.equal(await page.evaluate(() => window.__preview.actionRequests.length), 0)
      const metrics = await measure()
      assert.equal(metrics.bulkPinned, 'true')
      assert.equal(metrics.bulkExitCount, 1)
      await shot('multi-select-dark.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, {
      ...base, width: 1440, height: 900, theme: 'light', mode: 'plain', scenarioName: 'multi-select-interactions', prepareModel: prepareBulkModel,
    }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.evaluate(() => {
        window.__previewSetState('svc-api', 'running', { pid: 52343 })
        window.__previewSetState('svc-web-ele-admin', 'stopped', { exitCode: 0 })
      })
      const ensureGroupOpen = async (key) => {
        const head = page.locator(`.sd-group[data-language="${key}"] .sd-group-head`)
        if (await head.getAttribute('aria-expanded') !== 'true') await head.click()
        await page.waitForFunction((language) => document.querySelector(`.sd-group[data-language="${language}"] .sd-group-items`)?.hidden === false, key)
      }

      // Preserve single click and the shared single/bulk restart predicate:
      // a never-started service is restartable through the same Host action.
      await page.click('.sd-service-row[data-service-id="svc-matrix"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-matrix"]')
      let metrics = await measure()
      assert.equal(metrics.selectedServiceId, 'svc-matrix')
      assert.equal(metrics.runStartDisabled, false)
      assert.equal(metrics.runStopDisabled, true)
      assert.equal(metrics.runRestartDisabled, false)

      // Ctrl click toggles and enters shortcut multi-select without checkboxes.
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.locator('.sd-service-row[data-service-id="svc-matrix"] .sd-service').click({ modifiers: ['Control'] })
      await page.waitForSelector('.sd-bulk-main[data-multi-pinned="false"]')
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 2)
      assert.equal(await page.locator('.sd-service-check.is-pinned').count(), 0)
      await page.locator('.sd-service-row[data-service-id="svc-matrix"] .sd-service').click({ modifiers: ['Control'] })
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 1)
      // In shortcut multi-select a plain click collapses back to single detail.
      await page.click('.sd-service-row[data-service-id="svc-gateway"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-gateway"]')
      assert.equal(await page.locator('.sd-bulk-main').count(), 0)
      assert.equal(await page.evaluate(() => window.__preview.actionRequests.length), 0)

      // Shift click selects a range in the currently visible tree order across groups.
      await ensureGroupOpen('node')
      await ensureGroupOpen('java')
      await page.click('.sd-service-row[data-service-id="svc-matrix"] .sd-service')
      await page.locator('.sd-service-row[data-service-id="svc-web-ele-admin"] .sd-service').click({ modifiers: ['Shift'] })
      await page.waitForSelector('.sd-bulk-main[data-multi-pinned="false"]')
      let selectedIds = await page.locator('.sd-bulk-selection-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-service-id')))
      assert.deepEqual(selectedIds, ['svc-matrix', 'svc-gateway', 'svc-web-ele-admin'])
      // Another plain click in shortcut mode collapses to that single service.
      await page.click('.sd-service-row[data-service-id="svc-mobile"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-mobile"]')
      assert.equal(await page.locator('.sd-bulk-main').count(), 0)

      // Explicit checkbox mode persists and keyboard Space/Enter toggles rows.
      await page.click('.sd-multi-toggle')
      await page.waitForSelector('.sd-bulk-main[data-multi-pinned="true"]')
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 1)
      await ensureGroupOpen('java')
      await ensureGroupOpen('node')
      await page.click('.sd-service-row[data-service-id="svc-mobile"] .sd-service')
      for (const id of ['svc-docs', 'svc-web-ele-admin', 'svc-api', 'svc-web-ele-matrix']) {
        await page.click(`.sd-service-row[data-service-id="${id}"] .sd-service`)
      }
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 4)
      await page.focus('.sd-service-row[data-service-id="svc-web-ele-matrix"] .sd-service')
      await page.keyboard.press('Space')
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 3)
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 4)
      selectedIds = await page.locator('.sd-bulk-selection-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-service-id')))
      assert.deepEqual(selectedIds, ['svc-api', 'svc-web-ele-admin', 'svc-web-ele-matrix', 'svc-docs'])

      // Freeze one action and the next sync response to check snapshot,
      // duplicate prevention, failure isolation and stale-poll rejection.
      await page.evaluate(() => {
        window.__preview.freezeTransitions.add('svc-web-ele-matrix')
        window.__preview.actionFailures['start:svc-web-ele-admin'] = { code: 'PREVIEW_START_FAILED', message: '模拟启动请求失败' }
        window.__preview.holdAction('start', 'svc-web-ele-matrix')
        window.__preview.holdNextSync = true
      })
      await page.waitForFunction(() => window.__preview.syncHolds.length === 1, null, { timeout: 6000 })
      await page.click('.sd-bulk-action[data-bulk-action="start"]')
      await page.waitForSelector('.sd-bulk-report[data-bulk-status="running"]')
      await page.waitForFunction(() => window.__preview.batchRequests.length === 1)
      assert.equal(await page.locator('.sd-bulk-action[data-bulk-action="start"]').isDisabled(), true)
      assert.equal(await page.locator('.sd-bulk-exit').isDisabled(), true)
      assert.equal(await page.locator('.sd-service-row[data-service-id="svc-gateway"] .sd-service').isDisabled(), true)
      await page.evaluate(() => { document.querySelector('.sd-bulk-action[data-bulk-action="start"]').click() })
      await page.waitForTimeout(80)
      let startRequests = await page.evaluate(() => window.__preview.batchRequests.filter((entry) => entry.action === 'batchStart'))
      assert.equal(startRequests.length, 1)
      assert.deepEqual([...startRequests[0].serviceIds].sort(), ['svc-web-ele-admin', 'svc-web-ele-matrix'])
      assert.equal(await page.locator('.sd-bulk-selection-row').count(), 0, 'the running report owns the single list')
      await page.evaluate(() => { window.__preview.releaseAction('start', 'svc-web-ele-matrix') })
      await page.waitForSelector('.sd-bulk-report[data-bulk-status="finished"]')
      const startStatuses = await page.locator('.sd-bulk-result').evaluateAll((rows) => Object.fromEntries(rows.map((row) => [
        row.getAttribute('data-result-service-id'), row.getAttribute('data-result-status'),
      ])))
      assert.deepEqual(startStatuses, {
        'svc-api': 'skipped',
        'svc-web-ele-matrix': 'succeeded',
        'svc-web-ele-admin': 'failed',
        'svc-docs': 'skipped',
      })
      const reportText = await page.locator('.sd-bulk-report').innerText()
      assert.match(reportText, /已发出 1 · 已跳过 2 · 失败 1/)
      assert.match(reportText, /已在运行或启动中/)
      assert.match(reportText, /缺少工具：npm/)
      assert.match(reportText, /模拟启动请求失败/)
      assert.match(reportText, /scum_toolkit_admin_ui_vben\/apps\/web-ele/)
      assert.match(reportText, /scum_toolkit_matrix\/apps\/web-ele/)
      startRequests = await page.evaluate(() => window.__preview.batchRequests.filter((entry) => entry.action === 'batchStart'))
      assert.equal(startRequests.length, 1, 'duplicate clicks must not enqueue another batch')
      assert.equal(startRequests[0].serviceIds.some((id) => ['svc-api', 'svc-docs'].includes(id)), false, 'only eligible selected services are sent')
      assert.equal(await page.locator('.sd-service-check.is-checked').count(), 4, 'selection is retained after mixed outcomes')
      await shot('multi-select-results.png')

      // A sync snapshot captured before the action must not overwrite its state.
      await page.evaluate(() => {
        window.__preview.holdNextSync = true
        window.__preview.releaseSync()
      })
      await page.click('.sd-bulk-exit')
      await page.waitForSelector('.sd-detail[data-service-id="svc-web-ele-matrix"]')
      assert.equal(await page.locator('.sd-work-main').getAttribute('data-run-status'), 'starting')
      await page.waitForTimeout(80)
      assert.equal(await page.locator('.sd-work-main').getAttribute('data-run-status'), 'starting')
      await page.waitForFunction(() => window.__preview.syncHolds.length === 1, null, { timeout: 4000 })
      await page.evaluate(() => { window.__preview.releaseSync() })
      // Fresh polls after the action can still advance the same service.
      await page.evaluate(() => { window.__preview.states['svc-web-ele-matrix'].status = 'running' })
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'running', null, { timeout: 4000 })
      await page.evaluate(() => { window.__preview.states['svc-web-ele-matrix'].status = 'stopping' })
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'stopping', null, { timeout: 4000 })
      await page.evaluate(() => { window.__preview.states['svc-web-ele-matrix'].status = 'stopped' })
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'stopped', null, { timeout: 4000 })
      await page.evaluate(() => { window.__preview.freezeTransitions.delete('svc-web-ele-matrix') })

      // Stop only sends selected active services and keeps the skipped ones.
      await page.evaluate(() => {
        window.__previewSetState('svc-api', 'running', { pid: 52344 })
      })
      await page.click('.sd-multi-toggle')
      await page.waitForSelector('.sd-bulk-main[data-multi-pinned="true"]')
      await ensureGroupOpen('node')
      await ensureGroupOpen('java')
      for (const id of ['svc-api', 'svc-docs', 'svc-web-ele-admin']) {
        await page.click(`.sd-service-row[data-service-id="${id}"] .sd-service`)
      }
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 4)
      await page.click('.sd-bulk-action[data-bulk-action="stop"]')
      await page.waitForSelector('.sd-bulk-report[data-bulk-status="finished"]')
      const stopRequests = await page.evaluate(() => window.__preview.actionRequests.filter((entry) => entry.action === 'stop'))
      assert.deepEqual(stopRequests.map((entry) => entry.serviceId), ['svc-api'])
      const stopStatuses = await page.locator('.sd-bulk-result').evaluateAll((rows) => Object.fromEntries(rows.map((row) => [
        row.getAttribute('data-result-service-id'), row.getAttribute('data-result-status'),
      ])))
      assert.deepEqual(stopStatuses, {
        'svc-api': 'succeeded',
        'svc-docs': 'skipped',
        'svc-web-ele-admin': 'skipped',
        'svc-web-ele-matrix': 'skipped',
      })
      await page.waitForFunction(() => window.__preview.states['svc-api'].status === 'stopped', null, { timeout: 4000 })
      metrics = await measure()
      assert.equal(metrics.bulkPinned, 'true')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, scenarioName: 'maven-idle' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.click('.sd-view-tab-maven')
      await page.waitForSelector('.sd-maven-content')
      const metrics = await measure()
      assert.equal(metrics.view, 'maven')
      assert.equal(metrics.mavenRows.length, 1)
      assert.equal(metrics.mavenRows[0].active, true)
      assert.equal(metrics.mavenHeading, 'scum_toolkit_server')
      assert.match(metrics.mavenHeadingMeta, /19 个模块/)
      assert.equal(metrics.mavenHeadingMeta.includes('服务'), false, 'module count must not be labelled as services')
      assert.equal(metrics.mavenModuleRows, 19)
      assert.match(metrics.mavenModulesSummary, /19 个直接模块/)
      assert.match(metrics.mavenContext, /手动目录/)
      assert.match(metrics.mavenContext, /D:\/synthetic\/tools\/apache-maven-3\.10\.1/)
      assert.match(metrics.mavenContext, /D:\/synthetic\/tools\/jdk-17/)
      assert.match(metrics.mavenContext, /settings\.xml/)
      assert.equal(metrics.mavenCommand, 'mvn -B -f scum_toolkit_server/pom.xml -DskipTests=true install')
      assert.match(metrics.mavenOutput, /Maven 本地仓库/)
      assert.match(metrics.mavenOutput, /各模块默认在自己的 target 目录生成产物/)
      assert.equal(metrics.mavenInstallDisabled, false)
      assert.equal(metrics.mavenSkipChecked, true, 'skip tests is on by default for the Maven root')
      assert.equal(metrics.mavenLogPanel, 0, 'idle Maven view does not reserve a blank log pane')
      assert.equal(metrics.logLauncherLabelCount, 0)
      assert.equal(metrics.logLauncherText.trim(), '打包日志', 'one actionable log control only, no duplicated label')
      assert.equal(metrics.logTabTexts.length, 1)
      assert.match(metrics.detailText, /Maven 设置/)
      await shot('maven-idle-light.png')
      // Explicit log control opens the area; empty state stays compact.
      await page.click('.sd-log-launcher .sd-log-tab-package')
      await page.waitForSelector('.sd-log-panel .sd-log-viewport')
      assert.match(await page.locator('.sd-log-viewport').innerText(), /暂无打包日志/)
      await page.click('.sd-log-collapse')
      await page.waitForFunction(() => document.querySelector('.sd-log-panel') === null)
      assert.equal((await page.locator('.sd-log-launcher').innerText()).trim(), '打包日志')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1280, height: 860, scenarioName: 'maven-settings' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.click('.sd-view-tab-maven')
      await page.waitForSelector('.sd-maven-settings-btn')
      await page.click('.sd-maven-settings-btn')
      await page.waitForSelector('.sd-modal[role="dialog"]')
      assert.equal(await page.locator('.sd-settings-field').count(), 3)
      assert.deepEqual(await page.locator('.sd-settings-field input').evaluateAll((nodes) => nodes.map((node) => node.value)), [
        'D:/synthetic/tools/apache-maven-3.10.1', 'D:/synthetic/tools/jdk-17', 'D:/synthetic/config/settings.xml',
      ])
      const labelText = await page.locator('.sd-settings-form').innerText()
      for (const label of ['Maven 安装目录', 'JDK / JAVA_HOME（可选）', 'Maven user settings.xml（可选）']) assert.ok(labelText.includes(label), label)
      assert.match(await page.locator('.sd-settings-current').innerText(), /手动目录/)
      assert.match(await page.locator('.sd-settings-current').innerText(), /D:\/synthetic\/tools\/jdk-17/)
      await shot('maven-settings.png')
      const inputs = page.locator('.sd-settings-field input')
      await inputs.nth(0).fill('D:/synthetic/tools/invalid-maven-path')
      await page.click('.sd-maven-settings-save')
      await page.waitForSelector('.sd-settings-error[role="alert"]')
      assert.match(await page.locator('.sd-settings-error').innerText(), /Maven 安装目录/)
      assert.equal(await page.locator('.sd-settings-field input').nth(0).inputValue(), 'D:/synthetic/tools/invalid-maven-path', 'failed save keeps the form open with the entered values')
      await inputs.nth(0).fill('D:/synthetic/tools/apache-maven-custom')
      await page.click('.sd-maven-settings-save')
      await page.waitForFunction(() => document.querySelector('.sd-modal[role="dialog"]') === null)
      await page.waitForFunction(() => document.querySelector('.sd-maven-context')?.innerText.includes('apache-maven-custom'))
      const savedRequests = await page.evaluate(() => window.__preview.mavenSettingsRequests)
      assert.equal(savedRequests.length, 2)
      assert.deepEqual(Object.keys(savedRequests[1]).sort(), ['action', 'javaHome', 'mavenHome', 'sessionId', 'userSettings'])
      assert.deepEqual(savedRequests[1], {
        action: 'mavenSettingsSave', sessionId: 'browser-preview',
        mavenHome: 'D:/synthetic/tools/apache-maven-custom',
        javaHome: 'D:/synthetic/tools/jdk-17',
        userSettings: 'D:/synthetic/config/settings.xml',
      })
      const metrics = await measure()
      assert.match(metrics.mavenContext, /apache-maven-custom/)
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, mode: 'ansi', scenarioName: 'maven-install' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.click('.sd-view-tab-maven')
      await page.waitForSelector('.sd-maven-install')
      await page.evaluate(() => { window.__preview.holdMaven = true })
      await page.click('.sd-maven-install')
      await page.waitForFunction(() => document.querySelector('.sd-log-panel .sd-log-viewport')?.innerText.includes('Reactor Build Order'))
      await page.waitForFunction(() => document.querySelector('.sd-maven-install')?.innerText.includes('安装中…'))
      const running = await measure()
      assert.equal(running.activeLogTabKind, 'package')
      assert.match(running.activeLogTab, /打包日志/)
      assert.equal(running.mavenLogPanel, 1)
      assert.match(running.logText, /Tests are skipped\./)
      assert.equal(running.logText.includes('BUILD SUCCESS'), false, 'running screenshot is a real in-progress state, not a fabricated success')
      assert.match(running.detailText, /安装中/)
      assert.deepEqual(await page.evaluate(() => window.__preview.mavenInstallRequests), [{
        action: 'mavenInstall', sessionId: 'browser-preview', rootId: 'maven-root-1111111111111111', skipTests: true,
      }])
      await shot('maven-install-running.png')
      await page.evaluate(() => { window.__preview.holdMaven = false; window.__previewFinishMaven('succeeded') })
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('BUILD SUCCESS'), null, { timeout: 5000 })
      await page.waitForFunction(() => document.querySelector('.sd-overview-package, .sd-maven-actionbar')?.innerText.includes('打包成功'), null, { timeout: 5000 }).catch(() => {})
      await page.waitForFunction(() => !document.querySelector('.sd-maven-install')?.innerText.includes('安装中'), null, { timeout: 5000 })
      const done = await measure()
      assert.match(done.logText, /Tests are skipped\./)
      assert.match(done.logText, /BUILD SUCCESS/)
      assert.match(done.logText, /\[package succeeded\] exit code 0/)
      assert.match(done.mavenCommand, /-DskipTests=true install$/)
      assert.equal(done.mavenSkipChecked, true)
      assert.equal(done.mavenInstallDisabled, false, 'install becomes retryable after success')
      assert.equal(done.mavenModuleRows, 19, 'modules remain available under the independent log area')
      assert.equal(done.mavenHeadingMeta.includes('服务'), false)
      assert.equal(done.logLauncherLabelCount, 0)
      assert.ok(done.logBottom !== null && done.logBottom <= done.composerTop + 1)
      await shot('maven-install-succeeded.png')
      // Turning skip-tests off persists a workspace preference and changes only the root install command.
      await page.click('.sd-switch-track')
      await page.waitForFunction(() => document.querySelector('.sd-maven-command code')?.innerText === 'mvn -B -f scum_toolkit_server/pom.xml install')
      const prefs = await page.evaluate(() => window.__preview.mavenPrefsRequests)
      assert.equal(prefs[prefs.length - 1].skipTests, false)
      assert.deepEqual(Object.keys(prefs[prefs.length - 1]).sort(), ['action', 'rootId', 'sessionId', 'skipTests'])
      assert.equal(await page.locator('.sd-switch input').isChecked(), false)
      assert.equal(await page.locator('.sd-maven-install').getAttribute('title'), 'mvn -B -f scum_toolkit_server/pom.xml install')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 430, height: 760, scenarioName: 'narrow' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3 && document.querySelectorAll('.sd-service-list-row').length === 4)
      const services = await measure('narrow-services')
      assert.equal(services.groups[0].visibleRows, 4)
      assert.equal(services.visibleServiceRows, 4)
      assert.ok(services.sidebarRect.width >= 135)
      assert.ok(services.detailRect.width >= 210)
      await shot('narrow-services.png')
      await page.click('.sd-view-tab-maven')
      await page.waitForSelector('.sd-maven-content')
      const maven = await measure('narrow-maven')
      assert.equal(maven.mavenModuleRows, 19)
      assert.equal(maven.mavenInstallDisabled, false)
      assert.equal(maven.mavenHeadingMeta.includes('模块'), true)
      await shot('narrow-maven.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1440, height: 900, mode: 'ansi', scenarioName: 'log-follow-geometry' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      const resize = async (width, height, label) => {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        return measure(label)
      }
      const assertAnchored = (metrics, label) => {
        assert.ok(metrics.logRect, `${label}: log viewport must exist`)
        assert.ok(metrics.detailRect.bottom - metrics.logRect.bottom >= 5 && metrics.detailRect.bottom - metrics.logRect.bottom <= 48,
          `${label}: log viewport stays anchored at the bottom of the work pane (gap ${metrics.detailRect.bottom - metrics.logRect.bottom})`)
        assert.ok(metrics.logRect.bottom <= metrics.composerTop + 1, `${label}: log stays above the composer`)
        assert.ok(metrics.logRect.top >= metrics.workScrollRect.bottom - 1, `${label}: log sits below the content scroll region`)
      }

      // Service running log: add a deliberately long UTF-8 + ANSI line so the
      // nowrap path really has horizontal overflow inside the viewport.
      await page.evaluate(() => {
        window.__previewSetState('svc-api', 'running', { pid: 52341, startedAt: Date.now() - 1000 })
        const logs = window.__preview.logsByService['svc-api']
        const next = logs.reduce((highest, entry) => Math.max(highest, entry.seq), 0) + 1
        const segments = Array.from({ length: 110 }, (_, index) => `segment-${index}`).join(' ')
        logs.push({ seq: next, stream: 'stdout', text: `长行中文 🚀 ${segments} END_LONG_LINE`, at: Date.now() })
      })
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.waitForSelector('.sd-log-panel .sd-log-viewport')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('END_LONG_LINE'))
      const serviceHeights = []
      for (const [height, label] of [[620, 'service-log-620'], [900, 'service-log-900'], [1320, 'service-log-1320']]) {
        const metrics = await resize(1440, height, label)
        assertAnchored(metrics, label)
        assert.ok(metrics.logRect.height >= 100, `${label}: expanded log uses the remaining height (${metrics.logRect.height})`)
        assert.equal(metrics.logFlexGrow, '1')
        assert.equal(metrics.logFlexBasis, '0px')
        assert.equal(metrics.logViewportHeightStyle.includes('clamp'), false)
        serviceHeights.push(metrics)
      }
      assert.ok(serviceHeights[1].logRect.height > serviceHeights[0].logRect.height + 150)
      assert.ok(serviceHeights[2].logRect.height > serviceHeights[1].logRect.height + 250)
      assert.ok(Math.abs((serviceHeights[2].logRect.height - serviceHeights[1].logRect.height) - (1320 - 900)) <= 8,
        'at fixed width, the service log grows with the available host height')
      await resize(1440, 620, 'service-log-short')
      await shot('service-log-short.png')

      // Expanded commands live in the inner scroll region; the real wheel must
      // scroll that region instead of being cancelled by the outer wheel guard.
      await resize(1440, 620, 'service-log-expanded')
      await page.click('.sd-command-toggle-run')
      await page.click('.sd-command-toggle-package')
      await page.waitForFunction(() => document.querySelectorAll('.sd-command-body').length === 2)
      const expandedAfter = await measure('service-log-expanded-open')
      assert.ok(expandedAfter.workScrollScrollHeight > expandedAfter.workScrollClientHeight + 20, 'expanded commands overflow the capped top region and remain scrollable')
      const scrollBox = await page.locator('.sd-work-scroll').boundingBox()
      await page.mouse.move(scrollBox.x + scrollBox.width / 2, scrollBox.y + 50)
      await page.mouse.wheel(0, 300)
      await page.waitForTimeout(120)
      const scrolled = await measure('service-log-expanded-wheel')
      assert.ok(scrolled.workScrollScrollTop > expandedAfter.workScrollScrollTop + 10,
        `wheel must scroll the inner command region (${expandedAfter.workScrollScrollTop} -> ${scrolled.workScrollScrollTop})`)
      assert.ok(scrolled.detailRect.bottom - scrolled.logRect.bottom >= 5)
      await page.evaluate(() => {
        const scroller = document.querySelector('.sd-work-scroll')
        scroller.scrollTop = scroller.scrollHeight
      })
      const commandRow = await page.locator('.sd-command-body').last().boundingBox()
      const scrollNow = await page.locator('.sd-work-scroll').boundingBox()
      assert.ok(commandRow.y < scrollNow.y + scrollNow.height && commandRow.y + commandRow.height > scrollNow.y, 'the expanded package command is reachable in the scroll region')

      // Nowrap long line: overflow stays inside the log viewport, not the page.
      assert.equal(scrolled.logWrapPressed, 'true')
      await page.click('.sd-log-wrap')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.classList.contains('sd-log-nowrap'))
      const nowrap = await measure('service-log-nowrap')
      assert.ok(nowrap.logScrollWidth > nowrap.logClientWidth + 200, 'long lines overflow horizontally inside the log viewport')
      await page.evaluate(() => { document.querySelector('.sd-log-viewport').scrollLeft = 120 })
      const horizontal = await measure('service-log-nowrap-scrolled')
      assert.ok(horizontal.logScrollLeft > 0)
      assert.equal(horizontal.documentWidth <= horizontal.innerWidth + 1, true)
      await shot('service-log-nowrap.png')
      await page.click('.sd-log-wrap')
      await page.waitForFunction(() => !document.querySelector('.sd-log-viewport')?.classList.contains('sd-log-nowrap'))

      // Collapse frees the top region; re-opening restores the flexed panel.
      await page.click('.sd-log-collapse')
      await page.waitForFunction(() => document.querySelector('.sd-log-panel') === null)
      const collapsed = await measure('service-log-collapsed')
      assert.match(collapsed.logLauncherText, /运行日志/)
      assert.match(collapsed.logLauncherText, /打包日志/)
      assert.ok(collapsed.workScrollClientHeight > expandedAfter.workScrollClientHeight + 100, 'collapsed log returns space to the content region')
      await page.click('.sd-log-launcher .sd-log-tab-run')
      await page.waitForSelector('.sd-log-panel .sd-log-viewport')

      // Maven root install: same flex contract, with modules in the inner
      // scroll region and the log panel taking the remaining visible height.
      await page.click('.sd-view-tab-maven')
      await page.waitForSelector('.sd-maven-install')
      await page.evaluate(() => { window.__preview.holdMaven = true })
      await page.click('.sd-maven-install')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('Reactor Build Order'))
      const mavenHeights = []
      for (const [height, label] of [[620, 'maven-log-620'], [900, 'maven-log-900'], [1320, 'maven-log-1320']]) {
        const metrics = await resize(1440, height, label)
        assertAnchored(metrics, label)
        assert.ok(metrics.logRect.height >= 100, `${label}: Maven log uses remaining height (${metrics.logRect.height})`)
        assert.equal(metrics.mavenModuleRows, 19)
        mavenHeights.push(metrics)
      }
      assert.ok(mavenHeights[1].logRect.height > mavenHeights[0].logRect.height + 100)
      assert.ok(mavenHeights[2].logRect.height > mavenHeights[1].logRect.height + 180)
      assert.ok(Math.abs((mavenHeights[2].logRect.height - mavenHeights[1].logRect.height) - (1320 - 900) * 0.58) <= 12,
        'at fixed width, the Maven log grows with the remaining host height')
      await resize(1440, 620, 'maven-log-short')
      await shot('maven-log-short.png')

      // Real wheel over the Maven content must reach the last module.
      await resize(1440, 900, 'maven-log-wheel-start')
      const mavenScrollBox = await page.locator('.sd-maven-content').boundingBox()
      await page.mouse.move(mavenScrollBox.x + mavenScrollBox.width / 2, mavenScrollBox.y + Math.min(100, mavenScrollBox.height / 2))
      await page.mouse.wheel(0, 3000)
      await page.waitForTimeout(180)
      const wheelState = await page.evaluate(() => {
        const scroller = document.querySelector('.sd-maven-content')
        const last = document.querySelector('.sd-maven-modules > li:last-child')
        const scrollRect = scroller.getBoundingClientRect()
        const lastRect = last.getBoundingClientRect()
        return {
          top: scroller.scrollTop,
          max: scroller.scrollHeight - scroller.clientHeight,
          lastTop: lastRect.top,
          lastBottom: lastRect.bottom,
          scrollTop: scrollRect.top,
          scrollBottom: scrollRect.bottom,
          text: last.innerText,
        }
      })
      assert.ok(wheelState.top > 300, `wheel must scroll the inner Maven module region (${wheelState.top})`)
      assert.ok(wheelState.lastTop >= wheelState.scrollTop - 1 && wheelState.lastBottom <= wheelState.scrollBottom + 1,
        'the last Maven module is reachable by wheel')
      assert.match(wheelState.text, /scum_toolkit_codec/)

      const ultrawide = await resize(2000, 900, 'maven-log-ultrawide')
      assertAnchored(ultrawide, 'maven-log-ultrawide')
      assert.ok(ultrawide.logRect.height >= 200, 'ultra-wide keeps the flexed Maven log visible')
      await shot('maven-log-ultrawide.png')
      const narrowLog = await resize(430, 760, 'maven-log-narrow')
      assertAnchored(narrowLog, 'maven-log-narrow')
      assert.ok(narrowLog.logRect.height >= 100, 'narrow view keeps a usable Maven log')
      assert.equal(narrowLog.mavenModuleRows, 19)
      await shot('maven-log-narrow.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1440, height: 900, mode: 'ansi', scenarioName: 'log-virtualization' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      const waitFrames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await page.evaluate(() => {
        window.__previewSetState('svc-api', 'running', { pid: 52351, startedAt: Date.now() - 1000 })
        const logs = []
        logs.push({ seq: 1, stream: 'stdout', text: '\u001b[31mANSI-START-RED' })
        for (let seq = 2; seq <= 2000; seq += 1) {
          let text = `VIRTUAL-LINE-${String(seq).padStart(4, '0')}`
          if (seq === 1990) text = '\u001b[0mPLAIN-AFTER-RESET'
          else if (seq === 1991) text = '\u001b[32mGREEN-START'
          else if (seq === 2000) text = 'GREEN-LINE-2000'
          else if (seq % 337 === 0) text += ' ' + 'long-wrap-segment '.repeat(32)
          logs.push({ seq, stream: 'stdout', text })
        }
        window.__preview.logsByService['svc-api'] = logs
      })
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.waitForSelector('.sd-log-panel .sd-log-viewport')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('GREEN-LINE-2000'), null, { timeout: 6000 })
      const bottom = await measure('log-virtualized-bottom')
      assert.equal(bottom.logOverflowAnchor, 'none')
      assert.ok(bottom.logRowDomCount >= 8 && bottom.logRowDomCount <= 80, `full 2000-entry buffer renders a bounded slice (${bottom.logRowDomCount} rows)`)
      assert.equal(bottom.logRowDomCount < 2000 / 10, true)
      assert.equal(bottom.logRowLastSeq, 2000)
      assert.ok(bottom.logRowFirstSeq >= 1800)
      assert.equal(bottom.logFollowPressed, 'true')
      assert.equal(bottom.logGreenSeqs.includes(2000), true)
      assert.equal(bottom.logScrollHeight > 2000 * 15, true)

      // Scroll into the retained middle: inherited ANSI color must survive the
      // mounted slice changing, and follow pauses instead of snapping back.
      await page.evaluate(() => {
        const viewport = document.querySelector('.sd-log-viewport')
        viewport.scrollTop = 10000
        viewport.dispatchEvent(new Event('scroll', { bubbles: true }))
      })
      await page.waitForFunction(() => document.querySelector('.sd-log-follow')?.getAttribute('aria-pressed') === 'false')
      await waitFrames()
      const paused = await measure('log-virtualized-paused')
      assert.equal(paused.logFollowPressed, 'false')
      assert.ok(paused.logFirstVisibleSeq > 100 && paused.logFirstVisibleSeq < 1500)
      assert.equal(paused.logRedSeqs.includes(paused.logFirstVisibleSeq), true, 'inherited red ANSI state is preserved on a randomly scrolled slice')
      assert.ok(paused.logRowDomCount <= 80)

      // Narrow and short resizes while paused: anchor row and offset survive,
      // and the flexed log viewport still fits the host.
      await page.setViewportSize({ width: 1120, height: 640 })
      await waitFrames()
      const resized = await measure('log-virtualized-paused-resized')
      assert.equal(resized.logFirstVisibleSeq, paused.logFirstVisibleSeq)
      assert.ok(Math.abs(resized.logFirstVisibleOffset - paused.logFirstVisibleOffset) <= 3)
      await page.setViewportSize({ width: 1440, height: 900 })
      await waitFrames()
      const restored = await measure('log-virtualized-paused-restored')
      assert.equal(restored.logFirstVisibleSeq, paused.logFirstVisibleSeq)
      assert.ok(Math.abs(restored.logFirstVisibleOffset - paused.logFirstVisibleOffset) <= 3)

      // Simulate Host ring-buffer eviction and a burst appended between polls:
      // 90 oldest entries disappear, 90 new green lines arrive. The paused
      // anchor is retained and keeps its offset; new lines keep stream state
      // across prefix eviction (continuous seq, no gap).
      const syncTarget = await page.evaluate(() => {
        const logs = window.__preview.logsByService['svc-api']
        for (let seq = 2001; seq <= 2090; seq += 1) {
          logs.push({ seq, stream: 'stdout', text: `VIRTUAL-LINE-${String(seq).padStart(4, '0')} GREEN-INHERITED` })
        }
        logs.splice(0, 90)
        return window.__preview.syncCount
      })
      await page.waitForFunction((target) => window.__preview.syncCount > target, syncTarget)
      await page.waitForTimeout(180)
      await waitFrames()
      const evicted = await measure('log-virtualized-paused-evicted')
      assert.equal(evicted.logFirstVisibleSeq, paused.logFirstVisibleSeq)
      assert.ok(Math.abs(evicted.logFirstVisibleOffset - paused.logFirstVisibleOffset) <= 3)
      assert.equal(evicted.logFollowPressed, 'false')
      assert.equal(evicted.logRedSeqs.includes(evicted.logFirstVisibleSeq), true)

      // Resume follows the new tail; inherited green survives even though the
      // SGR that established it was in an evicted prefix.
      await page.click('.sd-log-follow')
      await page.waitForFunction(() => document.querySelector('.sd-log-follow')?.getAttribute('aria-pressed') === 'true')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('VIRTUAL-LINE-2090'), null, { timeout: 5000 })
      const resumed = await measure('log-virtualized-resumed')
      assert.equal(resumed.logFollowPressed, 'true')
      assert.equal(resumed.logRowLastSeq, 2090)
      assert.ok(resumed.logRowDomCount <= 80)
      assert.equal(resumed.logGreenSeqs.includes(2090), true)
      await shot('service-log-virtualized.png')

      // Collapse removes the viewport and its mounted rows; re-open rebinds
      // the next DOM node and returns to the virtualized tail.
      await page.click('.sd-log-collapse')
      await page.waitForFunction(() => document.querySelector('.sd-log-panel') === null)
      const collapsed = await measure('log-virtualized-collapsed')
      assert.equal(collapsed.logRowDomCount, 0)
      await page.click('.sd-log-launcher .sd-log-tab-run')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('VIRTUAL-LINE-2090'), null, { timeout: 5000 })
      const reopened = await measure('log-virtualized-reopened')
      assert.ok(reopened.logRowDomCount > 0 && reopened.logRowDomCount <= 80)
      assert.equal(reopened.logRowLastSeq, 2090)
      assert.equal(reopened.logGreenSeqs.includes(2090), true)
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1280, height: 860, scenarioName: 'config-edit' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-tree .sd-group').length === 3)
      await page.click('.sd-service-row[data-service-id="svc-api"] .sd-service')
      await page.waitForSelector('.sd-detail[data-service-id="svc-api"]')
      await page.click('.sd-config-edit')
      await page.waitForFunction(() => document.querySelector('.sd-config-save') && !document.querySelector('.sd-config-save').disabled)
      assert.equal(await page.locator('.sd-config-input, .sd-config-name-input, input.sd-config-field').count() >= 0, true)
      assert.match(await page.locator('.sd-modal[role="dialog"]').innerText(), /名称/)
      assert.equal(await page.locator('.sd-modal[role="dialog"] input').first().inputValue(), 'ScumApiApplication')
      await shot('config-edit.png')
      await page.click('.sd-config-cancel')
      await page.waitForFunction(() => document.querySelector('.sd-modal[role="dialog"]') === null)
      await measure()
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1440, height: 900, scenarioName: 'scripts-light' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-service-row').length === 15)
      await page.evaluate(() => { window.__preview.scriptExclusionRequests = []; window.__preview.actionRequests = [] })
      await page.click('.sd-view-tab-scripts')
      await page.waitForFunction(() => document.querySelectorAll('.sd-script-row').length === 6 && document.querySelector('.sd-script-overview'))
      const overview = await measure('scripts-overview-light')
      assert.equal(overview.view, 'scripts')
      assert.match(overview.toolbarText, /脚本\s*6/)
      assert.match(overview.sideSummary, /6 个脚本 · 5 个可用/)
      assert.equal(overview.selectedServiceId, null)
      assert.equal(overview.visibleScriptRows, 0, 'first entry shows collapsed top-level directories and does not auto-select a script')
      assert.deepEqual(overview.scriptGroups.filter((group) => group.visible).map((group) => [group.key, group.label, group.count, group.expanded]), [
        ['scum_toolkit_matrix', 'scum_toolkit_matrix', '3', 'false'],
        ['scum_toolkit_server', 'scum_toolkit_server', '2', 'false'],
        ['.', '工作区根', '1', 'false'],
      ])
      assert.equal(overview.scriptRows.length, 6)
      assert.ok(overview.scriptRows.every((row) => !row.visible))
      assert.ok(overview.scriptRows.every((row) => row.name === row.name.split('/').at(-1)), 'script row main text is the filename only')
      assert.match(overview.scriptOverviewText, /展开左侧目录选择脚本/)
      assert.equal(overview.scriptRows.find((row) => row.name === 'broken.sh').badge, '缺少 Bash')
      await shot('scripts-overview-light.png')

      // Real relative directory tree: project -> scripts -> deploy, with a
      // separate workspace-root group and same filenames in different folders.
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'true')
      assert.equal(await page.locator('.sd-script-group[data-script-dir="scum_toolkit_matrix/scripts"] > .sd-script-group-head').getAttribute('aria-expanded'), 'false')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix/scripts"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelectorAll('.sd-script-row').length === 6 && document.querySelector('.sd-script-row[data-script-id="script-0000000000000001"]')?.offsetParent !== null)
      let tree = await measure('scripts-tree-light')
      assert.equal(tree.visibleScriptRows, 2, 'only expanded project/scripts level rows are visible')
      assert.deepEqual(tree.scriptRows.filter((row) => row.visible).map((row) => row.name), ['run.bat', 'run.sh'])
      assert.deepEqual(tree.scriptRows.filter((row) => row.visible).map((row) => row.path.split(' · ')[0]), [
        'scum_toolkit_matrix/scripts/run.bat', 'scum_toolkit_matrix/scripts/run.sh',
      ])
      assert.ok(tree.scriptRows.filter((row) => row.visible).every((row) => row.quickVisible && row.quickRight <= row.rowRight + 1 && !row.nameTruncated))
      assert.equal(tree.scriptGroups.find((group) => group.key === 'scum_toolkit_matrix/scripts/deploy').count, '1')
      assert.equal(tree.scriptGroups.find((group) => group.key === 'scum_toolkit_matrix/scripts/deploy').expanded, 'false')
      await shot('scripts-tree-light.png')

      // Keyboard selects the row; the detail keeps real command/cwd/logs.
      const runBat = page.locator('.sd-script-row[data-script-id="script-0000000000000001"] .sd-script-service')
      await runBat.focus()
      await page.keyboard.press('Enter')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000001"]')
      let detail = await measure('scripts-detail-light')
      assert.match(detail.selectedPath, /scum_toolkit_matrix\/scripts\/run\.bat/)
      assert.equal(await page.locator('.sd-script-cwd').innerText(), 'scum_toolkit_matrix/scripts')
      assert.equal(detail.scriptInfoGrid.length, 2)
      assert.ok(detail.scriptInfoGrid.every((item) => item.gap !== null && item.gap >= 2), 'interpreter/cwd labels are separated from their values')
      assert.equal(await page.locator('.sd-package-action').count(), 0, 'the scripts view is not mixed with packaging actions')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), false)
      assert.equal(await page.locator('.sd-run-stop').isDisabled(), true)
      await page.click('.sd-command-toggle-run')
      assert.match(await page.locator('.sd-command-body').innerText(), /cmd\.exe · scum_toolkit_matrix\/scripts\/run\.bat/)
      assert.match(await page.locator('.sd-command-body').innerText(), /仅用于阅读/)
      assert.equal((await page.locator('.sd-command-body').innerText()).includes('SERVICE_DECK_SCRIPT'), false)
      await page.click('.sd-run-start')
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'running')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('批处理输出 · 中文示例'))
      assert.match(await page.locator('.sd-log-viewport').innerText(), /标准错误流 · 中文示例/)
      assert.equal(await page.locator('.sd-log-tab-package').count(), 0, 'scripts only expose the run-log tab')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), true)
      assert.equal(await page.locator('.sd-run-stop').isDisabled(), false)
      assert.equal(await page.locator('.sd-run-restart').isDisabled(), false)
      assert.equal((await measure('scripts-family-running')).scriptGroups.find((group) => group.key === 'scum_toolkit_matrix').running, '1')
      await shot('scripts-light.png')

      // Excluding a running script keeps the stop/log entry and the remembered
      // exclusion; it must not stop the script implicitly.
      await page.click('.sd-script-row[data-script-id="script-0000000000000001"] .sd-script-row-action')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000001"]')?.getAttribute('data-script-excluded') === 'true')
      let excludedDetail = await measure('scripts-excluded-running')
      assert.equal(excludedDetail.selectedServiceId, 'script-0000000000000001')
      assert.equal(await page.locator('.sd-work-main').getAttribute('data-run-status'), 'running')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), true)
      assert.equal(await page.locator('.sd-run-restart').isDisabled(), true)
      assert.equal(await page.locator('.sd-run-stop').isDisabled(), false)
      assert.equal(await page.locator('.sd-log-panel .sd-log-viewport').count(), 1)
      assert.match(await page.locator('.sd-script-note-warn').innerText(), /已排除；运行中的进程仍可停止和查看日志/)
      await shot('scripts-excluded-running.png')
      await page.click('.sd-run-stop')
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'stopped')
      assert.equal(await page.locator('.sd-script-row[data-script-id="script-0000000000000001"]').getAttribute('data-script-excluded'), 'true')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), true)
      await page.click('.sd-script-row[data-script-id="script-0000000000000001"] .sd-script-row-action')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000001"]')?.getAttribute('data-script-excluded') === 'false')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), false)

      // Shell script: actual filename in the read-only command, explicit cwd,
      // Chinese stdout/stderr, stop through the shared run controls.
      await page.click('.sd-script-row[data-script-id="script-0000000000000002"] .sd-script-service')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000002"]')
      assert.match(await page.locator('.sd-detail-path').innerText(), /scum_toolkit_matrix\/scripts\/run\.sh/)
      assert.equal(await page.locator('.sd-script-cwd').innerText(), 'scum_toolkit_matrix/scripts')
      await page.click('.sd-command-toggle-run')
      const shellCommand = await page.locator('.sd-command-body').innerText()
      assert.match(shellCommand, /bash · scum_toolkit_matrix\/scripts\/run\.sh/)
      assert.equal(shellCommand.includes('SERVICE_DECK_SCRIPT'), false)
      await page.click('.sd-run-start')
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'running')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('Shell输出 · 中文示例'))
      assert.match(await page.locator('.sd-log-viewport').innerText(), /标准错误流 · 中文示例/)
      await page.click('.sd-run-stop')
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'stopped')

      // Folder rule: another project's folder exclusion affects that folder
      // only, then restores from the detail control.
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server"] > .sd-script-group-head')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server/scripts"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000004"]')?.offsetParent !== null)
      await page.click('.sd-script-row[data-script-id="script-0000000000000004"] .sd-script-service')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000004"]')
      await page.click('.sd-script-exclude-folder')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000004"]')?.getAttribute('data-script-excluded') === 'true')
      assert.match(await page.locator('.sd-script-row[data-script-id="script-0000000000000004"] .sd-script-badge').innerText(), /文件夹排除/)
      assert.equal(await page.locator('.sd-script-row[data-script-id="script-0000000000000001"]').getAttribute('data-script-excluded'), 'false')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), true)
      await page.click('.sd-script-exclude-folder')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000004"]')?.getAttribute('data-script-excluded') === 'false')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), false)
      const requests = await page.evaluate(() => window.__preview.scriptExclusionRequests.map((entry) => [entry.action, entry.scriptId, entry.excluded]))
      assert.deepEqual(requests.slice(0, 3), [
        ['scriptExclude', 'script-0000000000000001', true],
        ['scriptExclude', 'script-0000000000000001', false],
        ['scriptFolderExclude', 'script-0000000000000004', true],
      ])
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1440, height: 900, theme: 'dark', scenarioName: 'scripts-dark' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-service-row').length === 15)
      await page.click('.sd-view-tab-scripts')
      await page.waitForFunction(() => document.querySelectorAll('.sd-script-row').length === 6)
      assert.equal(await page.locator('.sd-detail[data-service-id]').count(), 0)
      const overview = await measure('scripts-overview-dark')
      assert.equal(overview.rootBackground, 'rgb(22, 22, 26)')
      assert.deepEqual(overview.scriptGroups.filter((group) => group.visible).map((group) => group.count), ['3', '2', '1'])
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server"] > .sd-script-group-head')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server/scripts"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000004"]')?.offsetParent !== null)
      await page.click('.sd-script-row[data-script-id="script-0000000000000004"] .sd-script-service')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000004"]')
      const detail = await measure('scripts-detail-dark')
      assert.equal(detail.scriptInfoGrid.length, 2)
      assert.ok(detail.scriptInfoGrid.every((item) => item.gap !== null && item.gap >= 2))
      assert.equal(detail.visibleScriptRows, 1, 'same run.bat filename is distinguishable by its expanded directory path')
      await page.click('.sd-run-start')
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'running')
      await page.waitForFunction(() => document.querySelector('.sd-log-viewport')?.innerText.includes('批处理输出 · 中文示例'))
      await shot('scripts-dark.png')
      await page.click('.sd-run-stop')
      await page.waitForFunction(() => document.querySelector('.sd-work-main')?.getAttribute('data-run-status') === 'stopped')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 430, height: 760, scenarioName: 'scripts-narrow' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-service-row').length === 15)
      await page.click('.sd-view-tab-scripts')
      await page.waitForFunction(() => document.querySelectorAll('.sd-script-row').length === 6)
      const overview = await measure('scripts-narrow-overview')
      assert.equal(overview.view, 'scripts')
      assert.equal(overview.visibleScriptRows, 0)
      assert.deepEqual(overview.scriptGroups.filter((group) => group.visible).map((group) => [group.label, group.count]), [
        ['scum_toolkit_matrix', '3'], ['scum_toolkit_server', '2'], ['工作区根', '1'],
      ])
      await shot('scripts-narrow-overview.png')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server"] > .sd-script-group-head')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server/tools"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000005"]')?.offsetParent !== null)
      const tree = await measure('scripts-narrow-tree')
      const visible = tree.scriptRows.filter((row) => row.visible)
      assert.deepEqual(visible.map((row) => row.name), ['broken.sh'])
      assert.ok(visible.every((row) => !row.quickVisible && row.nameWidth > 0 && row.rowWidth > 60), 'narrow rows drop the trailing quick button and keep the filename usable')
      await page.click('.sd-script-row[data-script-id="script-0000000000000005"] .sd-script-service')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000005"]')
      const detail = await measure('scripts-narrow-detail')
      assert.match(await page.locator('.sd-script-note-warn').innerText(), /缺少 Bash/)
      assert.match(await page.locator('.sd-detail-path').innerText(), /scum_toolkit_server\/tools\/broken\.sh/)
      assert.equal(detail.scriptInfoGrid.length, 2)
      assert.ok(detail.scriptInfoGrid.every((item) => item.gap !== null && item.gap >= 2), 'narrow script labels keep spacing from their values')
      assert.equal(await page.locator('.sd-run-start').isDisabled(), true)
      assert.equal(await page.locator('.sd-run-stop').isDisabled(), true)
      await shot('scripts-narrow.png')
    }, screenshots, checks, failures)

    await withScenario(browser, dependencies, { ...base, width: 1440, height: 900, scenarioName: 'scripts-tree-interactions' }, async ({ page, shot, measure }) => {
      await page.waitForFunction(() => document.querySelectorAll('.sd-service-row').length === 15)
      await page.evaluate(() => { window.__preview.actionRequests = []; window.__preview.scriptExclusionRequests = [] })
      await page.click('.sd-view-tab-scripts')
      await page.waitForFunction(() => document.querySelectorAll('.sd-script-row').length === 6 && document.querySelector('.sd-script-overview'))
      const first = await measure('scripts-tree-first-entry')
      assert.equal(first.selectedServiceId, null)
      assert.equal(first.visibleScriptRows, 0)
      assert.deepEqual(first.scriptGroups.filter((group) => group.visible).map((group) => [group.key, group.expanded, group.count]), [
        ['scum_toolkit_matrix', 'false', '3'], ['scum_toolkit_server', 'false', '2'], ['.', 'false', '1'],
      ])

      // Running a root-level script opens its synthetic workspace-root group
      // and marks it; explicit collapse must win and survive polling.
      await page.evaluate(() => { window.__previewSetState('script-0000000000000006', 'running', { pid: 4242 }) })
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="."] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'true')
      let rootRunning = await measure('scripts-root-running-auto')
      assert.equal(rootRunning.scriptGroups.find((group) => group.key === '.').running, '1')
      assert.equal(rootRunning.visibleScriptRows, 1)
      await page.click('.sd-script-group[data-script-dir="."] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="."] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'false')
      await page.waitForTimeout(120)
      const rootCollapsed = await measure('scripts-root-running-explicit-collapse')
      assert.equal(rootCollapsed.scriptGroups.find((group) => group.key === '.').expanded, 'false')
      assert.equal(rootCollapsed.scriptGroups.find((group) => group.key === '.').running, '1')
      assert.equal(rootCollapsed.visibleScriptRows, 0)
      await shot('scripts-root-collapsed-running.png')
      await page.click('.sd-script-group[data-script-dir="."] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="."] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'true')
      await page.evaluate(() => { window.__previewSetState('script-0000000000000006', 'idle') })
      await page.click('.sd-script-group[data-script-dir="."] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="."] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'false')

      // Keyboard expands project and nested scripts groups; only their direct
      // rows are visible while deploy/tools/root stay collapsed.
      const matrixHead = page.locator('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')
      await matrixHead.focus()
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'true')
      const matrixScriptsHead = page.locator('.sd-script-group[data-script-dir="scum_toolkit_matrix/scripts"] > .sd-script-group-head')
      await matrixScriptsHead.focus()
      await page.keyboard.press('Space')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000001"]')?.offsetParent !== null)
      assert.equal(await page.locator('.sd-script-group[data-script-dir="scum_toolkit_matrix/scripts/deploy"] > .sd-script-group-head').getAttribute('aria-expanded'), 'false')

      // Selecting a script then explicitly collapsing its parent hides the row
      // but keeps the right detail useful and never triggers a run.
      await page.click('.sd-script-row[data-script-id="script-0000000000000001"] .sd-script-service')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000001"]')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'false')
      const hiddenSelected = await measure('scripts-selected-hidden')
      assert.equal(hiddenSelected.selectedServiceId, 'script-0000000000000001')
      assert.match(hiddenSelected.detailText, /scum_toolkit_matrix\/scripts\/run\.bat/)
      assert.equal(hiddenSelected.scriptRows.find((row) => row.id === 'script-0000000000000001').visible, false)
      assert.equal(hiddenSelected.scriptRows.find((row) => row.id === 'script-0000000000000001').selected, true)
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000001"]')?.offsetParent !== null)

      // Expose server/scripts too; deploy, tools and root remain collapsed.
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server"] > .sd-script-group-head')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_server/scripts"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000004"]')?.offsetParent !== null)
      const expanded = await measure('scripts-visible-range')
      assert.deepEqual(expanded.scriptRows.filter((row) => row.visible).map((row) => row.id), [
        'script-0000000000000001', 'script-0000000000000002', 'script-0000000000000004',
      ])
      // Shift range follows visible DFS tree order and never crosses collapsed deploy/tools/root.
      await page.locator('.sd-script-row[data-script-id="script-0000000000000004"] .sd-script-service').click({ modifiers: ['Shift'] })
      await page.waitForSelector('.sd-bulk-main')
      let selectedIds = await page.locator('.sd-bulk-selection-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-service-id')))
      assert.deepEqual(selectedIds, ['script-0000000000000001', 'script-0000000000000002', 'script-0000000000000004'])
      assert.match(await page.locator('.sd-bulk-selection-list').innerText(), /scum_toolkit_matrix\/scripts\/run\.bat/)
      assert.match(await page.locator('.sd-bulk-selection-list').innerText(), /scum_toolkit_server\/scripts\/run\.bat/)
      assert.equal((await page.evaluate(() => window.__preview.actionRequests.length)), 0)
      // Plain click in shortcut transient multi collapses back to that one detail.
      await page.click('.sd-script-row[data-script-id="script-0000000000000002"] .sd-script-service')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000002"]')

      // Explicit pinned multi-select: collapse keeps hidden selected items in
      // the right panel scope with full paths, and directory clicks do not
      // change selection or cause lifecycle/exclusion requests.
      await page.click('.sd-sidebar .sd-multi-toggle')
      await page.waitForSelector('.sd-bulk-main')
      await page.click('.sd-script-row[data-script-id="script-0000000000000002"] .sd-script-service')
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 0)
      for (const id of ['script-0000000000000001', 'script-0000000000000002', 'script-0000000000000004']) {
        if (await page.locator(`.sd-script-row[data-script-id="${id}"] .sd-script-service`).getAttribute('aria-pressed') === 'false') {
          await page.click(`.sd-script-row[data-script-id="${id}"] .sd-script-service`)
        }
      }
      await page.waitForFunction(() => document.querySelectorAll('.sd-bulk-selection-row').length === 3)
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')?.getAttribute('aria-expanded') === 'false')
      const collapsedSelection = await measure('scripts-bulk-hidden-selection')
      assert.equal(collapsedSelection.visibleScriptRows, 1, 'only the still-expanded server run.bat remains visible')
      selectedIds = await page.locator('.sd-bulk-selection-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-service-id')))
      assert.deepEqual(selectedIds, ['script-0000000000000001', 'script-0000000000000002', 'script-0000000000000004'])
      const bulkText = await page.locator('.sd-bulk-selection-list').innerText()
      assert.match(bulkText, /scum_toolkit_matrix\/scripts\/run\.bat/)
      assert.match(bulkText, /scum_toolkit_matrix\/scripts\/run\.sh/)
      assert.match(bulkText, /scum_toolkit_server\/scripts\/run\.bat/)
      assert.match(await page.locator('.sd-bulk-head .sd-detail-name').innerText(), /已选 3 个服务/)
      assert.equal(await page.evaluate(() => window.__preview.actionRequests.length), 0)
      assert.equal(await page.evaluate(() => window.__preview.scriptExclusionRequests.length), 0)
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000001"]')?.offsetParent !== null)
      assert.equal(await page.locator('.sd-script-row[data-script-id="script-0000000000000001"] .sd-script-service').getAttribute('aria-pressed'), 'true')
      await page.click('.sd-script-group[data-script-dir="scum_toolkit_matrix/scripts/deploy"] > .sd-script-group-head')
      await page.waitForFunction(() => document.querySelector('.sd-script-row[data-script-id="script-0000000000000003"]')?.offsetParent !== null)
      selectedIds = await page.locator('.sd-bulk-selection-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-service-id')))
      assert.deepEqual(selectedIds, ['script-0000000000000001', 'script-0000000000000002', 'script-0000000000000004'])
      assert.equal(await page.evaluate(() => window.__preview.actionRequests.length), 0)
      assert.equal(await page.evaluate(() => window.__preview.scriptExclusionRequests.length), 0)

      // Switching views keeps explicit directory state and never triggers a run.
      await page.click('.sd-bulk-exit')
      await page.waitForSelector('.sd-detail[data-service-id="script-0000000000000004"]')
      await page.click('.sd-view-tab-services')
      await page.waitForFunction(() => document.querySelector('.sd-shell')?.getAttribute('data-sd-view') === 'services')
      await page.click('.sd-view-tab-scripts')
      await page.waitForFunction(() => document.querySelector('.sd-shell')?.getAttribute('data-sd-view') === 'scripts')
      const afterSwitch = await measure('scripts-after-view-switch')
      assert.equal(afterSwitch.scriptGroups.find((group) => group.key === 'scum_toolkit_matrix').expanded, 'true')
      assert.equal(afterSwitch.scriptGroups.find((group) => group.key === 'scum_toolkit_server').expanded, 'true')
      assert.equal(await page.evaluate(() => window.__preview.actionRequests.length), 0)
      assert.equal(await page.evaluate(() => window.__preview.scriptExclusionRequests.length), 0)
    }, screenshots, checks, failures)
  } finally {
    await browser.close()
  }
  await fs.writeFile(path.join(previewRoot, 'report.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    kind: 'synthetic-preview-fixture',
    screenshots,
    checks,
    failures,
  }, null, 2))
  if (failures.length > 0) {
    throw new Error(`Preview suite failed in ${failures.length} scenario(s):\n${failures.map((failure) => `${failure.scenario}: ${failure.message}`).join('\n\n')}`)
  }
  return { screenshots, checks, failures }
}
