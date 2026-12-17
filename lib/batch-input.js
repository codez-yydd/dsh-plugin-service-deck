import { ServiceDeckError } from './errors.js'

/**
 * 700 * worst-case real IDs (config clones are 40 chars) plus the request
 * envelope stays below the existing 32 KiB MAX_REQUEST_BYTES. Longer/crafted
 * IDs still hit that request-size bound before any workspace resolution.
 */
export const MAX_BATCH_SERVICE_IDS = 700
export const SERVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,199}$/

export function isValidServiceId(value) {
  return typeof value === 'string' && SERVICE_ID_PATTERN.test(value)
}

/**
 * Single validation rule shared by the HTTP schema and the service. The whole
 * selected batch is sent once; over-limit input is rejected rather than split
 * into additional scans.
 */
export function normalizeBatchServiceIds(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ServiceDeckError('VALIDATION_ERROR', 'serviceIds must be a non-empty array.', { status: 400 })
  }
  if (value.length > MAX_BATCH_SERVICE_IDS) {
    throw new ServiceDeckError(
      'VALIDATION_ERROR',
      `serviceIds supports at most ${MAX_BATCH_SERVICE_IDS} ids in one batch; no partial batch was started.`,
      { status: 400 },
    )
  }
  const ids = []
  const seen = new Set()
  for (let index = 0; index < value.length; index += 1) {
    const id = value[index]
    if (!isValidServiceId(id)) {
      throw new ServiceDeckError('VALIDATION_ERROR', `serviceIds[${index}] is invalid.`, { status: 400 })
    }
    if (seen.has(id)) {
      throw new ServiceDeckError('VALIDATION_ERROR', 'serviceIds must not contain duplicates.', { status: 400 })
    }
    seen.add(id)
    ids.push(id)
  }
  return ids
}
