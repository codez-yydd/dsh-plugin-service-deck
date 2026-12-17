import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'
import { BoundedLogStore } from './log-store.js'
import { buildChildEnvironment } from './process-manager.js'
import { resolvePackageToolchain } from './package-plan.js'
import { parsePom } from './parsers.js'

function waitForDeferred(deferred, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(false)
    }, timeoutMs)
    timer.unref?.()
    deferred.promise.then(() => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(true)
    })
  })
}

function delay(milliseconds) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds)
    timer.unref?.()
  })
}

function makeDeferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

function activeStatus(status) {
  return status === 'starting' || status === 'running'
}

function safeRelativePath(relative, allowDot = false) {
  if (typeof relative !== 'string' || relative.length === 0 || relative.includes('\0')) return null
  if (path.isAbsolute(relative) || relative.startsWith('/') || relative.startsWith('\\') || /^[A-Za-z]:/.test(relative)) return null
  const normalized = path.posix.normalize(relative.replace(/\\/g, '/'))
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) return null
  if (normalized === '.' && !allowDot) return null
  return normalized
}

async function requireInsideFile(root, cwd, relative) {
  const safe = safeRelativePath(relative)
  if (!safe) throw pathRejected('A package plan file path is invalid.')
  const lexical = path.resolve(cwd, safe)
  if (!isInside(root, lexical)) throw pathRejected('A package plan file escapes the Session workspace.')
  let real
  try {
    real = await fs.realpath(lexical)
  } catch {
    throw pathRejected('A package plan file no longer exists.')
  }
  if (!isInside(root, real) || !(await fs.stat(real)).isFile()) {
    throw pathRejected('A package plan file escapes the Session workspace or is not a file.')
  }
  return safe
}

/**
 * Trusted static POMs for the Maven-root install route. Every component must
 * be a regular, non-symlink path inside the fresh workspace root; the final
 * realpath must stay inside the same root as well. Used for the aggregator POM
 * and every module POM recorded by the fresh scanner graph.
 */
async function requireTrustedStaticPom(root, relative, label = 'Maven POM') {
  const safe = safeRelativePath(relative)
  if (!safe || path.posix.basename(safe).toLowerCase() !== 'pom.xml') {
    throw pathRejected(`${label} path is invalid.`)
  }
  const lexical = path.resolve(root, safe)
  if (!isInside(root, lexical)) throw pathRejected(`${label} escapes the Session workspace.`)
  const relativeToRoot = path.relative(root, lexical)
  let current = root
  let info = null
  const segments = relativeToRoot === '' ? [] : relativeToRoot.split(path.sep)
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index])
    try {
      info = await fs.lstat(current)
    } catch {
      throw pathRejected(`${label} "${safe}" no longer exists.`)
    }
    if (info.isSymbolicLink()) throw pathRejected(`${label} "${safe}" cannot be a symbolic link or junction.`)
    if (index < segments.length - 1 && !info.isDirectory()) throw pathRejected(`${label} "${safe}" has an invalid parent directory.`)
  }
  if (!info?.isFile()) throw pathRejected(`${label} "${safe}" is not a regular file.`)
  let real
  try {
    real = await fs.realpath(lexical)
  } catch {
    throw pathRejected(`${label} "${safe}" no longer exists.`)
  }
  if (!isInside(root, real)) throw pathRejected(`${label} "${safe}" resolves outside the Session workspace.`)
  if (process.platform === 'win32' && real.toLowerCase() !== lexical.toLowerCase()) {
    throw pathRejected(`${label} "${safe}" resolves through a link or junction.`)
  }
  if (!(await fs.stat(real)).isFile()) throw pathRejected(`${label} "${safe}" is not a regular file.`)
  return { safe, lexical, real }
}

function pathRejected(message) {
  return new ServiceDeckError('LAUNCH_PATH_REJECTED', message, { status: 409 })
}

function packageUnavailableDetails(reason, missingTools = []) {
  return new ServiceDeckError('PACKAGE_UNAVAILABLE', 'Local packaging is unavailable for this plan.', {
    status: 409,
    details: { reason: reason || 'unavailable', missingTools: [...missingTools] },
  })
}

function emptyLogs(logOptions = {}) {
  return {
    epoch: 0,
    entries: [],
    cursor: 0,
    dropped: 0,
    retained: 0,
    bytes: 0,
    limit: {
      entries: logOptions.maxEntries ?? 2000,
      bytes: logOptions.maxBytes ?? 256 * 1024,
      lineBytes: logOptions.maxLineBytes ?? 32 * 1024,
    },
  }
}

const IDLE_STATE = Object.freeze({
  status: 'idle', pid: null, startedAt: null, endedAt: null, exitCode: null, signal: null, error: null, logEpoch: 0,
})

/**
 * Independent local packaging tasks. Task identities are build-plan keys, not
 * service ids: Java clones that point at the same module share one task. Run
 * process state lives in ServiceProcessManager and is never touched here.
 */
export class PackageTaskManager {
  constructor(options = {}) {
    this.platform = options.platform ?? process.platform
    this.spawnImpl = options.spawnImpl ?? spawn
    this.env = options.env ?? process.env
    this.envPath = options.envPath
    this.graceMs = options.graceMs ?? 2500
    this.killGraceMs = options.killGraceMs ?? 1000
    this.logOptions = options.logOptions ?? {}
    this.runtimes = new Map()
    this.locks = new Map()
    this.aliases = new Map()
    this.nextLogEpoch = 1
    this.disposed = false
    this.killImpl = options.killImpl ?? process.kill
    this.resolveToolchain = options.resolveToolchain ?? resolvePackageToolchain
    this.mavenSettingsProvider = options.mavenSettingsProvider ?? (async () => ({}))
  }

  #taskKey(scopeId, buildKey) {
    return `${scopeId}\u0000${buildKey}`
  }

  #aliasKey(scopeId, serviceId) {
    return `${scopeId}\u0000${serviceId}`
  }

  #runtime(scopeId, buildKey) {
    return this.runtimes.get(this.#taskKey(scopeId, buildKey))
  }

  #runtimeForService(scopeId, serviceId) {
    const buildKey = this.aliases.get(this.#aliasKey(scopeId, serviceId))
    return buildKey ? this.#runtime(scopeId, buildKey) : undefined
  }

  registerService(scopeId, serviceId, buildKey) {
    if (typeof buildKey !== 'string' || buildKey.length === 0) return
    this.aliases.set(this.#aliasKey(scopeId, serviceId), buildKey)
  }

  #publicState(runtime) {
    if (!runtime) return { ...IDLE_STATE }
    return {
      status: runtime.status,
      pid: runtime.pid,
      startedAt: runtime.startedAt,
      endedAt: runtime.endedAt,
      exitCode: runtime.exitCode,
      signal: runtime.signal,
      error: runtime.error,
      logEpoch: runtime.logEpoch,
    }
  }

  stateForService(scopeId, serviceId) {
    return this.#publicState(this.#runtimeForService(scopeId, serviceId))
  }

  states(scopeId) {
    const states = {}
    const prefix = `${scopeId}\u0000`
    for (const [aliasKey, buildKey] of this.aliases) {
      if (!aliasKey.startsWith(prefix)) continue
      const serviceId = aliasKey.slice(prefix.length)
      states[serviceId] = this.#publicState(this.#runtime(scopeId, buildKey))
    }
    return states
  }

  logs(scopeId, serviceId, watch = {}) {
    const runtime = this.#runtimeForService(scopeId, serviceId)
    if (!runtime) return { state: { ...IDLE_STATE }, logs: emptyLogs(this.logOptions) }
    const sameEpoch = Number.isInteger(watch.epoch) && watch.epoch === runtime.logEpoch
    const after = sameEpoch && Number.isInteger(watch.after) && watch.after >= 0 ? watch.after : 0
    return {
      state: this.#publicState(runtime),
      logs: {
        epoch: runtime.logEpoch,
        ...runtime.logs.snapshot(after),
      },
    }
  }

  clearLogs(scopeId, serviceId) {
    const runtime = this.#runtimeForService(scopeId, serviceId)
    if (!runtime) return { state: { ...IDLE_STATE }, logs: emptyLogs(this.logOptions) }
    runtime.logs.clear()
    runtime.logEpoch = this.nextLogEpoch++
    return this.logs(scopeId, serviceId, {})
  }

  async #runLocked(key, operation) {
    const previous = this.locks.get(key) ?? Promise.resolve()
    const result = previous.catch(() => {}).then(operation)
    const tail = result.catch(() => {})
    this.locks.set(key, tail)
    tail.finally(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key)
    })
    return result
  }

  async #validatePlan(workspaceRoot, plan) {
    if (!plan || typeof plan !== 'object') throw packageUnavailableDetails('invalid-plan')
    const root = await fs.realpath(workspaceRoot).catch(() => {
      throw new ServiceDeckError('WORKSPACE_UNAVAILABLE', 'The Session workspace directory is unavailable.', { status: 409 })
    })
    if (!(await fs.stat(root)).isDirectory()) {
      throw new ServiceDeckError('WORKSPACE_UNAVAILABLE', 'The Session workspace is not a directory.', { status: 409 })
    }
    const cwd = await fs.realpath(plan.cwd || '').catch(() => null)
    if (!cwd || !isInside(root, cwd) || !(await fs.stat(cwd)).isDirectory()) {
      throw pathRejected('The package working directory is outside the Session workspace.')
    }

    if (plan.kind === 'maven') {
      const reactor = Boolean(plan.reactorPomRelative && plan.reactorModuleRelative)
      const pomRelative = reactor
        ? await requireInsideFile(root, cwd, plan.reactorPomRelative)
        : await requireInsideFile(root, cwd, plan.pomRelative)
      let reactorModuleRelative = null
      let args
      let key
      if (reactor) {
        reactorModuleRelative = safeRelativePath(plan.reactorModuleRelative)
        if (!reactorModuleRelative) throw pathRejected('The Maven reactor module path is invalid.')
        // Maven resolves -pl relative to the reactor POM directory, not the
        // process cwd (for example workspace/reactor/pom.xml + -pl app).
        const reactorBase = path.dirname(path.resolve(cwd, pomRelative))
        const moduleDirectory = path.resolve(reactorBase, reactorModuleRelative)
        if (!isInside(root, moduleDirectory) || !isInside(reactorBase, moduleDirectory)) {
          throw pathRejected('The Maven reactor module escapes the Session workspace.')
        }
        let realModule
        try {
          realModule = await fs.realpath(moduleDirectory)
        } catch {
          throw pathRejected('The Maven reactor module directory no longer exists.')
        }
        if (!isInside(root, realModule) || !(await fs.stat(realModule)).isDirectory()) {
          throw pathRejected('The Maven reactor module directory is invalid.')
        }
        await requireInsideFile(root, realModule, 'pom.xml')
        args = ['-B', '-f', pomRelative, '-pl', reactorModuleRelative, '-am', 'package']
        key = `maven:${pomRelative}:${reactorModuleRelative}`
      } else {
        args = ['-B', '-f', pomRelative, 'package']
        key = `maven:${pomRelative}:.`
      }
      let mavenScope = pomRelative
      if (plan.mavenScopePomRelative !== undefined && plan.mavenScopePomRelative !== null) {
        const requestedScope = safeRelativePath(plan.mavenScopePomRelative)
        if (!requestedScope || !isInside(root, path.resolve(cwd, requestedScope))) {
          throw pathRejected('The Maven reactor scope path is invalid.')
        }
        mavenScope = requestedScope
      }
      return {
        ...plan,
        key,
        cwd,
        pomRelative,
        reactorPomRelative: reactor ? pomRelative : null,
        reactorModuleRelative,
        args,
        mavenScope,
      }
    }

    if (plan.kind === 'maven-root') {
      if (typeof plan.skipTests !== 'boolean') throw packageUnavailableDetails('invalid-plan')
      if (plan.installable !== true) throw packageUnavailableDetails(plan.reason || 'maven-root-uninstallable')
      if (cwd !== root) throw pathRejected('A Maven root plan must run at the Session workspace root.')
      const rootPom = await requireTrustedStaticPom(root, plan.pomRelative, 'Maven aggregator POM')
      if (!Array.isArray(plan.aggregatorModules) || plan.aggregatorModules.length === 0 || plan.aggregatorModules.length > 512) {
        throw packageUnavailableDetails('invalid-plan')
      }
      if (!Array.isArray(plan.staticModulePoms) || plan.staticModulePoms.length > 4096) {
        throw packageUnavailableDetails('invalid-plan')
      }
      const staticPoms = new Set()
      for (const entry of plan.staticModulePoms) {
        if (typeof entry !== 'string') throw packageUnavailableDetails('invalid-plan')
        const checked = await requireTrustedStaticPom(root, entry, 'Maven module POM')
        staticPoms.add(checked.safe)
      }
      let rootSnapshotFound = false
      let declaredCount = 0
      for (const aggregator of plan.aggregatorModules) {
        if (!aggregator || typeof aggregator !== 'object' || Array.isArray(aggregator)
          || typeof aggregator.pomRelative !== 'string'
          || !Array.isArray(aggregator.modules)
          || !aggregator.modules.every((entry) => typeof entry === 'string')) {
          throw packageUnavailableDetails('invalid-plan')
        }
        const checked = await requireTrustedStaticPom(root, aggregator.pomRelative, 'Maven aggregator POM')
        if (checked.safe === rootPom.safe) rootSnapshotFound = true
        else if (!staticPoms.has(checked.safe)) throw pathRejected('A nested Maven aggregator is not listed as a static module.')
        let text
        try {
          text = await fs.readFile(checked.real, 'utf8')
        } catch {
          throw pathRejected(`Maven aggregator POM "${checked.safe}" can no longer be read.`)
        }
        const model = parsePom(text)
        if (!model) throw pathRejected(`Maven aggregator POM "${checked.safe}" is no longer valid.`)
        const actual = model.modules.map((moduleName) => String(moduleName).trim())
        const expected = aggregator.modules.map((moduleName) => moduleName.trim())
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          throw new ServiceDeckError(
            'PACKAGE_PLAN_STALE',
            `Maven aggregator POM "${checked.safe}" changed after the workspace scan. Refresh and retry.`,
            { status: 409 },
          )
        }
        declaredCount += actual.length
      }
      if (!rootSnapshotFound) throw pathRejected('The Maven root aggregator snapshot is missing.')
      // Every declared module in the trusted graph maps to one static module POM.
      if (declaredCount !== staticPoms.size) {
        throw new ServiceDeckError(
          'PACKAGE_PLAN_STALE',
          'The Maven module graph no longer matches the trusted scan. Refresh and retry.',
          { status: 409 },
        )
      }
      const pomRelative = rootPom.safe
      const args = ['-B', '-f', pomRelative, ...(plan.skipTests === true ? ['-DskipTests=true'] : []), 'install']
      return {
        ...plan,
        key: `maven-root:${pomRelative}`,
        cwd,
        pomRelative,
        skipTests: plan.skipTests === true,
        args,
        mavenScope: pomRelative,
        expectedOutput: { path: null, kind: 'maven-local-repository', reason: 'maven-local-repository' },
      }
    }

    if (plan.kind === 'node') {
      if (plan.packageManager !== 'npm' && plan.packageManager !== 'pnpm') {
        throw packageUnavailableDetails('unsupported-package-manager')
      }
      if (typeof plan.script !== 'string' || !/^build(?::[A-Za-z0-9._@-]+)?$/.test(plan.script)) {
        throw packageUnavailableDetails('invalid-plan')
      }
      const packageJson = await requireInsideFile(root, cwd, 'package.json')
      let pkg
      try {
        pkg = JSON.parse(await fs.readFile(path.join(cwd, packageJson), 'utf8'))
      } catch {
        throw packageUnavailableDetails('no-build-script')
      }
      if (!pkg || typeof pkg.scripts?.[plan.script] !== 'string' || pkg.scripts[plan.script].trim().length === 0) {
        throw packageUnavailableDetails('no-build-script')
      }
      const projectRoot = path.relative(root, cwd).split(path.sep).join('/') || '.'
      return {
        ...plan,
        key: `node:${projectRoot}:build`,
        projectRoot,
        cwd,
        script: plan.script,
        args: ['run', plan.script],
        mavenScope: null,
      }
    }

    if (plan.kind === 'dotnet') {
      const projectFileRelative = await requireInsideFile(root, cwd, plan.projectFileRelative)
      return {
        ...plan,
        key: `dotnet:${projectFileRelative}:Release`,
        cwd,
        projectFileRelative,
        args: ['publish', projectFileRelative, '-c', 'Release'],
        mavenScope: null,
      }
    }

    throw packageUnavailableDetails(plan.reason || 'unsupported-plan')
  }

  #signalTree(runtime, signal) {
    if (!runtime.pgid) return
    if (this.platform === 'win32') {
      const killer = this.spawnImpl('taskkill', ['/pid', String(runtime.pid ?? runtime.pgid), '/T', '/F'], {
        stdio: 'ignore', windowsHide: true, shell: false,
      })
      killer?.once?.('error', () => {})
      return
    }
    try {
      this.killImpl(-runtime.pgid, signal)
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        try {
          runtime.child?.kill(signal)
        } catch {
          // The process tree is already gone.
        }
      }
    }
  }

  #spawnOptions(runtime) {
    return {
      cwd: runtime.cwd,
      env: buildChildEnvironment(this.env, runtime.spawnEnv ?? {}),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: this.platform !== 'win32',
      windowsHide: true,
      // Deliberately never shell:true. Windows shims are resolved to a known
      // local executable or JS entry above, then spawned with an argv array.
      shell: false,
    }
  }

  #registerChild(runtime, child) {
    runtime.child = child
    runtime.pid = child.pid ?? null
    runtime.pgid = child.pid ?? null
    let closed = false
    if (child.stdout) {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => runtime.logs.appendChunk('stdout', chunk))
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => runtime.logs.appendChunk('stderr', chunk))
    }
    child.once('spawn', () => {
      runtime.logs.append('system', `[package started] ${runtime.displayCommand || runtime.key} (pid ${child.pid})`)
      if (runtime.status === 'starting') runtime.status = 'running'
    })
    const settle = (code, signal, error) => {
      if (closed) return
      closed = true
      if (error) runtime.error = error.message || String(error)
      runtime.logs.flushAll()
      this.#finalize(runtime, code, signal, error)
    }
    child.once('error', (error) => {
      runtime.logs.append('system', `[package spawn error] ${error.message || error}`)
      settle(null, null, error)
    })
    child.once('close', (code, signal) => settle(code, signal, null))
  }

  #finalize(runtime, code, signal, error) {
    if (runtime.finalized) return
    runtime.finalized = true
    const success = !error && code === 0
    runtime.status = success ? 'succeeded' : 'failed'
    runtime.endedAt = Date.now()
    runtime.exitCode = code ?? null
    runtime.signal = signal ?? null
    if (error) runtime.error = error.message || String(error)
    runtime.pid = null
    runtime.pgid = null
    runtime.child = null
    runtime.logs.flushAll()
    runtime.logs.append('system', success
      ? '[package succeeded] exit code 0'
      : `[package failed] ${error ? (error.message || String(error)) : `exit code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''}`}`)
    runtime.done.resolve()
  }

  async #startLocked(scopeId, serviceId, plan, workspaceRoot) {
    if (this.disposed) {
      throw new ServiceDeckError('PLUGIN_DISPOSED', 'The Service Deck plugin is being unloaded.', { status: 409 })
    }
    const normalized = await this.#validatePlan(workspaceRoot, plan)
    this.registerService(scopeId, serviceId, normalized.key)
    const previous = this.#runtime(scopeId, normalized.key)
    if (previous && activeStatus(previous.status)) {
      return { state: this.#publicState(previous), shared: true, key: normalized.key }
    }

    const mavenSettings = await this.mavenSettingsProvider()
    const toolchain = await this.resolveToolchain(normalized, {
      platform: this.platform,
      env: this.env,
      envPath: this.envPath,
      cwd: normalized.cwd,
      workspaceRoot,
      mavenSettings,
    })
    if (!toolchain.ok) throw packageUnavailableDetails(toolchain.reason, toolchain.missingTools)
    // Tool and path probing are asynchronous. Host unload may have started
    // while they were awaiting; never register or spawn an orphan task after
    // dispose() has claimed the manager.
    if (this.disposed) {
      throw new ServiceDeckError('PLUGIN_DISPOSED', 'The Service Deck plugin is being unloaded.', { status: 409 })
    }
    if (normalized.mavenScope) {
      const conflict = [...this.runtimes.values()].find((runtime) =>
        runtime.scopeId === scopeId
        && runtime.mavenScope === normalized.mavenScope
        && runtime.key !== normalized.key
        && activeStatus(runtime.status))
      if (conflict) {
        throw new ServiceDeckError(
          'PACKAGE_CONFLICT',
          `Maven reactor "${normalized.mavenScope}" already has an active package task. Wait for it to finish or stop it, then retry.`,
          { status: 409, details: { reason: 'maven-reactor-busy', retryable: true } },
        )
      }
    }

    const runtime = {
      scopeId,
      key: normalized.key,
      serviceId,
      displayCommand: normalized.command || normalized.key,
      cwd: normalized.cwd,
      status: 'starting',
      pid: null,
      pgid: null,
      child: null,
      startedAt: Date.now(),
      endedAt: null,
      exitCode: null,
      signal: null,
      error: null,
      mavenScope: normalized.mavenScope ?? null,
      spawnEnv: { ...(toolchain.env ?? {}) },
      stopRequested: false,
      finalized: false,
      logs: new BoundedLogStore(this.logOptions),
      logEpoch: this.nextLogEpoch++,
      done: makeDeferred(),
    }
    this.runtimes.set(this.#taskKey(scopeId, normalized.key), runtime)
    runtime.logs.append('system', `$ ${runtime.displayCommand}`)

    let child
    try {
      child = this.spawnImpl(toolchain.executable, toolchain.args, this.#spawnOptions(runtime))
    } catch (error) {
      runtime.error = error.message || String(error)
      runtime.logs.append('system', `[package spawn error] ${runtime.error}`)
      this.#finalize(runtime, null, null, error)
      return { state: this.#publicState(runtime), shared: false, key: normalized.key }
    }
    if (!child || typeof child.once !== 'function') {
      const error = new Error('Spawn did not return a ChildProcess.')
      runtime.error = error.message
      this.#finalize(runtime, null, null, error)
      return { state: this.#publicState(runtime), shared: false, key: normalized.key }
    }
    this.#registerChild(runtime, child)
    return { state: this.#publicState(runtime), shared: false, key: normalized.key }
  }

  async start(scopeId, serviceId, plan, workspaceRoot) {
    if (!plan?.supported) throw packageUnavailableDetails(plan?.reason, plan?.missingTools)
    const key = typeof plan.key === 'string' ? plan.key : `service:${serviceId}`
    return this.#runLocked(`${scopeId}\u0000package\u0000${key}`, () => this.#startLocked(scopeId, serviceId, plan, workspaceRoot))
  }

  async #terminate(runtime) {
    if (!runtime || runtime.finalized) return
    runtime.stopRequested = true
    if (runtime.pgid) {
      this.#signalTree(runtime, 'SIGTERM')
      if (await waitForDeferred(runtime.done, this.graceMs)) return
      this.#signalTree(runtime, 'SIGKILL')
      if (await waitForDeferred(runtime.done, this.killGraceMs + 500)) return
    }
    // Windows taskkill may complete after the child close event; give it a
    // short final observation window without blocking Host unload forever.
    for (let index = 0; index < 4 && !runtime.finalized; index += 1) {
      await delay(50)
    }
    if (!runtime.finalized && runtime.pgid) this.#signalTree(runtime, 'SIGKILL')
  }

  async dispose() {
    if (this.disposed) return
    this.disposed = true
    const runtimes = [...this.runtimes.values()]
    await Promise.allSettled(runtimes.map((runtime) => this.#terminate(runtime)))
  }

  killAllSync() {
    for (const runtime of this.runtimes.values()) {
      if (runtime.finalized || !runtime.pgid) continue
      if (this.platform === 'win32') {
        try {
          const killer = spawn('taskkill', ['/pid', String(runtime.pid ?? runtime.pgid), '/T', '/F'], {
            stdio: 'ignore', windowsHide: true, shell: false,
          })
          killer.unref?.()
        } catch {
          // Best effort only.
        }
      } else {
        try {
          this.killImpl(-runtime.pgid, 'SIGKILL')
        } catch {
          // Best effort only.
        }
      }
    }
  }
}

export const __packageInternals = { IDLE_STATE, activeStatus, emptyLogs }
