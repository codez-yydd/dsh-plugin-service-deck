import fs from 'node:fs/promises'
import path from 'node:path'
import { ServiceDeckError } from './errors.js'

function isInside(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

/**
 * Resolve the current Session's associated workspace on the Host. The browser
 * supplies only an opaque Session id. No directory, path, command, environment,
 * or workspace id supplied by the browser is ever used to choose the root.
 */
export function createWorkspaceResolver({
  sessions,
  workspaceRegistry,
  workingDirectory,
  realpath = fs.realpath,
  stat = fs.stat,
} = {}) {
  if (!sessions || typeof sessions.get !== 'function') {
    throw new TypeError('createWorkspaceResolver requires sessions.get()')
  }
  if (!workspaceRegistry || typeof workspaceRegistry.list !== 'function') {
    throw new TypeError('createWorkspaceResolver requires workspaceRegistry.list()')
  }

  return async function resolveSessionWorkspace(sessionId) {
    const session = sessions.get(sessionId)
    if (!session) {
      throw new ServiceDeckError(
        'SESSION_NOT_LIVE',
        'This Session is not live on the host; open it again before using Services.',
        { status: 409 },
      )
    }

    const workspaces = workspaceRegistry.list()
      .filter((workspace) => Array.isArray(workspace?.sessionIds) && workspace.sessionIds.includes(sessionId))
    if (workspaces.length === 0) {
      throw new ServiceDeckError(
        'WORKSPACE_NOT_ASSOCIATED',
        'This Session is not associated with a registered workspace.',
        { status: 409 },
      )
    }
    if (workspaces.length > 1) {
      throw new ServiceDeckError(
        'WORKSPACE_AMBIGUOUS',
        'This Session is associated with more than one workspace.',
        { status: 409 },
      )
    }
    const workspace = workspaces[0]
    if (workspace.sessionIds.filter((id) => id === sessionId).length !== 1) {
      throw new ServiceDeckError('WORKSPACE_AMBIGUOUS', 'The workspace has an invalid Session account.', { status: 409 })
    }

    let root
    try {
      root = await realpath(workspace.path)
      const info = await stat(root)
      if (!info.isDirectory()) throw new Error('not a directory')
    } catch {
      throw new ServiceDeckError(
        'WORKSPACE_UNAVAILABLE',
        'The workspace associated with this Session is unavailable.',
        { status: 409 },
      )
    }

    if (workingDirectory) {
      if (typeof workingDirectory.host === 'function') {
        const remote = workingDirectory.host(session)
        if (remote) {
          throw new ServiceDeckError(
            'WORKSPACE_REMOTE_UNSUPPORTED',
            'Services only run in the local workspace; this Session uses another execution host.',
            { status: 409 },
          )
        }
      }
      if (typeof workingDirectory.get === 'function') {
        let current
        try {
          current = await realpath(workingDirectory.get(session))
        } catch {
          throw new ServiceDeckError('WORKSPACE_UNAVAILABLE', 'The Session working directory is unavailable.', { status: 409 })
        }
        if (!isInside(root, current)) {
          throw new ServiceDeckError(
            'WORKSPACE_MISMATCH',
            'The Session working directory is outside its associated workspace.',
            { status: 409 },
          )
        }
      }
    }

    return {
      workspaceId: String(workspace.id),
      title: typeof workspace.title === 'string' && workspace.title.trim() ? workspace.title : path.basename(root),
      root,
      path: workspace.path,
    }
  }
}
