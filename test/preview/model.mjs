// Synthetic, project-neutral SCUM-like workspace fixture for browser previews.
// The paths and names mirror a multi-language local toolkit layout without
// containing any user workspace files, credentials, or real process output.

const JAVA_SERVICES = [
  {
    id: 'svc-server', name: 'ScumServerApplication', module: 'scum_toolkit_admin', path: 'scum_toolkit_server/scum_toolkit_admin',
    mainClass: 'com.scum.toolkit.admin.ScumServerApplication',
  },
  {
    id: 'svc-api', name: 'ScumApiApplication', module: 'scum_toolkit_api', path: 'scum_toolkit_server/scum_toolkit_api',
    mainClass: 'com.scum.toolkit.api.ScumApiApplication',
  },
  {
    id: 'svc-matrix', name: 'ScumMatrixApplication', module: 'scum_toolkit_matrix', path: 'scum_toolkit_server/scum_toolkit_matrix',
    mainClass: 'com.scum.toolkit.matrix.ScumMatrixApplication',
  },
  {
    id: 'svc-gateway', name: 'ScumGatewayApplication', module: 'scum_toolkit_gateway', path: 'scum_toolkit_server/scum_toolkit_gateway',
    mainClass: 'com.scum.toolkit.gateway.ScumGatewayApplication',
  },
]

const NODE_SERVICES = [
  [ 'svc-web-ele-admin', 'web-ele · dev', 'scum_toolkit_admin_ui_vben/apps/web-ele', 'Vue 3 + Vite', 'pnpm', 'build' ],
  [ 'svc-web-ele-matrix', 'web-ele · dev', 'scum_toolkit_matrix/apps/web-ele', 'Vue 3 + Vite', 'pnpm', 'build' ],
  [ 'svc-vben-admin', 'vben-admin · dev', 'scum_toolkit_admin_ui_vben/apps/vben-admin', 'Vue 3 + Vite', 'pnpm', 'build' ],
  [ 'svc-mobile', 'mobile · dev:mp-weixin', 'scum_toolkit_mobile/uniapp', 'uni-app', 'pnpm', 'build:mp-weixin' ],
  [ 'svc-desktop', 'desktop · dev', 'scum_toolkit_desktop', 'Electron + Vue', 'pnpm', 'build' ],
  [ 'svc-desktop-ui', 'desktop-ui · dev', 'scum_toolkit_desktop/packages/ui', 'Vue 3 + Vite', 'pnpm', 'build' ],
  [ 'svc-docs', 'docs · dev', 'scum_toolkit_docs', 'VitePress', 'npm', 'build' ],
  [ 'svc-website', 'website · dev', 'scum_toolkit_website', 'Vue 3 + Vite', 'npm', 'build' ],
  [ 'svc-admin-api-mock', 'admin-api-mock · start', 'scum_toolkit_admin_ui_vben/apps/backend-mock', 'Node.js', 'pnpm', 'build' ],
  [ 'svc-playground', 'playground · dev', 'scum_toolkit_playground', 'Vue 3 + Vite', 'pnpm', 'build' ],
]

const JAVASCRIPT_SERVICE = {
  id: 'svc-panel', name: 'ScumPanel · dotnet', group: 'dotnet', groupLabel: '.NET',
  technology: '.NET', relativePath: 'scum_toolkit_panel', description: 'C# · ASP.NET Core',
  command: 'dotnet run --project scum_toolkit_panel/ScumPanel.csproj',
  package: {
    supported: true, available: true, reason: null, missingTools: [], kind: 'dotnet', tool: 'dotnet',
    command: 'dotnet publish scum_toolkit_panel/ScumPanel.csproj -c Release',
    expectedOutput: { path: 'scum_toolkit_panel/bin/Release/net8.0/publish', kind: 'expected', reason: 'dotnet-default' },
  },
}

const LEVEL_CODES = { DEBUG: '34', INFO: '32', WARN: '33', ERROR: '31' }
const LOG_MESSAGES = [
  'Starting ScumServerApplication using Java 17 with PID 43127',
  'The following 2 profiles are active: "local", "toolkit"',
  'Tomcat initialized with port(s): 8080 (http)',
  'Root WebApplicationContext: initialization completed in 684 ms',
  'HikariPool-1 - Starting...',
  'HikariPool-1 - Start completed.',
  'Exposing 3 endpoints beneath base path /actuator',
  'Tomcat started on port(s): 8080 (http) with context path \'\'',
  'Started ScumServerApplication in 2.418 seconds (process running for 2.731)',
  'Toolkit registry refreshed: 12 modules, 64 routes, 1 cache shard',
  'Request GET /actuator/health completed with status 200 in 3 ms',
  'Scheduler tick: reconciled 8 local tool descriptors',
]

function padded(value) { return String(value).padStart(2, '0') }
function timestamp(index) {
  return `19:${padded(12 + Math.floor(index / 60))}:${padded(index % 60)}.${String((index * 37) % 1000).padStart(3, '0')}`
}

function mainLogs(mode) {
  const ansi = mode === 'ansi'
  const logs = []
  logs.push({ seq: 1, stream: 'system', text: '> mvn -f scum_toolkit_server/pom.xml -pl scum_toolkit_admin -am spring-boot:run -Dspring-boot.run.main-class=com.scum.toolkit.admin.ScumServerApplication', at: 0 })
  logs.push({ seq: 2, stream: 'stdout', text: ansi ? '\u001b[32mINFO\u001b[0m --- preview:3.5.14:spring-boot:run (default-cli) @ scum_toolkit_admin ---' : 'INFO --- preview:3.5.14:spring-boot:run (default-cli) @ scum_toolkit_admin ---', at: 0 })
  for (let index = 0; index < 34; index += 1) {
    const level = index % 9 === 0 ? 'DEBUG' : index % 13 === 0 ? 'WARN' : 'INFO'
    const text = `${timestamp(index)} [restartedMain] ${level.padEnd(5)} com.scum.toolkit.admin.ToolkitRuntime - ${LOG_MESSAGES[index % LOG_MESSAGES.length]} (step ${index + 1})`
    const colored = ansi
      ? `\u001b[90m${timestamp(index)}\u001b[0m \u001b[36m[restartedMain]\u001b[0m \u001b[${level === 'DEBUG' ? 94 : level === 'WARN' ? 33 : 92}m${level}\u001b[0m \u001b[35mcom.scum.toolkit.admin.ToolkitRuntime\u001b[0m - ${LOG_MESSAGES[index % LOG_MESSAGES.length]} (step ${index + 1})`
      : text
    logs.push({ seq: logs.length + 1, stream: 'stdout', text: colored, at: 0 })
  }
  logs.push({ seq: logs.length + 1, stream: 'stderr', text: ansi ? '\u001b[31mWARN  Synthetic preview: an optional tool cache miss was recovered.\u001b[0m' : 'WARN  Synthetic preview: an optional tool cache miss was recovered.', at: 0 })
  logs.push({ seq: logs.length + 1, stream: 'stdout', text: ansi ? `\u001b[92m${timestamp(38)} [main] INFO com.scum.toolkit.admin.ScumServerApplication - Preview worker ready on port 8080\u001b[0m` : `${timestamp(38)} [main] INFO com.scum.toolkit.admin.ScumServerApplication - Preview worker ready on port 8080`, at: 0 })
  return logs
}

function secondaryLogs(mode) {
  const ansi = mode === 'ansi'
  const rows = [
    'Compiling 42 source files with javac 17',
    'Copying resources into target/classes',
    'Compiling 18 source files with javac 17',
    'WARN  Deprecated toolkit bridge API used by one module',
    'Compiling 14 source files with javac 17',
    'Starting ScumApiApplication on port 8081',
    'Preview API worker ready on port 8081',
  ]
  return rows.map((row, index) => ({
    seq: index + 1,
    stream: row.startsWith('WARN') ? 'stderr' : 'stdout',
    text: ansi && row.startsWith('WARN') ? `\u001b[33m${row}\u001b[0m` : row,
    at: 0,
  }))
}

function packageLogsFor(service, mode) {
  if (service.package.kind === 'maven') {
    const rows = [
      `$ ${service.package.command}`,
      '[INFO] Scanning for projects...',
      `[INFO] Reactor Build Order: ${service.package.command.includes('scum_toolkit_admin') ? 'scum_toolkit_admin, scum_toolkit_api' : 'scum_toolkit_matrix, scum_toolkit_gateway'}`,
      '[INFO] --- maven-resources-plugin:3.3.1:resources (default-resources) ---',
      '[INFO] --- maven-compiler-plugin:3.13.0:compile (default-compile) ---',
      '[INFO] Building jar: target/scum-toolkit-service-0.1.0-SNAPSHOT.jar',
      '[INFO] --- spring-boot-maven-plugin:3.5.14:repackage (repackage) ---',
      '[INFO] BUILD SUCCESS',
      '[package succeeded] exit code 0',
    ]
    return rows.map((text, index) => ({ seq: index + 1, stream: index === 0 || index === rows.length - 1 ? 'system' : 'stdout', text, at: 0 }))
  }
  if (service.package.kind === 'dotnet') {
    const rows = [
      `$ ${service.package.command}`,
      '  正在确定要还原的项目…',
      '  ScumPanel -> scum_toolkit_panel/bin/Release/net8.0/ScumPanel.dll',
      '  ScumPanel -> scum_toolkit_panel/bin/Release/net8.0/publish/',
      '[package succeeded] exit code 0',
    ]
    return rows.map((text, index) => ({ seq: index + 1, stream: index === 0 || index === rows.length - 1 ? 'system' : 'stdout', text, at: 0 }))
  }
  const script = service.package.command.split(' run ')[1]
  const rows = [
    `$ ${service.package.command}`,
    `> ${service.package.tool === 'npm' ? 'npm' : 'pnpm'} run ${script}`,
    `> ${service.relativePath} build`,
    'vite v7.1.7 building for production...',
    '✓ 1842 modules transformed.',
    'dist/index.html                           0.62 kB │ gzip:  0.34 kB',
    'dist/assets/index-B7x1synthetic.js     428.30 kB │ gzip: 138.12 kB',
    '✓ built in 3.42s',
    '[package succeeded] exit code 0',
  ]
  return rows.map((text, index) => ({ seq: index + 1, stream: index === 0 || index === rows.length - 1 ? 'system' : 'stdout', text: ansi(index) ? `\u001b[${index === 7 ? 32 : 36}m${text}\u001b[0m` : text, at: 0 }))
  function ansi(index) { return mode === 'ansi' && (index === 6 || index === 7) }
}

export const PREVIEW_SERVICE_COUNT = 15
export const PREVIEW_LANGUAGE_GROUPS = Object.freeze({ java: 4, node: 10, csharp: 1 })
export const PREVIEW_MAVEN_ROOT_ID = 'maven-root-1111111111111111'

function buildMavenRoots() {
  const moduleNames = [
    'scum_toolkit_admin', 'scum_toolkit_api', 'scum_toolkit_matrix', 'scum_toolkit_gateway',
    'scum_toolkit_core', 'scum_toolkit_common', 'scum_toolkit_model', 'scum_toolkit_protocol',
    'scum_toolkit_network', 'scum_toolkit_database', 'scum_toolkit_security', 'scum_toolkit_config',
    'scum_toolkit_logging', 'scum_toolkit_metrics', 'scum_toolkit_cache', 'scum_toolkit_scheduler',
    'scum_toolkit_storage', 'scum_toolkit_plugin', 'scum_toolkit_codec',
  ]
  const modules = moduleNames.map((name, index) => ({
    key: `scum_toolkit_server/pom.xml#${index}`,
    depth: 0,
    present: true,
    status: 'present',
    reason: null,
    declared: name,
    name,
    artifactId: name,
    packaging: index < 4 ? 'jar' : 'jar',
    directoryRelative: `scum_toolkit_server/${name}`,
    pomRelative: `scum_toolkit_server/${name}/pom.xml`,
    isAggregator: false,
    childCount: 0,
  }))
  return [{
    id: PREVIEW_MAVEN_ROOT_ID,
    pomRelative: 'scum_toolkit_server/pom.xml',
    directoryRelative: 'scum_toolkit_server',
    name: 'scum_toolkit_server',
    artifactId: 'scum_toolkit_server',
    packaging: 'pom',
    moduleCount: modules.length,
    totalModules: modules.length,
    modules,
    installable: true,
    installReason: null,
    commandWithTests: 'mvn -B -f scum_toolkit_server/pom.xml install',
    commandSkipTests: 'mvn -B -f scum_toolkit_server/pom.xml -DskipTests=true install',
    expectedOutput: { path: null, kind: 'maven-local-repository', reason: 'maven-local-repository' },
  }]
}

export function createPreviewMavenSettings() {
  return {
    mavenSource: 'configured',
    settings: {
      mavenHome: 'D:/synthetic/tools/apache-maven-3.10.1',
      javaHome: 'D:/synthetic/tools/jdk-17',
      userSettings: 'D:/synthetic/config/settings.xml',
    },
    resolved: {
      ok: true,
      reason: null,
      missingTools: [],
      field: null,
      message: null,
      mavenSource: 'configured',
      mavenHome: 'D:/synthetic/tools/apache-maven-3.10.1',
      mvnPath: 'D:/synthetic/tools/apache-maven-3.10.1/bin/mvn.cmd',
      route: 'classworlds',
      javaSource: 'configured',
      javaHome: 'D:/synthetic/tools/jdk-17',
      userSettings: 'D:/synthetic/config/settings.xml',
    },
  }
}

export function previewMavenInstallLogs(root, skipTests, outcome = 'succeeded') {
  const rows = [
    `$ ${skipTests ? root.commandSkipTests : root.commandWithTests}`,
    '[INFO] Scanning for projects...',
    '[INFO] Reactor Build Order:',
    '[INFO] scum_toolkit_server [pom]',
    '[INFO] scum_toolkit_core [jar]',
    '[INFO] scum_toolkit_common [jar]',
    '[INFO] scum_toolkit_admin [jar]',
    skipTests ? '[INFO] Tests are skipped.' : '[INFO] Running tests',
    ...(skipTests ? [] : ['[INFO] Tests run: 12, Failures: 0, Errors: 0, Skipped: 0']),
    '[INFO] Building scum_toolkit_admin 0.1.0-SNAPSHOT',
    outcome === 'failed' ? '[ERROR] Failed to execute goal during synthetic preview' : '[INFO] Installing D:/synthetic/m2/scum_toolkit_admin-0.1.0.jar to D:/synthetic/m2/scum_toolkit_admin-0.1.0.pom',
    outcome === 'failed' ? '[INFO] BUILD FAILURE' : '[INFO] BUILD SUCCESS',
    outcome === 'failed' ? '[package failed] exit code 2' : '[package succeeded] exit code 0',
  ]
  return rows.map((text, index) => ({
    seq: index + 1,
    stream: text.startsWith('[INFO]') ? 'stdout' : text.startsWith('[ERROR]') ? 'stderr' : 'system',
    text,
    at: 0,
  }))
}

export function buildPreviewModel(mode = 'ansi') {
  const services = []
  const mavenRoots = buildMavenRoots()
  const mavenRoot = mavenRoots[0]
  for (const java of JAVA_SERVICES) {
    const output = `${java.path.split('/').slice(0, 2).join('/')}/target`
    services.push({
      id: java.id,
      name: java.name,
      group: 'spring-boot-maven',
      groupLabel: 'Spring Boot · Maven',
      technology: 'Spring Boot',
      relativePath: java.path,
      description: 'Spring Boot · Maven',
      command: `mvn -f scum_toolkit_server/pom.xml -pl ${java.module} -am spring-boot:run -Dspring-boot.run.main-class=${java.mainClass}`,
      missingTools: [],
      hints: [],
      removed: false,
      package: {
        supported: true,
        available: true,
        reason: null,
        missingTools: [],
        kind: 'maven',
        tool: 'mvn',
        command: `mvn -B -f scum_toolkit_server/pom.xml -pl ${java.module} -am package`,
        expectedOutput: { path: output, kind: 'expected', reason: 'maven-default' },
      },
      runConfig: previewRunConfig({ id: java.id, name: java.name, mainClass: java.mainClass, module: java.module }),
    })
  }
  for (const [ id, name, relativePath, technology, packageManager, script ] of NODE_SERVICES) {
    services.push({
      id,
      name,
      group: 'node',
      groupLabel: 'Node.js',
      technology,
      relativePath,
      description: `${technology} · scripts.${name.split(' · ')[1] || 'dev'}`,
      command: `${packageManager} run ${name.includes('dev:mp-weixin') ? 'dev:mp-weixin' : name.includes('start') ? 'start' : 'dev'}`,
      missingTools: [],
      hints: [],
      removed: false,
      package: {
        supported: true,
        available: true,
        reason: null,
        missingTools: [],
        kind: 'node',
        tool: packageManager,
        command: `${packageManager} run ${script}`,
        expectedOutput: { path: null, kind: 'unknown', reason: 'node-build-script' },
      },
    })
  }
  services.push({ ...JAVASCRIPT_SERVICE, missingTools: [], hints: [], removed: false })
  for (const service of services) {
    if (service.id === 'svc-panel') continue
    if (service.group === 'spring-boot-maven') {
      service.missingTools = ['mvn']
      service.hints = ['windows-shim-unsupported']
    }
    if (service.group === 'node') {
      service.missingTools = [service.package.tool]
      service.hints = ['windows-shim-unsupported']
    }
  }
  const states = {}
  const packageStates = {}
  for (const service of services) {
    states[service.id] = { status: 'idle', pid: null, phase: null, exitCode: null, logEpoch: 1 }
    packageStates[service.id] = { status: 'idle', pid: null, startedAt: null, endedAt: null, exitCode: null, signal: null, error: null, logEpoch: 1 }
  }
  packageStates[mavenRoot.id] = { status: 'idle', pid: null, startedAt: null, endedAt: null, exitCode: null, signal: null, error: null, logEpoch: 1 }
  const packageLogsByService = {}
  const packageEpochs = Object.fromEntries([...services.map((service) => [service.id, 1]), [mavenRoot.id, 1]])
  return {
    services,
    states,
    packageStates,
    logsByService: { 'svc-api': mainLogs(mode) },
    packageLogsByService,
    epochs: Object.fromEntries(services.map((service) => [service.id, 1])),
    packageEpochs,
    droppedByService: { 'svc-api': 3 },
    packageDroppedByService: {},
    maven: createPreviewMavenSettings(),
    mavenRoots,
    mavenWorkbench: { skipTests: true, selectedRootId: mavenRoot.id, defaultRootId: mavenRoot.id },
    workspace: { name: 'scum-toolkit-synthetic', path: 'D:/workspace/scum-toolkit-synthetic' },
    stats: {
      directories: 2334,
      files: 20149,
      skippedSymlinks: 0,
      skippedDirectories: 11,
      unreadable: 0,
      skippedProjects: 136,
      truncated: true,
      truncation: 'depth',
    },
    warnings: [
      { code: 'invalid-pom', detail: 'tools/obsolete/pom.xml' },
    ],
    initialServiceId: services[0].id,
    mode,
  }
}

function previewRunConfig({ id, name, mainClass, module }) {
  return {
    kind: 'default',
    sourceId: id,
    sourceName: name,
    mainClass,
    module,
    capabilities: { profiles: true, jvmOptions: true, programArgs: true, env: true },
    profiles: [],
    jvmOptionCount: 0,
    programArgCount: 0,
    envKeyCount: 0,
    envKeys: [],
    customized: false,
    sourceAvailable: true,
    invalid: false,
    canEdit: true,
    canCopy: true,
    canDelete: false,
    canReset: false,
  }
}

export function previewPackageLogs(serviceId, mode = 'ansi') {
  const service = buildPreviewModel(mode).services.find((candidate) => candidate.id === serviceId)
  return service ? packageLogsFor(service, mode) : []
}
