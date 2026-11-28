'use strict'
// Batches appends to line-oriented log files so hot paths (one write per bot event)
// do one append per file per interval instead of mkdir + stat + append each time.
// Sizes are tracked in memory, so rotation needs no stat per line. Pending lines are
// written on flushSync(), close(), on the interval, and at process exit.
const fs = require('node:fs')
const path = require('node:path')

const live = new Set()
let exitHookInstalled = false
function installExitHook() {
  if (exitHookInstalled) return
  exitHookInstalled = true
  process.once('exit', () => { for (const appender of live) appender.flushSync() })
}

class BufferedAppender {
  // onFull(file) runs before a write would take the file past maxBytes; it must make
  // room (truncate or rotate). Return value is ignored; the size is re-read afterwards.
  // onError(error, file) is told when a background flush fails; those lines are dropped
  // so a broken disk or folder cannot grow memory without bound.
  constructor({ maxBytes, onFull, onError, intervalMs = 1000, timers = globalThis } = {}) {
    this.maxBytes = maxBytes
    this.onFull = onFull
    this.onError = onError
    this.intervalMs = intervalMs
    this.timers = timers
    this.pending = new Map() // file -> string[]
    this.sizes = new Map() // file -> bytes on disk, once known
    this.dirs = new Set()
    this.timer = null
    live.add(this)
    installExitHook()
  }

  append(file, line) {
    let lines = this.pending.get(file)
    if (!lines) this.pending.set(file, lines = [])
    lines.push(line)
    if (!this.timer && this.intervalMs > 0) {
      this.timer = this.timers.setTimeout(() => { this.timer = null; this.flushSync() }, this.intervalMs)
      this.timer?.unref?.()
    }
  }

  // Writes one file's pending lines now (e.g. before reading the file back). Throws on
  // failure after resetting cached folder/size state, so the next write starts clean.
  flushFile(file) {
    const lines = this.pending.get(file)
    if (!lines?.length) return
    this.pending.delete(file) // dropped if the write below throws; callers report it
    try {
      this._write(file, lines)
    } catch (error) {
      this.dirs.clear()
      this.sizes.delete(file)
      // The folder was deleted while we ran (e.g. history cleared by hand): recreate it once.
      if (error?.code !== 'ENOENT') throw error
      this._write(file, lines)
    }
  }

  _write(file, lines) {
    const dir = path.dirname(file)
    if (!this.dirs.has(dir)) { fs.mkdirSync(dir, { recursive: true }); this.dirs.add(dir) }
    let size = this.sizes.get(file)
    if (size === undefined) size = sizeOf(file)
    let chunk = ''
    let chunkBytes = 0
    for (const line of lines) {
      const bytes = Buffer.byteLength(line)
      if (this.maxBytes && size + chunkBytes + bytes > this.maxBytes && size + chunkBytes > 0) {
        if (chunk) { fs.appendFileSync(file, chunk, 'utf8'); chunk = ''; chunkBytes = 0 }
        this.onFull?.(file)
        size = sizeOf(file)
      }
      chunk += line
      chunkBytes += bytes
    }
    if (chunk) fs.appendFileSync(file, chunk, 'utf8')
    this.sizes.set(file, size + chunkBytes)
  }

  flushSync() {
    if (this.timer) { this.timers.clearTimeout(this.timer); this.timer = null }
    for (const file of [...this.pending.keys()]) {
      try {
        this.flushFile(file)
      } catch (error) {
        this.pending.delete(file)
        try { this.onError?.(error, file) } catch {}
      }
    }
  }

  // Flushes every live appender (shutdown paths and tests).
  static flushAll() {
    for (const appender of live) appender.flushSync()
  }

  // The file changed outside this appender (cleared, rotated, deleted).
  forget(file) {
    this.pending.delete(file)
    this.sizes.delete(file)
  }

  close() {
    this.flushSync()
    live.delete(this)
  }
}

function sizeOf(file) {
  try { return fs.statSync(file).size } catch { return 0 }
}

module.exports = { BufferedAppender }
