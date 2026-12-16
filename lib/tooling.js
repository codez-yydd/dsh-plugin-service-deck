import fs from 'node:fs/promises'
import path from 'node:path'
import { constants as fsConstants } from 'node:fs'

export function executableCandidates(command, options = {}) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  if (platform !== 'win32') return [command]

  const extensions = String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .filter(Boolean)
    .map((extension) => extension.toLowerCase())
  const extension = path.win32.extname(command).toLowerCase()
  if (extension && extensions.includes(extension)) return [command]
  if (extension) return [command, ...extensions.map((suffix) => command + suffix)]
  return [...extensions.map((suffix) => command + suffix), command]
}

export async function isExecutableFile(file, options = {}) {
  const platform = options.platform ?? process.platform
  try {
    const info = await fs.stat(file)
    if (!info.isFile()) return false
    if (platform === 'win32') return true
    await fs.access(file, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve a command through PATH without invoking a shell. This is a static
 * availability check; it never executes the candidate.
 */
export async function findExecutable(command, options = {}) {
  if (typeof command !== 'string' || command.length === 0 || command.includes('\0')) return null
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const pathValue = options.envPath ?? env.PATH ?? env.Path ?? ''
  const names = executableCandidates(command, { platform, env })
  const containsSeparator = command.includes('/') || command.includes('\\') || path.isAbsolute(command)

  if (containsSeparator) {
    const base = path.resolve(options.cwd ?? process.cwd(), command)
    for (const name of names) {
      if (await isExecutableFile(name === command ? base : base + name.slice(command.length), { platform })) {
        return name === command ? base : base + name.slice(command.length)
      }
    }
    return null
  }

  const pathApi = platform === 'win32' ? path.win32 : path.posix
  const directories = String(pathValue).split(pathApi.delimiter).filter(Boolean)
  for (const directory of directories) {
    for (const name of names) {
      const candidate = pathApi.join(directory, name)
      if (await isExecutableFile(candidate, { platform })) return candidate
    }
  }
  return null
}

export class ToolChecker {
  constructor(options = {}) {
    this.options = options
    this.cache = new Map()
  }

  available(command) {
    if (!this.cache.has(command)) {
      this.cache.set(command, findExecutable(command, this.options).then(Boolean))
    }
    return this.cache.get(command)
  }

  async resolve(command) {
    if (!this.cache.has(command)) {
      this.cache.set(command, findExecutable(command, this.options).then(Boolean))
    }
    return this.cache.get(command)
  }
}
