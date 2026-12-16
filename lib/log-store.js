const ANSI_PATTERN = new RegExp(
  '[\\u001B\\u009B][[\\]()#;?]*(?:(?:(?:[a-zA-Z\\d]*(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]+)*)?\\u0007)'
  + '|(?:(?:\\d{1,4}(?:[;:]\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]))',
  'g',
)
const CONTROL_PATTERN = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]', 'g')

export function cleanLogText(text) {
  return String(text)
    .replace(ANSI_PATTERN, '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_PATTERN, '')
    .replace(/\t/g, '    ')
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
