import fs from 'node:fs/promises'
import path from 'node:path'
import { findExecutable } from './tooling.js'
import { buildMavenInvocation, inspectMavenToolchain, mavenDisplayPrefix } from './maven-settings.js'

/**
 * Package plans are built from the same fresh static scan that owns the run
 * launch plan. The browser only ever receives a sanitized preview; executable
 * paths, resolved tool layouts and argv arrays stay on the Host.
 */

function quoteArg(arg) {
  const text = String(arg)
  if (text.length === 0) return "''"
  if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(text)) return text
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

export function formatPackageCommand(executable, args = []) {
  return [executable, ...args].map(quoteArg).join(' ')
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

function baseUnavailablePlan(kind, reason) {
  return {
    key: null,
    kind: kind ?? null,
    tool: null,
    supported: false,
    available: false,
    reason,
    missingTools: [],
    command: null,
    cwd: null,
    args: [],
    expectedOutput: null,
  }
}

export function unsupportedPackagePlan(kind, reason) {
  return baseUnavailablePlan(kind, reason)
}

export function nodePackagePlan({ cwd, projectRoot, packageManager, buildScript, buildScriptName = 'build' }) {
  const scriptName = typeof buildScriptName === 'string' && buildScriptName ? buildScriptName : 'build'
  const base = {
    key: `node:${projectRoot}:build`,
    kind: 'node',
    cwd,
    projectRoot,
    packageManager,
    script: scriptName,
    expectedOutput: { path: null, kind: 'unknown', reason: 'node-build-script' },
  }
  if (typeof buildScript !== 'string' || buildScript.trim().length === 0) {
    return { ...base, supported: false, available: false, reason: 'no-build-script', missingTools: [], tool: null, command: null, args: [] }
  }
  if (packageManager !== 'npm' && packageManager !== 'pnpm') {
    return { ...base, supported: false, available: false, reason: 'unsupported-package-manager', missingTools: [], tool: null, command: null, args: [] }
  }
  const args = ['run', scriptName]
  return {
    ...base,
    tool: packageManager,
    supported: true,
    available: true,
    reason: null,
    missingTools: [],
    command: formatPackageCommand(packageManager, args),
    args,
  }
}

/**
 * Logical Node run plan built from a scanned package.json script. It shares
 * the same package-manager resolution as packaging; only the declared script
 * name is accepted, never an arbitrary command or shell string.
 */
export function nodeRunPlan({ cwd, projectRoot, packageManager, script }) {
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(packageManager)
    || typeof script !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(script)) {
    return null
  }
  const args = ['run', script]
  return {
    key: `node:${projectRoot}:run:${script}`,
    kind: 'node',
    tool: packageManager,
    packageManager,
    script,
    cwd,
    projectRoot,
    supported: true,
    available: true,
    reason: null,
    missingTools: [],
    command: formatPackageCommand(packageManager, args),
    args,
  }
}

export function mavenPackagePlan({
  cwd,
  projectRoot,
  pomRelative,
  moduleRelative,
  reactorPomRelative = null,
  reactorModuleRelative = null,
  expectedOutputPath,
  displayPrefixArgs = [],
  mavenScopePomRelative = null,
}) {
  const reactor = Boolean(reactorPomRelative && reactorModuleRelative)
  const args = reactor
    ? ['-B', '-f', reactorPomRelative, '-pl', reactorModuleRelative, '-am', 'package']
    : ['-B', '-f', pomRelative, 'package']
  return {
    key: reactor ? `maven:${reactorPomRelative}:${reactorModuleRelative}` : `maven:${pomRelative}:.`,
    kind: 'maven',
    tool: 'mvn',
    supported: true,
    available: true,
    reason: null,
    missingTools: [],
    command: formatPackageCommand('mvn', [...displayPrefixArgs, ...args]),
    cwd,
    projectRoot,
    pomRelative,
    moduleRelative,
    reactorPomRelative: reactor ? reactorPomRelative : null,
    reactorModuleRelative: reactor ? reactorModuleRelative : null,
    mavenScopePomRelative: mavenScopePomRelative || null,
    args,
    expectedOutput: expectedOutputPath
      ? { path: expectedOutputPath, kind: 'expected', reason: 'maven-default' }
      : { path: null, kind: 'unknown', reason: 'maven-unknown' },
  }
}

/**
 * Install an entire scanned Maven root. `-pl` is intentionally absent: the
 * aggregator's own reactor decides the complete module set. Skip-tests is an
 * explicit boolean from the workbench and only this root workflow uses it.
 */
export function mavenRootInstallPlan({
  cwd,
  rootId,
  pomRelative,
  directoryRelative = '.',
  skipTests = false,
  settings = {},
  displayPrefixArgs = mavenDisplayPrefix(settings),
  installable = false,
  aggregatorModules = [],
  staticModulePoms = [],
}) {
  const args = ['-B', '-f', pomRelative, ...(skipTests === true ? ['-DskipTests=true'] : []), 'install']
  return {
    key: `maven-root:${pomRelative}`,
    kind: 'maven-root',
    tool: 'mvn',
    supported: true,
    available: true,
    reason: null,
    missingTools: [],
    command: formatPackageCommand('mvn', [...displayPrefixArgs, ...args]),
    cwd,
    projectRoot: directoryRelative === '.' ? cwd : path.resolve(cwd, directoryRelative),
    pomRelative,
    directoryRelative,
    rootId,
    skipTests: skipTests === true,
    installable: installable === true,
    aggregatorModules: aggregatorModules.map((entry) => ({ pomRelative: entry.pomRelative, modules: [...entry.modules] })),
    staticModulePoms: [...staticModulePoms],
    args,
    expectedOutput: { path: null, kind: 'maven-local-repository', reason: 'maven-local-repository' },
  }
}

export function dotnetPackagePlan({
  cwd,
  projectRoot,
  projectFileRelative,
  targetFramework = null,
  customPublish = false,
}) {
  const args = ['publish', projectFileRelative, '-c', 'Release']
  const framework = typeof targetFramework === 'string' ? targetFramework.trim() : ''
  const canPredict = Boolean(framework) && !customPublish && /^[A-Za-z0-9._-]+$/.test(framework)
  const expectedOutput = canPredict
    ? {
        path: path.posix.join(path.posix.dirname(projectFileRelative), 'bin', 'Release', framework, 'publish'),
        kind: 'expected',
        reason: 'dotnet-default',
      }
    : { path: null, kind: 'unknown', reason: 'dotnet-unknown' }
  return {
    key: `dotnet:${projectFileRelative}:Release`,
    kind: 'dotnet',
    tool: 'dotnet',
    supported: true,
    available: true,
    reason: null,
    missingTools: [],
    command: formatPackageCommand('dotnet', args),
    cwd,
    projectRoot,
    projectFileRelative,
    args,
    expectedOutput,
  }
}

export function publicPackagePlan(plan) {
  if (!plan) return unavailablePublicPackage('unavailable')
  return {
    supported: Boolean(plan.supported),
    available: Boolean(plan.available),
    reason: plan.reason ?? null,
    missingTools: [...(plan.missingTools ?? [])],
    kind: plan.kind ?? null,
    tool: plan.tool ?? null,
    command: plan.command ?? null,
    expectedOutput: plan.expectedOutput
      ? {
          path: plan.expectedOutput.path ?? null,
          kind: plan.expectedOutput.kind ?? 'unknown',
          reason: plan.expectedOutput.reason ?? null,
        }
      : null,
  }
}

export function unavailablePublicPackage(reason) {
  return {
    supported: false,
    available: false,
    reason,
    missingTools: [],
    kind: null,
    tool: null,
    command: null,
    expectedOutput: null,
  }
}

function isNativeExecutable(file, platform) {
  if (platform !== 'win32') return true
  const extension = path.win32.extname(file).toLowerCase()
  return extension === '.exe' || extension === '.com'
}

async function isFile(file) {
  try {
    return (await fs.stat(file)).isFile()
  } catch {
    return false
  }
}

async function isDirectory(directory) {
  try {
    return (await fs.stat(directory)).isDirectory()
  } catch {
    return false
  }
}

async function resolveJava(options) {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const javaHome = env.JAVA_HOME
  if (typeof javaHome === 'string' && javaHome.length > 0) {
    const candidate = platform === 'win32'
      ? path.win32.join(javaHome, 'bin', 'java.exe')
      : path.posix.join(javaHome, 'bin', 'java')
    if (await isFile(candidate)) return candidate
  }
  return findExecutable('java', options)
}

async function findMavenBaseDirectory(cwd, plan, workspaceRoot) {
  const pom = path.resolve(cwd, plan.reactorPomRelative || plan.pomRelative || 'pom.xml')
  let directory
  try {
    directory = await fs.realpath(path.dirname(pom))
  } catch {
    directory = path.dirname(pom)
  }
  const root = path.resolve(workspaceRoot)
  while (isInside(root, directory)) {
    if (await isDirectory(path.join(directory, '.mvn'))) return directory
    if (directory === root) break
    const parent = path.dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return path.resolve(cwd)
}

async function locateClassworldsJar(home) {
  const bootDirectory = path.join(home, 'boot')
  let names
  try {
    names = await fs.readdir(bootDirectory)
  } catch {
    return null
  }
  const jarNames = names
    .filter((name) => /^plexus-classworlds-.*\.jar$/i.test(name))
    .sort()
  if (jarNames.length === 0) return null
  const candidate = path.join(bootDirectory, jarNames[0])
  return await isFile(candidate) ? candidate : null
}

async function resolveMavenOnWindows(mvnPath, plan, options) {
  const findOptions = { ...options }
  const home = path.dirname(path.dirname(mvnPath))
  const m2Conf = path.join(home, 'bin', 'm2.conf')
  if (!(await isFile(m2Conf))) return { ok: false, reason: 'unsupported-launcher', missingTools: [] }
  const jar = await locateClassworldsJar(home)
  if (!jar) return { ok: false, reason: 'unsupported-launcher', missingTools: [] }
  const javaPath = options.javaPath
  if (!javaPath) return { ok: false, reason: 'missing-tool', missingTools: ['java'] }
  const cwd = options.cwd ?? plan.cwd
  const workspaceRoot = options.workspaceRoot ?? cwd
  const baseDirectory = await findMavenBaseDirectory(cwd, plan, workspaceRoot)
  return {
    ok: true,
    via: 'maven-classworlds',
    executable: javaPath,
    args: [
      '-classpath', jar,
      `-Dclassworlds.conf=${m2Conf}`,
      `-Dmaven.home=${home}`,
      `-Dmaven.multiModuleProjectDirectory=${baseDirectory}`,
      'org.codehaus.plexus.classworlds.launcher.Launcher',
      ...(plan.args ?? []),
    ],
  }
}

async function readPackageBinEntry(packageDirectory, commandName) {
  let pkg
  try {
    pkg = JSON.parse(await fs.readFile(path.join(packageDirectory, 'package.json'), 'utf8'))
  } catch {
    return null
  }
  if (!pkg || typeof pkg !== 'object') return null
  const bin = typeof pkg.bin === 'string'
    ? pkg.bin
    : pkg.bin && typeof pkg.bin === 'object' ? pkg.bin[commandName] : null
  if (typeof bin !== 'string' || bin.length === 0 || path.isAbsolute(bin)) return null
  const lexical = path.resolve(packageDirectory, bin)
  if (!isInside(packageDirectory, lexical)) return null
  let realPackage
  let realCandidate
  try {
    [realPackage, realCandidate] = await Promise.all([fs.realpath(packageDirectory), fs.realpath(lexical)])
  } catch {
    return null
  }
  if (!isInside(realPackage, realCandidate) || !(await isFile(realCandidate))) return null
  return realCandidate
}

async function resolveNodeOnWindows(pm, pmPath, nodePath, plan, options) {
  const directory = path.dirname(pmPath)
  if (isNativeExecutable(pmPath, 'win32')) {
    return {
      ok: true, via: 'direct-exe', executable: pmPath, args: [...(plan.args ?? [])],
      toolPath: pmPath, entryPath: pmPath, nodePath: null,
    }
  }
  const localNode = path.join(directory, 'node.exe')
  const nodeExe = (await isFile(localNode)) ? localNode : nodePath
  const packageDirectory = path.join(directory, 'node_modules', pm)
  const fromPackage = await readPackageBinEntry(packageDirectory, pm)
  if (fromPackage) {
    if (isNativeExecutable(fromPackage, 'win32')) {
      return {
        ok: true, via: `${pm}-exe`, executable: fromPackage, args: [...(plan.args ?? [])],
        toolPath: pmPath, entryPath: fromPackage, nodePath: null,
      }
    }
    return {
      ok: true, via: `${pm}-cli`, executable: nodeExe, args: [fromPackage, ...(plan.args ?? [])],
      toolPath: pmPath, entryPath: fromPackage, nodePath: nodeExe,
    }
  }
  const staticFallbacks = {
    npm: ['bin/npm-cli.js'],
    pnpm: ['bin/pnpm.cjs', 'bin/pnpm.js'],
    yarn: ['bin/yarn.js', 'bin/yarn.cjs'],
    bun: ['bin/bun.js'],
  }[pm].map((relative) => path.join(packageDirectory, relative))
  for (const candidate of staticFallbacks) {
    let realCandidate = null
    let realPackage = null
    try {
      [realPackage, realCandidate] = await Promise.all([fs.realpath(packageDirectory), fs.realpath(candidate)])
    } catch {
      realCandidate = null
    }
    if (realCandidate && realPackage && isInside(realPackage, realCandidate) && await isFile(realCandidate)) {
      return {
        ok: true, via: `${pm}-cli`, executable: nodeExe, args: [realCandidate, ...(plan.args ?? [])],
        toolPath: pmPath, entryPath: realCandidate, nodePath: nodeExe,
      }
    }
  }
  const corepack = path.join(directory, 'node_modules', 'corepack', 'dist', `${pm}.js`)
  let realCorepack = null
  let realCorepackRoot = null
  try {
    [realCorepackRoot, realCorepack] = await Promise.all([
      fs.realpath(path.join(directory, 'node_modules', 'corepack')),
      fs.realpath(corepack),
    ])
  } catch {
    realCorepack = null
  }
  if (realCorepack && realCorepackRoot && isInside(realCorepackRoot, realCorepack) && await isFile(realCorepack)) {
    return {
      ok: true, via: `corepack-${pm}`, executable: nodeExe, args: [realCorepack, ...(plan.args ?? [])],
      toolPath: pmPath, entryPath: realCorepack, nodePath: nodeExe,
    }
  }
  return { ok: false, reason: 'unsupported-launcher', missingTools: [] }
}

async function resolveNodeInvocation(plan, options) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const cwd = plan.cwd ?? options.cwd ?? process.cwd()
  const pm = plan.packageManager || plan.tool
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(pm)) {
    return { ok: false, reason: 'unsupported-launcher', missingTools: [] }
  }
  const findOptions = {
    platform,
    env,
    cwd,
    ...(options.envPath === undefined ? {} : { envPath: options.envPath }),
  }
  const pmPath = await findExecutable(pm, findOptions)
  const nativePm = Boolean(pmPath && isNativeExecutable(pmPath, 'win32'))
  // A directly executable bun.exe needs no Node JS runtime. Keep the original
  // npm/pnpm/yarn requirement when a CLI/shim route actually needs Node, and
  // report missing tools for both when neither is installed.
  const needsNode = pm !== 'bun' && !(platform === 'win32' && nativePm)
  const nodePath = needsNode || !pmPath ? await findExecutable('node', findOptions) : null
  const missingTools = []
  if (!pmPath) missingTools.push(pm)
  if (needsNode && !nodePath) missingTools.push('node')
  if (missingTools.length > 0) return { ok: false, reason: 'missing-tool', missingTools }
  if (platform === 'win32' && nativePm) {
    return {
      ok: true, via: 'direct-exe', executable: pmPath, args: [...(plan.args ?? [])],
      toolPath: pmPath, entryPath: pmPath, nodePath: null,
    }
  }
  if (platform !== 'win32') {
    return {
      ok: true, via: pm, executable: pmPath, args: [...(plan.args ?? [])],
      toolPath: pmPath, entryPath: pmPath, nodePath: null,
    }
  }
  if (!nodePath || !isNativeExecutable(nodePath, 'win32')) {
    return { ok: false, reason: 'unsupported-launcher', missingTools: [] }
  }
  return resolveNodeOnWindows(pm, pmPath, nodePath, plan, findOptions)
}

/**
 * Resolve a scanned Node run plan through the same Windows package-manager
 * resolver used by packaging. The returned launch carries verification
 * metadata for the process manager; it never executes a .cmd shim or shell.
 */
export async function resolveNodeRunLaunch(plan, options = {}) {
  if (!plan || plan.kind !== 'node' || plan.supported !== true
    || !Array.isArray(plan.args) || !plan.args.every((arg) => typeof arg === 'string')
    || typeof plan.cwd !== 'string' || !plan.cwd) {
    return { ok: false, reason: 'unsupported-plan', missingTools: [] }
  }
  const resolved = await resolveNodeInvocation(plan, options)
  if (!resolved.ok) {
    return {
      ok: false,
      reason: resolved.reason ?? 'unavailable',
      missingTools: [...(resolved.missingTools ?? [])],
    }
  }
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') {
    return { ok: true, launch: { ...plan.launch, executable: resolved.executable, args: resolved.args } }
  }
  return {
    ok: true,
    launch: {
      kind: 'node',
      executable: resolved.executable,
      args: [...resolved.args],
      cwd: plan.cwd,
      nodeRuntime: {
        packageManager: plan.packageManager || plan.tool,
        script: typeof plan.script === 'string' ? plan.script : plan.args[1],
        planArgs: [...plan.args],
        via: resolved.via,
        toolPath: resolved.toolPath,
        entryPath: resolved.entryPath,
        nodePath: resolved.nodePath ?? null,
      },
    },
  }
}

/**
 * Resolve the exact argv that will execute a package plan without ever
 * invoking a shell. On Windows npm/pnpm shims are mapped to their known local
 * JS entry (through node.exe) or their known local executable; Maven's batch
 * shim is mapped directly to the distribution's Java classworlds launcher.
 */
export async function resolvePackageToolchain(plan, options = {}) {
  if (!plan || plan.supported !== true) {
    return { ok: false, reason: plan?.reason || 'unavailable', missingTools: [] }
  }
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const cwd = options.cwd ?? plan.cwd ?? process.cwd()
  const workspaceRoot = options.workspaceRoot ?? cwd
  const findOptions = {
    platform,
    env,
    cwd,
    ...(options.envPath === undefined ? {} : { envPath: options.envPath }),
  }

  if (plan.kind === 'maven' || plan.kind === 'maven-root') {
    const toolchain = await inspectMavenToolchain(options.mavenSettings ?? {}, {
      platform,
      env,
      envPath: options.envPath,
      cwd,
      workspaceRoot,
    })
    if (!toolchain.ok) {
      return {
        ok: false,
        reason: toolchain.reason,
        missingTools: toolchain.missingTools,
        field: toolchain.field,
      }
    }
    return buildMavenInvocation(toolchain, Array.isArray(plan.args) ? plan.args : [], { cwd, workspaceRoot, env, platform })
  }

  if (plan.kind === 'node') {
    return resolveNodeInvocation(plan, {
      platform,
      env,
      envPath: options.envPath,
      cwd: plan.cwd ?? cwd,
    })
  }

  if (plan.kind === 'dotnet') {
    const dotnetPath = await findExecutable('dotnet', findOptions)
    if (!dotnetPath) return { ok: false, reason: 'missing-tool', missingTools: ['dotnet'] }
    if (!isNativeExecutable(dotnetPath, platform)) {
      return { ok: false, reason: 'unsupported-launcher', missingTools: [] }
    }
    return { ok: true, via: 'dotnet', executable: dotnetPath, args: [...(plan.args ?? [])] }
  }

  return { ok: false, reason: 'unsupported-plan', missingTools: [] }
}

export async function probePackagePlan(plan, options = {}) {
  if (!plan || plan.supported !== true) return plan
  const result = await resolvePackageToolchain(plan, options)
  if (result.ok) {
    plan.available = true
    plan.reason = null
    plan.missingTools = []
  } else {
    plan.available = false
    plan.reason = result.reason || 'unavailable'
    plan.missingTools = [...(result.missingTools ?? [])]
  }
  return plan
}
