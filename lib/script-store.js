import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'
import { normalizeScriptRelativePath, normalizeScriptRules } from './scripts.js'

export const SCRIPT_EXCLUSIONS_FILE = 'script-exclusions.json'

function emptyState() {
  return { version: 1, workspaces: {} }
}

function invalidStore() {
  return new ServiceDeckError('SCRIPT_STORE_INVALID', '本地脚本排除记录无效，无法读取。', { status: 409 })
}

function validateWorkspaceId(workspaceId) {
  if (typeof workspaceId !== 'string' || workspaceId.length === 0 || workspaceId.length > 256 || /[\0]/.test(workspaceId)) {
    throw new Error('invalid script workspace id')
  }
}

function validateState(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) throw invalidStore()
  if (!parsed.workspaces || typeof parsed.workspaces !== 'object' || Array.isArray(parsed.workspaces)) throw invalidStore()
  const workspaces = {}
  for (const [workspaceId, raw] of Object.entries(parsed.workspaces)) {
    if (!workspaceId || !raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalidStore()
    try {
      workspaces[workspaceId] = normalizeScriptRules(raw, { strict: true })
    } catch {
      throw invalidStore()
    }
  }
  return { version: 1, workspaces }
}

/**
 * Private profile store keyed by workspace id. Each entry contains only
 * normalized workspace-relative path and folder-prefix rules; no commands,
 * absolute paths, or executable settings are persisted.
 */
export class ScriptExclusionStore {
  constructor({ directory = null, filePath = null } = {}) {
    this.directory = directory ? path.resolve(directory) : filePath ? path.dirname(path.resolve(filePath)) : null
    this.filePath = filePath ? path.resolve(filePath) : this.directory ? path.join(this.directory, SCRIPT_EXCLUSIONS_FILE) : null
    this.state = null
    this.loading = null
    this.queue = Promise.resolve()
  }

  async load() {
    if (this.state) return this.state
    if (this.loading) return this.loading
    this.loading = this.#load().finally(() => { this.loading = null })
    return this.loading
  }

  async #load() {
    if (!this.filePath) {
      this.state = emptyState()
      return this.state
    }
    let text
    try {
      text = await fs.readFile(this.filePath, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.state = emptyState()
        return this.state
      }
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw invalidStore()
    }
    this.state = validateState(parsed)
    return this.state
  }

  async read(workspaceId) {
    validateWorkspaceId(workspaceId)
    const state = await this.load()
    const raw = Object.hasOwn(state.workspaces, workspaceId) ? state.workspaces[workspaceId] : { paths: [], directories: [] }
    return normalizeScriptRules(raw)
  }

  setRule(workspaceId, kind, relativeValue, excluded) {
    validateWorkspaceId(workspaceId)
    if (kind !== 'path' && kind !== 'folder') throw new Error('invalid script rule kind')
    if (typeof excluded !== 'boolean') throw new Error('invalid script exclusion flag')
    const normalized = normalizeScriptRelativePath(relativeValue, { allowRoot: kind === 'folder' })
    const operation = this.queue.then(async () => {
      await this.load()
      const before = JSON.stringify(this.state)
      const draft = structuredClone(this.state)
      const current = draft.workspaces[workspaceId] ?? { paths: [], directories: [] }
      const field = kind === 'path' ? 'paths' : 'directories'
      const values = new Set(current[field])
      if (excluded) values.add(normalized)
      else values.delete(normalized)
      current.paths = normalizeScriptRules({ paths: kind === 'path' ? [...values] : current.paths }).paths
      current.directories = normalizeScriptRules({ directories: kind === 'folder' ? [...values] : current.directories }).directories
      if (current.paths.length === 0 && current.directories.length === 0) delete draft.workspaces[workspaceId]
      else draft.workspaces[workspaceId] = current
      const after = JSON.stringify(draft)
      if (after !== before) {
        await this.#write(after)
        this.state = draft
      }
      return this.read(workspaceId)
    })
    this.queue = operation.catch(() => {})
    return operation
  }

  async #write(serialized) {
    if (!this.filePath || !this.directory) return
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
    await fs.chmod(this.directory, 0o700).catch((error) => {
      if (process.platform !== 'win32') throw error
    })
    const tempPath = path.join(
      this.directory,
      `.${SCRIPT_EXCLUSIONS_FILE}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`,
    )
    let handle
    try {
      handle = await fs.open(tempPath, 'wx', 0o600)
      await handle.writeFile(serialized + '\n', 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      await fs.chmod(tempPath, 0o600).catch((error) => {
        if (process.platform !== 'win32') throw error
      })
      await fs.rename(tempPath, this.filePath)
    } catch (error) {
      if (handle) await handle.close().catch(() => {})
      await fs.rm(tempPath, { force: true }).catch(() => {})
      throw error
    }
    let directoryHandle
    try {
      directoryHandle = await fs.open(this.directory, 'r')
      await directoryHandle.sync().catch(() => {})
    } catch {
      // Directory fsync is unavailable on some platforms; rename already ran.
    } finally {
      if (directoryHandle) await directoryHandle.close().catch(() => {})
    }
  }
}
