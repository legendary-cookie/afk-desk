const { app, BrowserWindow, ipcMain, shell, safeStorage, Notification, dialog, net, Tray, Menu, nativeImage } = require('electron')
const { fetchWithPolicy } = require('./net-policy.cjs')
const { compareVersions, shouldCheck, makeBundle } = require('./support-tools.cjs')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const smokeTest = process.argv.includes('--smoke-test')
if (smokeTest) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'afkdesk-release-smoke-')))
// Separate data folder (profiling, testing, portable use). Windows resolves the
// default via the known-folder API, so setting APPDATA does not isolate the app.
else if (process.env.AFKDESK_USER_DATA) app.setPath('userData', path.resolve(process.env.AFKDESK_USER_DATA))
const { pathToFileURL } = require('node:url')
const { AppCore } = require('../core/app-core.cjs')
const { createElectronSecretBox } = require('../core/secrets.cjs')
const { AuthManager } = require('../server/auth.cjs')
const { createRemoteServer, detectNetworkInterfaces } = require('../server/http-server.cjs')
const { registerTrustedHandler, restrictWindow, isMicrosoftLoginUrl } = require('./ipc-security.cjs')
const { riskyRemoteAccessChanges, confirmRemoteAccessChange } = require('./remote-access-guard.cjs')
const { sendToWindow } = require('./window-events.cjs')
const { IPC: MACRO_IPC } = require('./macro/contract.cjs')
const { BotManager, normalizeSkinUrl } = require('./bot-manager.cjs')
const { BedrockBotManager } = require('./bedrock-bot-manager.cjs')
const { MultiEditionBotManager } = require('./multi-edition-manager.cjs')
const { inventoryLayout } = require('./notify/inventory-image.cjs')
const { createOffscreenPov } = require('./offscreen-pov.cjs')
const { snapshotRadius } = require('../assets/pov-math.js')
const documentPath = path.join(__dirname, '..', 'src', 'index.html')
const documentUrl = pathToFileURL(documentPath).href

let mainWindow
let core
let tray = null
let quitting = false
let trayHintShown = false
let startupReady = false
// One copy of AFK Desk per user: a second copy would log the same startup accounts in
// again (and kick the first). A second launch reopens the existing window instead.
const isSecondInstance = !smokeTest && app.requestSingleInstanceLock?.() === false
if (isSecondInstance) app.quit()
let embeddedServer = null
let storageErrorShown = false
let inventoryCaptureWin = null
let inventoryCapturePromise = null
let inventoryCaptureIdleTimer = null
let inventoryCaptureActive = 0

function closeInventoryCaptureWindow() {
  if (inventoryCaptureIdleTimer) { clearTimeout(inventoryCaptureIdleTimer); inventoryCaptureIdleTimer = null }
  inventoryCapturePromise = null
  if (inventoryCaptureWin && !inventoryCaptureWin.isDestroyed?.()) {
    try { inventoryCaptureWin.destroy() } catch {}
  }
  inventoryCaptureWin = null
}

function scheduleInventoryCaptureIdleClose() {
  if (inventoryCaptureIdleTimer) clearTimeout(inventoryCaptureIdleTimer)
  if (inventoryCaptureActive > 0) return
  inventoryCaptureIdleTimer = setTimeout(closeInventoryCaptureWindow, 30_000)
  inventoryCaptureIdleTimer.unref?.()
}

async function getInventoryCaptureWindow() {
  if (inventoryCaptureIdleTimer) { clearTimeout(inventoryCaptureIdleTimer); inventoryCaptureIdleTimer = null }
  if (inventoryCaptureWin && !inventoryCaptureWin.isDestroyed?.()) return inventoryCaptureWin
  if (!inventoryCapturePromise) {
    inventoryCapturePromise = (async () => {
      const win = new BrowserWindow({ show: false, width: 900, height: 400, webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true } })
      await win.loadURL('data:text/html,<html><body style="margin:0"><canvas id="c" width="900" height="400"></canvas></body></html>')
      inventoryCaptureWin = win
      return win
    })().finally(() => { inventoryCapturePromise = null })
  }
  return inventoryCapturePromise
}

function flushVisibleTelemetry() {
  if (!core || !mainWindow || mainWindow.isDestroyed?.()) return
  try {
    for (const acc of core.accounts.list()) {
      const st = core.status(acc.id)
      if (st?.telemetry) sendToWindow(mainWindow, 'bot:event', { type: 'telemetry', id: acc.id, payload: st.telemetry })
    }
  } catch {}
}
const offscreenPov = createOffscreenPov({
  createWindow: () => {
    const win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: {
      offscreen: true, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true
    } })
    restrictWindow(win)
    return win
  },
  snapshot: (id, radius) => core.bots.worldSnapshot(id, radius),
  radius: snapshotRadius
})
let updatePromise = null
let updateCache = null

function createWindow() {
  mainWindow = new BrowserWindow({
    show: !smokeTest,
    width: 1180,
    height: 760,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: '#0b0e13',
    title: 'AFK Desk',
    icon: path.join(__dirname, '..', 'assets', 'afk-desk-icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  restrictWindow(mainWindow)
  mainWindow.on?.('restore', flushVisibleTelemetry)
  mainWindow.on?.('show', flushVisibleTelemetry)
  mainWindow.on?.('close', () => { if (keepRunningInBackground()) showTray() })
  mainWindow.on?.('closed', () => { mainWindow = null })
  if (smokeTest) {
    const deadline = setTimeout(() => app.exit(1), 20000)
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        const result = await mainWindow.webContents.executeJavaScript(`(async () => {
          const [version, accounts, versions] = await Promise.all([window.afkDesk.getAppVersion(), window.afkDesk.listAccounts(), window.afkDesk.getSupportedVersions()]);
          await window.afkDesk.getSettings();
          return { version, accountCount: accounts.length, supportedVersions: versions.length, bridge: true };
        })()`)
        if (result.accountCount !== 0 || !result.supportedVersions) throw new Error('Smoke data isolation or protocol initialization failed.')
        if (process.env.AFK_DESK_SMOKE_REPORT) fs.writeFileSync(process.env.AFK_DESK_SMOKE_REPORT, JSON.stringify({ ...result, userData: app.getPath('userData') }, null, 2))
        console.log('AFK_DESK_SMOKE_PASS', JSON.stringify(result))
        clearTimeout(deadline)
        app.exit(0)
      } catch (error) {
        console.error('AFK_DESK_SMOKE_FAIL', error.message)
        clearTimeout(deadline)
        app.exit(1)
      }
    })
  }
  mainWindow.loadFile(documentPath)
}

app.whenReady().then(async () => {
  if (isSecondInstance) return // quitting; never start bots in a second copy
  const userDataPath = app.getPath('userData')
  const secretBox = createElectronSecretBox(safeStorage)
  const auth = new AuthManager({ dataDir: userDataPath })
  let embeddedError = ''
  let lastCreatedToken = null

  async function syncEmbeddedServer(cfg) {
    if (embeddedServer) {
      try { await embeddedServer.stop() } catch {}
      embeddedServer = null
    }
    embeddedError = ''
    if (smokeTest || !cfg?.enabled || !auth.hasAdmin()) return
    try {
      embeddedServer = createRemoteServer({
        core,
        auth,
        dataDir: userDataPath,
        bind: cfg.bind || '127.0.0.1',
        port: cfg.port || 8787,
        allowedHosts: cfg.allowedHosts || [],
        trustProxy: Boolean(cfg.trustProxy),
        iUnderstandPlainHttp: Boolean(cfg.iUnderstandPlainHttp),
        desktopEmbedded: true,
        getRemoteAccessStatus,
        saveRemoteAccessSettings
      })
      await embeddedServer.start()
    } catch (err) {
      embeddedError = String(err?.message || err)
      embeddedServer = null
    }
  }

  function getRemoteAccessStatus() {
    const cfg = auth.getRemoteConfig()
    const createdToken = lastCreatedToken
    lastCreatedToken = null
    return {
      enabled: Boolean(cfg.enabled),
      running: Boolean(embeddedServer?.isRunning()),
      bind: cfg.bind || '127.0.0.1',
      port: embeddedServer?.getPort() || cfg.port || 8787,
      allowedHosts: Array.isArray(cfg.allowedHosts) ? cfg.allowedHosts : [],
      trustProxy: Boolean(cfg.trustProxy),
      hasAdmin: auth.hasAdmin(),
      interfaces: detectNetworkInterfaces(),
      tokens: auth.listTokens(),
      error: embeddedError || '',
      ...(createdToken ? { createdToken } : {})
    }
  }

  function saveRemoteAccessSettings(input) {
    if (!input || typeof input !== 'object') return getRemoteAccessStatus()
    if (!input._update && !input.adminPassword && !input.action && Array.isArray(input.interfaces)) {
      return getRemoteAccessStatus()
    }
    if (input.action === 'create-token') {
      lastCreatedToken = auth.createTokenSync({
        name: input.tokenName || 'API token',
        scope: input.tokenScope || 'read',
        expiresInDays: input.tokenExpiresInDays
      })
      return getRemoteAccessStatus()
    }
    if (input.action === 'revoke-token') {
      if (input.tokenId) auth.revokeToken(String(input.tokenId))
      return getRemoteAccessStatus()
    }
    if (input.action !== undefined) throw new Error('Unknown remote access action.')
    // Confirm in a native dialog before replacing the admin password or exposing the
    // console, so page code alone can never do either.
    confirmRemoteAccessChange(
      riskyRemoteAccessChanges(input, auth.getRemoteConfig(), { hasAdmin: auth.hasAdmin() }),
      options => (mainWindow && !mainWindow.isDestroyed?.() ? dialog.showMessageBoxSync(mainWindow, options) : dialog.showMessageBoxSync(options)))
    if (typeof input.adminPassword === 'string' && input.adminPassword.length > 0) {
      auth.setAdminPasswordSync(input.adminPassword)
    }
    const current = auth.getRemoteConfig()
    const nextEnabled = input.enabled !== undefined ? Boolean(input.enabled) : Boolean(current.enabled)
    if (nextEnabled && !auth.hasAdmin()) {
      throw new Error('Set an admin password before enabling remote access.')
    }
    const saved = auth.saveRemoteConfig({
      enabled: nextEnabled,
      bind: input.bind !== undefined ? input.bind : current.bind,
      port: input.port !== undefined ? input.port : current.port,
      allowedHosts: input.allowedHosts !== undefined ? input.allowedHosts : current.allowedHosts,
      trustProxy: input.trustProxy !== undefined ? input.trustProxy : current.trustProxy,
      iUnderstandPlainHttp: input.iUnderstandPlainHttp !== undefined ? input.iUnderstandPlainHttp : current.iUnderstandPlainHttp
    })
    void syncEmbeddedServer(saved)
    return getRemoteAccessStatus()
  }

  core = new AppCore({
    userDataPath,
    secretBox,
    BotManager,
    normalizeSkinUrl,
    BedrockBotManager,
    MultiEditionBotManager,
    timers: { setTimeout, clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval },
    // AppCore emits UI events such as ('bot:event', { type: 'storage-warning' }) through emitToUi -> sendToWindow.
    emitToUi: (channel, payload) => sendToWindow(mainWindow, channel, payload),
    platform: {
      captureAlertImages: async (id, settings, inventory) => {
        const images = []
        if (settings.notifyAttachPov && mainWindow && !mainWindow.isDestroyed()) {
          try {
            const data = await mainWindow.webContents.executeJavaScript(`(() => { const d = document.getElementById('pov-dialog'); if (!d?.open) return null; const c = [...d.querySelectorAll('canvas[data-account-id]')].find(c => c.dataset.accountId === ${JSON.stringify(id)}); return c?.toDataURL('image/png') || null; })()`)
            if (typeof data === 'string' && data.startsWith('data:image/png;base64,')) images.push({ name: 'pov.png', data: Buffer.from(data.slice(22), 'base64') })
          } catch {}
        }
        if (settings.notifyAttachPov && settings.notifyPovOffscreen && !images.length) {
          const data = await offscreenPov.request(id, settings)
          if (typeof data === 'string' && data.startsWith('data:image/png;base64,')) images.push({ name: 'pov.png', data: Buffer.from(data.slice(22), 'base64') })
        }
        if (settings.notifyAttachInventory) {
          inventoryCaptureActive += 1
          try {
            const win = await getInventoryCaptureWindow()
            const layout = inventoryLayout(await inventory)
            const data = await win.webContents.executeJavaScript(`(() => { const c = document.getElementById('c'), x = c.getContext('2d'); x.fillStyle = '#20242a'; x.fillRect(0,0,900,400); x.font = '12px sans-serif'; for (const cell of ${JSON.stringify(layout)}) { const px = cell.x * 100, py = cell.y * 80; x.fillStyle = '#464e58'; x.fillRect(px+2,py+2,96,76); x.fillStyle = 'white'; x.fillText(cell.name,px+5,py+30,90); if (cell.count) x.fillText(String(cell.count),px+5,py+55); } return c.toDataURL('image/png').split(',')[1]; })()`)
            images.push({ name: 'inventory.png', data: Buffer.from(data, 'base64') })
          } catch { closeInventoryCaptureWindow() } finally {
            inventoryCaptureActive = Math.max(0, inventoryCaptureActive - 1)
            scheduleInventoryCaptureIdleClose()
          }
        }
        return images
      },
      notify: ({ title, body }) => {
        try {
          if (Notification.isSupported()) new Notification({ title, body, silent: false }).show()
        } catch {}
      },
      notifyMacro: (title, body) => {
        try {
          if (Notification.isSupported()) new Notification({ title, body }).show()
        } catch {}
      },
      storageError: (error) => reportRuntimeStorageError(error),
      clearStorageError: () => { storageErrorShown = false },
      getAutoLaunch: () => app.getLoginItemSettings().openAtLogin,
      setAutoLaunch: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
      getRemoteAccess: () => getRemoteAccessStatus(),
      saveRemoteAccess: (remoteInput) => saveRemoteAccessSettings(remoteInput),
      getVersion: () => app.getVersion(),
      openExternal: (url) => shell.openExternal(url),
      openIsolatedLogin: ({ id, url }) => openIsolatedLoginWindow(id, url)
    }
  })
  await core.start()
  const initialRemote = auth.getRemoteConfig()
  if (!smokeTest && initialRemote.enabled && auth.hasAdmin()) {
    await syncEmbeddedServer(initialRemote)
  }
  registerIpc()
  startupReady = true
  showMainWindow()
  // AppCore handles startupConnectionDelay(settings, index) and profile defaults:
  // lockedInventorySlots:, autoDepositToChest: input?.autoDepositToChest === true, autoDepositRange:,
  // messageDelay: input?.messageDelay == null ? 6 : 0, environmentalMovement: input?.environmentalMovement !== false
  if (!smokeTest) core.autoConnectConfiguredAccounts()
}).catch((error) => {
  if (smokeTest) { console.error('AFK_DESK_SMOKE_FAIL', error.message); app.exit(1); return }
  dialog.showErrorBox('AFK Desk could not start', String(error?.message || error))
  app.quit()
})

app.on('window-all-closed', () => {
  // In background mode the window is destroyed (freeing its renderer and GPU memory)
  // while bots keep running here; the tray reopens it or quits.
  if (keepRunningInBackground()) return
  app.quit()
})

app.on('second-instance', () => showMainWindow())
app.on('activate', () => showMainWindow())

function keepRunningInBackground() {
  if (smokeTest || quitting || !core) return false
  try { return core.settings.get().runInBackground === true } catch { return false }
}

function showMainWindow() {
  if (!core || !startupReady) return
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  createWindow()
}

function trayIcon() {
  const file = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'afk-desk.ico' : 'afk-desk-icon.png')
  if (process.platform === 'darwin' && nativeImage?.createFromPath) {
    const image = nativeImage.createFromPath(file)
    if (image && !image.isEmpty?.()) return image.resize({ width: 18, height: 18 })
  }
  return file
}

function showTray() {
  if (!tray) {
    tray = new Tray(trayIcon())
    tray.setToolTip('AFK Desk: bots are running')
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open AFK Desk', click: () => showMainWindow() },
      { type: 'separator' },
      { label: 'Quit AFK Desk', click: () => { quitting = true; app.quit() } }
    ]))
    tray.on('click', () => showMainWindow())
  }
  if (!trayHintShown && process.platform === 'win32') {
    trayHintShown = true
    try { tray.displayBalloon({ title: 'AFK Desk is still running', content: 'Your accounts stay online. Open or quit AFK Desk from this icon.' }) } catch {}
  }
}

app.on('before-quit', () => {
  quitting = true
  try { tray?.destroy() } catch {}
  tray = null
  offscreenPov.close()
  closeInventoryCaptureWindow()
  void embeddedServer?.stop()
  void core?.shutdown()
})

async function checkUpdates(manual = false) {
  if (!manual && !core.settings.get().updateCheckEnabled) return null
  if (updatePromise) return updatePromise
  const file = path.join(app.getPath('userData'), 'update-check.json')
  if (!updateCache) { try { updateCache = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { updateCache = {} } }
  if (!shouldCheck(updateCache.checkedAt)) {
    try {
      const release = updateCache.release
      const url = new URL(release.url)
      if (url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith('/legendary-cookie/afk-desk/releases/') && compareVersions(release.version, app.getVersion()) === 1) return release
    } catch {}
    updateCache.release = null
    return null
  }
  updateCache = { checkedAt: Date.now(), release: null }
  try { fs.writeFileSync(file, JSON.stringify(updateCache)) } catch {}
  updatePromise = (async () => {
    try {
      const response = await fetchWithPolicy('https://api.github.com/repos/legendary-cookie/afk-desk/releases/latest', { fetchImpl: net.fetch, signal: AbortSignal.timeout(15000), init: { headers: { Accept: 'application/vnd.github+json' } } })
      if (!response.ok) return null
      const data = await response.json()
      const url = new URL(data.html_url)
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !url.pathname.startsWith('/legendary-cookie/afk-desk/releases/')) return null
      if (compareVersions(data.tag_name, app.getVersion()) !== 1) return null
      updateCache.release = { version: data.tag_name, url: url.href }
      try { fs.writeFileSync(file, JSON.stringify(updateCache)) } catch {}
      return updateCache.release
    } catch { return null }
  })()
  try { return await updatePromise } finally { updatePromise = null }
}

function registerIpc() {
  const handle = (channel, callback) => registerTrustedHandler(ipcMain, () => mainWindow, documentUrl, channel, callback)
  handle('share:export', (_event, input) => core.share.export(input))
  handle('share:preview', (_event, link) => core.share.preview(link))
  handle('accounts:bulk-appearance', (_event, input) => core.accounts.bulkAppearance(input))
  handle('accounts:list', () => core.accounts.list())
  handle('accounts:save', (_event, input) => core.accounts.save(input))
  handle('accounts:delete', (_event, id) => core.accounts.delete(id))
  handle('accounts:duplicate-profile', (_event, id) => core.accounts.duplicate(id))
  handle('accounts:reorder', (_event, orderedIds) => core.accounts.reorder(orderedIds))
  handle('bot:upcoming-runs', (_event, id) => core.bots.getUpcomingRuns(id))
  handle('bot:connect', (_event, id) => core.bots.connect(id))
  handle('bot:disconnect', (_event, id) => core.bots.disconnect(id))
  handle('bot:chat', (_event, input) => core.bots.chat(input))
  handle('bot:complete-chat', (_event, input) => core.bots.completeChat(input))
  handle('bot:control', (_event, input) => core.bots.control(input))
  handle('bot:control-state', (_event, input) => core.bots.setControlState(input))
  handle('bot:look', (_event, input) => core.bots.look(input))
  handle('bot:look-delta', (_event, input) => core.bots.lookDelta(input))
  handle('bot:drop-stack', (_event, input) => core.bots.dropStack(input))
  handle('bot:drop-items', (_event, input) => core.bots.dropItems(input))
  handle('bot:deposit-slot', (_event, input) => core.bots.depositSlot(input))
  handle('bot:item-lock', (_event, input) => core.bots.itemLock(input))
  handle('bot:inventory-move', (_event, input) => core.bots.moveInventory(input))
  handle('bot:equip-item', (_event, input) => core.bots.equipItem(input))
  handle('bot:window-click', (_event, input) => core.bots.windowClick(input))
  handle('bot:window-close', (_event, id) => core.bots.windowClose(id))
  handle('bot:form-respond', (_event, input) => core.bots.respondForm(input))
  handle('bot:minimap-snapshot', (_event, input) => core.bots.minimapSnapshot(input))
  handle('bot:world-snapshot', (_event, input) => core.bots.worldSnapshot(input))
  handle('bot:world-action', (_event, input) => core.bots.worldAction(input))
  handle('logs:list', (_event, input) => core.logs.list(input))
  handle('logs:export', async () => {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Export logs', defaultPath: 'afk-desk-logs.txt', filters: [{ name: 'Text files', extensions: ['txt'] }] })
    if (result.canceled || !result.filePath) return false
    const accounts = core.accounts.list()
    const logs = Object.fromEntries(accounts.map(a => [a.id, { console: core.status(a.id).logs, events: core.logs.list(a.id, { limit: 500 }) }]))
    await fs.promises.writeFile(result.filePath, makeBundle({ version: app.getVersion(), os: `${os.type()} ${os.release()} ${os.arch()}`, settings: core.settings.get(), accounts, logs }), 'utf8')
    return true
  })
  handle('updates:check', (_event, manual) => checkUpdates(manual === true))
  handle('updates:open', () => updateCache?.release ? shell.openExternal(updateCache.release.url) : undefined)
  handle('logs:clear', (_event, id) => core.logs.clear(id))
  handle(MACRO_IPC.contract, () => core.macros.contract())
  handle(MACRO_IPC.list, () => core.macros.list())
  handle(MACRO_IPC.save, (_event, input) => core.macros.save(input))
  handle(MACRO_IPC.saveCustom, (_event, input) => core.macros.saveCustom(input))
  handle(MACRO_IPC.removeCustom, (_event, id) => core.macros.removeCustom(id))
  handle(MACRO_IPC.remove, (_event, id) => core.macros.remove(id))
  handle(MACRO_IPC.setEnabled, (_event, input) => core.macros.setEnabled(input))
  handle(MACRO_IPC.run, (_event, input) => core.macros.run(input))
  handle(MACRO_IPC.stop, (_event, input) => core.macros.stop(input))
  handle(MACRO_IPC.runs, (_event, id) => core.macros.runs(id))
  handle(MACRO_IPC.importJson, (_event, json) => core.macros.importJson(json))
  handle(MACRO_IPC.exportJson, (_event, ids) => core.macros.exportJson(ids))
  handle('notify:list', () => core.notify.list())
  handle('notify:save', (_event, input) => core.notify.save(input))
  handle('notify:delete', (_event, id) => core.notify.delete(id))
  handle('notify:test', (_event, id) => core.notify.test(id))
  handle('proxy:health', () => core.proxies.health())
  handle('bot:auto-deposit', (_event, input) => core.bots.autoDeposit(input))
  handle('auth:open-isolated', (_event, input) => core.auth.openIsolated(input))
  handle('system:open-external', (_event, url) => core.system.openExternal(url))
  handle('settings:get', () => core.settings.get())
  handle('app:version', () => core.app.version()) // app.getVersion()
  handle('app:supported-versions', () => core.app.supportedVersions())
  handle('settings:save', (_event, input) => core.settings.save(input))
}

function openIsolatedLoginWindow(id, loginUrl) {
  const authWindow = new BrowserWindow({
    width: 560,
    height: 760,
    minWidth: 420,
    minHeight: 560,
    parent: mainWindow,
    title: 'Microsoft sign-in — AFK Desk',
    autoHideMenuBar: true,
    webPreferences: {
      partition: `afkdesk-auth-${id}-${Date.now()}`,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: false
    }
  })
  authWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url)
      if (isMicrosoftLoginUrl(target.href)) authWindow.loadURL(target.toString())
    } catch {}
    return { action: 'deny' }
  })
  for (const name of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
    authWindow.webContents.on(name, (event, url) => {
      if (!isMicrosoftLoginUrl(url || event.url)) event.preventDefault()
    })
  }
  const isolatedSession = authWindow.webContents.session
  isolatedSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  isolatedSession.setPermissionCheckHandler(() => false)
  authWindow.on('closed', () => isolatedSession.clearStorageData().catch(() => {}))
  return authWindow.loadURL(loginUrl)
}

function emitBotEvent(type, id, payload) {
  return core?.emitBotEvent(type, id, payload)
}

function getRuntime(id) {
  return core ? core.status(id) : { status: 'offline', detail: 'Ready to connect', logs: [] }
}

function reportRuntimeStorageError(error) {
  if (storageErrorShown) return
  storageErrorShown = true
  dialog.showErrorBox('AFK Desk storage needs attention', String(error?.message || error))
}
