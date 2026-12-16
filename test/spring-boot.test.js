import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { findExecutable } from '../lib/tooling.js'
import { ServiceProcessManager } from '../lib/process-manager.js'
import { scanWorkspace } from '../lib/scanner.js'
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
