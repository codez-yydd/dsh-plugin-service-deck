import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeTempDirectory, makeWorkspace, writeFiles } from './helpers.js'
import { __scannerInternals, scanWorkspace } from '../lib/scanner.js'

const SPRING_VERSION = '3.5.14'

async function workspace(t, files, options = {}) {
  const made = await makeWorkspace(files, options.prefix ?? 'scan-')
  t.after(() => made.cleanup())
  if (options.executables) {
    for (const relative of options.executables) await fs.chmod(path.join(made.root, relative), 0o755)
  }
  return made.root
}

test('Maven multi-module discovery uses a parent wrapper, keeps multiple main classes, and skips libraries', async (t) => {
  const root = await workspace(t, {
    'pom.xml': `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-parent</artifactId>
        <version>${SPRING_VERSION}</version>
      </parent>
      <groupId>example</groupId><artifactId>parent</artifactId><version>1.0.0</version>
      <packaging>pom</packaging>
      <modules><module>app</module><module>common</module><module>bootlib</module></modules>
    </project>`,
    'mvnw': '#!/bin/sh\nexit 0\n',
    'app/pom.xml': `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent><groupId>example</groupId><artifactId>parent</artifactId><version>1.0.0</version></parent>
      <artifactId>app</artifactId>
      <dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies>
    </project>`,
    'app/src/main/java/com/example/demo/Application.java': `package com.example.demo;
      @SpringBootApplication
      public class Application {
        public static void main(String[] args) {}
      }
      class ExtraTool {
        public static void main(String[] args) {}
      }`,
    'app/src/main/java/com/example/demo/AdminApplication.java': `package com.example.demo;
      import org.springframework.boot.SpringApplication;
      public class AdminApplication {
        public static void main(String... args) { SpringApplication.run(AdminApplication.class, args); }
      }`,
    'app/src/main/java/com/example/demo/BuilderApplication.java': `package com.example.demo;
      import org.springframework.boot.builder.SpringApplicationBuilder;
      public class BuilderApplication {
        public static void main(String[] args) {
          new SpringApplicationBuilder(BuilderApplication.class).run(args);
        }
      }`,
    'app/src/main/java/com/example/demo/FakeBoot.java': `package com.example.demo;
      public class FakeBoot {
        public static void main(String[] args) {
          // @SpringBootApplication
          /* SpringApplication.run(FakeBoot.class, args); */
          String example = "SpringApplication.run(FakeBoot.class, args) @SpringBootApplication";
          System.out.println(example);
        }
      }`,
    'app/src/main/java/com/example/demo/Helper.java': `package com.example.demo; public class Helper {}`,
    'common/pom.xml': `<project><modelVersion>4.0.0</modelVersion><parent><groupId>example</groupId><artifactId>parent</artifactId><version>1.0.0</version></parent><artifactId>common</artifactId></project>`,
    'common/src/main/java/demo/Shared.java': `package demo; public class Shared { public static void helper() {} }`,
    'bootlib/pom.xml': `<project><modelVersion>4.0.0</modelVersion><parent><groupId>example</groupId><artifactId>parent</artifactId><version>1.0.0</version></parent><artifactId>bootlib</artifactId></project>`,
    'bootlib/src/main/java/demo/ToolMain.java': `package demo; public class ToolMain { public static void main(String[] args) {} }`,
  }, { executables: ['mvnw'] })

  const result = await scanWorkspace(root)
  const boot = result.services.filter((service) => service.group === 'spring-boot-maven')
  assert.equal(boot.length, 3)
  assert.deepEqual(boot.map((service) => service.name).sort(), ['AdminApplication', 'Application', 'BuilderApplication'])
  for (const service of boot) {
    assert.match(service.command, /^\.\/mvnw -f app\/pom\.xml spring-boot:run -Dspring-boot\.run\.main-class=com\.example\.demo\./)
    assert.ok(service.command.endsWith(`main-class=com.example.demo.${service.name}`))
    assert.ok(service.hints.includes('parent-wrapper'))
    assert.equal(service.relativePath, 'app')
    assert.equal(service.missingTools.length, 0)
    assert.equal(service.launch.executable, path.join(root, 'mvnw'))
    assert.equal(service.launch.cwd, root)
  }
  assert.equal(result.services.filter((service) => service.relativePath === 'common').length, 0)
  assert.equal(result.services.filter((service) => service.relativePath === 'bootlib').length, 0)
  assert.ok(!result.services.some((service) => service.name === 'ExtraTool' || service.name === 'FakeBoot'))
  assert.ok(result.services.every((service) => typeof service.launch === 'object'))
  assert.ok(result.publicServices.every((service) => !('launch' in service) && !('signature' in service)))
  assert.ok(result.stats.skippedProjects >= 2)
})

test('Gradle multi-project discovery finds Spring Boot and application modules and supplies main-class overrides', async (t) => {
  const root = await workspace(t, {
    'settings.gradle': "rootProject.name = 'sample'\ninclude 'common', 'app', 'tool'\n",
    'gradlew': '#!/bin/sh\nexit 0\n',
    'common/build.gradle': "plugins { id 'java-library' }\n",
    'common/src/main/java/demo/Shared.java': `package demo; class Shared {}`,
    'app/build.gradle': "plugins { id 'org.springframework.boot' version '3.5.14'; id 'java' }\n",
    'app/src/main/java/demo/App.java': `package demo;
      @SpringBootApplication
      public class App { public static void main(String[] args) {} }
      class LocalTool { public static void main(String[] args) {} }`,
    'app/src/main/java/demo/OtherApp.java': `package demo;
      import org.springframework.boot.SpringApplication;
      public class OtherApp { public static void main(String[] args) { SpringApplication.run(OtherApp.class, args); } }`,
    'app/src/main/java/demo/UtilityMain.java': `package demo; public class UtilityMain { public static void main(String[] args) {} }`,
    'tool/build.gradle': "plugins { id 'application'; id 'java' }\n",
    'tool/src/main/java/demo/Tool.java': `package demo; public class Tool { public static void main(String[] args) {} }`,
  }, { executables: ['gradlew'] })

  const result = await scanWorkspace(root, { gradleInitScript: '/tmp/service-deck.init.gradle' })
  const boot = result.services.filter((service) => service.group === 'spring-boot-gradle')
  assert.equal(boot.length, 2)
  assert.deepEqual(boot.map((service) => service.name).sort(), ['App', 'OtherApp'])
  for (const service of boot) {
    assert.match(service.command, /^\.\/gradlew -p app --init-script \/tmp\/service-deck\.init\.gradle -Ddsh\.serviceDeck\.mainClass=demo\./)
    assert.match(service.command, /bootRun --console=plain$/)
    assert.ok(service.hints.includes('gradle-main-class-override'))
    assert.equal(service.missingTools.length, 0)
  }
  const tool = result.services.find((service) => service.relativePath === 'tool')
  assert.equal(tool.group, 'java-gradle')
  assert.equal(tool.name, 'Tool')
  assert.match(tool.command, /^\.\/gradlew -p tool --init-script .* -Ddsh\.serviceDeck\.mainClass=demo\.Tool run --console=plain$/)
  assert.equal(result.services.filter((service) => service.relativePath === 'common').length, 0)
  assert.ok(!result.services.some((service) => service.name === 'LocalTool' || service.name === 'UtilityMain'))
})

test('Node chooses one default entry per package, prefers dev, honors package managers, and never executes', async (t) => {
  const root = await workspace(t, {
    'yarn.lock': '# shared lock at root\n',
    'web/pnpm-lock.yaml': 'lockfileVersion: 9\n',
    'web/package.json': JSON.stringify({
      name: 'web',
      packageManager: 'pnpm@9.0.0',
      scripts: {
        dev: "node -e \"require('fs').writeFileSync('EXECUTED','yes')\"",
        build: 'vite build',
        test: 'vitest',
        'start:api': 'node server.js',
        lint: 'eslint .',
        preview: 'vite preview',
        'dev:test': 'vitest --watch',
      },
      devDependencies: { vite: '^6', vue: '^3' },
    }),
    'admin/package.json': JSON.stringify({ scripts: { serve: 'vite' }, devDependencies: { vite: '^6' } }),
  })
  const result = await scanWorkspace(root, { envPath: process.env.PATH ?? '' })
  const web = result.services.filter((service) => service.relativePath === 'web')
  assert.deepEqual(web.map((service) => service.command), ['pnpm run dev'])
  assert.ok(web.every((service) => service.group === 'node'))
  assert.ok(web.some((service) => service.technology === 'Vue + Vite'))
  const admin = result.services.find((service) => service.relativePath === 'admin')
  assert.equal(admin.command, 'yarn run serve')
  await assert.rejects(fs.access(path.join(root, 'web', 'EXECUTED')))

  const bare = await scanWorkspace(root, { envPath: '' })
  assert.ok(bare.services.every((service) => {
    const manager = service.command.split(' ')[0]
    return service.missingTools.includes(manager) && service.missingTools.includes('node')
  }))
})

test('Node filters workspace forwarding, non-private exported libraries, and Storybook libraries without hiding real apps', async (t) => {
  const root = await workspace(t, {
    'package.json': JSON.stringify({
      name: 'monorepo',
      private: true,
      packageManager: 'pnpm@9.0.0',
      workspaces: ['apps/*', 'packages/*'],
      scripts: { dev: 'turbo run dev', start: 'pnpm -r run dev', build: 'turbo run build' },
    }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - packages/*\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    'apps/web/package.json': JSON.stringify({
      name: 'web-app',
      private: true,
      scripts: { dev: 'vite', preview: 'vite preview', build: 'vite build' },
      devDependencies: { vite: '^6', vue: '^3' },
    }),
    'apps/web/index.html': '<div id="app"></div>\n',
    'packages/ui/package.json': JSON.stringify({
      name: '@demo/ui',
      private: false,
      exports: { '.': './dist/index.js' },
      types: './dist/index.d.ts',
      scripts: { dev: 'vite build --watch' },
    }),
    'packages/ui/src/index.js': 'export {}\n',
    'packages/widgets/package.json': JSON.stringify({
      name: '@demo/widgets',
      exports: './dist/index.js',
      types: './dist/index.d.ts',
      scripts: { dev: 'vite' },
    }),
    'apps/storybook-app/package.json': JSON.stringify({
      name: 'storybook-app',
      private: true,
      scripts: { dev: 'vite', storybook: 'storybook dev -p 6006' },
      devDependencies: { vite: '^6', vue: '^3', '@storybook/vue3': '^8' },
    }),
    'apps/storybook-app/index.html': '<div id="app"></div>\n',
  })
  const result = await scanWorkspace(root)
  const node = result.services.filter((service) => service.group === 'node')
  assert.deepEqual(node.map((service) => service.relativePath).sort(), ['apps/storybook-app', 'apps/web'])
  assert.ok(node.every((service) => service.command === 'pnpm run dev'))
  assert.ok(!result.services.some((service) => service.relativePath === '.' || service.relativePath === 'packages/ui' || service.relativePath === 'packages/widgets'))
})

test('non-application project paths and auxiliary projects are filtered without touching package layout', async (t) => {
  const root = await workspace(t, {
    'node-demo/package.json': JSON.stringify({ name: 'node-demo', scripts: { dev: 'vite' } }),
    'node-demo/index.html': '<div id="app"></div>\n',
    'examples/node-demo/package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    'playground/node-demo/package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    'tests/node-demo/package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    'docs/pyapp/app.py': 'if __name__ == "__main__":\n    print("never")\n',
    'examples/pyapp/app.py': 'if __name__ == "__main__":\n    print("never")\n',
    'service/app.py': 'if __name__ == "__main__":\n    print("never")\n',
    'examples/goapp/go.mod': 'module example.com/goapp\n\ngo 1.22\n',
    'examples/goapp/main.go': 'package main\nfunc main() {}\n',
    'goapp/go.mod': 'module example.com/goapp\n\ngo 1.22\n',
    'goapp/main.go': 'package main\nfunc main() {}\n',
    'docs/benchmarks/rustapp/Cargo.toml': '[package]\nname = "rustapp"\nversion = "0.1.0"\n',
    'docs/benchmarks/rustapp/src/main.rs': 'fn main() {}\n',
    'plain/src/Main.java': 'public class Main { public static void main(String[] args) {} }',
    'lib/src/AdminManager.java': 'public class AdminManager { public static void main(String[] args) {} }',
    'docs/benchmarks/Probe.java': 'public class Probe { public static void main(String[] args) {} }',
    'tests/java/TestMain.java': 'public class TestMain { public static void main(String[] args) {} }',
    'examples/java/ExampleMain.java': 'public class ExampleMain { public static void main(String[] args) {} }',
    'web/Web.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
    'tests/dotnet/TestWeb.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
    'UpdateHelper/UpdateHelper.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
    'UnitRunner/UnitRunner.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><IsTestProject>true</IsTestProject></PropertyGroup></Project>',
    'examples/php/artisan': '<?php echo "never";\n',
    'examples/ruby/config.ru': 'run ->(_env) { [200, {}, ["ok"]] }\n',
  })
  const result = await scanWorkspace(root)
  const relative = result.services.map((service) => service.relativePath)
  assert.ok(relative.includes('node-demo'))
  assert.ok(relative.includes('service'))
  assert.ok(relative.includes('goapp'))
  assert.ok(relative.includes('plain'))
  assert.ok(relative.includes('web'))
  assert.ok(!relative.some((directory) => directory.includes('examples') || directory.includes('playground')
    || directory.startsWith('tests') || directory.startsWith('docs') || directory.includes('UpdateHelper') || directory.includes('UnitRunner')))
  assert.ok(!result.services.some((service) => service.name === 'AdminManager'))
})

test('discovers representative Python, Go, Rust, .NET, PHP, and Ruby projects without running them', async (t) => {
  const root = await workspace(t, {
    'django/manage.py': 'print("never run")\n',
    'django/requirements.txt': 'django\n',
    'fastapi/app.py': 'from fastapi import FastAPI\napp = FastAPI()\n',
    'goapp/go.mod': 'module example.com/shop\n\ngo 1.22\n',
    'goapp/main.go': 'package main\nfunc main() {}\n',
    'goapp/internal/lib/lib.go': 'package lib\nfunc Helper() {}\n',
    'rustapp/Cargo.toml': '[package]\nname = "rustapp"\nversion = "0.1.0"\nedition = "2021"\nautobins = false\n\n[[bin]]\nname = "worker"\npath = "src/main.rs"\n',
    'rustapp/src/main.rs': 'fn main() { println!("never"); }\n',
    'rustapp/src/lib.rs': 'pub fn helper() {}\n',
    'dotweb/Web.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>',
    'laravel/artisan': '<?php echo "never";\n',
    'laravel/composer.json': JSON.stringify({ scripts: { dev: 'php artisan serve', test: 'phpunit' } }),
    'legacy/public/index.php': '<?php echo "never";\n',
    'rails/Gemfile': 'source "https://rubygems.org"\n',
    'rails/bin/rails': '#!/usr/bin/env ruby\n',
    'rails/config/application.rb': 'module App; end\n',
    'rack/Gemfile': 'source "https://rubygems.org"\n',
    'rack/config.ru': 'run ->(_env) { [200, {}, ["ok"]] }\n',
  })
  const result = await scanWorkspace(root)
  const byGroup = (group) => result.services.filter((service) => service.group === group)

  assert.equal(byGroup('python').length, 2)
  assert.ok(byGroup('python').some((service) => service.technology === 'Django' && service.command.endsWith('manage.py runserver')))
  assert.ok(byGroup('python').some((service) => service.technology === 'FastAPI' && service.command.includes('-m uvicorn app:app')))

  assert.equal(byGroup('go').length, 1)
  assert.equal(byGroup('go')[0].command, 'go run .')

  assert.equal(byGroup('rust').length, 1)
  assert.equal(byGroup('rust')[0].command, 'cargo run --bin worker')

  assert.equal(byGroup('dotnet').length, 1)
  assert.equal(byGroup('dotnet')[0].command, 'dotnet run --project dotweb/Web.csproj')

  assert.equal(byGroup('php').length, 3)
  assert.ok(byGroup('php').some((service) => service.command === 'php artisan serve'))
  assert.ok(byGroup('php').some((service) => service.command === 'composer run dev'))
  assert.ok(byGroup('php').some((service) => service.command === 'php -S 127.0.0.1:8080 -t public'))

  assert.equal(byGroup('ruby').length, 2)
  assert.ok(byGroup('ruby').some((service) => service.technology === 'Rails' && service.command === 'bundle exec rails server'))
  assert.ok(byGroup('ruby').some((service) => service.technology === 'Rack' && service.command === 'bundle exec rackup'))
})

test('skips dependencies, build output, and symlinked files or directories', async (t) => {
  const outside = await makeTempDirectory('scan-outside-')
  t.after(() => fs.rm(outside, { recursive: true, force: true }))
  await fs.mkdir(path.join(outside, 'linked-project'), { recursive: true })
  await fs.writeFile(path.join(outside, 'linked-project', 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
  await fs.writeFile(path.join(outside, 'linked-main.rs'), 'fn main() {}\n')
  await fs.writeFile(path.join(outside, 'linked-venv-python'), '#!/bin/sh\n', { mode: 0o755 })
  await fs.mkdir(path.join(outside, 'linked-venv', 'bin'), { recursive: true })
  await fs.symlink(path.join(outside, 'linked-venv-python'), path.join(outside, 'linked-venv', 'bin', 'python'))

  const root = await workspace(t, {
    'node_modules/pkg/package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    'dist/package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    'target/app/pom.xml': '<project/>',
    'build/package.json': JSON.stringify({ scripts: { dev: 'vite' } }),
    'safe/linked': { symlink: path.join(outside, 'linked-project'), type: 'dir' },
    'rustapp/Cargo.toml': '[package]\nname = "rustapp"\n',
    'rustapp/src/main.rs': { symlink: path.join(outside, 'linked-main.rs'), type: 'file' },
    'pyapp/app.py': 'if __name__ == "__main__":\n    print("never")\n',
    'pyapp/.venv': { symlink: path.join(outside, 'linked-venv'), type: 'dir' },
  })

  const result = await scanWorkspace(root)
  assert.equal(result.services.filter((service) => service.relativePath.includes('node_modules')).length, 0)
  assert.equal(result.services.filter((service) => service.relativePath.includes('dist')).length, 0)
  assert.equal(result.services.filter((service) => service.relativePath.includes('target')).length, 0)
  assert.equal(result.services.filter((service) => service.relativePath.includes('build')).length, 0)
  assert.ok(result.stats.skippedSymlinks >= 3)
  assert.equal(result.services.filter((service) => service.group === 'rust').length, 0)
  assert.ok(!result.services.some((service) => service.relativePath === 'safe/linked'))
  const python = result.services.find((service) => service.group === 'python')
  assert.ok(python)
  assert.notEqual(python.launch.executable, path.join(root, 'pyapp', '.venv', 'bin', 'python'))
})

test('accepts a real workspace-local virtualenv whose python points to a system interpreter', async (t) => {
  const root = await workspace(t, {
    'pyapp/.venv/bin/python': { symlink: process.execPath, type: 'file' },
    'pyapp/app.py': 'if __name__ == "__main__":\n    print("never")\n',
  })
  const result = await scanWorkspace(root)
  const python = result.services.find((service) => service.group === 'python')
  assert.ok(python)
  assert.equal(python.launch.executable, path.join(root, 'pyapp', '.venv', 'bin', 'python'))
  assert.equal(python.launch.allowExternalExecutable, true)
  assert.equal(python.command, './pyapp/.venv/bin/python app.py')
})

test('an external wrapper symlink is ignored rather than executed', async (t) => {
  const outside = await makeTempDirectory('scan-wrapper-')
  t.after(() => fs.rm(outside, { recursive: true, force: true }))
  const fakeWrapper = path.join(outside, 'mvnw')
  await fs.writeFile(fakeWrapper, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const root = await workspace(t, {
    'pom.xml': '<project><groupId>x</groupId><artifactId>app</artifactId><version>1</version><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter</artifactId></dependency></dependencies></project>',
    'mvnw': { symlink: fakeWrapper, type: 'file' },
    'src/main/java/demo/App.java': 'package demo; @SpringBootApplication public class App { public static void main(String[] args) {} }',
  })

  const result = await scanWorkspace(root)
  const service = result.services.find((candidate) => candidate.group === 'spring-boot-maven')
  assert.ok(service)
  assert.equal(service.launch.executable, 'mvn')
  assert.match(service.command, /^mvn -f pom\.xml spring-boot:run /)
  assert.ok(!service.hints.includes('parent-wrapper'))
  assert.ok(result.stats.skippedSymlinks >= 1)
})

const springBootCopy = (directory, className) => {
  const prefix = directory ? directory + '/' : ''
  return {
    [`${prefix}pom.xml`]: `<project>
      <modelVersion>4.0.0</modelVersion>
      <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>${SPRING_VERSION}</version></parent>
      <artifactId>copy</artifactId>
    </project>`,
    [`${prefix}src/main/java/demo/${className}.java`]: `package demo;
      import org.springframework.boot.SpringApplication;
      import org.springframework.boot.autoconfigure.SpringBootApplication;
      @SpringBootApplication
      public class ${className} {
        public static void main(String[] args) { SpringApplication.run(${className}.class, args); }
      }`,
  }
}

const nodeCopy = (directory) => ({
  [`${directory}/package.json`]: JSON.stringify({ name: 'copy', scripts: { dev: 'vite' } }),
  [`${directory}/index.html`]: '<div id="app"></div>\n',
})

test('tmp and temp directory copies are skipped at any depth and case without hiding real entries or tmp-app', async (t) => {
  const root = await workspace(t, {
    ...springBootCopy('', 'RealApplication'),
    ...nodeCopy('tmp-app'),
    ...nodeCopy('apps/portal'),
    ...springBootCopy('tmp/copy', 'TmpCopyApplication'),
    ...nodeCopy('services/TEMP/copy'),
    ...nodeCopy('apps/portal/Tmp/copy'),
    ...nodeCopy('apps/portal/temp/copy'),
  })

  const walked = await __scannerInternals.walk(root, {})
  const relativeFiles = walked.files.map((file) => path.relative(root, file).split(path.sep).join('/'))
  assert.ok(walked.counts.skippedDirectories >= 4)
  assert.ok(relativeFiles.includes('tmp-app/package.json'))
  assert.ok(relativeFiles.includes('apps/portal/package.json'))
  assert.ok(relativeFiles.includes('pom.xml'))
  for (const file of relativeFiles) {
    assert.equal(file.split('/').some((segment) => /^(?:tmp|temp)$/i.test(segment)), false, `temporary path leaked: ${file}`)
  }

  const result = await scanWorkspace(root)
  assert.deepEqual(result.services.map((service) => `${service.group}:${service.relativePath}`).sort(), [
    'node:apps/portal',
    'node:tmp-app',
    'spring-boot-maven:.',
  ])
  assert.ok(result.services.some((service) => service.group === 'spring-boot-maven' && service.name === 'RealApplication'))
  assert.equal(result.services.some((service) => /(?:^|\/)(?:tmp|temp)(?:\/|$)/i.test(service.relativePath)), false)
})

test('a workspace root itself named tmp is scanned while its nested tmp copies are skipped', async (t) => {
  const parent = await makeTempDirectory('scan-root-parent-')
  t.after(() => fs.rm(parent, { recursive: true, force: true }))
  const root = path.join(parent, 'tmp')
  await writeFiles(root, {
    ...nodeCopy('app'),
    ...nodeCopy('tmp/copy'),
    ...springBootCopy('TEMP/copy', 'UpperCopyApplication'),
  })

  const walked = await __scannerInternals.walk(root, {})
  assert.ok(walked.counts.skippedDirectories >= 2)
  const relativeFiles = walked.files.map((file) => path.relative(root, file).split(path.sep).join('/'))
  assert.ok(relativeFiles.includes('app/package.json'))
  assert.ok(relativeFiles.every((file) => !/^(?:tmp|TEMP)\//.test(file)))

  const result = await scanWorkspace(root)
  assert.deepEqual(result.services.map((service) => `${service.group}:${service.relativePath}`), ['node:app'])
})

test('.NET project language description uses case-insensitive project extensions', async (t) => {
  const root = await workspace(t, {
    'csharp/App.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
    'fsharp/App.FSPROJ': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
    'visual-basic/App.VBPROJ': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
  })
  const result = await scanWorkspace(root)
  const byPath = Object.fromEntries(result.services.map((service) => [service.relativePath, service]))
  assert.equal(byPath.csharp.description, 'C# · ASP.NET Core')
  assert.equal(byPath.fsharp.description, 'F# · ASP.NET Core')
  assert.equal(byPath['visual-basic'].description, 'VB.NET · ASP.NET Core')
  assert.ok(result.services.every((service) => service.group === 'dotnet'))
})
