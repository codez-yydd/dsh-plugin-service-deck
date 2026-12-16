import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { handleApiRequest } from '../lib/api.js'
import { findExecutable } from '../lib/tooling.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { scanWorkspace } from '../lib/scanner.js'
import { createServiceDeckService } from '../lib/service-deck.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import { makeTempDirectory, makeWorkspace, waitFor } from './helpers.js'

async function cachedSpringBootVersion() {
  const base = path.join(os.homedir(), '.m2', 'repository', 'org', 'springframework', 'boot')
  const versions = await fs.readdir(path.join(base, 'spring-boot-starter-parent')).catch(() => [])
  const usable = []
  for (const version of versions) {
    const parent = path.join(base, 'spring-boot-starter-parent', version, `spring-boot-starter-parent-${version}.pom`)
    const web = path.join(base, 'spring-boot-starter-web', version)
    const plugin = path.join(base, 'spring-boot-maven-plugin', version)
    const buildpack = path.join(base, 'spring-boot-buildpack-platform', version, `spring-boot-buildpack-platform-${version}.jar`)
    const loaderTools = path.join(base, 'spring-boot-loader-tools', version, `spring-boot-loader-tools-${version}.jar`)
    try {
      await fs.access(parent)
      await fs.access(web)
      await fs.access(plugin)
      await fs.access(buildpack)
      await fs.access(loaderTools)
      usable.push(version)
    } catch {
      // This version is not complete in the local offline cache.
    }
  }
  usable.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return usable.at(-1)
}

test('real multi-module Spring Boot runs from the local Maven cache in offline mode', { timeout: 180000 }, async (t) => {
  if (process.platform === 'win32') {
    t.skip('This offline Spring Boot fixture exercises the POSIX Maven command path.')
    return
  }
  if (!(await findExecutable('mvn')) || !(await findExecutable('java'))) {
    t.skip('Maven and Java are required for the offline Spring Boot integration test')
    return
  }
  const version = await cachedSpringBootVersion()
  if (!version) {
    t.skip('No complete Spring Boot starter/plugin version was found in the local Maven cache')
    return
  }

  const made = await makeWorkspace({
    // Maven reads this from the working directory, keeping the run offline
    // while still reading the normal local repository cache.
    // Isolate both Maven settings layers from the user's Maven installation,
    // declare the repository ids present in the local cache, and keep offline
    // mode on. No user Maven file or local repository metadata is modified.
    '.mvn/maven.config': '-o\n-gs\n.mvn/global-settings.xml\n-s\n.mvn/settings.xml\n',
    '.mvn/global-settings.xml': `<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0">
      <profiles>
        <profile>
          <id>service-deck-offline-cache</id>
          <repositories>
            <repository><id>central</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></repository>
            <repository><id>public</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></repository>
          </repositories>
          <pluginRepositories>
            <pluginRepository><id>central</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></pluginRepository>
            <pluginRepository><id>public</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></pluginRepository>
          </pluginRepositories>
        </profile>
      </profiles>
      <activeProfiles><activeProfile>service-deck-offline-cache</activeProfile></activeProfiles>
    </settings>`,
    '.mvn/settings.xml': '<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"></settings>\n',
    'pom.xml': `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-parent</artifactId>
        <version>${version}</version>
        <relativePath/>
      </parent>
      <groupId>deck.sample</groupId><artifactId>boot-parent</artifactId><version>1.0.0</version>
      <packaging>pom</packaging>
      <modules><module>app</module></modules>
    </project>`,
    'app/pom.xml': `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent><groupId>deck.sample</groupId><artifactId>boot-parent</artifactId><version>1.0.0</version></parent>
      <artifactId>boot-app</artifactId>
      <dependencies>
        <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
      </dependencies>
      <build><plugins>
        <plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId></plugin>
      </plugins></build>
    </project>`,
    'app/src/main/java/deck/sample/DemoApplication.java': `package deck.sample;
      import org.springframework.boot.CommandLineRunner;
      import org.springframework.boot.SpringApplication;
      import org.springframework.boot.autoconfigure.SpringBootApplication;
      import org.springframework.context.annotation.Bean;

      @SpringBootApplication
      public class DemoApplication {
        public static void main(String[] args) {
          SpringApplication.run(DemoApplication.class, args);
        }

        @Bean
        CommandLineRunner ready() {
          return args -> System.out.println("BOOT_SAMPLE_READY");
        }
      }`,
    'app/src/main/resources/application.properties': 'server.port=0\nspring.main.banner-mode=off\nlogging.level.root=WARN\n',
  }, 'spring-boot-')
  t.after(() => made.cleanup())
  const tempRoot = await makeTempDirectory('spring-boot-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 1500 })
  t.after(() => manager.dispose())

  const scan = await scanWorkspace(made.root)
  const service = scan.services.find((candidate) => candidate.group === 'spring-boot-maven')
  assert.ok(service, 'the Spring Boot module should be discovered')
  assert.equal(service.relativePath, 'app')
  assert.match(service.command, /^mvn -f app\/pom\.xml spring-boot:run -Dspring-boot\.run\.main-class=deck\.sample\.DemoApplication$/)
  assert.deepEqual(service.missingTools, [])

  await manager.start('spring-boot-scope', service, made.root)
  const deadline = Date.now() + 120000
  const diagnosticTail = () => {
    const state = manager.state('spring-boot-scope', service.id)
    const text = manager.logs('spring-boot-scope', service.id, { epoch: state.logEpoch }).logs.entries
      .map((entry) => `[${entry.stream}] ${entry.text}`).join('\n')
    return { state, tail: text.split('\n').slice(-60).join('\n') }
  }
  let ready = false
  while (Date.now() < deadline) {
    const state = manager.state('spring-boot-scope', service.id)
    const text = manager.logs('spring-boot-scope', service.id, { epoch: state.logEpoch }).logs.entries.map((entry) => entry.text).join('\n')
    if (state.status === 'running' && text.includes('BOOT_SAMPLE_READY')) {
      ready = true
      break
    }
    if (state.status === 'exited' || state.status === 'stopped') {
      const diagnostic = diagnosticTail()
      assert.fail(`Spring Boot exited before BOOT_SAMPLE_READY (status=${state.status}, code=${state.exitCode}); tail:\n${diagnostic.tail}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (!ready) {
    const diagnostic = diagnosticTail()
    assert.fail(`Spring Boot did not print BOOT_SAMPLE_READY within 120s (status=${diagnostic.state.status}); tail:\n${diagnostic.tail}`)
  }

  const state = manager.state('spring-boot-scope', service.id)
  const text = manager.logs('spring-boot-scope', service.id, { epoch: state.logEpoch }).logs.entries.map((entry) => entry.text).join('\n')
  assert.match(text, /BOOT_SAMPLE_READY/)
  assert.ok(!text.includes('Downloading from'))
  await manager.stop('spring-boot-scope', service.id)
  await waitFor(() => manager.state('spring-boot-scope', service.id).status === 'stopped', { timeoutMs: 10000 })
  assert.equal(manager.state('spring-boot-scope', service.id).error, null)
})

function offlineBootConfigFixture(version) {
  return {
    '.mvn/maven.config': '-o\n-gs\n.mvn/global-settings.xml\n-s\n.mvn/settings.xml\n',
    '.mvn/global-settings.xml': `<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0">
      <profiles><profile><id>service-deck-offline-cache</id>
        <repositories>
          <repository><id>central</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></repository>
          <repository><id>public</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></repository>
        </repositories>
        <pluginRepositories>
          <pluginRepository><id>central</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></pluginRepository>
          <pluginRepository><id>public</id><url>https://repo.maven.apache.org/maven2</url><releases><enabled>true</enabled></releases><snapshots><enabled>false</enabled></snapshots></pluginRepository>
        </pluginRepositories>
      </profile></profiles>
      <activeProfiles><activeProfile>service-deck-offline-cache</activeProfile></activeProfiles>
    </settings>`,
    '.mvn/settings.xml': '<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"></settings>\n',
    'pom.xml': `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-parent</artifactId>
        <version>${version}</version>
        <relativePath/>
      </parent>
      <groupId>deck.sample</groupId><artifactId>boot-config-parent</artifactId><version>1.0.0</version>
      <packaging>pom</packaging>
      <modules><module>app</module></modules>
    </project>`,
    'app/pom.xml': `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent><groupId>deck.sample</groupId><artifactId>boot-config-parent</artifactId><version>1.0.0</version></parent>
      <artifactId>boot-config-app</artifactId>
      <dependencies>
        <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
      </dependencies>
      <build><plugins>
        <plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId></plugin>
      </plugins></build>
    </project>`,
    'app/src/main/java/deck/sample/DemoApplication.java': `package deck.sample;
      import java.nio.charset.StandardCharsets;
      import java.security.MessageDigest;
      import org.springframework.boot.CommandLineRunner;
      import org.springframework.boot.SpringApplication;
      import org.springframework.boot.autoconfigure.SpringBootApplication;
      import org.springframework.context.annotation.Bean;
      import org.springframework.core.env.Environment;

      @SpringBootApplication
      public class DemoApplication {
        public static void main(String[] args) {
          SpringApplication.run(DemoApplication.class, args);
        }

        @Bean
        CommandLineRunner ready(Environment environment) {
          return args -> {
            String envValue = System.getenv("PREVIEW_ENV");
            String envHash = "missing";
            if (envValue != null) {
              byte[] hash = MessageDigest.getInstance("SHA-256")
                .digest(envValue.getBytes(StandardCharsets.UTF_8));
              StringBuilder builder = new StringBuilder();
              for (byte octet : hash) builder.append(String.format("%02x", octet));
              envHash = builder.toString();
            }
            System.out.println("BOOT_CONFIG_READY profiles=" + String.join(",", environment.getActiveProfiles())
              + " port=" + environment.getProperty("local.server.port")
              + " profileValue=" + environment.getProperty("preview.profile")
              + " argValue=" + environment.getProperty("preview.arg")
              + " sysValue=" + System.getProperty("preview.sys")
              + " envHash=" + envHash);
            System.out.println("BOOT_CONFIG_ARGS " + String.join("|", args));
          };
        }
      }`,
    'app/src/main/resources/application.properties': 'server.port=0\nspring.main.banner-mode=off\nlogging.level.root=WARN\n',
    'app/src/main/resources/application-alpha.properties': 'preview.profile=alpha\n',
    'app/src/main/resources/application-beta.properties': 'preview.profile=beta\n',
  }
}

test('real Spring Boot: one main class runs two saved configurations with independent profiles, ports, args, JVM properties, and env', { timeout: 180000 }, async (t) => {
  if (process.platform === 'win32') {
    t.skip('This offline Spring Boot fixture exercises the POSIX Maven command path.')
    return
  }
  if (!(await findExecutable('mvn')) || !(await findExecutable('java'))) {
    t.skip('Maven and Java are required for the offline Spring Boot integration test')
    return
  }
  const version = await cachedSpringBootVersion()
  if (!version) {
    t.skip('No complete Spring Boot starter/plugin version was found in the local Maven cache')
    return
  }
  const made = await makeWorkspace(offlineBootConfigFixture(version), 'boot-config-')
  t.after(() => made.cleanup())
  const tempRoot = await makeTempDirectory('boot-config-temp-')
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }))
  const manager = new ServiceProcessManager({ tempRoot, graceMs: 800, killGraceMs: 1500 })
  t.after(() => manager.dispose())
  const workspaceId = 'ws-boot-config'
  const sessionId = 'boot-config-session'
  const resolveWorkspace = createWorkspaceResolver({
    sessions: { get: (id) => (id === sessionId ? { id } : undefined) },
    workspaceRegistry: {
      list: () => [{ id: workspaceId, title: 'boot-config', path: made.root, sessionIds: [sessionId] }],
    },
  })
  const deck = createServiceDeckService({ resolveWorkspace, manager, configDirectory: path.join(tempRoot, 'configs') })
  const call = async (body) => {
    const response = await handleApiRequest(new Request('http://localhost/api/serviceDeck', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }), deck)
    return { status: response.status, payload: await response.json() }
  }
  const ok = (result) => {
    assert.equal(result.status, 200, JSON.stringify(result.payload))
    return result.payload.data
  }
  const alphaHash = crypto.createHash('sha256').update('环境 alpha 值', 'utf8').digest('hex')
  const betaHash = crypto.createHash('sha256').update('环境 beta 值', 'utf8').digest('hex')
  const catalog = ok(await call({ action: 'catalog', sessionId }))
  const service = catalog.services.find((candidate) => candidate.group === 'spring-boot-maven')
  assert.ok(service)
  assert.equal(service.runConfig.mainClass, 'deck.sample.DemoApplication')
  assert.equal(service.runConfig.module, 'app')
  assert.equal(service.runConfig.capabilities.profiles, true)

  ok(await call({
    action: 'configSave', sessionId, serviceId: service.id,
    name: 'Boot Alpha', profiles: 'alpha',
    jvmOptions: '-Dpreview.sys="系统 alpha 值"',
    programArgs: '--preview.arg="你好 alpha 参数"\n--server.port=0',
    env: [{ key: 'PREVIEW_ENV', value: '环境 alpha 值' }],
  }))
  const clone = ok(await call({
    action: 'configCreate', sessionId, sourceServiceId: service.id,
    name: 'Boot Beta', profiles: 'beta',
    jvmOptions: '-Dpreview.sys="it\'s 系统 beta"',
    programArgs: '--preview.arg="it\'s 你好 beta"\n--server.port=0',
    env: [{ key: 'PREVIEW_ENV', value: '环境 beta 值' }],
  }))
  const scope = workspaceId
  // spring-boot:run runs resources/compile in the shared Maven project. Build
  // once before starting both configurations so their concurrent Maven runs do
  // not race while creating target/classes; the applications still start
  // concurrently afterward.
  const precompile = spawnSync('mvn', ['-f', 'app/pom.xml', 'compile'], { cwd: made.root, encoding: 'utf8', timeout: 120000 })
  assert.equal(precompile.status, 0, `Maven precompile failed\n${precompile.stdout}\n${precompile.stderr}`)
  const logOf = (serviceId) => {
    const state = manager.state(scope, serviceId)
    return manager.logs(scope, serviceId, { epoch: state.logEpoch }).logs.entries
      .map((entry) => entry.text).join('\n')
  }
  assert.equal((await call({ action: 'start', sessionId, serviceId: service.id })).status, 200)
  assert.equal((await call({ action: 'start', sessionId, serviceId: clone.serviceId })).status, 200)
  const deadline = Date.now() + 150000
  let ready = false
  while (Date.now() < deadline) {
    const alphaState = manager.state(scope, service.id)
    const betaState = manager.state(scope, clone.serviceId)
    const alphaReady = logOf(service.id).includes('BOOT_CONFIG_READY profiles=alpha ')
    const betaReady = logOf(clone.serviceId).includes('BOOT_CONFIG_READY profiles=beta ')
    if (alphaState.status === 'running' && betaState.status === 'running' && alphaReady && betaReady) {
      ready = true
      break
    }
    if (alphaState.status === 'exited' || alphaState.status === 'stopped'
      || betaState.status === 'exited' || betaState.status === 'stopped') {
      assert.fail(`a configured Spring Boot instance exited before both were ready (alpha=${alphaState.status}/${alphaState.exitCode}, beta=${betaState.status}/${betaState.exitCode})\n--- alpha ---\n${logOf(service.id).split('\n').slice(-30).join('\n')}\n--- beta ---\n${logOf(clone.serviceId).split('\n').slice(-30).join('\n')}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (!ready) {
    assert.fail(`both configured Spring Boot instances were not ready within 150s\n--- alpha ---\n${logOf(service.id).split('\n').slice(-30).join('\n')}\n--- beta ---\n${logOf(clone.serviceId).split('\n').slice(-30).join('\n')}`)
  }
  const alphaLog = logOf(service.id)
  const betaLog = logOf(clone.serviceId)
  assert.ok(alphaLog.includes(`BOOT_CONFIG_READY profiles=alpha port=`), alphaLog.slice(-2000))
  assert.ok(alphaLog.includes(`profileValue=alpha argValue=你好 alpha 参数 sysValue=系统 alpha 值 envHash=${alphaHash}`), alphaLog.slice(-2000))
  assert.ok(betaLog.includes('profileValue=beta argValue=it\'s 你好 beta sysValue=it\'s 系统 beta envHash=' + betaHash), betaLog.slice(-2000))
  assert.ok(alphaLog.includes('BOOT_CONFIG_ARGS --spring.profiles.active=alpha|--preview.arg=你好 alpha 参数|--server.port=0'), alphaLog.split('\n').filter((line) => line.includes('BOOT_CONFIG_ARGS')).join('\n'))
  assert.ok(betaLog.includes("BOOT_CONFIG_ARGS --spring.profiles.active=beta|--preview.arg=it's 你好 beta|--server.port=0"), betaLog.split('\n').filter((line) => line.includes('BOOT_CONFIG_ARGS')).join('\n'))
  const alphaPort = Number(/port=(\d+)/.exec(alphaLog)?.[1])
  const betaPort = Number(/port=(\d+)/.exec(betaLog)?.[1])
  assert.ok(alphaPort > 0 && betaPort > 0 && alphaPort !== betaPort, `ports should differ: ${alphaPort}, ${betaPort}`)
  assert.ok(!alphaLog.includes('环境 alpha 值'), 'the plugin must not echo env values; the fixture only prints a hash')
  assert.ok(!betaLog.includes('环境 beta 值'), 'the plugin must not echo env values; the fixture only prints a hash')
  assert.ok(!alphaLog.includes('BOOT_CONFIG_READY profiles=beta'))
  assert.ok(!betaLog.includes('BOOT_CONFIG_READY profiles=alpha'))

  ok(await call({ action: 'stop', sessionId, serviceId: service.id }))
  await waitFor(() => manager.state(scope, service.id).status === 'stopped', { timeoutMs: 10000 })
  assert.equal(manager.state(scope, clone.serviceId).status, 'running')
  assert.ok(logOf(clone.serviceId).includes('BOOT_CONFIG_READY profiles=beta '))
  ok(await call({ action: 'stop', sessionId, serviceId: clone.serviceId }))
  await waitFor(() => manager.state(scope, clone.serviceId).status === 'stopped', { timeoutMs: 10000 })
})
