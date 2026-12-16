import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'
import { findExecutable } from './tooling.js'
import { BoundedLogStore } from './log-store.js'

function activeStatus(status) {
  return status === 'starting' || status === 'running' || status === 'stopping'
}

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

function isScriptLauncher(file) {
  return /\.(?:cmd|bat|ps1|sh)$/i.test(file)
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

export function buildChildEnvironment(parentEnv = process.env, launchEnv = {}) {
  const env = { ...parentEnv }
  const parentDisabledColor = hasOwn(env, 'NO_COLOR')
    || env.FORCE_COLOR === '0'
    || env.CLICOLOR === '0'
    || env.CLICOLOR_FORCE === '0'
    || hasOwn(env, 'NODE_DISABLE_COLORS')
    || env.TERM === 'dumb'
  if (!parentDisabledColor) {
    if (!hasOwn(env, 'FORCE_COLOR')) env.FORCE_COLOR = '1'
    if (!hasOwn(env, 'CLICOLOR_FORCE')) env.CLICOLOR_FORCE = '1'
  }
  return { ...env, ...launchEnv }
}

export class ServiceProcessManager {
  constructor(options = {}) {
    this.platform = options.platform ?? process.platform
    this.spawnImpl = options.spawnImpl ?? spawn
    this.tempRoot = options.tempRoot ?? os.tmpdir()
    this.graceMs = options.graceMs ?? 2500
    this.killGraceMs = options.killGraceMs ?? 1000
    this.logOptions = options.logOptions ?? {}
    this.runtimes = new Map()
    this.locks = new Map()
    this.nextLogEpoch = 1
    this.disposed = false
    this.killImpl = options.killImpl ?? process.kill
    this.env = options.env ?? process.env
  }

  #key(scopeId, serviceId) {
    return `${scopeId}\u0000${serviceId}`
  }

  #runtime(scopeId, serviceId) {
    return this.runtimes.get(this.#key(scopeId, serviceId))
  }

  async #runLocked(key, operation, allowDisposed = false) {
    if (this.disposed && !allowDisposed) {
      throw new ServiceDeckError('PLUGIN_DISPOSED', 'The Service Deck plugin is being unloaded.', { status: 409 })
    }
    const previous = this.locks.get(key) ?? Promise.resolve()
    const result = previous.catch(() => {}).then(operation)
    const tail = result.catch(() => {})
    this.locks.set(key, tail)
    tail.finally(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key)
    })
    return result
  }

  #publicState(runtime) {
    if (!runtime) {
      return { status: 'idle', pid: null, startedAt: null, endedAt: null, exitCode: null, signal: null, error: null, phase: null }
    }
    return {
      status: runtime.status,
      pid: runtime.pid,
      startedAt: runtime.startedAt,
      endedAt: runtime.endedAt,
      exitCode: runtime.exitCode,
      signal: runtime.signal,
      error: runtime.error,
      phase: runtime.phase,
      logEpoch: runtime.logEpoch,
    }
  }

  state(scopeId, serviceId) {
    return this.#publicState(this.#runtime(scopeId, serviceId))
  }

  states(scopeId) {
    const states = {}
    for (const runtime of this.runtimes.values()) {
      if (runtime.scopeId !== scopeId) continue
      states[runtime.serviceId] = this.#publicState(runtime)
    }
    return states
  }

  /**
   * Public metadata for processes that still exist for this workspace. The
   * catalog uses this to keep a stop/log entry when a branch switch or file
   * edit removes the service from the current static scan.
   */
  activeServices(scopeId) {
    return [...this.runtimes.values()]
      .filter((runtime) => runtime.scopeId === scopeId && activeStatus(runtime.status))
      .map((runtime) => {
        const service = runtime.serviceSnapshot
        return {
          id: runtime.serviceId,
          name: service.name,
          group: service.group,
          groupLabel: service.groupLabel,
          technology: service.technology,
          relativePath: service.relativePath,
          description: service.description,
          command: service.command,
          missingTools: [...(service.missingTools ?? [])],
          hints: [...(service.hints ?? [])],
          removed: true,
        }
      })
  }

  logs(scopeId, serviceId, watch = {}) {
    const runtime = this.#runtime(scopeId, serviceId)
    if (!runtime) {
      return {
        state: this.#publicState(null),
        logs: {
          epoch: 0,
          entries: [],
          cursor: 0,
          dropped: 0,
          retained: 0,
          bytes: 0,
          limit: {
            entries: this.logOptions.maxEntries ?? 2000,
            bytes: this.logOptions.maxBytes ?? 256 * 1024,
            lineBytes: this.logOptions.maxLineBytes ?? 32 * 1024,
          },
        },
      }
    }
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

  async #tempDirectory(prefix) {
    await fs.mkdir(this.tempRoot, { recursive: true })
    return fs.mkdtemp(path.join(this.tempRoot, prefix))
  }

  async #validatedLaunch(workspaceRoot, launch) {
    const root = await fs.realpath(workspaceRoot).catch(() => {
      throw new ServiceDeckError('WORKSPACE_UNAVAILABLE', 'The Session workspace directory is unavailable.', { status: 409 })
    })
    const rootInfo = await fs.stat(root)
    if (!rootInfo.isDirectory()) {
      throw new ServiceDeckError('WORKSPACE_UNAVAILABLE', 'The Session workspace is not a directory.', { status: 409 })
    }
    const cwd = await fs.realpath(launch.cwd).catch(() => {
      throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'The service working directory no longer exists.', { status: 409 })
    })
    if (!isInside(root, cwd) || !(await fs.stat(cwd)).isDirectory()) {
      throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'The service working directory escapes the Session workspace.', { status: 409 })
    }

    const normalized = { ...launch, cwd }
    if (launch.kind !== 'java' && (typeof launch.executable !== 'string' || launch.executable.length === 0)) {
      throw new ServiceDeckError('SERVICE_INVALID', 'The service has no executable.', { status: 409 })
    }
    if (launch.kind !== 'java' && (path.isAbsolute(launch.executable) || launch.executable.includes('/') || launch.executable.includes('\\'))) {
      if (this.platform === 'win32' && isScriptLauncher(launch.executable)) {
        throw new ServiceDeckError(
          'WINDOWS_SCRIPT_UNSUPPORTED',
          'Windows 下暂不支持 .cmd/.bat/.ps1 启动器；请使用可直接执行的 .exe。',
          { status: 409 },
        )
      }
      const lexical = path.resolve(cwd, launch.executable)
      if (!isInside(root, lexical)) {
        throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'The service executable escapes the Session workspace.', { status: 409 })
      }
      const real = await fs.realpath(lexical).catch(() => {
        throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'The service executable no longer exists.', { status: 409 })
      })
      if (!launch.allowExternalExecutable && !isInside(root, real)) {
        throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'The service executable resolves outside the Session workspace.', { status: 409 })
      }
      if (launch.allowExternalExecutable) {
        // A virtualenv's python entry is normally a symlink to a system
        // interpreter. The containing directory must still be inside the workspace.
        const realParent = await fs.realpath(path.dirname(lexical)).catch(() => '')
        if (!realParent || !isInside(root, realParent)) {
          throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'The virtualenv entry is outside the Session workspace.', { status: 409 })
        }
      }
      normalized.executable = lexical
    } else if (launch.kind !== 'java' && this.platform === 'win32') {
      // Never use shell:true to route a project path or argument through cmd.exe.
      // Only direct .exe/.com execution is supported on Windows.
      if (isScriptLauncher(launch.executable)) {
        throw new ServiceDeckError(
          'WINDOWS_SCRIPT_UNSUPPORTED',
          'Windows 下暂不支持 .cmd/.bat/.ps1 启动器；请使用可直接执行的 .exe。',
          { status: 409 },
        )
      }
      const resolved = await findExecutable(launch.executable, { platform: 'win32' })
      if (!resolved) {
        throw new ServiceDeckError('TOOL_NOT_FOUND', `缺少工具：${launch.executable}`, { status: 409 })
      }
      if (isScriptLauncher(resolved)) {
        throw new ServiceDeckError(
          'WINDOWS_SCRIPT_UNSUPPORTED',
          `Windows 下 ${launch.executable} 解析为 .cmd/.bat 包装器，当前限制为仅直接执行 .exe。`,
          { status: 409 },
        )
      }
      normalized.executable = resolved
    }

    if (launch.kind === 'java') {
      const sources = []
      for (const source of launch.sources ?? []) {
        const lexical = path.resolve(cwd, source)
        const real = await fs.realpath(lexical).catch(() => null)
        if (!real || !isInside(root, real) || !isInside(cwd, real) || !(await fs.stat(real)).isFile()) {
          throw new ServiceDeckError('LAUNCH_PATH_REJECTED', 'A Java source file escapes the Session workspace.', { status: 409 })
        }
        sources.push(source)
      }
      normalized.sources = sources
    }
    return normalized
  }

  async #cleanupJavaDirectory(runtime) {
    const directory = runtime.javaDirectory
    if (!directory) return
    runtime.javaDirectory = null
    const resolvedTemp = path.resolve(this.tempRoot)
    const resolvedDirectory = path.resolve(directory)
    const relative = path.relative(resolvedTemp, resolvedDirectory)
    if (relative.startsWith('..') || path.isAbsolute(relative)) return
    await fs.rm(resolvedDirectory, { recursive: true, force: true }).catch(() => {})
  }

  #groupExists(pgid) {
    if (!pgid) return false
    try {
      this.killImpl(-pgid, 0)
      return true
    } catch (error) {
      // EPERM still means the group exists but is not ours to signal.
      return error?.code === 'EPERM'
    }
  }

  async #waitGroupGone(pgid, timeoutMs) {
    if (!pgid) return true
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (!this.#groupExists(pgid)) return true
      await delay(25)
    }
    return !this.#groupExists(pgid)
  }

  async #finalize(runtime, patch) {
    if (runtime.finalized) return
    runtime.finalized = true
    runtime.status = runtime.stopRequested && patch.status === 'exited' ? 'stopped' : patch.status
    runtime.endedAt = Date.now()
    runtime.exitCode = patch.exitCode ?? null
    runtime.signal = patch.signal ?? null
    if (patch.error) runtime.error = patch.error
    runtime.pid = null
    // Only clear pgid after cleanup has confirmed the whole process group is gone.
    runtime.pgid = null
    runtime.child = null
    runtime.logs.flushAll()
    await this.#cleanupJavaDirectory(runtime)
    runtime.done.resolve()
  }

  async #cleanupRemainingGroup(runtime) {
    if (this.platform === 'win32') {
      // Windows has no portable process-group existence probe. taskkill /T may
      // fail after the launcher has already exited; this boundary is documented.
      if (runtime.pgid) this.#signalTree(runtime, 'SIGKILL')
      return true
    }
    if (!runtime.pgid) return true
    if (!this.#groupExists(runtime.pgid)) return true
    this.#signalTree(runtime, 'SIGTERM')
    if (await this.#waitGroupGone(runtime.pgid, this.graceMs)) return true
    runtime.logs.append('system', '[cleanup] process group ignored SIGTERM; sending SIGKILL')
    this.#signalTree(runtime, 'SIGKILL')
    return this.#waitGroupGone(runtime.pgid, this.killGraceMs)
  }

  async #requestFinalize(runtime, patch) {
    if (runtime.finalized) return true
    runtime.exitPatch = patch
    if (runtime.finishedPromise) return runtime.finishedPromise
    runtime.finishedPromise = (async () => {
      const cleaned = await this.#cleanupRemainingGroup(runtime)
      if (!cleaned) {
        runtime.status = 'stopping'
        runtime.error = 'Could not confirm that the service process group exited. Stop it again or inspect the host process tree.'
        runtime.logs.append('system', '[stop failed] process group still present; refusing to mark exited or restart')
        runtime.finishedPromise = null
        return false
      }
      await this.#finalize(runtime, patch)
      return true
    })()
    return runtime.finishedPromise
  }

  #markSpawned(runtime) {
    if (runtime.finalized || runtime.stopRequested) return
    runtime.status = runtime.phase === 'run' ? 'running' : 'starting'
  }

  #registerChild(runtime, child, spec) {
    runtime.child = child
    runtime.pid = child.pid ?? null
    // detached:true on POSIX makes this child its own process-group leader.
    runtime.pgid = this.platform === 'win32' ? (child.pid ?? null) : (child.pid ?? null)
    runtime.leaderExited = false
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
      runtime.logs.append('system', `[started] ${spec.label || runtime.serviceName} (pid ${child.pid})`)
      this.#markSpawned(runtime)
    })
    const settle = (code, signal, error) => {
      if (closed) return
      closed = true
      if (error) runtime.error = error.message || String(error)
      runtime.logs.flushAll()
      void this.#handleClose(runtime, code, signal, error)
    }
    child.once('error', (error) => {
      runtime.logs.append('system', `[spawn error] ${error.message || error}`)
      settle(null, null, error)
    })
    child.once('close', (code, signal) => settle(code, signal))
  }

  async #handleClose(runtime, code, signal, error) {
    if (runtime.finalized) return
    runtime.leaderExited = true
    if (runtime.stopRequested) {
      runtime.logs.append('system', signal ? `[stopped] signal ${signal}` : '[stopped]')
      await this.#requestFinalize(runtime, { status: 'stopped', exitCode: code, signal })
      return
    }
    if (error && code === null) {
      await this.#requestFinalize(runtime, { status: 'exited', error: runtime.error || error.message || 'spawn failed' })
      return
    }
    if (runtime.phase === 'compile' && runtime.launch.kind === 'java') {
      if (code === 0) {
        runtime.logs.append('system', '[compile] OK')
        runtime.phase = 'run'
        await this.#spawnRuntimeProcess(runtime, runtime.runSpec, 'run')
        return
      }
      runtime.logs.append('system', `[compile failed] exit code ${code ?? 'unknown'}`)
      await this.#requestFinalize(runtime, {
        status: 'exited',
        exitCode: code,
        signal,
        error: `Java compilation failed (exit code ${code ?? 'unknown'}).`,
      })
      return
    }
    runtime.logs.append('system', `[exited] code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''}`)
    await this.#requestFinalize(runtime, { status: 'exited', exitCode: code, signal })
  }

  #spawnOptions(runtime, cwd) {
    return {
      cwd,
      env: buildChildEnvironment(this.env, runtime.launch.env ?? {}),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: this.platform !== 'win32',
      windowsHide: true,
      // Deliberately never shell:true. Windows only accepts directly resolvable
      // .exe/.com commands and rejects .cmd/.bat/.ps1 launchers above.
      shell: false,
    }
  }

  async #spawnRuntimeProcess(runtime, spec, phase) {
    runtime.phase = phase
    let child
    try {
      child = this.spawnImpl(spec.executable, spec.args, this.#spawnOptions(runtime, spec.cwd))
    } catch (error) {
      runtime.error = error.message || String(error)
      runtime.logs.append('system', `[spawn error] ${runtime.error}`)
      await this.#requestFinalize(runtime, { status: 'exited', error: runtime.error })
      return
    }
    if (!child || typeof child.once !== 'function') {
      runtime.error = 'Spawn did not return a ChildProcess.'
      await this.#requestFinalize(runtime, { status: 'exited', error: runtime.error })
      return
    }
    this.#registerChild(runtime, child, spec)
  }

  async #startUnlocked(scopeId, service) {
    if (!service?.launch) throw new ServiceDeckError('SERVICE_INVALID', 'Service launch information is unavailable.')
    const key = this.#key(scopeId, service.id)
    const previousRuntime = this.runtimes.get(key)
    if (previousRuntime && activeStatus(previousRuntime.status)) {
      throw new ServiceDeckError('SERVICE_ALREADY_RUNNING', 'The service is already running.', { status: 409 })
    }

    const runtime = {
      scopeId,
      serviceId: service.id,
      serviceName: service.name,
      serviceSnapshot: {
        name: service.name,
        group: service.group,
        groupLabel: service.groupLabel,
        technology: service.technology,
        relativePath: service.relativePath,
        description: service.description,
        command: service.command,
        missingTools: [...(service.missingTools ?? [])],
        hints: [...(service.hints ?? [])],
      },
      launch: service.launch,
      status: 'starting',
      phase: service.launch.kind === 'java' ? 'compile' : 'run',
      pid: null,
      pgid: null,
      child: null,
      startedAt: Date.now(),
      endedAt: null,
      exitCode: null,
      signal: null,
      error: null,
      stopRequested: false,
      finalized: false,
      finishedPromise: null,
      leaderExited: false,
      logs: new BoundedLogStore(this.logOptions),
      logEpoch: this.nextLogEpoch++,
      done: makeDeferred(),
      javaDirectory: null,
      runSpec: null,
    }
    this.runtimes.set(key, runtime)

    if (service.launch.kind === 'java') {
      runtime.javaDirectory = await this.#tempDirectory('dsh-service-deck-java-')
      const sourceRoot = service.launch.cwd
      const sources = []
      for (const source of service.launch.sources ?? []) {
        const absolute = path.resolve(sourceRoot, source)
        const relative = path.relative(sourceRoot, absolute)
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
          runtime.logs.append('system', `[error] Java source escapes the workspace: ${source}`)
          await this.#requestFinalize(runtime, { status: 'exited', error: 'Java source path is outside the workspace.' })
          return this.#publicState(runtime)
        }
        sources.push(absolute)
      }
      const jvmOptions = Array.isArray(service.launch.jvmOptions) ? service.launch.jvmOptions : []
      const programArgs = Array.isArray(service.launch.programArgs) ? service.launch.programArgs : []
      const optionSummary = [
        jvmOptions.length > 0 ? `+${jvmOptions.length} JVM options` : null,
        programArgs.length > 0 ? `+${programArgs.length} program args` : null,
      ].filter(Boolean)
      runtime.runSpec = {
        executable: 'java',
        args: [...jvmOptions, '-cp', runtime.javaDirectory, service.launch.mainClass, ...programArgs],
        cwd: service.launch.cwd,
        // Values are intentionally not echoed here. Maven/Gradle logs also show
        // only the base command; environment values are never logged.
        label: `java -cp <classes> ${service.launch.mainClass}${optionSummary.length ? ` (${optionSummary.join(', ')})` : ''}`,
      }
      runtime.logs.append('system', `$ javac -d <classes> <${sources.length} Java files>`)
      runtime.logs.append('system', `$ ${runtime.runSpec.label}`)
      await this.#spawnRuntimeProcess(runtime, {
        executable: 'javac',
        args: ['-d', runtime.javaDirectory, ...sources],
        cwd: service.launch.cwd,
        label: 'javac',
      }, 'compile')
      return this.#publicState(runtime)
    }

    runtime.runSpec = service.launch
    runtime.logs.append('system', `$ ${service.command}`)
    await this.#spawnRuntimeProcess(runtime, service.launch, 'run')
    return this.#publicState(runtime)
  }

  async start(scopeId, service, workspaceRoot) {
    return this.#runLocked(this.#key(scopeId, service.id), async () => {
      const launch = await this.#validatedLaunch(workspaceRoot, service.launch)
      return this.#startUnlocked(scopeId, { ...service, launch })
    })
  }

  #signalTree(runtime, signal) {
    if (!runtime.pgid) return
    if (this.platform === 'win32') {
      const args = ['/pid', String(runtime.pid ?? runtime.pgid), '/T', '/F']
      const killer = this.spawnImpl('taskkill', args, { stdio: 'ignore', windowsHide: true, shell: false })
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

  async #stopUnlocked(runtime) {
    if (!runtime) return this.#publicState(null)
    if (runtime.finalized) return this.#publicState(runtime)
    runtime.stopRequested = true
    runtime.status = 'stopping'
    runtime.logs.append('system', '[stopping] terminating process tree')
    this.#signalTree(runtime, 'SIGTERM')
    if (await waitForDeferred(runtime.done, this.graceMs)) return this.#publicState(runtime)

    runtime.logs.append('system', '[stopping] escalation to force kill')
    this.#signalTree(runtime, 'SIGKILL')
    // The close handler may now itself be waiting for a TERM-ignoring child
    // group to escalate. Leave enough time for that confirmation.
    const afterKill = this.platform === 'win32'
      ? this.killGraceMs + 500
      : this.graceMs + this.killGraceMs + 750
    if (await waitForDeferred(runtime.done, afterKill)) return this.#publicState(runtime)

    if (runtime.leaderExited) {
      if (runtime.finishedPromise) await runtime.finishedPromise
      if (!runtime.finalized) {
        const cleaned = await this.#cleanupRemainingGroup(runtime)
        if (cleaned) {
          await this.#finalize(runtime, runtime.exitPatch ?? { status: 'stopped' })
          return this.#publicState(runtime)
        }
      }
    }
    if (runtime.finalized) return this.#publicState(runtime)

    runtime.status = 'stopping'
    runtime.error = 'Could not confirm that the service process group exited. Stop it again or inspect the host process tree.'
    runtime.logs.append('system', '[stop failed] process group still present; refusing to mark exited or restart')
    return this.#publicState(runtime)
  }

  async stop(scopeId, serviceId) {
    const key = this.#key(scopeId, serviceId)
    return this.#runLocked(key, () => this.#stopUnlocked(this.runtimes.get(key)))
  }

  async restart(scopeId, service, workspaceRoot) {
    const key = this.#key(scopeId, service.id)
    return this.#runLocked(key, async () => {
      const launch = await this.#validatedLaunch(workspaceRoot, service.launch)
      await this.#stopUnlocked(this.runtimes.get(key))
      const afterStop = this.runtimes.get(key)
      if (afterStop && activeStatus(afterStop.status)) {
        throw new ServiceDeckError(
          'SERVICE_STOP_UNCONFIRMED',
          'The previous process group is still present, so restart was refused.',
          { status: 409 },
        )
      }
      return this.#startUnlocked(scopeId, { ...service, launch })
    })
  }

  clearLogs(scopeId, serviceId) {
    const runtime = this.#runtime(scopeId, serviceId)
    if (!runtime) {
      return {
        state: this.#publicState(null),
        logs: {
          epoch: 0,
          entries: [],
          cursor: 0,
          dropped: 0,
          retained: 0,
          bytes: 0,
          limit: {
            entries: this.logOptions.maxEntries ?? 2000,
            bytes: this.logOptions.maxBytes ?? 256 * 1024,
            lineBytes: this.logOptions.maxLineBytes ?? 32 * 1024,
          },
        },
      }
    }
    runtime.logs.clear()
    runtime.logEpoch = this.nextLogEpoch++
    return this.logs(scopeId, serviceId, {})
  }

  async dispose() {
    if (this.disposed) return
    this.disposed = true
    const runtimes = [...this.runtimes.values()]
    await Promise.allSettled(runtimes.map((runtime) => this.#runLocked(
      this.#key(runtime.scopeId, runtime.serviceId),
      () => this.#stopUnlocked(runtime),
      true,
    )))
    for (const [key, runtime] of this.runtimes) {
      if (runtime.finalized) this.runtimes.delete(key)
    }
  }

  /**
   * Best-effort synchronous cleanup for an abrupt Host exit. Normal unloading
   * awaits dispose(); this guards the case where DSH's process is going away.
   */
  killAllSync() {
    for (const runtime of this.runtimes.values()) {
      if (!runtime.pgid) continue
      if (this.platform === 'win32') {
        try {
          const killer = spawn('taskkill', ['/pid', String(runtime.pid ?? runtime.pgid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, shell: false })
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

export const __processInternals = { activeStatus, waitForDeferred }
