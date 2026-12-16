import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'

export const RUN_CONFIG_FILE = 'java-run-configs.json'
export const RUN_CONFIG_STORE_VERSION = 1

function emptyState() {
  return { version: RUN_CONFIG_STORE_VERSION, workspaces: {} }
}

function emptyWorkspace() {
  return { defaults: {}, clones: {} }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function isStoredFields(value) {
  return isPlainObject(value)
    && typeof value.name === 'string'
    && isStringArray(value.profiles)
    && isStringArray(value.jvmOptions)
    && isStringArray(value.programArgs)
    && Array.isArray(value.env)
    && value.env.every((entry) => isPlainObject(entry) && typeof entry.key === 'string' && typeof entry.value === 'string')
}

function corrupt(detail) {
  return new ServiceDeckError('CONFIG_STORE_CORRUPT', `The local Java configuration store is invalid: ${detail}`, { status: 500 })
}

function validateLoadedState(value) {
  if (!isPlainObject(value) || value.version !== RUN_CONFIG_STORE_VERSION || !isPlainObject(value.workspaces)) {
    throw corrupt('unexpected root shape or version')
  }
  for (const [workspaceId, workspace] of Object.entries(value.workspaces)) {
    if (!isPlainObject(workspace) || !isPlainObject(workspace.defaults) || !isPlainObject(workspace.clones)) {
      throw corrupt(`workspace ${workspaceId}`)
    }
    for (const [sourceId, fields] of Object.entries(workspace.defaults)) {
      if (!isStoredFields(fields)) throw corrupt(`default ${sourceId}`)
    }
    for (const [configId, clone] of Object.entries(workspace.clones)) {
      if (!isStoredFields(clone)
        || clone.id !== configId
        || typeof clone.sourceId !== 'string'
        || !isPlainObject(clone.sourceSnapshot)
        || typeof clone.sourceSnapshot.name !== 'string'
        || typeof clone.sourceSnapshot.group !== 'string'
        || typeof clone.sourceSnapshot.relativePath !== 'string') {
        throw corrupt(`clone ${configId}`)
      }
    }
  }
  return value
}

/**
 * One private JSON file holds all workspaces, keyed by the opaque workspace id.
 * Mutations are serialized and replace the file by rename after fsync, so a
 * crash cannot leave a partially written configuration.
 */
export class RunConfigStore {
  constructor({ directory = null, filePath = null } = {}) {
    this.directory = directory ? path.resolve(directory) : filePath ? path.dirname(path.resolve(filePath)) : null
    this.filePath = filePath
      ? path.resolve(filePath)
      : this.directory
        ? path.join(this.directory, RUN_CONFIG_FILE)
        : null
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
      if (error && error.code === 'ENOENT') {
        this.state = emptyState()
        return this.state
      }
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw corrupt('not valid JSON')
    }
    this.state = validateLoadedState(parsed)
    return this.state
  }

  async workspace(workspaceId) {
    await this.load()
    const workspace = this.state.workspaces[workspaceId]
    return structuredClone(workspace ?? emptyWorkspace())
  }

  /**
   * Apply a mutation to one workspace. The mutator receives a detached draft
   * and may return any result; the result is returned after a successful
   * atomic write. A throw leaves both memory and disk unchanged.
   */
  mutate(workspaceId, mutator) {
    const operation = this.queue.then(async () => {
      await this.load()
      const before = JSON.stringify(this.state)
      const draft = structuredClone(this.state)
      if (!draft.workspaces[workspaceId]) draft.workspaces[workspaceId] = emptyWorkspace()
      const result = await mutator(draft.workspaces[workspaceId], draft)
      const after = JSON.stringify(draft)
      if (after !== before) {
        await this.#write(after)
        this.state = draft
      }
      return result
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
      `.${path.basename(this.filePath)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`,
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
      // Directory fsync is not supported on every platform; rename is already done.
    } finally {
      if (directoryHandle) await directoryHandle.close().catch(() => {})
    }
  }
}

export function createRunConfigStore(options = {}) {
  return new RunConfigStore(options)
}

export const __runConfigStoreInternals = { emptyState, validateLoadedState, isStoredFields }
