const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const { normalizeSettings } = require('../electron/store.cjs')

// Runs electron/main.cjs against a mock Electron, like session-fixes.test.cjs.
async function launch(t, { settings = {}, singleInstanceLock = true, platform, nativeImage } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-background-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  fs.writeFileSync(path.join(directory, 'accounts.json'), '[]')
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(settings))
  const windows = [], trays = []
  let quits = 0
  const app = new EventEmitter()
  Object.assign(app, {
    whenReady: () => Promise.resolve(), getPath: () => directory, quit: () => { quits++ }, getVersion: () => 'test',
    getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings: () => {},
    requestSingleInstanceLock: () => singleInstanceLock
  })
  class BrowserWindow extends EventEmitter {
    static getAllWindows() { return windows.filter(w => !w.destroyed) }
    constructor() {
      super()
      this.destroyed = false
      this.shown = 0
      this.webContents = new EventEmitter()
      Object.assign(this.webContents, { mainFrame: { url: '' }, send: () => {}, setWindowOpenHandler: () => {},
        session: { setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} } })
      windows.push(this)
    }
    loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href }
    isDestroyed() { return this.destroyed }
    isMinimized() { return false }
    show() { this.shown++ }
    focus() {}
    restore() {}
    close() { this.emit('close', { preventDefault() {} }); this.destroyed = true; this.emit('closed') }
  }
  class Tray extends EventEmitter {
    constructor(icon) { super(); this.icon = icon; this.destroyed = false; trays.push(this) }
    setToolTip(text) { this.tooltip = text }
    setContextMenu(menu) { this.menu = menu }
    displayBalloon(options) { this.balloon = options }
    destroy() { this.destroyed = true }
  }
  const Menu = { buildFromTemplate: (items) => ({ items }) }
  const filename = path.join(__dirname, '../electron/main.cjs')
  const realRequire = createRequire(filename)
  const electron = { app, BrowserWindow, Tray, Menu, ipcMain: { handle: () => {} },
    dialog: { showErrorBox: () => {} }, Notification: { isSupported: () => false },
    ...(nativeImage ? { nativeImage } : {}) }
  const sandboxProcess = platform
    ? new Proxy(process, {
        get(target, prop) {
          if (prop === 'platform') return platform
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
    : process
  const sandbox = { require: (name) => name === 'electron' ? electron : realRequire(name), __dirname: path.dirname(filename), process: sandboxProcess, console, Buffer, URL, setTimeout, clearTimeout }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename })
  await new Promise((resolve) => setImmediate(resolve))
  return { app, windows, trays, BrowserWindow, quits: () => quits }
}

test('background mode is off unless chosen', () => {
  assert.equal(normalizeSettings({}).runInBackground, false)
  assert.equal(normalizeSettings({ runInBackground: 'yes' }).runInBackground, false)
  assert.equal(normalizeSettings({ runInBackground: true }).runInBackground, true)
})

test('with background mode off, closing the window quits as before', async (t) => {
  const run = await launch(t)
  run.windows[0].close()
  run.app.emit('window-all-closed')
  assert.equal(run.quits(), 1)
  assert.equal(run.trays.length, 0)
})

test('with background mode on, closing the window keeps bots running and shows the tray', async (t) => {
  const run = await launch(t, { settings: { runInBackground: true } })
  run.windows[0].close()
  run.app.emit('window-all-closed')
  assert.equal(run.quits(), 0, 'the app keeps running')
  assert.equal(run.trays.length, 1)
  assert.equal(run.trays[0].balloon?.title, process.platform === 'win32' ? 'AFK Desk is still running' : undefined)
  const labels = Array.from(run.trays[0].menu.items, item => item.label).filter(Boolean) // copy out of the sandbox realm
  assert.deepEqual(labels, ['Open AFK Desk', 'Quit AFK Desk'])
  // Reopening from the tray builds a new window; closing again reuses the same tray.
  run.trays[0].emit('click')
  assert.equal(run.windows.length, 2)
  run.windows[1].close()
  assert.equal(run.trays.length, 1)
  // Quit from the tray really quits, even though background mode is on.
  run.trays[0].menu.items.find(item => item.label === 'Quit AFK Desk').click()
  run.app.emit('before-quit')
  run.app.emit('window-all-closed')
  assert.equal(run.quits(), 2, 'quit menu plus window-all-closed both quit')
  assert.equal(run.trays[0].destroyed, true)
})

test('a second launch reopens the existing window instead of starting another copy', async (t) => {
  const run = await launch(t, { settings: { runInBackground: true } })
  run.app.emit('second-instance')
  assert.equal(run.windows[0].shown, 1, 'the open window is brought forward')
  run.windows[0].close()
  run.app.emit('second-instance')
  assert.equal(run.windows.length, 2, 'a closed window is recreated')
})

test('a second copy quits before starting bots or creating a window', async (t) => {
  const run = await launch(t, { singleInstanceLock: false })
  assert.equal(run.quits(), 1)
  assert.equal(run.windows.length, 0)
})

test('activate reopens a closed window in background mode even when a hidden offscreen window exists', async (t) => {
  const run = await launch(t, { platform: 'darwin', settings: { runInBackground: true } })
  run.windows[0].close()
  new run.BrowserWindow() // simulates a lingering hidden offscreen POV/inventory window
  run.app.emit('activate')
  assert.equal(run.windows.length, 3)
  run.app.emit('activate')
  assert.equal(run.windows.length, 3)
})

test('on macOS with background mode off, closing all windows quits', async (t) => {
  const run = await launch(t, { platform: 'darwin', settings: { runInBackground: false } })
  run.windows[0].close()
  run.app.emit('window-all-closed')
  assert.equal(run.quits(), 1)
})

test('on macOS the tray icon is resized to 18x18 while Windows uses the .ico path directly', async (t) => {
  const createdPaths = []
  let resizedSize = null
  const resizedIcon = { resized: true }
  const mockNativeImage = {
    createFromPath: (file) => {
      createdPaths.push(file)
      return {
        isEmpty: () => false,
        resize: (size) => {
          resizedSize = size
          return resizedIcon
        }
      }
    }
  }
  const macRun = await launch(t, { platform: 'darwin', settings: { runInBackground: true }, nativeImage: mockNativeImage })
  macRun.windows[0].close()
  assert.equal(macRun.trays.length, 1)
  assert.equal(createdPaths.length, 1)
  assert.ok(createdPaths[0].endsWith(path.join('assets', 'afk-desk-icon.png')))
  assert.deepEqual({ width: resizedSize?.width, height: resizedSize?.height }, { width: 18, height: 18 })
  assert.equal(macRun.trays[0].icon, resizedIcon)

  const winRun = await launch(t, { platform: 'win32', settings: { runInBackground: true }, nativeImage: mockNativeImage })
  winRun.windows[0].close()
  assert.equal(winRun.trays.length, 1)
  assert.equal(createdPaths.length, 1)
  assert.equal(typeof winRun.trays[0].icon, 'string')
  assert.ok(winRun.trays[0].icon.endsWith(path.join('assets', 'afk-desk.ico')))
})
