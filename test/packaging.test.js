import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { handleApiRequest } from '../lib/api.js'
import { PackageTaskManager } from '../lib/package-manager.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { findExecutable } from '../lib/tooling.js'
import { scanWorkspace } from '../lib/scanner.js'
import { makeTempDirectory, waitFor, writeFiles } from './helpers.js'

function envWithPath(pathValue) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'path') delete env[key]
  }
  env.PATH = pathValue
  return env
}

async function setupDeck(t, spec, options = {}) {
  const workspaces = []
  const roots = new Map()
  const sessions = new Map()
  const sessionWorkspace = new Map()
  for (const [key, workspace] of Object.entries(spec)) {
    const root = workspace.root ?? await makeTempDirectory(workspace.prefix ?? `pack-${key}-`)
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
  const tempRoot = await makeTempDirectory('pack-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const manager = new ServiceProcessManager({ tempRoot: path.join(tempRoot, 'run'), graceMs: 500, killGraceMs: 500 })
  const packageManager = options.packageManager ?? new PackageTaskManager({
    ...(options.packageManagerOptions ?? {}),
    graceMs: 500,
    killGraceMs: 500,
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
  return { roots, manager, packageManager, deck, call }
}

async function waitForPackage(call, sessionId, serviceId, statuses, timeoutMs = 30000) {
  const expected = new Set(Array.isArray(statuses) ? statuses : [statuses])
  let last
  await waitFor(async () => {
    const response = await call({ action: 'sync', sessionId, packageWatch: { serviceId, after: 0 } })
    last = response
    if (!response.payload.ok) return false
    return expected.has(response.payload.data.packageWatch.state.status)
  }, { timeoutMs, message: `package ${serviceId} did not reach ${[...expected].join('/')}` })
  return last
}

function ok(response) {
  assert.equal(response.status, 200, JSON.stringify(response.payload))
  assert.equal(response.payload.ok, true, JSON.stringify(response.payload))
  return response.payload.data
}

const nodeBuildScript = (fileBase, marker, delayMs = 0) => `const fs = require('fs')
const path = require('path')
fs.mkdirSync('dist', { recursive: true })
fs.appendFileSync('runs.log', process.cwd() + '\\n')
setTimeout(() => {
  fs.writeFileSync(path.join('dist', '${fileBase}.txt'), '${marker} ' + process.cwd())
  console.log('${marker}_BUILD_DONE')
}, ${delayMs})
`

async function realNodeManagersAvailable() {
  const [pnpm, npm] = await Promise.all([
    findExecutable('pnpm', { platform: process.platform, env: process.env }),
    findExecutable('npm', { platform: process.platform, env: process.env }),
  ])
  return Boolean(pnpm && npm)
}

test('Node packaging plans use exact build:<target> for discovered dev:<target>, then fall back to declared build', async (t) => {
  const root = await makeTempDirectory('pack-plan-')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await writeFiles(root, {
    'target-only/package.json': JSON.stringify({
      name: 'target-only',
      packageManager: 'pnpm@9.0.0',
      scripts: { 'dev:mp-weixin': 'node dev.cjs', 'build:mp-weixin': 'node build.cjs' },
    }),
    'target-only/index.html': '<div id="app"></div>',
    'prefer-target/package.json': JSON.stringify({
      name: 'prefer-target',
      packageManager: 'pnpm@9.0.0',
      scripts: { 'dev:mini': 'node dev.cjs', build: 'node plain-build.cjs', 'build:mini': 'node mini-build.cjs' },
    }),
    'prefer-target/index.html': '<div id="app"></div>',
    'fallback/package.json': JSON.stringify({
      name: 'fallback',
      packageManager: 'npm@10.0.0',
      scripts: { 'dev:web': 'node dev.cjs', build: 'node build.cjs' },
    }),
    'fallback/index.html': '<div id="app"></div>',
    'no-build/package.json': JSON.stringify({
      name: 'no-build',
      scripts: { 'dev:mp-weixin': 'node dev.cjs' },
    }),
    'no-build/index.html': '<div id="app"></div>',
  })
  const result = await scanWorkspace(root)
  const byPath = Object.fromEntries(result.publicServices.map((service) => [service.relativePath, service]))
  assert.equal(byPath['target-only'].package.available, true)
  assert.equal(byPath['target-only'].package.command, 'pnpm run build:mp-weixin')
  assert.equal(byPath['prefer-target'].package.command, 'pnpm run build:mini')
  assert.equal(byPath.fallback.package.command, 'npm run build')
  assert.equal(byPath['no-build'].package.supported, false)
  assert.equal(byPath['no-build'].package.reason, 'no-build-script')
  assert.equal(byPath['no-build'].package.command, null)
  for (const service of result.services) {
    if (service.relativePath === 'no-build') continue
    const script = service.packagePlan.script
    assert.match(script, /^build(?::[A-Za-z0-9._@-]+)?$/)
    assert.deepEqual(service.packagePlan.args, ['run', script])
  }
})

test('real npm/pnpm Node packaging runs through Host tasks, deduplicates a shared build, reports failures independently, and cleans up', { timeout: 120000 }, async (t) => {
  if (!(await realNodeManagersAvailable())) {
    t.skip('npm and pnpm real shims are unavailable on this machine')
    return
  }
  const root = await makeTempDirectory('pack 中文 & space-')
  const host = await setupDeck(t, {
    one: {
      sessions: ['s1'],
      root,
      files: {
        'apps/uniapp/package.json': JSON.stringify({
          name: 'uniapp',
          packageManager: 'pnpm@9.0.0',
          scripts: { 'dev:mp-weixin': 'node -e "console.log(1)"', 'build:mp-weixin': 'node build.cjs' },
        }),
        'apps/uniapp/index.html': '<div id="app"></div>',
        'apps/uniapp/build.cjs': nodeBuildScript('uniapp', 'UNIAPP', 1200),
        'apps/web/package.json': JSON.stringify({
          name: 'web',
          packageManager: 'npm@10.8.2',
          scripts: { dev: 'node server.cjs', build: 'node build.cjs' },
        }),
        'apps/web/index.html': '<div id="app"></div>',
        'apps/web/build.cjs': nodeBuildScript('web', 'WEB', 0),
        'apps/fail/package.json': JSON.stringify({
          name: 'fail-build',
          packageManager: 'pnpm@9.0.0',
          scripts: { dev: 'node server.cjs', build: 'node fail.cjs' },
        }),
        'apps/fail/index.html': '<div id="app"></div>',
        'apps/fail/fail.cjs': "console.log('FAIL_BUILD_RAN'); process.exit(3)\n",
        'plain/src/Main.java': `public class Main {
          public static void main(String[] args) throws Exception {
            System.out.println("RUNNER_READY");
            Thread.sleep(60000);
          }
        }`,
      },
    },
  })
  const { call, manager } = host
  const catalog = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const uniapp = catalog.services.find((service) => service.relativePath === 'apps/uniapp')
  const web = catalog.services.find((service) => service.relativePath === 'apps/web')
  const fail = catalog.services.find((service) => service.relativePath === 'apps/fail')
  const runner = catalog.services.find((service) => service.name === 'Main')
  assert.ok(uniapp && web && fail && runner)
  assert.equal(uniapp.package.command, 'pnpm run build:mp-weixin')
  assert.equal(uniapp.package.available, true, JSON.stringify(uniapp.package))
  assert.equal(web.package.command, 'npm run build')
  assert.equal(web.package.available, true, JSON.stringify(web.package))
  assert.equal(catalog.packageStates[uniapp.id].status, 'idle')
  assert.equal(JSON.stringify(catalog).includes('"launch"'), false)
  assert.equal((await call({ action: 'package', sessionId: 's1', serviceId: uniapp.id, command: 'evil' })).status, 400)

  const startedAt = Date.now()
  const [first, second] = await Promise.all([
    call({ action: 'package', sessionId: 's1', serviceId: uniapp.id }),
    call({ action: 'package', sessionId: 's1', serviceId: uniapp.id }),
  ])
  const firstData = ok(first)
  const secondData = ok(second)
  assert.deepEqual([firstData.shared, secondData.shared].sort(), [false, true], 'duplicate package clicks share one active task')
  assert.match(firstData.packageWatch.state.status, /^(?:starting|running)$/)
  assert.ok(firstData.packageWatch.state.startedAt >= startedAt)
  const done = await waitForPackage(call, 's1', uniapp.id, 'succeeded')
  const watch = done.payload.data.packageWatch
  assert.equal(watch.state.exitCode, 0)
  const text = watch.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(text, /UNIAPP_BUILD_DONE/)
  assert.match(text, /\[package succeeded\]/)
  const artifact = await fs.readFile(path.join(root, 'apps', 'uniapp', 'dist', 'uniapp.txt'), 'utf8')
  assert.match(artifact, /UNIAPP_BUILD_DONE|UNIAPP /)
  assert.ok(artifact.includes(root.split(path.sep).pop()))
  const runs = await fs.readFile(path.join(root, 'apps', 'uniapp', 'runs.log'), 'utf8')
  assert.equal(runs.trim().split(/\r?\n/).filter(Boolean).length, 1, 'duplicate request spawned only one build process')
  assert.equal(manager.state('ws-one', uniapp.id).status, 'idle', 'packaging never starts the run process')

  const webStarted = ok(await call({ action: 'package', sessionId: 's1', serviceId: web.id }))
  assert.equal(webStarted.shared, false)
  const webDone = await waitForPackage(call, 's1', web.id, 'succeeded')
  const webArtifact = await fs.readFile(path.join(root, 'apps', 'web', 'dist', 'web.txt'), 'utf8')
  assert.match(webArtifact, /^WEB /)
  assert.match(webDone.payload.data.packageWatch.logs.entries.map((entry) => entry.text).join('\n'), /WEB_BUILD_DONE/)

  // A failed build stays independent from a live run process.
  const runStarted = ok(await call({ action: 'start', sessionId: 's1', serviceId: runner.id }))
  assert.equal(runStarted.states[runner.id].status, 'starting')
  await waitFor(() => manager.state('ws-one', runner.id).status === 'running', { timeoutMs: 20000, message: 'plain Java runner did not start' })
  const runningPid = manager.state('ws-one', runner.id).pid
  const failStarted = ok(await call({ action: 'package', sessionId: 's1', serviceId: fail.id }))
  assert.equal(failStarted.shared, false)
  const failed = await waitForPackage(call, 's1', fail.id, 'failed')
  const failWatch = failed.payload.data.packageWatch
  assert.equal(failWatch.state.exitCode, 3)
  const failLog = failWatch.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(failLog, /FAIL_BUILD_RAN/)
  assert.match(failLog, /\[package failed\]/)
  assert.match(failLog, /exit code 3/)
  assert.equal(manager.state('ws-one', runner.id).status, 'running')
  assert.equal(manager.state('ws-one', runner.id).pid, runningPid)
  const runnerLog = await call({ action: 'sync', sessionId: 's1', watch: { serviceId: runner.id, after: 0 } })
  assert.match(runnerLog.payload.data.watch.logs.entries.map((entry) => entry.text).join('\n'), /RUNNER_READY/)
  await call({ action: 'stop', sessionId: 's1', serviceId: runner.id })
})

test('packaging states, logs, and artifacts remain isolated between workspaces with the same build plan key', { timeout: 90000 }, async (t) => {
  if (!(await realNodeManagersAvailable())) {
    t.skip('npm and pnpm real shims are unavailable on this machine')
    return
  }
  const makeFiles = (marker) => ({
    'apps/site/package.json': JSON.stringify({
      name: 'site',
      packageManager: 'pnpm@9.0.0',
      scripts: { dev: 'node server.cjs', build: 'node build.cjs' },
    }),
    'apps/site/index.html': '<div id="app"></div>',
    'apps/site/build.cjs': nodeBuildScript(marker.toLowerCase(), marker, 150),
  })
  const host = await setupDeck(t, {
    alpha: { sessions: ['a1'], prefix: 'pack-iso-a-', files: makeFiles('ALPHA') },
    beta: { sessions: ['b1'], prefix: 'pack-iso-b-', files: makeFiles('BETA') },
  })
  const { call, roots } = host
  const alphaService = ok(await call({ action: 'catalog', sessionId: 'a1' })).services.find((service) => service.relativePath === 'apps/site')
  const betaService = ok(await call({ action: 'catalog', sessionId: 'b1' })).services.find((service) => service.relativePath === 'apps/site')
  assert.equal(alphaService.id, betaService.id, 'same relative layout yields the same plan/service id')
  assert.equal(alphaService.package.command, betaService.package.command)

  assert.equal(ok(await call({ action: 'package', sessionId: 'a1', serviceId: alphaService.id })).shared, false)
  await waitForPackage(call, 'a1', alphaService.id, 'succeeded')
  const betaState = ok(await call({ action: 'sync', sessionId: 'b1', packageWatch: { serviceId: betaService.id, after: 0 } }))
  assert.equal(betaState.packageWatch.state.status, 'idle', 'workspace B does not observe workspace A packaging')
  assert.equal(betaState.packageWatch.logs.entries.length, 0)

  assert.equal(ok(await call({ action: 'package', sessionId: 'b1', serviceId: betaService.id })).shared, false)
  const betaDone = await waitForPackage(call, 'b1', betaService.id, 'succeeded')
  const betaLog = betaDone.payload.data.packageWatch.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(betaLog, /BETA_BUILD_DONE/)
  assert.equal(betaLog.includes('ALPHA_BUILD_DONE'), false)
  assert.match(await fs.readFile(path.join(roots.get('alpha'), 'apps', 'site', 'dist', 'alpha.txt'), 'utf8'), /^ALPHA /)
  assert.match(await fs.readFile(path.join(roots.get('beta'), 'apps', 'site', 'dist', 'beta.txt'), 'utf8'), /^BETA /)
  const alphaAgain = ok(await call({ action: 'sync', sessionId: 'a1', packageWatch: { serviceId: alphaService.id, after: 0 } }))
  assert.equal(alphaAgain.packageWatch.state.status, 'succeeded', 'workspace A keeps its own completed result')
})

test('real .NET packaging runs dotnet publish -c Release for a local artifact and reports the expected output directory', { timeout: 180000 }, async (t) => {
  const dotnet = await findExecutable('dotnet', { platform: process.platform, env: process.env })
  if (!dotnet) {
    t.skip('dotnet is unavailable on this machine')
    return
  }
  const versionResult = spawnSync(dotnet, ['--version'], { encoding: 'utf8', shell: false })
  const major = /^(\d+)\./.exec(String(versionResult.stdout || '').trim())?.[1]
  if (versionResult.status !== 0 || !major) {
    t.skip('dotnet SDK version could not be determined')
    return
  }
  const framework = `net${major}.0`
  const host = await setupDeck(t, {
    one: {
      sessions: ['s1'],
      prefix: 'pack-dotnet-',
      files: {
        'panel/Panel.csproj': `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>${framework}</TargetFramework></PropertyGroup></Project>`,
        'panel/Program.cs': 'using System; class Program { static void Main() { Console.WriteLine("DOTNET_BUILD_DONE"); } }\n',
      },
    },
  })
  const { call, roots } = host
  const catalog = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const panel = catalog.services.find((service) => service.name === 'Panel · dotnet')
  assert.ok(panel)
  assert.equal(panel.package.kind, 'dotnet')
  assert.equal(panel.package.command, 'dotnet publish panel/Panel.csproj -c Release')
  assert.equal(panel.package.available, true, JSON.stringify(panel.package))
  assert.deepEqual(panel.package.expectedOutput, {
    path: `panel/bin/Release/${framework}/publish`,
    kind: 'expected',
    reason: 'dotnet-default',
  })
  const started = ok(await call({ action: 'package', sessionId: 's1', serviceId: panel.id }))
  assert.equal(started.shared, false)
  const done = await waitForPackage(call, 's1', panel.id, ['succeeded', 'failed'])
  assert.equal(done.payload.data.packageWatch.state.status, 'succeeded',
    done.payload.data.packageWatch.logs.entries.map((entry) => entry.text).join('\n'))
  const log = done.payload.data.packageWatch.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(log, /\[package succeeded\]/)
  const publishDirectory = path.join(roots.get('one'), 'panel', 'bin', 'Release', framework, 'publish')
  assert.ok((await fs.stat(path.join(publishDirectory, 'Panel.dll'))).isFile(), 'dotnet publish wrote its local artifact')
})

function javaHomeFromRuntime() {
  const result = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' })
  if (result.status !== 0) return null
  const output = `${result.stdout || ''}\n${result.stderr || ''}`
  const match = /java\.home\s*=\s*(.+)/.exec(output)
  return match ? match[1].trim() : null
}

async function buildFakeMaven(tempRoot) {
  const javaHome = javaHomeFromRuntime()
  if (!javaHome) return null
  const jarTool = path.join(javaHome, 'bin', process.platform === 'win32' ? 'jar.exe' : 'jar')
  if (!(await fs.stat(jarTool).catch(() => null))) return null
  const home = path.join(tempRoot, 'tools', 'mvn')
  const bin = path.join(home, 'bin')
  const classes = path.join(tempRoot, 'fake-maven-classes')
  const sourceDir = path.join(tempRoot, 'fake-maven-src')
  const source = path.join(sourceDir, 'org', 'codehaus', 'plexus', 'classworlds', 'launcher', 'Launcher.java')
  await fs.mkdir(bin, { recursive: true })
  await fs.mkdir(path.join(home, 'boot'), { recursive: true })
  await fs.writeFile(path.join(bin, 'mvn.cmd'), '@echo off\r\nrem fake Maven shim for packaging tests\r\n')
  await fs.writeFile(path.join(bin, 'm2.conf'), 'main is fake\n')
  await fs.mkdir(path.dirname(source), { recursive: true })
  await fs.writeFile(source, `package org.codehaus.plexus.classworlds.launcher;
import java.nio.file.*;
public class Launcher {
  public static void main(String[] args) throws Exception {
    String cwd = System.getProperty("user.dir");
    String pom = null;
    String module = null;
    boolean selected = false;
    boolean packageGoal = false;
    for (int i = 0; i < args.length; i++) {
      if ("-f".equals(args[i]) && i + 1 < args.length) pom = args[++i];
      else if ("-pl".equals(args[i]) && i + 1 < args.length) module = args[++i];
      else if ("-am".equals(args[i])) selected = true;
      else if ("package".equals(args[i])) packageGoal = true;
    }
    System.out.println("FAKE_MAVEN_ARGS " + String.join("|", args));
    System.out.println("FAKE_MAVEN_BASE " + System.getProperty("maven.multiModuleProjectDirectory"));
    if (pom == null || module == null || !selected || !packageGoal) {
      System.out.println("FAKE_MAVEN_BAD_ARGS");
      System.exit(4);
    }
    Path reactorPom = Paths.get(cwd).resolve(pom).normalize();
    Path moduleDir = reactorPom.getParent().resolve(module).normalize();
    if (!Files.exists(moduleDir.resolve("pom.xml"))) {
      System.out.println("FAKE_MAVEN_MISSING_MODULE");
      System.exit(5);
    }
    if (Files.exists(moduleDir.resolve("FAIL_BUILD"))) {
      System.out.println("FAKE_MAVEN_FAILED");
      System.exit(2);
    }
    Path target = moduleDir.resolve("target");
    Files.createDirectories(target);
    Files.write(target.resolve("fake-artifact.txt"), ("fake-maven-artifact " + cwd + " " + String.join("|", args)).getBytes("UTF-8"));
    System.out.println("FAKE_MAVEN_DONE");
  }
}
`)
  const compile = spawnSync('javac', ['-encoding', 'UTF-8', '-d', classes, source], { encoding: 'utf8' })
  assert.equal(compile.status, 0, compile.stderr || compile.stdout)
  const jar = spawnSync(jarTool, ['cf', path.join(home, 'boot', 'plexus-classworlds-fake.jar'), '-C', classes, '.'], { encoding: 'utf8' })
  assert.equal(jar.status, 0, jar.stderr || jar.stdout)
  return { home, bin }
}

test('Maven reactor packaging uses the trusted reactor root and -pl/-am, validates module against the reactor POM directory, and is launchable through the Windows classworlds shim path', { timeout: 90000 }, async (t) => {
  const javaHome = javaHomeFromRuntime()
  if (process.platform !== 'win32' || !javaHome) {
    t.skip('the classworlds shim integration test exercises Windows mvn.cmd layouts')
    return
  }
  const tempRoot = await makeTempDirectory('pack-fake-mvn-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const fakeMaven = await buildFakeMaven(tempRoot)
  if (!fakeMaven) {
    t.skip('javac/jar or java runtime is unavailable')
    return
  }
  const envPath = [fakeMaven.bin, process.env.PATH || process.env.Path || ''].filter(Boolean).join(path.delimiter)
  const host = await setupDeck(t, {
    one: {
      sessions: ['s1'],
      files: {
        'reactor/pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>reactor</artifactId><version>1.0.0</version><packaging>pom</packaging><modules><module>app</module><module>lib</module></modules></project>`,
        'reactor/lib/pom.xml': `<project><modelVersion>4.0.0</modelVersion><parent><groupId>demo</groupId><artifactId>reactor</artifactId><version>1.0.0</version><relativePath>../pom.xml</relativePath></parent><artifactId>lib</artifactId></project>`,
        'reactor/app/pom.xml': `<project><modelVersion>4.0.0</modelVersion><parent><groupId>demo</groupId><artifactId>reactor</artifactId><version>1.0.0</version><relativePath>../pom.xml</relativePath></parent><artifactId>app</artifactId><dependencies><dependency><groupId>demo</groupId><artifactId>lib</artifactId><version>1.0.0</version></dependency></dependencies></project>`,
        'reactor/app/src/main/java/demo/AppApplication.java': `package demo; import org.springframework.boot.SpringApplication; import org.springframework.boot.autoconfigure.SpringBootApplication; @SpringBootApplication public class AppApplication { public static void main(String[] args) { SpringApplication.run(AppApplication.class, args); } }`,
        'reactor/.mvn/jvm.config': '-Xmx128m\n',
      },
    },
  }, {
    scanOptions: { envPath },
    packageManagerOptions: { envPath, env: envWithPath(envPath) },
  })
  const { call, roots } = host
  const catalog = ok(await call({ action: 'catalog', sessionId: 's1' }))
  const app = catalog.services.find((service) => service.name === 'AppApplication')
  assert.ok(app)
  assert.equal(app.group, 'spring-boot-maven')
  assert.equal(app.package.available, true, JSON.stringify(app.package))
  assert.equal(app.package.command, 'mvn -B -f reactor/pom.xml -pl app -am package')
  assert.deepEqual(app.package.expectedOutput, { path: 'reactor/app/target', kind: 'expected', reason: 'maven-default' })
  assert.deepEqual(app.missingTools, [], 'PATH mvn.cmd with a valid classworlds distribution now supports both Maven run and package planning')
  assert.equal(catalog.maven.resolved.ok, true)
  assert.equal(catalog.maven.resolved.mavenSource, 'path')
  assert.equal(catalog.maven.resolved.route, 'classworlds')
  assert.equal(catalog.mavenRoots.length, 1)
  assert.equal(catalog.mavenRoots[0].moduleCount, 2)
  assert.equal(catalog.mavenRoots[0].installable, true)

  const started = ok(await call({ action: 'package', sessionId: 's1', serviceId: app.id }))
  assert.equal(started.shared, false)
  const done = await waitForPackage(call, 's1', app.id, 'succeeded')
  const watch = done.payload.data.packageWatch
  const log = watch.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(log, /FAKE_MAVEN_DONE/)
  assert.match(log, /FAKE_MAVEN_ARGS -B\|-f\|reactor\/pom\.xml\|-pl\|app\|-am\|package/)
  const expectedBase = await fs.realpath(path.join(roots.get('one'), 'reactor'))
  const baseLine = log.split(/\r?\n/).find((line) => line.includes('FAKE_MAVEN_BASE '))
  assert.ok(baseLine)
  assert.equal(path.resolve(baseLine.slice(baseLine.indexOf('FAKE_MAVEN_BASE ') + 'FAKE_MAVEN_BASE '.length)), expectedBase)
  const artifact = await fs.readFile(path.join(roots.get('one'), 'reactor', 'app', 'target', 'fake-artifact.txt'), 'utf8')
  assert.match(artifact, /fake-maven-artifact/)

  await writeFiles(roots.get('one'), { 'reactor/app/FAIL_BUILD': 'fail\n' })
  const failedStart = ok(await call({ action: 'package', sessionId: 's1', serviceId: app.id }))
  assert.equal(failedStart.shared, false)
  const failed = await waitForPackage(call, 's1', app.id, 'failed')
  const failLog = failed.payload.data.packageWatch.logs.entries.map((entry) => entry.text).join('\n')
  assert.match(failLog, /FAKE_MAVEN_FAILED/)
  assert.match(failLog, /\[package failed\]/)
  assert.equal(failed.payload.data.packageWatch.state.exitCode, 2)
})

test('PackageTaskManager never spawns after dispose() completes during async plan/toolchain resolution', async () => {
  const workspace = await makeTempDirectory('pack-dispose-')
  try {
    await writeFiles(workspace, {
      'svc/package.json': JSON.stringify({ name: 'svc', scripts: { dev: 'node app.js', build: 'node build.js' } }),
      'svc/build.js': 'console.log(1)\n',
    })
    let release
    const gate = new Promise((resolve) => { release = resolve })
    let spawnCalls = 0
    const manager = new PackageTaskManager({
      platform: process.platform,
      env: process.env,
      spawnImpl: () => { spawnCalls += 1; throw new Error('spawn must not be called after dispose') },
      resolveToolchain: async () => {
        await gate
        return { ok: true, executable: 'node', args: [] }
      },
      graceMs: 50,
      killGraceMs: 50,
    })
    const plan = {
      key: 'node:svc:build',
      kind: 'node',
      packageManager: 'pnpm',
      script: 'build',
      supported: true,
      available: true,
      cwd: path.join(workspace, 'svc'),
      args: ['run', 'build'],
      command: 'pnpm run build',
    }
    const pending = manager.start('ws-dispose', 'svc-1', plan, workspace)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const disposing = manager.dispose()
    release()
    await disposing
    await assert.rejects(pending, (error) => error?.code === 'PLUGIN_DISPOSED')
    assert.equal(spawnCalls, 0)
    assert.equal(manager.stateForService('ws-dispose', 'svc-1').status, 'idle')
  } finally {
    await fs.rm(workspace, { recursive: true, force: true })
  }
})
