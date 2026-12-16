import { ServiceDeckError } from './errors.js'
import { scanWorkspace } from './scanner.js'

function publicCatalog(scan, workspace, manager) {
  const scanned = scan.publicServices
  const scannedIds = new Set(scanned.map((service) => service.id))
  const removed = manager.activeServices(workspace.workspaceId)
    .filter((service) => !scannedIds.has(service.id))
  return {
    workspace: { name: workspace.title, path: workspace.root },
    scannedAt: scan.scannedAt,
    durationMs: scan.durationMs,
    services: [...scanned, ...removed],
    states: manager.states(workspace.workspaceId),
    stats: scan.stats,
    warnings: scan.warnings,
    notes: scan.notes,
  }
}

/**
 * Host-side coordinator. Service identities and launch plans come only from a
 * fresh static scan of the resolved Session workspace; the browser only selects
 * one of those service ids.
 */
export function createServiceDeckService({
  resolveWorkspace,
  manager,
  scan = scanWorkspace,
  scanOptions = {},
}) {
  async function workspaceFor(sessionId) {
    return resolveWorkspace(sessionId)
  }

  async function freshServices(workspace) {
    const result = await scan(workspace.root, scanOptions)
    return result
  }

  function findService(scan, serviceId) {
    const service = scan.services.find((candidate) => candidate.id === serviceId)
    if (!service) {
      throw new ServiceDeckError(
        'SERVICE_NOT_FOUND',
        'This service is no longer present in the workspace. Refresh the list.',
        { status: 404 },
      )
    }
    return service
  }

  function ensureTools(service) {
    if (service.missingTools.length === 0) return
    const names = service.missingTools.join('、')
    throw new ServiceDeckError('MISSING_TOOL', `缺少工具：${names}`, {
      status: 409,
      details: { missingTools: [...service.missingTools] },
    })
  }

  return {
    async catalog(sessionId) {
      const workspace = await workspaceFor(sessionId)
      const scan = await freshServices(workspace)
      return publicCatalog(scan, workspace, manager)
    },

    async sync(sessionId, watch) {
      const workspace = await workspaceFor(sessionId)
      const states = manager.states(workspace.workspaceId)
      if (!watch) return { states }
      const result = manager.logs(workspace.workspaceId, watch.serviceId, watch)
      return {
        states: { ...states, [watch.serviceId]: result.state },
        watch: result,
      }
    },

    async start(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const scan = await freshServices(workspace)
      const service = findService(scan, serviceId)
      ensureTools(service)
      await manager.start(workspace.workspaceId, service, workspace.root)
      return { states: manager.states(workspace.workspaceId) }
    },

    async stop(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      await manager.stop(workspace.workspaceId, serviceId)
      return { states: manager.states(workspace.workspaceId) }
    },

    async restart(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const scan = await freshServices(workspace)
      const service = findService(scan, serviceId)
      ensureTools(service)
      await manager.restart(workspace.workspaceId, service, workspace.root)
      return { states: manager.states(workspace.workspaceId) }
    },

    async clearLogs(sessionId, serviceId) {
      const workspace = await workspaceFor(sessionId)
      const result = manager.clearLogs(workspace.workspaceId, serviceId)
      return {
        states: { ...manager.states(workspace.workspaceId), [serviceId]: result.state },
        watch: result,
      }
    },

    async dispose() {
      await manager.dispose()
    },
  }
}
