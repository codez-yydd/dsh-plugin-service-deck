import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'

/**
 * Reserved, hidden, same-directory compatibility copies. The dot prefix keeps
 * them out of the normal workspace walk; the exact generated pattern is also
 * explicitly excluded by the scanner.
 */
export const SCRIPT_COMPAT_PREFIX = '.service-deck-compat-'
const COMPAT_EXTENSIONS = new Set(['.bat', '.cmd', '.sh'])
const COMPAT_NAME_PATTERN = /^\.service-deck-compat-[0-9a-f]{32}\.(?:bat|cmd|sh)$/i

export function isScriptCompatibilityArtifact(name) {
  return typeof name === 'string' && COMPAT_NAME_PATTERN.test(name)
}

function hasUtf8Bom(bytes) {
  return bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF
}

function hasUtf16Bom(bytes) {
  return bytes.length >= 2
    && ((bytes[0] === 0xFF && bytes[1] === 0xFE) || (bytes[0] === 0xFE && bytes[1] === 0xFF))
}

/**
 * Analyze a .bat/.cmd (target crlf) or Windows Git Bash .sh (target lf).
 * Only a clear UTF-8 BOM and line endings are normalized; every other byte
 * (UTF-8 or GBK text, spaces, metacharacters, comments) is preserved.
 */
export function analyzeScriptCompatibility(input, { target = 'crlf' } = {}) {
  if (!Buffer.isBuffer(input)) throw new TypeError('script bytes must be a Buffer')
  if (target !== 'crlf' && target !== 'lf') throw new TypeError('unsupported compatibility target')
  if (hasUtf16Bom(input)) {
    return {
      needsCompatibility: true,
      unsupported: 'utf16-bom',
      normalized: null,
      utf8Bom: false,
      eolConverted: false,
    }
  }
  const utf8Bom = hasUtf8Bom(input)
  if (input.includes(0x00)) {
    return {
      needsCompatibility: true,
      unsupported: 'nul-bytes',
      normalized: null,
      utf8Bom,
      eolConverted: false,
    }
  }
  const start = utf8Bom ? 3 : 0
  const output = []
  let eolConverted = false
  for (let index = start; index < input.length; index += 1) {
    const byte = input[index]
    if (byte === 0x0D) {
      if (input[index + 1] === 0x0A) {
        index += 1
        if (target === 'crlf') output.push(0x0D, 0x0A)
        else {
          eolConverted = true
          output.push(0x0A)
        }
      } else {
        eolConverted = true
        output.push(...(target === 'crlf' ? [0x0D, 0x0A] : [0x0A]))
      }
    } else if (byte === 0x0A) {
      if (target === 'crlf') {
        eolConverted = true
        output.push(0x0D, 0x0A)
      } else {
        output.push(0x0A)
      }
    } else {
      output.push(byte)
    }
  }
  const needsCompatibility = utf8Bom || eolConverted
  if (!needsCompatibility) {
    return { needsCompatibility: false, unsupported: null, normalized: null, utf8Bom: false, eolConverted: false }
  }
  return {
    needsCompatibility: true,
    unsupported: null,
    normalized: Buffer.from(output),
    utf8Bom,
    eolConverted,
  }
}

/**
 * Detect references to the batch script's own invocation name. A same-folder
 * copy preserves %~dp0/%~p0/%~d0 (directory semantics), but not %0, %~f0,
 * %~nx0, %~n0, %~x0, short paths or file timestamp/size/attribute modifiers.
 * Whole-line REM / :: comments are ignored.
 */
export function batchScriptNameDependency(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input)
  const text = bytes.subarray(hasUtf8Bom(bytes) ? 3 : 0).toString('latin1')
  for (const rawLine of text.split(/\r\n|\n|\r/)) {
    let line = rawLine.trimStart()
    if (line.startsWith('@')) line = line.slice(1).trimStart()
    if (/^rem(?:\s|$)/i.test(line) || line.startsWith('::')) continue
    let index = 0
    while (index < line.length) {
      if (line[index] !== '%') {
        index += 1
        continue
      }
      if (line[index + 1] === '%') {
        index += 2
        continue
      }
      if (line[index + 1] === '0') return { dependent: true, token: '%0' }
      if (line[index + 1] === '~') {
        const match = /^%~([a-z$:]*)0/i.exec(line.slice(index))
        if (match) {
          const modifiers = match[1].toLowerCase()
          if (!/^[dp]+$/.test(modifiers)) return { dependent: true, token: match[0] }
          index += match[0].length
          continue
        }
      }
      if (/^[1-9*]$/.test(line[index + 1] ?? '')) {
        index += 2
        continue
      }
      if (/[A-Za-z_]/.test(line[index + 1] ?? '')) {
        const close = line.indexOf('%', index + 1)
        if (close !== -1) {
          index = close + 1
          continue
        }
      }
      index += 1
    }
  }
  return { dependent: false, token: null }
}

/**
 * Create a new hidden sibling file with exclusive-create semantics. Existing
 * files are never opened, truncated or overwritten.
 */
export async function createScriptCompatibilityCopy(scriptPath, normalizedBytes, extension) {
  const normalizedExtension = String(extension || '').toLowerCase()
  if (!COMPAT_EXTENSIONS.has(normalizedExtension)) throw new ServiceDeckError('SCRIPT_COMPAT_UNAVAILABLE', 'The script extension is not supported for a compatibility copy.', { status: 409 })
  if (!Buffer.isBuffer(normalizedBytes)) throw new TypeError('normalized script bytes must be a Buffer')
  const directory = path.dirname(scriptPath)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const token = crypto.randomBytes(16).toString('hex')
    const candidate = path.join(directory, `${SCRIPT_COMPAT_PREFIX}${token}${normalizedExtension}`)
    let handle = null
    let created = false
    try {
      handle = await fs.open(candidate, 'wx', 0o600)
      created = true
      await handle.writeFile(normalizedBytes)
      await handle.close()
      handle = null
      return candidate
    } catch (error) {
      if (handle) await handle.close().catch(() => {})
      if (created) await fs.unlink(candidate).catch(() => {})
      if (error?.code === 'EEXIST' && !created) continue
      const guidance = normalizedExtension === '.sh'
        ? 'Make the directory writable, or save the shell script with LF and no UTF-8 BOM.'
        : 'Make the directory writable, or save the batch script with CRLF and no UTF-8 BOM.'
      throw new ServiceDeckError(
        'SCRIPT_COMPAT_UNAVAILABLE',
        `Cannot create a temporary compatibility copy in the script directory (${error?.code || 'write failed'}). ${guidance}`,
        { status: 409 },
      )
    }
  }
  const guidance = normalizedExtension === '.sh'
    ? 'Save the shell script with LF and no UTF-8 BOM, or make the script directory writable.'
    : 'Save the batch script with CRLF and no UTF-8 BOM, or make the script directory writable.'
  throw new ServiceDeckError('SCRIPT_COMPAT_UNAVAILABLE', `Cannot allocate a unique temporary compatibility copy in the script directory. ${guidance}`, { status: 409 })
}

function isOwnedCompatPath(copyPath) {
  return typeof copyPath === 'string' && path.isAbsolute(copyPath) && isScriptCompatibilityArtifact(path.basename(copyPath))
}

export async function removeScriptCompatibilityCopy(copyPath, { attempts = 40, delayMs = 25 } = {}) {
  if (!isOwnedCompatPath(copyPath)) return false
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await fs.unlink(copyPath)
      return true
    } catch (error) {
      if (error?.code === 'ENOENT') return true
      if (attempt + 1 >= attempts) return false
      await new Promise((resolve) => {
        setTimeout(resolve, delayMs)
      })
    }
  }
  return false
}

export function removeScriptCompatibilityCopySync(copyPath) {
  if (!isOwnedCompatPath(copyPath)) return false
  try {
    fsSync.unlinkSync(copyPath)
    return true
  } catch (error) {
    return error?.code === 'ENOENT'
  }
}
