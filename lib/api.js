import { ServiceDeckError, errorResponse, validationError } from './errors.js'

export const MAX_REQUEST_BYTES = 32 * 1024

function requireOpaqueId(value, field, maxLength = 256) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength || /[\s\0]/.test(value)) {
    throw validationError(`${field} is invalid.`)
  }
  return value
}

function requireServiceId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{1,199}$/.test(value)) {
    throw validationError('serviceId is invalid.')
  }
  return value
}

function requireNonNegativeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) throw validationError(`${field} must be a non-negative integer.`)
  return value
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
  clear: {
    sessionId: (value) => requireOpaqueId(value, 'sessionId'),
    serviceId: requireServiceId,
  },
}

/**
 * Strict request schema. There is deliberately no cwd, path, command, args,
 * environment, workspace id, or URL field in any action.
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
      if (key === 'watch' && action === 'sync') continue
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
      return deck.sync(payload.sessionId, payload.watch)
    case 'start':
      return deck.start(payload.sessionId, payload.serviceId)
    case 'stop':
      return deck.stop(payload.sessionId, payload.serviceId)
    case 'restart':
      return deck.restart(payload.sessionId, payload.serviceId)
    case 'clear':
      return deck.clearLogs(payload.sessionId, payload.serviceId)
    default:
      throw validationError('Unknown action.')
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
