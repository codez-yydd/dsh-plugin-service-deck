import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const testRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const temporaryRoot = path.join(testRoot, '.test-tmp')

export async function makeWorkspace(files = {}, prefix = 'workspace-') {
  await fs.mkdir(temporaryRoot, { recursive: true })
  const root = await fs.mkdtemp(path.join(temporaryRoot, prefix))
  for (const [relative, content] of Object.entries(files)) {
    const absolute = path.join(root, relative)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    if (content && typeof content === 'object' && !Buffer.isBuffer(content) && content.symlink) {
      await fs.symlink(content.symlink, absolute, content.type ?? 'file')
    } else {
      await fs.writeFile(absolute, content)
    }
  }
  return {
    root,
    async cleanup() {
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}

export async function makeTempDirectory(prefix = 'temp-') {
  await fs.mkdir(temporaryRoot, { recursive: true })
  return fs.mkdtemp(path.join(temporaryRoot, prefix))
}

export async function waitFor(predicate, options = {}) {
  const timeoutMs = options.timeoutMs ?? 10000
  const intervalMs = options.intervalMs ?? 25
  const started = Date.now()
  let lastError
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await predicate()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  const suffix = lastError ? `: ${lastError.message}` : ''
  throw new Error(`${options.message ?? 'Condition was not met within the timeout'}${suffix}`)
}

export async function writeFiles(root, files = {}) {
  for (const [relative, content] of Object.entries(files)) {
    const absolute = path.join(root, relative)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    await fs.writeFile(absolute, content)
  }
}
