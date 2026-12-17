import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'
import { findExecutable } from './tooling.js'
import { BoundedLogStore, ScriptLineDecoder } from './log-store.js'
import { SCRIPT_EXTENSIONS } from './scripts.js'
import {
  analyzeScriptCompatibility,
  batchScriptNameDependency,
  createScriptCompatibilityCopy,
  removeScriptCompatibilityCopy,
  removeScriptCompatibilityCopySync,
} from './script-compat.js'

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
          ...(service.script ? { script: { ...service.script } } : {}),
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
    if (launch.kind === 'maven') return this.#validatedMavenLaunch(root, cwd, launch)
    if (launch.kind === 'node') return this.#validatedNodeLaunch(cwd, launch)
    if (launch.kind === 'script') return this.#validatedScriptLaunch(root, launch)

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

  async #validatedScriptLaunch(root, launch) {
    const reject = (message) => {
      throw new ServiceDeckError('LAUNCH_PATH_REJECTED', message, { status: 409 })
    }
    if (typeof launch.scriptPath !== 'string' || !path.isAbsolute(launch.scriptPath)) reject('The script path must be absolute.')
    if (typeof launch.cwd !== 'string' || !path.isAbsolute(launch.cwd)) reject('The script working directory must be absolute.')
    if (!SCRIPT_EXTENSIONS.includes(launch.scriptExtension) || path.extname(launch.scriptPath).toLowerCase() !== launch.scriptExtension) {
      reject('The script extension is not supported.')
    }
    if (path.resolve(launch.cwd) !== path.dirname(path.resolve(launch.scriptPath))) {
      reject('The script working directory must be the script folder.')
    }
    const scriptInfo = await fs.lstat(launch.scriptPath).catch(() => null)
    if (!scriptInfo || !scriptInfo.isFile() || scriptInfo.isSymbolicLink()) {
      reject('The script is missing or is a symlink.')
    }
    const realScript = await fs.realpath(launch.scriptPath).catch(() => reject('The script path cannot be resolved.'))
    const realCwd = await fs.realpath(launch.cwd).catch(() => reject('The script working directory cannot be resolved.'))
    if (!isInside(root, realScript) || !isInside(root, realCwd)) reject('The script or its cwd escapes the Session workspace.')
    const samePath = (left, right) => this.platform === 'win32'
      ? left.toLowerCase() === right.toLowerCase()
      : left === right
    if (!samePath(path.dirname(realScript), realCwd)) reject('The script working directory does not resolve to the script folder.')
    const realInfo = await fs.stat(realScript).catch(() => null)
    if (!realInfo?.isFile()) reject('The script is not a regular file.')
    if (path.extname(realScript).toLowerCase() !== launch.scriptExtension) reject('The resolved script extension differs from the scanned extension.')

    if (typeof launch.executable !== 'string' || !path.isAbsolute(launch.executable)) reject('The script interpreter must be an absolute resolved executable.')
    if (!Array.isArray(launch.args) || !launch.args.every((arg) => typeof arg === 'string')) reject('The script interpreter arguments are invalid.')
    if (!launch.env || typeof launch.env !== 'object' || Array.isArray(launch.env)) reject('The script environment is invalid.')

    if (launch.scriptExtension === '.bat' || launch.scriptExtension === '.cmd') {
      if (this.platform !== 'win32') {
        throw new ServiceDeckError('SCRIPT_UNAVAILABLE', 'Windows batch scripts require Windows cmd.exe.', { status: 409, details: { reason: 'unsupported-platform' } })
      }
      if (launch.interpreter !== 'cmd.exe') reject('Windows batch scripts must use the native cmd.exe route.')
      const expected = path.win32.join(this.env.SystemRoot || this.env.windir || 'C:\\Windows', 'System32', 'cmd.exe')
      const actualReal = await fs.realpath(launch.executable).catch(() => null)
      const expectedReal = await fs.realpath(expected).catch(() => null)
      if (!actualReal || !expectedReal || actualReal.toLowerCase() !== expectedReal.toLowerCase()) {
        reject('The Windows batch interpreter must be the system cmd.exe.')
      }
      const expectedArgs = ['/d', '/v:off', '/s', '/c', '""%SERVICE_DECK_SCRIPT%""']
      if (launch.args.length !== expectedArgs.length || launch.args.some((arg, index) => arg !== expectedArgs[index])) {
        reject('The Windows batch interpreter arguments must use the constant restricted template.')
      }
      if (launch.windowsVerbatimArguments !== true) reject('The Windows batch route requires verbatim arguments.')
      const envKeys = Object.keys(launch.env)
      if (envKeys.length !== 1 || envKeys[0] !== 'SERVICE_DECK_SCRIPT') reject('The Windows batch route only accepts the controlled script path variable.')
      if (typeof launch.env.SERVICE_DECK_SCRIPT !== 'string' || !path.isAbsolute(launch.env.SERVICE_DECK_SCRIPT)) reject('The controlled script path variable is invalid.')
      const envPath = path.resolve(launch.env.SERVICE_DECK_SCRIPT)
      if (!samePath(envPath, path.resolve(launch.scriptPath))) reject('The controlled script path variable must match the scanned script.')
    } else {
      const interpreter = launch.interpreter
      const posix = this.platform !== 'win32'
      if (interpreter !== 'bash' && (interpreter !== 'sh' || !posix)) reject('Shell scripts must use a resolved bash/sh interpreter.')
      const base = path.basename(launch.executable).toLowerCase()
      if (posix) {
        if (!((interpreter === 'bash' && base === 'bash') || (interpreter === 'sh' && base === 'sh'))) {
          reject('The shell interpreter name does not match the resolved route.')
        }
        if (!path.isAbsolute(launch.executable) || !['/bin/', '/usr/bin/'].some((prefix) => launch.executable.startsWith(prefix))) {
          reject('The shell interpreter must be a resolved system binary.')
        }
      } else {
        if (interpreter !== 'bash' || base !== 'bash.exe') reject('Git Bash must be a resolved bash.exe.')
        const normalized = launch.executable.replace(/\//g, '\\').toLowerCase()
        if (/\\(?:windows|windowsapps|sysnative|system32)\\/.test(normalized)) reject('WSL/system bash shims are not accepted.')
      }
      if (launch.windowsVerbatimArguments !== false) reject('Shell scripts must not use Windows verbatim arguments.')
      if (launch.args.length !== 2 || launch.args[0] !== '--' || launch.args[1] !== launch.scriptPath) {
        reject('Shell scripts only accept the explicit [--, absolute script path] argv.')
      }
      if (Object.keys(launch.env).length !== 0) reject('Shell scripts must not inject environment fields.')
      const realInterpreter = await fs.realpath(launch.executable).catch(() => null)
      if (!realInterpreter) reject('The shell interpreter no longer exists.')
      const interpreterInfo = await fs.stat(realInterpreter).catch(() => null)
      if (!interpreterInfo?.isFile()) reject('The shell interpreter is not a regular file.')
      if (!posix && /\\(?:windows|windowsapps|sysnative|system32)\\/.test(realInterpreter.replace(/\//g, '\\').toLowerCase())) {
        reject('The shell interpreter resolves to a WSL/system shim.')
      }
    }
    return {
      ...launch,
      cwd: realCwd,
      scriptPath: path.resolve(launch.scriptPath),
      executable: launch.executable,
      env: { ...launch.env },
      args: [...launch.args],
    }
  }

  /**
   * The only route allowed to execute a verified toolchain path outside the
   * workspace. It accepts solely a Maven launch constructed by
   * resolveMavenRunLaunch (fresh Host scan + profile settings), and re-checks
   * that its executable, classworlds distribution and settings file actually
   * match the recorded Maven route. No generic absolute or shell launcher is
   * admitted here.
   */
  async #validatedMavenLaunch(root, cwd, launch) {
    const reject = (message) => {
      throw new ServiceDeckError('LAUNCH_PATH_REJECTED', message, { status: 409 })
    }
    const runtime = launch.mavenRuntime
    if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime)) reject('The verified Maven launch metadata is missing.')
    if (!Array.isArray(launch.args) || !launch.args.every((arg) => typeof arg === 'string')) reject('The Maven launch arguments are invalid.')
    if (typeof launch.executable !== 'string' || !path.isAbsolute(launch.executable)) reject('The verified Maven executable must be an absolute toolchain path.')
    const realExecutable = await fs.realpath(launch.executable).catch(() => null)
    const execStat = realExecutable ? await fs.stat(realExecutable).catch(() => null) : null
    if (!realExecutable || !execStat?.isFile()) reject('The verified Maven executable no longer exists.')
    const sameRealFile = async (candidate, expected) => {
      if (typeof candidate !== 'string' || typeof expected !== 'string') return false
      const realCandidate = await fs.realpath(candidate).catch(() => null)
      const realExpected = await fs.realpath(expected).catch(() => null)
      return Boolean(realCandidate && realExpected && realCandidate === realExpected)
    }
    if (typeof runtime.userSettings === 'string' && runtime.userSettings) {
      const settingsReal = await fs.realpath(runtime.userSettings).catch(() => null)
      const info = settingsReal ? await fs.stat(settingsReal).catch(() => null) : null
      if (!settingsReal || !info?.isFile() || path.extname(settingsReal).toLowerCase() !== '.xml') {
        reject('The verified Maven user settings file is no longer valid.')
      }
    }
    if (runtime.via === 'maven-classworlds') {
      if (runtime.route !== 'classworlds') reject('The Maven classworlds route is invalid.')
      if (!(await sameRealFile(runtime.javaPath, realExecutable))) reject('The Maven Java executable does not match its verified JDK.')
      if (this.platform === 'win32' && !/\.(?:exe|com)$/i.test(realExecutable)) reject('The verified Maven Java executable is not a native Windows executable.')
      const homeReal = typeof runtime.mavenHome === 'string' ? await fs.realpath(runtime.mavenHome).catch(() => null) : null
      const homeInfo = homeReal ? await fs.stat(homeReal).catch(() => null) : null
      if (!homeReal || !homeInfo?.isDirectory()) reject('The verified Maven home no longer exists.')
      const m2ConfReal = typeof runtime.m2Conf === 'string' ? await fs.realpath(runtime.m2Conf).catch(() => null) : null
      const jarReal = typeof runtime.classworldsJar === 'string' ? await fs.realpath(runtime.classworldsJar).catch(() => null) : null
      if (!m2ConfReal || !jarReal) reject('The verified Maven classworlds distribution files are missing.')
      if (!isInside(path.join(homeReal, 'bin'), m2ConfReal) || path.basename(m2ConfReal).toLowerCase() !== 'm2.conf') reject('The Maven m2.conf is outside the verified installation.')
      if (!isInside(path.join(homeReal, 'boot'), jarReal) || !/^plexus-classworlds-.*\.jar$/i.test(path.basename(jarReal))) reject('The Maven classworlds jar is outside the verified installation.')
      if (!(await fs.stat(m2ConfReal)).isFile() || !(await fs.stat(jarReal)).isFile()) reject('The Maven classworlds distribution entries are not regular files.')
      const args = launch.args
      const encodingIndex = args[5] === '-Dfile.encoding=UTF-8' ? 6 : 5
      if (args.length < encodingIndex + 1
        || args[0] !== '-classpath'
        || path.resolve(args[1]) !== jarReal
        || args[2] !== `-Dclassworlds.conf=${m2ConfReal}`
        || args[3] !== `-Dmaven.home=${homeReal}`
        || !args[4].startsWith('-Dmaven.multiModuleProjectDirectory=')
        || args[encodingIndex] !== 'org.codehaus.plexus.classworlds.launcher.Launcher') {
        reject('The Maven classworlds arguments do not match the verified toolchain.')
      }
    } else if (runtime.via === 'mvn') {
      if (runtime.route !== 'direct') reject('The Maven direct route is invalid.')
      if (!(await sameRealFile(runtime.mvnPath, realExecutable))) reject('The Maven executable does not match its verified installation.')
      if (this.platform === 'win32' && !/\.(?:exe|com)$/i.test(realExecutable)) reject('Windows Maven scripts must use the verified classworlds route.')
      if (this.platform !== 'win32' && typeof runtime.mvnPath === 'string' && /\.(?:cmd|bat|ps1)$/i.test(runtime.mvnPath)) reject('Unsupported Maven launcher type.')
    } else {
      reject('Unknown Maven launch route.')
    }
    if (launch.env !== undefined && (typeof launch.env !== 'object' || launch.env === null || Array.isArray(launch.env) || !Object.values(launch.env).every((value) => typeof value === 'string'))) {
      reject('The verified Maven launch environment is invalid.')
    }
    // cwd has already been normalized to a real directory inside the workspace.
    void root
    return {
      ...launch,
      cwd,
      executable: launch.executable,
      args: [...launch.args],
      env: { ...(launch.env ?? {}) },
    }
  }

  /**
   * Verify a Windows Node launch resolved from the shared package-manager
   * resolver. The process manager never executes a .cmd shim: it checks that
   * the native package manager or node.exe plus the package's real JS entry,
   * the declared script and the plan arguments all still match.
   */
  async #validatedNodeLaunch(cwd, launch) {
    const reject = (message) => {
      throw new ServiceDeckError('LAUNCH_PATH_REJECTED', message, { status: 409 })
    }
    if (this.platform !== 'win32') reject('Node package-manager verification is only for Windows launches.')
    const runtime = launch.nodeRuntime
    if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime)) reject('The verified Node launch metadata is missing.')
    const pm = runtime.packageManager
    if (!['npm', 'pnpm', 'yarn', 'bun'].includes(pm)) reject('The Node package manager is not supported.')
    const script = runtime.script
    if (typeof script !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(script)) reject('The Node launch script is invalid.')
    if (!Array.isArray(runtime.planArgs) || runtime.planArgs.length !== 2
      || runtime.planArgs[0] !== 'run' || runtime.planArgs[1] !== script) {
      reject('The Node launch arguments are invalid.')
    }
    if (!Array.isArray(launch.args) || !launch.args.every((arg) => typeof arg === 'string')) reject('The Node launch arguments are invalid.')
    if (typeof launch.executable !== 'string' || !path.isAbsolute(launch.executable)) reject('The verified Node executable must be an absolute toolchain path.')
    const nativeVia = runtime.via === 'direct-exe' || runtime.via === `${pm}-exe`
    const cliVia = runtime.via === `${pm}-cli` || runtime.via === `corepack-${pm}`
    if (!nativeVia && !cliVia) reject('Unknown Node package-manager route.')
    if (typeof runtime.toolPath !== 'string' || !path.isAbsolute(runtime.toolPath)
      || typeof runtime.entryPath !== 'string' || !path.isAbsolute(runtime.entryPath)) {
      reject('The Node package-manager tool entry is invalid.')
    }
    const realTool = await fs.realpath(runtime.toolPath).catch(() => null)
    const realToolDir = realTool ? await fs.realpath(path.dirname(realTool)).catch(() => null) : null
    const toolInfo = realTool ? await fs.stat(realTool).catch(() => null) : null
    if (!realTool || !realToolDir || !toolInfo?.isFile()) reject('The verified Node package-manager tool no longer exists.')
    const realEntry = await fs.realpath(runtime.entryPath).catch(() => null)
    const entryInfo = realEntry ? await fs.stat(realEntry).catch(() => null) : null
    if (!realEntry || !entryInfo?.isFile()) {
      reject('The Node package-manager entry no longer exists.')
    }
    if (!nativeVia || runtime.via === `${pm}-exe`) {
      const packageName = runtime.via === `corepack-${pm}` ? 'corepack' : pm
      const realPackageDir = await fs.realpath(path.join(path.dirname(realTool), 'node_modules', packageName)).catch(() => null)
      if (!realPackageDir || !isInside(realPackageDir, realEntry)) {
        reject('The Node package-manager entry is outside its verified package directory.')
      }
    }
    const realExecutable = await fs.realpath(launch.executable).catch(() => null)
    const executableInfo = realExecutable ? await fs.stat(realExecutable).catch(() => null) : null
    if (!realExecutable || !executableInfo?.isFile() || !/\.(?:exe|com)$/i.test(realExecutable)) {
      reject('The verified Node executable is not a native Windows executable.')
    }
    let realNode = null
    if (cliVia) {
      if (!realToolDir) reject('The Node package-manager directory is unavailable.')
      if (typeof runtime.nodePath !== 'string' || !path.isAbsolute(runtime.nodePath)) reject('The verified Node runtime is missing.')
      realNode = await fs.realpath(runtime.nodePath).catch(() => null)
      const nodeInfo = realNode ? await fs.stat(realNode).catch(() => null) : null
      if (!realNode || !nodeInfo?.isFile() || path.basename(realNode).toLowerCase() !== 'node.exe') {
        reject('The verified Node runtime is not node.exe.')
      }
      if (realNode !== realExecutable) reject('The Node runtime does not match the verified toolchain.')
      if (!/\.(?:cjs|mjs|js)$/i.test(realEntry)) reject('The Node package-manager CLI entry is not a JavaScript file.')
      if (launch.args.length !== runtime.planArgs.length + 1) reject('The Node CLI arguments do not match the plan.')
      const first = await fs.realpath(launch.args[0]).catch(() => null)
      if (first !== realEntry) reject('The Node CLI entry does not match the verified package.')
      if (JSON.stringify(launch.args.slice(1)) !== JSON.stringify(runtime.planArgs)) reject('The Node CLI arguments do not match the plan.')
    } else {
      if (realExecutable !== realEntry) reject('The native Node package-manager executable does not match the verified entry.')
      if (JSON.stringify(launch.args) !== JSON.stringify(runtime.planArgs)) reject('The native Node package-manager arguments do not match the plan.')
    }
    let pkg
    try {
      pkg = JSON.parse(await fs.readFile(path.join(cwd, 'package.json'), 'utf8'))
    } catch {
      reject('The Node project package.json is unavailable.')
    }
    if (!pkg || typeof pkg !== 'object' || !pkg.scripts || typeof pkg.scripts[script] !== 'string' || !pkg.scripts[script].trim()) {
      reject('The Node script is no longer declared by this project.')
    }
    if (launch.env !== undefined && (typeof launch.env !== 'object' || launch.env === null || Array.isArray(launch.env)
      || !Object.values(launch.env).every((value) => typeof value === 'string'))) {
      reject('The verified Node launch environment is invalid.')
    }
    return {
      ...launch,
      kind: 'node',
      cwd,
      executable: realExecutable,
      args: [...launch.args],
      env: { ...(launch.env ?? {}) },
      nodeRuntime: {
        ...runtime,
        toolPath: realTool,
        entryPath: realEntry,
        nodePath: realNode,
      },
    }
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

  async #cleanupScriptCompatibility(runtime) {
    const copyPath = runtime.compatCopy
    if (!copyPath) return
    runtime.compatCopy = null
    const removed = await removeScriptCompatibilityCopy(copyPath)
    if (!removed) runtime.logs.append('system', '[compat cleanup] temporary compatibility copy could not be removed')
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
    await this.#cleanupScriptCompatibility(runtime)
    await this.#cleanupJavaDirectory(runtime)
    runtime.logs.flushAll()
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
    if (runtime.launch.kind === 'script') {
      // Script-only byte decoding: strict UTF-8 per line, then GB18030.
      // Existing runtime logs keep their original setEncoding path below.
      runtime.logDecoders = {
        stdout: new ScriptLineDecoder((text) => runtime.logs.append('stdout', text), { maxLineBytes: runtime.logs.maxLineBytes }),
        stderr: new ScriptLineDecoder((text) => runtime.logs.append('stderr', text), { maxLineBytes: runtime.logs.maxLineBytes }),
      }
      if (child.stdout) child.stdout.on('data', (chunk) => runtime.logDecoders.stdout.push(chunk))
      if (child.stderr) child.stderr.on('data', (chunk) => runtime.logDecoders.stderr.push(chunk))
    } else {
      if (child.stdout) {
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => runtime.logs.appendChunk('stdout', chunk))
      }
      if (child.stderr) {
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk) => runtime.logs.appendChunk('stderr', chunk))
      }
    }
    child.once('spawn', () => {
      runtime.logs.append('system', `[started] ${spec.label || runtime.serviceName} (pid ${child.pid})`)
      this.#markSpawned(runtime)
    })
    const settle = (code, signal, error) => {
      if (closed) return
      closed = true
      if (error) runtime.error = error.message || String(error)
      if (runtime.logDecoders) {
        runtime.logDecoders.stdout.flush()
        runtime.logDecoders.stderr.flush()
      }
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
      ...(runtime.launch.kind === 'script' ? { windowsVerbatimArguments: runtime.launch.windowsVerbatimArguments === true } : {}),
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

  /**
   * Pre-spawn compatibility for scripts that cmd.exe/Git Bash cannot run
   * natively because of lone LF / mixed line endings or a UTF-8 BOM. Nothing
   * is executed or retried here: unsupported or name-dependent scripts are
   * rejected before spawning, and existing CRLF scripts stay untouched.
   */
  async #prepareScriptCompatibility(launch) {
    if (launch.kind !== 'script') return { launch, compatCopy: null }
    const batch = launch.scriptExtension === '.bat' || launch.scriptExtension === '.cmd'
    const shell = launch.scriptExtension === '.sh'
    if (!batch && !shell) return { launch, compatCopy: null }
    // Only Windows batch is normalized in all cases; shell conversion is
    // limited to the verified Windows Git Bash route.
    if (shell && this.platform !== 'win32') return { launch, compatCopy: null }
    const target = batch ? 'crlf' : 'lf'
    let bytes
    try {
      bytes = await fs.readFile(launch.scriptPath)
    } catch (error) {
      throw new ServiceDeckError('LAUNCH_PATH_REJECTED', `The script could not be read for compatibility inspection (${error?.code || 'read failed'}).`, { status: 409 })
    }
    const analysis = analyzeScriptCompatibility(bytes, { target })
    if (!analysis.needsCompatibility) return { launch, compatCopy: null }
    if (analysis.unsupported) {
      const reason = analysis.unsupported === 'utf16-bom'
        ? 'UTF-16 byte-order marks are not supported'
        : 'binary NUL bytes are not supported'
      const guidance = batch
        ? 'Save it as UTF-8 or GBK text with CRLF line endings and no UTF-8 BOM.'
        : 'Save it as UTF-8 text with LF line endings and no UTF-8 BOM.'
      throw new ServiceDeckError(
        'SCRIPT_FORMAT_UNSUPPORTED',
        `The script cannot use startup format compatibility because ${reason}. ${guidance}`,
        { status: 409, details: { reason: analysis.unsupported } },
      )
    }
    if (batch) {
      const dependency = batchScriptNameDependency(bytes)
      if (dependency.dependent) {
        throw new ServiceDeckError(
          'SCRIPT_COMPAT_NAME_DEPENDENT',
          `The script needs a temporary compatibility copy, but it references ${dependency.token}, which depends on the original script full path/filename. Use %~dp0 for the script folder, or save the script with CRLF line endings and no UTF-8 BOM.`,
          { status: 409, details: { reason: 'name-dependent', token: dependency.token } },
        )
      }
    }
    const copyPath = await createScriptCompatibilityCopy(launch.scriptPath, analysis.normalized, launch.scriptExtension)
    const prepared = batch
      ? { ...launch, env: { SERVICE_DECK_SCRIPT: copyPath } }
      : { ...launch, args: ['--', copyPath], env: {} }
    return { launch: prepared, compatCopy: copyPath }
  }

  async #startUnlocked(scopeId, service, compatCopy = null) {
    if (!service?.launch) throw new ServiceDeckError('SERVICE_INVALID', 'Service launch information is unavailable.')
    const key = this.#key(scopeId, service.id)
    const previousRuntime = this.runtimes.get(key)
    if (previousRuntime && activeStatus(previousRuntime.status)) {
      throw new ServiceDeckError('SERVICE_ALREADY_RUNNING', 'The service is already running.', { status: 409 })
    }

    const hasToolOptions = (env) => Object.keys(env ?? {}).some((key) => key.toLowerCase() === 'java_tool_options')
    const mavenToolNotice = service.launch.kind === 'maven'
      && (hasToolOptions(service.launch.env) || hasToolOptions(this.env))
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
        ...(service.script ? { script: { ...service.script } } : {}),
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
      logs: new BoundedLogStore({
        ...this.logOptions,
        ...(mavenToolNotice
          ? { ignoreLinePrefixes: ['Picked up JAVA_TOOL_OPTIONS: '] }
          : {}),
      }),
      logEpoch: this.nextLogEpoch++,
      done: makeDeferred(),
      javaDirectory: null,
      compatCopy,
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
    if (compatCopy) {
      const copyName = path.basename(compatCopy)
      const folderVariable = service.launch.scriptExtension === '.sh' ? 'dirname "$0"' : '%~dp0'
      runtime.logs.append('system', `[compat] normalized line endings/UTF-8 BOM into temporary same-folder copy ${copyName}; ${folderVariable} still names the original script folder, while the script basename may differ.`)
    }
    await this.#spawnRuntimeProcess(runtime, service.launch, 'run')
    return this.#publicState(runtime)
  }

  async start(scopeId, service, workspaceRoot) {
    return this.#runLocked(this.#key(scopeId, service.id), async () => {
      const launch = await this.#validatedLaunch(workspaceRoot, service.launch)
      const prepared = await this.#prepareScriptCompatibility(launch)
      try {
        return await this.#startUnlocked(scopeId, { ...service, launch: prepared.launch }, prepared.compatCopy)
      } catch (error) {
        const runtime = this.runtimes.get(this.#key(scopeId, service.id))
        if (prepared.compatCopy && !(runtime && !runtime.finalized && runtime.compatCopy === prepared.compatCopy)) {
          await removeScriptCompatibilityCopy(prepared.compatCopy)
        }
        throw error
      }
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
      const prepared = await this.#prepareScriptCompatibility(launch)
      try {
        await this.#stopUnlocked(this.runtimes.get(key))
        const afterStop = this.runtimes.get(key)
        if (afterStop && activeStatus(afterStop.status)) {
          throw new ServiceDeckError(
            'SERVICE_STOP_UNCONFIRMED',
            'The previous process group is still present, so restart was refused.',
            { status: 409 },
          )
        }
        return await this.#startUnlocked(scopeId, { ...service, launch: prepared.launch }, prepared.compatCopy)
      } catch (error) {
        const runtime = this.runtimes.get(key)
        if (prepared.compatCopy && !(runtime && !runtime.finalized && runtime.compatCopy === prepared.compatCopy)) {
          await removeScriptCompatibilityCopy(prepared.compatCopy)
        }
        throw error
      }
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
    runtime.logDecoders?.stdout.reset()
    runtime.logDecoders?.stderr.reset()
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
      if (runtime.pgid) {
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
      // Best effort for an abrupt Host exit; normal stop/dispose awaits close
      // and removes the same-folder compatibility copy reliably.
      if (runtime.compatCopy && removeScriptCompatibilityCopySync(runtime.compatCopy)) runtime.compatCopy = null
    }
  }
}

export const __processInternals = { activeStatus, waitForDeferred }
