import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const libDirectory = path.join(root, 'lib')
const files = [
  path.join(root, 'host.js'),
  path.join(root, 'client.js'),
  ...fs.readdirSync(libDirectory)
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => path.join(libDirectory, name)),
]

let failed = false
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' })
  if (result.status !== 0) failed = true
}
if (failed) process.exitCode = 1
else console.log(`checked ${files.length} JavaScript files`)
