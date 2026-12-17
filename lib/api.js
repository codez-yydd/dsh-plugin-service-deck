import { ServiceDeckError, errorResponse, validationError } from './errors.js'
import { isValidServiceId, normalizeBatchServiceIds } from './batch-input.js'

export const MAX_REQUEST_BYTES = 32 * 1024

function requireOpaqueId(value, field, maxLength = 256) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength || /[\s\0]/.test(value)) {
    throw validationError(`${field} is invalid.`)
  }
  return value
}

function requireServiceId(value) {
  if (!isValidServiceId(value)) {
    throw validationError('serviceId is invalid.')
  }
  return value
}

function requireRootId(value) {
  if (typeof value !== 'string' || !/^maven-root-[0-9a-f]{16}$/.test(value)) {
    throw validationError('rootId is invalid.')
  }
  return value
}

function requireBoolean(value, field) {
  if (typeof value !== 'boolean') throw validationError(`${field} must be a boolean.`)
  return value
}

function requireSettingText(value, field) {
  if (typeof value !== 'string') throw validationError(`${field} must be a string.`)
  if (value.length > 4096) throw validationError(`${field} is too long.`)
  return value
}

function requireNonNegativeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) throw validationError(`${field} must be a non-negative integer.`)
  return value
}

function requireConfigText(value, field) {
  if (typeof value !== 'string') throw validationError(`${field} must be a string.`)
  return value
}

function requireConfigEnv(value) {
  if (!Array.isArray(value)) throw validationError('env must be an array.')
  if (value.length > 64) throw validationError('env has too many entries.')
  return value.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw validationError(`env[${index}] must be an object.`)
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'key' && key !== 'value') throw validationError(`Unexpected field "${key}" in env[${index}].`)
    }
    if (typeof entry.key !== 'string' || typeof entry.value !== 'string') {
      throw validationError(`env[${index}].key and env[${index}].value must be strings.`)
    }
    return { key: entry.key, value: entry.value }
  })
}

function requireWatch(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw validationError('watch must be an object.')
  }
  for (const key of Object.keys(value)) {
    if (!['serviceId', 'after', 'epoch'].includes(key)) {
      throw validationError(`Unexpected field "${key}" in watch.`)
    }
  }
  const parsed = { serviceId: requireServiceId(value.serviceId) }
  if (Object.hasOwn(value, 'after')) parsed.after = requireNonNegativeInteger(value.after, 'watch.after')
  if (Object.hasOwn(value, 'epoch')) parsed.epoch = requireNonNegativeInteger(value.epoch, 'watch.epoch')
  return parsed
}

const SCHEMAS = {
  catalog: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
  },
  sync: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    watch: requireWatch,
    packageWatch: requireWatch,
  },
  start: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  stop: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  restart: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  batchStart: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceIds: normalizeBatchServiceIds,
  },
  batchRestart: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceIds: normalizeBatchServiceIds,
  },
  clear: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  package: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  packageClear: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  mavenSettingsSave: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    mavenHome: (value) => requireSettingText(value, 'mavenHome'),
    javaHome: (value) => requireSettingText(value, 'javaHome'),
    userSettings: (value) => requireSettingText(value, 'userSettings'),
  },
  mavenPrefsSave: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    rootId: requireRootId,
    skipTests: (value) => requireBoolean(value, 'skipTests'),
  },
  mavenInstall: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    rootId: requireRootId,
    skipTests: (value) => requireBoolean(value, 'skipTests'),
  },
  scriptExclude: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    scriptId: requireServiceId,
    excluded: (value) => requireBoolean(value, 'excluded'),
  },
  scriptFolderExclude: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    scriptId: requireServiceId,
    excluded: (value) => requireBoolean(value, 'excluded'),
  },
  scriptFolderRuleRestore: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    ruleId: requireServiceId,
  },
  configGet: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  configSave: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
    name: (value) => requireConfigText(value, 'name'),
    profiles: (value) => requireConfigText(value, 'profiles'),
    jvmOptions: (value) => requireConfigText(value, 'jvmOptions'),
    programArgs: (value) => requireConfigText(value, 'programArgs'),
    env: requireConfigEnv,
  },
  configCreate: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    sourceServiceId: requireServiceId,
    name: (value) => requireConfigText(value, 'name'),
    profiles: (value) => requireConfigText(value, 'profiles'),
    jvmOptions: (value) => requireConfigText(value, 'jvmOptions'),
    programArgs: (value) => requireConfigText(value, 'programArgs'),
    env: requireConfigEnv,
  },
  configReset: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
  configDelete: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
}

/**
 * Strict request schema. There is deliberately no cwd, path, command,
 * executable, main class, workspace id, or URL field in any action. The
 * config* actions accept only validated Java option text and key/value pairs.
 */
export function validateRequest(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw validationError('Request body must be a JSON object.')
  }
  const action = body.action
  if (typeof action !== 'string' || !Object.hasOwn(SCHEMAS, action)) {
    throw validationError('Unknown action.')
  }
  const schema = SCHEMAS[action]
  for (const key of Object.keys(body)) {
    if (key !== 'action' && !Object.hasOwn(schema, key)) {
      throw validationError(`Unexpected field "${key}" for action "${action}".`)
    }
  }
  const parsed = { action }
  for (const [key, validate] of Object.entries(schema)) {
    if (!Object.hasOwn(body, key)) {
      if (action === 'sync' && (key === 'watch' || key === 'packageWatch')) continue
      throw validationError(`Missing field "${key}".`)
    }
    parsed[key] = validate(body[key])
  }
  return parsed
}

async function readJson(request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    throw new ServiceDeckError('UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.', { status: 415 })
  }
  const declared = request.headers.get('content-length')
  if (declared !== null) {
    const length = Number(declared)
    if (!Number.isFinite(length) || length < 0) throw validationError('Invalid Content-Length.')
    if (length > MAX_REQUEST_BYTES) {
      throw new ServiceDeckError('REQUEST_TOO_LARGE', 'Request body is too large.', { status: 413 })
    }
  }
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_REQUEST_BYTES) {
    throw new ServiceDeckError('REQUEST_TOO_LARGE', 'Request body is too large.', { status: 413 })
  }
  try {
    return JSON.parse(text)
  } catch {
    throw validationError('Request body is not valid JSON.')
  }
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

async function dispatch(payload, deck) {
  switch (payload.action) {
    case 'catalog':
      return deck.catalog(payload.sessionId)
    case 'sync':
      return deck.sync(payload.sessionId, payload.watch, payload.packageWatch)
    case 'start':
      return deck.start(payload.sessionId, payload.serviceId)
    case 'stop':
      return deck.stop(payload.sessionId, payload.serviceId)
    case 'restart':
      return deck.restart(payload.sessionId, payload.serviceId)
    case 'batchStart':
      return deck.batchRun(payload.sessionId, 'start', payload.serviceIds)
    case 'batchRestart':
      return deck.batchRun(payload.sessionId, 'restart', payload.serviceIds)
    case 'clear':
      return deck.clearLogs(payload.sessionId, payload.serviceId)
    case 'package':
      return deck.build(payload.sessionId, payload.serviceId)
    case 'packageClear':
      return deck.clearPackageLogs(payload.sessionId, payload.serviceId)
    case 'mavenSettingsSave':
      return deck.mavenSettingsSave(payload.sessionId, {
        mavenHome: payload.mavenHome,
        javaHome: payload.javaHome,
        userSettings: payload.userSettings,
      })
    case 'mavenPrefsSave':
      return deck.mavenPrefsSave(payload.sessionId, payload.rootId, payload.skipTests)
    case 'mavenInstall':
      return deck.mavenInstall(payload.sessionId, payload.rootId, payload.skipTests)
    case 'scriptExclude':
      return deck.setScriptExclusion(payload.sessionId, payload.scriptId, payload.excluded, 'path')
    case 'scriptFolderExclude':
      return deck.setScriptExclusion(payload.sessionId, payload.scriptId, payload.excluded, 'folder')
    case 'scriptFolderRuleRestore':
      return deck.restoreScriptFolderRule(payload.sessionId, payload.ruleId)
    case 'configGet':
      return deck.getConfig(payload.sessionId, payload.serviceId)
    case 'configSave':
      return deck.saveConfig(payload.sessionId, payload.serviceId, configFields(payload))
    case 'configCreate':
      return deck.createConfig(payload.sessionId, payload.sourceServiceId, configFields(payload))
    case 'configReset':
      return deck.resetConfig(payload.sessionId, payload.serviceId)
    case 'configDelete':
      return deck.deleteConfig(payload.sessionId, payload.serviceId)
    default:
      throw validationError('Unknown action.')
  }
}

function configFields(payload) {
  return {
    name: payload.name,
    profiles: payload.profiles,
    jvmOptions: payload.jvmOptions,
    programArgs: payload.programArgs,
    env: payload.env,
  }
}

/**
 * Host Fetch route handler. DSH Connection admits the authenticated owner Peer
 * to this exact route and applies its loopback Host/Origin trust fence.
 */
export async function handleApiRequest(request, deck) {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } }, 405)
  }
  try {
    const payload = validateRequest(await readJson(request))
    const data = await dispatch(payload, deck)
    return jsonResponse({ ok: true, data }, 200)
  } catch (error) {
    const result = errorResponse(error)
    return jsonResponse(result.body, result.status)
  }
}
