const api = window.afkDesk
const povMath = window.afkPovMath
const displayAccount = (account) => window.afkStreamerMask.displayAccount(account, state.settings.streamerMode)
const maskText = (text) => window.afkStreamerMask.maskText(text, state.accounts, state.settings.streamerMode)

const KEY_CONTROLS = {
  KeyW: 'forward',
  KeyA: 'left',
  KeyS: 'back',
  KeyD: 'right',
  Space: 'jump',
  ShiftLeft: 'sneak', ShiftRight: 'sneak',
  ControlLeft: 'sprint', ControlRight: 'sprint'
}

const activeManualInputs = new Map()
let chatCompletionTimer = null
let wallTimer = null
let wallGeneration = 0
const wallCanvases = new Map()
let povTimer = null
let povPaused = false
let povFocusId = null
let povRefreshActive = false
const povSnapshots = new Map()
const povDisplaySnapshots = new Map()
const povCanvasRenderers = new WeakMap()
const povHeldActions = new Set()
const povItemAtlasImage = new Image()
povItemAtlasImage.src = '../assets/minecraft-items.png'
let povAnimationFrame = null
let povLastAnimationAt = 0
let povLookAnimationFrame = null
let povLookDelta = { accountId: null, yaw: 0, pitch: 0 }
let povDrag = null
let povSuppressClick = false
let povStatusTimer = null

const ENCHANTMENT_DETAILS = {
  aqua_affinity: [1, 'Speeds up underwater mining.'],
  bane_of_arthropods: [5, (level) => `Adds ${formatEffectNumber(level * 2.5)} damage to arthropods and slows them.`],
  binding_curse: [1, 'Prevents equipped armor from being removed.'],
  blast_protection: [4, 'Reduces explosion damage and knockback.'],
  breach: [4, (level) => `Reduces the target's effective armor by ${level * 15}%.`],
  channeling: [1, 'Summons lightning when a thrown trident hits during a thunderstorm.'],
  curse_of_binding: [1, 'Prevents equipped armor from being removed.'],
  curse_of_vanishing: [1, 'Causes the item to disappear when its holder dies.'],
  density: [5, (level) => `Adds ${formatEffectNumber(level * 0.5)} damage per block fallen to mace smash attacks.`],
  depth_strider: [3, 'Increases underwater movement speed.'],
  efficiency: [5, 'Increases mining speed.'],
  feather_falling: [4, 'Reduces fall damage.'],
  fire_aspect: [2, 'Sets melee targets on fire.'],
  fire_protection: [4, 'Reduces fire damage and burn time.'],
  flame: [1, 'Sets arrows on fire.'],
  fortune: [3, 'Increases certain block drops.'],
  frost_walker: [2, 'Freezes nearby water while walking.'],
  impaling: [5, 'Increases trident damage against aquatic targets.'],
  infinity: [1, 'Allows normal arrows to be fired without consuming them.'],
  knockback: [2, 'Increases melee knockback.'],
  looting: [3, 'Increases mob drops.'],
  loyalty: [3, 'Returns a thrown trident to its owner.'],
  luck_of_the_sea: [3, 'Improves fishing treasure quality.'],
  lure: [3, 'Reduces the wait for a fish to bite.'],
  mending: [1, 'Uses collected experience to repair the item.'],
  multishot: [1, 'Fires three projectiles while consuming one.'],
  piercing: [4, (level) => `Lets crossbow projectiles pass through up to ${level} target${level === 1 ? '' : 's'}.`],
  power: [5, 'Increases arrow damage.'],
  projectile_protection: [4, 'Reduces projectile damage.'],
  protection: [4, 'Reduces most incoming damage.'],
  punch: [2, 'Increases arrow knockback.'],
  quick_charge: [3, 'Reduces crossbow loading time.'],
  respiration: [3, 'Extends underwater breathing time.'],
  riptide: [3, 'Launches the user with a wet thrown trident.'],
  sharpness: [5, (level) => `Increases melee damage by ${formatEffectNumber(0.5 * level + 0.5)}.`],
  silk_touch: [1, 'Makes certain blocks drop themselves.'],
  smite: [5, (level) => `Adds ${formatEffectNumber(level * 2.5)} damage to undead targets.`],
  soul_speed: [3, 'Increases movement speed on soul sand and soul soil.'],
  sweeping_edge: [3, 'Increases sweeping attack damage.'],
  swift_sneak: [3, 'Increases movement speed while sneaking.'],
  thorns: [3, 'May damage attackers when the wearer is hit.'],
  unbreaking: [3, 'Reduces the chance that durability is consumed.'],
  vanishing_curse: [1, 'Causes the item to disappear when its holder dies.'],
  wind_burst: [3, 'Launches the attacker upward after a mace smash attack.']
}

const state = {
  accounts: [],
  selectedId: null,
  selectedInventorySlot: null,
  movingInventorySlot: null,
  draggedAccountId: null,
  statuses: new Map(),
  logs: new Map(),
  telemetry: new Map(),
  serverWindows: new Map(),
  chatHistory: new window.ChatHistory(),
  chatSuggestions: [],
  chatSuggestionIndex: 0,
  chatCompletionRequest: 0,
  supportedVersions: [],
  settings: { uiScale: 100, workspaceDesign: 'hybrid', colorTheme: 'obsidian', sidePanelWidth: 300, inventoryHeight: 220, macros: [] },
  inventoryCollapsed: false,
  workspaceView: 'overview',
  resolvedVersions: new Map(),
  login: { code: '', url: 'https://microsoft.com/link' }
}

const el = Object.fromEntries([
  'safety-ominous', 'safety-ominous-level', 'safety-ominous-cooldown', 'safety-apple', 'safety-apple-health', 'safety-apple-preference', 'safety-armor', 'safety-armor-threshold', 'safety-eat', 'safety-food', 'safety-food-priority', 'safety-food-golden', 'safety-auto-totem', 'safety-totem', 'safety-disconnect', 'safety-health', 'safety-cooldown', 'safety-armor-disconnect', 'safety-armor-disconnect-threshold', 'safety-totem-disconnect', 'safety-disconnect-notify', 'safety-schedule', 'safety-start', 'safety-end', 'safety-day-0', 'safety-day-1', 'safety-day-2', 'safety-day-3', 'safety-day-4', 'safety-day-5', 'safety-day-6',
  'account-list', 'account-count', 'add-account', 'import-profile-share', 'share-profile', 'open-settings', 'toggle-sidebar', 'open-command-center', 'command-dialog', 'command-search', 'command-results', 'close-command-center',
  'quick-scale', 'quick-scale-number', 'reset-scale', 'quick-scale-value', 'quick-workspace-design', 'quick-color-theme', 'workspace-design', 'color-theme', 'display-menu', 'console-menu',
  'update-banner', 'update-message', 'update-open', 'update-dismiss', 'check-updates', 'export-logs', 'update-check-enabled', 'streamer-quick-toggle', 'streamer-mode', 'macro-menu', 'settings-dialog', 'close-settings', 'start-with-windows', 'run-in-background', 'notifications-enabled', 'notify-attach-pov', 'notify-attach-inventory', 'notify-pov-offscreen', 'stagger-startup-connections', 'use-launcher-pack-cache', 'startup-connection-delay', 'save-settings', 'empty-state',
  'dashboard', 'account-title', 'app-version', 'settings-app-version', 'edit-account', 'open-logs', 'open-automations', 'open-pov', 'connection-button', 'status-banner',
  'header-server', 'header-version', 'status-name', 'status-detail', 'server-address', 'detail-username', 'detail-server', 'detail-version', 'detail-antiafk', 'detail-environment', 'detail-water', 'detail-health',
  'detail-hunger', 'detail-coordinates', 'detail-chest', 'detail-dimension', 'detail-safety', 'inventory-count', 'inventory-grid', 'auto-deposit-toggle', 'hold-selected', 'equip-destination', 'equip-selected',
  'lock-selected', 'inventory-action-count', 'deposit-selected', 'drop-count-selected', 'drop-selected', 'toggle-inventory', 'console-log', 'clear-console', 'chat-form', 'chat-message',
  'chat-suggestions', 'macro-pad', 'manage-macros', 'macro-dialog', 'close-macro-dialog', 'macro-editor', 'macro-rows', 'add-macro', 'cancel-macros', 'save-macros',
  'account-dialog', 'account-form', 'dialog-title', 'account-id', 'identity-id', 'profile-name', 'edition', 'label', 'username', 'host',
  'port', 'version', 'modded-fields', 'mod-loader', 'mod-handshake', 'client-brand', 'mod-list', 'mod-channels', 'connect-on-startup', 'proxy-mode',
  'proxy-enabled', 'proxy-fields', 'proxy-type', 'proxy-host', 'proxy-port', 'proxy-username', 'proxy-password', 'proxy-password-help', 'proxy-clear-password', 'share-proxy-pool',
  'proxy-label', 'proxy-max-sessions', 'alert-disconnect', 'alert-errors', 'alert-health', 'anti-afk', 'anti-afk-min-delay', 'anti-afk-max-delay', 'anti-afk-duration', 'anti-afk-look-degrees',
  'anti-afk-chat-enabled', 'anti-afk-chat-message', 'anti-afk-chat-interval', 'anti-afk-walk-distance', 'anti-afk-jump', 'anti-afk-look', 'anti-afk-sneak', 'anti-afk-swing', 'anti-afk-walk', 'environmental-movement', 'auto-reconnect', 'auto-reconnect-delay', 'auto-reconnect-backoff',
  'bedrock-deposit-target', 'bedrock-deposit-x', 'bedrock-deposit-y', 'bedrock-deposit-z', 'bedrock-deposit-facing',
  'auto-reconnect-max-delay', 'auto-reconnect-rate-limit-delay', 'auto-reconnect-max', 'connect-timeout', 'reconnect-reset-delay', 'auto-deposit-setting', 'auto-deposit-range', 'auto-deposit-mode', 'auto-deposit-interval-wrap', 'auto-deposit-interval', 'auto-deposit-interval-unit', 'auto-deposit-full-threshold', 'auto-deposit-threshold-wrap', 'join-message', 'server-change-message', 'message-delay', 'server-change-retry-minutes',
  'form-error', 'delete-account', 'duplicate-profile', 'login-dialog', 'login-code', 'open-login-private', 'open-login', 'close-login', 'ui-scale', 'ui-scale-value',
  'wall-dialog', 'wall-grid', 'close-wall', 'wall-fps', 'wall-max-live',
  'pov-settings-refresh', 'pov-settings-fps', 'pov-settings-radius', 'pov-settings-render-distance', 'pov-settings-columns', 'pov-max-feeds', 'pov-settings-view-mode', 'pov-show-hud', 'column-resizer', 'inventory-resizer',
  'server-window-dialog', 'server-window-title', 'server-window-stage', 'server-window-art', 'server-window-grid', 'close-server-window', 'logs-dialog', 'close-logs', 'log-filter', 'refresh-logs',
  'clear-persistent-logs', 'persistent-log-view', 'automation-dialog', 'close-automation', 'macro-watch-account', 'macro-live-chip', 'macro-run-now', 'macro-stop-run', 'macro-library-pane', 'macro-library-search',
  'macro-share-import', 'macro-share-export', 'macro-new-btn', 'macro-template-picker', 'macro-duplicate-btn', 'macro-delete-btn', 'macro-import-btn', 'macro-export-btn', 'macro-import-file', 'macro-json-panel', 'macro-json-label', 'macro-json-io',
  'macro-json-error', 'macro-json-confirm-import', 'macro-json-copy', 'macro-json-close', 'macro-library-list', 'macro-detail-pane', 'macro-tab-editor', 'macro-tab-runs', 'macro-json-toggle', 'macro-draft-json-panel', 'macro-draft-json', 'macro-draft-json-error', 'macro-runs-badge', 'macro-undo-btn',
  'macro-redo-btn', 'macro-close-editor-btn', 'macro-save-btn', 'macro-validation-banner', 'macro-empty-editor', 'macro-editor-view', 'macro-trigger-card', 'macro-editor-enabled-wrap', 'macro-editor-enabled', 'macro-name-input',
  'macro-trigger-type', 'macro-trigger-cooldown', 'macro-trigger-fields', 'macro-trigger-error', 'macro-targets-card', 'macro-target-mode', 'macro-concurrency', 'macro-on-error', 'macro-default-delay', 'macro-max-runtime',
  'macro-target-accounts-list', 'macro-target-tags-box', 'macro-target-tags-input', 'macro-target-tags-suggestions', 'macro-targets-error', 'macro-add-stop-cond', 'macro-stop-when-list', 'macro-steps-card', 'macro-steps-count', 'macro-open-step-picker',
  'macro-canvas', 'macro-simple-toggle', 'macro-trigger-heading', 'macro-graph-live', 'macro-step-picker', 'macro-step-list', 'macro-steps-error', 'macro-runs-view', 'macro-runs-caption', 'macro-refresh-runs', 'macro-runs-list', 'notifications-panel', 'add-notification-channel', 'notification-channel-list',
  'notification-channel-dialog', 'notification-channel-form', 'notification-channel-dialog-title', 'close-notification-channel', 'notify-channel-id', 'notify-channel-type', 'notify-channel-name', 'notify-channel-enabled', 'notify-discord-fields', 'notify-webhook-url',
  'notify-telegram-fields', 'notify-bot-token', 'notify-chat-id', 'notify-events-grid', 'notify-account-mode', 'notify-accounts-checklist', 'notify-include-timestamp', 'notify-channel-error', 'delete-notification-channel', 'test-notification-channel',
  'cancel-notification-channel', 'save-notification-channel', 'pov-dialog', 'close-pov', 'pov-action-status', 'pov-grid', 'pov-search', 'pov-columns', 'pov-refresh', 'pov-fps', 'pov-view-mode',
  'pov-pause', 'pov-back-grid', 'pov-radius', 'pov-x', 'pov-y', 'pov-z', 'pov-detail', 'item-tooltip', 'toast-region', 'macro-templates-btn', 'macro-recipes-btn',
  'macro-templates-dialog', 'close-macro-templates', 'macro-templates-grid'
].map((id) => [id, document.getElementById(id)]))

let macroEditor = null
let notificationsPanel = null

async function init() {
  const [accounts, settings, appVersion, versions] = await Promise.all([api.listAccounts(), api.getSettings(), api.getAppVersion(), api.getSupportedVersions()])
  state.accounts = accounts
  state.settings = settings
  consoleFollow = window.afkLogFollow.attach(el['console-log'], document.getElementById('console-latest'))
  povFollow = window.afkLogFollow.attach(document.getElementById('pov-log'), document.getElementById('pov-latest'))
  persistentFollow = window.afkLogFollow.attach(el['persistent-log-view'], document.getElementById('persistent-latest'))
  overviewEditor = window.createOverviewEditor({ onReparent: () => consoleFollow.reset(), dashboard: el.dashboard, settings: () => state.settings, accountId: () => state.selectedId, save: async layout => { await api.saveSettings({ ...state.settings, overviewLayout: layout }) }, report: error => toast(`Layout was not saved: ${cleanError(error)}`, 'error') })
  void api.checkUpdates().then(showUpdate).catch(() => {})
  state.supportedVersions = versions
  populateVersionOptions(versions)
  el['app-version'].textContent = `v${appVersion}`
  el['settings-app-version'].textContent = `Version ${appVersion}`
  state.selectedId = state.accounts[0]?.id || null
  applyUiScale(state.settings.uiScale)
  applyVisualDesign(state.settings.workspaceDesign, state.settings.colorTheme)
  applyPanelLayout(state.settings)
  bindDialogAccessibility()
  macroEditor = window.afkMacroEditor?.createMacroEditor({ api, state, el, toast, cleanError, run }) || null
  notificationsPanel = window.afkNotificationsPanel?.createNotificationsPanel({ api, state, el, toast, cleanError, run }) || null
  bindEvents()
  render()
  observePanelFit()
  startMinimap()
  api.onBotEvent(handleBotEvent)
  const tour = window.afkOnboarding.create({ document, window, settings: () => state.settings, save: async () => {
    state.settings = await api.saveSettings({ ...state.settings, onboardingDone: true })
  }, onError: error => toast(`Tour completion was not saved: ${cleanError(error)}`, 'error') })
  document.getElementById('open-help-tour').addEventListener('click', () => { el['settings-dialog']?.close?.(); tour.open() })
  // Only new users get the tour automatically; existing users are marked done silently.
  if (!state.settings.onboardingDone) {
    if (state.accounts.length) void api.saveSettings({ ...state.settings, onboardingDone: true }).then(saved => { state.settings = saved }).catch(() => {})
    else tour.open()
  }
}

function bindEvents() {
  el['add-account'].addEventListener('click', () => openAccountDialog())
  el['import-profile-share'].addEventListener('click', async () => {
    const link = await window.askShareLink()
    if (!link) return
    try {
      const preview = await api.sharePreview(link)
      if (preview.kind !== 'profile') throw new Error('This link is not a server profile.')
      openAccountDialog(preview.data, true)
    } catch (error) { toast(cleanError(error), 'error') }
  })
  el['share-profile'].addEventListener('click', async () => {
    try {
      const link = await api.shareExport('profile', el['account-id'].value)
      await navigator.clipboard.writeText(link)
      toast('Profile share link copied.')
    } catch (error) { toast(cleanError(error), 'error') }
  })
  el['bedrock-deposit-facing'].addEventListener('click', async () => {
    try {
      const snapshot = await api.getWorldSnapshot(el['account-id'].value, 2)
      if (!snapshot?.position) throw new Error('Connect this account first.')
      const yaw = snapshot.yaw * Math.PI / 180, pitch = snapshot.pitch * Math.PI / 180
      const direction = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) }
      for (const axis of ['x', 'y', 'z']) el['bedrock-deposit-' + axis].value = Math.floor(snapshot.position[axis] + (axis === 'y' ? 1.62 : 0) + 2 * direction[axis])
    } catch (error) { toast(cleanError(error), 'error') }
  })
  el['auto-deposit-mode'].addEventListener('change', updateAutoDepositFields)
  el['auto-deposit-interval-unit'].addEventListener('change', updateAutoDepositFields)
  el['open-settings'].addEventListener('click', openSettingsDialog)
  el['open-command-center'].addEventListener('click', openCommandCenter)
  el['close-command-center'].addEventListener('click', closeCommandCenter)
  el['command-search'].addEventListener('input', renderCommandResults)
  el['command-search'].addEventListener('keydown', handleCommandSearchKey)
  el['command-dialog'].addEventListener('cancel', (event) => { event.preventDefault(); closeCommandCenter() })
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      if (el['automation-dialog']?.open) return
      event.preventDefault()
      openCommandCenter()
    }
  })
  el['close-settings'].addEventListener('click', () => {
    applyUiScale(state.settings.uiScale)
    el['settings-dialog'].close()
  })
  el['save-settings'].addEventListener('click', saveSettings)
  el['check-updates'].addEventListener('click', async () => { const release = await api.checkUpdates(true).catch(() => null); showUpdate(release); if (release) el['settings-dialog'].close() })
  el['export-logs'].addEventListener('click', async () => { try { if (await api.exportLogs()) toast('Logs exported') } catch (error) { toast(cleanError(error), 'error') } })
  el['update-open'].addEventListener('click', () => { void api.openUpdate() })
  el['update-dismiss'].addEventListener('click', () => { el['update-banner'].hidden = true })
  el['streamer-quick-toggle'].addEventListener('click', async () => {
    try {
      state.settings = await api.saveSettings({ ...state.settings, streamerMode: !state.settings.streamerMode })
      refreshStreamerDisplay()
    } catch (error) { toast(cleanError(error), 'error') }
  })
  el['stagger-startup-connections'].addEventListener('change', syncStartupDelay)
  document.querySelector('[data-action="add"]').addEventListener('click', () => openAccountDialog())
  el['edit-account'].addEventListener('click', () => openAccountDialog(selectedAccount()))
  el['open-logs'].addEventListener('click', openPersistentLogs)
  el['open-automations'].addEventListener('click', openAutomations)
  el['open-pov'].addEventListener('click', openPov)
  el['account-form'].addEventListener('submit', saveAccount)
  document.querySelectorAll('[data-close-account]').forEach((button) => button.addEventListener('click', () => el['account-dialog'].close()))
  el['delete-account'].addEventListener('click', deleteAccount)
  el['duplicate-profile'].addEventListener('click', duplicateProfile)
  el['connection-button'].addEventListener('click', toggleConnection)
  el['drop-selected'].addEventListener('click', dropSelectedStack)
  el['drop-count-selected'].addEventListener('click', dropSelectedCount)
  el['deposit-selected'].addEventListener('click', depositSelectedCount)
  el['hold-selected'].addEventListener('click', holdSelectedItem)
  el['equip-selected'].addEventListener('click', equipSelectedItem)
  el['lock-selected'].addEventListener('click', toggleSelectedItemLock)
  el['auto-deposit-toggle'].addEventListener('change', toggleAutoDeposit)
  el['close-server-window'].addEventListener('click', closeServerWindow)
  el['server-window-dialog'].addEventListener('cancel', (event) => { event.preventDefault(); closeServerWindow() })
  el['proxy-enabled'].addEventListener('change', () => { el['proxy-mode'].value = el['proxy-enabled'].checked ? 'manual' : 'direct'; syncProxyFields() })
  el['proxy-mode'].addEventListener('change', syncProxyFields)
  el.edition.addEventListener('change', syncEditionFields)
  el['mod-loader'].addEventListener('change', syncModdedFields)
  el.version.addEventListener('change', updateCompatibilityHelp)
  el['mod-handshake'].addEventListener('change', updateCompatibilityHelp)
  el['proxy-type'].addEventListener('change', () => {
    el['proxy-port'].value = el['proxy-type'].value === 'http' ? 8080 : 1080
  })
  el['chat-form'].addEventListener('submit', sendChat)
  const povChat = document.getElementById('pov-chat-message')
  document.getElementById('pov-chat-form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const id = povFocusId
    const text = povChat.value.trim().slice(0, 256)
    if (!id || !text) return
    try { await api.sendChat(id, text); state.chatHistory.add(id, text); povChat.value = '' } catch (error) { toast(cleanError(error), 'error') }
  })
  povChat.addEventListener('input', () => { if (povFocusId) state.chatHistory.reset(povFocusId) })
  povChat.addEventListener('keydown', (event) => {
    if (!povFocusId || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    povChat.value = state.chatHistory.navigate(povFocusId, event.key === 'ArrowUp' ? 'up' : 'down', povChat.value)
    povChat.setSelectionRange(povChat.value.length, povChat.value.length)
  })
  el['chat-message'].addEventListener('keydown', handleChatKeyDown)
  el['chat-message'].addEventListener('input', () => { if (state.selectedId) state.chatHistory.reset(state.selectedId); scheduleChatCompletion() })
  el['chat-message'].addEventListener('blur', () => setTimeout(closeChatSuggestions, 120))
  el['manage-macros'].addEventListener('click', openMacroEditor)
  el['add-macro'].addEventListener('click', () => addMacroRow())
  el['cancel-macros'].addEventListener('click', closeMacroEditor)
  el['save-macros'].addEventListener('click', saveMacros)
  el['close-macro-dialog'].addEventListener('click', closeMacroEditor)
  el['macro-dialog'].addEventListener('cancel', (event) => { event.preventDefault(); closeMacroEditor() })
  el['ui-scale'].addEventListener('input', () => {
    el['ui-scale-value'].textContent = `${el['ui-scale'].value}%`
    applyUiScale(el['ui-scale'].value)
  })
  el['clear-console'].addEventListener('click', () => {
    state.logs.set(state.selectedId, [])
    renderConsole()
    el['console-menu'].hidePopover?.()
  })
  el['toggle-inventory'].addEventListener('click', toggleInventory)
  el['toggle-sidebar'].addEventListener('click', toggleSidebar)
  el['quick-scale'].addEventListener('input', () => previewQuickScale(el['quick-scale'].value))
  el['quick-scale'].addEventListener('change', () => saveQuickScale(el['quick-scale'].value))
  el['quick-scale-number'].addEventListener('input', () => previewTypedScale(el['quick-scale-number'].value))
  el['quick-scale-number'].addEventListener('change', () => saveQuickScale(el['quick-scale-number'].value))
  el['quick-scale-number'].addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); void saveQuickScale(el['quick-scale-number'].value) }
  })
  el['reset-scale'].addEventListener('click', () => saveQuickScale(100))
  el['quick-workspace-design'].addEventListener('change', () => saveVisualDesign(el['quick-workspace-design'].value, el['quick-color-theme'].value))
  el['quick-color-theme'].addEventListener('change', () => saveVisualDesign(el['quick-workspace-design'].value, el['quick-color-theme'].value))
  el['workspace-design'].addEventListener('change', () => applyVisualDesign(el['workspace-design'].value, el['color-theme'].value))
  el['color-theme'].addEventListener('change', () => applyVisualDesign(el['workspace-design'].value, el['color-theme'].value))
  document.querySelectorAll('[data-collapse-target]').forEach((button) => button.addEventListener('click', () => toggleSection(button)))
  document.querySelectorAll('[data-workspace-view]').forEach((button) => button.addEventListener('click', () => setWorkspaceView(button.dataset.workspaceView)))
  document.querySelector('[data-workspace-dialog="pov"]').addEventListener('click', openPov)
  document.querySelector('[data-workspace-dialog="wall"]').addEventListener('click', openWall)
  el['close-wall'].addEventListener('click', () => el['wall-dialog'].close())
  el['wall-dialog'].addEventListener('close', stopWall)
  document.querySelector('[data-workspace-dialog="automations"]').addEventListener('click', openAutomations)
  document.querySelector('[data-workspace-dialog="logs"]').addEventListener('click', openPersistentLogs)
  bindManualMovement()
  bindPanelResizers()
  document.querySelectorAll('[data-look]').forEach((button) => button.addEventListener('click', () => run(() => api.look(state.selectedId, button.dataset.look))))
  el['login-code'].addEventListener('click', async () => {
    await navigator.clipboard.writeText(state.login.code)
    toast('Sign-in code copied.')
  })
  el['open-login'].addEventListener('click', () => run(() => api.openExternal(state.login.url)))
  el['open-login-private'].addEventListener('click', () => run(() => api.openIsolatedLogin(state.login.accountId, state.login.url, state.login.code)))
  el['close-login'].addEventListener('click', () => el['login-dialog'].close())
  el['close-logs'].addEventListener('click', () => el['logs-dialog'].close())
  el['refresh-logs'].addEventListener('click', refreshPersistentLogs)
  el['log-filter'].addEventListener('change', refreshPersistentLogs)
  el['clear-persistent-logs'].addEventListener('click', clearPersistentLogs)
  el['close-pov'].addEventListener('click', closePov)
  el['pov-dialog'].addEventListener('close', closePovInput)
  document.addEventListener('mousemove', handlePovMouseMove)
  document.addEventListener('pointerlockchange', handlePovPointerLockChange)
  el['pov-radius'].addEventListener('change', refreshPov)
  el['pov-search'].addEventListener('input', renderPovGrid)
  el['pov-columns'].addEventListener('change', updatePovOptions)
  el['pov-refresh'].addEventListener('change', updatePovOptions)
  el['pov-fps'].addEventListener('change', updatePovOptions)
  el['pov-view-mode'].addEventListener('change', updatePovOptions)
  el['pov-pause'].addEventListener('click', togglePovPause)
  el['pov-back-grid'].addEventListener('click', () => { povFocusId = null; renderPovGrid(); startPovPolling() })
  document.querySelectorAll('[data-world-action]').forEach((button) => button.addEventListener('click', () => runWorldAction(button.dataset.worldAction)))
}

function populateVersionOptions(versions) {
  const automatic = document.createElement('option')
  automatic.value = ''
  automatic.textContent = 'Automatic (detect from server)'
  const options = (Array.isArray(versions) ? versions : []).map((version) => {
    const option = document.createElement('option')
    option.value = version
    option.textContent = `Minecraft ${version}`
    return option
  })
  el.version.replaceChildren(automatic, ...options)
}

function refreshStreamerDisplay() {
  macroEditor?.refreshDisplay()
  el['streamer-quick-toggle'].setAttribute('aria-pressed', String(state.settings.streamerMode === true))
  el['streamer-mode'].checked = state.settings.streamerMode === true
  render()
  if (el['pov-dialog'].open) renderPovGrid()
  if (el['wall-dialog'].open) renderWall()
  if (el['logs-dialog'].open) void refreshPersistentLogs()
}

let overviewEditor
let consoleFollow, povFollow, persistentFollow, renderedLogAccount
let renderOverviewRuns
function render() {
  overviewEditor?.refresh()
  renderOverviewRuns?.()
  el['streamer-quick-toggle'].setAttribute('aria-pressed', String(state.settings.streamerMode === true))
  renderAccountList()
  const account = selectedAccount()
  el['empty-state'].hidden = Boolean(account)
  el.dashboard.hidden = !account
  if (!account) { renderServerWindow(); return }

  const status = getStatus(account.id)
  el['account-title'].textContent = displayAccount(account)
  el['server-address'].textContent = `${account.host}:${account.port}`
  setDetailValue('detail-username', state.settings.streamerMode ? displayAccount(account) : account.username)
  setDetailValue('detail-server', `${account.host}:${account.port}`)
  el['header-server'].textContent = maskText(`${account.host}:${account.port}`)
  const resolvedVersion = state.resolvedVersions.get(account.id) || account.lastSuccessfulVersion
  setDetailValue('detail-version', account.edition === 'bedrock' ? `Bedrock ${resolvedVersion || 'auto'}` : account.version || (resolvedVersion ? `${resolvedVersion} (auto)` : 'Auto-detect'))
  el['header-version'].textContent = el['detail-version'].textContent
  const minDelay = account.antiAfkMinDelay ?? account.antiAfkInterval ?? 45
  const maxDelay = account.antiAfkMaxDelay ?? account.antiAfkInterval ?? minDelay
  setDetailValue('detail-antiafk', account.antiAfk ? `${minDelay}–${maxDelay} seconds` : 'Disabled')
  setDetailValue('detail-environment', account.environmentalMovement !== false ? 'Allowed' : 'Position held')
  el['auto-deposit-toggle'].checked = account.autoDepositToChest === true
  renderStatus(status)
  renderConsole()
  renderMacroPad()
  renderTelemetry()
  renderServerWindow()
}

function renderAccountList() {
  el['account-count'].textContent = state.accounts.length
  const groupOpen = new Map([...el['account-list'].querySelectorAll('.account-group')].map(group => [group.dataset.groupId, group.open]))
  const rows = state.accounts.map((account, index) => {
    const row = document.createElement('div')
    row.className = 'account-row'
    row.draggable = state.accounts.length > 1
    row.dataset.accountId = account.id
    const button = document.createElement('button')
    const status = getStatus(account.id).status
    button.type = 'button'
    button.className = `account-item ${status === 'online' ? 'online' : ['connecting', 'connected', 'reconnecting'].includes(status) ? 'connecting' : 'offline'}`
    button.setAttribute('aria-current', String(account.id === state.selectedId))
    const avatar = createPlayerHead(account, 'account-avatar')
    const copy = document.createElement('span')
    copy.className = 'account-copy'
    const title = document.createElement('strong')
    title.textContent = displayAccount(account)
    const server = document.createElement('span')
    server.textContent = `${account.edition === 'bedrock' ? 'Bedrock · ' : ''}${account.host}`
    copy.append(title, server)
    const indicator = document.createElement('span')
    indicator.className = `mini-status ${status}`
    indicator.setAttribute('aria-label', status)
    const accountLabel = `${displayAccount(account)} (${status}) - ${account.host}`
    button.setAttribute('aria-label', accountLabel)
    button.title = accountLabel
    const vitals = document.createElement('span')
    vitals.className = 'account-vitals'
    vitals.hidden = status !== 'online'
    renderAccountVitals(vitals, state.telemetry.get(account.id))
    button.append(avatar, copy, indicator, vitals)
    button.addEventListener('click', () => {
      releaseAllManualInputs()
      state.selectedId = account.id
      state.selectedInventorySlot = null
      state.movingInventorySlot = null
      hideItemTooltip()
      render()
    })
    const controls = document.createElement('span')
    controls.className = 'account-order-controls'
    const up = createOrderButton(account, 'up', index === 0)
    const down = createOrderButton(account, 'down', index === state.accounts.length - 1)
    controls.append(up, down)
    row.append(button, controls)
    row.addEventListener('dragstart', (event) => {
      if (state.accounts.length < 2) return event.preventDefault()
      state.draggedAccountId = account.id
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', account.id)
      requestAnimationFrame(() => row.classList.add('dragging'))
    })
    row.addEventListener('dragover', (event) => {
      if (!state.draggedAccountId || state.draggedAccountId === account.id) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      row.classList.toggle('drop-after', event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2)
      row.classList.add('drag-over')
    })
    row.addEventListener('dragleave', (event) => {
      if (!row.contains(event.relatedTarget)) row.classList.remove('drag-over', 'drop-after')
    })
    row.addEventListener('drop', (event) => {
      event.preventDefault()
      const draggedId = state.draggedAccountId || event.dataTransfer.getData('text/plain')
      const after = row.classList.contains('drop-after')
      clearDragStyles()
      if (draggedId && draggedId !== account.id) run(() => dropAccount(draggedId, account.id, after))
    })
    row.addEventListener('dragend', clearDragStyles)
    return row
  })
  const groups = new Map()
  const sections = []
  state.accounts.forEach((account, index) => {
    const group = account.linkGroup
    if (!group?.id) { sections.push(rows[index]); return }
    if (!groups.has(group.id)) {
      const section = document.createElement('details')
      section.className = 'account-group'
      section.dataset.groupId = group.id
      section.open = groupOpen.get(group.id) ?? true
      const heading = document.createElement('summary')
      heading.textContent = maskText(group.name || 'Linked profiles')
      const contents = document.createElement('div')
      contents.className = 'account-group-rows'
      section.append(heading, contents)
      groups.set(group.id, contents)
      sections.push(section)
    }
    groups.get(group.id).append(rows[index])
  })
  el['account-list'].replaceChildren(...sections)
}

function renderAccountVitals(vitals, telemetry) {
  const values = ['health', 'food'].map(key => {
    const value = Number(telemetry?.[key])
    return Number.isFinite(value) ? Math.max(0, Math.min(20, value)) : 0
  })
  vitals.title = `Health ${values[0]}/20 · Food ${values[1]}/20`
  vitals.replaceChildren(...values.map((value, index) => {
    const meter = document.createElement('span')
    meter.className = `account-vital ${value <= 6 ? 'danger' : value <= 14 ? 'warn' : 'ok'}`
    meter.setAttribute('role', 'meter')
    meter.setAttribute('aria-label', index === 0 ? 'Health' : 'Food')
    meter.setAttribute('aria-valuemin', '0')
    meter.setAttribute('aria-valuemax', '20')
    meter.setAttribute('aria-valuenow', String(value))
    const fill = document.createElement('span')
    fill.style.width = `${value * 5}%`
    meter.append(fill)
    return meter
  }))
}

function updateAccountVitals(id) {
  const row = [...el['account-list'].querySelectorAll('.account-row')].find(row => row.dataset.accountId === id)
  const vitals = row?.querySelector('.account-vitals')
  if (vitals) renderAccountVitals(vitals, state.telemetry.get(id))
}

function createOrderButton(account, direction, disabled) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'account-order-button'
  button.textContent = direction === 'up' ? '↑' : '↓'
  button.title = `Move ${displayAccount(account)} ${direction}`
  button.setAttribute('aria-label', button.title)
  button.disabled = disabled
  button.draggable = false
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    run(() => moveAccount(account.id, direction === 'up' ? -1 : 1))
  })
  return button
}

async function moveAccount(id, offset) {
  const from = state.accounts.findIndex((account) => account.id === id)
  const to = from + offset
  if (from < 0 || to < 0 || to >= state.accounts.length) return
  const ordered = [...state.accounts]
  const [account] = ordered.splice(from, 1)
  ordered.splice(to, 0, account)
  await persistAccountOrder(ordered)
}

async function dropAccount(draggedId, targetId, after) {
  const dragged = state.accounts.find((account) => account.id === draggedId)
  if (!dragged) return
  const ordered = state.accounts.filter((account) => account.id !== draggedId)
  let target = ordered.findIndex((account) => account.id === targetId)
  if (target < 0) return
  if (after) target += 1
  ordered.splice(target, 0, dragged)
  await persistAccountOrder(ordered)
}

async function persistAccountOrder(ordered) {
  state.accounts = await api.reorderAccounts(ordered.map((account) => account.id))
  render()
  toast('Account order saved.')
}

function clearDragStyles() {
  state.draggedAccountId = null
  el['account-list'].querySelectorAll('.dragging, .drag-over, .drop-after').forEach((row) => row.classList.remove('dragging', 'drag-over', 'drop-after'))
}

function renderStatus({ status, detail }) {
  const online = status === 'online'
  const canInteract = online || status === 'connected'
  const active = online || status === 'connecting' || status === 'connected' || status === 'reconnecting'
  el['status-banner'].className = `status-banner ${['connected', 'reconnecting'].includes(status) ? 'connecting' : status}`
  el['status-name'].textContent = online ? 'Online' : active ? 'Connecting' : 'Offline'
  el['status-banner'].title = maskText(detail || status)
  el['status-detail'].textContent = maskText(detail)
  el['connection-button'].textContent = status === 'reconnecting' ? 'Cancel reconnect' : active ? 'Disconnect' : 'Connect'
  el['connection-button'].className = `button ${active ? 'secondary' : 'primary'}`
  el['chat-message'].disabled = !canInteract
  el['chat-form'].querySelector('button').disabled = !canInteract
  if (!canInteract) closeChatSuggestions()
  renderMacroPad(canInteract)
  document.querySelectorAll('[data-control], [data-look]').forEach((button) => { button.disabled = !canInteract })
  updateInventoryActions(canInteract)
}

function renderConsole() {
  const accountChanged = renderedLogAccount !== state.selectedId
  renderedLogAccount = state.selectedId
  const logs = state.logs.get(state.selectedId) || []
  function renderView(view, follow) {
    follow.render(() => {
      if (!logs.length) {
        const placeholder = document.createElement('div')
        placeholder.className = 'console-placeholder'
        placeholder.textContent = 'Server messages will appear here after you connect.'
        view.replaceChildren(placeholder)
        return
      }
      view.replaceChildren(...logs.map(entry => {
        const line = document.createElement('div')
        line.className = `log-line ${entry.kind}`
        const time = document.createElement('time')
        time.dateTime = new Date(entry.at).toISOString()
        time.textContent = new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        const message = document.createElement('span')
        appendLogMessage(message, entry)
        line.append(time, message)
        return line
      }))
    })
    if (accountChanged) follow.reset()
  }
  renderView(el['console-log'], consoleFollow)
  renderView(document.getElementById('pov-log'), povFollow)
}

function setDetailValue(id, value) {
  const text = maskText(value)
  el[id].textContent = text
  el[id].title = text
}

function renderTelemetry() {
  const telemetry = state.telemetry.get(state.selectedId)
  renderGameHud(telemetry?.hud)
  setDetailValue('detail-safety', telemetry?.safetyStatus || '—')
  setDetailValue('detail-water', describeWater(telemetry?.environment))
  setDetailValue('detail-health', telemetry ? `${formatNumber(telemetry.health)} / 20` : '—')
  setDetailValue('detail-hunger', telemetry ? `${formatNumber(telemetry.food)} / 20` : '—')
  setDetailValue('detail-coordinates', telemetry?.position ? `${telemetry.position.x}, ${telemetry.position.y}, ${telemetry.position.z}` : '—')
  const depositRange = selectedAccount()?.autoDepositRange || 5
  setDetailValue('detail-chest', telemetry?.nearestChest ? `${formatContainerType(telemetry.nearestChest.type)} at ${telemetry.nearestChest.x}, ${telemetry.nearestChest.y}, ${telemetry.nearestChest.z} (${formatNumber(telemetry.nearestChest.distance)} blocks)` : telemetry ? `No visible container within ${depositRange} blocks` : '—')
  setDetailValue('detail-dimension', telemetry ? String(telemetry.dimension || 'unknown').replace(/^minecraft:/, '') : '—')
  const items = telemetry?.inventory || []
  if (!items.some((item) => item.slot === state.selectedInventorySlot)) state.selectedInventorySlot = null
  if (!items.some((item) => item.slot === state.movingInventorySlot)) state.movingInventorySlot = null
  el['inventory-count'].textContent = telemetry ? `${items.length} occupied slot${items.length === 1 ? '' : 's'}` : 'Connect to view items'
  if (!telemetry) {
    const empty = document.createElement('div')
    empty.className = 'inventory-empty'
    empty.textContent = 'Inventory will appear while this account is online.'
    el['inventory-grid'].replaceChildren(empty)
    updateInventoryActions()
    return
  }
  const bySlot = new Map(items.map((item) => [item.slot, item]))
  const shell = document.createElement('div')
  shell.className = 'minecraft-inventory'
  const equipment = createInventorySection('Gear', [5, 6, 7, 8, 45], bySlot, telemetry, 'equipment')
  const storage = createInventorySection('Inventory', Array.from({ length: 27 }, (_, index) => index + 9), bySlot, telemetry, 'storage')
  const hotbar = createInventorySection('Hotbar', Array.from({ length: 9 }, (_, index) => index + 36), bySlot, telemetry, 'hotbar')
  const main = document.createElement('div')
  main.className = 'minecraft-inventory-main'
  main.append(storage, hotbar)
  shell.append(equipment, main)
  el['inventory-grid'].replaceChildren(shell)
  updateInventoryActions()
}

function createInventorySection(labelText, slots, bySlot, telemetry, kind) {
  const section = document.createElement('section')
  section.className = `minecraft-inventory-section ${kind}`
  const label = document.createElement('div')
  label.className = 'minecraft-section-label'
  label.textContent = labelText
  const grid = document.createElement('div')
  grid.className = `minecraft-slot-grid ${kind}`
  grid.replaceChildren(...slots.map((slotNumber) => createPlayerSlot(slotNumber, bySlot.get(slotNumber), telemetry)))
  section.append(label, grid)
  return section
}

function createPlayerSlot(slotNumber, item, telemetry) {
  const slot = document.createElement('button')
  slot.type = 'button'
  const locked = item && isSelectedAccountSlotLocked(slotNumber)
  const held = slotNumber === 36 + (telemetry.selectedHotbarSlot || 0)
  slot.className = `minecraft-slot${item ? '' : ' empty'}${slotNumber === state.selectedInventorySlot ? ' selected' : ''}${slotNumber === state.movingInventorySlot ? ' moving' : ''}${locked ? ' locked' : ''}${held ? ' held' : ''}`
  slot.dataset.slot = slotNumber
  slot.setAttribute('aria-label', item ? `${itemTooltipName(item)}, slot ${slotNumber}${locked ? ', locked' : ''}${held ? ', held' : ''}` : `Empty slot ${slotNumber}`)
  slot.append(createSlotContents(item, { locked, held }))
  slot.addEventListener('click', () => {
    if (state.movingInventorySlot != null) return void moveInventoryItem(state.movingInventorySlot, slotNumber)
    if (!item) return
    state.selectedInventorySlot = state.selectedInventorySlot === slotNumber ? null : slotNumber
    renderTelemetry()
  })
  if (item) {
    slot.draggable = true
    slot.addEventListener('dragstart', (event) => { event.dataTransfer.setData('text/plain', String(slotNumber)); event.dataTransfer.effectAllowed = 'move' })
    bindItemTooltip(slot, item)
  }
  slot.addEventListener('dragover', (event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move' })
  slot.addEventListener('drop', (event) => { event.preventDefault(); const source = Number(event.dataTransfer.getData('text/plain')); if (Number.isInteger(source)) void moveInventoryItem(source, slotNumber) })
  return slot
}

function createSlotContents(item, { locked = false, held = false } = {}) {
  const fragment = document.createDocumentFragment()
  if (!item) return fragment
  fragment.append(createItemIcon(item))
  if (item.count > 1) {
    const count = document.createElement('span')
    count.className = 'minecraft-item-count'
    count.textContent = item.count
    fragment.append(count)
  }
  if (item.durability) {
    const durability = document.createElement('span')
    durability.className = 'minecraft-durability'
    durability.style.setProperty('--durability', `${item.durability.percent}%`)
    fragment.append(durability)
  }
  if (item.enchants?.length) {
    const badge = document.createElement('span')
    badge.className = 'minecraft-enchanted'
    badge.textContent = '✦'
    badge.title = `${item.enchants.length} enchantment${item.enchants.length === 1 ? '' : 's'}`
    fragment.append(badge)
  }
  if (item.lore?.length) {
    const badge = document.createElement('span')
    badge.className = 'minecraft-lore'
    badge.textContent = '▤'
    badge.title = `${item.lore.length} lore line${item.lore.length === 1 ? '' : 's'}`
    fragment.append(badge)
  }
  if (locked) { const badge = document.createElement('span'); badge.className = 'minecraft-lock'; badge.textContent = '◆'; fragment.append(badge) }
  if (held) { const badge = document.createElement('span'); badge.className = 'minecraft-held'; badge.textContent = '▲'; fragment.append(badge) }
  return fragment
}

function createItemIcon(item) {
  const icon = document.createElement('span')
  icon.className = `minecraft-item-icon${item.enchants?.length ? ' enchanted' : ''}`
  if (item.resourceIcon) {
    icon.classList.add('custom-resource')
    icon.style.backgroundImage = `url("${item.resourceIcon}")`
    return icon
  }
  const atlas = window.__minecraftItemAtlas
  const index = atlas?.items?.[item.name]
  if (Number.isInteger(index)) {
    icon.style.backgroundPosition = `${-(index % atlas.columns) * atlas.cell}px ${-Math.floor(index / atlas.columns) * atlas.cell}px`
    icon.style.backgroundSize = `${atlas.columns * atlas.cell}px ${atlas.rows * atlas.cell}px`
  } else icon.classList.add('missing')
  return icon
}

function itemTooltipName(item) { return item.customName || item.displayName || item.name || 'Unknown item' }

function bindItemTooltip(target, item) {
  target.addEventListener('mouseenter', (event) => showItemTooltip(item, event))
  target.addEventListener('mousemove', positionItemTooltip)
  target.addEventListener('mouseleave', hideItemTooltip)
  target.addEventListener('focus', (event) => showItemTooltip(item, event))
  target.addEventListener('blur', hideItemTooltip)
}

function showItemTooltip(item, event) {
  const layer = event.currentTarget?.closest('dialog') || document.body
  if (el['item-tooltip'].parentElement !== layer) layer.append(el['item-tooltip'])
  const lines = []
  const title = document.createElement('strong')
  title.textContent = itemTooltipName(item)
  lines.push(title)
  for (const enchant of item.enchants || []) {
    const detail = enchantmentDetail(enchant)
    const line = document.createElement('span')
    line.className = `enchant${detail.curse ? ' curse' : ''}`
    line.textContent = `${formatMinecraftName(enchant.name)} ${romanNumeral(enchant.level)}`
    const effect = document.createElement('span')
    effect.className = 'enchant-detail'
    effect.textContent = detail.description
    const level = document.createElement('span')
    level.className = 'enchant-level'
    level.textContent = detail.maximum ? `Level ${detail.level} of ${detail.maximum}` : `Level ${detail.level}`
    lines.push(line, effect, level)
  }
  if (item.lore?.length) {
    const heading = document.createElement('span')
    heading.className = 'lore-heading'
    heading.textContent = 'Lore'
    lines.push(heading)
  }
  for (const [index, loreText] of (item.lore || []).entries()) {
    const line = document.createElement('span')
    line.className = 'lore'
    const segments = item.loreSegments?.[index]
    if (Array.isArray(segments) && segments.length) appendLoreSegments(line, segments)
    else line.textContent = loreText
    lines.push(line)
  }
  if (item.durability) { const line = document.createElement('span'); line.textContent = `Durability: ${item.durability.remaining} / ${item.durability.maximum}`; lines.push(line) }
  const technical = document.createElement('span')
  technical.className = 'technical'
  technical.textContent = `minecraft:${item.name} · ×${item.count}`
  lines.push(technical)
  el['item-tooltip'].replaceChildren(...lines)
  el['item-tooltip'].hidden = false
  positionItemTooltip(event)
}

function positionItemTooltip(event) {
  if (el['item-tooltip'].hidden) return
  const x = Number(event.clientX) || event.currentTarget?.getBoundingClientRect().right || 0
  const y = Number(event.clientY) || event.currentTarget?.getBoundingClientRect().top || 0
  const width = el['item-tooltip'].offsetWidth
  const height = el['item-tooltip'].offsetHeight
  const dialog = el['item-tooltip'].parentElement?.matches('dialog') ? el['item-tooltip'].parentElement.getBoundingClientRect() : null
  const bounds = dialog || { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  el['item-tooltip'].style.left = `${Math.max(bounds.left + 8, Math.min(x + 14, bounds.right - width - 8))}px`
  el['item-tooltip'].style.top = `${Math.max(bounds.top + 8, Math.min(y + 14, bounds.bottom - height - 8))}px`
}

function hideItemTooltip() { el['item-tooltip'].hidden = true }

function formatMinecraftName(value) { return String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) }

function romanNumeral(value) {
  const known = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
  return known[value] || String(value)
}

function enchantmentDetail(enchant) {
  const name = String(enchant?.name || '').replace(/^minecraft:/, '')
  const level = Math.max(1, Number(enchant?.level) || 1)
  const [maximum, description] = ENCHANTMENT_DETAILS[name] || [null, 'Enchanted item effect.']
  return {
    level,
    maximum,
    description: typeof description === 'function' ? description(level) : description,
    curse: name.includes('curse')
  }
}

function formatEffectNumber(value) { return Number.isInteger(value) ? String(value) : Number(value).toFixed(1) }

function appendLoreSegments(container, segments) {
  for (const segment of segments) {
    const part = document.createElement('span')
    part.textContent = String(segment.text || '')
    if (/^#[0-9a-f]{6}$/i.test(segment.color || '')) part.style.color = segment.color
    if (segment.bold) part.style.fontWeight = '700'
    if (segment.italic === false) part.style.fontStyle = 'normal'
    else if (segment.italic) part.style.fontStyle = 'italic'
    const decorations = [segment.underlined && 'underline', segment.strikethrough && 'line-through'].filter(Boolean)
    if (decorations.length) part.style.textDecoration = decorations.join(' ')
    container.append(part)
  }
}

function updateInventoryActions(canInteract = ['online', 'connected'].includes(getStatus(state.selectedId).status)) {
  const telemetry = state.telemetry.get(state.selectedId)
  const item = telemetry?.inventory?.find((entry) => entry.slot === state.selectedInventorySlot)
  const locked = item && isSelectedAccountSlotLocked(item.slot)
  el['drop-selected'].disabled = !canInteract || !item || locked
  el['drop-count-selected'].disabled = !canInteract || !item || locked
  el['deposit-selected'].disabled = !canInteract || !item || locked
  el['drop-selected'].textContent = 'Drop'
  el['drop-selected'].title = item ? locked ? `${item.displayName} is locked` : `Drop ${item.count} × ${item.displayName}` : 'Select a stack to drop'
  el['lock-selected'].disabled = !item
  el['lock-selected'].textContent = locked ? 'Unlock' : 'Lock'
  el['lock-selected'].title = item ? `${locked ? 'Unlock' : 'Lock'} ${item.displayName}` : 'Select a stack to lock'
  el['hold-selected'].disabled = !canInteract || !item
  el['equip-selected'].disabled = !canInteract || !item
}

async function moveInventoryItem(sourceSlot, destinationSlot) {
  if (sourceSlot === destinationSlot) { state.movingInventorySlot = null; renderTelemetry(); return }
  hideItemTooltip()
  try {
    const result = await api.moveInventorySlot(state.selectedId, sourceSlot, destinationSlot)
    const account = selectedAccount()
    if (account && result.account) Object.assign(account, result.account)
    state.selectedInventorySlot = result.targetSlot
    state.movingInventorySlot = null
    toast(`Moved item to slot ${result.targetSlot}.`)
  } catch (error) { toast(cleanError(error), 'error') }
  renderTelemetry()
}

async function holdSelectedItem() { await equipOrHoldSelected('hand') }

async function equipSelectedItem() { await equipOrHoldSelected(el['equip-destination'].value) }

async function equipOrHoldSelected(destination) {
  const slot = state.selectedInventorySlot
  if (slot == null) return
  hideItemTooltip()
  try {
    const result = await api.equipInventoryItem(state.selectedId, slot, destination)
    const account = selectedAccount()
    if (account && result.account) Object.assign(account, result.account)
    state.selectedInventorySlot = result.targetSlot
    state.movingInventorySlot = null
    toast(result.destination === 'hand' ? 'Selected item is now held.' : `Equipped to ${formatMinecraftName(result.destination)}.`)
  } catch (error) { toast(cleanError(error), 'error') }
  renderTelemetry()
}

async function toggleSelectedItemLock() {
  const account = selectedAccount()
  const slot = state.selectedInventorySlot
  if (!account || slot == null) return
  const locked = !isSelectedAccountSlotLocked(slot)
  el['lock-selected'].disabled = true
  try {
    const saved = await api.setItemLock(account.id, slot, locked)
    Object.assign(account, saved)
    toast(locked ? 'Item stack locked.' : 'Item stack unlocked.')
  } catch (error) { toast(cleanError(error), 'error') }
  renderTelemetry()
}

function isSelectedAccountSlotLocked(slot) {
  return (selectedAccount()?.lockedInventorySlots || []).includes(Number(slot))
}

function formatSlotType(item) {
  return item.slotType && item.slotType !== 'inventory' ? item.slotType : `slot ${item.slot}`
}

function formatContainerType(type) {
  return String(type || 'chest').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

async function dropSelectedStack() {
  const slot = state.selectedInventorySlot
  if (slot == null) return
  el['drop-selected'].disabled = true
  try {
    await api.dropStack(state.selectedId, slot)
    state.selectedInventorySlot = null
    toast('Selected stack dropped.')
  } catch (error) { toast(cleanError(error), 'error') }
  renderTelemetry()
}

async function dropSelectedCount() {
  const slot = state.selectedInventorySlot
  if (slot == null) return
  const count = Math.max(1, Math.min(Number(el['inventory-action-count'].value) || 1, 64))
  try { await api.dropItems(state.selectedId, slot, count); toast(`Dropped ${count} item${count === 1 ? '' : 's'}.`) }
  catch (error) { toast(cleanError(error), 'error') }
}

async function depositSelectedCount() {
  const slot = state.selectedInventorySlot
  if (slot == null) return
  const count = Math.max(1, Math.min(Number(el['inventory-action-count'].value) || 1, 64))
  try { await api.depositSlot(state.selectedId, slot, count); toast(`Deposited ${count} item${count === 1 ? '' : 's'}.`) }
  catch (error) { toast(cleanError(error), 'error') }
}

async function toggleAutoDeposit() {
  const account = selectedAccount()
  if (!account) return
  const enabled = el['auto-deposit-toggle'].checked
  el['auto-deposit-toggle'].disabled = true
  try {
    const saved = await api.setAutoDeposit(account.id, enabled)
    Object.assign(account, saved)
    toast(enabled ? 'Auto-deposit enabled.' : 'Auto-deposit disabled.')
  } catch (error) {
    el['auto-deposit-toggle'].checked = account.autoDepositToChest === true
    toast(cleanError(error), 'error')
  } finally { el['auto-deposit-toggle'].disabled = false }
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : Number(value || 0).toFixed(1)
}

function updateAutoDepositFields() {
  const mode = el['auto-deposit-mode'].value
  el['auto-deposit-interval-wrap'].hidden = !['interval', 'intervalOrFull'].includes(mode)
  el['auto-deposit-threshold-wrap'].hidden = !['inventoryFull', 'intervalOrFull'].includes(mode)
  el['auto-deposit-interval'].max = String(Math.floor(86400 / Number(el['auto-deposit-interval-unit'].value || 1)))
}

window.askShareLink = () => new Promise((resolve) => {
  const dialog = document.getElementById('share-link-dialog')
  const input = document.getElementById('share-link-input')
  input.value = ''
  dialog.addEventListener('close', () => resolve(dialog.returnValue === 'preview' ? input.value.trim() : ''), { once: true })
  dialog.showModal()
  input.focus()
})

const linkCategories = {
  server: ['Server, port and version', {host: 'host', port: 'port', version: 'version'}],
  deposit: ['Auto-deposit', {'auto-deposit-setting': 'autoDepositToChest', 'auto-deposit-range': 'autoDepositRange', 'auto-deposit-mode': 'autoDepositMode', 'auto-deposit-interval': 'autoDepositInterval', 'auto-deposit-full-threshold': 'autoDepositFullThreshold'}],
  antiAfk: ['Anti-AFK and chat', {'anti-afk': 'antiAfk', 'anti-afk-chat-enabled': 'antiAfkChatEnabled', 'anti-afk-chat-message': 'antiAfkChatMessage', 'anti-afk-chat-interval': 'antiAfkChatIntervalSec', 'anti-afk-jump': 'antiAfkJump', 'anti-afk-look': 'antiAfkLook', 'anti-afk-sneak': 'antiAfkSneak', 'anti-afk-swing': 'antiAfkSwing', 'anti-afk-walk': 'antiAfkWalk', 'anti-afk-min-delay': 'antiAfkMinDelay', 'anti-afk-max-delay': 'antiAfkMaxDelay', 'anti-afk-duration': 'antiAfkActionDuration', 'anti-afk-look-degrees': 'antiAfkLookDegrees', 'anti-afk-walk-distance': 'antiAfkWalkDistance', 'environmental-movement': 'environmentalMovement'}],
  macros: ['Macro assignment', {}], messages: ['Timed messages', {'join-message': 'joinMessage', 'server-change-message': 'serverChangeMessage', 'message-delay': 'messageDelay', 'server-change-retry-minutes': 'serverChangeRetryMinutes'}],
  notifications: ['Notifications', {'alert-disconnect': 'alerts', 'alert-errors': 'alerts', 'alert-health': 'alerts'}],
  reconnect: ['Reconnect policy', {'auto-reconnect': 'autoReconnect', 'auto-reconnect-delay': 'autoReconnectDelay', 'auto-reconnect-max': 'autoReconnectMaxAttempts', 'auto-reconnect-backoff': 'autoReconnectBackoffMultiplier', 'auto-reconnect-max-delay': 'autoReconnectMaxDelay', 'auto-reconnect-rate-limit-delay': 'autoReconnectRateLimitDelay', 'connect-timeout': 'connectTimeoutSeconds', 'reconnect-reset-delay': 'reconnectResetDelay'}],
  safety: ['Safety', {'safety-eat': 'autoEat', 'safety-food': 'autoEatThreshold', 'safety-totem': 'lowHealthTotem', 'safety-disconnect': 'lowHealthDisconnect', 'safety-health': 'lowHealthThreshold', 'safety-cooldown': 'lowHealthCooldownMinutes', 'safety-schedule': 'scheduleEnabled', 'safety-start': 'scheduleStart', 'safety-end': 'scheduleEnd', ...Object.fromEntries(Array.from({length: 7}, (_, day) => [`safety-day-${day}`, 'scheduleDays']))}]
}
let editingLink = null
function setupLinkEditor(account) {
  const select = document.getElementById('link-group-select')
  const name = document.getElementById('link-group-name')
  const box = document.getElementById('link-group-categories')
  editingLink = account?.linkGroup ? structuredClone(account.linkGroup) : null
  select.replaceChildren()
  for (const [value, label] of [['', 'No group / leave group'], ['new', 'Create a group'], ...Array.from(new Map(state.accounts.filter(a => a.linkGroup).map(a => [a.linkGroup.id, a.linkGroup.name])).entries())]) {
    const option = document.createElement('option'); option.value = value; option.textContent = state.settings.streamerMode && value && value !== 'new' ? 'Link group' : label; select.append(option)
  }
  select.value = editingLink?.id || ''
  name.type = state.settings.streamerMode ? 'password' : 'text'
  name.value = editingLink?.name || ''
  function draw() {
    document.querySelectorAll('.linked-field-badge').forEach(node => node.remove())
    box.replaceChildren()
    const selected = select.value
    if (!selected) return
    const peer = state.accounts.find(a => a.linkGroup?.id === selected)
    if (selected !== 'new' && editingLink?.id !== selected && peer) editingLink = structuredClone(peer.linkGroup), editingLink.excluded = []
    if (selected === 'new' && editingLink?.id !== 'new') editingLink = {id: 'new', name: '', categories: [], excluded: []}
    for (const [category, [label, inputs]] of Object.entries(linkCategories)) {
      const row = document.createElement('label'), check = document.createElement('input')
      check.type = 'checkbox'; check.checked = editingLink.categories.includes(category)
      row.append(check, document.createTextNode(' ' + label + ' ')); box.append(row)
      check.onchange = () => { editingLink.categories = check.checked ? [...editingLink.categories, category] : editingLink.categories.filter(x => x !== category); draw() }
      if (!check.checked) continue
      const extraFields = category === 'macros' ? ['automations', 'macroTargets'] : category === 'antiAfk' ? ['antiAfkInterval'] : []
      for (const field of extraFields) {
        if (editingLink.excluded.includes(field)) continue
        const badge = document.createElement('button'); badge.type = 'button'; badge.className = 'linked-field-badge'
        badge.textContent = `Linked ${field === 'macroTargets' ? 'macro targets' : field === 'automations' ? 'legacy automations' : 'anti-AFK interval'} · Unlink this field`
        badge.onclick = () => { editingLink.excluded.push(field); draw() }; row.after(badge)
      }
      for (const [id, field] of Object.entries(inputs)) {
        const input = document.getElementById(id); if (!input || editingLink.excluded.includes(field)) continue
        const badge = document.createElement('button'); badge.type = 'button'; badge.className = 'linked-field-badge'; badge.textContent = 'Linked · Unlink this field'
        badge.onclick = () => { editingLink.excluded.push(field); draw() }; input.parentElement.append(badge)
      }
    }
  }
  select.onchange = draw; draw()
}

function openAccountDialog(account, importing = false) {
  el['account-form'].reset()
  setupLinkEditor(account)
  for (const input of [el['profile-name'], el.label, el.username, el['proxy-username']]) input.type = state.settings.streamerMode ? 'password' : (input === el.username ? 'email' : 'text')
  el['form-error'].hidden = true
  el['account-id'].value = account?.id || ''
  el['identity-id'].value = account?.identityId || ''
  el['profile-name'].value = account?.profileName || account?.host || ''
  el.edition.value = account?.edition || 'java'
  el.label.value = account?.minecraftName || ''
  el.username.value = account?.username || ''
  el.host.value = account?.host || ''
  el.port.value = account?.port || 25565
  el.version.value = account?.version || ''
  el['mod-loader'].value = account?.modLoader || 'auto'
  el['mod-handshake'].value = account?.modHandshake || 'auto'
  el['client-brand'].value = account?.clientBrand || ''
  el['mod-list'].value = (account?.mods || []).map((mod) => `${mod.modid}@${mod.version}`).join('\n')
  el['mod-channels'].value = (account?.modChannels || []).join('\n')
  el['connect-on-startup'].checked = account?.connectOnStartup === true
  el['proxy-enabled'].checked = account?.proxy?.enabled === true
  el['proxy-mode'].value = account?.proxyMode || (account?.proxy?.enabled ? 'manual' : 'direct')
  el['proxy-type'].value = account?.proxy?.type || 'socks5'
  el['proxy-host'].value = account?.proxy?.host || ''
  el['proxy-port'].value = account?.proxy?.port || (account?.proxy?.type === 'http' ? 8080 : 1080)
  el['proxy-username'].value = account?.proxy?.username || ''
  el['proxy-password'].value = ''
  el['proxy-password'].placeholder = account?.proxy?.hasPassword ? 'Saved password unchanged' : 'Not saved yet'
  el['proxy-password-help'].textContent = account?.proxy?.hasPassword ? 'A password is saved with your operating system’s secure storage. Enter a new one only to replace it.' : 'Encrypted with your operating system’s secure storage when saved.'
  el['proxy-clear-password'].checked = false
  el['share-proxy-pool'].checked = account?.shareProxyToPool === true
  el['proxy-label'].value = account?.proxyLabel || ''
  el['proxy-max-sessions'].value = account?.proxyMaxSessions || 1
  el['alert-disconnect'].checked = account?.alerts?.disconnect !== false
  el['alert-errors'].checked = account?.alerts?.errors !== false
  el['alert-health'].value = account?.alerts?.healthBelow ?? 6
  syncProxyFields()
  syncEditionFields(false)
  syncModdedFields()
  el['anti-afk-chat-enabled'].checked = account?.antiAfkChatEnabled === true
  el['anti-afk-chat-message'].value = account?.antiAfkChatMessage ?? ''
  el['anti-afk-chat-interval'].value = account?.antiAfkChatIntervalSec ?? 300
  el['anti-afk'].checked = account?.antiAfk !== false
  const legacyAntiAfkDelay = account?.antiAfkInterval || 45
  el['anti-afk-min-delay'].value = account?.antiAfkMinDelay ?? legacyAntiAfkDelay
  el['anti-afk-max-delay'].value = account?.antiAfkMaxDelay ?? legacyAntiAfkDelay
  el['anti-afk-duration'].value = account?.antiAfkActionDuration ?? 0.25
  el['anti-afk-look-degrees'].value = account?.antiAfkLookDegrees ?? 12
  el['anti-afk-walk-distance'].value = account?.antiAfkWalkDistance ?? 0.5
  el['anti-afk-jump'].checked = account?.antiAfkJump !== false
  el['anti-afk-look'].checked = account?.antiAfkLook !== false
  el['anti-afk-sneak'].checked = account?.antiAfkSneak === true
  el['anti-afk-swing'].checked = account?.antiAfkSwing === true
  el['anti-afk-walk'].checked = account?.antiAfkWalk === true
  el['environmental-movement'].checked = account?.environmentalMovement !== false
  el['safety-armor'].checked = account?.autoArmor === true
  el['safety-armor-threshold'].value = account?.autoArmorThreshold ?? 5
  el['safety-ominous'].checked = account?.autoOminousBottle === true
  el['safety-ominous-level'].value = account?.autoOminousOrder ?? (account?.autoOminousAmplifier == null || Number(account.autoOminousAmplifier) >= 4 ? 'highest' : 'lowest')
  el['safety-ominous-cooldown'].value = account?.autoOminousCooldown ?? 0
  el['safety-apple'].checked = account?.autoGoldenApple === true
  el['safety-apple-health'].value = account?.autoGoldenAppleHealth ?? 10
  el['safety-apple-preference'].value = account?.autoGoldenApplePreference ?? 'normal'
  el['safety-eat'].checked = account?.autoEat === true
  el['safety-food'].value = account?.autoEatThreshold ?? 14
  el['safety-food-priority'].value = account?.autoEatPriority ?? 'hotbar'
  el['safety-food-golden'].checked = account?.autoEatAllowGoldenApples === true
  el['safety-auto-totem'].checked = account?.autoTotem === true
  el['safety-totem'].checked = account?.lowHealthTotem === true
  el['safety-disconnect'].checked = account?.lowHealthDisconnect === true
  el['safety-health'].value = account?.lowHealthThreshold ?? 6
  el['safety-armor-disconnect'].checked = account?.armorDisconnect === true
  el['safety-armor-disconnect-threshold'].value = account?.armorDisconnectThreshold ?? 5
  el['safety-totem-disconnect'].checked = account?.totemDisconnect === true
  el['safety-disconnect-notify'].checked = account?.safetyDisconnectNotify === true
  el['safety-cooldown'].value = account?.lowHealthCooldownMinutes ?? 10
  el['safety-schedule'].checked = account?.scheduleEnabled === true
  el['safety-start'].value = account?.scheduleStart ?? '00:00'
  el['safety-end'].value = account?.scheduleEnd ?? '00:00'
  for (let day = 0; day < 7; day++) el[`safety-day-${day}`].checked = (account?.scheduleDays ?? [0, 1, 2, 3, 4, 5, 6]).includes(day)
  el['auto-reconnect'].checked = account?.autoReconnect !== false
  el['auto-reconnect-delay'].value = account?.autoReconnectDelay || 5
  el['auto-reconnect-backoff'].value = account?.autoReconnectBackoffMultiplier ?? 2
  el['auto-reconnect-max-delay'].value = account?.autoReconnectMaxDelay ?? 300
  el['auto-reconnect-rate-limit-delay'].value = account?.autoReconnectRateLimitDelay ?? 30
  el['auto-reconnect-max'].value = account?.autoReconnectMaxAttempts ?? 0
  el['connect-timeout'].value = account?.connectTimeoutSeconds ?? 60
  el['reconnect-reset-delay'].value = account?.reconnectResetDelay ?? 60
  for (const axis of ['x', 'y', 'z']) el['bedrock-deposit-' + axis].value = account?.bedrockDepositTarget?.[axis] ?? ''
  el['auto-deposit-setting'].checked = account?.autoDepositToChest === true
  el['auto-deposit-range'].value = account?.autoDepositRange ?? 5
  el['auto-deposit-mode'].value = account?.autoDepositMode || 'immediate'
  const depositInterval = Number(account?.autoDepositInterval) || 300
  const intervalUnit = depositInterval % 3600 === 0 ? 3600 : depositInterval % 60 === 0 ? 60 : 1
  el['auto-deposit-interval-unit'].value = String(intervalUnit)
  el['auto-deposit-interval'].value = depositInterval / intervalUnit
  el['auto-deposit-full-threshold'].value = account?.autoDepositFullThreshold ?? 0
  updateAutoDepositFields()
  el['join-message'].value = account?.joinMessage || ''
  el['server-change-message'].value = account?.serverChangeMessage || ''
  el['message-delay'].value = account?.messageDelay ?? 6
  el['server-change-retry-minutes'].value = account?.serverChangeRetryMinutes ?? 30
  el['dialog-title'].textContent = importing ? 'Preview shared profile — enter your account to save' : account ? 'Edit account' : 'Add account'
  el['delete-account'].hidden = !account || importing
  el['share-profile'].hidden = !account || importing
  el['duplicate-profile'].hidden = !account || importing
  el['account-dialog'].showModal()
  setTimeout(() => (account ? el.host : el.username).focus(), 0)
}

async function saveAccount(event) {
  event.preventDefault()
  const existing = state.accounts.find((account) => account.id === el['account-id'].value)
  const input = {
    linkGroup: document.getElementById('link-group-select').value ? {...editingLink, id: editingLink.id === 'new' ? crypto.randomUUID() : editingLink.id, name: document.getElementById('link-group-name').value.trim() || editingLink.name || 'Link group'} : null,
    id: el['account-id'].value || undefined,
    identityId: el['identity-id'].value || undefined,
    profileName: el['profile-name'].value,
    edition: el.edition.value,
    label: el.label.value,
    username: el.username.value,
    host: el.host.value,
    port: Number(el.port.value),
    version: el.version.value,
    modLoader: el['mod-loader'].value,
    modHandshake: el['mod-handshake'].value,
    clientBrand: el['client-brand'].value,
    modList: el['mod-list'].value,
    modChannels: el['mod-channels'].value,
    connectOnStartup: el['connect-on-startup'].checked,
    proxy: {
      enabled: el['proxy-enabled'].checked,
      type: el['proxy-type'].value,
      host: el['proxy-host'].value,
      port: Number(el['proxy-port'].value),
      username: el['proxy-username'].value,
      password: el['proxy-password'].value,
      clearPassword: el['proxy-clear-password'].checked
    },
    proxyMode: el['proxy-mode'].value,
    shareProxyToPool: el['share-proxy-pool'].checked,
    proxyLabel: el['proxy-label'].value,
    proxyMaxSessions: Number(el['proxy-max-sessions'].value),
    alerts: {
      disconnect: el['alert-disconnect'].checked,
      errors: el['alert-errors'].checked,
      healthBelow: Number(el['alert-health'].value)
    },
    automations: existing?.automations || [],
    minecraftName: existing?.minecraftName || '',
    minecraftUuid: existing?.minecraftUuid || '',
    skinUrl: existing?.skinUrl || '',
    antiAfk: el['anti-afk'].checked,
    antiAfkChatEnabled: el['anti-afk-chat-enabled'].checked,
    antiAfkChatMessage: el['anti-afk-chat-message'].value,
    antiAfkChatIntervalSec: Number(el['anti-afk-chat-interval'].value),
    antiAfkMinDelay: Number(el['anti-afk-min-delay'].value),
    antiAfkMaxDelay: Number(el['anti-afk-max-delay'].value),
    antiAfkActionDuration: Number(el['anti-afk-duration'].value),
    antiAfkLookDegrees: Number(el['anti-afk-look-degrees'].value),
    antiAfkWalkDistance: Number(el['anti-afk-walk-distance'].value),
    antiAfkJump: el['anti-afk-jump'].checked,
    antiAfkLook: el['anti-afk-look'].checked,
    antiAfkSneak: el['anti-afk-sneak'].checked,
    antiAfkSwing: el['anti-afk-swing'].checked,
    antiAfkWalk: el['anti-afk-walk'].checked,
    environmentalMovement: el['environmental-movement'].checked,
    autoArmor: el['safety-armor'].checked,
    autoArmorThreshold: Number(el['safety-armor-threshold'].value),
    autoOminousBottle: el['safety-ominous'].checked,
    autoOminousOrder: el['safety-ominous-level'].value,
    autoOminousCooldown: Number(el['safety-ominous-cooldown'].value),
    autoGoldenApple: el['safety-apple'].checked,
    autoGoldenAppleHealth: Number(el['safety-apple-health'].value),
    autoGoldenApplePreference: el['safety-apple-preference'].value,
    autoEat: el['safety-eat'].checked,
    autoEatThreshold: Number(el['safety-food'].value),
    autoEatPriority: el['safety-food-priority'].value,
    autoEatAllowGoldenApples: el['safety-food-golden'].checked,
    autoTotem: el['safety-auto-totem'].checked,
    lowHealthTotem: el['safety-totem'].checked,
    lowHealthDisconnect: el['safety-disconnect'].checked,
    lowHealthThreshold: Number(el['safety-health'].value),
    armorDisconnect: el['safety-armor-disconnect'].checked,
    armorDisconnectThreshold: Number(el['safety-armor-disconnect-threshold'].value),
    totemDisconnect: el['safety-totem-disconnect'].checked,
    safetyDisconnectNotify: el['safety-disconnect-notify'].checked,
    lowHealthCooldownMinutes: Number(el['safety-cooldown'].value),
    scheduleEnabled: el['safety-schedule'].checked,
    scheduleStart: el['safety-start'].value,
    scheduleEnd: el['safety-end'].value,
    scheduleDays: Array.from({ length: 7 }, (_, day) => day).filter(day => el[`safety-day-${day}`].checked),
    autoReconnect: el['auto-reconnect'].checked,
    autoReconnectDelay: Number(el['auto-reconnect-delay'].value),
    autoReconnectBackoffMultiplier: Number(el['auto-reconnect-backoff'].value),
    autoReconnectMaxDelay: Number(el['auto-reconnect-max-delay'].value),
    autoReconnectRateLimitDelay: Number(el['auto-reconnect-rate-limit-delay'].value),
    autoReconnectMaxAttempts: Number(el['auto-reconnect-max'].value),
    connectTimeoutSeconds: Number(el['connect-timeout'].value),
    reconnectResetDelay: Number(el['reconnect-reset-delay'].value),
    bedrockDepositTarget: ['x', 'y', 'z'].every(axis => el['bedrock-deposit-' + axis].value !== '') ? Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, Number(el['bedrock-deposit-' + axis].value)])) : null,
    autoDepositToChest: el['auto-deposit-setting'].checked,
    autoDepositRange: Number(el['auto-deposit-range'].value),
    autoDepositMode: el['auto-deposit-mode'].value,
    autoDepositInterval: Number(el['auto-deposit-interval'].value) * Number(el['auto-deposit-interval-unit'].value),
    autoDepositFullThreshold: Number(el['auto-deposit-full-threshold'].value),
    joinMessage: el['join-message'].value,
    serverChangeMessage: el['server-change-message'].value,
    messageDelay: Number(el['message-delay'].value),
    serverChangeRetryMinutes: Number(el['server-change-retry-minutes'].value)
  }
  try {
    const saved = await api.saveAccount(input)
    state.accounts = await api.listAccounts()
    state.selectedId = saved.id
    state.selectedInventorySlot = null
    el['account-dialog'].close()
    render()
    toast('Account saved.')
  } catch (error) {
    el['form-error'].textContent = cleanError(error)
    el['form-error'].hidden = false
  }
}

async function deleteAccount() {
  const id = el['account-id'].value
  if (!id || !confirm('Delete this account profile? Microsoft tokens for it remain on this computer.')) return
  await api.deleteAccount(id)
  state.accounts = state.accounts.filter((account) => account.id !== id)
  state.statuses.delete(id)
  state.logs.delete(id)
  state.telemetry.delete(id)
  state.selectedId = state.accounts[0]?.id || null
  state.selectedInventorySlot = null
  el['account-dialog'].close()
  render()
  toast('Account deleted.')
}

async function duplicateProfile() {
  const id = el['account-id'].value
  if (!id) return
  try {
    const copy = await api.duplicateProfile(id)
    state.accounts.push(copy)
    state.selectedId = copy.id
    el['account-dialog'].close()
    render()
    openAccountDialog(copy)
    toast('Server profile duplicated. Authentication identity is shared.')
  } catch (error) { toast(cleanError(error), 'error') }
}

async function toggleConnection() {
  const account = selectedAccount()
  if (!account) return
  const status = getStatus(account.id).status
  await run(() => ['online', 'connecting', 'connected', 'reconnecting'].includes(status) ? api.disconnect(account.id) : api.connect(account.id))
}

async function sendChat(event) {
  event.preventDefault()
  const message = el['chat-message'].value.trim()
  if (!message) return
  closeChatSuggestions()
  await sendChatMessage(message)
}

function scheduleChatCompletion() {
  clearTimeout(chatCompletionTimer)
  chatCompletionTimer = setTimeout(requestChatSuggestions, 140)
}

async function requestChatSuggestions() {
  const text = el['chat-message'].value
  const status = getStatus(state.selectedId).status
  if (!text || !['online', 'connected'].includes(status)) return closeChatSuggestions()
  const request = ++state.chatCompletionRequest
  try {
    const suggestions = await api.completeChat(state.selectedId, text)
    if (request !== state.chatCompletionRequest || text !== el['chat-message'].value) return
    state.chatSuggestions = Array.isArray(suggestions) ? suggestions.slice(0, 40) : []
    state.chatSuggestionIndex = 0
    renderChatSuggestions()
  } catch { closeChatSuggestions() }
}

function renderChatSuggestions() {
  const suggestions = state.chatSuggestions
  el['chat-suggestions'].hidden = suggestions.length === 0
  el['chat-message'].setAttribute('aria-expanded', String(suggestions.length > 0))
  el['chat-suggestions'].replaceChildren(...suggestions.map((suggestion, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `chat-suggestion${index === state.chatSuggestionIndex ? ' selected' : ''}`
    button.role = 'option'
    button.setAttribute('aria-selected', String(index === state.chatSuggestionIndex))
    const label = document.createElement('span')
    label.textContent = maskText(suggestion.label || suggestion.value)
    const detail = document.createElement('small')
    detail.textContent = maskText(suggestion.tooltip || suggestion.source || '')
    button.append(label, detail)
    button.addEventListener('pointerdown', (event) => event.preventDefault())
    button.addEventListener('click', () => applyChatSuggestion(index))
    return button
  }))
}

function closeChatSuggestions() {
  state.chatCompletionRequest += 1
  state.chatSuggestions = []
  state.chatSuggestionIndex = 0
  el['chat-suggestions'].hidden = true
  el['chat-suggestions'].replaceChildren()
  el['chat-message'].setAttribute('aria-expanded', 'false')
}

function applyChatSuggestion(index = state.chatSuggestionIndex) {
  const suggestion = state.chatSuggestions[index]
  if (!suggestion) return
  el['chat-message'].value = suggestion.value
  closeChatSuggestions()
  el['chat-message'].focus()
  el['chat-message'].setSelectionRange(el['chat-message'].value.length, el['chat-message'].value.length)
}

function handleChatKeyDown(event) {
  if (state.chatSuggestions.length) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      state.chatSuggestionIndex = (state.chatSuggestionIndex + delta + state.chatSuggestions.length) % state.chatSuggestions.length
      renderChatSuggestions()
      return
    }
    if (event.key === 'Tab' || event.key === 'Enter') {
      event.preventDefault()
      applyChatSuggestion()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closeChatSuggestions()
      return
    }
  }
  if (event.key === 'Tab') {
    event.preventDefault()
    void requestChatSuggestions()
    return
  }
  navigateChatHistory(event)
}

function bindManualMovement() {
  document.querySelectorAll('[data-control]').forEach((button) => {
    button.addEventListener('pointerdown', (event) => {
      if (button.disabled || event.button !== 0) return
      event.preventDefault()
      button.setPointerCapture?.(event.pointerId)
      pressManualInput(`pointer:${event.pointerId}:${button.dataset.control}`, button.dataset.control, button)
    })
    const release = (event) => releaseManualInput(`pointer:${event.pointerId}:${button.dataset.control}`)
    button.addEventListener('pointerup', release)
    button.addEventListener('pointercancel', release)
  })
  document.addEventListener('keydown', (event) => {
    const control = KEY_CONTROLS[event.code]
    if (!control || event.repeat || shouldIgnoreMovementKey(event.target, event.code)) return
    event.preventDefault()
    const accountId = el['pov-dialog'].open ? (event.target?.dataset?.accountId || povFocusId) : state.selectedId
    pressManualInput(`key:${event.code}`, control, document.querySelector(`[data-control="${control}"]`), accountId)
  })
  document.addEventListener('keyup', (event) => {
    if (!KEY_CONTROLS[event.code]) return
    releaseManualInput(`key:${event.code}`)
  })
  window.addEventListener('blur', () => { releaseAllManualInputs(); releasePovActions() })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { releaseAllManualInputs(); releasePovActions(); stopPovPolling(); stopPovAnimation() }
    else if (el['pov-dialog'].open && !povPaused) { startPovPolling(); startPovAnimation() }
  })
  document.addEventListener('keydown', handlePovKey)
  document.addEventListener('mouseup', releasePovMouse)
}

function shouldIgnoreMovementKey(target, code) {
  if (!state.selectedId) return true
  const openDialog = document.querySelector('dialog[open]')
  if (openDialog && openDialog !== el['pov-dialog']) return true
  if (openDialog === el['pov-dialog'] && (povPaused || (!povFocusId && !target?.closest?.('#pov-grid canvas')))) return true
  if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return true
  return code === 'Space' && Boolean(target?.closest?.('button, a'))
}

function pressManualInput(source, control, button, accountId = state.selectedId) {
  if (activeManualInputs.has(source) || !accountId || getStatus(accountId).status !== 'online') return
  const input = { accountId, control, button }
  activeManualInputs.set(source, input)
  button?.classList.add('pressed')
  if ([...activeManualInputs.values()].filter((item) => item.accountId === input.accountId && item.control === control).length > 1) return
  api.setControlState(input.accountId, control, true).then(() => {
    if (control === 'sneak' && activeManualInputs.has(source)) showPovStatus('Sneaking', input.accountId)
  }).catch((error) => {
    activeManualInputs.delete(source)
    button?.classList.remove('pressed')
    showPovStatus(cleanError(error), input.accountId)
    toast(cleanError(error), 'error')
  })
}

function releaseManualInput(source) {
  const input = activeManualInputs.get(source)
  if (!input) return
  activeManualInputs.delete(source)
  input.button?.classList.remove('pressed')
  const stillHeld = [...activeManualInputs.values()].some((item) => item.accountId === input.accountId && item.control === input.control)
  if (!stillHeld) api.setControlState(input.accountId, input.control, false).catch(() => {})
}

function releaseAllManualInputs(accountId = null) {
  const sources = [...activeManualInputs.entries()]
    .filter(([, input]) => !accountId || input.accountId === accountId)
    .map(([source]) => source)
  for (const source of sources) releaseManualInput(source)
}

async function sendChatMessage(message) {
  const text = String(message || '').trim().slice(0, 256)
  if (!text || !state.selectedId) return
  const accountId = state.selectedId
  try {
    await api.sendChat(accountId, text)
    state.chatHistory.add(accountId, text)
    el['chat-message'].value = ''
    closeChatSuggestions()
  } catch (error) { toast(cleanError(error), 'error') }
}

function navigateChatHistory(event) {
  if (!['ArrowUp', 'ArrowDown'].includes(event.key) || !state.selectedId) return
  event.preventDefault()
  el['chat-message'].value = state.chatHistory.navigate(state.selectedId, event.key === 'ArrowUp' ? 'up' : 'down', el['chat-message'].value)
  el['chat-message'].setSelectionRange(el['chat-message'].value.length, el['chat-message'].value.length)
}

function renderMacroPad(canInteract = ['online', 'connected'].includes(getStatus(state.selectedId).status)) {
  const macros = state.settings.macros || []
  if (!macros.length) {
    const empty = document.createElement('span')
    empty.className = 'macro-empty'
    empty.textContent = 'No macros yet. Choose Edit to add one.'
    el['macro-pad'].replaceChildren(empty)
    return
  }
  el['macro-pad'].replaceChildren(...macros.map((macro) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'macro-button'
    button.textContent = macro.label
    button.title = macro.message
    button.disabled = !canInteract
    button.addEventListener('click', () => sendChatMessage(macro.message))
    return button
  }))
}

function openMacroEditor() {
  el['macro-rows'].replaceChildren()
  for (const macro of state.settings.macros || []) addMacroRow(macro)
  el['macro-menu'].hidePopover?.()
  if (!state.settings.macros?.length) addMacroRow()
  if (!el['macro-dialog'].open) el['macro-dialog'].showModal()
  el['macro-rows'].querySelector('input')?.focus()
}

function closeMacroEditor() {
  if (el['macro-dialog'].open) el['macro-dialog'].close()
}

function addMacroRow(macro = {}) {
  const row = document.createElement('div')
  row.className = 'macro-row'
  const label = document.createElement('input')
  label.className = 'macro-label-input'
  label.maxLength = 40
  label.placeholder = 'Button label'
  label.setAttribute('aria-label', 'Macro button label')
  label.value = macro.label || ''
  const message = document.createElement('input')
  message.className = 'macro-message-input'
  message.maxLength = 256
  message.placeholder = 'Message or /command'
  message.setAttribute('aria-label', 'Macro message or command')
  message.value = macro.message || ''
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'icon-button macro-remove'
  remove.textContent = '×'
  remove.setAttribute('aria-label', 'Delete macro')
  remove.addEventListener('click', () => row.remove())
  row.append(label, message, remove)
  el['macro-rows'].append(row)
  message.focus()
}

async function saveMacros() {
  const macros = [...el['macro-rows'].querySelectorAll('.macro-row')].map((row) => ({
    label: row.querySelector('.macro-label-input').value,
    message: row.querySelector('.macro-message-input').value
  })).filter((macro) => macro.message.trim())
  try {
    state.settings = await api.saveSettings({ ...state.settings, macros })
    closeMacroEditor()
    renderMacroPad()
    toast('Macro pad saved.')
  } catch (error) { toast(cleanError(error), 'error') }
}

function handleBotEvent({ type, id, payload }) {
  if (type === 'status') {
    state.statuses.set(id, payload)
    if (!['online', 'connected'].includes(payload.status)) {
      releaseAllManualInputs(id)
      releasePovActions(null, id)
      povSnapshots.delete(id); povDisplaySnapshots.delete(id)
      state.serverWindows.delete(id)
    }
    renderAccountList()
    if (id === state.selectedId) renderStatus(payload)
  }
  if (type === 'log') {
    const logs = state.logs.get(id) || []
    state.logs.set(id, [...logs.slice(-499), payload])
    if (id === state.selectedId) renderConsole()
  }
  if (type === 'storage-warning') {
    // Main already rate-limits these (one per error code per minute).
    const code = String(payload?.code || 'unknown').slice(0, 24)
    const message = `${String(payload?.message || 'Event history could not be saved.').slice(0, 120)} (${code}) Check free disk space and folder permissions.`
    toast(message, 'error')
    const logs = state.logs.get(id) || []
    state.logs.set(id, [...logs.slice(-499), { kind: 'error', message, at: Number(payload?.at) || Date.now() }])
    if (id === state.selectedId) renderConsole()
  }
  if (type === 'telemetry') {
    state.telemetry.set(id, payload)
    updateAccountVitals(id)
    if (id === state.selectedId) renderTelemetry()
  }
  if (type === 'window') {
    if (payload.open) state.serverWindows.set(id, payload)
    else state.serverWindows.delete(id)
    if (id === state.selectedId) renderServerWindow()
  }
  if (type === 'version') {
    state.resolvedVersions.set(id, payload.version)
    const account = state.accounts.find((item) => item.id === id)
    if (account) account.lastSuccessfulVersion = payload.version
    if (id === state.selectedId) {
      setDetailValue('detail-version', account?.version || `${payload.version} (auto)`)
      el['header-version'].textContent = el['detail-version'].textContent
    }
  }
  if (type === 'identity') {
    const account = state.accounts.find((item) => item.id === id)
    if (account) {
      if (/^[A-Za-z0-9_]{1,16}$/.test(payload.username || '')) {
        account.minecraftName = payload.username
        account.label = payload.username
      }
      if (payload.uuid) account.minecraftUuid = payload.uuid
      if (validSkinUrl(payload.skinUrl)) account.skinUrl = payload.skinUrl
      renderAccountList()
      if (id === state.selectedId) {
        el['account-title'].textContent = displayAccount(account)
        setDetailValue('detail-username', state.settings.streamerMode ? displayAccount(account) : account.username)
      }
    }
  }
  if (type === 'login-code') {
    state.login = {
      accountId: id,
      code: payload.code,
      url: payload.verificationUri || 'https://microsoft.com/link'
    }
    el['login-code'].textContent = payload.code || 'See console'
    if (!el['login-dialog'].open) el['login-dialog'].showModal()
  }
  if (type === 'macro') {
    const logs = state.logs.get(id) || []
    state.logs.set(id, [...logs.slice(-499), { kind: payload.status === 'failed' ? 'error' : 'system', message: `Automation ${payload.name || payload.macroId}: ${payload.status}${payload.error ? ` — ${payload.error}` : ''}`, at: payload.at }])
    if (id === state.selectedId) {
      renderConsole()
      if (payload.status === 'failed') toast(`Automation failed: ${payload.error}`, 'error')
    }
  }
}

function formatServerWindowTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return 'Server menu'
  const cleaned = rawTitle
    .replace(/[\uE000-\uF8FF\uFFF0-\uFFFF]/gu, '')
    .replace(/[\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu, '')
    .replace(/§[0-9a-fk-or]/gi, '')
    .trim()
  return cleaned.length > 0 ? cleaned : 'Server menu'
}

function renderServerWindow() {
  const menu = state.serverWindows.get(state.selectedId)
  if (!menu) {
    if (el['server-window-dialog'].open) el['server-window-dialog'].close()
    return
  }
  const stage = el['server-window-stage']
  const grid = el['server-window-grid']
  const help = el['server-window-dialog'].querySelector('.server-window-help')
  if (menu.kind === 'form') {
    stage.classList.add('is-bedrock-form')
    grid.classList.add('bedrock-form-grid')
    void renderServerWindowArt(null, 0)
    renderBedrockFormWindow(menu, grid, help)
    if (!el['server-window-dialog'].open) el['server-window-dialog'].showModal()
    return
  }
  stage.classList.remove('is-bedrock-form')
  grid.classList.remove('bedrock-form-grid')
  if (help) help.textContent = 'Select an item to left-click that slot. The server controls what each item does.'
  el['server-window-title'].textContent = formatServerWindowTitle(menu.title)
  const slots = new Map((menu.slots || []).map((item) => [item.slot, item]))
  const highestSlot = Math.max(-1, ...slots.keys()) + 1
  const size = Math.max(highestSlot, Math.min(Number(menu.size) || 0, 256))
  void renderServerWindowArt(menu.resourceTitle, size)
  el['server-window-grid'].replaceChildren(...Array.from({ length: size }, (_, slotNumber) => {
    const item = slots.get(slotNumber)
    if (!item) {
      const empty = document.createElement('span')
      empty.className = 'minecraft-slot empty server-window-empty'
      empty.setAttribute('aria-hidden', 'true')
      return empty
    }
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'minecraft-slot server-window-slot'
    if (item.resourceModel) button.dataset.resourceModel = item.resourceModel
    button.setAttribute('aria-label', `${itemTooltipName(item)}, server slot ${item.slot}`)
    if (!/pixiestudios_air$/i.test(item.resourceModel || '')) button.append(createSlotContents(item))
    bindItemTooltip(button, item)
    button.addEventListener('click', () => run(() => api.clickWindowSlot(state.selectedId, item.slot)))
    return button
  }))
  if (!el['server-window-dialog'].open) el['server-window-dialog'].showModal()
}

let serverArtGeneration = 0
const resourceImageCache = new Map()

async function renderServerWindowArt(resourceTitle, menuSize = 0) {
  const generation = ++serverArtGeneration
  const canvas = el['server-window-art']
  const stage = el['server-window-stage']
  const glyphs = Array.isArray(resourceTitle?.glyphs) ? resourceTitle.glyphs.slice(0, 160) : []
  if (!glyphs.some((glyph) => glyph.image)) {
    canvas.hidden = true
    stage.classList.remove('has-resource-art')
    stage.classList.remove('has-container-art')
    stage.style.removeProperty('--resource-art-width')
    stage.style.removeProperty('--resource-art-height')
    return
  }
  const drawable = []
  let cursor = 0
  let minX = 0
  let maxX = 1
  let baseline = 0
  let belowBaseline = 0
  for (const glyph of glyphs) {
    const height = Math.max(1, Math.min(Number(glyph.renderHeight) || 8, 512))
    const ascent = Math.max(-512, Math.min(Number(glyph.ascent) || height, 512))
    const sourceWidth = Math.max(1, Number(glyph.sourceWidth) || 1)
    const sourceHeight = Math.max(1, Number(glyph.sourceHeight) || 1)
    const width = Math.max(1, Math.round(sourceWidth * (height / sourceHeight)))
    if (glyph.image) drawable.push({ glyph, x: cursor, width, height, ascent })
    minX = Math.min(minX, cursor)
    maxX = Math.max(maxX, cursor + width)
    baseline = Math.max(baseline, ascent)
    belowBaseline = Math.max(belowBaseline, height - ascent)
    cursor += Number.isFinite(Number(glyph.advance)) ? Number(glyph.advance) : width
  }
  const width = Math.max(1, Math.min(Math.ceil(maxX - minX), 2048))
  const height = Math.max(1, Math.min(Math.ceil(baseline + belowBaseline), 1024))
  const images = await Promise.all(drawable.map(({ glyph }) => loadResourceImage(glyph.image)))
  if (generation !== serverArtGeneration) return
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  context.clearRect(0, 0, width, height)
  context.imageSmoothingEnabled = false
  drawable.forEach(({ glyph, x, width: drawWidth, height: drawHeight, ascent }, index) => {
    const image = images[index]
    if (!image) return
    context.drawImage(image, Number(glyph.sourceX) || 0, Number(glyph.sourceY) || 0, Number(glyph.sourceWidth) || image.width, Number(glyph.sourceHeight) || image.height, Math.round(x - minX), Math.round(baseline - ascent), drawWidth, drawHeight)
  })
  const bounds = opaqueCanvasBounds(context, width, height)
  const artWidth = bounds?.width || width
  const artHeight = bounds?.height || height
  if (bounds && (bounds.x || bounds.y || bounds.width !== width || bounds.height !== height)) {
    const pixels = context.getImageData(bounds.x, bounds.y, bounds.width, bounds.height)
    canvas.width = bounds.width
    canvas.height = bounds.height
    const croppedContext = canvas.getContext('2d')
    croppedContext.imageSmoothingEnabled = false
    croppedContext.putImageData(pixels, 0, 0)
  }
  canvas.hidden = false
  stage.classList.add('has-resource-art')
  const containerArt = Number(menuSize) >= 9 && artWidth >= 100 && artHeight >= 100
  stage.classList.toggle('has-container-art', containerArt)
  if (containerArt) {
    stage.style.setProperty('--resource-art-width', `${artWidth * 2}px`)
    stage.style.setProperty('--resource-art-height', `${artHeight * 2}px`)
    canvas.style.width = `${artWidth * 2}px`
    canvas.style.height = `${artHeight * 2}px`
  } else {
    stage.style.removeProperty('--resource-art-width')
    stage.style.removeProperty('--resource-art-height')
    canvas.style.removeProperty('width')
    canvas.style.removeProperty('height')
  }
}

function opaqueCanvasBounds(context, width, height) {
  let pixels
  try { pixels = context.getImageData(0, 0, width, height).data } catch { return null }
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[((y * width + x) * 4) + 3] === 0) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  return right >= left && bottom >= top ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null
}

function loadResourceImage(source) {
  if (!resourceImageCache.has(source)) resourceImageCache.set(source, new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = source
  }))
  return resourceImageCache.get(source)
}

function stripSectionCodes(text) {
  return String(text ?? '').replace(/§[0-9a-gk-or]/gi, '')
}

// Best-effort Bedrock form renderer (simple/modal/custom_form). Limits: maximum 64 elements/buttons,
// custom_form submits primitive values (null for labels, boolean for toggle, number for slider,
// option index for dropdown/step_slider, string <= 512 chars for input); images/icons on buttons are omitted.
function renderBedrockFormWindow(menu, container, help) {
  const accountId = state.selectedId
  const formId = String(menu.formId ?? '')
  const formType = String(menu.formType || 'form')
  el['server-window-title'].textContent = stripSectionCodes(menu.title) || 'Server form'
  if (help) {
    help.textContent = formType === 'custom_form'
      ? 'Best-effort custom form (up to 64 controls; labels send null, dropdowns send index).'
      : 'Choose an option or close to dismiss this Bedrock server form.'
  }
  const nodes = []
  const bodyText = typeof menu.content === 'string' ? stripSectionCodes(menu.content).trim() : ''
  if (bodyText) {
    const body = document.createElement('p')
    body.className = 'bedrock-form-body'
    body.textContent = bodyText
    nodes.push(body)
  }
  if (formType === 'custom_form') {
    const elements = (Array.isArray(menu.elements) ? menu.elements : []).slice(0, 64)
    const readers = []
    const fieldsWrap = document.createElement('div')
    fieldsWrap.className = 'bedrock-form-elements'
    for (const [idx, rawEl] of elements.entries()) {
      const item = rawEl && typeof rawEl === 'object' ? rawEl : { type: 'label', text: String(rawEl ?? '') }
      const elType = String(item.type || 'label')
      const labelText = stripSectionCodes(item.text || item.label || '')
      if (elType === 'label') {
        const p = document.createElement('p')
        p.className = 'bedrock-form-label'
        p.textContent = labelText
        fieldsWrap.append(p)
        readers.push(() => null)
        continue
      }
      const field = document.createElement('label')
      field.className = 'field bedrock-form-field'
      const span = document.createElement('span')
      span.textContent = labelText || `Field ${idx + 1}`
      field.append(span)
      if (elType === 'toggle') {
        const input = document.createElement('input')
        input.type = 'checkbox'
        input.className = 'bedrock-form-toggle'
        input.checked = Boolean(item.default)
        field.append(input)
        readers.push(() => Boolean(input.checked))
      } else if (elType === 'slider') {
        const min = Number.isFinite(Number(item.min)) ? Number(item.min) : 0
        const max = Number.isFinite(Number(item.max)) ? Number(item.max) : 100
        const step = Number.isFinite(Number(item.step)) && Number(item.step) > 0 ? Number(item.step) : 1
        const def = Number.isFinite(Number(item.default)) ? Number(item.default) : min
        const input = document.createElement('input')
        input.type = 'range'
        input.className = 'bedrock-form-slider'
        input.min = String(min)
        input.max = String(max)
        input.step = String(step)
        input.value = String(def)
        const out = document.createElement('small')
        out.textContent = String(input.value)
        input.addEventListener('input', () => { out.textContent = String(input.value) })
        field.append(input, out)
        readers.push(() => Number(input.value))
      } else if (elType === 'dropdown' || elType === 'step_slider') {
        const select = document.createElement('select')
        select.className = 'bedrock-form-dropdown'
        const opts = Array.isArray(item.options) ? item.options : Array.isArray(item.steps) ? item.steps : []
        const defIdx = Number.isInteger(Number(item.default)) ? Number(item.default) : 0
        opts.slice(0, 64).forEach((opt, optIdx) => {
          const option = document.createElement('option')
          option.value = String(optIdx)
          option.textContent = stripSectionCodes(typeof opt === 'object' && opt !== null ? (opt.text ?? '') : opt)
          if (optIdx === defIdx) option.selected = true
          select.append(option)
        })
        field.append(select)
        readers.push(() => Math.max(0, Number(select.value) || 0))
      } else {
        const input = document.createElement('input')
        input.type = 'text'
        input.className = 'bedrock-form-input'
        input.maxLength = 512
        input.placeholder = stripSectionCodes(item.placeholder || '')
        input.value = stripSectionCodes(item.default || '')
        field.append(input)
        readers.push(() => String(input.value || '').slice(0, 512))
      }
      fieldsWrap.append(field)
    }
    nodes.push(fieldsWrap)
    const actions = document.createElement('div')
    actions.className = 'bedrock-form-actions'
    const submitBtn = document.createElement('button')
    submitBtn.type = 'button'
    submitBtn.className = 'button primary bedrock-form-submit'
    submitBtn.textContent = 'Submit'
    submitBtn.addEventListener('click', () => void submitBedrockForm(accountId, formId, readers.map((fn) => fn())))
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'button secondary bedrock-form-close'
    closeBtn.textContent = 'Close'
    closeBtn.addEventListener('click', () => void submitBedrockForm(accountId, formId, null))
    actions.append(submitBtn, closeBtn)
    nodes.push(actions)
  } else {
    const rawButtons = Array.isArray(menu.buttons) && menu.buttons.length
      ? menu.buttons
      : formType === 'modal'
        ? [menu.button1 ?? 'Yes', menu.button2 ?? 'No']
        : []
    const buttonsWrap = document.createElement('div')
    buttonsWrap.className = 'bedrock-form-buttons'
    rawButtons.slice(0, 64).forEach((btn, index) => {
      const label = stripSectionCodes(typeof btn === 'object' && btn !== null ? (btn.text ?? '') : btn) || `Option ${index + 1}`
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'button primary bedrock-form-button'
      button.dataset.formButtonIndex = String(index)
      button.textContent = label
      button.addEventListener('click', () => void submitBedrockForm(accountId, formId, index))
      buttonsWrap.append(button)
    })
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'button secondary bedrock-form-close'
    closeBtn.textContent = 'Close'
    closeBtn.addEventListener('click', () => void submitBedrockForm(accountId, formId, null))
    buttonsWrap.append(closeBtn)
    nodes.push(buttonsWrap)
  }
  container.replaceChildren(...nodes)
}

async function submitBedrockForm(accountId, formId, response) {
  if (!accountId) return
  try {
    await api.respondForm(accountId, formId, response)
    const current = state.serverWindows.get(accountId)
    if (current?.kind === 'form' && String(current.formId) === String(formId)) {
      state.serverWindows.delete(accountId)
      if (accountId === state.selectedId) renderServerWindow()
    }
  } catch (error) {
    toast(cleanError(error), 'error')
  }
}

async function closeServerWindow() {
  const id = state.selectedId
  if (!id) return
  if (!id) return
  const current = state.serverWindows.get(id)
  if (current?.kind === 'form') {
    await submitBedrockForm(id, String(current.formId ?? ''), null)
    return
  }
  try { await api.closeServerWindow(id) }
  catch (error) { toast(cleanError(error), 'error') }
}

function showUpdate(release) {
  if (!release) return
  el['update-message'].textContent = `AFK Desk ${release.version} is available.`
  el['update-banner'].hidden = false
}

async function openSettingsDialog() {
  try {
    const settings = await api.getSettings()
    state.settings = settings
    el['start-with-windows'].checked = settings.startWithWindows === true
    el['run-in-background'].checked = settings.runInBackground === true
    el['notifications-enabled'].checked = settings.notificationsEnabled === true
    el['notify-attach-pov'].checked = settings.notifyAttachPov === true
    el['notify-attach-inventory'].checked = settings.notifyAttachInventory === true
    el['notify-pov-offscreen'].checked = settings.notifyPovOffscreen === true
    el['update-check-enabled'].checked = settings.updateCheckEnabled !== false
    el['streamer-mode'].checked = settings.streamerMode === true
    el['stagger-startup-connections'].checked = settings.staggerStartupConnections !== false
    el['use-launcher-pack-cache'].checked = settings.useLauncherPackCache !== false
    el['startup-connection-delay'].value = settings.startupConnectionDelay || 3
    el['ui-scale'].value = settings.uiScale || 100
    el['workspace-design'].value = settings.workspaceDesign || 'hybrid'
    el['color-theme'].value = settings.colorTheme || 'obsidian'
    el['pov-settings-refresh'].value = String(settings.povRefreshMs || 1500)
    el['pov-settings-fps'].value = String(settings.povFrameRate || 30)
    el['pov-settings-radius'].value = settings.povRadius || 6
    el['pov-settings-render-distance'].value = settings.povRenderDistance || 1
    el['pov-settings-columns'].value = settings.povColumns || 3
    el['pov-max-feeds'].value = settings.povMaxFeeds || 9
    el['pov-settings-view-mode'].value = settings.povViewMode || 'perspective'
    el['pov-show-hud'].checked = settings.povShowHud !== false
    el['wall-fps'].value = settings.wallFps ?? 1
    el['wall-max-live'].value = settings.wallMaxLive ?? 4
    el['ui-scale-value'].textContent = `${el['ui-scale'].value}%`
    syncStartupDelay()
    await notificationsPanel?.load()
    el['settings-dialog'].showModal()
  } catch (error) { toast(cleanError(error), 'error') }
}

async function saveSettings() {
  try {
    state.settings = await api.saveSettings({
      ...state.settings,
      startWithWindows: el['start-with-windows'].checked,
      runInBackground: el['run-in-background'].checked,
      notificationsEnabled: el['notifications-enabled'].checked,
      notifyAttachPov: el['notify-attach-pov'].checked,
      notifyAttachInventory: el['notify-attach-inventory'].checked,
      notifyPovOffscreen: el['notify-pov-offscreen'].checked,
      streamerMode: el['streamer-mode'].checked,
      updateCheckEnabled: el['update-check-enabled'].checked,
      staggerStartupConnections: el['stagger-startup-connections'].checked,
      useLauncherPackCache: el['use-launcher-pack-cache'].checked,
      startupConnectionDelay: Number(el['startup-connection-delay'].value),
      uiScale: Number(el['ui-scale'].value)
      ,workspaceDesign: el['workspace-design'].value
      ,colorTheme: el['color-theme'].value
      ,povRefreshMs: Number(el['pov-settings-refresh'].value)
      ,povFrameRate: Number(el['pov-settings-fps'].value)
      ,povRadius: Number(el['pov-settings-radius'].value)
      ,povRenderDistance: Number(el['pov-settings-render-distance'].value)
      ,povColumns: Number(el['pov-settings-columns'].value)
      ,povMaxFeeds: Number(el['pov-max-feeds'].value)
      ,povViewMode: el['pov-settings-view-mode'].value
      ,povShowHud: el['pov-show-hud'].checked
      ,wallFps: Number(el['wall-fps'].value)
      ,wallMaxLive: Number(el['wall-max-live'].value)
    })
    applyUiScale(state.settings.uiScale)
    applyVisualDesign(state.settings.workspaceDesign, state.settings.colorTheme)
    el['settings-dialog'].close()
    refreshStreamerDisplay()
    toast('Settings saved.')
  } catch (error) { toast(cleanError(error), 'error') }
}

function applyUiScale(value) {
  const scale = Math.max(50, Math.min(Number(value) || 100, 125))
  if (el['quick-scale-value']) el['quick-scale-value'].textContent = `${scale}%`
  if (el['quick-scale']) el['quick-scale'].value = scale
  if (el['quick-scale-number']) el['quick-scale-number'].value = scale
  api.setUiScale(scale)
  requestAnimationFrame(() => applyPanelLayout(state.settings))
}

function previewQuickScale(value) {
  const scale = Math.max(50, Math.min(Number(value) || 100, 125))
  state.settings.uiScale = scale
  el['ui-scale'].value = scale
  el['ui-scale-value'].textContent = `${scale}%`
  applyUiScale(scale)
}

function previewTypedScale(value) {
  const scale = Number(value)
  if (!Number.isFinite(scale) || scale < 50 || scale > 125) return
  previewQuickScale(scale)
}

async function saveQuickScale(value) {
  const scale = Math.max(50, Math.min(Number(value) || 100, 125))
  state.settings.uiScale = scale
  el['ui-scale'].value = scale
  el['ui-scale-value'].textContent = `${scale}%`
  applyUiScale(scale)
  el['display-menu'].hidePopover?.()
  try { state.settings = await api.saveSettings({ ...state.settings }) } catch (error) { toast(`Scale was not saved: ${cleanError(error)}`, 'error') }
}

function toggleSidebar() {
  const collapsed = document.querySelector('.app-shell').classList.toggle('sidebar-collapsed')
  el['toggle-sidebar'].textContent = collapsed ? '›' : '‹'
  el['toggle-sidebar'].setAttribute('aria-expanded', String(!collapsed))
  el['toggle-sidebar'].title = collapsed ? 'Expand accounts sidebar' : 'Collapse accounts sidebar'
  requestAnimationFrame(() => applyPanelLayout(state.settings))
}

function toggleSection(button) {
  const target = document.getElementById(button.dataset.collapseTarget)
  if (!target) return
  const collapsed = target.classList.toggle('collapsed')
  button.textContent = collapsed ? '⌄' : '⌃'
  button.setAttribute('aria-expanded', String(!collapsed))
  button.title = `${collapsed ? 'Expand' : 'Collapse'} ${target.getAttribute('aria-labelledby')?.replace('-title', '') || 'section'}`
}

function applyPanelLayout(settings = state.settings) {
  const sidePanelWidth = Math.max(240, Math.min(Number(settings.sidePanelWidth) || 300, 520))
  const minimum = minimumInventoryHeight()
  const dashboardHeight = el.dashboard?.clientHeight || document.querySelector('.main-content')?.clientHeight || innerHeight
  const reservedWorkspace = innerHeight <= 680 ? 190 : 285
  const chromeHeight = (document.querySelector('.topbar')?.offsetHeight || 46) + (el['status-banner']?.offsetHeight || 52) + 40
  const maximum = Math.max(minimum, Math.min(360, Math.floor(dashboardHeight * 0.34), dashboardHeight - chromeHeight - reservedWorkspace))
  const inventoryHeight = Math.max(minimum, Math.min(Number(settings.inventoryHeight) || 220, maximum))
  state.settings.sidePanelWidth = sidePanelWidth
  state.settings.inventoryHeight = inventoryHeight
  document.documentElement.style.setProperty('--side-panel-width', `${sidePanelWidth}px`)
  document.documentElement.style.setProperty('--inventory-height', `${state.inventoryCollapsed ? 58 : inventoryHeight}px`)
  el['column-resizer'].setAttribute('aria-valuetext', `Controls ${sidePanelWidth} pixels wide`)
  el['inventory-resizer'].setAttribute('aria-valuetext', `Inventory ${inventoryHeight} pixels high`)
}

function bindPanelResizers() {
  const resizeSide = (sidePanelWidth) => {
    const workspaceWidth = document.querySelector('.workspace-grid')?.clientWidth || 900
    state.settings.sidePanelWidth = Math.max(240, Math.min(sidePanelWidth, Math.min(520, workspaceWidth - 360)))
    applyPanelLayout(state.settings)
  }
  const resizeInventory = (inventoryHeight) => {
    const dashboardHeight = el.dashboard?.clientHeight || 700
    const minimum = minimumInventoryHeight()
    const reservedWorkspace = innerHeight <= 680 ? 190 : 285
    const chromeHeight = (document.querySelector('.topbar')?.offsetHeight || 46) + (el['status-banner']?.offsetHeight || 52) + 40
    const maximum = Math.max(minimum, Math.min(360, Math.floor(dashboardHeight * 0.34), dashboardHeight - chromeHeight - reservedWorkspace))
    state.settings.inventoryHeight = Math.max(minimum, Math.min(inventoryHeight, maximum))
    applyPanelLayout(state.settings)
  }
  bindSplitter(el['column-resizer'], {
    axis: 'x', value: () => state.settings.sidePanelWidth || 300,
    resize: (start, delta) => resizeSide(start - delta),
    keys: { ArrowLeft: 1, ArrowRight: -1 }
  })
  bindSplitter(el['inventory-resizer'], {
    axis: 'y', value: () => state.settings.inventoryHeight || 220,
    resize: (start, delta) => resizeInventory(start - delta),
    keys: { ArrowUp: 1, ArrowDown: -1 }
  })
}

function minimumInventoryHeight() {
  return matchMedia('(max-width: 960px)').matches || innerHeight <= 680 ? 120 : 150
}

function toggleInventory() {
  state.inventoryCollapsed = !state.inventoryCollapsed
  el.dashboard.classList.toggle('inventory-collapsed', state.inventoryCollapsed)
  el['toggle-inventory'].textContent = state.inventoryCollapsed ? 'Expand' : 'Collapse'
  el['toggle-inventory'].setAttribute('aria-expanded', String(!state.inventoryCollapsed))
  el['inventory-resizer'].hidden = state.inventoryCollapsed
  applyPanelLayout(state.settings)
}

function observePanelFit() {
  const inventoryHeader = document.querySelector('.inventory-header')
  if (!inventoryHeader || typeof ResizeObserver !== 'function') return
  const fit = () => {
    if (el.dashboard.hidden) return
    applyPanelLayout(state.settings)
    overviewEditor?.fit()
  }
  let pending = false
  const scheduleFit = () => {
    if (pending) return
    pending = true
    requestAnimationFrame(() => { pending = false; fit() })
  }
  const observer = new ResizeObserver(scheduleFit)
  observer.observe(inventoryHeader)
  observer.observe(el.dashboard)
  const overviewGrid = el.dashboard.querySelector('.overview-modules')
  if (overviewGrid) observer.observe(overviewGrid)
  window.addEventListener('resize', scheduleFit)
  requestAnimationFrame(() => applyPanelLayout(state.settings))
}

function bindSplitter(handle, config) {
  let drag = null
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    drag = { pointerId: event.pointerId, position: config.axis === 'x' ? event.clientX : event.clientY, value: config.value() }
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('dragging')
    event.preventDefault()
  })
  handle.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    const position = config.axis === 'x' ? event.clientX : event.clientY
    config.resize(drag.value, position - drag.position)
  })
  const finish = (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    drag = null
    handle.classList.remove('dragging')
    savePanelLayout()
  }
  handle.addEventListener('pointerup', finish)
  handle.addEventListener('pointercancel', finish)
  handle.addEventListener('dblclick', () => {
    config.resize(config.axis === 'x' ? 300 : 280, 0)
    savePanelLayout()
  })
  handle.addEventListener('keydown', (event) => {
    if (!config.keys[event.key]) return
    event.preventDefault()
    const step = event.shiftKey ? 20 : 8
    config.resize(config.value() + config.keys[event.key] * step, 0)
    savePanelLayout()
  })
}

async function savePanelLayout() {
  try {
    state.settings = await api.saveSettings({ ...state.settings })
    applyPanelLayout(state.settings)
  } catch (error) { toast(`Panel size was not saved: ${cleanError(error)}`, 'error') }
}

function describeWater(environment) {
  if (!environment) return 'Connect to inspect'
  if (!environment.enabled) return 'Disabled'
  if (!environment.physicsEnabled) return 'Physics paused'
  if (environment.waterStatus === 'dry') return 'Not in water'
  if (environment.waterStatus === 'still') return `Water detected (${environment.waterBlocks}), no horizontal current`
  if (environment.waterStatus === 'error') return 'Inspection error'
  if (environment.waterStatus === 'unavailable') return 'World data unavailable'
  if (environment.current) {
    const mode = environment.fallbackActive ? ', fallback active' : ''
    const corrections = environment.serverCorrections ? `, ${environment.serverCorrections} server correction${environment.serverCorrections === 1 ? '' : 's'}` : ''
    return `Flow x ${environment.current.x}, z ${environment.current.z}${mode}${corrections}`
  }
  return 'Checking…'
}

function syncStartupDelay() {
  el['startup-connection-delay'].disabled = !el['stagger-startup-connections'].checked
}

function selectedAccount() {
  return state.accounts.find((account) => account.id === state.selectedId)
}

function getStatus(id) {
  return state.statuses.get(id) || { status: 'offline', detail: 'Ready to connect' }
}

async function run(action) {
  try { return await action() }
  catch (error) { toast(cleanError(error), 'error') }
}

function cleanError(error) {
  return String(error?.message || error).replace(/^Error invoking remote method '[^']+': Error: /, '')
}

function syncProxyFields() {
  const mode = el['proxy-mode'].value
  el['proxy-enabled'].checked = mode === 'manual'
  const disabled = mode !== 'manual'
  el['proxy-fields'].querySelectorAll('input, select').forEach((input) => { input.disabled = disabled })
  el['proxy-fields'].classList.toggle('disabled', disabled)
}

function applyVisualDesign(design = 'hybrid', theme = 'obsidian') {
  const designs = new Set(['operations', 'community', 'command', 'hybrid', 'studio', 'telemetry'])
  const themes = new Set(['obsidian', 'midnight', 'graphite', 'ember', 'arctic', 'high-contrast'])
  const resolvedDesign = designs.has(design) ? design : 'hybrid'
  const resolvedTheme = themes.has(theme) ? theme : 'obsidian'
  document.documentElement.dataset.workspace = resolvedDesign
  document.documentElement.dataset.theme = resolvedTheme
  if (el['quick-workspace-design']) el['quick-workspace-design'].value = resolvedDesign
  if (el['quick-color-theme']) el['quick-color-theme'].value = resolvedTheme
  if (el['workspace-design']) el['workspace-design'].value = resolvedDesign
  if (el['color-theme']) el['color-theme'].value = resolvedTheme
  state.settings.workspaceDesign = resolvedDesign
  state.settings.colorTheme = resolvedTheme
  requestAnimationFrame(() => applyPanelLayout(state.settings))
}

async function saveVisualDesign(design, theme) {
  applyVisualDesign(design, theme)
  el['display-menu'].hidePopover?.()
  try { state.settings = await api.saveSettings({ ...state.settings }) }
  catch (error) { toast(`Display choice was not saved: ${cleanError(error)}`, 'error') }
}

function setWorkspaceView(view = 'overview') {
  const resolved = ['overview', 'chat', 'inventory'].includes(view) ? view : 'overview'
  state.workspaceView = resolved
  el.dashboard.dataset.view = resolved
  overviewEditor?.refresh()
  consoleFollow?.reset()
  document.querySelectorAll('[data-workspace-view]').forEach((button) => button.classList.toggle('active', button.dataset.workspaceView === resolved))
  if (resolved === 'chat') requestAnimationFrame(() => el['chat-message'].focus())
  if (resolved === 'inventory') state.inventoryCollapsed = false
  applyPanelLayout(state.settings)
}

let commandSelection = 0
function commandItems() {
  const items = [
    { label: 'Connect or disconnect selected profile', group: 'Account', keywords: 'reconnect online offline', run: toggleConnection },
    { label: 'Open chat', group: 'Workspace', keywords: 'console messages', run: () => el['chat-message'].focus() },
    { label: 'Open inventory', group: 'Workspace', keywords: 'items hotbar gear', run: () => document.querySelector('.inventory-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) },
    { label: 'Open POV and world actions', group: 'Workspace', keywords: 'camera entities blocks', run: openPov },
    { label: 'Open automations', group: 'Workspace', keywords: 'macro conditions loops', run: openAutomations },
    { label: 'Open persistent logs', group: 'Workspace', keywords: 'alerts history events', run: openPersistentLogs },
    { label: 'Edit selected profile', group: 'Account', keywords: 'server proxy settings', run: () => openAccountDialog(selectedAccount()) },
    { label: 'Add server profile', group: 'Account', keywords: 'duplicate account new', run: () => openAccountDialog() },
    ...['operations', 'community', 'command', 'hybrid', 'studio', 'telemetry'].map(design => ({ label: `Use ${design} workspace`, group: 'Display', keywords: 'layout design theme', run: () => saveVisualDesign(design, state.settings.colorTheme) })),
    ...state.accounts.map(account => ({ label: `Switch to ${displayAccount(account)}`, group: 'Profiles', keywords: `${account.host} ${account.edition || 'java'}`, run: () => { state.selectedId = account.id; render() } }))
  ]
  const query = el['command-search']?.value.trim().toLowerCase() || ''
  return query ? items.filter(item => `${item.label} ${item.group} ${item.keywords}`.toLowerCase().includes(query)) : items
}

function openCommandCenter() {
  commandSelection = 0
  el['command-search'].value = ''
  renderCommandResults()
  if (!el['command-dialog'].open) el['command-dialog'].showModal()
  requestAnimationFrame(() => el['command-search'].focus())
}

function closeCommandCenter() { if (el['command-dialog'].open) el['command-dialog'].close() }

function renderCommandResults() {
  const items = commandItems()
  commandSelection = Math.max(0, Math.min(commandSelection, Math.max(0, items.length - 1)))
  el['command-results'].replaceChildren(...items.map((item, index) => {
    const button = document.createElement('button')
    button.type = 'button'; button.className = `command-result${index === commandSelection ? ' selected' : ''}`
    button.setAttribute('role', 'option'); button.setAttribute('aria-selected', String(index === commandSelection))
    const copy = document.createElement('span'); copy.textContent = item.label
    const group = document.createElement('small'); group.textContent = item.group
    button.append(copy, group)
    button.addEventListener('click', () => { closeCommandCenter(); void item.run() })
    return button
  }))
}

function handleCommandSearchKey(event) {
  const items = commandItems()
  if (event.key === 'Escape') { event.preventDefault(); closeCommandCenter(); return }
  if (event.key === 'ArrowDown') { event.preventDefault(); commandSelection = Math.min(items.length - 1, commandSelection + 1); renderCommandResults() }
  if (event.key === 'ArrowUp') { event.preventDefault(); commandSelection = Math.max(0, commandSelection - 1); renderCommandResults() }
  if (event.key === 'Enter' && items[commandSelection]) { event.preventDefault(); closeCommandCenter(); void items[commandSelection].run() }
}

async function openPersistentLogs() {
  if (!selectedAccount()) return
  el['logs-dialog'].showModal()
  persistentFollow.reset()
  await refreshPersistentLogs()
}

async function refreshPersistentLogs() {
  const account = selectedAccount()
  if (!account) return
  try {
    const filter = el['log-filter'].value
    const events = await api.listLogs(account.id, { limit: 2000, kinds: filter ? [filter] : [] })
    persistentFollow.render(() => { el['persistent-log-view'].textContent = events.length ? events.map(formatPersistentEvent).join('\n') : 'No matching persistent events.' })
  } catch (error) { el['persistent-log-view'].textContent = cleanError(error) }
}

function formatPersistentEvent(event) {
  const time = new Date(event.at || Date.now()).toLocaleString()
  const category = String(event.kind || event.type || 'event').toUpperCase().padEnd(10)
  const message = event.message || event.detail || event.error || event.status || JSON.stringify(Object.fromEntries(Object.entries(event).filter(([key]) => !['at', 'profileId', 'type', 'kind'].includes(key))))
  return maskText(`${time}  ${category} ${String(message || '').replace(/\s+/g, ' ').slice(0, 2000)}`)
}

async function clearPersistentLogs() {
  const account = selectedAccount()
  if (!account || !confirm(`Clear persistent history for ${displayAccount(account)}?`)) return
  await api.clearLogs(account.id)
  await refreshPersistentLogs()
}

function openAutomations() {
  if (macroEditor) {
    void macroEditor.open()
    return
  }
  el['automation-dialog']?.showModal()
}

function bindDialogAccessibility() {
  const origShowModal = HTMLDialogElement.prototype.showModal
  const origClose = HTMLDialogElement.prototype.close

  HTMLDialogElement.prototype.showModal = function patchedShowModal(...args) {
    if (!this.open && document.activeElement && document.activeElement !== document.body) {
      this.__returnFocusEl = document.activeElement
    }
    return origShowModal.apply(this, args)
  }

  HTMLDialogElement.prototype.close = function patchedClose(...args) {
    const active = document.activeElement
    const shouldRestore = !active || active === document.body || this.contains(active)
    const result = origClose.apply(this, args)
    if (shouldRestore && this.__returnFocusEl?.isConnected) {
      this.__returnFocusEl.focus()
    }
    return result
  }

  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('close', () => {
      const active = document.activeElement
      if ((!active || active === document.body || dialog.contains(active)) && dialog.__returnFocusEl?.isConnected) {
        dialog.__returnFocusEl.focus()
      }
    })
  })

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return
    const openDialogs = [...document.querySelectorAll('dialog[open]')]
    const topDialog = openDialogs[openDialogs.length - 1]
    if (!topDialog) return
    const focusables = [...topDialog.querySelectorAll(
      'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )].filter((node) => !node.closest('[hidden]') && (node.offsetParent !== null || node.getClientRects().length > 0))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (!topDialog.contains(document.activeElement)) {
      event.preventDefault()
      first.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    }
  })
}

function openWall() {
  el['wall-dialog'].showModal()
  const generation = ++wallGeneration
  renderWall()
  void refreshWall(generation)
}
function stopWall() {
  wallGeneration++
  clearTimeout(wallTimer); wallTimer = null
  wallCanvases.clear()
  wallCards.clear()
}
function wallAccounts() {
  return state.accounts.filter(account => ['online', 'connected'].includes(getStatus(account.id).status))
}
const wallCards = new Map()
function wallStatusLines(account, live) {
  const telemetry = state.telemetry.get(account.id) || {}
  const p = telemetry.position
  const lines = [`Server: ${maskText(account.host || '—')}`, `Health: ${telemetry.health ?? '—'} · Food: ${telemetry.food ?? '—'}`, `Position: ${p ? `${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}` : '—'}`, `Dimension: ${maskText(telemetry.dimension || '—')}`]
  if (!live) lines.push(`Live view limit (${state.settings.wallMaxLive ?? 4}) reached. Raise “Wall maximum live feeds” in Settings, or click to open this POV.`)
  else lines.push('Loading view…')
  return lines
}
function renderWall() {
  const accounts = wallAccounts()
  const live = new Set(window.afkWall.liveIds(accounts, state.settings.wallMaxLive))
  for (const id of wallCanvases.keys()) if (!live.has(id)) wallCanvases.delete(id)
  for (const id of wallCards.keys()) if (!accounts.some(a => a.id === id)) wallCards.delete(id)
  // Reuse each account's card so refreshes only swap the picture instead of rebuilding the grid (no flicker, keeps focus).
  const cards = accounts.map(account => {
    let entry = wallCards.get(account.id)
    if (!entry) {
      const card = document.createElement('button'); card.type = 'button'; card.className = 'pov-card wall-card'
      const header = document.createElement('header')
      const name = document.createElement('strong')
      header.append(createPlayerHead(account, 'account-avatar'), name)
      const body = document.createElement('div'); body.className = 'wall-body'
      card.append(header, body)
      card.addEventListener('click', () => {
        el['wall-dialog'].close(); stopWall(); el['pov-search'].value = ''; openPov(); povFocusId = account.id; state.selectedId = account.id
        render(); renderPovGrid(); void refreshPov(); startPovPolling()
      })
      entry = { card, name, body }
      wallCards.set(account.id, entry)
    }
    entry.name.textContent = displayAccount(account)
    const canvas = live.has(account.id) ? wallCanvases.get(account.id) : null
    if (canvas) {
      if (entry.body.firstChild !== canvas || entry.body.childNodes.length !== 1) entry.body.replaceChildren(canvas)
    } else {
      const info = document.createElement('div'); info.className = 'wall-status'
      for (const line of wallStatusLines(account, live.has(account.id))) { const row = document.createElement('div'); row.textContent = line; info.append(row) }
      entry.body.replaceChildren(info)
    }
    return entry.card
  })
  const current = [...el['wall-grid'].children]
  if (current.length !== cards.length || current.some((node, index) => node !== cards[index])) el['wall-grid'].replaceChildren(...cards)
  if (!accounts.length) { const empty = document.createElement('p'); empty.className = 'dialog-copy'; empty.textContent = 'No online accounts.'; el['wall-grid'].append(empty) }
}
async function refreshWall(generation) {
  if (generation !== wallGeneration || !el['wall-dialog'].open) return
  if (!document.hidden) {
    const online = wallAccounts()
    const ids = new Set(window.afkWall.liveIds(online, state.settings.wallMaxLive))
    const accounts = online.filter(account => ids.has(account.id))
    const fps = state.settings.wallFps ?? 1
    const results = await Promise.allSettled(accounts.map(account => api.getWorldSnapshot(account.id, povMath.snapshotRadius(state.settings, 'perspective', state.settings.povRadius), 1000 / fps)))
    if (generation !== wallGeneration || !el['wall-dialog'].open) return
    results.forEach((result, index) => {
      const account = accounts[index]
      if (!['online', 'connected'].includes(getStatus(account.id).status)) return
      if (result.status !== 'fulfilled' || !result.value?.position) { wallCanvases.delete(account.id); return }
      let canvas = wallCanvases.get(account.id)
      if (!canvas) { canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270; wallCanvases.set(account.id, canvas) }
      try { drawPerspectivePov(result.value, canvas, account) } catch { wallCanvases.delete(account.id) }
    })
    renderWall()
  }
  wallTimer = setTimeout(() => void refreshWall(generation), 1000 / (state.settings.wallFps ?? 1))
}

function openPov() {
  if (!state.accounts.length) return
  povPaused = false; povFocusId = null; povSnapshots.clear(); povDisplaySnapshots.clear()
  el['pov-columns'].value = state.settings.povColumns || 3; el['pov-refresh'].value = String(state.settings.povRefreshMs || 1500); el['pov-fps'].value = String(state.settings.povFrameRate || 30); el['pov-view-mode'].value = state.settings.povViewMode || 'perspective'; el['pov-radius'].value = state.settings.povRadius || 6
  el['pov-dialog'].showModal(); povFollow.reset(); renderPovGrid(); void refreshPov(); startPovPolling(); startPovAnimation()
}
function startPovPolling() { stopPovPolling(); if (!povPaused && !document.hidden) povTimer = setInterval(refreshPov, povFocusId ? 75 : 350) }
function closePov() { closePovInput(); if (el['pov-dialog'].open) el['pov-dialog'].close() }
function closePovInput() {
  stopPovPolling(); stopPovAnimation(); releaseAllManualInputs(povFocusId); releasePovActions()
  if (document.pointerLockElement?.closest?.('#pov-grid')) document.exitPointerLock?.()
  if (povLookAnimationFrame) cancelAnimationFrame(povLookAnimationFrame)
  povLookAnimationFrame = null; povLookDelta = { accountId: null, yaw: 0, pitch: 0 }
}
function stopPovPolling() { if (povTimer) clearInterval(povTimer); povTimer = null }
function togglePovPause() { povPaused = !povPaused; el['pov-pause'].textContent = povPaused ? 'Resume' : 'Pause'; el['pov-pause'].setAttribute('aria-pressed', String(povPaused)); if (povPaused) { closePovInput() } else { void refreshPov(); startPovPolling(); startPovAnimation() } }
async function updatePovOptions() { state.settings = await api.saveSettings({ ...state.settings, povColumns: Number(el['pov-columns'].value), povRefreshMs: Number(el['pov-refresh'].value), povFrameRate: Number(el['pov-fps'].value), povViewMode: el['pov-view-mode'].value, povRadius: Number(el['pov-radius'].value) }); renderPovGrid(); startPovPolling(); startPovAnimation() }

function startPovAnimation() {
  stopPovAnimation(); povLastAnimationAt = 0
  const frame = (now) => {
    if (!el['pov-dialog'].open || povPaused || document.hidden) { povAnimationFrame = null; return }
    const requested = povFocusId ? Math.min(60, Number(el['pov-fps'].value) || 30) : 10
    if (!povLastAnimationAt || now - povLastAnimationAt >= 1000 / requested - 1) {
      const elapsed = povLastAnimationAt ? now - povLastAnimationAt : 1000 / requested
      povLastAnimationAt = now
      for (const canvas of el['pov-grid'].querySelectorAll('canvas[data-account-id]')) {
        const account = state.accounts.find((entry) => entry.id === canvas.dataset.accountId)
        const target = povSnapshots.get(canvas.dataset.accountId)
        if (!account) continue
        if (!target || !['online', 'connected'].includes(getStatus(account.id).status)) { drawPovPlaceholder(canvas, getStatus(account.id)); continue }
        const display = interpolatePovSnapshot(povDisplaySnapshots.get(account.id), target, elapsed)
        povDisplaySnapshots.set(account.id, display); drawPov(display, canvas, account)
      }
    }
    povAnimationFrame = requestAnimationFrame(frame)
  }
  povAnimationFrame = requestAnimationFrame(frame)
}
function stopPovAnimation() { if (povAnimationFrame) cancelAnimationFrame(povAnimationFrame); povAnimationFrame = null }
function interpolatePovSnapshot(current, target, elapsedMs) {
  if (!current?.position || !target?.position) return target
  const alpha = 1 - Math.exp(-Math.max(1, elapsedMs) / 90)
  const lerp = (from, to) => Number(from) + (Number(to) - Number(from)) * alpha
  const angle = (from, to) => Number(from) + Math.atan2(Math.sin(Number(to) - Number(from)), Math.cos(Number(to) - Number(from))) * alpha
  return { ...target, position: { x: lerp(current.position.x, target.position.x), y: lerp(current.position.y, target.position.y), z: lerp(current.position.z, target.position.z) }, yaw: angle(current.yaw || 0, target.yaw || 0), pitch: lerp(current.pitch || 0, target.pitch || 0) }
}
function visiblePovAccounts() { const search = el['pov-search'].value.trim().toLowerCase(); return state.accounts.filter((account) => !search || `${account.profileName} ${account.minecraftName} ${account.host}`.toLowerCase().includes(search)).filter((account) => !povFocusId || account.id === povFocusId).slice(0, state.settings.povMaxFeeds || 9) }

async function refreshPov() {
  if (!el['pov-dialog'].open || povPaused || document.hidden || povRefreshActive) return
  povRefreshActive = true
  const accounts = visiblePovAccounts().filter((account) => ['online', 'connected'].includes(getStatus(account.id).status))
  const radius = povMath.snapshotRadius(state.settings, el['pov-view-mode'].value, el['pov-radius'].value)
  const results = await Promise.allSettled(accounts.map((account) => api.getWorldSnapshot(account.id, radius, Number(el['pov-refresh'].value))))
  results.forEach((result, index) => { if (result.status === 'fulfilled') povSnapshots.set(accounts[index].id, result.value) })
  povRefreshActive = false
  const latest = povSnapshots.get(povFocusId || state.selectedId); if (latest?.position && !el['pov-x'].value) setPovTarget(latest.position)
  if (!document.pointerLockElement?.closest?.('#pov-grid')) el['pov-detail'].textContent = `${accounts.length} live feed${accounts.length === 1 ? '' : 's'} · updated ${new Date().toLocaleTimeString()} · click a perspective feed for WASD and mouse control.`
}

function renderPovGrid() {
  const accounts = visiblePovAccounts(); el['pov-back-grid'].hidden = !povFocusId; el['pov-grid'].classList.toggle('focused', Boolean(povFocusId)); el['pov-grid'].style.setProperty('--pov-columns', String(Math.max(1, Math.min(accounts.length || 1, Number(el['pov-columns'].value) || 3))))
  el['pov-grid'].replaceChildren(...accounts.map((account) => {
    const card = document.createElement('article'); card.className = 'pov-card'
    const header = document.createElement('header'); header.append(createPlayerHead(account, 'account-avatar')); const title = document.createElement('div'); const strong = document.createElement('strong'); strong.textContent = state.settings.streamerMode ? displayAccount(account) : (account.minecraftName || displayAccount(account)); const small = document.createElement('small'); small.textContent = account.host; title.append(strong, small); const expand = document.createElement('button'); expand.type = 'button'; expand.className = 'icon-button pov-expand'; expand.textContent = povFocusId ? '↙' : '↗'; expand.title = povFocusId ? 'Return to grid' : 'Focus this feed'; expand.addEventListener('click', () => { povFocusId = povFocusId ? null : account.id; state.selectedId = account.id; render(); renderPovGrid(); startPovPolling() }); header.append(title, expand)
    const canvas = document.createElement('canvas'); canvas.width = povFocusId ? 960 : 480; canvas.height = povFocusId ? 540 : 270; canvas.dataset.accountId = account.id; canvas.tabIndex = 0; canvas.setAttribute('aria-label', `${strong.textContent} POV. Click to focus, use WASD and Space to move, and move the mouse to look.`); canvas.addEventListener('click', selectPovTarget)
    canvas.addEventListener('mousedown', handlePovMouseDown)
    canvas.addEventListener('contextmenu', (event) => event.preventDefault())
    canvas.addEventListener('wheel', handlePovWheel, { passive: false })
    const snapshot = povDisplaySnapshots.get(account.id) || povSnapshots.get(account.id); if (snapshot) requestAnimationFrame(() => drawPov(snapshot, canvas, account)); else drawPovPlaceholder(canvas, getStatus(account.id))
    card.append(header, canvas); return card
  }))
  if (!accounts.length) { const empty = document.createElement('p'); empty.className = 'dialog-copy'; empty.textContent = 'No profiles match this filter.'; el['pov-grid'].append(empty) }
}

function drawPov(snapshot, canvas, account) { if (el['pov-view-mode'].value === 'map') { drawMapPov(snapshot, canvas); if (document.getElementById('pov-game-hud').checked) drawGameHud(canvas.getContext('2d'), canvas, state.telemetry.get(account.id)?.hud) } else drawPerspectivePov(snapshot, canvas, account) }
function drawPovPlaceholder(canvas, status) { const context = canvas.getContext('2d'); context.fillStyle = '#070b10'; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = '#8f9baa'; context.font = '16px sans-serif'; context.textAlign = 'center'; context.fillText(['online', 'connected'].includes(status.status) ? 'Loading world…' : status.detail || 'Offline', canvas.width / 2, canvas.height / 2) }

function drawMapPov(snapshot, canvas) {
  const context = canvas.getContext('2d')
  const width = canvas.width
  const height = canvas.height
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#070b10'; context.fillRect(0, 0, width, height)
  if (!snapshot.position) return
  const radius = Number(snapshot.radius) || 6
  const scale = Math.min(width, height) / (radius * 2 + 3)
  const centerX = width / 2
  const centerY = height / 2
  const playerY = Math.floor(snapshot.position.y)
  for (const block of snapshot.blocks || []) {
    if (Math.abs(block.y - playerY) > 1) continue
    const x = centerX + (block.x - snapshot.position.x) * scale
    const y = centerY + (block.z - snapshot.position.z) * scale
    context.fillStyle = block.water ? '#2577ad' : block.solid ? '#566171' : '#36465a'
    context.fillRect(x - scale / 2, y - scale / 2, Math.max(2, scale - 1), Math.max(2, scale - 1))
  }
  for (const entity of snapshot.entities || []) {
    if (!povMath.entityLabel(entity)) continue
    const x = centerX + (entity.x - snapshot.position.x) * scale
    const y = centerY + (entity.z - snapshot.position.z) * scale
    context.beginPath(); context.fillStyle = entity.type === 'player' ? '#f6c85f' : '#f16e74'; context.arc(x, y, 5, 0, Math.PI * 2); context.fill()
  }
  context.save(); context.translate(centerX, centerY); context.rotate(-(Number(snapshot.yaw) || 0)); context.fillStyle = '#60d394'; context.beginPath(); context.moveTo(0, -10); context.lineTo(7, 8); context.lineTo(-7, 8); context.closePath(); context.fill(); context.restore()
  canvas.dataset.position = JSON.stringify(snapshot.position)
  canvas.dataset.radius = String(radius)
}

function selectPovTarget(event, capture = true) {
  if (event.type === 'click' && povSuppressClick) { povSuppressClick = false; return }
  const canvas = event.currentTarget
  if (povPaused || document.pointerLockElement === canvas) return
  const accountId = canvas.dataset.accountId
  const focusChanged = povFocusId !== accountId
  if (accountId) { state.selectedId = accountId; povFocusId = accountId }
  const position = JSON.parse(canvas.dataset.position || 'null')
  if (el['pov-view-mode'].value !== 'map') {
    if (focusChanged) {
      releaseAllManualInputs(); releasePovActions(); render()
      // Keep the input target connected throughout mousedown/mouseup/click.
      // The browser must dispatch click to the same surface that received down.
      el['pov-back-grid'].hidden = false
      el['pov-grid'].classList.add('focused')
      for (const card of el['pov-grid'].children) card.hidden = card.querySelector('canvas') !== canvas
      canvas.width = 960; canvas.height = 540
      startPovPolling()
    }
    const focusedCanvas = [...el['pov-grid'].querySelectorAll('canvas')].find((entry) => entry.dataset.accountId === accountId)
    focusedCanvas?.focus()
    // Request once, from click's user gesture, after focus has settled. Mousedown
    // only starts the fallback gesture; it must remain free to become a drag.
    if (!capture) return
    try {
      focusedCanvas?.requestPointerLock?.()?.catch?.(() => { el['pov-detail'].textContent = 'Mouse capture unavailable. Hold left click to dig, right click to use/place, or drag to look; WASD moves.' })
    } catch {
      el['pov-detail'].textContent = 'Mouse capture unavailable. Hold left click to dig, right click to use/place, or drag to look; WASD moves.'
    }
    return
  }
  if (!position) return
  const rectangle = canvas.getBoundingClientRect()
  const radius = Number(canvas.dataset.radius) || 6
  const scale = Math.min(canvas.width, canvas.height) / (radius * 2 + 3)
  const pixelX = (event.clientX - rectangle.left) * canvas.width / rectangle.width
  const pixelY = (event.clientY - rectangle.top) * canvas.height / rectangle.height
  setPovTarget({ x: Math.round(position.x + (pixelX - canvas.width / 2) / scale), y: Math.floor(position.y), z: Math.round(position.z + (pixelY - canvas.height / 2) / scale) })
}

function handlePovMouseMove(event) {
  const locked = document.pointerLockElement
  if (povDrag && !(event.buttons & 1)) { releasePovActions(0); povDrag = null }
  const canvas = locked || povDrag?.canvas
  const accountId = canvas?.closest?.('#pov-grid') ? canvas.dataset.accountId : null
  if (!accountId || accountId !== povFocusId || povPaused || !el['pov-dialog'].open || el['pov-view-mode'].value !== 'perspective') return
  if (!locked && !povDrag.dragged) {
    if (Math.hypot(event.clientX - povDrag.startX, event.clientY - povDrag.startY) <= 4) return
    povDrag.dragged = true
    releasePovActions(0, accountId)
  }
  if (locked && povDrag && !povDrag.dragged) {
    povDrag.x += Number(event.movementX) || 0; povDrag.y += Number(event.movementY) || 0
    if (Math.hypot(povDrag.x, povDrag.y) > 4) { povDrag.dragged = true; releasePovActions(0, accountId) }
  }
  povLookDelta.accountId = accountId
  const delta = locked ? povMath.mouseLookDelta(event.movementX, event.movementY) : povMath.mouseLookDelta(event.clientX - povDrag.x, event.clientY - povDrag.y)
  if (!locked) { povDrag.x = event.clientX; povDrag.y = event.clientY }
  povLookDelta.yaw += delta.yaw
  povLookDelta.pitch += delta.pitch
  if (!povLookAnimationFrame) povLookAnimationFrame = requestAnimationFrame(flushPovLookDelta)
}

function flushPovLookDelta() {
  povLookAnimationFrame = null
  const delta = povLookDelta; povLookDelta = { accountId: null, yaw: 0, pitch: 0 }
  if (!delta.accountId || (!delta.yaw && !delta.pitch)) return
  // Match BotManager's radian limits and carry excess movement to subsequent frames.
  const yaw = Math.max(-.7, Math.min(.7, delta.yaw)), pitch = Math.max(-.5, Math.min(.5, delta.pitch))
  if (delta.yaw !== yaw || delta.pitch !== pitch) {
    povLookDelta = { accountId: delta.accountId, yaw: delta.yaw - yaw, pitch: delta.pitch - pitch }
    povLookAnimationFrame = requestAnimationFrame(flushPovLookDelta)
  }
  delta.yaw = yaw; delta.pitch = pitch
  for (const snapshots of [povSnapshots, povDisplaySnapshots]) {
    const snapshot = snapshots.get(delta.accountId)
    if (snapshot) snapshots.set(delta.accountId, { ...snapshot, yaw: Number(snapshot.yaw || 0) + delta.yaw, pitch: Math.max(-1.45, Math.min(1.45, Number(snapshot.pitch || 0) + delta.pitch)) })
  }
  api.lookDelta(delta.accountId, delta.yaw, delta.pitch).catch((error) => { document.exitPointerLock?.(); toast(cleanError(error), 'error') })
}

function handlePovPointerLockChange() {
  povDrag = null
  const canvas = document.pointerLockElement
  const active = Boolean(canvas?.closest?.('#pov-grid'))
  el['pov-grid'].classList.toggle('pointer-locked', active)
  if (!active) { releaseAllManualInputs(povFocusId); releasePovActions() }
  el['pov-detail'].textContent = active
    ? 'Gameplay control active · WASD move · Space jumps · Mouse looks · Esc releases the mouse.'
    : 'Hold left click to dig and capture the mouse, right click to use/place, or drag to look.'
}

function drawPerspectivePov(snapshot, canvas, account) {
  const context = canvas.getContext('2d'), width = canvas.width, height = canvas.height
  if (!snapshot.position) return drawPovPlaceholder(canvas, { status: 'online', detail: 'Waiting for chunks…' })
  let cached = povCanvasRenderers.get(canvas)
  if (!cached) { cached = { renderer: new window.afkVoxelRenderer.VoxelRenderer(), canvas: document.createElement('canvas') }; povCanvasRenderers.set(canvas, cached) }
  const renderWidth = povFocusId ? (Number(el['pov-fps'].value) === 60 ? 192 : 256) : 128
  const renderHeight = Math.round(renderWidth * 9 / 16)
  const frame = cached.renderer.render(snapshot, renderWidth, renderHeight)
  cached.snapshot = snapshot; cached.aspect = frame.width / frame.height
  const lowResolutionCanvas = cached.canvas
  if (lowResolutionCanvas.width !== renderWidth || lowResolutionCanvas.height !== renderHeight) {
    lowResolutionCanvas.width = renderWidth; lowResolutionCanvas.height = renderHeight
    cached.image = new ImageData(frame.data, renderWidth, renderHeight)
  }
  lowResolutionCanvas.getContext('2d').putImageData(cached.image, 0, 0)
  context.imageSmoothingEnabled = false
  context.clearRect(0, 0, width, height)
  context.drawImage(lowResolutionCanvas, 0, 0, width, height)
  drawPovEntities(context, snapshot, canvas)
  drawCrosshair(context, canvas)
  drawPovActionHud(context, canvas, snapshot)
  if (state.settings.povShowHud !== false) drawPovHud(context, canvas, account)
  if (document.getElementById('pov-game-hud').checked) drawGameHud(context, canvas, state.telemetry.get(account.id)?.hud)
  canvas.dataset.position = JSON.stringify(snapshot.position); canvas.dataset.radius = String(snapshot.radius || 6)
}

function drawCrosshair(context, canvas) { const x = canvas.width / 2, y = canvas.height / 2, arm = Math.max(5, canvas.width / 96); context.save(); context.strokeStyle = '#ffffffdd'; context.lineWidth = Math.max(1, canvas.width / 480); context.beginPath(); context.moveTo(x - arm, y); context.lineTo(x + arm, y); context.moveTo(x, y - arm); context.lineTo(x, y + arm); context.stroke(); context.restore() }
function drawPovEntities(context, snapshot, canvas) {
  const basis = povMath.viewBasis(snapshot.yaw, snapshot.pitch)
  const focal = canvas.height / (2 * Math.tan(Math.PI / 5))
  const maximum = Number(snapshot.renderDistance) || Math.min(22, (snapshot.radius || 6) * 1.7)
  const fontSize = Math.max(10, canvas.width / 48)
  context.save(); context.font = `${fontSize}px sans-serif`; context.textAlign = 'center'
  for (const entity of snapshot.entities || []) {
    const label = povMath.entityLabel(entity)
    if (!label) continue
    const delta = { x: Number(entity.x ?? entity.position?.x) - snapshot.position.x, y: Number(entity.y ?? entity.position?.y) - snapshot.position.y - povMath.eyeHeight(snapshot), z: Number(entity.z ?? entity.position?.z) - snapshot.position.z }
    const dot = vector => delta.x * vector.x + delta.y * vector.y + delta.z * vector.z
    const depth = dot(basis.forward)
    const distance = Math.hypot(delta.x, delta.y, delta.z)
    if (depth <= .3 || distance > maximum) continue
    const x = canvas.width / 2 + dot(basis.right) / depth * focal
    const y = canvas.height / 2 - dot(basis.up) / depth * focal
    if (x < 0 || x > canvas.width || y < 0 || y > canvas.height) continue
    context.globalAlpha = 1 - Math.min(.8, distance / maximum * .72)
    context.fillStyle = ['text_display', 'armor_stand'].includes(entity.entityType) ? '#f3eedf' : entity.type === 'player' ? '#ffe06a' : '#ff7479'
    maskText(label).split('\n').slice(0, 8).forEach((line, index) => context.fillText(line, x, y + index * fontSize * 1.2))
  }
  context.restore()
}

function hudText(parts) { return (parts || []).map(part => part.text).join('') }
function hudLine(parts, className = '') {
  const line = document.createElement('div'); line.className = className
  // Mask the complete string so names spanning formatting segments cannot leak.
  if (state.settings.streamerMode) { line.textContent = maskText(hudText(parts)); return line }
  for (const part of parts || []) { const span = document.createElement('span'); span.textContent = part.text; span.style.color = part.color; line.append(span) }
  return line
}
function renderGameHud(hud) {
  const boardRoot = document.getElementById('hud-scoreboard'), bossRoot = document.getElementById('hud-boss-bars'), effectsRoot = document.getElementById('hud-effects')
  if (!boardRoot || !bossRoot || !effectsRoot) return
  boardRoot.replaceChildren(); bossRoot.replaceChildren(); effectsRoot.replaceChildren()
  if (hud?.scoreboard && [hud.scoreboard.title, ...(hud.scoreboard.lines || []).map(item => item.text)].some(parts => hudText(parts).trim())) { const board = document.createElement('div'); board.className = 'hud-scoreboard'; board.append(hudLine(hud.scoreboard.title, 'hud-title')); for (const item of hud.scoreboard.lines || []) board.append(hudLine(item.text)); boardRoot.append(board) }
  for (const bar of hud?.bossBars || []) { const row = document.createElement('div'); row.className = 'hud-boss'; row.append(hudLine(bar.title, 'hud-title')); const track = document.createElement('div'); track.className = 'hud-bar'; const fill = document.createElement('div'); fill.style.width = `${bar.health * 100}%`; fill.style.backgroundColor = ({pink:'#ff80b5', blue:'#5555ff', red:'#ff5555', green:'#55cc55', yellow:'#eeee55', purple:'#aa55cc', white:'#eeeeee'})[bar.color]; track.append(fill); if (bar.divisions) track.style.setProperty('--divisions', String(bar.divisions)); track.classList.add('divided'); row.append(track); bossRoot.append(row) }
  for (const effect of hud?.effects || []) { const row = document.createElement('div'); row.textContent = maskText(`${effect.label} ${effect.countdown}`); effectsRoot.append(row) }
  if (!boardRoot.childNodes.length) boardRoot.textContent = 'No scoreboard on this server'
  if (!bossRoot.childNodes.length) bossRoot.textContent = 'No active boss bars.'
  if (!effectsRoot.childNodes.length) effectsRoot.textContent = 'No active effects.'
  for (const root of [boardRoot, bossRoot, effectsRoot]) {
    const empty = !root.children.length
    root.classList.toggle('module-empty', empty)
    root.closest('.overview-module')?.classList.toggle('overview-empty', empty)
  }
}
function drawGameHud(context, canvas, hud) {
  if (!hud) return
  context.save(); const size = Math.max(10, canvas.width / 65); context.font = `${size}px monospace`; context.textBaseline = 'top'
  function drawParts(parts, x, y, align) { const text = maskText(hudText(parts)); if (state.settings.streamerMode) { context.fillStyle = '#fff'; context.textAlign = align; context.fillText(text,x,y); return } const width = (parts || []).reduce((n,p) => n + context.measureText(p.text).width, 0); let left = align === 'right' ? x-width : align === 'center' ? x-width/2 : x; context.textAlign = 'left'; for (const p of parts || []) { context.fillStyle = p.color; context.fillText(p.text,left,y); left += context.measureText(p.text).width } }
  let y = 8; for (const bar of hud.bossBars || []) { const w = canvas.width * .4, x = (canvas.width-w)/2; drawParts(bar.title,canvas.width/2,y,'center'); y += size+2; context.fillStyle='#222'; context.fillRect(x,y,w,5); context.fillStyle=({pink:'#ff80b5',blue:'#5555ff',red:'#ff5555',green:'#55cc55',yellow:'#eeee55',purple:'#aa55cc',white:'#eeeeee'})[bar.color]; context.fillRect(x,y,w*bar.health,5); context.fillStyle='#222'; for (let i=1;i<bar.divisions;i++) context.fillRect(x+w*i/bar.divisions,y,1,5); y += 9 }
  if (hud.scoreboard) { const lines = [hud.scoreboard.title, ...hud.scoreboard.lines.map(l => l.text)]; const width = Math.min(canvas.width*.45, Math.max(...lines.map(l => context.measureText(maskText(hudText(l))).width), 0)+12); let top = Math.max(y+4,canvas.height*.3); context.fillStyle='#000a'; context.fillRect(canvas.width-width-5,top-4,width,lines.length*(size+3)+8); for (const line of lines) { drawParts(line,canvas.width-10,top,'right'); top += size+3 } }
  context.textAlign='left'; context.fillStyle='#fff'; let effectY = y+4; for (const e of hud.effects || []) { context.fillText(maskText(`${e.label} ${e.countdown}`),8,effectY); effectY += size+3 }
  context.restore()
}

function drawPovHud(context, canvas, account) {
  const telemetry = state.telemetry.get(account.id) || {}, snapshot = povSnapshots.get(account.id) || {}
  const health = Math.max(0, Math.min(20, Number(telemetry.health ?? snapshot.health) || 0)), food = Math.max(0, Math.min(20, Number(telemetry.food ?? snapshot.food) || 0))
  const box = Math.max(24, Math.min(48, canvas.width / 12)), start = canvas.width / 2 - box * 4.5, bottom = canvas.height - box - 10
  context.font = `${Math.max(12, canvas.width / 48)}px monospace`; context.textAlign = 'left'
  context.fillStyle = '#080d12bb'; context.fillRect(start - 8, bottom - 29, box * 9 + 14, box + 36)
  context.fillStyle = '#f76666'; context.fillText(`♥ ${Math.round(Number(health) * 10) / 10 || health}/20`, start, bottom - 10)
  context.textAlign = 'right'; context.fillStyle = '#e6b55d'; context.fillText(`◆ ${food}/20`, start + box * 9 - 4, bottom - 10)
  const selected = Number(snapshot.quickBarSlot ?? telemetry.selectedHotbarSlot) || 0
  const inventory = telemetry.inventory || []
  const atlas = window.__minecraftItemAtlas
  for (let i = 0; i < 9; i++) {
    const x = start + i * box
    context.fillStyle = i === selected ? '#766849cc' : '#17212cdd'; context.fillRect(x, bottom, box - 2, box - 2)
    context.strokeStyle = i === selected ? '#ffdf85' : '#89939a'; context.lineWidth = i === selected ? 3 : 1; context.strokeRect(x, bottom, box - 2, box - 2)
    const item = inventory.find(entry => entry.slot === 36 + i), index = atlas?.items?.[item?.name]
    if (Number.isInteger(index) && povItemAtlasImage.complete && povItemAtlasImage.naturalWidth) context.drawImage(povItemAtlasImage, index % atlas.columns * atlas.cell, Math.floor(index / atlas.columns) * atlas.cell, atlas.cell, atlas.cell, x + 5, bottom + 5, box - 12, box - 12)
    context.textAlign = 'left'; context.font = `${Math.max(9, box / 4)}px monospace`; context.fillStyle = '#bac7cc'; context.fillText(String(i + 1), x + 3, bottom + 10)
    if (item?.count > 1) { context.textAlign = 'right'; context.fillStyle = '#fff'; context.fillText(String(item.count), x + box - 5, bottom + box - 5) }
  }
  const held = inventory.find(item => item.slot === 36 + selected) || snapshot.heldItem
  context.textAlign = 'center'; context.fillStyle = '#f3eedf'; context.font = `${Math.max(11, canvas.width / 52)}px sans-serif`
  if (held) context.fillText(maskText(held.customName || held.displayName || held.name), canvas.width / 2, bottom - 34)
  context.lineWidth = 1
}

function drawPovActionHud(context, canvas, snapshot) {
  context.save(); context.font = `${Math.max(11, canvas.width / 60)}px sans-serif`; context.textAlign = 'left'
  if (snapshot.sneaking) {
    context.fillStyle = '#080d12bb'; context.fillRect(8, 8, context.measureText('Sneaking').width + 16, 25)
    context.fillStyle = '#ffdf85'; context.fillText('Sneaking', 16, 25)
  }
  if (snapshot.digging) {
    const progress = Math.max(0, Math.min(1, Number(snapshot.digging.progress) || 0))
    const x = canvas.width / 2 - 110, y = canvas.height / 2 + 25
    context.fillStyle = '#080d12dd'; context.fillRect(x - 8, y - 18, 236, 38)
    context.fillStyle = '#fff'; context.fillText(maskText(`Breaking ${snapshot.digging.block.replace(/_/g, ' ')} · ${Math.floor(progress * 100)}%`), x, y)
    context.fillStyle = '#ffdf85'; context.fillRect(x, y + 8, 220 * progress, 4)
  }
  context.restore()
}

function showPovStatus(message, accountId = povFocusId) {
  if (!el['pov-dialog'].open || (povFocusId && accountId !== povFocusId)) return
  clearTimeout(povStatusTimer)
  el['pov-action-status'].textContent = maskText(message)
  povStatusTimer = setTimeout(() => { el['pov-action-status'].textContent = '' }, 2500)
}

function runPovMouseAction(accountId, button, held = false, target = {}) {
  const key = `${accountId}|${button}`
  if (held && povHeldActions.has(key)) return
  if (held) povHeldActions.add(key)
  const action = button === 0 ? 'dig-crosshair' : 'use-crosshair'
  showPovStatus(button === 0 ? 'Breaking…' : 'Using…', accountId)
  api.worldAction(accountId, action, target).then(result => {
    showPovStatus(result?.cancelled ? 'Dig cancelled' : result?.message || (button === 0 ? `Broke ${String(result?.block || 'block').replace(/_/g, ' ')}` : result?.placed ? 'Placed' : 'Used'), accountId)
  }).catch(error => {
    const message = cleanError(error)
    showPovStatus(/^Can't /.test(message) ? message : `${button === 0 ? "Can't break" : "Can't use/place"}: ${message}`, accountId)
  })
}

function povMouseTarget(event) {
  if (document.pointerLockElement) return {}
  const canvas = event.currentTarget, rectangle = canvas.getBoundingClientRect()
  const cached = povCanvasRenderers.get(canvas)
  const snapshot = cached?.snapshot || povDisplaySnapshots.get(canvas.dataset.accountId) || povSnapshots.get(canvas.dataset.accountId)
  if (!snapshot?.position || !rectangle.width || !rectangle.height) return {}
  const x = Math.max(0, Math.min(1, (event.clientX - rectangle.left) / rectangle.width))
  const y = Math.max(0, Math.min(1, (event.clientY - rectangle.top) / rectangle.height))
  return { ray: povMath.cameraRay(snapshot, x, y, cached?.aspect || canvas.width / canvas.height) }
}

function handlePovMouseDown(event) {
  const canvas = event.currentTarget
  if (povPaused || !el['pov-dialog'].open || el['pov-view-mode'].value !== 'perspective' || ![0, 2].includes(event.button)) return
  event.preventDefault()
  if (!document.pointerLockElement) {
    const target = povMouseTarget(event)
    povSuppressClick = false
    selectPovTarget(event, false)
    const focusedCanvas = [...el['pov-grid'].querySelectorAll('canvas')].find(entry => entry.dataset.accountId === canvas.dataset.accountId)
    if (event.button === 0) {
      povDrag = { canvas: focusedCanvas || canvas, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, dragged: false }
      runPovMouseAction(canvas.dataset.accountId, 0, true, target)
    } else runPovMouseAction(canvas.dataset.accountId, 2, true, target)
    return
  }
  if (document.pointerLockElement !== canvas || canvas.dataset.accountId !== povFocusId) return
  if (event.button === 0) povDrag = { canvas, x: 0, y: 0, dragged: false }
  runPovMouseAction(povFocusId, event.button, true)
}
function releasePovMouse(event) {
  if (event.button === 0 && povDrag) {
    povSuppressClick = povDrag.dragged
    povDrag = null
  }
  releasePovActions(event.button)
}
function releasePovActions(button = null, accountId = null) {
  if (button === null && (!accountId || povDrag?.canvas.dataset.accountId === accountId)) povDrag = null
  if (button === null && (!accountId || povLookDelta.accountId === accountId)) {
    if (povLookAnimationFrame) cancelAnimationFrame(povLookAnimationFrame)
    povLookAnimationFrame = null; povLookDelta = { accountId: null, yaw: 0, pitch: 0 }
  }
  for (const key of [...povHeldActions]) {
    const [id, mouse] = key.split('|')
    if (accountId && id !== accountId) continue
    if (button !== null && Number(mouse) !== button) continue
    povHeldActions.delete(key)
    api.worldAction(id, Number(mouse) === 0 ? 'stop-dig' : 'stop-use', {}).catch(() => {})
  }
}
function povInputAllowed(target) {
  return el['pov-dialog'].open && povFocusId && !povPaused && !target?.closest?.('input, textarea, select, button, [contenteditable="true"]')
}
function selectPovHotbar(slot) {
  const id = povFocusId
  api.worldAction(id, 'select-hotbar', { slot }).then(() => {
    const snapshot = povSnapshots.get(id)
    if (snapshot) snapshot.quickBarSlot = slot
  }).catch(error => toast(cleanError(error), 'error'))
}
function handlePovKey(event) {
  if (event.code === 'Escape' && el['pov-dialog'].open) { releaseAllManualInputs(); releasePovActions(); return }
  if (!povInputAllowed(event.target) || event.repeat) return
  if (/^Digit[1-9]$/.test(event.code)) { event.preventDefault(); selectPovHotbar(Number(event.code.slice(-1)) - 1) }
  if (event.code === 'KeyE') {
    event.preventDefault(); closePov()
    if (state.inventoryCollapsed) toggleInventory()
    el['toggle-inventory'].focus()
  }
}
function handlePovWheel(event) {
  if (!povInputAllowed(event.target)) return
  event.preventDefault()
  const current = Number(povSnapshots.get(povFocusId)?.quickBarSlot ?? state.telemetry.get(povFocusId)?.selectedHotbarSlot) || 0
  selectPovHotbar((current + (event.deltaY > 0 ? 1 : 8)) % 9)
}

function setPovTarget(position) {
  el['pov-x'].value = Math.floor(position.x)
  el['pov-y'].value = Math.floor(position.y)
  el['pov-z'].value = Math.floor(position.z)
}

async function runWorldAction(action) {
  const target = { x: Number(el['pov-x'].value), y: Number(el['pov-y'].value), z: Number(el['pov-z'].value), range: 1 }
  await run(() => api.worldAction(povFocusId || state.selectedId, action, target))
  await refreshPov()
}

function syncEditionFields(changePort = true) {
  const bedrock = el.edition.value === 'bedrock'
  el['bedrock-deposit-target'].hidden = !bedrock
  el.version.disabled = bedrock
  if (bedrock) el.version.value = ''
  el['modded-fields'].hidden = bedrock
  if (changePort && (!el.port.value || ['25565', '19132'].includes(el.port.value))) el.port.value = bedrock ? 19132 : 25565
  el['proxy-mode'].disabled = bedrock
  if (bedrock) el['proxy-mode'].value = 'direct'
  syncProxyFields()
}

function syncModdedFields() {
  const loader = el['mod-loader'].value
  const defaults = { fabric: 'fabric', quilt: 'quilt', forge: 'forge', neoforge: 'neoforge' }
  if (!el['client-brand'].value || ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].includes(el['client-brand'].value)) el['client-brand'].value = defaults[loader] || 'vanilla'
  el['mod-handshake'].disabled = !['auto', 'forge', 'neoforge'].includes(loader)
  updateCompatibilityHelp()
}

function updateCompatibilityHelp() {
  const capability = window.AfkCompatibility?.describeCompatibility({ modLoader: el['mod-loader'].value, version: el.version.value, modHandshake: el['mod-handshake'].value })
  const description = document.getElementById('compatibility-summary')
  if (capability && description) description.textContent = [capability.error, capability.summary, ...capability.limitations].filter(Boolean).join(' ')
}

function createPlayerHead(account, className) {
  const avatar = document.createElement('span')
  avatar.className = className
  avatar.setAttribute('aria-hidden', 'true')
  if (state.settings.streamerMode) { avatar.textContent = '•'; return avatar }
  if (!validSkinUrl(account.skinUrl)) {
    avatar.textContent = account.minecraftName?.slice(0, 1).toUpperCase() || account.label.slice(0, 1).toUpperCase()
    return avatar
  }
  avatar.classList.add('has-skin')
  avatar.style.backgroundImage = `url("${account.skinUrl}")`
  const overlay = document.createElement('span')
  overlay.className = 'skin-overlay'
  overlay.style.backgroundImage = `url("${account.skinUrl}")`
  avatar.append(overlay)
  return avatar
}

function validSkinUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'textures.minecraft.net' && /^\/texture\/[a-z0-9]+$/i.test(url.pathname)
  } catch { return false }
}

function appendLogMessage(container, entry) {
  if (state.settings.streamerMode) {
    const message = Array.isArray(entry.segments) && entry.segments.length ? entry.segments.map(segment => segment.text || '').join('') : entry.message
    container.textContent = maskText(`${entry.kind === 'sent' ? 'You: ' : ''}${message || ''}`)
    return
  }
  if (entry.kind === 'sent') {
    container.textContent = `You: ${entry.message}`
    return
  }
  if (!Array.isArray(entry.segments) || !entry.segments.length) {
    container.textContent = entry.message
    return
  }
  for (const segment of entry.segments) {
    const part = document.createElement('span')
    part.textContent = String(segment.text || '')
    if (/^#[0-9a-f]{6}$/i.test(segment.color || '')) part.style.color = segment.color
    if (segment.bold) part.classList.add('chat-bold')
    if (segment.italic) part.classList.add('chat-italic')
    if (segment.underlined) part.classList.add('chat-underlined')
    if (segment.strikethrough) part.classList.add('chat-strikethrough')
    const title = chatClickTitle(segment)
    if (title) part.title = title
    if (segment.click) {
      part.classList.add('clickable-chat')
      part.tabIndex = 0
      part.role = 'button'
      part.addEventListener('click', (event) => activateChatClick(segment.click, event))
      part.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activateChatClick(segment.click, event) }
      })
    }
    container.append(part)
  }
}

// Chat clicks come from the server. Show what a click does (the hover text alone can
// say anything), and confirm before sending a command as the account.
function chatClickTitle(segment) {
  const value = String(segment?.click?.value || '').slice(0, 2048)
  const action = segment?.click?.action
  const does = !value ? ''
    : action === 'run_command' ? `Runs: ${value}`
      : action === 'suggest_command' ? `Fills in: ${value}`
        : action === 'open_url' ? `Link: ${value}`
          : ''
  return [segment?.hover, does].filter(Boolean).join('\n')
}

async function activateChatClick(click, event = {}) {
  const action = String(click?.action || '')
  const value = String(click?.value || '').slice(0, 2048)
  if (!value) return
  if (action === 'suggest_command') {
    el['chat-message'].value = value
    el['chat-message'].focus()
    el['chat-message'].setSelectionRange(value.length, value.length)
    scheduleChatCompletion()
    return
  }
  if (action === 'run_command') {
    if (!confirm(`Run this command from the chat message?\n\n${value}`)) return
    await sendChatMessage(value)
    return
  }
  if (action === 'open_url' && (event.ctrlKey || event.metaKey)) {
    await run(() => api.openExternal(value))
    return
  }
  if (action === 'open_url' || action === 'copy_to_clipboard') {
    await navigator.clipboard.writeText(value)
    toast(action === 'open_url' ? 'Link copied. Ctrl-click it to open.' : 'Text copied.')
  }
}

function toast(message, kind = '') {
  const item = document.createElement('div')
  item.className = `toast ${kind}`
  const copy = document.createElement('span')
  copy.className = 'toast-message'
  copy.textContent = maskText(message)
  const dismiss = document.createElement('button')
  dismiss.type = 'button'
  dismiss.className = 'icon-button toast-dismiss'
  dismiss.textContent = '×'
  dismiss.setAttribute('aria-label', 'Dismiss notification')
  dismiss.addEventListener('click', () => item.remove())
  item.append(copy, dismiss)
  el['toast-region'].append(item)
  if (kind !== 'error') setTimeout(() => item.remove(), 4000)
}

init().catch((error) => toast(cleanError(error), 'error'))

function setMinimapAvailable(canvas, available) {
  canvas.hidden = !available
  const panel = canvas.closest('.minimap')
  panel.classList.toggle('map-empty', !available)
  const wrapper = panel.parentElement
  if (wrapper?.dataset.module === 'minimap') wrapper.classList.toggle('overview-empty', !available)
}

function startMinimap() {
  const radius = document.getElementById('minimap-radius')
  const mode = document.getElementById('minimap-mode')
  radius.value = Math.max(16, Math.min(96, Number(localStorage.getItem('minimap-radius')) || 32))
  mode.value = localStorage.getItem('minimap-mode') === 'cave' ? 'cave' : 'surface'
  radius.addEventListener('change', () => { radius.value = Math.max(16, Math.min(96, Math.round(Number(radius.value) || 32))); localStorage.setItem('minimap-radius', radius.value) })
  mode.addEventListener('change', () => localStorage.setItem('minimap-mode', mode.value))
  let busy = false
  async function refresh() {
    if (busy || !document.getElementById('minimap-panel').getClientRects().length) return
    const id = state.selectedId
    const canvas = document.getElementById('minimap-canvas')
    const status = document.getElementById('minimap-status')
    if (!id || !['online', 'connected'].includes(getStatus(id).status)) {
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
      setMinimapAvailable(canvas, false)
      status.textContent = 'Connect to view the map.'
      return
    }
    busy = true
    try {
      const map = await api.getMinimapSnapshot(id, Number(radius.value), mode.value)
      if (id !== state.selectedId) return
      setMinimapAvailable(canvas, !!(map.grid && map.position))
      drawMinimap(canvas, map)
      const g = map.goal, p = map.position
      status.textContent = g && p ? `Walking to ${g.x} ${g.y} ${g.z} (${Math.ceil(Math.hypot(g.x - p.x, g.y - p.y, g.z - p.z))} blocks)` : (map.grid ? 'N ↑ · Nearby players and mobs' : 'Map data unavailable for this account.')
    } catch (_) {
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
      setMinimapAvailable(canvas, false)
      status.textContent = 'Map data unavailable.'
    } finally { busy = false }
  }
  setInterval(refresh, 2000)
  const runsList = document.getElementById('overview-next-runs')
  const detailsRuns = document.getElementById('detail-next-runs')
  let runsBusy = false, latestRuns = null
  function showRuns(message, empty = true) {
    runsList.textContent = message
    detailsRuns.textContent = message
    detailsRuns.title = message
    runsList.classList.toggle('module-empty', empty)
    runsList.closest('.overview-module')?.classList.toggle('overview-empty', empty)
  }
  function renderRuns() {
    if (!state.selectedId) { showRuns('Select an account to view scheduled runs.'); return }
    if (latestRuns?.id !== state.selectedId) { showRuns('Loading scheduled runs…'); return }
    if (!latestRuns.runs.length) { showRuns('No scheduled runs'); return }
    const labels = latestRuns.runs.map(entry => {
      const seconds = Math.max(0, Math.ceil((entry.at - Date.now()) / 1000))
      const relative = seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.ceil(seconds / 60)}m` : `${Math.ceil(seconds / 3600)}h`
      return maskText(`${entry.label} · in ${relative}`)
    })
    showRuns(labels[0], false)
    detailsRuns.title = labels.join('\n')
    runsList.replaceChildren(...labels.map(label => Object.assign(document.createElement('li'), { textContent: label })))
  }
  async function refreshOverviewRuns() {
    if (runsBusy || (!runsList.getClientRects().length && !detailsRuns.getClientRects().length)) return
    const id = state.selectedId
    if (!id) { renderRuns(); return }
    runsBusy = true
    try {
      const runs = await api.getUpcomingRuns(id)
      if (id !== state.selectedId) return
      latestRuns = { id, runs }
      renderRuns()
    } catch { if (id === state.selectedId) showRuns('Unable to load runs') } finally {
      runsBusy = false
      if (id !== state.selectedId) void refreshOverviewRuns()
    }
  }
  // Re-mask cached labels immediately on account changes and streamer toggles.
  renderOverviewRuns = () => { renderRuns(); if (latestRuns?.id !== state.selectedId) void refreshOverviewRuns() }
  setInterval(refreshOverviewRuns, 5000)
  void refreshOverviewRuns()
  document.querySelector('[data-collapse-target="movement-panel"]').addEventListener('click', refresh)
  radius.addEventListener('change', refresh)
  mode.addEventListener('change', refresh)
}
function drawMinimap(canvas, map) {
  const ctx = canvas.getContext('2d'), grid = map.grid, p = map.position
  ctx.fillStyle = '#242a30'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (!grid || !p) return
  const cell = canvas.width / grid.size
  for (let i = 0; i < grid.colors.length; i++) {
    ctx.fillStyle = map.palette[grid.colors[i]] || '#242a30'
    ctx.fillRect((i % grid.size) * cell, Math.floor(i / grid.size) * cell, Math.ceil(cell), Math.ceil(cell))
  }
  const point = (x, z) => [(x - grid.x) / grid.step * cell + cell / 2, (z - grid.z) / grid.step * cell + cell / 2]
  for (const entity of map.entities || []) {
    if (!Number.isFinite(entity.x) || !Number.isFinite(entity.z)) continue
    const [x, y] = point(entity.x, entity.z)
    if (x < 0 || y < 0 || x > canvas.width || y > canvas.height) continue
    ctx.fillStyle = entity.type === 'player' ? '#55d9ff' : '#ff7979'; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill()
  }
  if (map.goal) {
    const [x, y] = point(map.goal.x, map.goal.z)
    if (x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height) { ctx.strokeStyle = '#ffd45b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5); ctx.stroke() }
  }
  const [x, y] = point(p.x, p.z), yaw = map.yaw || 0
  ctx.save(); ctx.translate(x, y); ctx.rotate(-yaw); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(-5, 5); ctx.lineTo(0, 3); ctx.lineTo(5, 5); ctx.closePath(); ctx.fill(); ctx.restore()
}


// Bulk appearance changes are submitted once and processed sequentially in the main process.
{
  const byId = id => document.getElementById(id)
  const dialog = byId('bulk-appearance-dialog')
  const apply = byId('bulk-appearance-apply')
  byId('bulk-appearance-open').addEventListener('click', () => {
    const list = byId('bulk-appearance-accounts')
    list.replaceChildren(...state.accounts.map(account => {
      const label = document.createElement('label')
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'; checkbox.value = account.id
      label.append(checkbox, document.createTextNode(' ' + displayAccount(account) + ' '))
      return label
    }))
    byId('bulk-appearance-results').textContent = ''
    dialog.showModal()
  })
  byId('bulk-appearance-close').addEventListener('click', () => dialog.close())
  apply.addEventListener('click', async () => {
    const output = byId('bulk-appearance-results')
    const ids = [...byId('bulk-appearance-accounts').querySelectorAll('input:checked')].map(node => node.value)
    const file = byId('bulk-skin-file').files[0]
    const url = byId('bulk-skin-url').value.trim()
    const cape = byId('bulk-cape').value.trim()
    try {
      if (file && url) throw new Error('Choose either a file or a URL for the skin.')
      if (file && file.size > 1024 * 1024) throw new Error('Choose a PNG skin under 1 MB.')
      const skin = file || url ? { variant: byId('bulk-skin-variant').value } : null
      if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (const byte of bytes) binary += String.fromCharCode(byte)
        skin.data = btoa(binary)
      } else if (skin) skin.url = url
      apply.disabled = true
      output.textContent = 'Applying changes…'
      const results = await api.bulkAppearance(ids, { skin, cape: cape || null })
      output.textContent = results.map(result => {
        const account = state.accounts.find(item => item.id === result.id)
        return `${account ? displayAccount(account) : result.id}: ${result.status} — ${result.message}`
      }).join('\n')
    } catch (error) { output.textContent = error.message }
    finally { apply.disabled = false }
  })
}
