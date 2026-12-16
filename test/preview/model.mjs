// Synthetic, project-neutral data for the real browser preview/tests.
// No user workspace paths, service names, or log lines belong here.

const BOOT_SERVICES = [
  ['svc-catalog', 'CatalogApplication', 'services/catalog', 'CatalogApplication'],
  ['svc-orders', 'OrdersApplication', 'services/orders', 'OrdersApplication'],
  ['svc-reports', 'ReportsApplication', 'services/reports', 'ReportsApplication'],
  ['svc-scheduler', 'SchedulerApplication', 'services/scheduler', 'SchedulerApplication'],
]

const NODE_SERVICES = [
  ['svc-storefront', 'storefront · dev', 'apps/storefront', 'Vue + Vite'],
  ['svc-admin-web', 'admin-web · dev', 'apps/admin-web', 'Vue + Vite'],
  ['svc-support-site', 'support-site · dev', 'sites/support', 'Vue + Vite'],
  ['svc-worker-ui', 'worker-ui · dev', 'apps/worker-ui', 'Vue + Vite'],
  ['svc-mobile', 'mobile · dev:mp-weixin', 'apps/mobile', 'Uni-app'],
  ['svc-desktop', 'desktop · dev', 'apps/desktop', 'Electron + Vue'],
  ['svc-desktop-frontend', 'desktop-frontend · dev', 'apps/desktop/frontend', 'Vue + Vite'],
  ['svc-shop', 'shop · dev', 'apps/shop', 'Vue + Vite'],
]

function pad(value, length = 2) {
  return String(value).padStart(length, '0')
}

function timeAt(index) {
  const total = 4 * 3600000 + 3 * 60000 + 10000 + index * 37
  const hours = Math.floor(total / 3600000) % 24
  const minutes = Math.floor(total / 60000) % 60
  const seconds = Math.floor(total / 1000) % 60
  const milliseconds = total % 1000
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(milliseconds, 3)}`
}

function services() {
  const result = []
  for (const [id, name, relativePath, mainClass] of BOOT_SERVICES) {
    result.push({
      id,
      name,
      group: 'spring-boot-maven',
      groupLabel: 'Spring Boot · Maven',
      technology: 'Spring Boot',
      relativePath,
      description: 'Spring Boot · Maven',
      command: `mvn -f ${relativePath}/pom.xml spring-boot:run -Dspring-boot.run.main-class=com.example.${mainClass}`,
      missingTools: [],
      hints: [],
      removed: false,
    })
  }
  for (const [id, name, relativePath, technology] of NODE_SERVICES) {
    result.push({
      id,
      name,
      group: 'node',
      groupLabel: 'Node.js',
      technology,
      relativePath,
      description: `${technology} · scripts.dev`,
      command: 'pnpm run dev',
      missingTools: [],
      hints: [],
      removed: false,
    })
  }
  result.push({
    id: 'svc-legacy-maven',
    name: 'LegacyApplication',
    group: 'java-maven',
    groupLabel: 'Java · Maven',
    technology: 'Java',
    relativePath: 'tools/legacy',
    description: 'Java · Maven exec',
    command: 'mvn -f tools/legacy/pom.xml compile exec:java -Dexec.mainClass=com.example.legacy.LegacyApplication',
    missingTools: [],
    hints: ['maven-exec'],
    removed: false,
  })
  return result
}

function previewRunConfig(service) {
  const javaMaven = service.group === 'java-maven'
  return {
    kind: 'default',
    sourceId: service.id,
    sourceName: service.name,
    mainClass: service.id === 'svc-legacy-maven' ? 'com.example.legacy.LegacyApplication' : 'com.example.' + service.name,
    module: service.relativePath,
    capabilities: {
      profiles: !javaMaven,
      jvmOptions: !javaMaven,
      programArgs: true,
      env: true,
    },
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

const MESSAGES = [
  'SELECT id, tenant_id, status, created_at FROM work_item WHERE queue = ? AND status = ? ORDER BY created_at DESC LIMIT 50',
  'UPDATE inventory_snapshot SET available = available - ?, updated_at = ? WHERE sku = ? AND warehouse_id = ?',
  'processed batch of 25 events from queue jobs.v2 (ack=25, retry=0, elapsed={ms} ms)',
  'validated request payload for route /api/orders/{id}/summary and cached the projection for {ms} ms',
  'database round trip completed: pool=primary, rows=48, statement=select-recent-actions, elapsed={ms} ms',
]

const LEVELS = ['DEBUG', 'INFO', 'INFO', 'WARN', 'INFO', 'DEBUG', 'ERROR', 'INFO']
const THREADS = ['restartedMain', 'main', 'nio-8080-exec-3', 'pool-2-thread-1', 'scheduling-1']
const LOGGERS = ['c.s.t.f.c.Mapper', 'c.s.t.f.c.OrderRepository', 'com.example.orders.OrderService', 'c.s.t.f.c.SqlTrace']
const LEVEL_CODES = { DEBUG: '34', INFO: '32', WARN: '33', ERROR: '31' }

function decorateAnsi(time, thread, level, logger, message, index) {
  const levelCode = LEVEL_CODES[level]
  const brightLevel = index % 5 === 0 ? '1;' + ({ DEBUG: '94', INFO: '92', WARN: '93', ERROR: '91' }[level]) : levelCode
  const threadCode = index % 4 === 0 ? '4;36' : '36'
  return `\u001b[90m${time}\u001b[0m \u001b[${threadCode}m[${thread}]\u001b[0m `
    + `\u001b[${brightLevel}m${level}\u001b[0m \u001b[35m${logger}\u001b[0m `
    + `\u001b[2m-\u001b[0m ${message}`
}

function attachExtras(logs, ansi) {
  // A regular timestamp/thread/level/logger line with no "---", as produced by
  // common Spring Boot logging patterns. The last lines intentionally include
  // every level, a stack trace, stderr, a truncation marker, and a ready line.
  const extra = [
    ['DEBUG', 'restartedMain', 'c.s.t.f.c.Mapper', 'Preparing: SELECT id, order_no, status FROM order_delivery WHERE shard = ? ORDER BY created_at DESC LIMIT 50'],
    ['INFO', 'main', 'com.example.orders.OrderService', 'application startup completed in 2.418 seconds on http://127.0.0.1:4310'],
    ['WARN', 'scheduling-1', 'com.example.orders.Scheduler', 'lock wait exceeded 400 ms for job nightly-reconcile; retrying once'],
    ['ERROR', 'nio-8080-exec-7', 'com.example.orders.OrderService', 'Failed to submit order 1042: state changed while committing'],
    ['INFO', 'nio-8080-exec-7', 'c.s.t.f.c.Mapper', 'Parameters: shard=orders-2, status=READY, limit=20, traceId=preview-trace-0001'],
    ['DEBUG', 'restartedMain', 'c.s.t.f.c.OrderRepository', 'Binding 50 rows to projection OrderSummary with 12 scalar fields and 3 nested collections'],
    ['WARN', 'pool-2-thread-1', 'c.s.t.f.c.SqlTrace', 'slow query detected: rows=50, elapsed=812 ms, statement=select-recent-actions-by-tenant'],
  ]
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi
      ? '\u001b[1;31mjava.lang.IllegalStateException: order state changed while committing\u001b[0m'
      : 'java.lang.IllegalStateException: order state changed while committing',
    at: 0,
  })
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi
      ? '\u001b[31m    at com.example.orders.OrderService.commit(OrderService.java:142)\u001b[0m'
      : '    at com.example.orders.OrderService.commit(OrderService.java:142)',
    at: 0,
  })
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi
      ? '\u001b[31m    at com.example.orders.OrderController.submit(OrderController.java:58)\u001b[0m'
      : '    at com.example.orders.OrderController.submit(OrderController.java:58)',
    at: 0,
  })
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi
      ? '\u001b[31mCaused by: java.util.concurrent.TimeoutException: lock wait exceeded 1500 ms\u001b[0m'
      : 'Caused by: java.util.concurrent.TimeoutException: lock wait exceeded 1500 ms',
    at: 0,
  })
  logs.push({
    seq: logs.length + 1,
    stream: 'stderr',
    text: ansi
      ? '\u001b[91m[preview] stderr sample: order retry budget exhausted (attempt 3 of 3)\u001b[0m'
      : '[preview] stderr sample: order retry budget exhausted (attempt 3 of 3)',
    at: 0,
  })
  for (const [level, thread, logger, message] of extra) {
    const time = timeAt(logs.length)
    logs.push({
      seq: logs.length + 1,
      stream: 'stdout',
      text: ansi ? decorateAnsi(time, thread, level, logger, message, logs.length) : `${time} [${thread}] ${level.padEnd(5)} ${logger} - ${message}`,
      at: 0,
    })
  }
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi
      ? `\u001b[92m${timeAt(logs.length)} [main] INFO com.example.orders.PreviewApplication\u001b[0m - Preview worker ready on port 4310 - waiting for requests`
      : `${timeAt(logs.length)} [main] INFO  com.example.orders.PreviewApplication - Preview worker ready on port 4310 - waiting for requests`,
    at: 0,
  })
}

function mainLogs(mode) {
  const ansi = mode === 'ansi'
  const logs = []
  for (let index = 0; index < 410; index += 1) {
    const level = LEVELS[index % LEVELS.length]
    const thread = THREADS[(index * 3) % THREADS.length]
    const logger = LOGGERS[(index * 5) % LOGGERS.length]
    const template = MESSAGES[index % MESSAGES.length]
    const message = template.replace('{ms}', String(12 + (index * 17) % 640))
      + ` | traceId=preview-${pad(index, 4)} attempt=${1 + (index % 3)}`
    const time = timeAt(index)
    const text = ansi
      ? decorateAnsi(time, thread, level, logger, message, index)
      : `${time} [${thread}] ${level.padEnd(5)} ${logger} - ${message}`
    // An unclosed red SGR intentionally carries to the following log entry.
    // The state must continue only inside stdout, never into stderr or system.
    if (ansi && index === 396) {
      logs.push({ seq: logs.length + 1, stream: 'stdout', text: text + '\u001b[31m [carried-red]', at: 0 })
      continue
    }
    if (ansi && index === 397) {
      logs.push({ seq: logs.length + 1, stream: 'stdout', text: ` ${time} [stdout-ansi] inherited red state\u001b[0m`, at: 0 })
      continue
    }
    logs.push({ seq: logs.length + 1, stream: index % 37 === 0 ? 'stderr' : 'stdout', text, at: 0 })
  }
  // A line truncated by the host must keep its visible hint even if the stored
  // text does not already contain the ellipsis added by a newer host version.
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi
      ? `\u001b[90m${timeAt(410)}\u001b[0m [main] INFO  c.s.t.f.c.Mapper - long SQL parameter preview was cut by the bounded line store`
      : `${timeAt(410)} [main] INFO  c.s.t.f.c.Mapper - long SQL parameter preview was cut by the bounded line store`,
    truncated: true,
    at: 0,
  })
  // A couple of Maven-style lines appear near the tail so both plain-log
  // heuristics and ANSI rendering can be inspected in the screenshots.
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi ? '\u001b[32m[INFO]\u001b[0m --- preview:3.5.14:run (default-cli) @ preview-order-service ---' : '[INFO] --- preview:3.5.14:run (default-cli) @ preview-order-service ---',
    at: 0,
  })
  logs.push({
    seq: logs.length + 1,
    stream: 'stdout',
    text: ansi ? '\u001b[33m[WARNING]\u001b[0m The preview fixture contains synthetic data only.' : '[WARNING] The preview fixture contains synthetic data only.',
    at: 0,
  })
  attachExtras(logs, ansi)
  return logs
}

function secondaryLogs(mode) {
  const ansi = mode === 'ansi'
  const logs = []
  for (let index = 0; index < 9; index += 1) {
    const time = timeAt(index + 500)
    const message = `ORDERS_ONLY sample line ${index + 1}: selected the preview orders fixture`
    logs.push({
      seq: index + 1,
      stream: index === 8 ? 'stderr' : 'stdout',
      text: ansi
        ? (index === 8 ? `\u001b[91m${time} [orders-preview] ERROR ${message}\u001b[0m` : `\u001b[32m${time} [orders-preview] INFO\u001b[0m ${message}`)
        : `${time} [orders-preview] ${index === 8 ? 'ERROR' : 'INFO '} com.example.orders.OrdersPreview - ${message}`,
      at: 0,
    })
  }
  return logs
}

export function buildPreviewModel(mode = 'ansi') {
  const list = services()
  for (const service of list) {
    if (['spring-boot-maven', 'spring-boot-gradle', 'java-maven', 'java-gradle', 'java'].includes(service.group)) {
      service.runConfig = previewRunConfig(service)
    }
  }
  const logsByService = {}
  logsByService[list[0].id] = mainLogs(mode)
  logsByService[list[1].id] = secondaryLogs(mode)
  const states = {}
  for (const service of list) states[service.id] = { status: 'idle', pid: null, phase: null, exitCode: null }
  states[list[0].id] = { status: 'running', pid: 43127, phase: null, logEpoch: 1 }
  states[list[1].id] = { status: 'exited', pid: null, phase: null, exitCode: 1 }
  states[list[2].id] = { status: 'starting', pid: null, phase: 'compile' }
  return {
    services: list,
    states,
    logsByService,
    epochs: Object.fromEntries(list.map((service) => [service.id, 1])),
    droppedByService: { [list[0].id]: 7 },
    workspace: { name: 'Preview Workspace', path: '/workspace/preview' },
    stats: { skippedProjects: 14, truncated: false, skippedSymlinks: 2 },
    initialServiceId: list[0].id,
  }
}
