import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  findJavaMainClasses,
  parseCargoManifest,
  parsePom,
  parseXml,
  xmlChild,
  xmlChildren,
  xmlText,
} from './parsers.js'
import { findExecutable, isExecutableFile, ToolChecker } from './tooling.js'

export const SCAN_LIMITS = Object.freeze({
  maxDirectories: 6000,
  maxFiles: 30000,
  maxDepth: 12,
  maxMarkerBytes: 2 * 1024 * 1024,
  maxJavaBytes: 1024 * 1024,
  maxJavaSources: 500,
})

const SKIP_DIRECTORIES = new Set([
  'node_modules', 'bower_components', 'jspm_packages',
  'target', 'build', 'dist', 'out', 'bin', 'obj',
  '.gradle', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache',
  '.venv', 'venv', 'env', 'virtualenv', 'site-packages', '__pycache__', '.tox', '.pytest_cache',
  'vendor', 'Pods', 'Carthage', 'DerivedData',
  'coverage', '.nyc_output', '.cache', '.yarn', '.pnpm-store',
  '.idea', '.vscode', '.git', '.hg', '.svn',
])

const GROUP_ORDER = [
  'spring-boot-maven', 'spring-boot-gradle',
  'java-maven', 'java-gradle', 'java',
  'node', 'python', 'go', 'rust', 'dotnet', 'php', 'ruby',
]

export const GROUP_LABELS = Object.freeze({
  'spring-boot-maven': 'Spring Boot · Maven',
  'spring-boot-gradle': 'Spring Boot · Gradle',
  'java-maven': 'Java · Maven',
  'java-gradle': 'Java · Gradle',
  java: 'Java',
  node: 'Node.js',
  python: 'Python',
  go: 'Go',
  rust: 'Rust',
  dotnet: '.NET',
  php: 'PHP',
  ruby: 'Ruby',
})

const NODE_RUNNABLE_SCRIPT = /^(?:dev|develop|start|serve|app|server|web)(?:[:._-].*)?$/i
const NODE_EXCLUDED_SCRIPT = /(?:^|[:._-])(?:test|tests|build|compile|lint|format|typecheck|clean|prepare|prepack|postinstall|preinstall|release|publish|generate|codegen|check|coverage|docs?|storybook|stories|mock|mocks|playground|benchmark|e2e|example|examples|sample|samples)(?:$|[:._-])/i
const PHP_RUNNABLE_SCRIPT = /^(?:dev|develop|start|serve|watch|queue:work|queue:listen|horizon|octane:start|reverb:start|websocket:serve)(?::.*)?$/i
const NODE_WORKSPACE_FORWARDING = /(?:\b(?:turbo|nx|lerna|ultra|wireit)\b|\b(?:pnpm|npm|yarn|bun)\b[^\n]*(?:\s-r\b|--recursive\b|--filter\b|--filter=|\s-w\b|--workspace\b|--workspaces\b)|\b(?:run-p|run-s|npm-run-all|concurrently)\b[^\n]*\b(?:dev|start|serve|watch|preview)\b|\b(?:pnpm|npm|yarn|bun)\b[^\n]*(?:--dir\b|-C\b|--prefix\b)[^\n]*(?:apps|packages)[\\/]|\bcd\s+(?:apps|packages)[\\/])/i
const NON_APPLICATION_PATH_TOKENS = new Set([
  'test', 'tests', 'spec', 'specs', 'testing', 'fixture', 'fixtures',
  'bench', 'benchmark', 'benchmarks',
  'doc', 'docs', 'documentation',
  'example', 'examples',
  'mock', 'mocks', 'playground', 'playgrounds', 'sandbox', 'scratch',
  'generated', 'gen', 'experiment', 'experiments',
])
const UTILITY_MAIN_TOKENS = new Set([
  'util', 'utils', 'utility', 'helper', 'manager', 'generator', 'probe', 'check', 'checker',
  'tool', 'tools', 'parser', 'converter', 'encoder', 'decoder', 'cipher', 'hash',
  'reader', 'writer', 'editor', 'factory', 'benchmark',
])
const APPLICATION_MAIN_ENDINGS = new Set([
  'main', 'app', 'application', 'server', 'launcher', 'bootstrap', 'start', 'starter',
  'entry', 'client', 'desktop', 'console',
])

function toPosix(file) {
  return file.split(path.sep).join('/')
}

function relativePath(root, file) {
  const relative = path.relative(root, file)
  return relative === '' ? '.' : toPosix(relative)
}

function displayPathFromCwd(cwd, file) {
  const relative = toPosix(path.relative(cwd, file))
  if (relative === '') return path.basename(file)
  return relative.startsWith('.') ? relative : './' + relative
}

function quoteArg(arg) {
  const text = String(arg)
  if (text.length === 0) return "''"
  if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(text)) return text
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

export function formatCommand(executable, args = []) {
  return [executable, ...args].map(quoteArg).join(' ')
}

function serviceId(signature) {
  return 'svc-' + crypto.createHash('sha256').update(signature).digest('hex').slice(0, 24)
}

function under(parent, candidate) {
  const relative = path.relative(parent, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

function isSkippedName(name) {
  return name.startsWith('.') || SKIP_DIRECTORIES.has(name)
}

function tokenizeName(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part.toLowerCase())
}

function isAuxiliaryProjectName(name) {
  const tokens = tokenizeName(name)
  if (tokens.includes('updater')) return true
  if (tokens.includes('update') && tokens.some((token) => ['helper', 'tool', 'utility', 'agent', 'installer', 'launcher'].includes(token))) {
    return true
  }
  return false
}

function isNonApplicationRelativePath(relative) {
  if (!relative || relative === '.') return false
  return relative.split('/').some((segment) => tokenizeName(segment).some((token) => NON_APPLICATION_PATH_TOKENS.has(token)))
}

function isApplicationMainName(name) {
  const tokens = tokenizeName(name)
  return tokens.length > 0 && APPLICATION_MAIN_ENDINGS.has(tokens.at(-1))
}

function isUtilityMainName(name) {
  const tokens = tokenizeName(name)
  return tokens.some((token) => UTILITY_MAIN_TOKENS.has(token))
}

function flattenJavaClasses(candidateClasses) {
  const all = []
  for (const candidate of candidateClasses) {
    for (const javaClass of candidate.classes) all.push({ candidate, javaClass })
  }
  return all
}

function selectNonBootJavaClasses(candidates, explicitMainClasses = [], options = {}) {
  const all = flattenJavaClasses(candidates)
  if (all.length === 0) return []
  const explicit = new Set(explicitMainClasses.filter(Boolean))
  if (explicit.size > 0) {
    const configured = all.filter(({ javaClass }) => explicit.has(javaClass.qualifiedName) || explicit.has(javaClass.className))
    if (configured.length > 0) return configured
  }
  if (all.length === 1) {
    const only = all[0]
    if (!isUtilityMainName(only.javaClass.className) || options.allowSingleUtility) return [only]
    return []
  }
  return all.filter(({ javaClass }) => isApplicationMainName(javaClass.className) && !isUtilityMainName(javaClass.className))
}

function configuredMavenMainClasses(text) {
  const values = []
  const pattern = /<mainClass>\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*<\/mainClass>/g
  let match
  while ((match = pattern.exec(text)) !== null) values.push(match[1])
  return values
}

function configuredGradleMainClasses(text) {
  const values = []
  const pattern = /\bmainClass(?:Name)?\s*(?:=\s*|\.set\(\s*|\.set\s+)?['"]([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)['"]/g
  let match
  while ((match = pattern.exec(text)) !== null) values.push(match[1])
  return values
}

async function walk(root, options) {
  const limits = { ...SCAN_LIMITS, ...(options.limits ?? {}) }
  const directories = [root]
  const files = []
  const counts = { symlinks: 0, skippedDirectories: 0, unreadable: 0 }
  let truncated = false
  let truncatedBy = null
  const stack = [{ directory: root, depth: 0 }]
  const seen = new Set([root])

  while (stack.length > 0) {
    options.signal?.throwIfAborted()
    const { directory, depth } = stack.pop()
    let entries
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch (error) {
      if (directory === root) throw error
      counts.unreadable += 1
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    const children = []
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name)
      const symlink = entry.isSymbolicLink()
      if (symlink) {
        counts.symlinks += 1
        continue
      }
      if (entry.isDirectory()) {
        if (isSkippedName(entry.name)) {
          counts.skippedDirectories += 1
          continue
        }
        children.push({ name: entry.name, absolute, type: 'directory' })
        continue
      }
      if (!entry.isFile()) continue
      if (entry.name.startsWith('.')) continue
      children.push({ name: entry.name, absolute, type: 'file' })
    }

    for (const child of children.reverse()) {
      if (child.type === 'directory') {
        if (depth + 1 > limits.maxDepth) {
          truncated = true
          truncatedBy ??= 'depth'
          counts.skippedDirectories += 1
          continue
        }
        if (directories.length >= limits.maxDirectories) {
          truncated = true
          truncatedBy ??= 'directories'
          continue
        }
        if (seen.has(child.absolute)) continue
        seen.add(child.absolute)
        directories.push(child.absolute)
        stack.push({ directory: child.absolute, depth: depth + 1 })
      } else {
        if (files.length >= limits.maxFiles) {
          truncated = true
          truncatedBy ??= 'files'
          continue
        }
        files.push(child.absolute)
      }
    }
  }
  return { directories, files, counts, truncated, truncatedBy, limits }
}

function makeFileLookup(files) {
  const byDirectory = new Map()
  const byName = new Map()
  for (const file of files) {
    const directory = path.dirname(file)
    const name = path.basename(file)
    if (!byDirectory.has(directory)) byDirectory.set(directory, [])
    byDirectory.get(directory).push(file)
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(file)
  }
  return {
    byDirectory,
    byName,
    filesIn(directory) {
      return byDirectory.get(directory) ?? []
    },
    namesIn(directory) {
      return new Set((byDirectory.get(directory) ?? []).map((file) => path.basename(file)))
    },
    has(directory, ...names) {
      return names.some((name) => (byDirectory.get(directory) ?? []).some((file) => path.basename(file) === name))
    },
    named(name) {
      return byName.get(name) ?? []
    },
  }
}

function nearestMarkedAncestor(directory, root, lookup, settings = false) {
  let current = directory
  while (true) {
    if (settings) {
      if (lookup.has(current, 'settings.gradle', 'settings.gradle.kts')) return current
    } else if (lookup.has(current, 'pom.xml', 'build.gradle', 'build.gradle.kts')) {
      return current
    }
    if (current === root) return null
    const parent = path.dirname(current)
    if (parent === current || !under(root, parent)) return null
    current = parent
  }
}

function findAncestorFile(directory, root, lookup, names) {
  let current = directory
  while (true) {
    for (const name of names) {
      if (lookup.has(current, name)) return path.join(current, name)
    }
    if (current === root) return null
    const parent = path.dirname(current)
    if (parent === current || !under(root, parent)) return null
    current = parent
  }
}

async function findWorkspaceVenvPython(root, directory) {
  let current = directory
  while (true) {
    for (const venvName of ['.venv', 'venv', 'env', 'virtualenv']) {
      const venvDirectory = path.join(current, venvName)
      let venvInfo
      try {
        venvInfo = await fs.lstat(venvDirectory)
      } catch {
        continue
      }
      // A venv directory itself may not be a symlink leading outside the workspace.
      if (!venvInfo.isDirectory() || venvInfo.isSymbolicLink()) continue
      let realVenv
      try {
        realVenv = await fs.realpath(venvDirectory)
      } catch {
        continue
      }
      if (!under(root, realVenv)) continue
      const binName = process.platform === 'win32' ? 'Scripts' : 'bin'
      const binDirectory = path.join(venvDirectory, binName)
      let binInfo
      try {
        binInfo = await fs.lstat(binDirectory)
      } catch {
        continue
      }
      if (!binInfo.isDirectory() || binInfo.isSymbolicLink()) continue
      try {
        if (!under(root, await fs.realpath(binDirectory))) continue
      } catch {
        continue
      }
      const executable = path.join(binDirectory, process.platform === 'win32' ? 'python.exe' : 'python')
      // The python entry commonly links to a system interpreter. Keep that
      // legitimate link, while all directory components above are confined to
      // this workspace and were checked without following a symlink.
      if (await isExecutableFile(executable)) return executable
    }
    if (current === root) return null
    const parent = path.dirname(current)
    if (parent === current || !under(root, parent)) return null
    current = parent
  }
}

function classSimpleName(qualifiedName) {
  const index = qualifiedName.lastIndexOf('.')
  return index === -1 ? qualifiedName : qualifiedName.slice(index + 1)
}

function pythonTechnology(file, text) {
  if (/^\s*(?:from|import)\s+streamlit\b/m.test(text)) return 'Streamlit'
  if (/^\s*(?:from|import)\s+gradio\b/m.test(text)) return 'Gradio'
  if (/\bFastAPI\s*\(/.test(text)) return 'FastAPI'
  if (/\bFlask\s*\(/.test(text)) return 'Flask'
  return ''
}

function frameworkFromNodePackage(pkg) {
  const dependencies = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  const has = (name) => Object.hasOwn(dependencies, name)
  if (has('next')) return 'Next.js'
  if (has('nuxt')) return 'Nuxt'
  if (has('@angular/core')) return 'Angular'
  if (has('@sveltejs/kit') || has('svelte')) return 'Svelte'
  if (has('vite') && has('vue')) return 'Vue + Vite'
  if (has('vite') && has('react')) return 'React + Vite'
  if (has('vite')) return 'Vite'
  if (has('vue')) return 'Vue'
  if (has('react-scripts')) return 'React'
  if (has('astro')) return 'Astro'
  if (has('electron')) return 'Electron'
  if (has('@nestjs/core')) return 'NestJS'
  return 'Node.js'
}

function hasNodeWorkspaces(pkg) {
  if (Array.isArray(pkg.workspaces)) return true
  return Boolean(pkg.workspaces && typeof pkg.workspaces === 'object' && Array.isArray(pkg.workspaces.packages))
}

function nodeScriptPriority(name) {
  const lower = name.toLowerCase()
  if (lower === 'dev') return 0
  if (/^dev[:._-]/.test(lower)) return 1
  if (lower === 'start') return 2
  if (/^start[:._-]/.test(lower)) return 3
  if (lower === 'serve') return 4
  if (/^serve[:._-]/.test(lower)) return 5
  if (lower === 'develop') return 6
  if (['app', 'server', 'web'].includes(lower)) return 7
  return 8
}

function isNodeLibraryProject(pkg, directory, root, insideWorkspace, script, command, hasIndexHtml) {
  const relative = relativePath(root, directory)
  const pathTokens = tokenizeName(relative)
  const pathLooksLibrary = pathTokens.some((token) => ['component', 'components', 'uikit', 'hooks', 'icons', 'theme', 'themes', 'styles', 'library', 'libraries', 'sdk'].includes(token))
    || /(?:^|[-_.])ui(?:$|[-_.])/.test(relative.toLowerCase())
  const pathLooksLikeApp = pathTokens.some((token) => ['app', 'apps', 'application', 'web', 'site', 'admin', 'server', 'dashboard', 'console', 'portal', 'mobile', 'client', 'electron'].includes(token))
  const dependencies = {
    ...(pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}),
    ...(pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {}),
  }
  const appSignals = ['next', 'nuxt', '@angular/core', 'electron', 'expo', '@remix-run/react', 'react-scripts', '@sveltejs/kit', 'astro']
    .some((name) => Boolean(dependencies[name] || pkg.peerDependencies?.[name]))
  const hasPeerDependencies = Boolean(pkg.peerDependencies && typeof pkg.peerDependencies === 'object' && Object.keys(pkg.peerDependencies).length > 0)
  const hasStorybook = Object.values(pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {})
    .some((value) => typeof value === 'string' && /\bstorybook\b/i.test(value))
    || Object.keys(dependencies).some((name) => /^@?storybook\//.test(name))
  const libraryFields = typeof pkg.module === 'string' || typeof pkg.types === 'string'
    || typeof pkg.typings === 'string' || Boolean(pkg.exports)
  const buildOrWatch = /\b(?:vite|rollup|webpack|tsup|unbuild|microbundle|babel|tsc|esbuild|swc|rspack)\b[^\n]*(?:\bbuild\b|--watch\b|\s-w\b)/i.test(command)
  const serverCommand = /\b(?:node|nodemon|tsx|ts-node|bun|deno|nest|fastify|serve|uvicorn|gunicorn|flask|rails|php)\b/i.test(command)
  if (buildOrWatch) return true
  if (appSignals) return false
  if (hasIndexHtml || serverCommand) return false
  if (hasPeerDependencies || hasStorybook) return true
  if (libraryFields && (insideWorkspace || (pathLooksLibrary && !pathLooksLikeApp))) return true
  return false
}

async function detectNodeProjects(context, pkgFiles) {
  const { root, lookup, addService, readText, markSkipped } = context
  const records = []
  for (const file of pkgFiles) {
    const text = await readText(file)
    if (text === null) continue
    let pkg
    try {
      pkg = JSON.parse(text)
    } catch {
      context.warn('invalid-package-json', relativePath(root, file))
      continue
    }
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) continue
    records.push({ file, directory: path.dirname(file), pkg })
  }
  const workspaceRoots = new Set(records
    .filter(({ directory, pkg }) => hasNodeWorkspaces(pkg) || lookup.has(directory, 'pnpm-workspace.yaml') || lookup.has(directory, 'lerna.json'))
    .map(({ directory }) => directory))

  for (const { file, directory, pkg } of records) {
    const relative = relativePath(root, directory)
    if (isNonApplicationRelativePath(relative) || (relative !== '.' && isAuxiliaryProjectName(path.basename(directory)))
      || (typeof pkg.name === 'string' && isAuxiliaryProjectName(pkg.name.replace(/^@[^/]+\//, '')))) {
      markSkipped()
      continue
    }
    const scripts = pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts) ? pkg.scripts : {}
    const candidates = Object.keys(scripts)
      .filter((name) => typeof scripts[name] === 'string' && NODE_RUNNABLE_SCRIPT.test(name) && !NODE_EXCLUDED_SCRIPT.test(name))
      .sort((a, b) => nodeScriptPriority(a) - nodeScriptPriority(b) || a.length - b.length || a.localeCompare(b))
    if (candidates.length === 0) {
      markSkipped()
      continue
    }
    const insideWorkspace = [...workspaceRoots].some((workspaceRoot) => workspaceRoot !== directory && under(workspaceRoot, directory))
    const script = candidates[0]
    const command = scripts[script]
    const library = isNodeLibraryProject(pkg, directory, root, insideWorkspace, script, command, lookup.has(directory, 'index.html'))
    const workspaceRoot = workspaceRoots.has(directory)
    if (library || (workspaceRoot && NODE_WORKSPACE_FORWARDING.test(command))) {
      markSkipped()
      continue
    }

    let packageManager = ''
    const declared = typeof pkg.packageManager === 'string' ? /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager) : null
    if (declared) packageManager = declared[1]
    if (!packageManager) {
      let current = directory
      const lockOwners = [
        ['pnpm-lock.yaml', 'pnpm'],
        ['yarn.lock', 'yarn'],
        ['bun.lock', 'bun'],
        ['bun.lockb', 'bun'],
        ['package-lock.json', 'npm'],
        ['npm-shrinkwrap.json', 'npm'],
      ]
      while (true) {
        const match = lockOwners.find(([name]) => lookup.has(current, name))
        if (match) {
          packageManager = match[1]
          break
        }
        if (current === root) break
        const parent = path.dirname(current)
        if (parent === current || !under(root, parent)) break
        current = parent
      }
    }
    packageManager ||= 'npm'

    const required = [...new Set(packageManager === 'bun' ? ['bun'] : [packageManager, 'node'])]
    const missingTools = await context.missing(required)
    const technology = frameworkFromNodePackage(pkg)
    const baseName = typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim().replace(/^@[^/]+\//, '') : path.basename(directory)
    const args = ['run', script]
    addService({
      signature: `node:${relativePath(root, directory)}:${script}`,
      name: `${baseName} · ${script}`,
      group: 'node',
      groupLabel: GROUP_LABELS.node,
      technology,
      relativePath: relativePath(root, directory),
      description: `${technology} · scripts.${script}`,
      command: formatCommand(packageManager, args),
      missingTools,
      hints: context.platform === 'win32' && packageManager !== 'bun' ? ['windows-shim-unsupported'] : [],
      launch: {
        kind: 'spawn',
        executable: packageManager,
        args,
        cwd: directory,
      },
    })
  }
}

async function detectPythonProjects(context, directories) {
  const { root, lookup, addService, readText, markSkipped, tool, options } = context
  const pythonMarkers = new Set(['pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg', 'Pipfile'])
  for (const directory of directories) {
    const projectRelative = relativePath(root, directory)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(directory)))) continue
    const names = lookup.namesIn(directory)
    const pythonFiles = [...names].filter((name) => name.endsWith('.py')).sort()
    if (!['manage.py', 'app.py', 'main.py', 'server.py', 'run.py', 'wsgi.py', 'asgi.py'].some((name) => names.has(name))
      && ![...pythonMarkers].some((name) => names.has(name))
      && pythonFiles.length === 0) continue

    let interpreter = null
    let displayInterpreter = null
    let required = []
    const venvPython = await findWorkspaceVenvPython(root, directory)
    if (venvPython) {
      interpreter = venvPython
      displayInterpreter = displayPathFromCwd(root, venvPython)
    }
    if (!interpreter) {
      const order = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']
      for (const candidate of order) {
        if (await tool.available(candidate)) {
          interpreter = candidate
          displayInterpreter = candidate
          break
        }
      }
      if (!interpreter) {
        interpreter = order[0]
        displayInterpreter = order[0]
        required = order
      }
    }
    const missingTools = await context.missing(required.length ? required : [], { absentAlternative: Boolean(required.length) })

    let produced = 0
    const usedFiles = new Set()
    const addPython = (schema) => {
      produced += 1
      addService({
        ...schema,
        group: 'python',
        groupLabel: GROUP_LABELS.python,
        missingTools,
        hints: [],
        launch: {
          kind: 'spawn',
          executable: interpreter,
          args: schema.args,
          cwd: directory,
          ...(venvPython ? { allowExternalExecutable: true } : {}),
        },
      })
    }
    const baseName = path.basename(directory)

    if (names.has('manage.py')) {
      addPython({
        signature: `python:${relativePath(root, directory)}:manage.py`,
        name: `${baseName} · runserver`,
        technology: 'Django',
        relativePath: relativePath(root, directory),
        description: 'Django · manage.py',
        command: formatCommand(displayInterpreter, ['manage.py', 'runserver']),
        args: ['manage.py', 'runserver'],
      })
      usedFiles.add('manage.py')
    }

    const inspected = pythonFiles
      .filter((name) => !name.startsWith('test_') && !name.endsWith('_test.py') && name !== 'setup.py' && name !== 'conftest.py')
      .slice(0, 24)
    for (const name of inspected) {
      const text = await readText(path.join(directory, name))
      if (!text) continue
      const moduleName = name.slice(0, -3)
      const technology = pythonTechnology(name, text)
      const frameworkVariables = []
      if (technology === 'FastAPI') {
        const pattern = /^\s*([A-Za-z_][\w]*)\s*=\s*FastAPI\s*\(/gm
        let match
        while ((match = pattern.exec(text)) !== null) frameworkVariables.push(match[1])
      } else if (technology === 'Flask') {
        const pattern = /^\s*([A-Za-z_][\w]*)\s*=\s*Flask\s*\(/gm
        let match
        while ((match = pattern.exec(text)) !== null) frameworkVariables.push(match[1])
      }
      if (technology === 'FastAPI' || technology === 'Flask') {
        for (const variable of [...new Set(frameworkVariables)]) {
          const args = technology === 'FastAPI'
            ? ['-m', 'uvicorn', `${moduleName}:${variable}`]
            : ['-m', 'flask', '--app', `${moduleName}:${variable}`, 'run']
          addPython({
            signature: `python:${relativePath(root, directory)}:${moduleName}:${variable}:${technology}`,
            name: `${baseName} · ${technology} ${variable}`,
            technology,
            relativePath: relativePath(root, directory),
            description: `${technology} · ${name}`,
            command: formatCommand(displayInterpreter, args),
            args,
          })
          usedFiles.add(name)
        }
      } else if (technology === 'Streamlit') {
        const args = ['-m', 'streamlit', 'run', name]
        addPython({
          signature: `python:${relativePath(root, directory)}:${name}:streamlit`,
          name: `${baseName} · streamlit`,
          technology,
          relativePath: relativePath(root, directory),
          description: `Streamlit · ${name}`,
          command: formatCommand(displayInterpreter, args),
          args,
        })
        usedFiles.add(name)
      } else if (technology === 'Gradio' && /\.launch\s*\(/.test(text)) {
        const args = [name]
        addPython({
          signature: `python:${relativePath(root, directory)}:${name}:gradio`,
          name: `${baseName} · gradio`,
          technology,
          relativePath: relativePath(root, directory),
          description: `Gradio · ${name}`,
          command: formatCommand(displayInterpreter, args),
          args,
        })
        usedFiles.add(name)
      }
    }

    for (const name of ['app.py', 'main.py', 'server.py', 'run.py']) {
      if (!names.has(name) || usedFiles.has(name)) continue
      const text = await readText(path.join(directory, name))
      if (!text || !/if\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(text)) continue
      produced += 1
      addPython({
        signature: `python:${relativePath(root, directory)}:${name}:script`,
        name: `${baseName} · ${name}`,
        technology: 'Python',
        relativePath: relativePath(root, directory),
        description: `Python · ${name}`,
        command: formatCommand(displayInterpreter, [name]),
        args: [name],
      })
    }
    if (produced < 1) markSkipped()
    void options
  }
}

async function collectJavaCandidates(context, javaFiles) {
  const candidates = []
  for (const file of javaFiles) {
    const text = await context.readText(file, SCAN_LIMITS.maxJavaBytes)
    if (text === null) continue
    const classes = findJavaMainClasses(text)
    if (classes.length > 0) candidates.push({ file, classes })
  }
  return candidates
}

async function detectMaven(context, pomFiles, javaCandidates, ownerByFile) {
  const { root, lookup, addService, readText, markSkipped } = context
  const records = []
  const byFile = new Map()
  for (const file of pomFiles) {
    const text = await readText(file)
    if (text === null) continue
    const model = parsePom(text)
    if (!model) {
      context.warn('invalid-pom', relativePath(root, file))
      continue
    }
    const directory = path.dirname(file)
    const sourceDirectory = model.sourceDirectory
      ? (path.isAbsolute(model.sourceDirectory) ? model.sourceDirectory : path.resolve(directory, model.sourceDirectory))
      : null
    const sourceRoots = [path.join(directory, 'src', 'main', 'java')]
    if (sourceDirectory && under(root, sourceDirectory)) sourceRoots.push(sourceDirectory)
    const record = { file, directory, model, text, sourceRoots: [...new Set(sourceRoots)], parentFile: null }
    records.push(record)
    byFile.set(file, record)
  }
  for (const record of records) {
    const parent = record.model.parent
    if (!parent || parent.relativePath === null || parent.relativePath === '') continue
    let candidate = path.resolve(record.directory, parent.relativePath || '../pom.xml')
    if (!candidate.endsWith('.xml')) candidate = path.join(candidate, 'pom.xml')
    if (under(root, candidate) && byFile.has(candidate)) record.parentFile = candidate
  }

  const springBootCache = new Map()
  const isSpringBoot = (record, seen = new Set()) => {
    if (springBootCache.has(record.file)) return springBootCache.get(record.file)
    if (seen.has(record.file)) return false
    seen.add(record.file)
    const model = record.model
    let value = false
    if (model.parent?.artifactId === 'spring-boot-starter-parent'
      || model.parent?.groupId === 'org.springframework.boot') value = true
    if (model.plugins.some((plugin) => plugin.artifactId === 'spring-boot-maven-plugin'
      || (plugin.groupId === 'org.springframework.boot' && plugin.artifactId?.includes('spring-boot')))) value = true
    if (model.dependencies.some((dependency) => dependency.groupId === 'org.springframework.boot'
      || dependency.artifactId?.startsWith('spring-boot'))) value = true
    if (!value && record.parentFile) {
      const parentRecord = byFile.get(record.parentFile)
      if (parentRecord) value = isSpringBoot(parentRecord, seen)
    }
    springBootCache.set(record.file, value)
    return value
  }

  for (const record of records) {
    if (record.model.packaging === 'pom') {
      markSkipped()
      continue
    }
    const projectRelative = relativePath(root, record.directory)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(record.directory)))) {
      markSkipped()
      continue
    }
    const candidateClasses = []
    for (const candidate of javaCandidates) {
      if (ownerByFile.get(candidate.file) !== `maven:${record.file}`) continue
      candidateClasses.push(candidate)
    }
    if (candidateClasses.length === 0) {
      markSkipped()
      continue
    }
    const allClasses = flattenJavaClasses(candidateClasses)
    const bootClasses = allClasses.filter(({ javaClass }) => javaClass.springBoot)
    const bootConfigured = isSpringBoot(record)
    let boot = false
    let selectedClasses = bootClasses
    if (bootClasses.length > 0) {
      boot = true
    } else if (bootConfigured) {
      markSkipped()
      continue
    } else {
      selectedClasses = selectNonBootJavaClasses(candidateClasses, configuredMavenMainClasses(record.text))
      if (selectedClasses.length === 0) {
        markSkipped()
        continue
      }
    }
    const platform = context.platform
    const wrapperCandidate = platform === 'win32'
      ? findAncestorFile(record.directory, root, lookup, ['mvnw.cmd'])
      : null
    const wrapper = platform === 'win32'
      ? null
      : findAncestorFile(record.directory, root, lookup, ['mvnw'])
    let cwd
    let executable
    let displayExecutable
    let required
    let hints = platform === 'win32' && wrapperCandidate ? ['windows-wrapper-unsupported'] : []
    if (wrapper) {
      cwd = path.dirname(wrapper)
      executable = wrapper
      displayExecutable = displayPathFromCwd(cwd, wrapper)
      required = ['java']
      if (path.dirname(wrapper) !== record.directory) hints = ['parent-wrapper']
    } else {
      cwd = root
      executable = 'mvn'
      displayExecutable = 'mvn'
      required = ['mvn', 'java']
    }
    const baseArgs = ['-f', relativePathFrom(cwd, record.file)]
    const missingTools = await context.missing(required)
    for (const { javaClass } of selectedClasses) {
        const args = boot
          ? [...baseArgs, 'spring-boot:run', `-Dspring-boot.run.main-class=${javaClass.qualifiedName}`]
          : [...baseArgs, 'compile', 'exec:java', `-Dexec.mainClass=${javaClass.qualifiedName}`]
        const group = boot ? 'spring-boot-maven' : 'java-maven'
        addService({
          signature: `maven:${relativePath(root, record.file)}:${javaClass.qualifiedName}:${boot ? 'boot' : 'exec'}`,
          name: javaClass.className,
          group,
          groupLabel: GROUP_LABELS[group],
          technology: boot ? 'Spring Boot' : 'Java',
          relativePath: relativePath(root, record.directory),
          description: boot ? 'Spring Boot · Maven' : 'Java · Maven exec',
          command: formatCommand(displayExecutable, args),
          missingTools,
          hints: [...hints, ...(boot ? [] : ['maven-exec'])],
          launch: {
            kind: 'spawn',
            executable,
            args,
            cwd,
          },
        })
    }
  }
}

function relativePathFrom(cwd, file) {
  const relative = toPosix(path.relative(cwd, file))
  return relative === '' ? path.basename(file) : relative
}

async function detectGradle(context, buildFiles, javaCandidates, ownerByFile, options) {
  const { root, lookup, addService, readText, markSkipped, tool } = context
  const records = []
  for (const file of buildFiles) {
    const text = await readText(file)
    if (text === null) continue
    const directory = path.dirname(file)
    let gradleRoot = directory
    let cursor = directory
    while (true) {
      if (lookup.has(cursor, 'settings.gradle', 'settings.gradle.kts')) {
        gradleRoot = cursor
        break
      }
      if (cursor === root) break
      const parent = path.dirname(cursor)
      if (parent === cursor || !under(root, parent)) break
      cursor = parent
    }
    const buildTexts = []
    cursor = directory
    while (true) {
      for (const name of ['build.gradle', 'build.gradle.kts']) {
        const buildFile = path.join(cursor, name)
        const found = lookup.has(cursor, name)
        if (found) {
          const cached = buildFile === file ? text : await readText(buildFile)
          if (cached) buildTexts.push(cached)
        }
      }
      if (cursor === gradleRoot) break
      const parent = path.dirname(cursor)
      if (parent === cursor || !under(root, parent)) break
      cursor = parent
    }
    records.push({ file, directory, gradleRoot, text, buildTexts })
  }

  for (const record of records) {
    const projectRelative = relativePath(root, record.directory)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(record.directory)))) {
      markSkipped()
      continue
    }
    const candidateClasses = javaCandidates.filter((candidate) => ownerByFile.get(candidate.file) === `gradle:${record.file}`)
    if (candidateClasses.length === 0) {
      markSkipped()
      continue
    }
    const allText = record.buildTexts.join('\n')
    const bootConfigured = /org\.springframework\.boot|spring-boot-gradle-plugin/.test(allText)
    const application = /(?:id|apply\s+plugin\s*:)\s*\(?\s*['"]application['"]|plugins\s*\{[^}]*\bapplication\b/.test(allText)
    const bootClasses = flattenJavaClasses(candidateClasses).filter(({ javaClass }) => javaClass.springBoot)
    let boot = false
    let selectedClasses = bootClasses
    if (bootClasses.length > 0) {
      boot = true
    } else if (bootConfigured) {
      markSkipped()
      continue
    } else if (application) {
      selectedClasses = selectNonBootJavaClasses(candidateClasses, configuredGradleMainClasses(allText), { allowSingleUtility: true })
      if (selectedClasses.length === 0) {
        markSkipped()
        continue
      }
    } else {
      markSkipped()
      continue
    }
    const wrapperCandidate = context.platform === 'win32'
      ? findAncestorFile(record.directory, root, lookup, ['gradlew.bat'])
      : null
    const wrapper = context.platform === 'win32'
      ? null
      : findAncestorFile(record.directory, root, lookup, ['gradlew'])
    const executable = wrapper || 'gradle'
    const displayExecutable = wrapper ? './' + relativePath(root, wrapper) : 'gradle'
    const cwd = root
    const required = [...new Set([...(wrapper ? [] : ['gradle']), 'java'])]
    const missingTools = await context.missing(required)
    const relativeBuild = relativePathFrom(cwd, record.directory)
    const projectArgs = relativeBuild === '.' ? [] : ['-p', relativeBuild]
    const initScript = options.gradleInitScript || '<dsh-service-deck-gradle-init>'
    for (const { javaClass } of selectedClasses) {
        const task = boot ? 'bootRun' : 'run'
        const args = [
          ...projectArgs,
          '--init-script', initScript,
          `-Ddsh.serviceDeck.mainClass=${javaClass.qualifiedName}`,
          task,
          '--console=plain',
        ]
        const group = boot ? 'spring-boot-gradle' : 'java-gradle'
        addService({
          signature: `gradle:${relativePath(root, record.directory)}:${javaClass.qualifiedName}:${boot ? 'boot' : 'run'}`,
          name: javaClass.className,
          group,
          groupLabel: GROUP_LABELS[group],
          technology: boot ? 'Spring Boot' : 'Java',
          relativePath: relativePath(root, record.directory),
          description: boot ? 'Spring Boot · Gradle' : 'Java · Gradle application',
          command: formatCommand(displayExecutable, args),
          missingTools,
          hints: [
            'gradle-main-class-override',
            ...(wrapper ? [] : ['system-gradle']),
            ...(context.platform === 'win32' && wrapperCandidate ? ['windows-wrapper-unsupported'] : []),
          ],
          launch: {
            kind: 'spawn',
            executable,
            args,
            cwd,
          },
        })
    }
  }
  void tool
}

function javaSourcePrefixRelative(root, candidate) {
  const relative = relativePath(root, candidate.file)
  const packageName = candidate.classes.find((javaClass) => javaClass.packageName)?.packageName
  if (packageName) {
    const suffix = packageName.split('.').join('/') + '/' + path.basename(candidate.file)
    if (relative.endsWith(suffix)) return relative.slice(0, relative.length - suffix.length)
  }
  return path.dirname(relative) + '/'
}

async function detectPlainJava(context, javaFiles, javaCandidates, ownerByFile, buildModuleDirs) {
  const { root, addService, tool } = context
  const groups = new Map()
  for (const candidate of javaCandidates) {
    if (ownerByFile.has(candidate.file)) continue
    if (buildModuleDirs.some((directory) => under(directory, candidate.file))) continue
    if (isNonApplicationRelativePath(javaSourcePrefixRelative(root, candidate))) continue
    const relative = relativePath(root, candidate.file)
    const parts = relative.split('/')
    let sourceRoot
    let projectRoot
    const mainJava = relative.match(/^(.*?)(?:^|\/)src\/main\/java\//)
    if (mainJava) {
      sourceRoot = path.join(root, mainJava[1] || '', 'src', 'main', 'java')
      projectRoot = mainJava[1] ? path.join(root, mainJava[1]) : root
    } else {
      const srcIndex = parts.indexOf('src')
      if (srcIndex >= 0) {
        sourceRoot = path.join(root, ...parts.slice(0, srcIndex + 1))
        projectRoot = srcIndex === 0 ? root : path.join(root, ...parts.slice(0, srcIndex))
      } else {
        sourceRoot = path.dirname(candidate.file)
        projectRoot = sourceRoot
      }
    }
    const key = sourceRoot
    if (!groups.has(key)) groups.set(key, { sourceRoot, projectRoot, candidates: [] })
    groups.get(key).candidates.push(candidate)
  }

  for (const { sourceRoot, projectRoot, candidates } of groups.values()) {
    const projectRelative = relativePath(root, projectRoot)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(projectRoot)))) {
      context.markSkipped()
      continue
    }
    const selectedClasses = selectNonBootJavaClasses(candidates)
    if (selectedClasses.length === 0) {
      context.markSkipped()
      continue
    }
    const sources = javaFiles
      .filter((file) => under(sourceRoot, file))
      .slice(0, SCAN_LIMITS.maxJavaSources)
      .map((file) => relativePath(root, file))
    if (sources.length === 0) continue
    const missingTools = await context.missing(['java', 'javac'])
    for (const { javaClass } of selectedClasses) {
        addService({
          signature: `java:${relativePath(root, sourceRoot)}:${javaClass.qualifiedName}`,
          name: javaClass.className,
          group: 'java',
          groupLabel: GROUP_LABELS.java,
          technology: 'Java',
          relativePath: relativePath(root, projectRoot),
          description: 'Java · compile and run',
          command: `javac -d <classes> <${sources.length} Java files> && java -cp <classes> ${javaClass.qualifiedName}`,
          missingTools,
          hints: ['plain-java-compile'],
          launch: {
            kind: 'java',
            cwd: root,
            sources,
            mainClass: javaClass.qualifiedName,
          },
        })
    }
  }
  void tool
}

async function detectGo(context, goModFiles) {
  const { root, addService, readText, markSkipped, files } = context
  const records = []
  for (const file of goModFiles) {
    const text = await readText(file)
    if (text === null) continue
    const moduleName = /^\s*module\s+(\S+)/m.exec(text)?.[1] ?? ''
    records.push({ file, directory: path.dirname(file), moduleName })
  }
  const moduleDirs = records.map((record) => record.directory)
  for (const record of records) {
    const moduleRelative = relativePath(root, record.directory)
    if (isNonApplicationRelativePath(moduleRelative)
      || (moduleRelative !== '.' && isAuxiliaryProjectName(path.basename(record.directory)))) {
      markSkipped()
      continue
    }
    const mainDirs = new Map()
    for (const file of files) {
      if (!under(record.directory, file)) continue
      if (!file.endsWith('.go') || file.endsWith('_test.go')) continue
      const directory = path.dirname(file)
      if (directory !== record.directory && !under(record.directory, directory)) continue
      if (moduleDirs.some((other) => other !== record.directory && under(other, directory))) continue
      const relativeDir = relativePath(record.directory, directory)
      if (relativeDir.split('/').some((part) => part === 'vendor' || part === 'testdata' || part.startsWith('_'))) continue
      if (isNonApplicationRelativePath(relativeDir)) continue
      const text = await readText(file)
      if (!text) continue
      if (!mainDirs.has(directory)) mainDirs.set(directory, { packageMain: false, main: false })
      const state = mainDirs.get(directory)
      if (/^\s*package\s+main\b/m.test(text)) state.packageMain = true
      if (/\bfunc\s+main\s*\(\s*\)/.test(text)) state.main = true
    }
    let produced = 0
    for (const [directory, state] of mainDirs) {
      if (!state.packageMain || !state.main) continue
      produced += 1
      const goPath = relativePath(record.directory, directory)
      const moduleTail = record.moduleName.split('/').filter(Boolean).at(-1) || path.basename(record.directory)
      addService({
        signature: `go:${relativePath(root, record.directory)}:${goPath}`,
        name: `${moduleTail} · ${goPath === '.' ? 'main' : path.basename(directory)}`,
        group: 'go',
        groupLabel: GROUP_LABELS.go,
        technology: 'Go',
        relativePath: relativePath(root, directory),
        description: 'Go · package main',
        command: formatCommand('go', ['run', goPath === '.' ? '.' : './' + goPath]),
        missingTools: await context.missing(['go']),
        hints: [],
        launch: {
          kind: 'spawn',
          executable: 'go',
          args: ['run', goPath === '.' ? '.' : './' + goPath],
          cwd: record.directory,
        },
      })
    }
    if (produced === 0) markSkipped()
  }
}

async function detectRust(context, cargoFiles) {
  const { root, addService, readText, markSkipped } = context
  for (const file of cargoFiles) {
    const text = await readText(file)
    if (text === null) continue
    const manifest = parseCargoManifest(text)
    if (!manifest.hasPackage) {
      markSkipped()
      continue
    }
    const directory = path.dirname(file)
    const projectRelative = relativePath(root, directory)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(directory)))) {
      markSkipped()
      continue
    }
    const bins = new Set(manifest.bins)
    const mainRs = path.join(directory, 'src', 'main.rs')
    if (manifest.autobins && context.fileSet.has(mainRs)) bins.add(manifest.name || path.basename(directory))
    if (manifest.autobins) {
      for (const candidate of context.lookup.filesIn(path.join(directory, 'src', 'bin'))) {
        if (candidate.endsWith('.rs')) bins.add(path.basename(candidate, '.rs'))
      }
    }
    if (bins.size === 0) {
      markSkipped()
      continue
    }
    const packageName = manifest.name || path.basename(directory)
    for (const bin of [...bins].sort()) {
      if (isNonApplicationRelativePath(bin)) continue
      const args = ['run', '--bin', bin]
      addService({
        signature: `rust:${relativePath(root, directory)}:${bin}`,
        name: `${packageName} · ${bin}`,
        group: 'rust',
        groupLabel: GROUP_LABELS.rust,
        technology: 'Rust',
        relativePath: relativePath(root, directory),
        description: 'Rust · Cargo binary',
        command: formatCommand('cargo', args),
        missingTools: await context.missing(['cargo']),
        hints: [],
        launch: { kind: 'spawn', executable: 'cargo', args, cwd: directory },
      })
    }
  }
}

async function detectDotnet(context, projectFiles) {
  const { root, addService, readText, markSkipped } = context
  for (const file of projectFiles) {
    const text = await readText(file)
    if (text === null) continue
    if (/<IsTestProject>\s*true\s*<\/IsTestProject>/i.test(text) || /<IsTestingPlatformApplication>\s*true\s*<\/IsTestingPlatformApplication>/i.test(text)) {
      markSkipped()
      continue
    }
    const directory = path.dirname(file)
    const projectRelative = relativePath(root, directory)
    const projectStem = path.basename(file, path.extname(file))
    if (isNonApplicationRelativePath(projectRelative) || isNonApplicationRelativePath(projectStem)
      || isAuxiliaryProjectName(projectStem)) {
      markSkipped()
      continue
    }
    const web = /<Project\b[^>]*\bSdk\s*=\s*["'][^"']*Microsoft\.NET\.Sdk\.Web/i.test(text)
    const output = /<OutputType>\s*(?:Exe|WinExe)\s*<\/OutputType>/i.test(text)
    if (!web && !output) {
      markSkipped()
      continue
    }
    const language = file.endsWith('.fsproj') ? 'F#' : file.endsWith('.vbproj') ? 'VB.NET' : 'C#'
    const projectName = /<AssemblyName>\s*([^<]+)\s*<\/AssemblyName>/i.exec(text)?.[1]
      || /<RootNamespace>\s*([^<]+)\s*<\/RootNamespace>/i.exec(text)?.[1]
      || path.basename(file, path.extname(file))
    const args = ['run', '--project', relativePath(root, file)]
    addService({
      signature: `dotnet:${relativePath(root, file)}`,
      name: `${projectName} · dotnet`,
      group: 'dotnet',
      groupLabel: GROUP_LABELS.dotnet,
      technology: '.NET',
      relativePath: relativePath(root, path.dirname(file)),
      description: `${language} · ${web ? 'ASP.NET Core' : '.NET executable'}`,
      command: formatCommand('dotnet', args),
      missingTools: await context.missing(['dotnet']),
      hints: [],
      launch: { kind: 'spawn', executable: 'dotnet', args, cwd: root },
    })
  }
}

async function detectPhp(context, directories) {
  const { root, lookup, addService, readText, markSkipped } = context
  for (const directory of directories) {
    const projectRelative = relativePath(root, directory)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(directory)))) continue
    const names = lookup.namesIn(directory)
    const hasComposer = names.has('composer.json')
    const hasArtisan = names.has('artisan')
    const hasIndex = lookup.has(path.join(directory, 'public'), 'index.php')
    if (!hasComposer && !hasArtisan && !hasIndex) continue
    let produced = 0
    const baseName = path.basename(directory)
    if (hasArtisan) {
      produced += 1
      const args = ['artisan', 'serve']
      addService({
        signature: `php:${relativePath(root, directory)}:artisan`,
        name: `${baseName} · artisan serve`,
        group: 'php',
        groupLabel: GROUP_LABELS.php,
        technology: 'Laravel',
        relativePath: relativePath(root, directory),
        description: 'Laravel · php artisan serve',
        command: formatCommand('php', args),
        missingTools: await context.missing(['php']),
        hints: [],
        launch: { kind: 'spawn', executable: 'php', args, cwd: directory },
      })
    }
    if (hasComposer) {
      const text = await readText(path.join(directory, 'composer.json'))
      if (text !== null) {
        try {
          const pkg = JSON.parse(text)
          const scripts = pkg?.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts) ? pkg.scripts : {}
          for (const script of Object.keys(scripts).sort()) {
            if (!PHP_RUNNABLE_SCRIPT.test(script) || typeof scripts[script] !== 'string') continue
            produced += 1
            const args = ['run', script]
            addService({
              signature: `php:${relativePath(root, directory)}:composer:${script}`,
              name: `${baseName} · composer ${script}`,
              group: 'php',
              groupLabel: GROUP_LABELS.php,
              technology: 'PHP',
              relativePath: relativePath(root, directory),
              description: `PHP · composer.json · ${script}`,
              command: formatCommand('composer', args),
              missingTools: await context.missing(['composer', 'php']),
              hints: [],
              launch: { kind: 'spawn', executable: 'composer', args, cwd: directory },
            })
          }
        } catch {
          context.warn('invalid-composer-json', relativePath(root, path.join(directory, 'composer.json')))
        }
      }
    }
    if (!hasArtisan && hasIndex) {
      produced += 1
      const args = ['-S', '127.0.0.1:8080', '-t', 'public']
      addService({
        signature: `php:${relativePath(root, directory)}:builtin`,
        name: `${baseName} · php -S`,
        group: 'php',
        groupLabel: GROUP_LABELS.php,
        technology: 'PHP',
        relativePath: relativePath(root, directory),
        description: 'PHP · built-in server',
        command: formatCommand('php', args),
        missingTools: await context.missing(['php']),
        hints: [],
        launch: { kind: 'spawn', executable: 'php', args, cwd: directory },
      })
    }
    if (produced === 0) markSkipped()
  }
}

async function detectRuby(context, directories) {
  const { root, lookup, addService, markSkipped } = context
  for (const directory of directories) {
    const projectRelative = relativePath(root, directory)
    if (isNonApplicationRelativePath(projectRelative)
      || (projectRelative !== '.' && isAuxiliaryProjectName(path.basename(directory)))) continue
    const names = lookup.namesIn(directory)
    const hasRailsExecutable = lookup.has(path.join(directory, 'bin'), 'rails')
    const hasRailsConfig = lookup.has(path.join(directory, 'config'), 'application.rb')
    if (!names.has('config.ru') && !hasRailsExecutable && !names.has('Gemfile') && !hasRailsConfig) continue
    const hasRails = hasRailsExecutable || (hasRailsConfig && names.has('Gemfile'))
    const baseName = path.basename(directory)
    if (hasRails) {
      const args = ['exec', 'rails', 'server']
      addService({
        signature: `ruby:${relativePath(root, directory)}:rails`,
        name: `${baseName} · rails server`,
        group: 'ruby',
        groupLabel: GROUP_LABELS.ruby,
        technology: 'Rails',
        relativePath: relativePath(root, directory),
        description: 'Ruby on Rails',
        command: formatCommand('bundle', args),
        missingTools: await context.missing(['ruby', 'bundle']),
        hints: [],
        launch: { kind: 'spawn', executable: 'bundle', args, cwd: directory },
      })
    } else if (names.has('config.ru')) {
      const args = ['exec', 'rackup']
      addService({
        signature: `ruby:${relativePath(root, directory)}:rack`,
        name: `${baseName} · rackup`,
        group: 'ruby',
        groupLabel: GROUP_LABELS.ruby,
        technology: 'Rack',
        relativePath: relativePath(root, directory),
        description: 'Ruby · config.ru',
        command: formatCommand('bundle', args),
        missingTools: await context.missing(['ruby', 'bundle']),
        hints: [],
        launch: { kind: 'spawn', executable: 'bundle', args, cwd: directory },
      })
    } else {
      markSkipped()
    }
  }
}

function publicService(service) {
  return {
    id: service.id,
    name: service.name,
    group: service.group,
    groupLabel: service.groupLabel,
    technology: service.technology,
    relativePath: service.relativePath,
    description: service.description,
    command: service.command,
    missingTools: [...service.missingTools],
    hints: [...service.hints],
    removed: false,
  }
}

/**
 * Statically discover runnable local services inside one workspace root.
 * The scanner only reads files. No command is executed and nothing is written.
 */
export async function scanWorkspace(root, options = {}) {
  const started = Date.now()
  const absoluteRoot = path.resolve(root)
  const targetPlatform = options.platform ?? process.platform
  const tool = options.toolChecker ?? new ToolChecker({
    env: options.env,
    envPath: options.envPath,
    platform: options.platform,
    cwd: absoluteRoot,
  })
  const rootExists = await fs.stat(absoluteRoot).catch(() => null)
  if (!rootExists?.isDirectory()) {
    const error = new Error('Workspace root is not an existing directory.')
    error.code = 'WORKSPACE_UNAVAILABLE'
    throw error
  }

  const walked = await walk(absoluteRoot, options)
  const lookup = makeFileLookup(walked.files)
  const services = new Map()
  const warnings = []
  const warningKeys = new Set()
  const stats = {
    directories: walked.directories.length,
    files: walked.files.length,
    skippedSymlinks: walked.counts.symlinks,
    skippedDirectories: walked.counts.skippedDirectories,
    unreadable: walked.counts.unreadable,
    skippedProjects: 0,
    truncated: walked.truncated,
    truncation: walked.truncatedBy,
  }
  const textCache = new Map()
  const readText = async (file, limit = walked.limits.maxMarkerBytes) => {
    const key = `${file}\0${limit}`
    if (textCache.has(key)) return textCache.get(key)
    const promise = (async () => {
      try {
        const info = await fs.stat(file)
        if (!info.isFile() || info.size > limit) {
          stats.unreadable += 1
          return null
        }
        return await fs.readFile(file, 'utf8')
      } catch {
        stats.unreadable += 1
        return null
      }
    })()
    textCache.set(key, promise)
    return promise
  }
  const exists = async (file) => {
    try {
      return (await fs.stat(file)).isFile()
    } catch {
      return false
    }
  }
  const missingCache = new Map()
  const missing = async (commands, missingOptions = {}) => {
    if (commands.length === 0) return []
    const found = []
    for (const command of commands) {
      let available
      if (targetPlatform === 'win32') {
        // .cmd/.bat shims are deliberately unsupported by the process
        // launcher. Treat them as unavailable so the UI disables Run instead
        // of only failing after the user clicks it.
        const resolved = await findExecutable(command, {
          platform: 'win32',
          env: options.env,
          envPath: options.envPath,
          cwd: absoluteRoot,
        })
        available = Boolean(resolved) && !/\.(?:cmd|bat|ps1)$/i.test(resolved)
      } else if (missingCache.has(command)) {
        available = missingCache.get(command)
      } else {
        available = await tool.available(command)
        missingCache.set(command, available)
      }
      if (!available) found.push(command)
    }
    if (missingOptions.absentAlternative) return found
    return found
  }
  const addService = (schema) => {
    const id = serviceId(schema.signature)
    if (services.has(id)) return
    services.set(id, {
      id,
      signature: schema.signature,
      name: schema.name,
      group: schema.group,
      groupLabel: schema.groupLabel,
      technology: schema.technology,
      relativePath: schema.relativePath,
      description: schema.description,
      command: schema.command,
      missingTools: [...new Set(schema.missingTools ?? [])],
      hints: [...new Set(schema.hints ?? [])],
      launch: schema.launch,
    })
  }
  const markSkipped = () => {
    stats.skippedProjects += 1
  }
  const warn = (code, detail) => {
    const key = `${code}:${detail}`
    if (warningKeys.has(key)) return
    warningKeys.add(key)
    if (warnings.length < 40) warnings.push({ code, detail })
  }
  const context = {
    root: absoluteRoot,
    platform: targetPlatform,
    files: walked.files,
    fileSet: new Set(walked.files),
    lookup,
    addService,
    readText,
    exists,
    missing,
    markSkipped,
    warn,
    tool,
    options,
  }

  const javaFiles = walked.files.filter((file) => file.endsWith('.java'))
  const javaCandidates = await collectJavaCandidates(context, javaFiles)
  const pomFiles = walked.files.filter((file) => path.basename(file) === 'pom.xml')
  const gradleFiles = walked.files.filter((file) => ['build.gradle', 'build.gradle.kts'].includes(path.basename(file)))

  const ownerRules = []
  for (const file of pomFiles) {
    const directory = path.dirname(file)
    ownerRules.push({ key: `maven:${file}`, sourceRoot: path.join(directory, 'src', 'main', 'java'), priority: 2 })
  }
  for (const file of gradleFiles) {
    const directory = path.dirname(file)
    ownerRules.push({ key: `gradle:${file}`, sourceRoot: path.join(directory, 'src', 'main', 'java'), priority: 1 })
  }
  const ownerByFile = new Map()
  for (const candidate of javaCandidates) {
    const matches = ownerRules
      .filter((rule) => under(rule.sourceRoot, candidate.file))
      .sort((a, b) => b.sourceRoot.length - a.sourceRoot.length || b.priority - a.priority)
    if (matches[0]) ownerByFile.set(candidate.file, matches[0].key)
  }

  await detectMaven(context, pomFiles, javaCandidates, ownerByFile)
  await detectGradle(context, gradleFiles, javaCandidates, ownerByFile, options)
  await detectPlainJava(context, javaFiles, javaCandidates, ownerByFile,
    [...new Set([...pomFiles, ...gradleFiles].map((file) => path.dirname(file)))])
  await detectNodeProjects(context, walked.files.filter((file) => path.basename(file) === 'package.json'))
  await detectPythonProjects(context, walked.directories)
  await detectGo(context, walked.files.filter((file) => path.basename(file) === 'go.mod'))
  await detectRust(context, walked.files.filter((file) => path.basename(file) === 'Cargo.toml'))
  await detectDotnet(context, walked.files.filter((file) => /\.(?:csproj|fsproj|vbproj)$/i.test(file)))
  await detectPhp(context, walked.directories)
  await detectRuby(context, walked.directories)

  const ordered = [...services.values()].sort((a, b) =>
    GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)
    || a.relativePath.localeCompare(b.relativePath)
    || a.name.localeCompare(b.name)
    || a.id.localeCompare(b.id))

  return {
    workspace: { name: path.basename(absoluteRoot), path: absoluteRoot },
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    // `services` is host-internal and retains launch plans. The HTTP layer must
    // only send `publicServices`; launch, cwd, and source paths never reach the browser.
    services: ordered,
    publicServices: ordered.map(publicService),
    stats,
    warnings,
    notes: [
      ...(walked.truncated ? [{ code: 'scan-truncated', detail: walked.truncatedBy }] : []),
      ...(walked.counts.symlinks > 0 ? [{ code: 'symlinks-skipped', count: walked.counts.symlinks }] : []),
    ],
  }
}

export const __scannerInternals = {
  walk,
  quoteArg,
  GROUP_ORDER,
  SKIP_DIRECTORIES,
}
