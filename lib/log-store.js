const MAX_SGR_LENGTH = 64

export function cleanLogText(text) {
  const input = String(text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
  let output = ''
  for (let index = 0; index < input.length;) {
    const code = input.charCodeAt(index)
    if (code === 0x1b) {
      const next = input[index + 1]
      if (next === '[') {
        let cursor = index + 2
        while (cursor < input.length) {
          const character = input[cursor]
          if (character >= '0' && character <= '9' || character === ';') {
            cursor += 1
            continue
          }
          break
        }
        if (input[cursor] === 'm' && cursor - (index + 2) <= MAX_SGR_LENGTH) {
          output += input.slice(index, cursor + 1)
          index = cursor + 1
          continue
        }
        // Drop every other CSI sequence, including malformed or unbounded SGR.
        cursor = index + 2
        while (cursor < input.length) {
          const finalCode = input.charCodeAt(cursor)
          cursor += 1
          if (finalCode >= 0x40 && finalCode <= 0x7e) break
        }
        index = cursor
        continue
      }
      if (next === ']') {
        // OSC payloads (window titles, links, clipboard writes) are never kept.
        let cursor = index + 2
        while (cursor < input.length) {
          if (input.charCodeAt(cursor) === 0x07) {
            cursor += 1
            break
          }
          if (input[cursor] === '\x1b' && input[cursor + 1] === '\\') {
            cursor += 2
            break
          }
          cursor += 1
        }
        index = cursor
        continue
      }
      index += 1
      continue
    }
    if (code === 0x9b) {
      let cursor = index + 1
      while (cursor < input.length) {
        const finalCode = input.charCodeAt(cursor)
        cursor += 1
        if (finalCode >= 0x40 && finalCode <= 0x7e) break
      }
      index = cursor
      continue
    }
    if (code === 0x0a) {
      output += '\n'
      index += 1
      continue
    }
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      index += 1
      continue
    }
    output += input[index]
    index += 1
  }
  return output
}

/**
 * A bounded in-memory line ring. stdout and stderr share sequence numbers but
 * retain their stream identity, so a consumer can display and count both.
 */
export class BoundedLogStore {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? 2000
    this.maxBytes = options.maxBytes ?? 256 * 1024
    this.maxLineBytes = options.maxLineBytes ?? 32 * 1024
    this.entries = []
    this.partials = { stdout: '', stderr: '' }
    this.totalBytes = 0
    this.dropped = 0
    this.nextSeq = 1
  }

  #truncateLine(text) {
    if (Buffer.byteLength(text, 'utf8') <= this.maxLineBytes) return { text, truncated: false }
    const marker = ' …'
    let bytes = Buffer.byteLength(marker, 'utf8')
    let output = ''
    for (const character of text) {
      const size = Buffer.byteLength(character, 'utf8')
      if (bytes + size > this.maxLineBytes) break
      output += character
      bytes += size
    }
    return { text: output + marker, truncated: true }
  }

  append(stream, text) {
    const cleaned = cleanLogText(text).replace(/\n+$/, '')
    const { text: line, truncated } = this.#truncateLine(cleaned)
    const entry = {
      seq: this.nextSeq,
      stream: stream === 'stderr' ? 'stderr' : stream === 'system' ? 'system' : 'stdout',
      text: line,
      at: Date.now(),
      ...(truncated ? { truncated: true } : {}),
    }
    this.nextSeq += 1
    this.entries.push(entry)
    this.totalBytes += Buffer.byteLength(line, 'utf8')
    while (this.entries.length > this.maxEntries || this.totalBytes > this.maxBytes) {
      if (this.entries.length <= 1) break
      const removed = this.entries.shift()
      this.totalBytes -= Buffer.byteLength(removed.text, 'utf8')
      this.dropped += 1
    }
    return entry
  }

  appendChunk(stream, chunk) {
    if (stream !== 'stdout' && stream !== 'stderr') return []
    const text = this.partials[stream] + String(chunk)
    const lines = text.split('\n')
    this.partials[stream] = lines.pop() ?? ''
    if (Buffer.byteLength(this.partials[stream], 'utf8') > this.maxLineBytes * 2) {
      const cut = this.partials[stream].slice(-this.maxLineBytes)
      lines.push(cut)
      this.partials[stream] = ''
      this.append(stream, lines.join('\n'))
      return []
    }
    const appended = []
    for (const line of lines) appended.push(this.append(stream, line))
    return appended
  }

  flush(stream) {
    if (stream !== 'stdout' && stream !== 'stderr') return null
    if (this.partials[stream] === '') return null
    const line = this.partials[stream]
    this.partials[stream] = ''
    return this.append(stream, line)
  }

  flushAll() {
    const flushed = []
    for (const stream of ['stdout', 'stderr']) {
      const entry = this.flush(stream)
      if (entry) flushed.push(entry)
    }
    return flushed
  }

  clear() {
    this.entries = []
    this.totalBytes = 0
    this.dropped = 0
    this.partials = { stdout: '', stderr: '' }
  }

  after(sequence) {
    if (!Number.isFinite(sequence) || sequence <= 0) return [...this.entries]
    return this.entries.filter((entry) => entry.seq > sequence)
  }

  cursor(after = 0) {
    const last = this.entries.at(-1)?.seq ?? 0
    return Math.max(Number.isFinite(after) ? after : 0, last)
  }

  snapshot(after = 0) {
    return {
      entries: this.after(after),
      cursor: this.cursor(after),
      dropped: this.dropped,
      retained: this.entries.length,
      bytes: this.totalBytes,
      limit: {
        entries: this.maxEntries,
        bytes: this.maxBytes,
        lineBytes: this.maxLineBytes,
      },
    }
  }
}
