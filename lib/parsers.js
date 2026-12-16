/**
 * Small dependency-free parsers used only for static discovery. They never
 * execute a project's files.
 */

function decodeXml(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number.parseInt(decimal, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function localName(name) {
  const index = name.indexOf(':')
  return index === -1 ? name : name.slice(index + 1)
}

function parseAttributes(source) {
  const attributes = {}
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    attributes[localName(match[1])] = decodeXml(match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attributes
}

/**
 * Build a small element tree. The parser intentionally ignores namespaces,
 * processing instructions, and doctypes; malformed markup yields `null`.
 */
export function parseXml(xml) {
  if (typeof xml !== 'string') return null
  const source = xml
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text) => text.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
  const tokenPattern = /<[^>]+>|[^<]+/g
  const document = { name: '#document', children: [], text: '', attributes: {} }
  const stack = [document]
  let match
  while ((match = tokenPattern.exec(source)) !== null) {
    const token = match[0]
    if (token.startsWith('</')) {
      const name = localName(token.slice(2, -1).trim().split(/\s+/, 1)[0])
      while (stack.length > 1 && stack.at(-1).name !== name) stack.pop()
      if (stack.length > 1) stack.pop()
      continue
    }
    if (token.startsWith('<')) {
      const selfClosing = /\/\s*>$/.test(token)
      const inner = token.slice(1, selfClosing ? token.lastIndexOf('/') : -1).trim()
      const nameMatch = /^([^\s/>]+)/.exec(inner)
      if (!nameMatch) continue
      const node = {
        name: localName(nameMatch[1]),
        attributes: parseAttributes(inner.slice(nameMatch[0].length)),
        children: [],
        text: '',
      }
      stack.at(-1).children.push(node)
      if (!selfClosing) stack.push(node)
      continue
    }
    if (stack.length > 1) stack.at(-1).text += decodeXml(token)
  }
  const root = document.children.find((node) => node.name !== '#document')
  return root ?? null
}

export function xmlChild(node, name) {
  return node?.children?.find((child) => child.name === name)
}

export function xmlChildren(node, name) {
  return node?.children?.filter((child) => child.name === name) ?? []
}

export function xmlText(node, ...path) {
  let current = node
  for (const name of path) {
    current = xmlChild(current, name)
    if (!current) return ''
  }
  return current?.text?.trim() ?? ''
}

function directXmlish(node, name) {
  return xmlText(node, name)
}

/**
 * Extract the subset of a Maven POM that matters to service discovery.
 */
export function parsePom(xml) {
  const project = parseXml(xml)
  if (!project || project.name !== 'project') return null
  const parentNode = xmlChild(project, 'parent')
  const parent = parentNode ? {
    groupId: directXmlish(parentNode, 'groupId'),
    artifactId: directXmlish(parentNode, 'artifactId'),
    version: directXmlish(parentNode, 'version'),
    relativePath: xmlChild(parentNode, 'relativePath')
      ? directXmlish(parentNode, 'relativePath')
      : '../pom.xml',
  } : null
  const build = xmlChild(project, 'build')
  const pluginNodes = xmlChildren(xmlChild(build, 'plugins'), 'plugin')
  const dependencyNodes = xmlChildren(xmlChild(project, 'dependencies'), 'dependency')
  const modules = xmlChildren(xmlChild(project, 'modules'), 'module')
    .map((module) => module.text.trim())
    .filter(Boolean)

  return {
    groupId: directXmlish(project, 'groupId') || parent?.groupId || '',
    artifactId: directXmlish(project, 'artifactId') || '',
    version: directXmlish(project, 'version') || parent?.version || '',
    packaging: directXmlish(project, 'packaging') || 'jar',
    name: directXmlish(project, 'name'),
    parent,
    modules,
    plugins: pluginNodes.map((plugin) => ({
      groupId: directXmlish(plugin, 'groupId'),
      artifactId: directXmlish(plugin, 'artifactId'),
    })),
    dependencies: dependencyNodes.map((dependency) => ({
      groupId: directXmlish(dependency, 'groupId'),
      artifactId: directXmlish(dependency, 'artifactId'),
      scope: directXmlish(dependency, 'scope'),
    })),
    sourceDirectory: build ? directXmlish(build, 'sourceDirectory') : '',
  }
}

function stripJavaNoise(source) {
  const chars = [...source]
  const out = new Array(chars.length).fill(' ')
  let index = 0
  while (index < chars.length) {
    const current = chars[index]
    const next = chars[index + 1]
    if (current === '/' && next === '/') {
      index += 2
      while (index < chars.length && chars[index] !== '\n') index += 1
      continue
    }
    if (current === '/' && next === '*') {
      index += 2
      while (index < chars.length && !(chars[index] === '*' && chars[index + 1] === '/')) {
        if (chars[index] === '\n') out[index] = '\n'
        index += 1
      }
      index += 2
      continue
    }
    if (current === '"' && chars[index + 1] === '"' && chars[index + 2] === '"') {
      index += 3
      while (index < chars.length) {
        if (chars[index] === '\\') {
          if (chars[index + 1] === '\n') out[index + 1] = '\n'
          index += 2
          continue
        }
        if (chars[index] === '"' && chars[index + 1] === '"' && chars[index + 2] === '"') {
          index += 3
          break
        }
        if (chars[index] === '\n') out[index] = '\n'
        index += 1
      }
      continue
    }
    if (current === '"' || current === "'") {
      const quote = current
      index += 1
      while (index < chars.length) {
        if (chars[index] === '\\') {
          index += 2
          continue
        }
        if (chars[index] === quote) {
          index += 1
          break
        }
        if (chars[index] === '\n') out[index] = '\n'
        index += 1
      }
      continue
    }
    out[index] = chars[index]
    index += 1
  }
  return out.join('')
}

function topLevelClassBodies(code) {
  const bodies = []
  const pattern = /\b(class|record|enum|interface)\s+([A-Za-z_$][\w$]*)[^;{}]*\{/g
  let match
  let prefixStart = 0
  while ((match = pattern.exec(code)) !== null) {
    let depth = 0
    for (let index = 0; index < match.index; index += 1) {
      if (code[index] === '{') depth += 1
      else if (code[index] === '}') depth = Math.max(0, depth - 1)
    }
    if (depth !== 0) continue
    const open = pattern.lastIndex - 1
    let bodyDepth = 0
    let close = -1
    for (let index = open; index < code.length; index += 1) {
      if (code[index] === '{') bodyDepth += 1
      else if (code[index] === '}') {
        bodyDepth -= 1
        if (bodyDepth === 0) {
          close = index
          break
        }
      }
    }
    if (close === -1) continue
    bodies.push({
      kind: match[1],
      className: match[2],
      prefix: code.slice(prefixStart, match.index),
      body: code.slice(open + 1, close),
    })
    prefixStart = close + 1
    pattern.lastIndex = close + 1
  }
  return bodies
}

function findTopLevelMain(body) {
  const pattern = /\bvoid\s+main\s*\(([^)]*)\)/g
  let match
  while ((match = pattern.exec(body)) !== null) {
    let depth = 0
    for (let index = 0; index < match.index; index += 1) {
      if (body[index] === '{') depth += 1
      else if (body[index] === '}') depth = Math.max(0, depth - 1)
    }
    if (depth !== 0) continue
    let boundary = -1
    for (const character of [';', '{', '}']) {
      boundary = Math.max(boundary, body.lastIndexOf(character, match.index))
    }
    const modifiers = body.slice(Math.max(boundary + 1, match.index - 240), match.index)
    if (!/\bstatic\b/.test(modifiers) || !/\bpublic\b/.test(modifiers)) continue
    const parameters = match[1].trim()
    if (!/^(?:final\s+)?(?:(?:java\.lang\.)?String\s*\[\s*\]\s*[A-Za-z_$][\w$]*|(?:java\.lang\.)?String\s+[A-Za-z_$][\w$]*\s*\[\s*\]|(?:java\.lang\.)?String\s*\.\.\.\s*[A-Za-z_$][\w$]*)$/.test(parameters)) {
      continue
    }
    const afterParameters = match.index + match[0].length
    const open = body.indexOf('{', afterParameters)
    const semicolon = body.indexOf(';', afterParameters)
    if (open === -1 || (semicolon !== -1 && semicolon < open)) continue
    let bodyDepth = 0
    for (let index = open; index < body.length; index += 1) {
      if (body[index] === '{') bodyDepth += 1
      else if (body[index] === '}') {
        bodyDepth -= 1
        if (bodyDepth === 0) return { body: body.slice(open + 1, index) }
      }
    }
  }
  return null
}

const SPRING_BOOT_APPLICATION = /@(?:[A-Za-z_$][\w$]*\s*\.\s*)*SpringBootApplication\b/
const SPRING_BOOT_STARTUP = /\bSpringApplication\s*\.\s*(?:run|from)\s*\(|\bSpringApplicationBuilder\b|\bnew\s+SpringApplication\s*\(/

/**
 * Return top-level Java classes that declare a conventional public static
 * main method. Comments and string literals are ignored.
 */
export function findJavaMainClasses(source) {
  const code = stripJavaNoise(source)
  const packageMatch = /(?:^|[;\n])\s*package\s+([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*;/.exec(code)
  const packageName = packageMatch?.[1] ?? ''
  const classes = []
  for (const { kind, className, prefix, body } of topLevelClassBodies(code)) {
    if (kind === 'interface') continue
    const main = findTopLevelMain(body)
    if (!main) continue
    classes.push({
      className,
      packageName,
      qualifiedName: packageName ? `${packageName}.${className}` : className,
      // A main method alone is not evidence of a Boot application. Require the
      // class-level marker or an explicit SpringApplication startup in main.
      springBoot: SPRING_BOOT_APPLICATION.test(prefix) || SPRING_BOOT_STARTUP.test(main.body),
      springBootApplication: SPRING_BOOT_APPLICATION.test(prefix),
    })
  }
  return classes
}

export function parseCargoManifest(text) {
  const packageMatch = /\[package\]([\s\S]*?)(?=\n\s*\[|\s*$)/.exec(text)
  let name = ''
  if (packageMatch) {
    const nameMatch = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(packageMatch[1])
    name = nameMatch?.[1] ?? ''
  }
  const bins = []
  const binPattern = /\[\[bin\]\]([\s\S]*?)(?=\n\s*\[|\s*$)/g
  let match
  while ((match = binPattern.exec(text)) !== null) {
    const nameMatch = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(match[1])
    if (nameMatch) bins.push(nameMatch[1])
  }
  const autobins = !/^\s*autobins\s*=\s*false\s*$/m.test(packageMatch?.[1] ?? '')
  return { name, bins, autobins, hasPackage: Boolean(packageMatch) }
}
