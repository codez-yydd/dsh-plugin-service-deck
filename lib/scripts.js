import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { findExecutable, isExecutableFile } from './tooling.js'

export const SCRIPT_EXTENSIONS = Object.freeze(['.bat', '.cmd', '.sh'])
export const SCRIPT_GROUP = 'scripts'
export const CMD_SCRIPT_TEMPLATE = '""%SERVICE_DECK_SCRIPT%""'

const SCRIPT_EXTENSION_SET = new Set(SCRIPT_EXTENSIONS)
const CMD_ARGS = Object.freeze(['/d', '/v:off', '/s', '/c', CMD_SCRIPT_TEMPLATE])
const CMD_SCRIPT_ENV = 'SERVICE_DECK_SCRIPT'

function isUnsafeSystemBash(candidate) {
  const normalized = candidate.replace(/\//g, '\\').toLowerCase()
  return /\\(?:windows|windowsapps|sysnative|system32)\\/.test(normalized)
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

export function scriptIdFor(relativePath) {
  return `script-${sha256(relativePath).slice(0, 16)}`
}

export function scriptFolderRuleId(directory) {
  return `script-rule-${sha256(`folder\0${directory}`).slice(0, 16)}`
}

export function publicScriptRuleSet(rules) {
  const normalized = normalizeScriptRules(rules)
  return {
    paths: [...normalized.paths],
    directories: [...normalized.directories],
    folderRules: normalized.directories.map((directory) => ({
      id: scriptFolderRuleId(directory),
      directory,
    })),
  }
}

/**
 * Script exclusions are stored as normalized workspace-relative POSIX paths.
 * Reject absolute paths, drive letters, traversal and NUL; spaces and shell
 * metacharacters in real project file names are ordinary characters here.
 */
export function normalizeScriptRelativePath(value, { allowRoot = false } = {}) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || value.includes('\0')) {
    throw new Error('invalid script relative path')
  }
  let normalized = value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '')
  while (normalized.endsWith('/') && normalized.length > 1) normalized = normalized.slice(0, -1)
  if (normalized === '.' || normalized === '') {
    if (allowRoot) return '.'
    throw new Error('invalid script relative path')
  }
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || path.posix.isAbsolute(normalized)) {
    throw new Error('script path must be workspace-relative')
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error('script path contains traversal')
  }
  return segments.join('/')
}

export function normalizeScriptRules(input, { strict = false } = {}) {
  const normalizeList = (value, allowRoot) => {
    if (value === undefined) return []
    if (!Array.isArray(value)) {
      if (strict) throw new Error('script rules must be arrays')
      return []
    }
    const output = new Set()
    for (const entry of value) {
      try {
        output.add(normalizeScriptRelativePath(entry, { allowRoot }))
      } catch (error) {
        if (strict) throw error
      }
    }
    return [...output].sort((left, right) => left.localeCompare(right))
  }
  return {
    paths: normalizeList(input?.paths, false),
    directories: normalizeList(input?.directories, true),
  }
}

export function findScriptFolderRule(relativePath, directories) {
  const matches = (directories ?? []).filter((directory) =>
    directory === '.' || relativePath === directory || relativePath.startsWith(`${directory}/`))
  matches.sort((left, right) => right.length - left.length || left.localeCompare(right))
  return matches[0] ?? null
}

/**
 * Apply workspace exclusions to already-scanned candidates. Excluded files
 * remain in the result so the UI can show and restore them and so an active
 * process never loses its stop/log entry.
 */
export function applyScriptExclusions(scripts, rules) {
  const normalized = normalizeScriptRules(rules)
  return scripts.map((service) => {
    const excludedByPath = normalized.paths.includes(service.relativePath)
    const excludedByFolder = findScriptFolderRule(service.relativePath, normalized.directories)
    const excluded = excludedByPath || Boolean(excludedByFolder)
    const interpreterAvailable = Boolean(service.script?.interpreterAvailable)
    const interpreterReason = service.script?.interpreterReason ?? null
    const reason = excluded
      ? (excludedByPath ? 'excluded' : 'excluded-folder')
      : interpreterReason
    return {
      ...service,
      script: {
        ...service.script,
        excluded,
        excludedByPath,
        excludedByFolder,
        available: interpreterAvailable && !excluded,
        reason,
      },
    }
  })
}

export function publicScriptService(service) {
  // Internal launch/cwd/env/scriptPath fields are deliberately omitted.
  const { launch, ...publicFields } = service
  return publicFields
}

async function resolveCmdInterpreter(env) {
  const systemRoot = env.SystemRoot || env.windir || 'C:\\Windows'
  const candidate = path.win32.join(systemRoot, 'System32', 'cmd.exe')
  if (await isExecutableFile(candidate, { platform: 'win32' })) {
    return { ok: true, interpreter: 'cmd.exe', executable: candidate }
  }
  return { ok: false, reason: 'missing-interpreter', interpreter: null, missingTools: ['cmd.exe'] }
}

async function resolveBashInterpreter({ platform, env, envPath }) {
  if (platform !== 'win32') {
    for (const candidate of ['/bin/bash', '/usr/bin/bash', '/bin/sh', '/usr/bin/sh']) {
      if (await isExecutableFile(candidate, { platform })) {
        return { ok: true, interpreter: path.posix.basename(candidate), executable: candidate }
      }
    }
    return { ok: false, reason: 'missing-interpreter', interpreter: null, missingTools: ['bash', 'sh'] }
  }
  // Trust Git for Windows' distribution layout: <root>/cmd/git.exe or
  // <root>/bin/git.exe -> <root>/bin/bash.exe. Never use System32's WSL shim.
  const gitPath = await findExecutable('git', { platform: 'win32', env, envPath })
  const roots = []
  if (gitPath) {
    for (const candidate of [gitPath, await fs.realpath(gitPath).catch(() => null)]) {
      if (!candidate) continue
      const directory = path.win32.dirname(candidate)
      const leaf = path.win32.basename(directory).toLowerCase()
      const root = leaf === 'cmd' || leaf === 'bin' ? path.win32.dirname(directory) : directory
      if (!roots.includes(root)) roots.push(root)
    }
  }
  for (const root of roots) {
    const candidate = path.win32.join(root, 'bin', 'bash.exe')
    if (!isUnsafeSystemBash(candidate) && await isExecutableFile(candidate, { platform: 'win32' })) {
      return { ok: true, interpreter: 'bash', executable: candidate }
    }
  }
  const directBash = await findExecutable('bash', { platform: 'win32', env, envPath })
  if (directBash && !isUnsafeSystemBash(directBash) && await isExecutableFile(directBash, { platform: 'win32' })) {
    return { ok: true, interpreter: 'bash', executable: directBash }
  }
  return { ok: false, reason: 'missing-interpreter', interpreter: null, missingTools: ['bash'] }
}

/**
 * Resolve once per scan. Scripts are never executed to classify them.
 */
export function createScriptInterpreterResolver({ platform = process.platform, env = process.env, envPath } = {}) {
  const cache = new Map()
  return async (extension) => {
    if (cache.has(extension)) return cache.get(extension)
    let resolved
    if (extension === '.sh') {
      resolved = await resolveBashInterpreter({ platform, env, envPath })
    } else if (extension === '.bat' || extension === '.cmd') {
      resolved = platform === 'win32'
        ? await resolveCmdInterpreter(env)
        : { ok: false, reason: 'unsupported-platform', interpreter: null, missingTools: [] }
    } else {
      resolved = { ok: false, reason: 'unsupported-extension', interpreter: null, missingTools: [] }
    }
    cache.set(extension, resolved)
    return resolved
  }
}

/**
 * Turn a scanned .bat/.cmd/.sh file into a service-shaped record. The public
 * copy strips launch details; only a fresh Host scan may produce the private
 * launch used by the process manager.
 */
export async function makeScriptService({ root, absolutePath, relativePath, extension, interpreter }) {
  const normalized = normalizeScriptRelativePath(relativePath)
  if (!SCRIPT_EXTENSION_SET.has(extension)) throw new Error('unsupported script extension')
  const directory = path.posix.dirname(normalized)
  const fileName = path.posix.basename(normalized)
  const interpreterAvailable = Boolean(interpreter.ok)
  const interpreterName = interpreterAvailable ? interpreter.interpreter : (extension === '.sh' ? 'bash' : 'cmd.exe')
  const directoryValue = directory === '.' ? '.' : directory
  const script = {
    extension,
    directory: directoryValue,
    defaultCwd: directoryValue,
    interpreter: interpreterAvailable ? interpreter.interpreter : null,
    interpreterAvailable,
    interpreterReason: interpreterAvailable ? null : interpreter.reason,
    excluded: false,
    excludedByPath: false,
    excludedByFolder: null,
    available: interpreterAvailable,
    reason: interpreterAvailable ? null : interpreter.reason,
  }
  const technology = extension === '.sh'
    ? (interpreterName === 'sh' ? 'Shell (sh)' : 'Shell (bash)')
    : 'Windows 批处理'
  // Read-only display for the UI and log title. The actual launch uses a
  // fixed interpreter argv plus the verified path/env above; these strings are
  // never parsed as commands.
  const command = `${interpreterName} · ${normalized}`
  const service = {
    id: scriptIdFor(normalized),
    name: fileName,
    fileName,
    group: SCRIPT_GROUP,
    groupLabel: '脚本',
    technology,
    relativePath: normalized,
    description: `自定义脚本 · ${fileName}`,
    command,
    missingTools: [...(interpreter.missingTools ?? [])],
    hints: [],
    removed: false,
    script,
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
  if (interpreterAvailable) {
    const absolute = path.resolve(absolutePath)
    if (extension === '.sh') {
      service.launch = {
        kind: 'script',
        interpreter: interpreter.interpreter,
        executable: interpreter.executable,
        args: ['--', absolute],
        cwd: path.dirname(absolute),
        env: {},
        windowsVerbatimArguments: false,
        scriptPath: absolute,
        scriptExtension: extension,
      }
    } else {
      service.launch = {
        kind: 'script',
        interpreter: 'cmd.exe',
        executable: interpreter.executable,
        args: [...CMD_ARGS],
        cwd: path.dirname(absolute),
        env: { [CMD_SCRIPT_ENV]: absolute },
        windowsVerbatimArguments: true,
        scriptPath: absolute,
        scriptExtension: extension,
      }
    }
  }
  return service
}

export const __scriptInternals = { CMD_ARGS, CMD_SCRIPT_ENV, resolveCmdInterpreter, resolveBashInterpreter }
