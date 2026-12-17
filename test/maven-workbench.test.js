import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { handleApiRequest } from '../lib/api.js'
import { MavenSettingsStore, MavenWorkbenchStore, buildMavenInvocation, resolveMavenRunLaunch } from '../lib/maven-settings.js'
import { PackageTaskManager } from '../lib/package-manager.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { mavenPackagePlan, mavenRootInstallPlan } from '../lib/package-plan.js'
import { scanWorkspace } from '../lib/scanner.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { makeTempDirectory, waitFor, writeFiles } from './helpers.js'

function cleanEnvironment() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (['path', 'java_home', 'maven_home'].includes(key.toLowerCase())) delete env[key]
  }
  env.PATH = ''
  return env
}

async function setupDeck(t, spec, options = {}) {
  const workspaces = []
  const roots = new Map()
  const sessions = new Map()
  const sessionWorkspace = new Map()
  for (const [key, workspace] of Object.entries(spec)) {
    const root = workspace.root ?? await makeTempDirectory(workspace.prefix ?? `mvnwb-${key}-`)
    t.after(() => fs.rm(root, { recursive: true, force: true }))
    if (workspace.files) await writeFiles(root, workspace.files)
    roots.set(key, root)
    const id = workspace.id ?? `ws-${key}`
    workspaces.push({ id, title: key, path: root, sessionIds: workspace.sessions })
    for (const sessionId of workspace.sessions) {
      sessions.set(sessionId, { id: sessionId })
      sessionWorkspace.set(sessionId, key)
    }
  }
  const configDirectory = options.configDirectory ?? await makeTempDirectory('mvnwb-config-')
  if (!options.configDirectory) t.after(() => fs.rm(configDirectory, { recursive: true, force: true }))
  const tempRoot = await makeTempDirectory('mvnwb-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const manager = options.manager ?? new ServiceProcessManager({
    tempRoot: path.join(tempRoot, 'run'),
    graceMs: 500,
    killGraceMs: 500,
  })
  const mavenSettingsStore = new MavenSettingsStore({ directory: configDirectory })
  const mavenWorkbenchStore = new MavenWorkbenchStore({ directory: configDirectory })
  const packageManager = options.packageManager ?? new PackageTaskManager({
    mavenSettingsProvider: () => mavenSettingsStore.read(),
    graceMs: 500,
    killGraceMs: 500,
    ...(options.packageManagerOptions ?? {}),
  })
  t.after(async () => {
    await packageManager.dispose()
    await manager.dispose()
  })
  const resolveWorkspace = createWorkspaceResolver({
    sessions: { get: (id) => sessions.get(id) },
    workspaceRegistry: { list: () => workspaces },
    workingDirectory: {
      get: (session) => roots.get(sessionWorkspace.get(session.id)),
      host: () => undefined,
    },
  })
  const deck = createServiceDeckService({
    resolveWorkspace,
    manager,
    packageManager,
    mavenSettingsStore,
    mavenWorkbenchStore,
    scanOptions: options.scanOptions ?? {},
  })
  const call = async (body) => {
    const request = new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const response = await handleApiRequest(request, deck)
    return { status: response.status, payload: await response.json() }
  }
  return { roots, manager, packageManager, deck, call, configDirectory }
}

function ok(response) {
  assert.equal(response.status, 200, JSON.stringify(response.payload))
  assert.equal(response.payload.ok, true, JSON.stringify(response.payload))
  return response.payload.data
}

async function createFakeMavenHome(base, name = 'maven 目录 with space') {
  const home = path.join(base, name)
  await fs.mkdir(path.join(home, 'bin'), { recursive: true })
  await fs.mkdir(path.join(home, 'boot'), { recursive: true })
  await fs.writeFile(path.join(home, 'bin', 'mvn.cmd'), '@echo off\r\nrem toolchain validation fixture\r\n')
  await fs.writeFile(path.join(home, 'bin', 'm2.conf'), 'main is test\n')
  await fs.writeFile(path.join(home, 'boot', 'plexus-classworlds-2.9.0.jar'), 'fixture jar')
  return home
}

async function createFakeJdk(base, name = 'jdk 17 中文 with space') {
  const home = path.join(base, name)
  await fs.mkdir(path.join(home, 'bin'), { recursive: true })
  await fs.writeFile(path.join(home, 'bin', 'java.exe'), 'fixture java')
  await fs.writeFile(path.join(home, 'bin', 'javac.exe'), 'fixture javac')
  return home
}

const SIMPLE_MAVEN_POM = `<?xml version="1.0" encoding="UTF-8"?>
<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>demo</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>app</module></modules></project>`

const SIMPLE_SPRING_POM = `<?xml version="1.0" encoding="UTF-8"?>
<project><modelVersion>4.0.0</modelVersion><parent><groupId>demo</groupId><artifactId>parent</artifactId><version>1.0</version><relativePath>../pom.xml</relativePath></parent>
<artifactId>app</artifactId><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter</artifactId><version>3.0.0</version></dependency></dependencies>
<build><plugins><plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId></plugin></plugins></build></project>`

function javaHomeFromRuntime() {
  const result = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' })
  if (result.status !== 0) return null
  const output = `${result.stdout || ''}\n${result.stderr || ''}`
  const match = /java\.home\s*=\s*(.+)/.exec(output)
  return match ? match[1].trim() : null
}

async function buildFakeRunMaven(base, javaHome) {
  if (!javaHome) return null
  const javacTool = path.join(javaHome, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac')
  const jarTool = path.join(javaHome, 'bin', process.platform === 'win32' ? 'jar.exe' : 'jar')
  if (!(await fs.stat(javacTool).catch(() => null)) || !(await fs.stat(jarTool).catch(() => null))) return null
  const home = path.join(base, 'fake maven 中文 home')
  const bin = path.join(home, 'bin')
  await fs.mkdir(bin, { recursive: true })
  await fs.mkdir(path.join(home, 'boot'), { recursive: true })
  await fs.writeFile(path.join(bin, 'mvn.cmd'), '@echo off\r\nrem never executed by the Host\r\n')
  await fs.writeFile(path.join(bin, 'm2.conf'), 'main is fake.classworlds\n')
  const sourceDir = path.join(base, 'fake-run-src')
  const classesDir = path.join(base, 'fake-run-classes')
  const source = path.join(sourceDir, 'org', 'codehaus', 'plexus', 'classworlds', 'launcher', 'Launcher.java')
  await fs.mkdir(path.dirname(source), { recursive: true })
  await fs.writeFile(source, `package org.codehaus.plexus.classworlds.launcher;
public class Launcher {
  public static void main(String[] args) {
    System.out.println("FAKE_MAVEN_RUN_ARGS " + String.join("|", args));
    System.out.println("FAKE_MAVEN_RUN_BASE " + System.getProperty("maven.multiModuleProjectDirectory"));
    System.out.println("FAKE_MAVEN_RUN_JAVA_HOME " + System.getenv("JAVA_HOME"));
    System.out.println("FAKE_MAVEN_RUN_DONE");
  }
}
`)
  const compile = spawnSync(javacTool, ['-encoding', 'UTF-8', '-d', classesDir, source], { encoding: 'utf8' })
  assert.equal(compile.status, 0, compile.stderr || compile.stdout || String(compile.error))
  const jarPath = path.join(home, 'boot', 'plexus-classworlds-fake.jar')
  const jar = spawnSync(jarTool, ['cf', jarPath, '-C', classesDir, '.'], { encoding: 'utf8' })
  assert.equal(jar.status, 0, jar.stderr || jar.stdout || String(jar.error))
  return { home, jarPath }
}

test('Maven profile settings persist atomically across workspaces, validate configured paths strictly, and never read settings.xml content', async (t) => {
  const base = await makeTempDirectory('mvnwb-settings-')
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const fakeMaven = await createFakeMavenHome(base)
  const fakeJdk = await createFakeJdk(base)
  const settingsFile = path.join(base, '配置 目录 with space', 'user settings 用户.xml')
  await fs.mkdir(path.dirname(settingsFile), { recursive: true })
  const secret = 'SECRET_SETTINGS_CONTENT_MUST_NOT_REACH_UI_OR_STORE'
  await fs.writeFile(settingsFile, `<settings><servers><server><password>${secret}</password></server></servers></settings>`, 'utf8')
  const env = cleanEnvironment()
  const host = await setupDeck(t, {
    one: {
      sessions: ['s1'],
      files: {
        'agg/pom.xml': SIMPLE_MAVEN_POM,
        'agg/app/src/main/java/demo/App.java': 'package demo; public class App { public static void main(String[] args) {} }',
        'agg/app/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>app</artifactId><version>1.0</version><parent><groupId>demo</groupId><artifactId>demo</artifactId><version>1.0</version><relativePath>../pom.xml</relativePath></parent></project>`,
      },
    },
    two: {
      sessions: ['s2'],
      files: { 'pom.xml': SIMPLE_MAVEN_POM.replace('<modules><module>app</module></modules>', '') },
    },
  }, { scanOptions: { env, envPath: '' } })
  const { call, configDirectory } = host
  const initial = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(initial.maven.resolved.ok, false)
  assert.equal(initial.maven.resolved.reason, 'missing-tool')
  assert.deepEqual(initial.maven.resolved.missingTools, ['mvn', 'java'])
  const app = initial.services.find((service) => service.name === 'App')
  assert.ok(app?.missingTools.includes('mvn'))

  const saved = ok(await call({
    action: 'mavenSettingsSave', sessionId: 's1',
    mavenHome: fakeMaven, javaHome: fakeJdk, userSettings: settingsFile,
  }))
  assert.equal(saved.saved, true)
  assert.equal(saved.maven.resolved.ok, true)
  assert.equal(saved.maven.resolved.mavenSource, 'configured')
  assert.equal(saved.maven.resolved.javaSource, 'configured')
  assert.equal(saved.maven.resolved.route, 'classworlds')
  assert.equal(JSON.stringify(saved).includes(secret), false)
  assert.equal(JSON.stringify(saved).includes('<settings>'), false)

  const refreshed = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(refreshed.maven.settings.mavenHome, path.resolve(fakeMaven))
  assert.equal(refreshed.maven.settings.javaHome, path.resolve(fakeJdk))
  assert.equal(refreshed.maven.settings.userSettings, path.resolve(settingsFile))
  assert.equal(refreshed.maven.resolved.ok, true)
  assert.equal(refreshed.services.find((service) => service.name === 'App').missingTools.length, 0)
  assert.equal(JSON.stringify(refreshed).includes(secret), false)
  const otherWorkspace = ok(await call({ action: 'catalog', sessionId: 's2' }))
  assert.equal(otherWorkspace.maven.settings.mavenHome, path.resolve(fakeMaven), 'settings are profile-level, not workspace-level')

  const rawStore = await fs.readFile(path.join(configDirectory, 'maven-settings.json'), 'utf8')
  assert.equal(rawStore.includes(secret), false)
  assert.equal(rawStore.includes('<settings>'), false)
  assert.equal(JSON.parse(rawStore).mavenHome, path.resolve(fakeMaven))
  const storeFileNames = await fs.readdir(configDirectory)
  assert.equal(storeFileNames.some((name) => name.includes('.tmp')), false)
  assert.equal((await new MavenSettingsStore({ directory: configDirectory }).read()).javaHome, path.resolve(fakeJdk))

  const invalidCases = [
    { mavenHome: path.join(base, 'not-a-maven-home'), field: 'mavenHome', reason: 'invalid-maven-home' },
    { javaHome: fakeMaven, field: 'javaHome', reason: 'invalid-java-home' },
    { userSettings: path.join(base, 'settings.txt'), field: 'userSettings', reason: 'invalid-user-settings' },
    { mavenHome: 'relative/maven', field: 'mavenHome', reason: 'not-absolute' },
  ]
  await fs.writeFile(path.join(base, 'settings.txt'), '<settings/>')
  for (const invalid of invalidCases) {
    const input = { mavenHome: fakeMaven, javaHome: fakeJdk, userSettings: settingsFile, ...invalid }
    delete input.field
    delete input.reason
    const response = await call({ action: 'mavenSettingsSave', sessionId: 's1', ...input })
    assert.equal(response.status, 400, JSON.stringify(response.payload))
    assert.equal(response.payload.error.code, 'MAVEN_SETTINGS_INVALID')
    assert.equal(response.payload.error.details.field, invalid.field, JSON.stringify(response.payload))
    assert.equal(response.payload.error.details.reason, invalid.reason, JSON.stringify(response.payload))
  }
  const strict = await call({
    action: 'mavenSettingsSave', sessionId: 's1', mavenHome: fakeMaven, javaHome: fakeJdk, userSettings: settingsFile,
    command: 'calc.exe',
  })
  assert.equal(strict.status, 400)
  assert.equal(JSON.parse(await fs.readFile(path.join(configDirectory, 'maven-settings.json'), 'utf8')).mavenHome, path.resolve(fakeMaven), 'rejected saves must not change the stored settings')

  await fs.rm(path.join(fakeMaven, 'bin', 'mvn.cmd'))
  const broken = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(broken.maven.resolved.ok, false)
  assert.equal(broken.maven.resolved.reason, 'invalid-maven-home')
  assert.equal(broken.maven.resolved.field, 'mavenHome')
  assert.equal(broken.maven.resolved.mavenSource, 'configured')
  await fs.writeFile(path.join(fakeMaven, 'bin', 'mvn.cmd'), '@echo off\r\n')

  const cleared = ok(await call({
    action: 'mavenSettingsSave', sessionId: 's1', mavenHome: '', javaHome: '', userSettings: '',
  }))
  assert.equal(cleared.saved, true)
  assert.equal(cleared.maven.resolved.ok, false)
  assert.equal(cleared.maven.resolved.mavenSource, 'path')
  assert.equal(cleared.maven.resolved.reason, 'missing-tool')
  assert.deepEqual(cleared.maven.settings, { mavenHome: '', javaHome: '', userSettings: '' })
})

test('Maven roots come from POM modules, hide nested aggregators from the top level, and aggregate counts do not depend on Java main classes', async (t) => {
  const root = await makeTempDirectory('mvnwb-roots-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await writeFiles(root, {
    'aggregate/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>outer</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>nested</module><module>leaf</module></modules></project>`,
    'aggregate/nested/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>nested</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>nested-a</module><module>nested-b</module></modules></project>`,
    'aggregate/nested/nested-a/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>nested-a</artifactId><version>1.0</version></project>',
    'aggregate/nested/nested-b/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>nested-b</artifactId><version>1.0</version></project>',
    'aggregate/leaf/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>leaf</artifactId><version>1.0</version></project>',
    'standalone/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>standalone</artifactId><version>1.0</version></project>',
  })
  const scan = await scanWorkspace(root, { env: cleanEnvironment(), envPath: '' })
  assert.deepEqual(scan.services, [], 'synthetic fixture has no Java main classes or services')
  const roots = scan.mavenRoots
  assert.equal(roots.length, 2, 'outer aggregator and unreferenced standalone POM are top-level; nested is not')
  const outer = roots.find((entry) => entry.pomRelative === 'aggregate/pom.xml')
  const standalone = roots.find((entry) => entry.pomRelative === 'standalone/pom.xml')
  assert.ok(outer && standalone)
  assert.equal(outer.moduleCount, 2)
  assert.equal(outer.totalModules, 4)
  assert.equal(outer.installable, true)
  assert.equal(standalone.moduleCount, 0)
  assert.equal(standalone.installable, true)
  assert.equal(roots.some((entry) => entry.pomRelative === 'aggregate/nested/pom.xml'), false)
  const nested = outer.modules.find((entry) => entry.name === 'nested')
  assert.equal(nested.isAggregator, true)
  assert.equal(nested.childCount, 2)
  assert.equal(nested.depth, 0)
  assert.deepEqual(outer.modules.filter((entry) => entry.depth === 1).map((entry) => entry.name).sort(), ['nested-a', 'nested-b'])
  assert.equal(outer.planMeta.aggregatorModules.length, 2)
  assert.deepEqual(outer.planMeta.staticModulePoms.sort(), [
    'aggregate/leaf/pom.xml',
    'aggregate/nested/nested-a/pom.xml',
    'aggregate/nested/nested-b/pom.xml',
    'aggregate/nested/pom.xml',
  ])
  assert.equal(Object.keys(outer).includes('planMeta'), false)
  assert.equal(outer.commandSkipTests, 'mvn -B -f aggregate/pom.xml -DskipTests=true install')
  assert.equal(outer.commandWithTests, 'mvn -B -f aggregate/pom.xml install')

  const nineteen = await makeTempDirectory('mvnwb-19-')
  t.after(() => fs.rm(nineteen, { recursive: true, force: true }))
  const modules = Array.from({ length: 19 }, (_, index) => `module-${String(index + 1).padStart(2, '0')}`)
  const files = {
    'scum_toolkit_server/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>scum_toolkit_server</artifactId><version>1.0</version><packaging>pom</packaging><modules>${modules.map((name) => `<module>${name}</module>`).join('')}</modules></project>`,
  }
  for (const name of modules) {
    files[`scum_toolkit_server/${name}/pom.xml`] = `<project><modelVersion>4.0.0</modelVersion><parent><groupId>demo</groupId><artifactId>scum_toolkit_server</artifactId><version>1.0</version><relativePath>../pom.xml</relativePath></parent><artifactId>${name}</artifactId></project>`
  }
  await writeFiles(nineteen, files)
  const bigScan = await scanWorkspace(nineteen, { env: cleanEnvironment(), envPath: '' })
  assert.equal(bigScan.services.length, 0)
  assert.equal(bigScan.mavenRoots.length, 1)
  assert.equal(bigScan.mavenRoots[0].moduleCount, 19, 'module count is derived from the aggregator POM, not from four Java service entries')
  assert.equal(bigScan.mavenRoots[0].modules.length, 19)
  assert.equal(bigScan.mavenRoots[0].installable, true)
})

test('declared missing modules remain visible and make a root un-installable; the Host rejects install before spawning', async (t) => {
  const host = await setupDeck(t, {
    one: {
      sessions: ['s1'],
      files: {
        'agg/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>agg</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>exists</module><module>missing</module></modules></project>`,
        'agg/exists/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>exists</artifactId><version>1.0</version></project>',
      },
    },
  })
  const catalog = ok(await host.call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(catalog.mavenRoots.length, 1)
  const root = catalog.mavenRoots[0]
  assert.equal(root.moduleCount, 2)
  assert.equal(root.installable, false)
  assert.equal(root.installReason, 'module-missing')
  const missing = root.modules.find((module) => module.declared === 'missing')
  assert.equal(missing.present, false)
  assert.equal(missing.status, 'missing')
  assert.equal(missing.reason, 'module-missing')
  const rejected = await host.call({ action: 'mavenInstall', sessionId: 's1', rootId: root.id, skipTests: true })
  assert.equal(rejected.status, 409)
  assert.equal(rejected.payload.error.code, 'MAVEN_ROOT_UNINSTALLABLE')
  assert.equal(rejected.payload.error.details.reason, 'module-missing')
  assert.equal(JSON.stringify(await host.call({ action: 'sync', sessionId: 's1' })).includes(root.id), false)
})

test('a junction or symlink module pointing outside the trusted scan makes a root un-installable', async (t) => {
  const base = await makeTempDirectory('mvnwb-link-')
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const workspace = path.join(base, 'workspace')
  const outside = path.join(base, 'outside-module')
  await writeFiles(workspace, {
    'agg/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>agg</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>external</module></modules></project>`,
  })
  await writeFiles(outside, { 'pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>external</artifactId><version>1.0</version></project>' })
  const link = path.join(workspace, 'agg', 'external')
  try {
    await fs.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    t.skip(`cannot create a junction/symlink fixture: ${error.code || error.message}`)
    return
  }
  const scan = await scanWorkspace(workspace, { env: cleanEnvironment(), envPath: '' })
  assert.equal(scan.mavenRoots.length, 1)
  const root = scan.mavenRoots[0]
  assert.equal(root.installable, false)
  assert.equal(root.installReason, 'module-not-in-trusted-scan')
  const module = root.modules.find((entry) => entry.declared === 'external')
  assert.equal(module.present, false)
  assert.equal(module.status, 'untrusted')
  assert.equal(root.planMeta.staticModulePoms.length, 0)
})

function nestedReactorFiles(extra = {}) {
  return {
    'agg/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>outer</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>nested</module><module>leaf</module></modules></project>`,
    'agg/nested/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>nested</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>app</module></modules></project>`,
    'agg/nested/app/pom.xml': SIMPLE_SPRING_POM.replace('../pom.xml', '../../pom.xml'),
    'agg/nested/app/src/main/java/demo/AppApplication.java': 'package demo; import org.springframework.boot.SpringApplication; import org.springframework.boot.autoconfigure.SpringBootApplication; @SpringBootApplication public class AppApplication { public static void main(String[] args) { SpringApplication.run(AppApplication.class, args); } }',
    'agg/leaf/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>leaf</artifactId><version>1.0</version></project>',
    ...extra,
  }
}

test('nested reactor module builds and the outer root install share one top-level conflict scope; parallel starts are rejected without spawning', async (t) => {
  const rootDir = await makeTempDirectory('mvnwb-conflict-')
  t.after(() => fs.rm(rootDir, { recursive: true, force: true }))
  await writeFiles(rootDir, nestedReactorFiles())
  const scan = await scanWorkspace(rootDir, { env: cleanEnvironment(), envPath: '' })
  const root = scan.mavenRoots.find((entry) => entry.pomRelative === 'agg/pom.xml')
  const app = scan.services.find((service) => service.name === 'AppApplication')
  assert.ok(root && app)
  assert.equal(app.packagePlan.reactorPomRelative, 'agg/nested/pom.xml')
  assert.equal(app.packagePlan.mavenScopePomRelative, 'agg/pom.xml')
  const spawnCalls = []
  const manager = new PackageTaskManager({
    resolveToolchain: async () => ({
      ok: true,
      executable: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 5000)'],
      env: {},
    }),
    spawnImpl: (...args) => {
      spawnCalls.push(args)
      return spawn(...args)
    },
    graceMs: 300,
    killGraceMs: 300,
  })
  t.after(() => manager.dispose())
  const rootPlan = mavenRootInstallPlan({
    cwd: rootDir,
    rootId: root.id,
    pomRelative: root.pomRelative,
    directoryRelative: root.directoryRelative,
    skipTests: true,
    installable: true,
    aggregatorModules: root.planMeta.aggregatorModules,
    staticModulePoms: root.planMeta.staticModulePoms,
  })
  const first = await manager.start('ws', 'root-task', rootPlan, rootDir)
  assert.match(first.state.status, /^(?:starting|running)$/)
  const second = await manager.start('ws', app.id, app.packagePlan, rootDir)
    .then(() => null, (error) => error)
  assert.ok(second, 'the module build must be rejected while the root install is active')
  assert.equal(second.code, 'PACKAGE_CONFLICT')
  assert.equal(second.status, 409)
  assert.equal(second.details.retryable, true)
  assert.equal(spawnCalls.length, 1, 'conflicting task never spawned')
  assert.equal(spawnCalls[0][2].shell, false)
  await manager.dispose()
})

test('Maven root install re-validates the aggregator snapshot, module POM realpaths, and skips spawning when stale or linked', async (t) => {
  const rootDir = await makeTempDirectory('mvnwb-stale-')
  t.after(() => fs.rm(rootDir, { recursive: true, force: true }))
  await writeFiles(rootDir, {
    'agg/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>agg</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>a</module><module>b</module></modules></project>`,
    'agg/a/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>a</artifactId><version>1.0</version></project>',
    'agg/b/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>b</artifactId><version>1.0</version></project>',
  })
  const scan = await scanWorkspace(rootDir, { env: cleanEnvironment(), envPath: '' })
  const root = scan.mavenRoots[0]
  const plan = mavenRootInstallPlan({
    cwd: rootDir,
    rootId: root.id,
    pomRelative: root.pomRelative,
    directoryRelative: root.directoryRelative,
    skipTests: true,
    installable: true,
    aggregatorModules: root.planMeta.aggregatorModules,
    staticModulePoms: root.planMeta.staticModulePoms,
  })
  let spawnCount = 0
  const manager = new PackageTaskManager({
    resolveToolchain: async () => ({ ok: true, executable: process.execPath, args: ['-e', ''] }),
    spawnImpl: () => { spawnCount += 1; throw new Error('must not spawn') },
  })
  t.after(() => manager.dispose())
  await fs.writeFile(path.join(rootDir, 'agg', 'pom.xml'), `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>agg</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>a</module><module>b</module><module>ghost</module></modules></project>`)
  await assert.rejects(manager.start('ws', 'root-task', plan, rootDir), (error) => error.code === 'PACKAGE_PLAN_STALE')
  assert.equal(spawnCount, 0)
  // Restore the POM, then replace a declared module directory with an external junction/symlink.
  await fs.writeFile(path.join(rootDir, 'agg', 'pom.xml'), `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>agg</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>a</module><module>b</module></modules></project>`)
  const outside = await makeTempDirectory('mvnwb-stale-outside-')
  t.after(() => fs.rm(outside, { recursive: true, force: true }))
  await fs.writeFile(path.join(outside, 'pom.xml'), '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>b</artifactId><version>1.0</version></project>')
  await fs.rm(path.join(rootDir, 'agg', 'b'), { recursive: true, force: true })
  try {
    await fs.symlink(outside, path.join(rootDir, 'agg', 'b'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    t.skip(`cannot create a junction/symlink fixture for stale module validation: ${error.code || error.message}`)
    return
  }
  await assert.rejects(manager.start('ws', 'root-task', plan, rootDir), (error) => error.code === 'LAUNCH_PATH_REJECTED')
  assert.equal(spawnCount, 0, 'linked module POM is rejected before spawn')
})

test('Maven preferences persist per workspace and sanitize the public catalog response', async (t) => {
  const host = await setupDeck(t, {
    one: { sessions: ['s1'], files: nestedReactorFiles() },
    two: { sessions: ['s2'], files: nestedReactorFiles() },
  })
  const one = ok(await host.call({ action: 'catalog', sessionId: 's1' }))
  const two = ok(await host.call({ action: 'catalog', sessionId: 's2' }))
  assert.equal(one.mavenWorkbench.skipTests, true)
  assert.equal(one.mavenRoots[0].pomRelative, 'agg/pom.xml')
  assert.equal(one.mavenWorkbench.selectedRootId, one.mavenWorkbench.defaultRootId)
  const rootId = one.mavenRoots[0].id
  const saved = ok(await host.call({ action: 'mavenPrefsSave', sessionId: 's1', rootId, skipTests: false }))
  assert.equal(saved.mavenWorkbench.skipTests, false)
  assert.equal(saved.mavenWorkbench.selectedRootId, rootId)
  const oneAgain = ok(await host.call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(oneAgain.mavenWorkbench.skipTests, false)
  const twoAgain = ok(await host.call({ action: 'catalog', sessionId: 's2' }))
  assert.equal(twoAgain.mavenWorkbench.skipTests, true, 'skip-tests preference is workspace-scoped')
  const raw = await host.call({ action: 'mavenPrefsSave', sessionId: 's1', rootId: 'maven-root-0000000000000000', skipTests: true })
  assert.equal(raw.status, 404)
  assert.equal(raw.payload.error.code, 'MAVEN_ROOT_NOT_FOUND')
  const badSchema = await host.call({ action: 'mavenInstall', sessionId: 's1', rootId, skipTests: 'true' })
  assert.equal(badSchema.status, 400)
  for (const extra of [{ command: 'calc' }, { args: ['install'] }, { pomPath: 'other/pom.xml' }, { cwd: '..' }]) {
    const response = await host.call({ action: 'mavenInstall', sessionId: 's1', rootId, skipTests: true, ...extra })
    assert.equal(response.status, 400)
  }
  const publicJson = JSON.stringify(one)
  for (const forbidden of ['launch', 'cwd', 'planMeta', 'aggregatorModules', 'staticModulePoms']) {
    assert.equal(publicJson.includes(`"${forbidden}"`), false, `${forbidden} must not reach the browser`)
  }
})

test('configured Maven/JDK replaces an empty PATH for Maven run, spawns the verified classworlds java.exe with JAVA_HOME and settings, and never invokes a shell', { timeout: 60000 }, async (t) => {
  const javaHome = javaHomeFromRuntime()
  if (!javaHome) {
    t.skip('a local JDK is unavailable for the fake classworlds run fixture')
    return
  }
  const base = await makeTempDirectory('mvnwb-run-')
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const fakeMaven = await buildFakeRunMaven(base, javaHome)
  if (!fakeMaven) {
    t.skip('javac/jar are unavailable for the fake classworlds run fixture')
    return
  }
  const env = cleanEnvironment()
  const captured = []
  const manager = new ServiceProcessManager({
    tempRoot: path.join(base, 'runner'),
    graceMs: 500,
    killGraceMs: 500,
    spawnImpl: (executable, args, options) => {
      captured.push({ executable, args, options })
      return spawn(executable, args, options)
    },
  })
  const host = await setupDeck(t, {
    one: {
      sessions: ['s1'],
      files: {
        'agg/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>agg</artifactId><version>1.0</version><packaging>pom</packaging><modules><module>app</module></modules></project>`,
        'agg/app/pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>app</artifactId><version>1.0</version></project>',
        'agg/app/src/main/java/demo/Main.java': 'package demo; public class Main { public static void main(String[] args) {} }',
      },
    },
  }, {
    manager,
    scanOptions: { env, envPath: '' },
    packageManagerOptions: { env, envPath: '' },
  })
  const settingsFile = path.join(base, 'settings 用户.xml')
  await fs.writeFile(settingsFile, '<settings/>', 'utf8')
  const { call } = host
  const initial = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const service = initial.services.find((entry) => entry.name === 'Main')
  assert.ok(service)
  assert.equal(initial.maven.resolved.ok, false)
  assert.equal(initial.maven.resolved.reason, 'missing-tool')
  assert.deepEqual(initial.maven.resolved.missingTools, ['mvn', 'java'])
  assert.ok(service.missingTools.includes('mvn'))
  const denied = await call({ action: 'start', sessionId: 's1', serviceId: service.id })
  assert.equal(denied.status, 409)
  assert.equal(denied.payload.error.code, 'MISSING_TOOL')
  assert.equal(captured.length, 0)

  ok(await call({
    action: 'mavenSettingsSave', sessionId: 's1',
    mavenHome: fakeMaven.home, javaHome, userSettings: settingsFile,
  }))
  const configured = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(configured.maven.resolved.ok, true)
  assert.equal(configured.maven.resolved.mavenSource, 'configured')
  assert.equal(configured.maven.resolved.javaSource, 'configured')
  assert.equal(configured.maven.resolved.route, 'classworlds')
  assert.equal(configured.services.find((entry) => entry.name === 'Main').missingTools.length, 0)

  // A configured but structurally broken Maven is a real settings error, not "missing on PATH".
  await fs.rm(path.join(fakeMaven.home, 'bin', 'mvn.cmd'))
  const broken = ok(await call({ action: 'catalog', sessionId: 's1' }))
  assert.equal(broken.maven.resolved.ok, false)
  assert.equal(broken.maven.resolved.reason, 'invalid-maven-home')
  assert.equal(broken.maven.resolved.field, 'mavenHome')
  const brokenStart = await call({ action: 'start', sessionId: 's1', serviceId: service.id })
  assert.equal(brokenStart.status, 409)
  assert.equal(brokenStart.payload.error.code, 'MAVEN_TOOLCHAIN_UNAVAILABLE')
  assert.equal(brokenStart.payload.error.details.reason, 'invalid-maven-home')
  await fs.writeFile(path.join(fakeMaven.home, 'bin', 'mvn.cmd'), '@echo off\r\n')

  const started = ok(await call({ action: 'start', sessionId: 's1', serviceId: service.id }))
  assert.match(started.states[service.id].status, /^(?:starting|running)$/)
  await waitFor(async () => {
    const sync = ok(await call({ action: 'sync', sessionId: 's1' }))
    return sync.states[service.id]?.status === 'exited'
  }, { timeoutMs: 15000, message: 'fake classworlds Maven run did not exit' })
  const logResult = host.manager.logs('ws-one', service.id, {})
  assert.equal(logResult.state.exitCode, 0)
  const log = logResult.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(log, /FAKE_MAVEN_RUN_ARGS/)
  assert.match(log, /FAKE_MAVEN_RUN_DONE/)
  const launches = captured.filter((item) => path.basename(item.executable).toLowerCase() !== 'taskkill')
  assert.equal(launches.length, 1, JSON.stringify(captured.map((item) => ({ executable: item.executable, args: item.args.slice(0, 8), shell: item.options?.shell }))))
  assert.ok(captured.every((item) => item.options?.shell === false))
  const callRecord = launches[0]
  const expectedJava = await fs.realpath(path.join(javaHome, 'bin', 'java.exe'))
  assert.equal(await fs.realpath(callRecord.executable), expectedJava)
  assert.equal(path.extname(callRecord.executable).toLowerCase(), '.exe')
  assert.equal(callRecord.options.shell, false)
  assert.equal(callRecord.options.windowsHide, true)
  assert.equal(callRecord.options.env.JAVA_HOME, await fs.realpath(javaHome))
  const args = callRecord.args
  assert.equal(args[0], '-classpath')
  assert.equal(await fs.realpath(args[1]), await fs.realpath(fakeMaven.jarPath))
  assert.equal(args[2], `-Dclassworlds.conf=${await fs.realpath(path.join(fakeMaven.home, 'bin', 'm2.conf'))}`)
  assert.equal(args[3], `-Dmaven.home=${await fs.realpath(fakeMaven.home)}`)
  assert.ok(args[4].startsWith('-Dmaven.multiModuleProjectDirectory='))
  assert.equal(args[5], '-Dfile.encoding=UTF-8')
  assert.equal(args[6], 'org.codehaus.plexus.classworlds.launcher.Launcher')
  assert.deepEqual(args.slice(7), [
    '-s', await fs.realpath(settingsFile),
    '-f', 'agg/app/pom.xml', 'compile', 'exec:java', '-Dexec.mainClass=demo.Main',
  ])
  assert.ok(args.every((arg) => typeof arg === 'string'))
  assert.equal(args.some((arg) => /\.(?:cmd|bat)$/i.test(arg) || /\bcmd\.exe\b/i.test(arg)), false)
})

test('Maven launcher and Spring Boot fork UTF-8 defaults preserve scoped environment flags, POM/profile arguments, and explicit encodings', async (t) => {
  const base = await makeTempDirectory('mvnwb-encoding-')
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const mavenHome = await createFakeMavenHome(base)
  const javaHome = await createFakeJdk(base)
  const settings = { mavenHome, javaHome, userSettings: '' }
  const baseArgs = ['-f', 'pom.xml', 'spring-boot:run', '-Dspring-boot.run.main-class=review.BootApplication']
  const service = {
    group: 'spring-boot-maven',
    launch: { kind: 'spawn', executable: 'mvn', args: baseArgs, cwd: base, env: {} },
  }
  const resolve = (entry, env) => resolveMavenRunLaunch(entry, settings, {
    workspaceRoot: base, platform: 'win32', env, envPath: '',
  })

  // Windows env keys are case-insensitive. Existing unrelated tool options
  // survive and stay under their original spelling; the default is appended.
  const inherited = await resolve(service, {
    PATH: '', Java_Tool_Options: '-Dreview.parent=保留 -Xmx256m',
  })
  assert.equal(inherited.ok, true)
  assert.equal(inherited.launch.args[5], '-Dfile.encoding=UTF-8')
  assert.equal(inherited.launch.args[6], 'org.codehaus.plexus.classworlds.launcher.Launcher')
  assert.deepEqual(inherited.launch.args.slice(7), baseArgs)
  assert.equal(inherited.launch.args.some((arg) => arg.includes('spring-boot.run.jvmArguments')), false,
    'POM jvmArguments/configuration must not be replaced by a command-line override')
  assert.equal(inherited.launch.env.Java_Tool_Options, '-Dreview.parent=保留 -Xmx256m -Dfile.encoding=UTF-8')
  assert.equal(Object.keys(inherited.launch.env).filter((key) => key.toLowerCase() === 'java_tool_options').length, 1)

  // An explicit encoding already present in the scoped environment is not overwritten.
  const explicitParent = await resolve(service, {
    PATH: '', JAVA_TOOL_OPTIONS: '-Dreview.parent=保留 -Dfile.encoding=GBK',
  })
  assert.equal(explicitParent.launch.env.JAVA_TOOL_OPTIONS, undefined,
    'the parent option remains inherited unchanged instead of being replaced')
  assert.equal(explicitParent.launch.env.Java_Tool_Options, undefined)

  // A profile/run-config explicit encoding stays in the Maven profile arguments
  // and suppresses the fork default; user JVM arguments are never dropped.
  const explicitArg = '-Dspring-boot.run.jvmArguments=-Dfile.encoding=GBK -Dreview.profile=保留'
  const explicitProfile = await resolve({
    ...service,
    launch: { ...service.launch, args: [...baseArgs, explicitArg] },
  }, { PATH: '', JAVA_TOOL_OPTIONS: '-Dreview.parent=保留' })
  assert.equal(explicitProfile.launch.env.JAVA_TOOL_OPTIONS, undefined)
  assert.ok(explicitProfile.launch.args.includes(explicitArg))

  // exec:java has no Spring Boot fork; it only needs the Maven JVM option.
  const exec = await resolve({
    group: 'java-maven',
    launch: { ...service.launch, args: ['-f', 'pom.xml', 'compile', 'exec:java', '-Dexec.mainClass=review.BootApplication'] },
  }, { PATH: '' })
  assert.equal(exec.launch.args[5], '-Dfile.encoding=UTF-8')
  assert.equal(exec.launch.env.JAVA_TOOL_OPTIONS, undefined)

  // POSIX direct Maven launchers keep an existing MAVEN_OPTS and do not
  // override an explicit encoding already in it.
  const directToolchain = {
    ok: true, route: 'direct', mavenHome, mvnPath: path.join(mavenHome, 'bin', 'mvn'),
    classworldsJar: path.join(mavenHome, 'boot', 'plexus-classworlds-2.9.0.jar'),
    m2Conf: path.join(mavenHome, 'bin', 'm2.conf'), javaPath: path.join(javaHome, 'bin', 'java'),
    userSettings: null, env: {},
  }
  const direct = await buildMavenInvocation(directToolchain, ['-B', '-f', 'pom.xml', 'package'], {
    cwd: base, workspaceRoot: base, env: { MAVEN_OPTS: '-Xmx512m' }, platform: 'linux',
  })
  assert.equal(direct.args.includes('-Dfile.encoding=UTF-8'), false)
  assert.equal(direct.env.MAVEN_OPTS, '-Xmx512m -Dfile.encoding=UTF-8')
  const directExplicit = await buildMavenInvocation(directToolchain, ['-B', '-f', 'pom.xml', 'package'], {
    cwd: base, workspaceRoot: base, env: { MAVEN_OPTS: '-Xmx512m -Dfile.encoding=GBK' }, platform: 'linux',
  })
  assert.equal(directExplicit.args.includes('-Dfile.encoding=UTF-8'), false)
  assert.equal(directExplicit.env.MAVEN_OPTS, undefined, 'existing explicit MAVEN_OPTS is inherited unchanged')
})
