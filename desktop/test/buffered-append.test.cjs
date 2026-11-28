const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { BufferedAppender } = require('../electron/buffered-append.cjs')
const { PersistentEventStore } = require('../electron/beta-core.cjs')

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-append-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function manualTimers() {
  const due = []
  return { due, setTimeout: (fn) => { due.push(fn); return { unref() {} } }, clearTimeout: () => { due.length = 0 }, fire() { const fns = due.splice(0); fns.forEach(fn => fn()) } }
}

test('appends are held until the interval, then written in order with one batch', (t) => {
  const dir = tempDir(t)
  const timers = manualTimers()
  const appender = new BufferedAppender({ timers })
  const file = path.join(dir, 'nested', 'log.jsonl')
  for (let i = 0; i < 5; i++) appender.append(file, `line ${i}\n`)
  assert.equal(fs.existsSync(file), false)
  assert.equal(timers.due.length, 1, 'one timer for the whole batch')
  timers.fire()
  assert.equal(fs.readFileSync(file, 'utf8'), 'line 0\nline 1\nline 2\nline 3\nline 4\n')
  appender.close()
})

test('the size limit is enforced from tracked sizes and calls onFull before overflowing', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'log.jsonl')
  fs.writeFileSync(file, 'x'.repeat(90))
  let full = 0
  const appender = new BufferedAppender({ maxBytes: 100, intervalMs: 0, onFull: (f) => { full++; fs.writeFileSync(f, '') } })
  appender.append(file, '0123456789\n') // 90 + 11 > 100
  appender.flushSync()
  assert.equal(full, 1)
  assert.equal(fs.readFileSync(file, 'utf8'), '0123456789\n')
  for (let i = 0; i < 20; i++) appender.append(file, '0123456789\n')
  appender.flushSync()
  assert.ok(fs.statSync(file).size <= 100)
  appender.close()
})

test('failed background writes are reported and dropped instead of piling up', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'blocked'), 'not a folder')
  const errors = []
  const appender = new BufferedAppender({ intervalMs: 0, onError: (error, file) => errors.push([error.code, path.basename(file)]) })
  appender.append(path.join(dir, 'blocked', 'log.jsonl'), 'a\n')
  appender.flushSync()
  appender.flushSync()
  assert.equal(errors.length, 1)
  assert.equal(errors[0][1], 'log.jsonl')
  assert.equal(appender.pending.size, 0)
  appender.close()
})

test('event history reads include batched events and audit records are written at once', (t) => {
  const dir = tempDir(t)
  const store = new PersistentEventStore(dir, { intervalMs: 60_000 })
  store.append('acct', { type: 'log', message: 'batched' })
  assert.equal(store.list('acct').map(event => event.message).join(), 'batched', 'list flushes pending lines first')
  store.append('audit', { type: 'audit', action: 'deleted account' })
  assert.match(fs.readFileSync(store.fileFor('audit'), 'utf8'), /deleted account/)
  store.append('acct', { type: 'log', message: 'cleared' })
  store.clear('acct')
  store.flushSync()
  assert.equal(store.list('acct').length, 0, 'clear drops pending lines too')
  store.close()
})

test('a rotated event file keeps the newest events and the previous file as .1', (t) => {
  const dir = tempDir(t)
  const store = new PersistentEventStore(dir, { maxBytes: 400, intervalMs: 0 })
  for (let i = 0; i < 30; i++) store.append('acct', { type: 'log', message: `event ${i}` })
  store.flushSync()
  const file = store.fileFor('acct')
  assert.ok(fs.existsSync(`${file}.1`))
  assert.ok(fs.statSync(file).size <= 400)
  assert.match(fs.readFileSync(file, 'utf8'), /event 29/)
  store.close()
})

test('audit writes recover after the events folder is deleted while the app runs', (t) => {
  const dir = tempDir(t)
  const store = new PersistentEventStore(dir, { intervalMs: 0 })
  store.append('audit', { type: 'audit', action: 'first' })
  fs.rmSync(path.join(dir, 'events'), { recursive: true, force: true })
  store.append('audit', { type: 'audit', action: 'second' })
  assert.match(fs.readFileSync(store.fileFor('audit'), 'utf8'), /second/)
  store.close()
})
