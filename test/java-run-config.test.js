import test from 'node:test'
import assert from 'node:assert/strict'
import {
  __javaConfigInternals,
  buildJavaLaunch,
  formatArgText,
  normalizeConfigFields,
  parseArgText,
} from '../lib/java-run-config.js'
import { GRADLE_INIT_SOURCE } from '../lib/gradle-init.js'

function service(group, args, launchExtra = {}) {
  const base = {
    id: 'svc-test',
    name: 'SampleApplication',
    group,
    groupLabel: group,
    technology: group.includes('spring') ? 'Spring Boot' : 'Java',
    relativePath: 'app',
    description: 'test',
    command: 'test',
    missingTools: [],
    hints: [],
    launch: { kind: 'spawn', executable: 'tool', args, cwd: '/tmp/app', ...launchExtra },
  }
  return base
}

function fields(overrides = {}) {
  return {
    name: '本地 调试',
    profiles: 'dev, local',
    jvmOptions: '-Xmx256m\n-Dapp.greeting="你好 世界"',
    programArgs: '--server.port=8081\n--app.label="A B"',
    env: [{ key: 'APP_MODE', value: '本地 值' }],
    ...overrides,
  }
}

test('argument text uses shell-like grouping without a shell and round-trips spaces, quotes, and Windows paths', () => {
  const args = [
    '--server.port=8081',
    '--app.message=你好 世界',
    "-Dlabel=it's",
    'C:\\work dir\\app',
    '$HOME-is-literal',
  ]
  assert.deepEqual(parseArgText(formatArgText(args)), args)
  assert.deepEqual(parseArgText('--one="a b" --two=\'c d\'\n--three=$HOME'), ['--one=a b', '--two=c d', '--three=$HOME'])
  assert.throws(() => parseArgText('--broken="oops'), (error) => error.code === 'CONFIG_ARG_INVALID')
})

test('normalization accepts the supported Java option fields and trims only the name', () => {
  const normalized = normalizeConfigFields(fields({ name: '  本地 调试  ' }), 'spring-boot-maven')
  assert.equal(normalized.name, '本地 调试')
  assert.deepEqual(normalized.profiles, ['dev', 'local'])
  assert.deepEqual(normalized.jvmOptions, ['-Xmx256m', '-Dapp.greeting=你好 世界'])
  assert.deepEqual(normalized.programArgs, ['--server.port=8081', '--app.label=A B'])
  assert.deepEqual(normalized.env, [{ key: 'APP_MODE', value: '本地 值' }])

  const extra = normalizeConfigFields(fields({
    profiles: '',
    jvmOptions: '-XX:+UseG1GC\n--add-opens=java.base/java.lang=ALL-UNNAMED',
    programArgs: '--only=ok',
  }), 'spring-boot-maven')
  assert.deepEqual(extra.jvmOptions, ['-XX:+UseG1GC', '--add-opens=java.base/java.lang=ALL-UNNAMED'])
})

test('dangerous JVM injection and executor environment overrides are rejected', () => {
  const dangerous = [
    '-javaagent:/tmp/agent.jar',
    '-agentlib:jdwp=transport=dt_socket,server=y,suspend=n',
    '-Xbootclasspath/a:/tmp/evil',
    '-XX:OnError=/bin/sh -c id',
    '--module-path=/tmp/modules',
    '-Dcom.sun.management.jmxremote.port=9999',
  ]
  for (const option of dangerous) {
    assert.throws(() => normalizeConfigFields(fields({
      profiles: '',
      jvmOptions: formatArgText([option]),
      programArgs: '',
      env: [],
    }), 'spring-boot-maven'), (error) => error.code === 'CONFIG_JVM_OPTION_UNSUPPORTED', option)
  }
  for (const key of ['PATH', 'JAVA_HOME', 'MAVEN_OPTS', 'DSH_PROFILE_DIR', 'NODE_OPTIONS', 'LD_PRELOAD']) {
    assert.throws(() => normalizeConfigFields(fields({
      profiles: '',
      jvmOptions: '',
      programArgs: '',
      env: [{ key, value: 'x' }],
    }), 'spring-boot-maven'), (error) => error.code === 'CONFIG_ENV_RESERVED', key)
  }
  assert.throws(() => normalizeConfigFields(fields({
    profiles: '',
    jvmOptions: '',
    programArgs: '',
    env: [{ key: 'A', value: '1' }, { key: 'a', value: '2' }],
  }), 'spring-boot-maven'), (error) => error.code === 'CONFIG_ENV_DUPLICATE')
})

test('type-level unsupported fields are rejected instead of silently ignored', () => {
  assert.throws(() => normalizeConfigFields(fields({ profiles: 'dev' }), 'java'), (error) => error.code === 'CONFIG_OPTION_UNSUPPORTED')
  assert.throws(() => normalizeConfigFields(fields({ profiles: 'dev' }), 'java-maven'), (error) => error.code === 'CONFIG_OPTION_UNSUPPORTED')
  assert.throws(() => normalizeConfigFields(fields({
    profiles: '',
    jvmOptions: '-Xmx128m',
    programArgs: '',
    env: [],
  }), 'java-maven'), (error) => error.code === 'CONFIG_OPTION_UNSUPPORTED')
  assert.throws(() => normalizeConfigFields(fields({ profiles: 'dev', jvmOptions: '', programArgs: '', env: [] }), 'java-gradle'), (error) => error.code === 'CONFIG_OPTION_UNSUPPORTED')
})

test('Maven quoting rejects only the unrepresentable both-quotes case and supports literal single quotes', () => {
  const { quoteForMaven } = __javaConfigInternals
  assert.equal(quoteForMaven(['hello world']), "'hello world'")
  assert.equal(quoteForMaven(["it's"]), '"it\'s"')
  assert.equal(quoteForMaven(['say "hi"']), "'say \"hi\"'")
  assert.throws(() => quoteForMaven([`a'b"c`]), (error) => error.code === 'CONFIG_ARG_QUOTE_UNSUPPORTED')

  const bothQuotes = formatArgText([`--label=a'b"c`])
  assert.throws(() => normalizeConfigFields(fields({
    profiles: '',
    jvmOptions: '',
    programArgs: bothQuotes,
    env: [],
  }), 'spring-boot-maven'), (error) => error.code === 'CONFIG_ARG_QUOTE_UNSUPPORTED')
  const plain = normalizeConfigFields(fields({
    profiles: '',
    jvmOptions: '',
    programArgs: bothQuotes,
    env: [],
  }), 'java')
  assert.deepEqual(plain.programArgs, [`--label=a'b"c`])
})

test('Maven Spring Boot launch passes profiles, JVM options, program args, and env without putting env values in argv', () => {
  const base = service('spring-boot-maven', ['-f', 'app/pom.xml', 'spring-boot:run', '-Dspring-boot.run.main-class=com.example.SampleApplication'])
  const config = normalizeConfigFields(fields(), 'spring-boot-maven')
  const launch = buildJavaLaunch(base, config)
  assert.ok(launch.args.includes('-Dspring-boot.run.profiles=dev,local'))
  assert.ok(launch.args.includes("-Dspring-boot.run.jvmArguments=-Xmx256m '-Dapp.greeting=你好 世界'"))
  assert.ok(launch.args.includes("-Dspring-boot.run.arguments=--server.port=8081 '--app.label=A B'"))
  assert.equal(launch.env.APP_MODE, '本地 值')
  assert.ok(!launch.args.join('\n').includes('本地 值'))
})

test('Maven exec:java passes program args only through exec.args', () => {
  const base = service('java-maven', ['-f', 'app/pom.xml', 'compile', 'exec:java', '-Dexec.mainClass=com.example.SampleApplication'])
  const config = normalizeConfigFields(fields({
    profiles: '',
    jvmOptions: '',
    programArgs: '--server.port=8081\n--app.label="A B"',
  }), 'java-maven')
  const launch = buildJavaLaunch(base, config)
  assert.ok(launch.args.some((arg) => arg.startsWith('-Dexec.args=')))
  assert.ok(!launch.args.some((arg) => arg.startsWith('-Dexec.jvmArgs')))
  assert.equal(launch.env.APP_MODE, '本地 值')
})

test('Gradle run/bootRun options travel through a base64 init-script property before the task', () => {
  const base = service('spring-boot-gradle', [
    '--init-script', '/tmp/main-class.init.gradle',
    '-Ddsh.serviceDeck.mainClass=com.example.SampleApplication',
    'bootRun', '--console=plain',
  ])
  const config = normalizeConfigFields(fields(), 'spring-boot-gradle')
  const launch = buildJavaLaunch(base, config)
  const property = launch.args.find((arg) => arg.startsWith('-Ddsh.serviceDeck.javaOptions='))
  assert.ok(property)
  assert.ok(launch.args.indexOf(property) < launch.args.indexOf('bootRun'))
  const decoded = JSON.parse(Buffer.from(property.slice('-Ddsh.serviceDeck.javaOptions='.length), 'base64url').toString('utf8'))
  assert.deepEqual(decoded, { profiles: ['dev', 'local'], jvmOptions: config.jvmOptions, programArgs: config.programArgs })
  assert.equal(launch.env.APP_MODE, '本地 值')
  assert.ok(!launch.args.join('\n').includes('本地 值'))
})

test('plain Java carries JVM and program args in the run spec fields and env out of argv', () => {
  const base = service('java', [], { kind: 'java', sources: ['src/main/java/demo/Main.java'], mainClass: 'demo.Main' })
  base.launch.executable = undefined
  const config = normalizeConfigFields(fields({ profiles: '' }), 'java')
  const launch = buildJavaLaunch(base, config)
  assert.deepEqual(launch.jvmOptions, config.jvmOptions)
  assert.deepEqual(launch.programArgs, config.programArgs)
  assert.equal(launch.env.APP_MODE, '本地 值')
  assert.deepEqual(launch.args, [])
})

test('the Gradle init script reads options only inside the run/bootRun task branch', () => {
  const taskGuard = GRADLE_INIT_SOURCE.indexOf("if (task.name == 'bootRun' || task.name == 'run')")
  const property = GRADLE_INIT_SOURCE.indexOf('System.getProperty(\'dsh.serviceDeck.javaOptions\')')
  const jvm = GRADLE_INIT_SOURCE.indexOf('task.jvmArgs(options.jvmOptions as String[])')
  assert.ok(taskGuard >= 0 && property > taskGuard && jvm > property)
  assert.ok(GRADLE_INIT_SOURCE.includes('task.args(options.programArgs as String[])'))
  assert.ok(GRADLE_INIT_SOURCE.includes("task.systemProperty('spring.profiles.active'"))
})
