import crypto from 'node:crypto'
import { ServiceDeckError, errorResponse } from './errors.js'
import { normalizeBatchServiceIds } from './batch-input.js'
import { scanWorkspace } from './scanner.js'
import { createRunConfigStore } from './run-config-store.js'
import { PackageTaskManager } from './package-manager.js'
import { mavenRootInstallPlan, unavailablePublicPackage } from './package-plan.js'
import {
  inspectMavenToolchain,
  MavenSettingsStore,
  MavenWorkbenchStore,
  publicMavenContext,
  resolveMavenRunLaunch,
  validateMavenSettingsInput,
} from './maven-settings.js'
import {
  buildJavaLaunch,
  capabilitiesForGroup,
  configInputFromStored,
  configTextFields,
  emptyConfigFields,
  isJavaGroup,
  javaIdentityOf,
  normalizeConfigFields,
  sameConfigFields,
  sourceSnapshotOf,
} from './java-run-config.js'
import { ScriptExclusionStore } from './script-store.js'
import {
  applyScriptExclusions,
  findScriptFolderRule,
  publicScriptRuleSet,
  publicScriptService,
  scriptFolderRuleId,
} from './scripts.js'

const ACTIVE_STATUSES = new Set(['starting', 'running', 'stopping'])
export const BATCH_CONCURRENCY = 3

function configNotFound() {
  return new ServiceDeckError('CONFIG_NOT_FOUND', '该 Java 运行配置已不存在，请刷新列表。', { status: 404 })
}

function storedInvalid(error) {
  return new ServiceDeckError('CONFIG_STORED_INVALID', '本地保存的 Java 配置未通过重新校验，请编辑修正或重置后再启动。', {
    status: 409,
    details: { cause: error?.code || 'CONFIG_INVALID' },
  })
}

function snapshotFor(base) {
  const identity = javaIdentityOf(base)
  return {
    ...sourceSnapshotOf(base),
    mainClass: identity?.mainClass ?? null,
    module: base.relativePath,
  }
}

function fieldsShape(fields, fallbackName) {
  if (!fields || typeof fields !== 'object') return emptyConfigFields(fallbackName)
  return {
    name: typeof fields.name === 'string' && fields.name ? fields.name : fallbackName,
    profiles: Array.isArray(fields.profiles) ? fields.profiles : [],
    jvmOptions: Array.isArray(fields.jvmOptions) ? fields.jvmOptions : [],
    programArgs: Array.isArray(fields.programArgs) ? fields.programArgs : [],
    env: Array.isArray(fields.env) ? fields.env : [],
  }
}

function publicRunConfig(entry) {
  const fields = fieldsShape(entry.fields, entry.sourceName)
  const capabilities = capabilitiesForGroup(entry.group)
  return {
    kind: entry.kind,
    sourceId: entry.sourceId,
    sourceName: entry.sourceName,
    mainClass: entry.identity?.mainClass ?? null,
    module: entry.identity?.module ?? null,
    capabilities: capabilities.supported,
    profiles: [...fields.profiles],
    jvmOptionCount: fields.jvmOptions.length,
    programArgCount: fields.programArgs.length,
    envKeyCount: fields.env.length,
    envKeys: fields.env.map(({ key }) => key),
    customized: entry.customized,
    sourceAvailable: entry.sourceAvailable,
    invalid: Boolean(entry.invalidError),
    canEdit: true,
    canCopy: entry.sourceAvailable && !entry.invalidError,
    canDelete: entry.kind === 'clone',
    canReset: entry.kind === 'default' && entry.customized,
  }
}

function publicFor(entry) {
  const safeFields = fieldsShape(entry.fields, entry.sourceName)
  const basePublic = entry.basePublic ?? {
    id: entry.id,
    name: entry.snapshot?.name || entry.sourceName,
    group: entry.group,
    groupLabel: entry.snapshot?.groupLabel || entry.group,
    technology: entry.snapshot?.technology || entry.group,
    relativePath: entry.snapshot?.relativePath || entry.identity?.module || '',
    description: entry.snapshot?.description || '',
    command: entry.snapshot?.command || '',
    missingTools: [...(entry.snapshot?.missingTools ?? [])],
    hints: [...(entry.snapshot?.hints ?? [])],
    removed: false,
  }
  const name = typeof safeFields.name === 'string' && safeFields.name ? safeFields.name : (entry.sourceName || basePublic.name)
  return {
    ...basePublic,
    id: entry.id,
    name,
    runConfig: publicRunConfig(entry),
    package: basePublic.package ?? unavailablePublicPackage(entry.base ? 'unavailable' : 'source-unavailable'),
  }
}

function makeJavaEntry({
  id,
  kind,
  sourceId,
  sourceName,
  base = null,
  basePublic = null,
  snapshot = null,
  fields,
  identity,
  group,
  sourceAvailable,
  customized,
  invalidError = null,
}) {
  let service = null
  let failure = invalidError
  if (!failure && sourceAvailable && base) {
    try {
      const launch = buildJavaLaunch(base, fields)
      service = { ...base, id, name: fields.name, launch }
    } catch (error) {
      failure = error
    }
  }
  const entry = {
    id,
    kind,
    sourceId,
    sourceName,
    base,
    basePublic,
    snapshot,
    fields,
    identity,
    group,
    sourceAvailable,
    customized,
    invalidError: failure,
    service,
    public: null,
  }
  entry.public = publicFor(entry)
  return entry
}

function fallbackIdentity(snapshot) {
  return {
    mainClass: snapshot?.mainClass ?? null,
    module: snapshot?.module ?? snapshot?.relativePath ?? null,
  }
}

function defaultEntry(base, basePublic, override) {
  if (!override) {
    return makeJavaEntry({
      id: base.id,
      kind: 'default',
      sourceId: base.id,
      sourceName: base.name,
      base,
      basePublic,
      fields: emptyConfigFields(base.name),
      identity: javaIdentityOf(base),
      group: base.group,
      sourceAvailable: true,
      customized: false,
    })
  }
  const raw = fieldsShape(override, base.name)
  let fields = raw
  let invalidError = null
  try {
    fields = normalizeConfigFields(configInputFromStored(raw), base.group)
  } catch (error) {
    invalidError = error
  }
  const defaults = emptyConfigFields(base.name)
  const customized = Boolean(invalidError) || !sameConfigFields(fields, defaults)
  return makeJavaEntry({
    id: base.id,
    kind: 'default',
    sourceId: base.id,
    sourceName: base.name,
    base,
    basePublic,
    fields,
    identity: javaIdentityOf(base),
    group: base.group,
    sourceAvailable: true,
    customized,
    invalidError,
  })
}

function cloneEntry(record, base, basePublic) {
  if (base && basePublic) {
    const raw = fieldsShape(record, base.name)
    let fields = raw
    let invalidError = null
    try {
      fields = normalizeConfigFields(configInputFromStored(raw), base.group)
    } catch (error) {
      invalidError = error
    }
    return makeJavaEntry({
      id: record.id,
      kind: 'clone',
      sourceId: record.sourceId,
      sourceName: base.name,
      base,
      basePublic,
      fields,
      identity: javaIdentityOf(base),
      group: base.group,
      sourceAvailable: true,
      customized: true,
      invalidError,
    })
  }
  const snapshot = record.sourceSnapshot || {}
  const raw = fieldsShape(record, snapshot.name || record.name || record.id)
  let fields = raw
  let invalidError = null
  try {
    fields = normalizeConfigFields(configInputFromStored(raw), snapshot.group)
  } catch (error) {
    invalidError = error
  }
  return makeJavaEntry({
    id: record.id,
    kind: 'clone',
    sourceId: record.sourceId,
    sourceName: snapshot.name || record.sourceId,
    snapshot,
    fields,
    identity: fallbackIdentity(snapshot),
    group: snapshot.group,
    sourceAvailable: false,
    customized: true,
    invalidError,
  })
}

function uniqueCopyName(name, names) {
  const trimmed = typeof name === 'string' && name ? name : 'Java'
  const root = trimmed.length > 68 ? trimmed.slice(0, 68) : trimmed
  let candidate = `${root} 副本`
  if (!names.has(candidate)) return candidate
  for (let index = 2; index < 1000; index += 1) {
    candidate = `${root} 副本 ${index}`
    if (!names.has(candidate)) return candidate
  }
  return `${root} 副本`
}

function assertUniqueConfigName(effective, entryId, sourceId, name) {
  const reserved = [...effective.entries.values()].find((entry) => entry.kind === 'default' && entry.sourceId === sourceId)
  const defaultName = reserved?.base?.name
  for (const other of effective.entries.values()) {
    if (!other.kind || other.sourceId !== sourceId || other.id === entryId) continue
    if (other.public.name === name) {
      throw new ServiceDeckError('CONFIG_NAME_DUPLICATE', `同一 Java 主类下已存在同名运行配置「${name}」，请修改名称。`, {
        status: 409,
        details: { field: 'name' },
      })
    }
  }
  if (entryId !== reserved?.id && defaultName === name) {
    throw new ServiceDeckError('CONFIG_NAME_DUPLICATE', `该名称是扫描默认项名称「${name}」，请修改名称。`, {
      status: 409,
      details: { field: 'name' },
    })
  }
}

function configDetail(entry, workspaceId, manager, names) {
  const capabilities = capabilitiesForGroup(entry.group)
  const fields = fieldsShape(entry.fields, entry.sourceName)
  const text = configTextFields(fields)
  const state = manager.state(workspaceId, entry.id)
  return {
    serviceId: entry.id,
    kind: entry.kind,
    sourceId: entry.sourceId,
    sourceName: entry.sourceName,
    mainClass: entry.identity?.mainClass ?? null,
    module: entry.identity?.module ?? null,
    name: fields.name,
    profiles: text.profiles,
    jvmOptions: text.jvmOptions,
    programArgs: text.programArgs,
    env: text.env,
    capabilities: capabilities.supported,
    capabilityNotes: capabilities.notes,
    customized: entry.customized,
    sourceAvailable: entry.sourceAvailable,
    active: ACTIVE_STATUSES.has(state.status),
    status: state.status,
    invalid: Boolean(entry.invalidError),
    invalidMessage: entry.invalidError?.message || null,
    deletable: entry.kind === 'clone',
    resetAvailable: entry.kind === 'default' && entry.customized,
    suggestedCopyName: uniqueCopyName(entry.public.name, names),
  }
}

/**
 * Host-side coordinator. Service identities, main classes, modules and launch
 * commands come from a fresh static scan; saved Java configurations can only
 * change validated options for those scanned targets, never the target itself.
 */
export function createServiceDeckService({
  resolveWorkspace,
  manager,
  scan = scanWorkspace,
  scanOptions = {},
  configDirectory = null,
  configStore = null,
  packageManager: providedPackageManager = null,
  mavenSettingsStore = null,
  mavenWorkbenchStore = null,
  scriptStore = null,
}) {
  const store = configStore ?? createRunConfigStore(configDirectory ? { directory: configDirectory } : {})
  const mavenStore = mavenSettingsStore ?? new MavenSettingsStore(configDirectory ? { directory: configDirectory } : {})
  const workbenchStore = mavenWorkbenchStore ?? new MavenWorkbenchStore(configDirectory ? { directory: configDirectory } : {})
  const exclusionsStore = scriptStore ?? new ScriptExclusionStore(configDirectory ? { directory: configDirectory } : {})
  const packageManager = providedPackageManager ?? new PackageTaskManager({
    mavenSettingsProvider: () => mavenStore.read(),
  })

  async function workspaceFor(sessionId) {
    return resolveWorkspace(sessionId)
  }

  async function freshServices(workspace) {
    const mavenSettings = await mavenStore.read()
    const scriptExclusions = await exclusionsStore.read(workspace.workspaceId)
    return scan(workspace.root, { ...scanOptions, mavenSettings, scriptExclusions })
  }

  function mavenRootsOf(scanResult) {
    return Array.isArray(scanResult?.mavenRoots) ? scanResult.mavenRoots : []
  }

  function requireMavenRoot(scanResult, rootId) {
    const root = mavenRootsOf(scanResult).find((candidate) => candidate.id === rootId)
    if (!root) {
      throw new ServiceDeckError(
        'MAVEN_ROOT_NOT_FOUND',
        'This Maven root is no longer present in the workspace. Refresh the project list.',
        { status: 404 },
      )
    }
    return root
  }

  async function mavenWorkbenchFor(workspace, scanResult) {
    const roots = mavenRootsOf(scanResult)
    const preferences = await workbenchStore.read(workspace.workspaceId)
    const defaultRootId = roots[0]?.id ?? null
    const selectedRootId = preferences.selectedRootId && roots.some((root) => root.id === preferences.selectedRootId)
      ? preferences.selectedRootId
      : defaultRootId
    return {
      skipTests: typeof preferences.skipTests === 'boolean' ? preferences.skipTests : true,
      selectedRootId,
      defaultRootId,
    }
  }

  async function mavenRunService(workspace, service) {
    if (service.group !== 'spring-boot-maven' && service.group !== 'java-maven') return service
    const settings = await mavenStore.read()
    const resolved = await resolveMavenRunLaunch(service, settings, {
      platform: scanOptions.platform ?? process.platform,
      env: scanOptions.env,
      envPath: scanOptions.envPath,
      workspaceRoot: workspace.root,
    })
    if (!resolved.ok) {
      throw new ServiceDeckError(
        'MAVEN_TOOLCHAIN_UNAVAILABLE',
        resolved.message || 'The configured Maven/JDK toolchain is unavailable. Open Maven settings to fix it.',
        { status: 409, details: { reason: resolved.reason, field: resolved.field ?? null, missingTools: [...(resolved.missingTools ?? [])] } },
      )
    }
    return { ...service, launch: resolved.launch }
  }

  function findScannedService(scanResult, serviceId) {
    const service = scanResult.services.find((candidate) => candidate.id === serviceId)
    if (!service) {
      throw new ServiceDeckError(
        'SERVICE_NOT_FOUND',
        'This service is no longer present in the workspace. Refresh the list.',
        { status: 404 },
      )
    }
    return service
  }

  function ensureTools(service) {
    if (service.missingTools.length === 0) return
    const names = service.missingTools.join('、')
    throw new ServiceDeckError('MISSING_TOOL', `缺少工具：${names}`, {
      status: 409,
      details: { missingTools: [...service.missingTools] },
    })
  }

  function entryPackagePlan(entry) {
    return entry?.service?.packagePlan ?? entry?.base?.packagePlan ?? null
  }

  function registerPackageAliases(workspace, effective) {
    for (const [id, entry] of effective.entries) {
      const plan = entryPackagePlan(entry)
      if (plan?.key) packageManager.registerService(workspace.workspaceId, id, plan.key)
    }
  }

  function assertPackagable(entry) {
    if (!entry || entry.removed || (!entry.kind && !entry.service)) {
      throw new ServiceDeckError('SERVICE_NOT_FOUND', 'This service is no longer present in the workspace. Refresh the list.', { status: 404 })
    }
    const plan = entryPackagePlan(entry)
    if (!plan?.supported) {
      throw new ServiceDeckError('PACKAGE_UNAVAILABLE', 'Local packaging is not available for this service.', {
        status: 409,
        details: { reason: plan?.reason || 'unavailable', missingTools: [...(plan?.missingTools ?? [])] },
      })
    }
    if (!plan.available) {
      throw new ServiceDeckError('PACKAGE_UNAVAILABLE', 'Local packaging tools are unavailable for this service.', {
        status: 409,
        details: { reason: plan.reason || 'unavailable', missingTools: [...(plan.missingTools ?? [])] },
      })
    }
    return plan
  }

  /**
   * Merge one fresh scan with saved workspace-scoped configurations. Stored
   * fields are validated again here, so a manually edited JSON file cannot
   * introduce an option that was rejected by the HTTP layer.
   */
  async function effectiveFor(workspace, scanResult = null) {
    const scanData = scanResult ?? await freshServices(workspace)
    const settings = await store.workspace(workspace.workspaceId)
    const publicById = new Map(scanData.publicServices.map((service) => [service.id, service]))
    const entries = new Map()
    const ordered = []
    const handledClones = new Set()
    const clonesBySource = new Map()
    for (const clone of Object.values(settings.clones)) {
      const list = clonesBySource.get(clone.sourceId) ?? []
      list.push(clone)
      clonesBySource.set(clone.sourceId, list)
    }
    for (const list of clonesBySource.values()) {
      list.sort((left, right) => String(left.createdAt || '').localeCompare(String(right.createdAt || '')) || left.id.localeCompare(right.id))
    }

    for (const base of scanData.services) {
      const basePublic = publicById.get(base.id)
      if (!isJavaGroup(base.group) || !javaIdentityOf(base)) {
        const entry = { id: base.id, kind: null, removed: false, service: base, public: basePublic }
        entries.set(base.id, entry)
        ordered.push(basePublic)
        continue
      }
      const defaultItem = defaultEntry(base, basePublic, settings.defaults[base.id])
      entries.set(base.id, defaultItem)
      ordered.push(defaultItem.public)
      for (const record of clonesBySource.get(base.id) ?? []) {
        handledClones.add(record.id)
        const clone = cloneEntry(record, base, basePublic)
        entries.set(record.id, clone)
        ordered.push(clone.public)
      }
    }
    // Scripts are a separate collection: they are in the lookup map for
    // start/restart validation, but never in the legacy `services` array or
    // its language-group counts.
    const scriptPublic = [...(scanData.publicScripts ?? [])]
    for (const script of scanData.scripts ?? []) {
      const entry = {
        id: script.id,
        kind: null,
        removed: false,
        service: script,
        isScript: true,
        public: publicScriptService(script),
      }
      entries.set(script.id, entry)
    }

    const remainingClones = Object.values(settings.clones)
      .filter((record) => !handledClones.has(record.id))
      .sort((left, right) => String(left.createdAt || '').localeCompare(String(right.createdAt || '')) || left.id.localeCompare(right.id))
    for (const record of remainingClones) {
      const clone = cloneEntry(record, null, null)
      entries.set(record.id, clone)
      ordered.push(clone.public)
    }

    // A process started before the scan lost its source stays visible for
    // stop/log access. It is not a stored Java configuration anymore.
    for (const active of manager.activeServices(workspace.workspaceId)) {
      if (entries.has(active.id)) continue
      if (active.group === 'scripts') {
        const relativePath = active.relativePath || active.name || ''
        const directory = relativePath.includes('/') ? relativePath.slice(0, relativePath.lastIndexOf('/')) : '.'
        const extension = relativePath.slice(relativePath.lastIndexOf('.')).toLowerCase()
        const baseScript = active.script ?? {
          extension,
          directory,
          defaultCwd: directory,
          interpreter: null,
          interpreterAvailable: false,
          interpreterReason: 'removed',
          excluded: false,
          excludedByPath: false,
          excludedByFolder: null,
          available: false,
          reason: 'removed',
        }
        const publicActive = {
          ...active,
          script: { ...baseScript, available: false, reason: 'removed' },
          package: unavailablePublicPackage('unsupported-script'),
        }
        entries.set(active.id, { id: active.id, kind: null, removed: true, service: null, isScript: true, public: publicActive })
        scriptPublic.push(publicActive)
        continue
      }
      const publicActive = { ...active, package: unavailablePublicPackage('source-unavailable') }
      const entry = { id: active.id, kind: null, removed: true, service: null, public: publicActive }
      entries.set(active.id, entry)
      ordered.push(publicActive)
    }

    return {
      scan: scanData,
      settings,
      entries,
      services: ordered,
      scripts: scriptPublic,
      scriptRules: scanData.scriptRules ?? { paths: [], directories: [] },
      names: new Set([...entries.values()].filter((entry) => entry.kind).map((entry) => entry.public.name)),
    }
  }

  function assertStartable(entry) {
    if (!entry || entry.removed || !entry.kind && !entry.service) {
      throw new ServiceDeckError('SERVICE_NOT_FOUND', 'This service is no longer present in the workspace. Refresh the list.', { status: 404 })
    }
    if (!entry.kind) {
      if (entry.isScript) {
        if (entry.removed || !entry.service) {
          throw new ServiceDeckError('SERVICE_NOT_FOUND', 'This script is no longer present in the workspace. Refresh the list.', { status: 404 })
        }
        const service = entry.service
        if (service.script?.excluded) {
          throw new ServiceDeckError('SCRIPT_EXCLUDED', '该脚本已排除；恢复后再启动或重启。', {
            status: 409,
            details: { reason: service.script.excludedByPath ? 'excluded' : 'excluded-folder' },
          })
        }
        if (!service.script?.interpreterAvailable) {
          if (service.missingTools?.length) ensureTools(service)
          throw new ServiceDeckError('SCRIPT_UNAVAILABLE', '该脚本在当前平台缺少可用解释器。', {
            status: 409,
            details: { reason: service.script?.interpreterReason ?? 'unavailable' },
          })
        }
        ensureTools(service)
        return service
      }
      ensureTools(entry.service)
      return entry.service
    }
    if (entry.invalidError) throw storedInvalid(entry.invalidError)
    if (!entry.sourceAvailable || !entry.service) {
      throw new ServiceDeckError('CONFIG_SOURCE_UNAVAILABLE', 'The Java source or module for this saved configuration is no longer available. The saved configuration is retained, but it cannot be started or restarted.', { status: 409 })
    }
    ensureTools(entry.service)
    return entry.service
  }

  async function resolveRunnableService(workspace, effective, serviceId) {
    const entry = effective.entries.get(serviceId)
    const service = assertStartable(entry)
    return mavenRunService(workspace, entry.kind ? service : entry.service)
  }

  return {
    async catalog(sessionId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      registerPackageAliases(workspace, effective)
      const mavenWorkbench = await mavenWorkbenchFor(workspace, effective.scan)
      return {
        workspace: { name: workspace.title, path: workspace.root },
        scannedAt: effective.scan.scannedAt,
        durationMs: effective.scan.durationMs,
        services: effective.services,
        scripts: effective.scripts,
        scriptRules: publicScriptRuleSet(effective.scriptRules),
        states: manager.states(workspace.workspaceId),
        packageStates: packageManager.states(workspace.workspaceId),
        stats: effective.scan.stats,
        warnings: effective.scan.warnings,
        notes: effective.scan.notes,
        maven: effective.scan.maven ?? null,
        mavenRoots: mavenRootsOf(effective.scan),
        mavenWorkbench,
      }
    },

    async mavenSettingsSave(sessionId, settings) {
      const workspace = await workspaceFor(sessionId)
      const validation = await validateMavenSettingsInput(settings, {
        platform: scanOptions.platform ?? process.platform,
      })
      if (!validation.ok) {
        throw new ServiceDeckError('MAVEN_SETTINGS_INVALID', validation.message, {
          status: 400,
          details: { field: validation.field, reason: validation.reason, detail: validation.detail },
        })
      }
      const saved = await mavenStore.save(validation.settings)
      const toolchain = await inspectMavenToolchain(saved, {
        platform: scanOptions.platform ?? process.platform,
        env: scanOptions.env,
        envPath: scanOptions.envPath,
        cwd: workspace.root,
        workspaceRoot: workspace.root,
      })
      return {
        saved: true,
        maven: publicMavenContext(saved, toolchain),
      }
    },

    async mavenPrefsSave(sessionId, rootId, skipTests) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const root = requireMavenRoot(effective.scan, rootId)
      const roots = mavenRootsOf(effective.scan)
      await workbenchStore.save(workspace.workspaceId, { skipTests, selectedRootId: root.id })
      return {
        mavenWorkbench: {
          skipTests,
          selectedRootId: root.id,
          defaultRootId: roots[0]?.id ?? null,
        },
      }
    },

    async mavenInstall(sessionId, rootId, skipTests) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const root = requireMavenRoot(effective.scan, rootId)
      if (root.installable !== true) {
        throw new ServiceDeckError(
          'MAVEN_ROOT_UNINSTALLABLE',
          `Maven root "${root.pomRelative}" cannot be installed until all declared modules are present and inside the trusted workspace scan (${root.installReason ?? 'module-not-in-trusted-scan'}).`,
          { status: 409, details: { reason: root.installReason ?? 'module-not-in-trusted-scan' } },
        )
      }
      const settings = await mavenStore.read()
      const roots = mavenRootsOf(effective.scan)
      await workbenchStore.save(workspace.workspaceId, { skipTests, selectedRootId: root.id })
      const plan = mavenRootInstallPlan({
        cwd: workspace.root,
        rootId: root.id,
        pomRelative: root.pomRelative,
        directoryRelative: root.directoryRelative,
        skipTests: skipTests === true,
        settings,
        installable: true,
        aggregatorModules: root.planMeta?.aggregatorModules ?? [],
        staticModulePoms: root.planMeta?.staticModulePoms ?? [],
      })
      const started = await packageManager.start(workspace.workspaceId, root.id, plan, workspace.root)
      const result = packageManager.logs(workspace.workspaceId, root.id, {})
      return {
        rootId: root.id,
        skipTests: skipTests === true,
        shared: started.shared,
        mavenWorkbench: {
          skipTests,
          selectedRootId: root.id,
          defaultRootId: roots[0]?.id ?? null,
        },
        packageStates: { ...packageManager.states(workspace.workspaceId), [root.id]: result.state },
        packageWatch: result,
      }
    },

    async setScriptExclusion(sessionId, scriptId, excluded, kind) {
      const workspace = await workspaceFor(sessionId)
      const scan = await freshServices(workspace)
      const candidate = (scan.scripts ?? []).find((script) => script.id === scriptId)
      if (!candidate) {
        throw new ServiceDeckError('SCRIPT_NOT_FOUND', '该脚本不在当前工作区的扫描结果中。', { status: 404 })
      }
      if (kind === 'path') {
        await exclusionsStore.setRule(workspace.workspaceId, 'path', candidate.relativePath, excluded)
      } else if (kind === 'folder') {
        if (excluded) {
          await exclusionsStore.setRule(workspace.workspaceId, 'folder', candidate.script.directory, true)
        } else {
          const current = await exclusionsStore.read(workspace.workspaceId)
          const matched = findScriptFolderRule(candidate.relativePath, current.directories)
          if (matched) await exclusionsStore.setRule(workspace.workspaceId, 'folder', matched, false)
        }
      } else {
        throw new ServiceDeckError('VALIDATION_ERROR', 'Unknown script exclusion kind.', { status: 400 })
      }
      const rules = await exclusionsStore.read(workspace.workspaceId)
      const scripts = applyScriptExclusions(scan.scripts ?? [], rules).map(publicScriptService)
      const known = new Set(scripts.map((script) => script.id))
      for (const active of manager.activeServices(workspace.workspaceId)) {
        if (active.group !== 'scripts' || known.has(active.id)) continue
        scripts.push({
          ...active,
          script: { ...(active.script ?? {}), available: false, reason: 'removed' },
          package: unavailablePublicPackage('unsupported-script'),
        })
      }
      return { scriptId, scripts, scriptRules: publicScriptRuleSet(rules) }
    },

    async restoreScriptFolderRule(sessionId, ruleId) {
      const workspace = await workspaceFor(sessionId)
      const current = await exclusionsStore.read(workspace.workspaceId)
      const directory = current.directories.find((entry) => scriptFolderRuleId(entry) === ruleId)
      if (!directory) {
        throw new ServiceDeckError('SCRIPT_RULE_NOT_FOUND', '该文件夹排除规则已不存在。', { status: 404 })
      }
      await exclusionsStore.setRule(workspace.workspaceId, 'folder', directory, false)
      const rules = await exclusionsStore.read(workspace.workspaceId)
      const scan = await freshServices(workspace)
      const scripts = scan.publicScripts ?? []
      const known = new Set(scripts.map((script) => script.id))
      for (const active of manager.activeServices(workspace.workspaceId)) {
        if (active.group !== 'scripts' || known.has(active.id)) continue
        scripts.push({
          ...active,
          script: { ...(active.script ?? {}), available: false, reason: 'removed' },
          package: unavailablePublicPackage('unsupported-script'),
        })
      }
      return { ruleId, directory, scripts, scriptRules: publicScriptRuleSet(rules) }
    },

    async sync(sessionId, watch, packageWatch) {
      const workspace = await workspaceFor(sessionId)
      const states = manager.states(workspace.workspaceId)
      const packageStates = packageManager.states(workspace.workspaceId)
      const response = { states, packageStates }
      if (watch) {
        const result = manager.logs(workspace.workspaceId, watch.serviceId, watch)
        response.states = { ...states, [watch.serviceId]: result.state }
        response.watch = result
      }
      if (packageWatch) {
        const result = packageManager.logs(workspace.workspaceId, packageWatch.serviceId, packageWatch)
        response.packageStates = { ...packageStates, [packageWatch.serviceId]: result.state }
        response.packageWatch = result
      }
      return response
    },

    async start(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const runService = await resolveRunnableService(workspace, effective, serviceId)
      await manager.start(workspace.workspaceId, runService, workspace.root)
      return { states: manager.states(workspace.workspaceId) }
    },

    async batchRun(sessionId, action, serviceIds) {
      if (action !== 'start' && action !== 'restart') {
        throw new ServiceDeckError('VALIDATION_ERROR', 'Bulk action must be start or restart.', { status: 400 })
      }
      const ids = normalizeBatchServiceIds(serviceIds)
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const results = new Array(ids.length)
      let cursor = 0
      const worker = async () => {
        while (true) {
          const index = cursor
          cursor += 1
          if (index >= ids.length) return
          const serviceId = ids[index]
          try {
            const runService = await resolveRunnableService(workspace, effective, serviceId)
            if (action === 'start') await manager.start(workspace.workspaceId, runService, workspace.root)
            else await manager.restart(workspace.workspaceId, runService, workspace.root)
            results[index] = {
              serviceId,
              ok: true,
              state: manager.state(workspace.workspaceId, serviceId),
            }
          } catch (error) {
            results[index] = {
              serviceId,
              ok: false,
              error: errorResponse(error).body.error,
            }
          }
        }
      }
      const workerCount = Math.min(BATCH_CONCURRENCY, ids.length)
      await Promise.all(Array.from({ length: workerCount }, () => worker()))
      // Snapshot every successful target only after the whole batch settles,
      // so an earlier fast item cannot overwrite a newer state observed while
      // a slower sibling was still running.
      const states = {}
      for (let index = 0; index < results.length; index += 1) {
        const result = results[index]
        if (!result.ok) continue
        const latest = manager.state(workspace.workspaceId, result.serviceId)
        results[index] = { ...result, state: latest }
        states[result.serviceId] = latest
      }
      return { action, results, states }
    },

    async build(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const entry = effective.entries.get(serviceId)
      const plan = assertPackagable(entry)
      registerPackageAliases(workspace, effective)
      const started = await packageManager.start(workspace.workspaceId, serviceId, plan, workspace.root)
      const result = packageManager.logs(workspace.workspaceId, serviceId, {})
      return {
        shared: started.shared,
        packageStates: { ...packageManager.states(workspace.workspaceId), [serviceId]: result.state },
        packageWatch: result,
      }
    },

    async stop(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      await manager.stop(workspace.workspaceId, serviceId)
      return { states: manager.states(workspace.workspaceId) }
    },

    async restart(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const runService = await resolveRunnableService(workspace, effective, serviceId)
      await manager.restart(workspace.workspaceId, runService, workspace.root)
      return { states: manager.states(workspace.workspaceId) }
    },

    async clearLogs(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const result = manager.clearLogs(workspace.workspaceId, serviceId)
      return {
        states: { ...manager.states(workspace.workspaceId), [serviceId]: result.state },
        watch: result,
      }
    },

    async clearPackageLogs(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const result = packageManager.clearLogs(workspace.workspaceId, serviceId)
      return {
        packageStates: { ...packageManager.states(workspace.workspaceId), [serviceId]: result.state },
        packageWatch: result,
      }
    },

    async getConfig(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const entry = effective.entries.get(serviceId)
      if (!entry) throw configNotFound()
      if (!entry.kind) {
        throw new ServiceDeckError('CONFIG_UNSUPPORTED', 'Only scanned Java or Spring Boot services have Java run configurations.', { status: 400 })
      }
      return configDetail(entry, workspace.workspaceId, manager, effective.names)
    },

    async createConfig(sessionId, sourceServiceId, input) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const source = effective.entries.get(sourceServiceId)
      if (!source) throw configNotFound()
      if (!source.kind) {
        throw new ServiceDeckError('CONFIG_UNSUPPORTED', 'Only scanned Java or Spring Boot services can be cloned.', { status: 400 })
      }
      if (!source.sourceAvailable || !source.base) {
        throw new ServiceDeckError('CONFIG_SOURCE_UNAVAILABLE', 'The Java source or module for this saved configuration is no longer available, so it cannot be copied.', { status: 409 })
      }
      if (source.invalidError) throw storedInvalid(source.invalidError)
      const fields = normalizeConfigFields(input, source.base.group)
      assertUniqueConfigName(effective, null, source.sourceId, fields.name)
      const id = 'cfg-' + crypto.randomUUID()
      const now = new Date().toISOString()
      const snapshot = snapshotFor(source.base)
      await store.mutate(workspace.workspaceId, (draft) => {
        draft.clones[id] = {
          id,
          sourceId: source.sourceId,
          ...fields,
          sourceSnapshot: snapshot,
          createdAt: now,
          updatedAt: now,
        }
      })
      return { serviceId: id, kind: 'clone', sourceId: source.sourceId, name: fields.name }
    },

    async saveConfig(sessionId, serviceId, input) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const entry = effective.entries.get(serviceId)
      if (!entry) throw configNotFound()
      if (!entry.kind) {
        throw new ServiceDeckError('CONFIG_UNSUPPORTED', 'Only scanned Java or Spring Boot services have editable Java run configurations.', { status: 400 })
      }
      const group = entry.base?.group ?? entry.snapshot?.group
      const fields = normalizeConfigFields(input, group)
      assertUniqueConfigName(effective, entry.id, entry.sourceId, fields.name)
      const now = new Date().toISOString()
      if (entry.kind === 'default') {
        if (!entry.base) throw configNotFound()
        const defaults = emptyConfigFields(entry.base.name)
        const customized = !sameConfigFields(fields, defaults)
        await store.mutate(workspace.workspaceId, (draft) => {
          if (customized) draft.defaults[serviceId] = { ...fields, updatedAt: now }
          else delete draft.defaults[serviceId]
        })
        return { serviceId, kind: 'default', name: fields.name, customized }
      }
      await store.mutate(workspace.workspaceId, (draft) => {
        const current = draft.clones[serviceId]
        if (!current) throw configNotFound()
        draft.clones[serviceId] = {
          ...current,
          ...fields,
          sourceSnapshot: entry.base ? snapshotFor(entry.base) : current.sourceSnapshot,
          updatedAt: now,
        }
      })
      return { serviceId, kind: 'clone', name: fields.name, customized: true }
    },

    async resetConfig(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const entry = effective.entries.get(serviceId)
      if (!entry) throw configNotFound()
      if (entry.kind !== 'default' || !entry.base) {
        throw new ServiceDeckError('CONFIG_UNSUPPORTED', 'Only a scanned default configuration can be reset.', { status: 400 })
      }
      await store.mutate(workspace.workspaceId, (draft) => { delete draft.defaults[serviceId] })
      return { serviceId, kind: 'default', name: entry.base.name, customized: false }
    },

    async deleteConfig(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const effective = await effectiveFor(workspace)
      const entry = effective.entries.get(serviceId)
      if (!entry) throw configNotFound()
      if (entry.kind !== 'clone') {
        throw new ServiceDeckError('CONFIG_DEFAULT_IMMUTABLE', 'A scanned default configuration cannot be deleted. Edit or reset it instead.', { status: 409 })
      }
      if (ACTIVE_STATUSES.has(manager.state(workspace.workspaceId, serviceId).status)) {
        throw new ServiceDeckError('CONFIG_ACTIVE', 'This saved configuration is running or starting. Stop it before deleting it.', { status: 409 })
      }
      await store.mutate(workspace.workspaceId, (draft) => {
        if (!draft.clones[serviceId]) throw configNotFound()
        delete draft.clones[serviceId]
      })
      return { deleted: true, serviceId }
    },

    async dispose() {
      try {
        await manager.dispose()
      } finally {
        await packageManager.dispose()
      }
    },
  }
}
