import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { handleApiRequest } from './lib/api.js'
import { createGradleInitScript } from './lib/gradle-init.js'
import { PackageTaskManager } from './lib/package-manager.js'
import { ServiceProcessManager } from './lib/process-manager.js'
import { scanWorkspace } from './lib/scanner.js'
import { createServiceDeckService } from './lib/service-deck.js'
import { createWorkspaceResolver } from './lib/workspace.js'
import { MavenSettingsStore, MavenWorkbenchStore } from './lib/maven-settings.js'

export const name = 'dsh-plugin-service-deck'
export const inject = ['connection', 'sessions', 'workspaceRegistry', 'workingDirectory']

/**
 * Host entry. The browser only supplies its Session id and an opaque service
 * id; this half resolves the workspace, rescans launch plans, validates paths,
 * and owns process and log lifetimes.
 */
export async function apply(ctx) {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-plugin-service-deck-'))
  const gradleInit = await createGradleInitScript(tempDirectory)
  const manager = new ServiceProcessManager()
  const profileDirectory = process.env.DSH_PROFILE_DIR || path.join(os.homedir(), '.dsh')
  const javaConfigDirectory = path.join(profileDirectory, 'plugin-data', 'dsh-plugin-service-deck')
  const mavenSettingsStore = new MavenSettingsStore({ directory: javaConfigDirectory })
  const mavenWorkbenchStore = new MavenWorkbenchStore({ directory: javaConfigDirectory })
  const packageManager = new PackageTaskManager({
    mavenSettingsProvider: () => mavenSettingsStore.read(),
  })
  const resolveWorkspace = createWorkspaceResolver({
    sessions: ctx.sessions,
    workspaceRegistry: ctx.workspaceRegistry,
    workingDirectory: ctx.workingDirectory,
  })
  const deck = createServiceDeckService({
    resolveWorkspace,
    manager,
    packageManager,
    scan: scanWorkspace,
    scanOptions: { gradleInitScript: gradleInit.file },
    configDirectory: javaConfigDirectory,
    mavenSettingsStore,
    mavenWorkbenchStore,
  })

  ctx.effect(() => {
    const disposeRoute = ctx.connection.fetch.register({
      path: '/api/serviceDeck',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleApiRequest(request, deck),
    })
    const onExit = () => {
      manager.killAllSync()
      packageManager.killAllSync()
    }
    process.once('exit', onExit)
    return async () => {
      process.off('exit', onExit)
      try {
        disposeRoute?.()
      } finally {
        try {
          await manager.dispose()
        } finally {
          try {
            await packageManager.dispose()
          } finally {
            await fs.rm(tempDirectory, { recursive: true, force: true }).catch(() => {})
          }
        }
      }
    }
  })
}

export const __hostInternals = { ServiceProcessManager, createServiceDeckService }
