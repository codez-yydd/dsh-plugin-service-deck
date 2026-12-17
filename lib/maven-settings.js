import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'
import { findExecutable } from './tooling.js'

export const MAVEN_SETTINGS_FILE = 'maven-settings.json'
export const MAVEN_WORKBENCH_FILE = 'maven-workbench.json'
export const MAVEN_SETTINGS_VERSION = 1
export const MAVEN_WORKBENCH_VERSION = 1
const SETTINGS_FIELDS = ['mavenHome', 'javaHome', 'userSettings']
const MAX_SETTING_LENGTH = 4096

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function emptySettings() {
  return { mavenHome: '', javaHome: '', userSettings: '' }
}

function invalidInput(field, reason, detail = null) {
  return { ok: false, field, reason, detail }
}

function settingsCorrupt(detail) {
  return new ServiceDeckError('MAVEN_SETTINGS_CORRUPT', `The local Maven settings store is invalid: ${detail}`, { status: 500 })
}

function validateStoredSettings(value) {
  if (!isPlainObject(value) || value.version !== MAVEN_SETTINGS_VERSION) throw settingsCorrupt('unexpected root shape or version')
  for (const key of Object.keys(value)) {
    if (!['version', ...SETTINGS_FIELDS].includes(key)) throw settingsCorrupt(`unexpected field ${key}`)
  }
  for (const field of SETTINGS_FIELDS) {
    if (typeof value[field] !== 'string' || value[field].length > MAX_SETTING_LENGTH) throw settingsCorrupt(`${field} is invalid`)
  }
  return value
}

function validateStoredWorkbench(value) {
  if (!isPlainObject(value) || value.version !== MAVEN_WORKBENCH_VERSION || !isPlainObject(value.workspaces)) {
    throw settingsCorrupt('unexpected workbench shape or version')
  }
  for (const workspace of Object.values(value.workspaces)) {
    if (!isPlainObject(workspace)) throw settingsCorrupt('workspace is invalid')
    if (workspace.skipTests !== null && typeof workspace.skipTests !== 'boolean') throw settingsCorrupt('skipTests is invalid')
    if (workspace.selectedRootId !== null && typeof workspace.selectedRootId !== 'string') throw settingsCorrupt('selectedRootId is invalid')
  }
  return value
}

/**
 * Small private JSON store with serialized updates and fsync+rename replacement.
 * `filePath: null` is an in-memory store for unit tests.
 */
class AtomicProfileStore {
  constructor({ directory = null, filePath = null, fileName, empty, validate, fail }) {
    this.directory = directory ? path.resolve(directory) : filePath ? path.dirname(path.resolve(filePath)) : null
    this.filePath = filePath ? path.resolve(filePath) : this.directory ? path.join(this.directory, fileName) : null
    this.fileName = fileName
    this.empty = empty
    this.validate = validate
    this.fail = fail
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
      this.state = this.empty()
      return this.state
    }
    let text
    try {
      text = await fs.readFile(this.filePath, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.state = this.empty()
        return this.state
      }
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw this.fail('not valid JSON')
    }
    this.state = this.validate(parsed)
    return this.state
  }

  mutate(mutator) {
    const operation = this.queue.then(async () => {
      await this.load()
      const before = JSON.stringify(this.state)
      const draft = structuredClone(this.state)
      const result = await mutator(draft)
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
      `.${this.fileName}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`,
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
      // Directory fsync is not available on every platform; rename is already done.
    } finally {
      if (directoryHandle) await directoryHandle.close().catch(() => {})
    }
  }
}

/**
 * Profile-level Maven toolchain paths. They are deliberately not keyed by a
 * workspace or session: DSH profiles persist them across workspaces.
 */
export class MavenSettingsStore {
  constructor({ directory = null, filePath = null } = {}) {
    this.inner = new AtomicProfileStore({
      directory,
      filePath,
      fileName: MAVEN_SETTINGS_FILE,
      empty: () => ({ version: MAVEN_SETTINGS_VERSION, ...emptySettings() }),
      validate: validateStoredSettings,
      fail: settingsCorrupt,
    })
  }

  async read() {
    const state = await this.inner.load()
    const { version: _version, ...settings } = state
    return { ...settings }
  }

  async save(settings) {
    return this.inner.mutate((draft) => {
      for (const field of SETTINGS_FIELDS) draft[field] = settings[field]
      return { ...settings }
    })
  }
}

/**
 * Workspace-scoped workbench choices (selected root and the skip-tests switch).
 * Null values mean "use the product default": first scanned root, skip tests on.
 */
export class MavenWorkbenchStore {
  constructor({ directory = null, filePath = null } = {}) {
    this.inner = new AtomicProfileStore({
      directory,
      filePath,
      fileName: MAVEN_WORKBENCH_FILE,
      empty: () => ({ version: MAVEN_WORKBENCH_VERSION, workspaces: {} }),
      validate: validateStoredWorkbench,
      fail: settingsCorrupt,
    })
  }

  async read(workspaceId) {
    const state = await this.inner.load()
    const workspace = state.workspaces[workspaceId]
    return {
      skipTests: typeof workspace?.skipTests === 'boolean' ? workspace.skipTests : null,
      selectedRootId: typeof workspace?.selectedRootId === 'string' ? workspace.selectedRootId : null,
    }
  }

  async save(workspaceId, preferences) {
    return this.inner.mutate((draft) => {
      draft.workspaces[workspaceId] = {
        skipTests: preferences.skipTests,
        selectedRootId: preferences.selectedRootId,
      }
      return { ...draft.workspaces[workspaceId] }
    })
  }
}

function pathApiFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

function isNativeExecutablePath(file, platform) {
  if (platform !== 'win32') return true
  const extension = path.win32.extname(file).toLowerCase()
  return extension === '.exe' || extension === '.com'
}

async function statFile(file) {
  try {
    const info = await fs.stat(file)
    return info.isFile() ? info : null
  } catch {
    return null
  }
}

async function statDirectory(directory) {
  try {
    const info = await fs.stat(directory)
    return info.isDirectory() ? info : null
  } catch {
    return null
  }
}

async function findClassworldsJar(home) {
  let names
  try {
    names = await fs.readdir(path.join(home, 'boot'))
  } catch {
    return { ok: false, detail: 'missing-boot-directory' }
  }
  const candidates = names
    .filter((name) => /^plexus-classworlds-.*\.jar$/i.test(name))
    .sort((a, b) => a.localeCompare(b))
  for (const name of candidates) {
    const file = path.join(home, 'boot', name)
    if (await statFile(file)) return { ok: true, file }
  }
  return { ok: false, detail: 'missing-classworlds-jar' }
}

/**
 * A manual Maven directory is accepted only as a distribution layout. It is
 * never treated as an arbitrary command. The Windows route is explicit
 * classworlds startup and never executes bin/mvn.cmd through a shell.
 */
async function inspectMavenHome(value, { platform, requireMvnCmd = true }) {
  const directory = path.resolve(value)
  if (!(await statDirectory(directory))) return { ok: false, reason: 'invalid-maven-home', detail: 'not-directory' }
  let home
  try {
    home = await fs.realpath(directory)
  } catch {
    return { ok: false, reason: 'invalid-maven-home', detail: 'unresolvable-directory' }
  }
  if (!(await statDirectory(home))) return { ok: false, reason: 'invalid-maven-home', detail: 'not-directory' }
  const bin = path.join(home, 'bin')
  const m2Conf = path.join(bin, 'm2.conf')
  if (!(await statFile(m2Conf))) return { ok: false, reason: 'invalid-maven-home', detail: 'missing-m2-conf' }
  const jar = await findClassworldsJar(home)
  if (!jar.ok) return { ok: false, reason: 'invalid-maven-home', detail: jar.detail }
  if (platform === 'win32') {
    const mvnCmd = path.join(bin, 'mvn.cmd')
    if (requireMvnCmd && !(await statFile(mvnCmd))) {
      return { ok: false, reason: 'invalid-maven-home', detail: 'missing-mvn-cmd' }
    }
    return { ok: true, route: 'classworlds', mavenHome: home, mvnPath: mvnCmd, m2Conf, classworldsJar: jar.file }
  }
  const mvn = path.join(bin, 'mvn')
  if (!(await statFile(mvn))) return { ok: false, reason: 'invalid-maven-home', detail: 'missing-mvn-script' }
  try {
    await fs.access(mvn, fsConstants.X_OK)
  } catch {
    return { ok: false, reason: 'invalid-maven-home', detail: 'mvn-script-not-executable' }
  }
  return { ok: true, route: 'direct', mavenHome: home, mvnPath: mvn, m2Conf, classworldsJar: jar.file }
}

async function inspectJavaHome(value, { platform, requireJavac = true }) {
  const directory = path.resolve(value)
  if (!(await statDirectory(directory))) return { ok: false, reason: 'invalid-java-home', detail: 'not-directory' }
  let home
  try {
    home = await fs.realpath(directory)
  } catch {
    return { ok: false, reason: 'invalid-java-home', detail: 'unresolvable-directory' }
  }
  const bin = path.join(home, 'bin')
  const javaName = platform === 'win32' ? 'java.exe' : 'java'
  const javacName = platform === 'win32' ? 'javac.exe' : 'javac'
  const javaPath = path.join(bin, javaName)
  if (!(await statFile(javaPath))) return { ok: false, reason: 'invalid-java-home', detail: 'missing-java' }
  const javacPath = path.join(bin, javacName)
  if (requireJavac && !(await statFile(javacPath))) return { ok: false, reason: 'invalid-java-home', detail: 'missing-javac' }
  return { ok: true, javaHome: home, javaPath, javacPath }
}

async function inspectUserSettingsFile(value, { platform }) {
  if (pathApiFor(platform).extname(value).toLowerCase() !== '.xml') {
    return { ok: false, reason: 'invalid-user-settings', detail: 'not-xml' }
  }
  if (!(await statFile(value))) return { ok: false, reason: 'invalid-user-settings', detail: 'not-file' }
  let real
  try {
    real = await fs.realpath(value)
  } catch {
    return { ok: false, reason: 'invalid-user-settings', detail: 'unresolvable-file' }
  }
  if (!(await statFile(real))) return { ok: false, reason: 'invalid-user-settings', detail: 'not-file' }
  return { ok: true, realPath: real }
}

function normalizePathInput(raw, field, platform) {
  if (typeof raw !== 'string') return invalidInput(field, 'not-string')
  if (raw.length > MAX_SETTING_LENGTH) return invalidInput(field, 'too-long')
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: '' }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return invalidInput(field, 'control-character')
  if (!pathApiFor(platform).isAbsolute(trimmed)) return invalidInput(field, 'not-absolute')
  return { ok: true, value: path.resolve(trimmed) }
}

/**
 * Validate all three manually configured fields without touching PATH. Empty
 * fields are valid and mean standard defaults. Settings XML is only stat'ed;
 * its content is never read by the plugin.
 */
async function validateConfiguredFields(input, { platform, allowMissing = false }) {
  if (!isPlainObject(input)) return invalidInput('settings', 'not-object')
  for (const key of Object.keys(input)) {
    if (!SETTINGS_FIELDS.includes(key)) return invalidInput('settings', 'unexpected-field')
  }
  const settings = emptySettings()
  for (const field of SETTINGS_FIELDS) {
    const raw = input[field]
    // Internal callers use `{}` (or a normalized store object) for "standard
    // defaults". Only the save action requires all three fields explicitly.
    if (allowMissing && (raw === undefined || raw === null)) {
      settings[field] = ''
      continue
    }
    const normalized = normalizePathInput(raw, field, platform)
    if (!normalized.ok) return normalized
    settings[field] = normalized.value
  }
  const inspected = {}
  if (settings.mavenHome) {
    const result = await inspectMavenHome(settings.mavenHome, { platform })
    if (!result.ok) return invalidInput('mavenHome', result.reason, result.detail)
    inspected.maven = result
  }
  if (settings.javaHome) {
    const result = await inspectJavaHome(settings.javaHome, { platform, requireJavac: true })
    if (!result.ok) return invalidInput('javaHome', result.reason, result.detail)
    inspected.java = result
  }
  if (settings.userSettings) {
    const result = await inspectUserSettingsFile(settings.userSettings, { platform })
    if (!result.ok) return invalidInput('userSettings', result.reason, result.detail)
    inspected.userSettings = result
  }
  return { ok: true, settings, inspected }
}

export function mavenSettingsErrorMessage(field, reason, detail = null) {
  const labels = { mavenHome: 'Maven 安装目录', javaHome: 'JDK / JAVA_HOME', userSettings: 'Maven user settings.xml' }
  const label = labels[field] ?? 'Maven 设置'
  const reasons = {
    'not-string': '字段必须是字符串。',
    'too-long': '路径过长。',
    'control-character': '路径包含不允许的控制字符。',
    'not-absolute': '请填写绝对路径，或留空使用默认值。',
    'invalid-maven-home': '不是有效的 Maven 安装目录（需要 bin/m2.conf、boot/plexus-classworlds-*.jar，以及 Windows bin/mvn.cmd 或 Unix bin/mvn）。',
    'invalid-java-home': '不是有效的 JDK 目录（需要 bin/java 与 bin/javac）。',
    'invalid-user-settings': '不是可读取的 .xml 文件路径。',
    'not-object': 'Maven 设置格式无效。',
    'unexpected-field': 'Maven 设置包含不支持的字段。',
  }
  return `${label}：${reasons[reason] ?? '配置无效。'}${detail && field === 'mavenHome' ? `（${detail}）` : ''}`
}

export async function validateMavenSettingsInput(input, options = {}) {
  const platform = options.platform ?? process.platform
  const result = await validateConfiguredFields(input, { platform })
  if (!result.ok) {
    return { ok: false, field: result.field, reason: result.reason, detail: result.detail ?? null, message: mavenSettingsErrorMessage(result.field, result.reason, result.detail) }
  }
  return result
}

function failToolchain(fields) {
  return {
    ok: false,
    reason: fields.reason ?? 'unavailable',
    missingTools: fields.missingTools ?? [],
    field: fields.field ?? null,
    message: fields.message ?? 'Maven toolchain is unavailable.',
    mavenSource: fields.mavenSource ?? 'path',
    javaSource: fields.javaSource ?? 'path',
    mavenHome: fields.mavenHome ?? null,
    mvnPath: fields.mvnPath ?? null,
    route: fields.route ?? null,
    javaPath: null,
    javaHome: fields.javaHome ?? null,
    userSettings: fields.userSettings ?? null,
    env: {},
  }
}

function mavenHomeFromExecutable(file) {
  const directory = path.dirname(file)
  if (path.basename(directory).toLowerCase() === 'bin') return path.dirname(directory)
  return directory
}

/**
 * Resolve the effective Maven toolchain for both run and package plans from
 * the same profile settings. All manual paths are re-validated here, so a file
 * removed after saving makes both actions unavailable with a real reason.
 */
export async function inspectMavenToolchain(settings = emptySettings(), options = {}) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const raw = isPlainObject(settings) ? settings : {}
  const rawMavenHome = typeof raw.mavenHome === 'string' ? raw.mavenHome.trim() : ''
  const rawJavaHome = typeof raw.javaHome === 'string' ? raw.javaHome.trim() : ''
  const rawUserSettings = typeof raw.userSettings === 'string' ? raw.userSettings.trim() : ''
  const mavenSource = rawMavenHome ? 'configured' : 'path'
  const configuredJava = rawJavaHome ? true : false
  const envJavaHome = typeof env.JAVA_HOME === 'string' ? env.JAVA_HOME.trim() : ''

  const validated = await validateConfiguredFields(settings, { platform, allowMissing: true })
  if (!validated.ok) {
    return failToolchain({
      reason: validated.reason,
      field: validated.field,
      message: mavenSettingsErrorMessage(validated.field, validated.reason, validated.detail),
      mavenSource,
      javaSource: configuredJava ? 'configured' : envJavaHome ? 'env' : 'path',
      mavenHome: rawMavenHome || null,
      javaHome: rawJavaHome || null,
      userSettings: rawUserSettings || null,
    })
  }
  const normalized = validated.settings
  const inspected = validated.inspected
  const findOptions = { platform, env, envPath: options.envPath, cwd: options.cwd }

  let mavenInfo = null
  let mavenFailure = null
  if (inspected.maven) {
    mavenInfo = { ...inspected.maven, mvnSource: 'configured' }
  } else {
    const mvnPath = await findExecutable('mvn', findOptions)
    if (!mvnPath) {
      mavenFailure = { reason: 'missing-tool', missing: 'mvn', message: '未找到 mvn；请配置 Maven 安装目录或检查 PATH。' }
    } else if (platform === 'win32' && !isNativeExecutablePath(mvnPath, platform)) {
      const derivedHome = path.win32.dirname(path.win32.dirname(mvnPath))
      const homeResult = await inspectMavenHome(derivedHome, { platform })
      if (!homeResult.ok) {
        mavenFailure = {
          reason: 'unsupported-maven-launcher',
          missingTools: [],
          message: '找到 Maven 启动器，但安装结构不受支持；请设置有效的 Maven 安装目录（bin/mvn.cmd、bin/m2.conf、boot/plexus-classworlds-*.jar）。',
        }
      } else {
        mavenInfo = { ...homeResult, mvnPath, mvnSource: 'path' }
      }
    } else {
      const home = mavenHomeFromExecutable(mvnPath)
      mavenInfo = { route: 'direct', mavenHome: home, mvnPath, mvnSource: 'path' }
    }
  }

  let javaInfo = null
  let javaFailure = null
  if (inspected.java) {
    javaInfo = { javaHome: inspected.java.javaHome, javaPath: inspected.java.javaPath, javacPath: inspected.java.javacPath, source: 'configured' }
  } else if (envJavaHome) {
    const envResult = await inspectJavaHome(envJavaHome, { platform, requireJavac: false })
    if (envResult.ok) {
      javaInfo = { javaHome: envResult.javaHome, javaPath: envResult.javaPath, javacPath: envResult.javacPath, source: 'env' }
    }
  }
  if (!javaInfo) {
    const javaPath = await findExecutable('java', findOptions)
    if (!javaPath) {
      javaFailure = { reason: 'missing-tool', missing: 'java', message: '未找到 java；请配置 JDK/JAVA_HOME 或检查 PATH。' }
    } else if (platform === 'win32' && !isNativeExecutablePath(javaPath, platform)) {
      javaFailure = { reason: 'unsupported-java', message: '找到的 java 不是 Windows 可直接执行的 .exe 文件。' }
    } else {
      javaInfo = { javaHome: null, javaPath, source: 'path' }
    }
  }

  const missingTools = []
  if (mavenFailure?.reason === 'missing-tool') missingTools.push('mvn')
  if (javaFailure?.reason === 'missing-tool') missingTools.push('java')
  const displayBase = {
    mavenSource,
    javaSource: javaInfo?.source ?? (configuredJava ? 'configured' : envJavaHome ? 'env' : 'path'),
    mavenHome: mavenInfo?.mavenHome ?? (rawMavenHome || null),
    mvnPath: mavenInfo?.mvnPath ?? null,
    route: mavenInfo?.route ?? null,
    javaHome: javaInfo?.javaHome ?? (rawJavaHome || null),
    userSettings: normalized.userSettings || null,
  }
  if (mavenFailure?.reason === 'unsupported-maven-launcher' || javaFailure?.reason === 'unsupported-java') {
    const failure = mavenFailure?.reason === 'unsupported-maven-launcher' ? mavenFailure : javaFailure
    return failToolchain({ ...displayBase, reason: failure.reason, missingTools, message: failure.message })
  }
  if (missingTools.length > 0) {
    return failToolchain({
      ...displayBase,
      reason: 'missing-tool',
      missingTools,
      message: [mavenFailure?.message, javaFailure?.message].filter(Boolean).join(' '),
    })
  }
  if (!mavenInfo || !javaInfo) {
    return failToolchain({ ...displayBase, reason: 'unavailable', message: 'Maven toolchain is unavailable.' })
  }
  const userSettings = inspected.userSettings?.realPath ?? null
  const envOverrides = javaInfo.source === 'configured'
    ? { JAVA_HOME: javaInfo.javaHome }
    : {}
  return {
    ok: true,
    reason: null,
    missingTools: [],
    field: null,
    message: null,
    mavenSource,
    javaSource: javaInfo.source,
    mavenHome: mavenInfo.mavenHome,
    mvnPath: mavenInfo.mvnPath,
    route: mavenInfo.route,
    classworldsJar: mavenInfo.classworldsJar ?? null,
    m2Conf: mavenInfo.m2Conf ?? null,
    javaPath: javaInfo.javaPath,
    javaHome: javaInfo.javaHome,
    userSettings,
    env: envOverrides,
  }
}

export function mavenDisplayPrefix(settings) {
  const value = settings && typeof settings.userSettings === 'string' ? settings.userSettings.trim() : ''
  return value ? ['-s', value] : []
}

export const MAVEN_UTF8_OPTION = '-Dfile.encoding=UTF-8'

function mentionsEncodingOption(value) {
  return typeof value === 'string' && /(?:^|[\s'"=])-D(?:file|stdout|stderr)\.encoding=/i.test(value)
}

function hasExplicitEncodingOption(args) {
  return Array.isArray(args) && args.some((arg) => mentionsEncodingOption(arg))
}

function envKeyFor(env, name, platform) {
  if (!env || typeof env !== 'object') return null
  if (platform !== 'win32') return Object.prototype.hasOwnProperty.call(env, name) ? name : null
  return Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase()) ?? null
}

function appendMavenOptsEncoding(env, parentEnv, platform) {
  const key = envKeyFor(parentEnv, 'MAVEN_OPTS', platform)
  const existing = key && typeof parentEnv[key] === 'string' ? parentEnv[key].trim() : ''
  if (mentionsEncodingOption(existing)) return env
  return { ...env, [key ?? 'MAVEN_OPTS']: `${existing} ${MAVEN_UTF8_OPTION}`.trim() }
}

/**
 * Spring Boot's Maven plugin forks a child JVM and command-line
 * -Dspring-boot.run.jvmArguments would replace a POM's own <jvmArguments>.
 * Scope the default encoding through the child environment instead; an
 * explicit encoding in the POM/run profile stays on the fork command line
 * and takes precedence over this fixed default.
 */
function withSpringBootForkEncoding(launch, service, options, explicitEncoding) {
  const env = { ...(launch.env ?? {}) }
  if (service?.group !== 'spring-boot-maven' || explicitEncoding) return { ...launch, env }
  const platform = options.platform ?? process.platform
  const parentEnv = options.env ?? process.env
  const parentKey = envKeyFor(parentEnv, 'JAVA_TOOL_OPTIONS', platform)
  const launchKey = envKeyFor(env, 'JAVA_TOOL_OPTIONS', platform)
  const existing = launchKey
    ? env[launchKey]
    : (parentKey && typeof parentEnv[parentKey] === 'string' ? parentEnv[parentKey] : '')
  if (mentionsEncodingOption(existing)) return { ...launch, env }
  const key = parentKey ?? launchKey ?? 'JAVA_TOOL_OPTIONS'
  if (launchKey && launchKey !== key) delete env[launchKey]
  return {
    ...launch,
    env: { ...env, [key]: `${String(existing ?? '').trim()} ${MAVEN_UTF8_OPTION}`.trim() },
  }
}

export function publicMavenContext(settings, toolchain) {
  const normalized = isPlainObject(settings) ? settings : {}
  const safeSettings = {
    mavenHome: typeof normalized.mavenHome === 'string' ? normalized.mavenHome : '',
    javaHome: typeof normalized.javaHome === 'string' ? normalized.javaHome : '',
    userSettings: typeof normalized.userSettings === 'string' ? normalized.userSettings : '',
  }
  return {
    settings: safeSettings,
    resolved: {
      ok: Boolean(toolchain?.ok),
      reason: toolchain?.reason ?? null,
      missingTools: [...(toolchain?.missingTools ?? [])],
      field: toolchain?.field ?? null,
      message: toolchain?.message ?? null,
      mavenSource: toolchain?.mavenSource ?? (safeSettings.mavenHome ? 'configured' : 'path'),
      mavenHome: toolchain?.mavenHome ?? null,
      mvnPath: toolchain?.mvnPath ?? null,
      route: toolchain?.route ?? null,
      javaSource: toolchain?.javaSource ?? (safeSettings.javaHome ? 'configured' : 'path'),
      javaHome: toolchain?.javaHome ?? null,
      userSettings: toolchain?.userSettings ?? null,
    },
  }
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

async function isDirectory(directory) {
  try {
    return (await fs.stat(directory)).isDirectory()
  } catch {
    return false
  }
}

function pomRelativeFromArgs(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '-f' || arg === '--file') {
      const next = args[index + 1]
      if (typeof next === 'string' && next && !next.startsWith('-') && !path.isAbsolute(next)) return next
    }
  }
  return null
}

async function findMavenBaseDirectory(cwd, plan, workspaceRoot) {
  const explicit = plan.reactorPomRelative || plan.pomRelative || pomRelativeFromArgs(plan.args ?? []) || 'pom.xml'
  const pom = path.resolve(cwd, explicit)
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

/**
 * Build the concrete, shell-free invocation for a Maven plan. `planArgs` are
 * the logical goal arguments (no user settings flag); the configured user
 * settings.xml is prepended exactly once as `-s <file>`.
 */
export async function buildMavenInvocation(toolchain, planArgs = [], options = {}) {
  if (!toolchain?.ok) {
    return { ok: false, reason: toolchain?.reason ?? 'unavailable', missingTools: [...(toolchain?.missingTools ?? [])] }
  }
  const prefix = toolchain.userSettings ? ['-s', toolchain.userSettings] : []
  const args = [...prefix, ...planArgs]
  const env = { ...(toolchain.env ?? {}) }
  if (toolchain.route === 'classworlds') {
    const cwd = options.cwd ?? options.workspaceRoot
    const baseDirectory = await findMavenBaseDirectory(cwd, { args: planArgs }, options.workspaceRoot ?? cwd)
    return {
      ok: true,
      via: 'maven-classworlds',
      route: toolchain.route,
      mavenHome: toolchain.mavenHome,
      classworldsJar: toolchain.classworldsJar,
      m2Conf: toolchain.m2Conf,
      javaPath: toolchain.javaPath,
      mvnPath: toolchain.mvnPath,
      javaSource: toolchain.javaSource,
      mavenSource: toolchain.mavenSource,
      userSettings: toolchain.userSettings,
      executable: toolchain.javaPath,
      args: [
        '-classpath', toolchain.classworldsJar,
        `-Dclassworlds.conf=${toolchain.m2Conf}`,
        `-Dmaven.home=${toolchain.mavenHome}`,
        `-Dmaven.multiModuleProjectDirectory=${baseDirectory}`,
        MAVEN_UTF8_OPTION,
        'org.codehaus.plexus.classworlds.launcher.Launcher',
        ...args,
      ],
      env,
    }
  }
  const directEnv = appendMavenOptsEncoding(env, options.env ?? process.env, options.platform ?? process.platform)
  return {
    ok: true,
    via: 'mvn',
    route: toolchain.route,
    mavenHome: toolchain.mavenHome,
    classworldsJar: toolchain.classworldsJar,
    m2Conf: toolchain.m2Conf,
    javaPath: toolchain.javaPath,
    mvnPath: toolchain.mvnPath,
    javaSource: toolchain.javaSource,
    mavenSource: toolchain.mavenSource,
    userSettings: toolchain.userSettings,
    executable: toolchain.mvnPath,
    args,
    env: directEnv,
  }
}

/**
 * Apply the same profile toolchain to a Maven-based service launch plan
 * (spring-boot:run, exec:java or a Maven pack). Existing POSIX project wrapper
 * launches are preserved only while no Maven/JDK/settings override is set.
 */
export async function resolveMavenRunLaunch(service, settings, options = {}) {
  const launch = service?.launch
  if (!launch || launch.kind !== 'spawn') return { ok: false, reason: 'unsupported-plan', missingTools: [], field: null }
  const platform = options.platform ?? process.platform
  const custom = Boolean(settings && (String(settings.mavenHome ?? '').trim() || String(settings.javaHome ?? '').trim() || String(settings.userSettings ?? '').trim()))
  const wrapperPreserved = platform !== 'win32'
    && launch.executable !== 'mvn'
    && (path.isAbsolute(launch.executable) || launch.executable.includes('/') || launch.executable.includes('\\'))
  if (wrapperPreserved && !custom) {
    const explicitEncoding = hasExplicitEncodingOption(launch.args)
    return { ok: true, launch: withSpringBootForkEncoding(launch, service, options, explicitEncoding), preservedWrapper: true }
  }
  const workspaceRoot = options.workspaceRoot
  const cwd = launch.cwd ?? workspaceRoot
  const toolchain = await inspectMavenToolchain(settings, {
    platform,
    env: options.env,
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
      message: toolchain.message,
    }
  }
  const planArgs = Array.isArray(launch.args) ? launch.args : []
  const explicitEncoding = hasExplicitEncodingOption(planArgs)
  const invocation = await buildMavenInvocation(toolchain, planArgs, {
    cwd,
    workspaceRoot,
    env: options.env ?? process.env,
    platform,
  })
  if (!invocation.ok) return { ok: false, reason: invocation.reason, missingTools: invocation.missingTools, field: null }
  const resolvedLaunch = withSpringBootForkEncoding({
    ...launch,
    kind: 'maven',
    executable: invocation.executable,
    args: invocation.args,
    env: { ...(launch.env ?? {}), ...(invocation.env ?? {}) },
    mavenRuntime: {
      via: invocation.via,
      route: invocation.route,
      mavenHome: invocation.mavenHome,
      classworldsJar: invocation.classworldsJar,
      m2Conf: invocation.m2Conf,
      javaPath: invocation.javaPath,
      mvnPath: invocation.mvnPath,
      javaSource: invocation.javaSource,
      mavenSource: invocation.mavenSource,
      userSettings: invocation.userSettings,
    },
  }, service, options, explicitEncoding)
  return {
    ok: true,
    launch: resolvedLaunch,
  }
}

export const __mavenSettingsInternals = {
  emptySettings,
  validateStoredSettings,
  validateStoredWorkbench,
  inspectMavenHome,
  inspectJavaHome,
  inspectUserSettingsFile,
  findMavenBaseDirectory,
}
