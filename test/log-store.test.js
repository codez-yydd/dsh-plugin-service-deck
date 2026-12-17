import test from 'node:test'
import assert from 'node:assert/strict'
import { BoundedLogStore, cleanLogText } from '../lib/log-store.js'

test('log store bounds lines, drops old entries, and reports the drop count', () => {
  const store = new BoundedLogStore({ maxEntries: 3, maxBytes: 4096, maxLineBytes: 80 })
  for (let index = 1; index <= 5; index += 1) store.append('stdout', `line-${index}`)
  const snapshot = store.snapshot(0)
  assert.deepEqual(snapshot.entries.map((entry) => entry.text), ['line-3', 'line-4', 'line-5'])
  assert.equal(snapshot.dropped, 2)
  assert.equal(snapshot.retained, 3)
  assert.equal(snapshot.entries.at(-1).seq, 5)
  assert.deepEqual(snapshot.entries.filter((entry) => entry.seq > 3).map((entry) => entry.text), ['line-4', 'line-5'])
  assert.equal(store.cursor(0), 5)
  assert.equal(store.cursor(10), 10)
})

test('log chunks preserve partial lines, split stdout/stderr, and flush on exit', () => {
  const store = new BoundedLogStore({ maxEntries: 20, maxBytes: 4096, maxLineBytes: 200 })
  store.appendChunk('stdout', 'hello ')
  store.appendChunk('stdout', 'world\nnext')
  store.appendChunk('stderr', 'error one\nerror two\n')
  assert.deepEqual(store.snapshot(0).entries.map((entry) => [entry.stream, entry.text]), [
    ['stdout', 'hello world'],
    ['stderr', 'error one'],
    ['stderr', 'error two'],
  ])
  store.flush('stdout')
  assert.equal(store.snapshot(0).entries.at(-1).text, 'next')
  assert.equal(store.snapshot(0).entries.at(-1).stream, 'stdout')
})

test('log text preserves safe SGR across chunks, strips other escapes/control characters, and truncates one huge line', () => {
  const store = new BoundedLogStore({ maxEntries: 10, maxBytes: 4096, maxLineBytes: 40 })
  store.appendChunk('stdout', '\u001b[31mred\u001b[0m\r\nnext\tcol\u0007')
  store.flush('stdout')
  assert.equal(cleanLogText('\u001b[32mgreen\u001b[0m\r\n'), '\u001b[32mgreen\u001b[0m\n')
  assert.equal(cleanLogText('\u001b[1;33mbold\u001b[0m \u001b[91mbright\u001b[0m'), '\u001b[1;33mbold\u001b[0m \u001b[91mbright\u001b[0m')
  assert.equal(cleanLogText('\u001b]0;window title\u0007before\u001b[2Kafter\u0007'), 'beforeafter')
  assert.equal(cleanLogText('keep\u001b[38;5;196mextended\u001b[0m'), 'keep\u001b[38;5;196mextended\u001b[0m')
  const entries = store.snapshot(0).entries
  assert.equal(entries.length, 2)
  assert.equal(entries[0].text, '\u001b[31mred\u001b[0m')
  assert.equal(entries[1].text, 'next    col')
  const huge = store.append('stderr', 'x'.repeat(1000))
  assert.equal(huge.truncated, true)
  assert.ok(Buffer.byteLength(huge.text, 'utf8') <= 40)

  const split = new BoundedLogStore({ maxEntries: 10, maxBytes: 4096, maxLineBytes: 200 })
  split.appendChunk('stdout', 'before \u001b[3')
  split.appendChunk('stdout', '2mgreen\u001b[0m after\n')
  assert.equal(split.snapshot(0).entries[0].text, 'before \u001b[32mgreen\u001b[0m after')
})

test('clear empties entries and partial lines but keeps monotonically increasing sequence numbers', () => {
  const store = new BoundedLogStore({ maxEntries: 10, maxBytes: 1024, maxLineBytes: 200 })
  store.append('stdout', 'before')
  store.appendChunk('stdout', 'partial')
  store.clear()
  assert.deepEqual(store.snapshot(0).entries, [])
  assert.equal(store.snapshot(0).retained, 0)
  const after = store.append('stderr', 'after')
  assert.ok(after.seq > 1)
  store.flush('stdout')
  assert.deepEqual(store.snapshot(0).entries.map((entry) => entry.text), ['after'])
})

test('only JVM startup diagnostic prefixes are filtered; business stderr, UTF-8 text and ANSI stay intact', () => {
  const store = new BoundedLogStore({
    maxEntries: 10, maxBytes: 4096, maxLineBytes: 200,
    ignoreLinePrefixes: ['Picked up JAVA_TOOL_OPTIONS: '],
  })
  store.appendChunk('stderr', 'Picked up JAVA_TOOL_OPTIONS: -Dreview.parent=secret -Dfile.encoding=UTF-8\r\n')
  store.appendChunk('stderr', '真实错误 🚀 \u001b[31mred\u001b[0m\n')
  store.appendChunk('stdout', '业务输出里提到 Picked up JAVA_TOOL_OPTIONS: 也必须保留\n')
  assert.deepEqual(store.snapshot(0).entries.map((entry) => [entry.stream, entry.text]), [
    ['stderr', '真实错误 🚀 \u001b[31mred\u001b[0m'],
    ['stdout', '业务输出里提到 Picked up JAVA_TOOL_OPTIONS: 也必须保留'],
  ])
  const split = new BoundedLogStore({ maxEntries: 10, maxBytes: 4096, maxLineBytes: 200 })
  split.appendChunk('stdout', '中文😀 ')
  split.appendChunk('stdout', '第二段 🚀\n')
  assert.deepEqual(split.snapshot(0).entries.map((entry) => entry.text), ['中文😀 第二段 🚀'])
})
