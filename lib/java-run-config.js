import { ServiceDeckError } from './errors.js'

export const JAVA_GROUPS = new Set([
  'spring-boot-maven',
  'spring-boot-gradle',
  'java-maven',
  'java-gradle',
  'java',
])

export const GRADLE_JAVA_OPTIONS_PROPERTY = 'dsh.serviceDeck.javaOptions'

const MAX_NAME_LENGTH = 80
const MAX_PROFILES_TEXT = 512
const MAX_PROFILES = 16
const MAX_PROFILE_LENGTH = 64
const MAX_JVM_TEXT = 8192
const MAX_PROGRAM_TEXT = 8192
const MAX_JVM_OPTIONS = 96
const MAX_PROGRAM_ARGS = 128
const MAX_JVM_OPTION_LENGTH = 2048
const MAX_PROGRAM_ARG_LENGTH = 4096
const MAX_ENV_ENTRIES = 64
const MAX_ENV_KEY_LENGTH = 128
const MAX_ENV_VALUE_LENGTH = 4096
const MAX_ENV_TOTAL_BYTES = 16384

const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/

const RESERVED_ENV_NAMES = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'USERNAME', 'LOGNAME', 'USER',
  'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'PWD', 'OLDPWD', 'IFS', 'ENV', 'BASH_ENV',
  'SHELLOPTS', 'PS4', 'PROMPT_COMMAND',
  'JAVA_HOME', 'JRE_HOME', 'JDK_HOME', 'JAVA_OPTS', 'JAVA_TOOL_OPTIONS',
  'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS', 'CLASSPATH',
  'MAVEN_HOME', 'M2_HOME', 'MAVEN_OPTS', 'MAVEN_CONFIG', 'MAVEN_ARGS',
  'GRADLE_HOME', 'GRADLE_OPTS', 'GRADLE_USER_HOME', 'GRADLE_ARGS',
  'NODE_OPTIONS', 'NODE_PATH', 'NODE_DISABLE_COLORS',
  'SYSTEMROOT', 'WINDIR', 'COMSPEC',
  'LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT',
  'DYLD_LIBRARY_PATH', 'DYLD_FALLBACK_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES',
  'FORCE_COLOR', 'NO_COLOR', 'CLICOLOR', 'CLICOLOR_FORCE',
])

const RESERVED_ENV_PREFIXES = [
  'DSH_', 'DYLD_', 'LD_', 'JAVA_', 'JDK_', 'MAVEN_', 'M2_', 'GRADLE_',
  'NODE_', 'NPM_CONFIG_', 'NPM_', 'PNPM_', 'YARN_',
]

const PROTECTED_ENV_KEYS = new Set(['__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE'])

const BARE_ENV_FLAGS = new Set(['-ea', '-da', '-esa', '-dsa', '-server'])

const ALLOWED_JVM_PATTERNS = [
  /^-X(?:ms|mx|mn|ss)\d+[kKmMgGtT]?$/,
  /^-XX:[A-Za-z0-9_+.-]+(?:=[^\s]+)?$/,
  /^-Xlog(?::[^\s]+)?$/,
  /^-X(?:int|mixed|comp|batch|diag|internalversion|showSettings)$/,
  /^-X(?:verify|share):[^\s]+$/,
  /^--(?:add-opens|add-exports|add-modules|limit-modules|add-reads|enable-preview|enable-native-access|illegal-access)(?:=[^\s]+)?$/,
]

const FORBIDDEN_JVM_PATTERNS = [
  /^-javaagent(?::|$)/i,
  /^-agentlib(?::|$)/i,
  /^-agentpath(?::|$)/i,
  /^-xrun/i,
  /^-xbootclasspath/i,
  /^-xdebug(?::|$)/i,
  /^-xnoagent$/i,
  /^-xrunjdwp/i,
  /^-jdwp(?::|$)/i,
  /^-(?:cp|classpath)$/i,
  /^--class-path(?:=|$)/i,
  /^-(?:p|modulepath)$/i,
  /^--module-path(?:=|$)/i,
  /^--upgrade-module-path(?:=|$)/i,
  /^--patch-module(?:=|$)/i,
  /^--patch-module(?::|$)/i,
  /^-xx:(?:onerror|onoutofmemoryerror|flags|vmoptionsfile|compilecommandfile|errorfile|heapdumppath|startflightrecording|commandline)(?:=|$)/i,
  /^-d(?:\([^)]*\))?\.?java\.system\.class\.loader(?:=|$)/i,
  /^-d(?:\([^)]*\))?com\.sun\.management\.jmxremote(?:[.-]|=|$)/i,
]

function invalid(code, message, details) {
  return new ServiceDeckError(code, message, { status: 400, details })
}

export function capabilitiesForGroup(group) {
  const springBoot = group === 'spring-boot-maven' || group === 'spring-boot-gradle'
  const mavenExec = group === 'java-maven'
  const supported = {
    profiles: springBoot,
    jvmOptions: !mavenExec,
    programArgs: true,
    env: true,
  }
  const notes = {}
  if (!supported.profiles) notes.profiles = 'configNoteProfilesSpringBootOnly'
  if (!supported.jvmOptions) notes.jvmOptions = 'configNoteJvmMavenExecUnsupported'
  return { supported, notes }
}

export function isJavaGroup(group) {
  return JAVA_GROUPS.has(group)
}

function argumentAfter(args, prefixes) {
  if (!Array.isArray(args)) return null
  for (const arg of args) {
    for (const prefix of prefixes) {
      if (typeof arg === 'string' && arg.startsWith(prefix)) return arg.slice(prefix.length)
    }
  }
  return null
}

export function javaIdentityOf(service) {
  if (!service || !isJavaGroup(service.group)) return null
  let mainClass = service.launch?.mainClass ?? null
  if (!mainClass) {
    mainClass = argumentAfter(service.launch?.args, [
      '-Dspring-boot.run.main-class=',
      '-Dexec.mainClass=',
      '-Ddsh.serviceDeck.mainClass=',
    ])
  }
  if (!mainClass) return null
  return { mainClass, module: service.relativePath }
}

export function sourceSnapshotOf(service) {
  return {
    name: service.name,
    group: service.group,
    groupLabel: service.groupLabel,
    technology: service.technology,
    relativePath: service.relativePath,
    description: service.description,
    command: service.command,
    missingTools: [...(service.missingTools ?? [])],
    hints: [...(service.hints ?? [])],
  }
}

export function emptyConfigFields(name) {
  return { name, profiles: [], jvmOptions: [], programArgs: [], env: [] }
}

function parseArgTextInternal(text, field) {
  if (typeof text !== 'string') throw invalid('CONFIG_ARG_INVALID', `${field} must be text.`, { field })
  if (text.length > (field === 'jvmOptions' ? MAX_JVM_TEXT : MAX_PROGRAM_TEXT)) {
    throw invalid('CONFIG_ARG_INVALID', `${field} is too long.`, { field })
  }
  const args = []
  let token = ''
  let inToken = false
  let quote = null
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quote === "'") {
      if (character === "'") quote = null
      else token += character
      inToken = true
      continue
    }
    if (quote === '"') {
      if (character === '"') {
        quote = null
      } else if (character === '\\' && (text[index + 1] === '"' || text[index + 1] === '\\')) {
        token += text[index + 1]
        index += 1
      } else {
        token += character
      }
      inToken = true
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      inToken = true
    } else if (/\s/.test(character)) {
      if (inToken) {
        args.push(token)
        token = ''
        inToken = false
      }
    } else {
      token += character
      inToken = true
    }
  }
  if (quote) {
    throw invalid('CONFIG_ARG_INVALID', `${field} has an unclosed ${quote === '"' ? 'double' : 'single'} quote.`, { field })
  }
  if (inToken) args.push(token)
  return args
}

/**
 * The browser text is a small, shell-like quoting format, never passed to a
 * shell. Whitespace separates arguments; single/double quotes group them.
 * Backslash escapes only `"` and `\` inside double quotes and is literal
 * outside quotes (so Windows paths survive). There is no variable expansion.
 */
export function parseArgText(text, field = 'programArgs') {
  return parseArgTextInternal(text, field)
}

function needsQuotes(arg) {
  return arg === '' || /[\s'"\\]/.test(arg)
}

export function formatArgText(args) {
  return (args ?? []).map((arg) => {
    if (!needsQuotes(arg)) return arg
    return '"' + arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
  }).join('\n')
}

function assertMavenRepresentable(args, field) {
  args.forEach((arg, index) => {
    if (arg.includes("'") && arg.includes('"')) {
      throw invalid('CONFIG_ARG_QUOTE_UNSUPPORTED', '该参数同时包含单引号和双引号，无法通过 Maven 参数解析器无损传递，请改写后再保存。', { field, index })
    }
  })
}

function quoteMavenArgument(arg) {
  if (!/[\s"']/.test(arg)) return arg
  // Plexus' translateCommandline treats quotes as grouping tokens and has no
  // backslash escape. A literal single quote must therefore use double quotes
  // (and vice versa); an argument containing both cannot be represented.
  if (arg.includes("'") && arg.includes('"')) {
    throw invalid('CONFIG_ARG_QUOTE_UNSUPPORTED', '该参数同时包含单引号和双引号，无法通过 Maven 参数解析器无损传递。', { field: 'programArgs' })
  }
  if (arg.includes("'")) return '"' + arg + '"'
  return "'" + arg + "'"
}

function quoteForMaven(args) {
  return args.map(quoteMavenArgument).join(' ')
}

function validateJvmOption(option, index) {
  if (typeof option !== 'string' || option.length === 0 || option.length > MAX_JVM_OPTION_LENGTH) {
    throw invalid('CONFIG_ARG_INVALID', 'JVM 选项长度无效。', { field: 'jvmOptions', index })
  }
  if (CONTROL_CHARS.test(option)) {
    throw invalid('CONFIG_ARG_INVALID', 'JVM 选项不能包含控制字符。', { field: 'jvmOptions', index })
  }
  if (FORBIDDEN_JVM_PATTERNS.some((pattern) => pattern.test(option))) {
    throw invalid('CONFIG_JVM_OPTION_UNSUPPORTED', `不允许的 JVM 选项：${option}`, { field: 'jvmOptions', index })
  }
  if (BARE_ENV_FLAGS.has(option)) return
  if (option.startsWith('-D')) {
    const property = option.slice(2)
    const equals = property.indexOf('=')
    if (equals <= 0) throw invalid('CONFIG_JVM_OPTION_UNSUPPORTED', 'JVM 系统属性必须写成 -Dname=value。', { field: 'jvmOptions', index })
    const key = property.slice(0, equals)
    if (!/^[A-Za-z_][A-Za-z0-9_.$-]*$/.test(key)) {
      throw invalid('CONFIG_JVM_OPTION_UNSUPPORTED', `JVM 属性名无效：${key}`, { field: 'jvmOptions', index })
    }
    if (/^com\.sun\.management\.jmxremote(?:[.-]|$)/i.test(key) || /^java\.system\.class\.loader$/i.test(key)) {
      throw invalid('CONFIG_JVM_OPTION_UNSUPPORTED', `不允许的 JVM 系统属性：${key}`, { field: 'jvmOptions', index })
    }
    return
  }
  if (!ALLOWED_JVM_PATTERNS.some((pattern) => pattern.test(option))) {
    throw invalid('CONFIG_JVM_OPTION_UNSUPPORTED', `不在允许范围内的 JVM 选项：${option}`, { field: 'jvmOptions', index })
  }
}

function validateProgramArg(arg, index) {
  if (typeof arg !== 'string' || arg.length === 0 || arg.length > MAX_PROGRAM_ARG_LENGTH) {
    throw invalid('CONFIG_ARG_INVALID', '程序参数长度无效。', { field: 'programArgs', index })
  }
  if (CONTROL_CHARS.test(arg)) {
    throw invalid('CONFIG_ARG_INVALID', '程序参数不能包含控制字符。', { field: 'programArgs', index })
  }
}

function normalizeProfiles(text, supported) {
  if (typeof text !== 'string') throw invalid('CONFIG_PROFILE_INVALID', 'Active Profiles 必须是文本。', { field: 'profiles' })
  if (text.length > MAX_PROFILES_TEXT) throw invalid('CONFIG_PROFILE_INVALID', 'Active Profiles 过长。', { field: 'profiles' })
  const profiles = []
  const seen = new Set()
  for (const raw of text.split(',')) {
    const profile = raw.trim()
    if (!profile) continue
    if (profiles.length >= MAX_PROFILES) throw invalid('CONFIG_PROFILE_INVALID', 'Active Profiles 数量过多。', { field: 'profiles' })
    if (!PROFILE_PATTERN.test(profile) || profile.length > MAX_PROFILE_LENGTH) {
      throw invalid('CONFIG_PROFILE_INVALID', `无效的 Spring Profile：${profile}`, { field: 'profiles' })
    }
    if (!seen.has(profile)) {
      seen.add(profile)
      profiles.push(profile)
    }
  }
  if (!supported && profiles.length > 0) {
    throw invalid('CONFIG_OPTION_UNSUPPORTED', '当前 Java 启动类型不支持 Spring Active Profiles。', { field: 'profiles' })
  }
  return profiles
}

function normalizeEnv(env) {
  if (!Array.isArray(env)) throw invalid('CONFIG_ENV_INVALID', '环境变量必须是键值列表。', { field: 'env' })
  if (env.length > MAX_ENV_ENTRIES) throw invalid('CONFIG_ENV_INVALID', '环境变量数量过多。', { field: 'env' })
  const seen = new Set()
  const result = []
  let totalBytes = 0
  for (let index = 0; index < env.length; index += 1) {
    const entry = env[index]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw invalid('CONFIG_ENV_INVALID', '环境变量必须是键值对象。', { field: 'env', index })
    }
    if (Object.keys(entry).some((key) => key !== 'key' && key !== 'value')) {
      throw invalid('CONFIG_ENV_INVALID', '环境变量只能包含 key 和 value。', { field: 'env', index })
    }
    const key = typeof entry.key === 'string' ? entry.key.trim() : ''
    const value = entry.value
    if (!key || key.length > MAX_ENV_KEY_LENGTH || !ENV_KEY_PATTERN.test(key)) {
      throw invalid('CONFIG_ENV_INVALID', '环境变量名无效。', { field: 'env', index })
    }
    if (typeof value !== 'string' || value.length > MAX_ENV_VALUE_LENGTH || value.includes('\u0000') || CONTROL_CHARS.test(value)) {
      throw invalid('CONFIG_ENV_INVALID', '环境变量值无效。', { field: 'env', index, key })
    }
    const upper = key.toUpperCase()
    if (RESERVED_ENV_NAMES.has(upper) || RESERVED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix)) || PROTECTED_ENV_KEYS.has(upper)) {
      throw invalid('CONFIG_ENV_RESERVED', `不能覆盖执行器环境变量：${key}`, { field: 'env', index, key })
    }
    if (seen.has(upper)) throw invalid('CONFIG_ENV_DUPLICATE', `环境变量重复：${key}`, { field: 'env', index, key })
    seen.add(upper)
    totalBytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8') + 2
    if (totalBytes > MAX_ENV_TOTAL_BYTES) throw invalid('CONFIG_ENV_INVALID', '环境变量总大小过大。', { field: 'env', index })
    result.push({ key, value })
  }
  return result
}

export function normalizeConfigFields(input, group) {
  const capabilities = capabilitiesForGroup(group)
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('CONFIG_INVALID', '配置字段无效。')
  }
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > MAX_NAME_LENGTH || CONTROL_CHARS.test(name)) {
    throw invalid('CONFIG_NAME_INVALID', '配置名称不能为空，最多 80 个字符，且不能包含控制字符。', { field: 'name' })
  }
  const profiles = normalizeProfiles(input.profiles, capabilities.supported.profiles)
  const jvmOptions = parseArgTextInternal(input.jvmOptions, 'jvmOptions')
  const programArgs = parseArgTextInternal(input.programArgs, 'programArgs')
  if (jvmOptions.length > MAX_JVM_OPTIONS) throw invalid('CONFIG_ARG_INVALID', 'JVM 选项数量过多。', { field: 'jvmOptions' })
  if (programArgs.length > MAX_PROGRAM_ARGS) throw invalid('CONFIG_ARG_INVALID', '程序参数数量过多。', { field: 'programArgs' })
  if (!capabilities.supported.jvmOptions && jvmOptions.length > 0) {
    throw invalid('CONFIG_OPTION_UNSUPPORTED', '当前 Java 启动类型不支持自定义 JVM 选项。', { field: 'jvmOptions' })
  }
  jvmOptions.forEach(validateJvmOption)
  programArgs.forEach(validateProgramArg)
  if (group === 'spring-boot-maven') {
    assertMavenRepresentable(jvmOptions, 'jvmOptions')
    assertMavenRepresentable(programArgs, 'programArgs')
  } else if (group === 'java-maven') {
    assertMavenRepresentable(programArgs, 'programArgs')
  }
  const env = normalizeEnv(input.env)
  return { name, profiles, jvmOptions, programArgs, env }
}

export function configInputFromStored(fields) {
  return {
    name: fields.name,
    profiles: fields.profiles.join(', '),
    jvmOptions: formatArgText(fields.jvmOptions),
    programArgs: formatArgText(fields.programArgs),
    env: fields.env.map(({ key, value }) => ({ key, value })),
  }
}

export function configTextFields(fields) {
  return {
    profiles: fields.profiles.join(', '),
    jvmOptions: formatArgText(fields.jvmOptions),
    programArgs: formatArgText(fields.programArgs),
    env: fields.env.map(({ key, value }) => ({ key, value })),
  }
}

export function sameConfigFields(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function encodedJavaOptions(options) {
  return Buffer.from(JSON.stringify(options), 'utf8').toString('base64url')
}

function insertGradleOptions(args, options) {
  const encoded = encodedJavaOptions(options)
  const result = [...args]
  let taskIndex = -1
  for (let index = result.length - 1; index >= 0; index -= 1) {
    if (result[index] === 'bootRun' || result[index] === 'run') {
      taskIndex = index
      break
    }
  }
  if (taskIndex < 0) throw new ServiceDeckError('CONFIG_LAUNCH_INVALID', 'Gradle 启动参数中缺少 run/bootRun 任务。', { status: 500 })
  result.splice(taskIndex, 0, `-D${GRADLE_JAVA_OPTIONS_PROPERTY}=${encoded}`)
  return result
}

/**
 * Turn the validated fields into a launch description. The base target
 * (module, main class, executable) is never taken from browser input.
 */
export function buildJavaLaunch(service, fields) {
  if (!service || !isJavaGroup(service.group)) {
    throw new ServiceDeckError('CONFIG_UNSUPPORTED', 'Only scanned Java configurations support run options.', { status: 400 })
  }
  const capabilities = capabilitiesForGroup(service.group)
  if (fields.profiles.length > 0 && !capabilities.supported.profiles) {
    throw new ServiceDeckError('CONFIG_OPTION_UNSUPPORTED', 'Spring Active Profiles are not supported by this Java launch type.', { status: 400 })
  }
  if (fields.jvmOptions.length > 0 && !capabilities.supported.jvmOptions) {
    throw new ServiceDeckError('CONFIG_OPTION_UNSUPPORTED', 'JVM options are not supported by this Java launch type.', { status: 400 })
  }
  const launch = {
    ...service.launch,
    args: Array.isArray(service.launch.args) ? [...service.launch.args] : service.launch.args,
    env: { ...(service.launch.env ?? {}) },
  }
  for (const { key, value } of fields.env) launch.env[key] = value

  if (service.group === 'spring-boot-maven') {
    if (fields.profiles.length > 0) launch.args.push(`-Dspring-boot.run.profiles=${fields.profiles.join(',')}`)
    if (fields.jvmOptions.length > 0) launch.args.push(`-Dspring-boot.run.jvmArguments=${quoteForMaven(fields.jvmOptions)}`)
    if (fields.programArgs.length > 0) launch.args.push(`-Dspring-boot.run.arguments=${quoteForMaven(fields.programArgs)}`)
  } else if (service.group === 'java-maven') {
    if (fields.programArgs.length > 0) launch.args.push(`-Dexec.args=${quoteForMaven(fields.programArgs)}`)
  } else if (service.group === 'spring-boot-gradle' || service.group === 'java-gradle') {
    if (fields.profiles.length > 0 || fields.jvmOptions.length > 0 || fields.programArgs.length > 0) {
      launch.args = insertGradleOptions(launch.args, {
        profiles: fields.profiles,
        jvmOptions: fields.jvmOptions,
        programArgs: fields.programArgs,
      })
    }
  } else if (service.group === 'java') {
    launch.jvmOptions = [...fields.jvmOptions]
    launch.programArgs = [...fields.programArgs]
  } else {
    throw new ServiceDeckError('CONFIG_UNSUPPORTED', 'This service type does not support Java run options.', { status: 400 })
  }
  return launch
}

export const __javaConfigInternals = {
  parseArgText,
  formatArgText,
  quoteForMaven,
  validateJvmOption,
  MAX_JVM_OPTIONS,
  MAX_PROGRAM_ARGS,
  RESERVED_ENV_NAMES,
  RESERVED_ENV_PREFIXES,
}
