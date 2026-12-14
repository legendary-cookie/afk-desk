const povMath = require('../assets/pov-math.js')
const { boundedAction, queueInventoryAction } = require('./inventory-action.cjs')
const hud = require('./hud.cjs')
const { tokenCache } = require('../core/token-cache.cjs')
const { isWithinSchedule, deferSafety, installSafety } = require('./safety.cjs')
const path = require('node:path')
const { sampleGrid, goalPosition, entityType, PALETTE } = require('./minimap.cjs')
const { randomUUID } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { profilePath, validateProfileId } = require('./profile-path.cjs')
const { applyProtocolFixes } = require('./protocol-fixes.cjs')
const { installPacketFilter, tuneGameSocket } = require('./packet-filter.cjs')
const { createProxyConnect } = require('./proxy-connect.cjs')
const { ResourcePackLoader, normalizePackEvent, discoverLauncherPackDirs, resolveSystemAppData } = require('./resource-pack.cjs')
const { HostPolicyError } = require('./net-policy.cjs')
const { INPUTS } = require('./macro/contract.cjs')
const {
  CONFIGURATION_PACKET_NAMES,
  installMovementPacketCompatibility,
  installModernPlayerInputCompatibility,
  quantizeLookDelta,
  roundDiagnostic,
  vectorSnapshot,
  vectorDelta,
  safeMovementFlags,
  snapshotNearbyBlocks,
  snapshotNearbyEntities
} = require('./movement-compatibility.cjs')
applyProtocolFixes()
const mineflayer = require('mineflayer')
const { Vec3 } = require('vec3')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const { normalizeVersionSelection } = require('./version-support.cjs')
const { moddedBotOptions, installModdedCompatibility, installCustomChannels, normalizeModdedProfile } = require('./modded-compatibility.cjs')
const { BASE_VIEW_DISTANCE, IDLE_VIEW_DISTANCE, MAX_VIEW_DISTANCE } = require('./view-distance.cjs')
const VIEW_DISTANCE_DECAY_MS = 60_000
const TELEMETRY_COALESCE_MS = 250

const CHEST_NAMES = new Set(['chest', 'trapped_chest', 'barrel'])
const ARMOR_SLOT_TYPES = new Map([[5, 'helmet'], [6, 'chestplate'], [7, 'leggings'], [8, 'boots'], [45, 'off-hand']])
const EQUIPMENT_DESTINATION_SLOTS = new Map([['head', 5], ['torso', 6], ['legs', 7], ['feet', 8], ['off-hand', 45]])
const WATER_NAMES = new Set(['water', 'flowing_water'])
const WATERLIKE_NAMES = new Set(['bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant'])
const FLOW_DIRECTIONS = [[0, 1], [-1, 0], [0, -1], [1, 0]]
const FLUID_CONTACT_GRACE_MS = 750
const MOVEMENT_INPUTS = new Set(['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'])
const INPUT_NAMES = new Set(INPUTS)
const WALK_CONTROLS = new Set(['forward', 'back', 'left', 'right'])
const HOTBAR_FIRST_SLOT = 36
const HOTBAR_LAST_SLOT = 44
const PHYSICS_LINGER_MS = 200
const DIG_REPEAT_MS = 100
const WALK_POLL_MS = 50
const WALK_BLOCKS_PER_POLL = 0.1
const WALK_MIN_TIMEOUT_MS = 2000
const WALK_STALL_MS = 2000
const WALK_STALL_EPSILON = 0.01
const CHEST_SCAN_INTERVAL = 5000
const DEFAULT_AUTO_DEPOSIT_RANGE = 5
const MAX_AUTO_DEPOSIT_RANGE = 16
const MESSAGE_CONFIRMATION_MS = 20_000
const AUTOMATIC_SWITCH_COOLDOWN_MS = 60_000
const SERVER_CHANGE_RETRY_DELAYS = [15, 30, 60, 120, 300]
const DEFAULT_SERVER_CHANGE_KICK_PATTERN = /kicked from|you were sent to|server .* (?:restart|closed|down)|connection error|could not connect to a default or fallback server|lost connection to/i
class BotManager {
  constructor({
    profilesPath,
    secretBox,
    emit,
    createBot = mineflayer.createBot,
    scheduleReconnectTimer = setTimeout,
    clearReconnectTimer = clearTimeout,
    scheduleNetworkTimer = setTimeout,
    clearNetworkTimer = clearTimeout,
    scheduleAntiAfkTimer = setTimeout,
    clearAntiAfkTimer = clearTimeout,
    random = Math.random,
    diagnose = () => {},
    resourcePackLoader,
    appDataPath = resolveSystemAppData(process.env, path.dirname(profilesPath)),
    userProfile = require('node:os').homedir(),
    useLauncherPackCache = () => true,
    viewDistance = () => IDLE_VIEW_DISTANCE,
    containerClickDelay = null
  }) {
    this.profilesPath = profilesPath
    this.secretBox = secretBox
    this.emit = emit
    this.createBot = createBot
    this.scheduleReconnectTimer = scheduleReconnectTimer
    this.clearReconnectTimer = clearReconnectTimer
    this.scheduleNetworkTimer = scheduleNetworkTimer
    this.clearNetworkTimer = clearNetworkTimer
    this.scheduleAntiAfkTimer = scheduleAntiAfkTimer
    this.clearAntiAfkTimer = clearAntiAfkTimer
    this.random = random
    this.diagnose = diagnose
    this.viewDistance = typeof viewDistance === 'function' ? viewDistance : () => IDLE_VIEW_DISTANCE
    this.containerClickDelay = typeof containerClickDelay === 'function'
      ? containerClickDelay
      : () => 75 + Math.round(this.random() * 85)
    this.useLauncherPackCache = typeof useLauncherPackCache === 'function' ? useLauncherPackCache : () => useLauncherPackCache !== false
    this.resourcePackLoader = resourcePackLoader || new ResourcePackLoader({ cacheDir: path.join(path.dirname(profilesPath), 'resource-packs'), externalCacheDirs: discoverLauncherPackDirs({ appData: appDataPath, userProfile }) })
    this.sessions = new Map()
    this.reconnects = new Map()
    this.nextAutomaticServerSwitchAt = 0
    this.nextWorldBlockRevision = 0
  }

  connect(account, { reconnecting = false } = {}) {
    validateProfileId(account?.id)
    const profilesFolder = profilePath(this.profilesPath, account.identityId || account.id)
    if (this.sessions.has(account.id)) throw new Error('This account is already connecting or online.')
    const reconnectState = this.reconnects.get(account.id) || { attempts: 0, timer: null, manual: false }
    if (reconnectState.timer) this.clearReconnectTimer(reconnectState.timer)
    reconnectState.timer = null
    reconnectState.manual = false
    reconnectState.account = account
    this.reconnects.set(account.id, reconnectState)
    if (Date.now() < (reconnectState.cooldownUntil || 0) || !isWithinSchedule(account)) {
      reconnectState.safetyPause ||= 'schedule'
      deferSafety(this, account, reconnectState)
      return { id: account.id }
    }
    reconnectState.safetyPause = false

    const explicitVersion = normalizeVersionSelection(account.version)
    // Auto must negotiate against the current server. A previously successful
    // version (including one from a peer account) can become stale after an update.
    const connectionVersion = explicitVersion
    const modLog = (message) => this.emit('log', account.id, { kind: 'system', message, at: Date.now() })
    const bot = this.createBot({
      host: account.host,
      port: Number(account.port) || 25565,
      username: account.username,
      auth: 'microsoft',
      version: connectionVersion || false,
      profilesFolder: tokenCache(profilesFolder, this.secretBox),
      connect: createProxyConnect(account.proxy, { host: account.host, port: Number(account.port) || 25565 }),
      hideErrors: true,
      checkTimeoutInterval: 45_000,
      viewDistance: this.viewDistance(),
      onMsaCode: (code) => this.emit('login-code', account.id, normalizeLoginCode(code)),
      ...moddedBotOptions(account, modLog)
    })
    installModdedCompatibility(bot._client, { ...account, version: connectionVersion }, modLog)
    installCustomChannels(bot._client, account, modLog)
    installPacketFilter(bot._client)
    tuneGameSocket(bot._client?.socket)
    bot._client?.on?.('connect', () => tuneGameSocket(bot._client?.socket))
    installMovementPacketCompatibility(bot)
    installModernPlayerInputCompatibility(bot)

    const session = {
      bot,
      sessionId: randomUUID(),
      inputClaims: new Map(),
      inputActionTimers: new Map(),
      account: { ...account },
      moddedProfile: normalizeModdedProfile(account),
      antiAfkTimer: null,
      telemetryTimer: null,
      telemetryThrottleTimer: null,
      viewDistanceDecayTimer: null,
      chestScanTimer: null,
      lastChestScanKey: '',
      connectionTimer: null,
      reconnectResetTimer: null,
      networkRecoveryTimer: null,
      physicsRestoreTimer: null,
      manualControlTimers: new Map(),
      antiAfkActionTimers: new Set(),
      messageTimers: new Set(),
      automaticServerSwitches: new Map(),
      ready: false,
      switching: false,
      depositing: false,
      depositRevision: 0,
      activeDepositContainer: null,
      inventoryAction: false,
      inventoryQueue: Promise.resolve(),
      joinMessageSent: false,
      joinedAt: Date.now(),
      lastDepositAt: 0,
      pendingMessageConfirmation: null,
      serverChangeRetryTimer: null,
      serverChangeRetryAttempts: 0,
      serverChangeRetryStartedAt: 0,
      lastDimension: null,
      worldReadyAt: 0,
      nearestChest: null,
      fluidMotion: {
        status: account.environmentalMovement === false ? 'disabled' : 'checking',
        serverCorrections: 0,
        stalledCorrections: 0
      },
      pendingServerPosition: null,
      lastMovementDiagnosticAt: 0,
      identityKey: '',
      telemetryKey: '',
      resourcePack: null,
      worldBlockCache: null,
      versionReported: false,
      versionConfirmed: false
    }
    bot.__afkDeskEnchantmentsById = new Map()
    bot._client?.on?.('registry_data', (packet) => {
      if (String(packet?.id || '').replace(/^minecraft:/, '') !== 'enchantment' || !Array.isArray(packet?.entries)) return
      bot.__afkDeskEnchantmentsById = new Map(packet.entries.map((entry, id) => [id, String(entry?.key || '').replace(/^minecraft:/, '')]).filter(([, name]) => name))
      this.diagnose({ event: 'enchantment_registry', accountId: account.id, version: bot.version || account.version || 'auto', entries: [...bot.__afkDeskEnchantmentsById.entries()] })
    })
    bot.__afkDeskPacketDiagnostic = (entry) => this.diagnose({ ...entry, accountId: account.id, version: bot.version || account.version || 'auto' })
    for (const packetName of CONFIGURATION_PACKET_NAMES) {
      bot._client?.on?.(packetName, () => {
        bot.__afkDeskPacketDiagnostic({ event: 'protocol_packet', direction: 'in', name: packetName, at: Date.now() })
      })
    }
    bot.physicsEnabled = account.environmentalMovement !== false
    this.sessions.set(account.id, session)
    installSafety(this, account, session, reconnectState)
    for (const event of ['blockUpdate', 'chunkColumnLoad', 'chunkColumnUnload', 'respawn']) {
      bot.on(event, () => this.invalidateWorldSnapshot(account.id, session))
    }
    this.status(account.id, 'connecting', reconnecting ? `Reconnect attempt ${reconnectState.attempts}…` : `Connecting to ${account.host}…`)
    session.connectionTimer = this.scheduleNetworkTimer(() => {
      session.connectionTimer = null
      if (!this.sessions.has(account.id) || session.ready) return
      const seconds = boundedNumber(account.connectTimeoutSeconds, 5, 300, 60)
      session.lastNetworkReason = `ETIMEDOUT: The connection did not finish within ${seconds} seconds.`
      this.emit('log', account.id, { kind: 'error', message: `Network error (ETIMEDOUT): The connection did not finish within ${seconds} seconds. Auto-reconnect will retry.`, at: Date.now() })
      bot.end('connectTimeout')
    }, boundedNumber(account.connectTimeoutSeconds, 5, 300, 60) * 1000)

    bot._client?.on?.('start_configuration', () => {
      session.switching = true
      session.worldReadyAt = 0
      // A server transfer re-enters the configuration state without emitting a
      // new login packet. Mineflayer normally sends client settings on login,
      // so resend them here as vanilla does for the new configuration session.
      queueMicrotask(() => {
        if (this.sessions.get(account.id) !== session || !session.switching) return
        try { bot.setSettings?.({}) } catch {}
      })
      this.status(account.id, 'connected', 'Switching servers…')
    })

    const markReady = () => {
      if (!this.sessions.has(account.id)) return
      const completedSwitch = session.switching
      if (session.ready && !completedSwitch) return
      const firstReady = !session.ready
      session.ready = true
      session.switching = false
      if (session.connectionTimer) this.clearNetworkTimer(session.connectionTimer)
      session.connectionTimer = null
      if (session.reconnectResetTimer) this.clearNetworkTimer(session.reconnectResetTimer)
      session.reconnectResetTimer = this.scheduleNetworkTimer(() => {
        session.reconnectResetTimer = null
        if (this.sessions.get(account.id) === session && session.ready && !session.switching) {
          reconnectState.attempts = 0
          if (!session.versionConfirmed && bot.version) {
            session.versionConfirmed = true
            this.emit('version', account.id, { version: String(bot.version).slice(0, 32), automatic: !account.version, stable: true })
          }
        }
      }, boundedNumber(account.reconnectResetDelay, 5, 3600, 60) * 1000)
      this.status(account.id, 'online', `Online as ${bot.username}`)
      if (!session.versionReported && bot.version) {
        session.versionReported = true
        this.emit('version', account.id, { version: String(bot.version).slice(0, 32), automatic: !account.version, stable: false })
      }
      emitIdentity()
      emitTelemetry()
      if (!session.telemetryTimer) session.telemetryTimer = setInterval(emitTelemetry, 2000)
      if (!session.chestScanTimer) {
        void this.refreshChest(account.id)
        session.nextChestScanAt = Date.now() + CHEST_SCAN_INTERVAL
        session.chestScanTimer = setInterval(() => { session.nextChestScanAt = Date.now() + CHEST_SCAN_INTERVAL; void this.refreshChest(account.id) }, CHEST_SCAN_INTERVAL)
      }
      if (firstReady && account.antiAfk !== false) this.enableAntiAfk(account.id, account)
      if (firstReady && account.joinMessage && !session.joinMessageSent) {
        session.joinMessageSent = true
        this.scheduleMessage(account.id, account.joinMessage, account.messageDelay, { kind: 'join' })
      }
    }

    bot._client?.on?.('finish_configuration', () => {
      if (session.switching) this.status(account.id, 'connected', 'Joining world…')
    })

    // Mineflayer applies this packet before emitting forcedMove. Prepending lets
    // diagnostics retain the client position and velocity that caused a server
    // correction without recording credentials, chat, or inventory contents.
    bot._client?.prependListener?.('position', (packet) => {
      session.pendingServerPosition = {
        at: Date.now(),
        clientPosition: vectorSnapshot(bot.entity?.position),
        serverPosition: vectorSnapshot(packet),
        velocity: vectorSnapshot(bot.entity?.velocity),
        onGround: bot.entity?.onGround === true,
        collidedHorizontally: bot.entity?.isCollidedHorizontally === true,
        collidedVertically: bot.entity?.isCollidedVertically === true,
        flags: safeMovementFlags(packet?.flags),
        teleportId: Number.isFinite(Number(packet?.teleportId)) ? Number(packet.teleportId) : null,
        lastSent: bot.__afkDeskMovementTrace?.lastSent || null
      }
    })

    const emitIdentity = () => {
      const player = bot.player || bot.players?.[bot.username]
      const identity = {
        username: String(bot.username || bot._client?.username || '').slice(0, 16),
        uuid: String(bot.uuid || bot._client?.uuid || player?.uuid || '').replace(/-/g, '').toLowerCase(),
        skinUrl: normalizeSkinUrl(player?.skinData?.url)
      }
      const key = JSON.stringify(identity)
      if (!identity.username || key === session.identityKey) return
      session.identityKey = key
      this.emit('identity', account.id, identity)
    }

    const emitTelemetry = () => {
      if (session.telemetryThrottleTimer) {
        clearTimeout(session.telemetryThrottleTimer)
        session.telemetryThrottleTimer = null
      }
      if (!this.sessions.has(account.id)) return
      const snapshot = buildTelemetry(bot, session.nearestChest, session.account.environmentalMovement, session.fluidMotion, session.resourcePack)
      snapshot.safetyStatus = this.rejoinStatus?.(session) || session.safetyStatus || null
      this.updateRejoinStatus(account.id, session)
      const { at: _at, ...stableSnapshot } = snapshot
      const key = JSON.stringify(stableSnapshot)
      if (key === session.telemetryKey) return
      session.telemetryKey = key
      this.emit('telemetry', account.id, snapshot)
    }

    const scheduleTelemetry = () => {
      if (session.telemetryThrottleTimer || !this.sessions.has(account.id)) return
      session.telemetryThrottleTimer = setTimeout(() => {
        session.telemetryThrottleTimer = null
        emitTelemetry()
      }, TELEMETRY_COALESCE_MS)
      session.telemetryThrottleTimer.unref?.()
    }

    hud.installHud(bot, scheduleTelemetry)
    const requestRejoin = () => this.requestServerChange(account.id, session)
    for (const packet of ['login', 'respawn']) bot._client?.on?.(packet, requestRejoin)
    // Tab-list and scoreboard text change constantly (player counts, TPS) and are not a server switch.

    bot.on('login', () => {
      const dimension = bot.game?.dimension
      this.requestServerChange(account.id, session)
      if (dimension != null) session.lastDimension = dimension
      if (session.switching) markReady()
      else if (!session.ready) this.status(account.id, 'connected', 'Authenticated. Joining world…')
      emitIdentity()
    })
    const markWorldReady = () => { session.worldReadyAt ||= Date.now() }
    bot.on('entitySpawn', (entity) => { if (entity?.type === 'player' && entity.username && entity.username !== bot.username) this.emit('playerAppears', account.id, { username: entity.username }) })
    bot.on('playerJoined', (player) => { if (player?.username === bot.username) { markWorldReady(); emitIdentity() } })
    bot.on('playerUpdated', (player) => { if (player?.username === bot.username) { markWorldReady(); emitIdentity() } })
    bot.on('health', () => { markWorldReady(); emitTelemetry() })
    bot.on('physicsTick', () => {
      if (session.account.environmentalMovement !== false) inspectFluidCurrent(bot, session.fluidMotion)
    })
    bot.inventory?.on?.('updateSlot', scheduleTelemetry)
    bot.on('windowOpen', (window) => {
      if (session.depositing) return
      const snapshot = buildWindowSnapshot(window, bot.registry, bot.__afkDeskEnchantmentsById, session.resourcePack)
      this.emit('window', account.id, snapshot)
      const emitWindow = () => this.emit('window', account.id, buildWindowSnapshot(window, bot.registry, bot.__afkDeskEnchantmentsById, session.resourcePack))
      this.diagnose({
        event: 'server_window_open',
        accountId: account.id,
        title: snapshot.title,
        size: snapshot.size,
        resourceArt: Boolean(snapshot.resourceTitle),
        resourceModels: snapshot.slots.filter((item) => item.resourceModel).slice(0, 54).map((item) => ({ slot: item.slot, model: item.resourceModel }))
      })
      window?.on?.('updateSlot', emitWindow)
    })
    bot.on('resourcePack', async (first, second) => {
      const pack = normalizePackEvent(first, second)
      if (!pack.url) {
        this.emit('log', account.id, { kind: 'error', message: 'The server offered a resource pack without a usable HTTP address.', at: Date.now() })
        rejectResourcePack(bot, first, second, pack.hash)
        return
      }
      const host = safeUrlHost(pack.url)
      // Pack downloads use the global fetch, which cannot be routed through the account's
      // SOCKS/HTTP proxy. Fetching directly would reveal the user's real IP to a
      // server-chosen host, so skip the download unless the account opts in.
      // The bot never needs the pack to play (it only supplies menu artwork), so
      // still answer "accepted": declining makes many servers kick the account.
      if (session.account.proxy?.enabled && session.account.allowDirectPackDownload !== true) {
        const message = 'Server resource pack not downloaded: this account uses a proxy and the download would bypass it. The pack was accepted so the server will not kick; custom menu art is off. Enable "allow direct pack download" for this account to load it.'
        this.emit('log', account.id, { kind: 'system', message, at: Date.now() })
        this.diagnose({ event: 'resource_pack_skipped_proxy', accountId: account.id, host })
        bot.acceptResourcePack?.()
        return
      }
      this.emit('log', account.id, { kind: 'system', message: `Loading server resource pack from ${host}…`, at: Date.now() })
      try {
        session.resourcePack = await this.resourcePackLoader.load(pack.url, pack.hash, { allowPrivateHosts: session.account.allowPrivatePackHosts === true, useLauncherPackCache: this.useLauncherPackCache() !== false })
        bot.acceptResourcePack?.()
        session.telemetryKey = ''
        emitTelemetry()
        if (bot.currentWindow && !session.depositing) this.emit('window', account.id, buildWindowSnapshot(bot.currentWindow, bot.registry, bot.__afkDeskEnchantmentsById, session.resourcePack))
        this.emit('log', account.id, { kind: 'system', message: 'Server resource pack loaded. Custom menu art is enabled.', at: Date.now() })
        this.diagnose({ event: 'resource_pack_loaded', accountId: account.id, source: session.resourcePack.source, sha1: session.resourcePack.sha1 })
      } catch (error) {
        const reason = String(error?.message || error).slice(0, 120)
        if (error instanceof HostPolicyError) {
          // Blocked by our own destination policy (e.g. a private/loopback host):
          // treat like the proxy case and accept without loading so the server
          // does not kick the account.
          bot.acceptResourcePack?.()
          this.emit('log', account.id, { kind: 'system', message: `Server resource pack not downloaded: ${String(error.message).slice(0, 160)} The pack was accepted so the server will not kick; custom menu art is off.`, at: Date.now() })
          this.diagnose({ event: 'resource_pack_skipped_policy', accountId: account.id, host, message: String(error.message).slice(0, 180) })
          return
        }
        bot.acceptResourcePack?.()
        this.emit('log', account.id, { kind: 'system', message: `Server resource pack could not be loaded (${reason}); accepted without custom menu art so the server will not kick.`, at: Date.now() })
        this.diagnose({ event: 'resource_pack_unavailable', host, reason })
      }
    })
    bot.on('windowClose', () => {
      if (!session.depositing) this.emit('window', account.id, { open: false })
    })
    bot.on('spawn', markReady)
    bot.on('forcedMove', () => {
      const wasReady = session.ready
      markReady()
      if (wasReady && session.fluidMotion.status === 'flowing') {
        recordFluidCorrection(session.fluidMotion, session.pendingServerPosition?.serverPosition)
      }
      if (wasReady && session.account.environmentalMovement !== false) {
        this.emitMovementDiagnostic(account.id, session)
      }
    })
    bot.on('respawn', () => {
      session.worldReadyAt = 0
      markReady()
      this.requestServerChange(account.id, session)
    })
    bot.on('messagestr', (message, _position, originalMessage) => {
      this.handleMessageConfirmation(account.id, session, String(message || ''))
      markWorldReady()
      markReady()
      const formatted = originalMessage?.toMotd?.() || message
      this.emit('log', account.id, { kind: 'chat', message, segments: parseInteractiveChat(originalMessage, message, formatted), at: Date.now() })
    })
    bot.on('kicked', (reason) => {
      session.lastKickReason = formatReason(reason)
      this.emit('log', account.id, { kind: 'error', message: `Kicked: ${session.lastKickReason}`, at: Date.now() })
    })
    bot.on('error', (error) => {
      const diagnostic = describeNetworkError(error)
      if (!diagnostic.retryable) {
        this.emit('log', account.id, { kind: 'error', message: String(error?.message || error).slice(0, 180), at: Date.now() })
        return
      }
      session.lastNetworkReason = `${diagnostic.code}: ${diagnostic.message}`
      const key = `${diagnostic.code}:${diagnostic.message}`
      const now = Date.now()
      if (key !== session.lastNetworkKey || now - (session.lastNetworkAt || 0) > 2000) {
        this.emit('log', account.id, { kind: 'error', message: `Network error (${diagnostic.code}): ${diagnostic.message} Auto-reconnect will retry.`, at: now })
        session.lastNetworkKey = key
        session.lastNetworkAt = now
      }
      if ((reconnectState.account || account).autoReconnect !== false && !reconnectState.manual && !session.networkRecoveryTimer) {
        session.networkRecoveryTimer = this.scheduleNetworkTimer(() => {
          session.networkRecoveryTimer = null
          if (this.sessions.get(account.id) === session) bot.end('networkError')
        }, 1000)
      }
    })
    bot.on('end', (reason) => {
      if (this.sessions.get(account.id) !== session) return
      this.clearSession(account.id, session)
      // Use the latest saved config, not the one captured at connect time (see updateAccountConfig).
      const currentAccount = reconnectState.account || account
      if (reconnectState.safetyPause && !reconnectState.manual && (reconnectState.safetyPause !== 'health' || (reconnectState.account || account).autoReconnect !== false)) {
        deferSafety(this, currentAccount, reconnectState)
      } else if (currentAccount.autoReconnect !== false && !reconnectState.manual) {
        this.scheduleReconnect(currentAccount, session.lastKickReason || session.lastNetworkReason || reason)
      } else {
        if (!(reconnectState.cooldownUntil > Date.now())) this.reconnects.delete(account.id)
        this.status(account.id, 'offline', reason ? `Disconnected: ${reason}` : 'Disconnected')
      }
    })
  }

  disconnect(id) {
    const reconnectState = this.reconnects.get(id)
    if (reconnectState) {
      reconnectState.manual = true
      if (reconnectState.timer) this.clearReconnectTimer(reconnectState.timer)
    }
    const session = this.sessions.get(id)
    if (!session) {
      this.status(id, 'offline', 'Disconnected')
      if (reconnectState && !(reconnectState.cooldownUntil > Date.now())) this.reconnects.delete(id)
      return
    }
    // Detach before quit: its end event may be synchronous or arrive after a new connection.
    this.clearSession(id, session)
    try {
      session.bot.quit('Disconnected from AFK Desk')
    } finally {
      if (!this.sessions.has(id)) this.status(id, 'offline', 'Disconnected')
      if (reconnectState && this.reconnects.get(id) === reconnectState && !(reconnectState.cooldownUntil > Date.now())) this.reconnects.delete(id)
    }
  }

  // Replace the account config used by future reconnects for `account.id`. A live
  // session is never dropped: a changed destination applies to the next connect, and
  // disabling auto-reconnect cancels any pending retry (a live session just stops
  // retrying once it ends). Returns false when the id has no reconnect state.
  // Applies a new view distance to bots already online (settings changed).
  setViewDistance(chunks, { onlyElevated = false } = {}) {
    for (const session of this.sessions.values()) {
      if (onlyElevated && !session.viewDistanceDecayTimer) continue
      const bot = session.bot
      if (!bot?.entity || typeof bot.setSettings !== 'function' || bot.settings?.viewDistance === chunks) continue
      try { bot.setSettings({ viewDistance: chunks }) } catch {}
    }
  }

  elevateViewDistance(id, neededChunks) {
    const session = this.sessions.get(id)
    const bot = session?.bot
    if (!bot?.entity || typeof bot.setSettings !== 'function') return
    const target = Math.max(IDLE_VIEW_DISTANCE, Math.min(MAX_VIEW_DISTANCE, Math.round(Number(neededChunks) || BASE_VIEW_DISTANCE)))
    const current = Number(bot.settings?.viewDistance) || 0
    if (current < target) {
      try { bot.setSettings({ viewDistance: target }) } catch {}
    }
    if (session.viewDistanceDecayTimer) clearTimeout(session.viewDistanceDecayTimer)
    session.viewDistanceDecayTimer = setTimeout(() => {
      session.viewDistanceDecayTimer = null
      if (this.sessions.get(id) !== session || !bot?.entity || typeof bot.setSettings !== 'function') return
      const idle = this.viewDistance()
      if ((Number(bot.settings?.viewDistance) || 0) > idle) {
        try { bot.setSettings({ viewDistance: idle }) } catch {}
      }
    }, VIEW_DISTANCE_DECAY_MS)
    session.viewDistanceDecayTimer.unref?.()
  }

  updateAccountConfig(account) {
    validateProfileId(account?.id)
    const state = this.reconnects.get(account.id)
    if (!state) return false
    state.account = { ...account }
    const session = this.sessions.get(account.id)
    if (session) {
      const pendingMessage = session.pendingMessageConfirmation?.message || session.serverChangeRetryMessage
      if ((pendingMessage && pendingMessage !== account.joinMessage && pendingMessage !== account.serverChangeMessage) || account.serverChangeRetryMinutes === 0) this.clearServerChangeRetry(account.id, session)
      session.account = { ...session.account, ...account }
    }
    if (account.autoReconnect === false && (!state.safetyPause || state.safetyPause === 'health')) {
      if (state.timer) this.clearReconnectTimer(state.timer)
      state.timer = null
      if (!this.sessions.has(account.id)) {
        if (!(state.cooldownUntil > Date.now())) this.reconnects.delete(account.id)
        this.status(account.id, 'offline', 'Auto-reconnect disabled.')
      }
    }
    return true
  }

  scheduleReconnect(account, reason) {
    const state = this.reconnects.get(account.id) || { attempts: 0, timer: null, manual: false, account }
    state.attempts += 1
    const maximum = Math.max(0, Number(account.autoReconnectMaxAttempts) || 0)
    if (maximum > 0 && state.attempts > maximum) {
      this.reconnects.delete(account.id)
      this.status(account.id, 'offline', `Auto-reconnect stopped after ${maximum} attempts.`)
      return
    }
    const delay = jitterReconnectDelay(reconnectDelaySeconds(account, reason, state.attempts), this.random, reconnectFloorSeconds(account, reason))
    state.manual = false
    state.account = account
    this.status(account.id, 'reconnecting', `Disconnected${reason ? `: ${String(reason).slice(0, 90)}` : ''}. Retrying in ${delay}s…`)
    state.timer = this.scheduleReconnectTimer(() => {
      state.timer = null
      if (state.manual || this.sessions.has(account.id) || this.reconnects.get(account.id) !== state || state.account?.autoReconnect === false) return
      try { this.connect(state.account, { reconnecting: true }) }
      catch (error) {
        this.emit('log', account.id, { kind: 'error', message: `Reconnect failed: ${error.message}`, at: Date.now() })
        this.scheduleReconnect(state.account, error.message)
      }
    }, delay * 1000)
    this.reconnects.set(account.id, state)
  }

  sendChat(id, message) {
    const bot = this.requireOnline(id)
    const trimmed = String(message || '').trim()
    if (!trimmed) return
    // minecraft-protocol's chat path adds the version-specific timestamp,
    // acknowledgement, session, and checksum fields required by modern
    // Velocity backends. A hand-written command-only packet is incomplete.
    bot.chat(trimmed)
    this.emit('log', id, { kind: 'sent', message: trimmed, at: Date.now() })
  }

  async completeChat(id, input) {
    const bot = this.requireOnline(id)
    const text = String(input || '').slice(0, 256)
    if (!text) return []
    if (!text.startsWith('/')) return playerNameSuggestions(bot, text)
    try {
      const matches = await bot.tabComplete(text, true, false, 2500)
      return normalizeChatSuggestions(matches, text)
    } catch {
      return playerNameSuggestions(bot, text)
    }
  }

  control(id, control, duration = 350) {
    const session = this.sessions.get(id)
    const holdFor = Math.max(100, Math.min(Number(duration) || 350, 3000))
    this.setControlState(id, control, true)
    const timer = this.scheduleAntiAfkTimer(() => {
      if (this.sessions.get(id) !== session || session.manualControlTimers.get(control) !== timer) return
      session.manualControlTimers.delete(control)
      this.setControlState(id, control, false)
    }, holdFor)
    session.manualControlTimers.set(control, timer)
  }

  setControlState(id, control, active) {
    const session = this.sessions.get(id)
    const bot = this.requireOnline(id)
    if (!MOVEMENT_INPUTS.has(control)) throw new Error('Unknown movement control.')
    if (typeof active !== 'boolean') throw new Error('Movement state must be true or false.')

    const oldTimer = session.manualControlTimers.get(control)
    if (oldTimer) this.clearAntiAfkTimer(oldTimer)
    session.manualControlTimers.delete(control)
    if (active) {
      this.claimInput(id, control, 'manual')
    } else {
      const heldByManual = this.inputOwners(id, control).includes('manual')
      this.releaseInput(id, control, 'manual')
      // A release nobody owns still clears the key, as it did before input ownership.
      if (!heldByManual && this.inputOwners(id, control).length === 0) {
        bot.setControlState(control, false)
        this.restorePhysicsWhenIdle(session)
      }
    }
    this.diagnose({
      event: 'manual_control', accountId: id, control, active,
      position: vectorSnapshot(bot.entity?.position), velocity: vectorSnapshot(bot.entity?.velocity), at: Date.now()
    })
  }

  // Input ownership: a bot input stays pressed while any owner ('manual', 'antiAfk',
  // 'macro:<runId>') holds it, and an owner can only release its own claim.
  claimInput(id, input, owner) {
    const session = this.sessions.get(id)
    this.requireOnline(id)
    if (!INPUT_NAMES.has(input)) throw new Error('Unknown input.')
    if (typeof owner !== 'string' || !owner) throw new Error('Input owner is required.')
    // Movement does nothing while physics is paused, whoever asks for it.
    if (MOVEMENT_INPUTS.has(input)) this.enableMovementPhysics(session)
    const owners = session.inputClaims.get(input) || new Set()
    if (owners.has(owner)) return
    const isFirstClaim = owners.size === 0
    owners.add(owner)
    session.inputClaims.set(input, owners)
    if (isFirstClaim) this.pressInput(id, session, input)
  }

  releaseInput(id, input, owner) {
    const session = this.sessions.get(id)
    const owners = session?.inputClaims.get(input)
    if (!owners?.delete(owner) || owners.size > 0) return
    session.inputClaims.delete(input)
    this.stopInput(id, session, input)
  }

  releaseOwner(id, owner) {
    const session = this.sessions.get(id)
    if (!session) return
    for (const input of [...session.inputClaims.keys()]) this.releaseInput(id, input, owner)
  }

  inputOwners(id, input) {
    return [...(this.sessions.get(id)?.inputClaims.get(input) || [])]
  }

  pressInput(id, session, input) {
    if (input === 'leftClick') this.repeatOwnedDig(id, session)
    else if (input === 'rightClick') {
      try { session.bot.activateItem() } catch {}
    } else session.bot.setControlState(input, true)
  }

  stopInput(id, session, input) {
    if (input === 'leftClick') {
      const timer = session.inputActionTimers.get(input)
      if (timer) this.clearAntiAfkTimer(timer)
      session.inputActionTimers.delete(input)
      void this.worldAction(id, 'stop-dig').catch(() => {})
    } else if (input === 'rightClick') {
      void this.worldAction(id, 'stop-use').catch(() => {})
    } else {
      try { session.bot.setControlState(input, false) } catch {}
      this.restorePhysicsWhenIdle(session)
    }
  }

  enableMovementPhysics(session) {
    if (session.physicsRestoreTimer) this.clearAntiAfkTimer(session.physicsRestoreTimer)
    session.physicsRestoreTimer = null
    session.bot.physicsEnabled = true
  }

  restorePhysicsWhenIdle(session) {
    if (!this.hasMovementClaims(session)) this.temporarilyEnablePhysics(session, PHYSICS_LINGER_MS)
  }

  hasMovementClaims(session) {
    for (const input of MOVEMENT_INPUTS) {
      if (session.inputClaims.get(input)?.size) return true
    }
    return false
  }

  macroHoldsMovement(session) {
    for (const input of MOVEMENT_INPUTS) {
      for (const owner of session.inputClaims.get(input) || []) {
        if (owner.startsWith('macro:')) return true
      }
    }
    return false
  }

  // Held left click: dig the crosshair block again as soon as the last dig ends.
  repeatOwnedDig(id, session) {
    const isHeld = () => this.sessions.get(id) === session && session.inputClaims.get('leftClick')?.size > 0
    if (!isHeld()) return
    void this.worldAction(id, 'dig-crosshair').catch(() => {}).finally(() => {
      if (!isHeld()) return
      const timer = this.scheduleAntiAfkTimer(() => {
        session.inputActionTimers.delete('leftClick')
        this.repeatOwnedDig(id, session)
      }, DIG_REPEAT_MS)
      session.inputActionTimers.set('leftClick', timer)
    })
  }

  // Yaw and pitch are radians, like Mineflayer and lookDelta.
  lookAbsolute(id, yaw, pitch) {
    const bot = this.requireOnline(id)
    if (!Number.isFinite(Number(yaw)) || !Number.isFinite(Number(pitch))) throw new Error('Yaw and pitch must be numbers.')
    return bot.look(Number(yaw), Math.max(-1.45, Math.min(1.45, Number(pitch))), true)
  }

  lookAtEntity(id, name) {
    const bot = this.requireOnline(id)
    const wanted = String(name ?? '').toLowerCase()
    if (!wanted) throw new Error('An entity name is required.')
    const entity = Object.values(bot.entities || {}).find((candidate) =>
      candidate && candidate !== bot.entity && candidate.position &&
      String(candidate.username || candidate.name || '').toLowerCase().includes(wanted))
    if (!entity) throw codedError('NOT_FOUND', 'Target entity was not found.')
    return bot.lookAt(entity.position.offset(0, Number(entity.height || 1) / 2, 0), true)
  }

  swingArm(id) {
    this.requireOnline(id).swingArm('right')
  }

  // Selects the first stack matching `name`, preferring one already in the hotbar.
  // Otherwise the stack is swapped into the selected hotbar slot. Locked stacks never move.
  async holdItemByName(id, name) {
    const bot = this.requireOnline(id)
    const locked = lockedSlotSet(this.sessions.get(id).account)
    const matches = (bot.inventory?.items?.() || []).filter((item) => itemNameMatches(item, name))
    if (!matches.length) throw codedError('NOT_FOUND', 'Item not found.')
    const inHotbar = matches.find((item) => item.slot >= HOTBAR_FIRST_SLOT && item.slot <= HOTBAR_LAST_SLOT)
    if (inHotbar) {
      await this.worldAction(id, 'select-hotbar', { slot: inHotbar.slot - HOTBAR_FIRST_SLOT })
      return { slot: inHotbar.slot }
    }
    const source = matches.find((item) => !locked.has(Number(item.slot)))
    if (!source) throw codedError('LOCKED_SLOT', 'Every matching inventory stack is locked.')
    const hotbarIndex = Math.max(0, Math.min(Number(bot.quickBarSlot) || 0, 8))
    const target = HOTBAR_FIRST_SLOT + hotbarIndex
    if (locked.has(target)) throw codedError('LOCKED_SLOT', `Hotbar slot ${hotbarIndex + 1} is locked.`)
    await this.moveInventorySlot(id, source.slot, target)
    await this.worldAction(id, 'select-hotbar', { slot: hotbarIndex })
    return { slot: target }
  }

  // Index into the open window's slots, or -1. A slot index is valid when it is in range,
  // empty or not; name and lore selectors match the first stack that contains the text.
  findWindowSlot(id, selector = {}) {
    const bot = this.requireOnline(id)
    const slots = bot.currentWindow?.slots
    if (!slots) return -1
    if (selector.slot != null) {
      const slot = Number(selector.slot)
      return Number.isInteger(slot) && slot >= 0 && slot < slots.length ? slot : -1
    }
    const matches = selector.name
      ? (item) => itemNameMatches(item, selector.name)
      : (item) => itemLoreMatches(item, selector.lore)
    if (!selector.name && !selector.lore) return -1
    return slots.findIndex((item) => item && matches(item))
  }

  // Resolves with the window once one whose plain-text title contains `title` (any case) is open.
  waitForWindow(id, { title, giveUpAfterMs = 10000, signal } = {}) {
    const bot = this.requireOnline(id)
    return new Promise((resolve, reject) => {
      let timer = null
      const finish = (settle, value) => {
        clearTimeout(timer)
        bot.removeListener('windowOpen', onOpen)
        bot.removeListener('end', onEnd)
        signal?.removeEventListener('abort', onAbort)
        settle(value)
      }
      const onOpen = (window) => {
        if (windowTitleMatches(window, title)) finish(resolve, window)
      }
      const onAbort = () => finish(reject, codedError('ABORTED', 'Macro run was aborted.'))
      const onEnd = () => finish(reject, codedError('SESSION_CHANGED', 'Account session changed.'))
      if (signal?.aborted) {
        onAbort()
        return
      }
      bot.on('windowOpen', onOpen)
      bot.on('end', onEnd)
      signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => finish(reject, codedError('TIMEOUT', 'Timed out waiting for the server menu.')), Math.max(0, Number(giveUpAfterMs) || 0))
      if (bot.currentWindow) onOpen(bot.currentWindow)
    })
  }

  // Drops every unlocked stack whose name contains `filter` (all stacks when empty).
  async dropAll(id, { filter, signal } = {}) {
    return this.withInventoryAction(id, async (bot, session, scope) => {
      const locked = lockedSlotSet(session.account)
      const matching = (bot.inventory?.items?.() || []).filter((item) => !filter || itemNameMatches(item, filter))
      const droppable = matching.filter((item) => !locked.has(Number(item.slot)))
      if (matching.length > 0 && droppable.length === 0) throw codedError('LOCKED_SLOT', 'All matching inventory stacks are locked.')
      let dropped = 0
      for (const item of droppable) {
        if (signal?.aborted) throw codedError('ABORTED', 'Macro run was aborted.')
        scope?.check?.()
        if (this.sessions.get(id) !== session || !session.inventoryAction) break
        if (dropped > 0) {
          const pauseMs = Math.max(0, Number(this.containerClickDelay?.()) || 0)
          if (pauseMs > 0) {
            if (scope?.wait) await scope.wait(() => delay(pauseMs))
            else await delay(pauseMs)
          }
          if (signal?.aborted) throw codedError('ABORTED', 'Macro run was aborted.')
          scope?.check?.()
          if (this.sessions.get(id) !== session || !session.inventoryAction) break
        }
        await (scope?.wait ? scope.wait(() => this.dropSlotItems(id, bot, session, item.slot, item.count)) : this.dropSlotItems(id, bot, session, item.slot, item.count))
        dropped += 1
      }
      return { dropped }
    })
  }

  look(id, direction) {
    const bot = this.requireOnline(id)
    const delta = direction === 'left' ? -0.45 : 0.45
    bot.look(bot.entity.yaw + delta, bot.entity.pitch, true)
  }

  lookDelta(id, yawDelta = 0, pitchDelta = 0) {
    const bot = this.requireOnline(id)
    const yawChange = Math.max(-0.7, Math.min(0.7, Number(yawDelta) || 0))
    const pitchChange = Math.max(-0.5, Math.min(0.5, Number(pitchDelta) || 0))
    const yaw = bot.entity.yaw + yawChange
    const pitch = Math.max(-1.45, Math.min(1.45, bot.entity.pitch + pitchChange))
    return bot.look(yaw, pitch, true)
  }

  async dropStack(id, slot) {
    return this.withInventoryAction(id, async (bot, session) => {
      const safeSlot = playerInventorySlot(slot)
      if (lockedSlotSet(session.account).has(safeSlot)) throw new Error('That inventory stack is locked. Unlock it before dropping it.')
      const item = bot.inventory?.slots?.[safeSlot] || bot.inventory?.items?.().find((entry) => entry.slot === safeSlot)
      if (!item) throw new Error('That inventory stack is no longer available.')
      await bot.tossStack(item)
      this.emit('log', id, { kind: 'sent', message: `Dropped ${item.count} × ${item.displayName || item.name}`, at: Date.now() })
    })
  }

  async dropItems(id, slot, requestedCount = 1) {
    return this.withInventoryAction(id, (bot, session) => this.dropSlotItems(id, bot, session, slot, requestedCount))
  }

  async dropSlotItems(id, bot, session, slot, requestedCount) {
    const safeSlot = playerInventorySlot(slot)
    if (lockedSlotSet(session.account).has(safeSlot)) throw new Error('That inventory stack is locked.')
    const item = bot.inventory?.slots?.[safeSlot]
    if (!item) throw new Error('That inventory stack is no longer available.')
    const count = Math.max(1, Math.min(Number(requestedCount) || 1, Number(item.count) || 1))
    if (typeof bot.transfer !== 'function') throw new Error('Exact-slot inventory transfer is unavailable.')
    await bot.transfer({ window: bot.inventory, itemType: item.type, metadata: item.metadata ?? null,
      nbt: item.nbt, count, sourceStart: safeSlot, sourceEnd: safeSlot + 1,
      destStart: -999, destEnd: -999 })
    this.emit('log', id, { kind: 'sent', message: `Dropped ${count} × ${item.displayName || item.name}`, at: Date.now() })
    return { slot: safeSlot, count }
  }

  // Serialized with the other inventory actions; the slot must not be locked.
  async clickInventorySlot(id, slot, { button = 0, mode = 0 } = {}) {
    return this.withInventoryAction(id, async (bot, session) => {
      const safeSlot = playerInventorySlot(slot)
      if (lockedSlotSet(session.account).has(safeSlot)) throw new Error('That inventory stack is locked.')
      await bot.clickWindow(safeSlot, button, mode)
      return { slot: safeSlot }
    })
  }

  async depositSlot(id, slot, requestedCount = 64) {
    return this.withInventoryAction(id, async (bot, session) => {
      const safeSlot = playerInventorySlot(slot)
      if (lockedSlotSet(session.account).has(safeSlot)) throw new Error('That inventory stack is locked.')
      const item = bot.inventory?.slots?.[safeSlot]
      if (!item) throw new Error('That inventory stack is no longer available.')
      const block = findNearestChest(bot, session.account.autoDepositRange)
      if (!block) throw new Error('No visible chest or barrel is in range.')
      const count = Math.max(1, Math.min(Number(requestedCount) || item.count, Number(item.count) || 1))
      const container = await (bot.openContainer || bot.openChest).call(bot, block)
      let transferred
      try {
        if (lockedSlotSet(session.account).has(safeSlot)) throw new Error('That inventory stack is locked.')
        transferred = await transferPlayerSlot(bot, container, safeSlot, count)
      }
      finally { try { container.close() } catch {} }
      const location = chestLocation(bot, block)
      this.emit('log', id, { kind: 'sent', message: `Deposited ${transferred} × ${item.displayName || item.name} at ${location.x}, ${location.y}, ${location.z}.`, at: Date.now() })
      return { slot: safeSlot, count: transferred, location }
    })
  }

  async moveInventorySlot(id, sourceSlot, destinationSlot) {
    return this.withInventoryAction(id, async (bot) => {
      const source = playerInventorySlot(sourceSlot)
      const destination = playerInventorySlot(destinationSlot)
      if (source === destination) throw new Error('Choose a different destination slot.')
      if (!bot.inventory?.slots?.[source]) throw new Error('The source inventory slot is empty.')
      await bot.moveSlotItem(source, destination)
      return { sourceSlot: source, targetSlot: destination }
    })
  }

  async equipInventoryItem(id, slot, requestedDestination) {
    return this.withInventoryAction(id, async (bot) => {
      const sourceSlot = playerInventorySlot(slot)
      const item = bot.inventory?.slots?.[sourceSlot]
      if (!item) throw new Error('That inventory stack is no longer available.')
      const destination = resolveEquipmentDestination(item, requestedDestination)
      if (destination === 'hand' && sourceSlot >= 36 && sourceSlot <= 44) bot.setQuickBarSlot(sourceSlot - 36)
      else await bot.equip(item, destination)
      const targetSlot = destination === 'hand'
        ? 36 + Math.max(0, Math.min(Number(bot.quickBarSlot) || 0, 8))
        : EQUIPMENT_DESTINATION_SLOTS.get(destination)
      return { sourceSlot, targetSlot, destination }
    })
  }

  async withInventoryAction(id, action, options = {}) {
    return queueInventoryAction(this, id, action, options.timeoutMs)
  }

  minimapSnapshot(id, radius, mode) {
    const session = this.sessions.get(id)
    const bot = this.requireOnline(id)
    this.elevateViewDistance(id, BASE_VIEW_DISTANCE)
    const position = bot.entity?.position
    if (!position) throw new Error('World position is not available yet.')
    const now = Date.now()
    if (!session.minimapCache || now - session.minimapCache.at >= 2000) {
      const minY = Number.isFinite(bot.game?.minY) ? bot.game.minY : -64
      const height = Number.isFinite(bot.game?.height) ? bot.game.height : 384
      const grid = sampleGrid({ position, radius, mode, minY, maxY: minY + height - 1,
        getBlock: (x, y, z) => bot.blockAt(new Vec3(x, y, z), false) })
      session.minimapCache = { ...grid, at: now }
    }
    const entities = Object.values(bot.entities || {}).filter(e => e !== bot.entity && e?.position && entityType(e) && Math.abs(e.position.x - position.x) <= 96 && Math.abs(e.position.z - position.z) <= 96).slice(0, 100).map(e => ({ x: e.position.x, z: e.position.z, type: entityType(e) }))
    return { grid: session.minimapCache, palette: PALETTE, position: vectorSnapshot(position), yaw: Number(bot.entity.yaw) || 0, entities, goal: goalPosition(bot.pathfinder?.goal) }
  }

  worldSnapshot(id, radius = 6, blockRefreshMs = 1000) {
    const session = this.sessions.get(id)
    const bot = this.requireOnline(id)
    const center = bot.entity?.position
    if (!center) throw new Error('World position is not available yet.')
    const safeRadius = Math.max(2, Math.min(Math.round(Number(radius) || 6), 128))
    this.elevateViewDistance(id, Math.max(BASE_VIEW_DISTANCE, Math.ceil(safeRadius / 16)))
    const anchor = { x: Math.floor(center.x), y: Math.floor(center.y), z: Math.floor(center.z) }
    const cached = session?.worldBlockCache
    const cacheLifetime = Math.max(100, Math.min(Number(blockRefreshMs) || 1000, 10000))
    let blocks = cached && cached.radius === safeRadius && cached.x === anchor.x && cached.y === anchor.y && cached.z === anchor.z && Date.now() - cached.at < cacheLifetime ? cached.blocks : null
    if (!blocks) {
      blocks = []
      const isFullUnitCube = (b) => {
        if (!Array.isArray(b?.shapes) || b.shapes.length === 0) return true
        if (b.shapes.length !== 1) return false
        const s = b.shapes[0]
        return Array.isArray(s) && s.length === 6 && s[0] === 0 && s[1] === 0 && s[2] === 0 && s[3] === 1 && s[4] === 1 && s[5] === 1
      }
      const isOpaqueFull = (b) => Boolean(
        b && b.boundingBox === 'block' && !b.transparent && isFullUnitCube(b) &&
        !WATER_NAMES.has(b.name) && !WATERLIKE_NAMES.has(b.name) &&
        !/glass|leaves|ice|slab|stairs|fence|wall|door|trapdoor|chest|barrel|bed|banner|carpet|snow|pane|bars|spawner|farmland|dirt_path|soul_sand|sculk_sensor|mud|honey_block|slime_block|hopper|cauldron|anvil|enchanting_table|end_portal_frame|lectern|composter|bell|lantern|chain|campfire|cake/.test(String(b.name || ''))
      )
      const cullHidden = safeRadius > 6 && !isOpaqueFull(bot.blockAt?.(new Vec3(anchor.x, anchor.y + 1, anchor.z), false))
      // At most 16,000 blocks and 594,441 cell probes (8 chunks, nine Y levels).
      // Visit horizontal rings near-to-far so dense worlds retain all nearby sides.
      scan: for (let ring = 0; ring <= safeRadius; ring += 1) {
        for (let y = -4; y <= 4; y += 1) {
          for (let edge = 0; edge < (ring ? ring * 8 : 1); edge += 1) {
            const side = ring ? Math.floor(edge / (ring * 2)) : 0
            const along = ring ? edge % (ring * 2) - ring : 0
            const x = ring ? [along, ring, -along, -ring][side] : 0
            const z = ring ? [-ring, along, ring, -along][side] : 0
            const bx = anchor.x + x, by = anchor.y + y, bz = anchor.z + z
            const block = bot.blockAt?.(new Vec3(bx, by, bz), false)
            if (!block || block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air') continue
            // MoreCulling-style hidden-block culling: skip buried opaque cubes
            // surrounded on all 6 faces by opaque cubes (unreachable by POV rays).
            if (cullHidden && isOpaqueFull(block) &&
                isOpaqueFull(bot.blockAt?.(new Vec3(bx + 1, by, bz), false)) &&
                isOpaqueFull(bot.blockAt?.(new Vec3(bx - 1, by, bz), false)) &&
                isOpaqueFull(bot.blockAt?.(new Vec3(bx, by + 1, bz), false)) &&
                isOpaqueFull(bot.blockAt?.(new Vec3(bx, by - 1, bz), false)) &&
                isOpaqueFull(bot.blockAt?.(new Vec3(bx, by, bz + 1), false)) &&
                isOpaqueFull(bot.blockAt?.(new Vec3(bx, by, bz - 1), false))) {
              continue
            }
            blocks.push({ x: block.position.x, y: block.position.y, z: block.position.z, name: String(block.name).slice(0, 80), solid: block.boundingBox === 'block', water: WATER_NAMES.has(block.name) || WATERLIKE_NAMES.has(block.name), shapes: boundedBlockShapes(block), stateId: Number.isSafeInteger(block.stateId) ? block.stateId : null })
            if (blocks.length >= 16000) break scan
          }
        }
      }
      if (session) {
        session.worldBlockRevision = ++this.nextWorldBlockRevision
        session.worldBlockCache = { ...anchor, radius: safeRadius, blocks, at: Date.now() }
      }
    }
    const entities = Object.values(bot.entities || {}).filter((entity) => entity?.position && entity !== bot.entity && entity.position.distanceTo(center) <= safeRadius * 2).slice(0, 100).map((entity) => ({
      id: Number(entity.id), name: String(entity.username || entity.displayName || entity.name || entity.type || 'entity').slice(0, 80), type: String(entity.type || ''),
      ...worldEntityLabel(entity, bot.registry),
      x: roundDiagnostic(entity.position.x), y: roundDiagnostic(entity.position.y), z: roundDiagnostic(entity.position.z), distance: roundDiagnostic(entity.position.distanceTo(center))
    }))
    return { edition: 'java', radius: safeRadius, renderDistance: safeRadius > 12 ? safeRadius : undefined, position: vectorSnapshot(center), yaw: Number(bot.entity.yaw) || 0, pitch: Number(bot.entity.pitch) || 0, blocks, entities,
      blockRevision: session.worldBlockRevision || 0,
      sneaking: bot.controlState?.sneak === true, eyeHeight: worldEye(bot).y - center.y,
      digging: session.worldDigging && !session.worldDigging.cancelled ? {
        block: session.worldDigging.block, progress: Math.min(.99, Math.max(0, (Date.now() - session.worldDigging.startedAt) / session.worldDigging.durationMs))
      } : null,
      quickBarSlot: Math.max(0, Math.min(Number(bot.quickBarSlot) || 0, 8)),
      heldItem: bot.heldItem ? { name: String(bot.heldItem.name || '').slice(0, 80), displayName: String(bot.heldItem.displayName || bot.heldItem.name || '').slice(0, 100), count: Math.max(0, Math.min(Number(bot.heldItem.count) || 0, 999)) } : null,
      at: Date.now() }
  }

  // Holds a walk input for `owner` until the bot has covered `distance` blocks.
  // Gives up (TIMEOUT) after a speed-based cap, or when the bot stops making progress.
  async walkDistance(id, session, { control, distance, owner, signal }) {
    const bot = session.bot
    const blocks = Number(distance)
    if (!WALK_CONTROLS.has(control) || !Number.isFinite(blocks) || blocks <= 0 || !owner) {
      throw new Error('A movement control, positive distance, and input owner are required.')
    }
    const start = horizontalPosition(bot)
    if (!start) throw new Error('World position is not available yet.')
    const timeoutMs = Math.max(WALK_MIN_TIMEOUT_MS, blocks / WALK_BLOCKS_PER_POLL * WALK_POLL_MS)
    const startedAt = Date.now()
    let lastProgress = { ...start, at: startedAt }
    this.claimInput(id, control, owner)
    try {
      while (true) {
        if (signal?.aborted) throw codedError('ABORTED', 'Macro run was aborted.')
        if (this.sessions.get(id) !== session) throw codedError('SESSION_CHANGED', 'Account session changed.')
        const here = horizontalPosition(bot)
        const now = Date.now()
        if (here && Math.hypot(here.x - start.x, here.z - start.z) >= blocks) return { distance: blocks }
        if (here && Math.hypot(here.x - lastProgress.x, here.z - lastProgress.z) > WALK_STALL_EPSILON) lastProgress = { ...here, at: now }
        if (now - startedAt >= timeoutMs) throw codedError('TIMEOUT', 'Walking took too long.')
        if (now - lastProgress.at >= WALK_STALL_MS) throw codedError('TIMEOUT', 'The bot is not moving; something is blocking it.')
        await delay(WALK_POLL_MS)
      }
    } finally {
      this.releaseInput(id, control, owner)
    }
  }

  async worldAction(id, action, target = {}) {
    const bot = this.requireOnline(id)
    const session = this.sessions.get(id)
    if (action === 'walk') return this.walkDistance(id, session, target)
    if (action === 'stop-dig') {
      if (session.worldDigging) session.worldDigging.cancelled = true
      bot.stopDigging?.()
      session.worldDigging = null
      return { stopped: true }
    }
    if (action === 'stop-use') {
      bot.deactivateItem?.()
      return { stopped: true }
    }
    if (action === 'select-hotbar') {
      const slot = target?.slot
      if (!Number.isInteger(slot) || slot < 0 || slot > 8) throw new Error('Hotbar slot must be an integer from 0 to 8.')
      if (session.worldDigging) {
        session.worldDigging.cancelled = true
        bot.stopDigging?.()
        session.worldDigging = null
      }
      bot.setQuickBarSlot(slot)
      this.emitTelemetry(id)
      return { slot }
    }
    if (bot.currentWindow) throw new Error('Close the server menu before interacting with the world.')
    if (action === 'dig-crosshair') return this.digWorldBlock(id, session, crosshairBlock(bot, true, target.ray), Boolean(target.ray))
    if (action === 'use-crosshair') {
      if (session.worldUsing) throw new Error('A world interaction is already running.')
      const block = crosshairBlock(bot, false, target.ray)
      if (!block) {
        if (bot.registry?.blocksByName?.[bot.heldItem?.name]) throw new Error("Can't place: nothing in reach")
        bot.activateItem()
        return { used: true }
      }
      const face = blockFaceVector(block.face)
      session.worldUsing = true
      let response
      try {
        // false waits for Mineflayer's movement packet, rather than only updating
        // local rotation. Do not let activateBlock turn back to the block centre.
        await boundedAction(scope => scope.wait(() => bot.lookAt(block.intersect, false)), 2000, 'Looking at block')
        if (this.sessions.get(id) !== session) throw new Error('This account is no longer online.')
        if (worldEye(bot).distanceTo(block.intersect) > 5.001) throw new Error('Target is outside interaction range.')
        const heldName = bot.heldItem?.name
        const placed = Boolean(bot.registry?.blocksByName?.[heldName] && (!isInteractiveBlock(block.name) || bot.controlState?.sneak))
        const position = placed ? block.position.plus(face) : block.position
        response = watchWorldUse(bot, block, position, placed)
        sendWorldUse(session, block)
        const message = await response.promise
        return { used: !placed, placed, position, block: placed ? heldName : block.name, message }
      } finally {
        response?.cleanup()
        session.worldUsing = false
        this.invalidateWorldSnapshot(id, session)
      }
    }
    if (action === 'attack-nearest') {
      const entity = Object.values(bot.entities || {}).filter((entry) => entry?.position && entry !== bot.entity).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
      if (!entity || entity.position.distanceTo(bot.entity.position) > 3.5) throw new Error('No nearby entity is in attack range.')
      const aim = entity.position.offset(0, Number(entity.height || 1) / 2, 0)
      const eye = worldEye(bot)
      if (!bot.world?.raycast) throw new Error('World raycasting is not available yet.')
      const obstacle = bot.world.raycast(eye, aim.minus(eye).normalize(), eye.distanceTo(aim))
      if (obstacle) throw new Error('The nearby entity is not visible.')
      await bot.lookAt(aim, true)
      if (this.sessions.get(id) !== session) throw new Error('This account is no longer online.')
      bot.attack(entity)
      return { entityId: entity.id }
    }
    if (action === 'use-held') { bot.activateItem(); return { used: true } }
    const point = new Vec3(Math.floor(Number(target.x)), Math.floor(Number(target.y)), Math.floor(Number(target.z)))
    if (![point.x, point.y, point.z].every(Number.isFinite)) throw new Error('Enter valid target coordinates.')
    const block = bot.blockAt(point, false)
    if (action === 'look-at') { await bot.lookAt(point.offset(0.5, 0.5, 0.5), true); return { position: point } }
    if (action === 'activate-block') { validateVisibleBlock(bot, block); await bot.activateBlock(block); this.invalidateWorldSnapshot(id, session); return { position: point, block: block.name } }
    if (action === 'dig-block') { validateVisibleBlock(bot, block); return this.digWorldBlock(id, session, block, true) }
    if (action === 'walk-to') {
      if (!bot.pathfinder && typeof bot.loadPlugin === 'function') bot.loadPlugin(pathfinder)
      if (!bot.pathfinder) throw new Error('Pathfinder is not loaded.')
      bot.pathfinder.setMovements(new Movements(bot))
      await bot.pathfinder.goto(new goals.GoalNear(point.x, point.y, point.z, Math.max(0, Math.min(Number(target.range) || 1, 8))))
      return { position: point }
    }
    throw new Error('Unknown world action.')
  }

  async digWorldBlock(id, session, block, turnToTarget = false) {
    if (session.worldDigging) throw new Error('Digging is already running.')
    if (!block || ['air', 'cave_air', 'void_air'].includes(block.name)) throw new Error('No visible block is in reach.')
    const operation = { cancelled: false, block: block.name, startedAt: Date.now(), durationMs: Math.max(1, Number(session.bot.digTime?.(block)) || 1000) }
    session.worldDigging = operation
    try {
      if (turnToTarget) {
        await boundedAction(scope => scope.wait(() => session.bot.lookAt(block.intersect || block.position.offset(0.5, 0.5, 0.5), false)), 2000, 'Looking at block')
        if (operation.cancelled || this.sessions.get(id) !== session) return { cancelled: true }
        if (!block.intersect) validateVisibleBlock(session.bot, block)
      }
      // Keep the validated crosshair direction. Mineflayer's ignore mode also
      // installs cancellation synchronously instead of awaiting a look turn.
      operation.startedAt = Date.now()
      await session.bot.dig(block, 'ignore')
      return operation.cancelled ? { cancelled: true } : { position: block.position, block: block.name }
    } catch (error) {
      if (operation.cancelled) return { cancelled: true }
      throw error
    } finally {
      if (session.worldDigging === operation) session.worldDigging = null
      this.invalidateWorldSnapshot(id, session)
    }
  }

  invalidateWorldSnapshot(id, session) {
    if (this.sessions.get(id) !== session) return
    session.worldBlockCache = null
    session.worldBlockRevision = ++this.nextWorldBlockRevision
  }

  setItemLocks(id, slots) {
    const session = this.sessions.get(id)
    if (!session) return
    session.account.lockedInventorySlots = normalizeLockedSlots(slots)
    this.emitTelemetry(id)
  }

  // Server-menu slots only, unless `allowInventory` (macros) also reaches the window's
  // player-inventory section; item locks still apply there.
  async clickWindowSlot(id, slot, { button = 0, mode = 0, allowInventory = false } = {}) {
    const bot = this.requireOnline(id)
    const session = this.sessions.get(id)
    const window = bot.currentWindow
    if (!window) throw new Error('The server menu is no longer open.')
    const requestedSlot = Number(slot)
    if (!Number.isInteger(requestedSlot) || requestedSlot < 0 || requestedSlot > 255) throw new Error('Invalid server-menu slot.')
    if (!Number.isInteger(button) || button < 0 || button > 2 || !Number.isInteger(mode) || mode < 0 || mode > 6) throw new Error('Invalid click type.')
    const safeSlot = requestedSlot
    const inventoryStart = Math.max(0, Number(window.inventoryStart) || window.slots?.length || 0)
    if (safeSlot >= inventoryStart) {
      if (!allowInventory) throw new Error('Only server-menu slots can be clicked here.')
      if (safeSlot >= (window.slots?.length || 0)) throw new Error('Invalid server-menu slot.')
      const locked = lockedGuiSlot(window, safeSlot, mode, lockedSlotSet(session.account), bot.inventory?.inventoryStart)
      if (locked !== null) throw codedError('LOCKED_SLOT', `slot ${locked} is locked`)
    }
    await bot.clickWindow(safeSlot, button, mode)
  }

  closeWindow(id) {
    const bot = this.requireOnline(id)
    if (bot.currentWindow) bot.closeWindow(bot.currentWindow)
  }

  setAutoDeposit(id, enabled, range, config = {}) {
    const session = this.sessions.get(id)
    if (!session) return
    const nextEnabled = enabled === true
    const nextRange = normalizeAutoDepositRange(range ?? session.account.autoDepositRange)
    const nextMode = ['immediate', 'interval', 'inventoryFull', 'intervalOrFull'].includes(config.autoDepositMode) ? config.autoDepositMode : session.account.autoDepositMode || 'immediate'
    const nextInterval = clampNumber(config.autoDepositInterval ?? session.account.autoDepositInterval, 1, 86400, 300)
    const nextThreshold = clampNumber(config.autoDepositFullThreshold ?? session.account.autoDepositFullThreshold, 0, 35, 0)
    const changed = session.account.autoDepositToChest !== nextEnabled || session.account.autoDepositRange !== nextRange || session.account.autoDepositMode !== nextMode || session.account.autoDepositInterval !== nextInterval || session.account.autoDepositFullThreshold !== nextThreshold
    session.account.autoDepositToChest = nextEnabled
    session.account.autoDepositRange = nextRange
    session.account.autoDepositMode = nextMode
    session.account.autoDepositInterval = nextInterval
    session.account.autoDepositFullThreshold = nextThreshold
    if (changed) session.depositRevision += 1
    if (!nextEnabled) {
      try { session.activeDepositContainer?.close() } catch {}
      session.activeDepositContainer = null
      this.emitTelemetry(id)
      if (!session.depositing) void this.refreshChest(id)
      return
    }
    if (!session.depositing) void this.refreshChest(id)
  }

  async refreshChest(id) {
    const session = this.sessions.get(id)
    if (!session?.bot?.entity || session.depositing || session.inventoryAction || session.safetyPending || session.safetyBusy || session.bot.currentWindow) return
    const pos = session.bot.entity.position
    const range = normalizeAutoDepositRange(session.account.autoDepositRange)
    const scanKey = pos ? `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)},${range},${session.worldBlockRevision || 0}` : ''
    const willDeposit = Boolean(session.account.autoDepositToChest && shouldAutoDeposit(session, Date.now()))
    if (scanKey && scanKey === session.lastChestScanKey && !willDeposit) return
    const block = findNearestChest(session.bot, session.account.autoDepositRange)
    session.lastChestScanKey = scanKey
    session.nearestChest = block ? chestLocation(session.bot, block) : null
    this.emitTelemetry(id)
    if (!session.account.autoDepositToChest || !block || !willDeposit) return
    // GrimAC/Carpet parity: never open/click a container while movement keys are held.
    this.releaseOwner?.(id, 'antiAfk')
    if (this.hasMovementClaims?.(session)) return
    const lockedSlots = lockedSlotSet(session.account)
    const items = (session.bot.inventory?.items?.() || []).filter((item) => !lockedSlots.has(Number(item.slot)))
    if (!items.length) return
    session.depositing = true
    const depositRevision = session.depositRevision
    let chest
    let deposited = 0
    try {
      await boundedAction(async scope => {
        chest = await scope.wait(() => Promise.resolve((session.bot.openContainer || session.bot.openChest).call(session.bot, block)).then(opened => {
          // Mineflayer cannot cancel openContainer; close a late response.
          if (scope.signal.aborted) { try { opened?.close() } catch {}; scope.check() }
          return opened
        }))
        session.activeDepositContainer = chest
        const openPauseMs = Math.max(0, Number(this.containerClickDelay?.()) || 0)
        if (openPauseMs > 0) await scope.wait(() => delay(openPauseMs))
        let clicks = 0
        for (const item of items) {
          scope.check()
          if (session.safetyPending || !isDepositActive(session, depositRevision) || this.hasMovementClaims?.(session)) break
          const slot = Number(item.slot)
          if (lockedSlotSet(session.account).has(slot)) continue
          const current = session.bot.inventory?.slots?.[slot]
          if (!current) continue
          if (clicks > 0) {
            const clickPauseMs = Math.max(0, Number(this.containerClickDelay?.()) || 0)
            if (clickPauseMs > 0) await scope.wait(() => delay(clickPauseMs))
            scope.check()
            if (session.safetyPending || !isDepositActive(session, depositRevision) || this.hasMovementClaims?.(session)) break
          }
          deposited += await scope.wait(() => transferPlayerSlot(session.bot, chest, slot, current.count))
          clicks += 1
        }
        if (deposited > 0) {
          session.lastDepositAt = Date.now()
          const { x, y, z } = chestLocation(session.bot, block)
          this.emit('log', id, { kind: 'sent', message: `Deposited ${deposited} items into ${containerLabel(block)} at ${x}, ${y}, ${z}.`, at: Date.now() })
        }
      }, undefined, 'Auto-deposit')
    } catch (error) {
      if (isDepositActive(session, depositRevision)) {
        this.emit('log', id, { kind: 'error', message: `Auto-deposit failed: ${String(error?.message || error).slice(0, 160)}`, at: Date.now() })
      }
    } finally {
      if (session.activeDepositContainer === chest) session.activeDepositContainer = null
      try { chest?.close() } catch {}
      if (!chest && session.bot.currentWindow) {
        try { session.bot.closeWindow(session.bot.currentWindow) } catch {}
      }
      session.depositing = false
      this.emitTelemetry(id)
      if (session.depositRevision !== depositRevision) void this.refreshChest(id)
    }
  }

  emitTelemetry(id) {
    const session = this.sessions.get(id)
    if (!session) return
    const snapshot = buildTelemetry(session.bot, session.nearestChest, session.account.environmentalMovement, session.fluidMotion)
    snapshot.safetyStatus = this.rejoinStatus?.(session) || session.safetyStatus || null
    this.updateRejoinStatus?.(id, session)
    const { at: _at, ...stableSnapshot } = snapshot
    const key = JSON.stringify(stableSnapshot)
    if (key === session.telemetryKey) return
    session.telemetryKey = key
    this.emit('telemetry', id, snapshot)
  }

  getUpcomingRuns(id) {
    const session = this.sessions.get(id)
    if (!session) return []
    const runs = [...(session.upcomingMessages?.values() || [])]
    if (session.antiAfkChatTimer && session.antiAfkChatAt) runs.push({ kind: 'timed-message', label: 'Anti-AFK message', at: session.antiAfkChatAt })
    if (session.serverChangeRetryTimer && session.serverChangeRetryAt) runs.push({ kind: 'server-change-retry', label: 'Server change retry', at: session.serverChangeRetryAt })
    const account = session.account
    if (session.chestScanTimer && account.autoDepositToChest && ['interval', 'intervalOrFull'].includes(account.autoDepositMode)) {
      const due = (session.lastDepositAt || session.joinedAt) + clampNumber(account.autoDepositInterval, 1, 86400, 300) * 1000
      const nextScan = session.nextChestScanAt
      if (Number.isFinite(nextScan)) runs.push({ kind: 'auto-deposit', label: 'Auto-deposit check', at: nextScan + Math.max(0, Math.ceil((due - nextScan) / CHEST_SCAN_INTERVAL)) * CHEST_SCAN_INTERVAL })
    }
    return runs.sort((a, b) => a.at - b.at)
  }

  requestServerChange(id, session) {
    if (this.sessions.get(id) !== session || !session.account.serverChangeMessage) return
    // A rejoin with nothing pending (no queued send, no confirmation or retry timer) is stale: clear it so it can never block a new rejoin.
    const rejoinActive = session.pendingMessageConfirmation || session.serverChangeRetryTimer || session.messageConfirmationTimer || session.queuedServerSwitches?.size
    if (session.serverChangeRetryMessage && !rejoinActive) this.clearServerChangeRetry(id, session)
    else if (session.serverChangeRetryMessage === session.account.serverChangeMessage) return
    if (session.serverChangeRetryMessage) this.clearServerChangeRetry(id, session)
    this.scheduleMessage(id, session.account.serverChangeMessage, session.account.messageDelay, { kind: 'serverChange' })
  }

  scheduleMessage(id, message, delaySeconds = 2, options = {}) {
    const { kind = 'manual' } = typeof options === 'string' ? { kind: options } : options
    const session = this.sessions.get(id)
    if (!session) return
    const automaticSwitch = automaticServerSwitchKey(message)
    session.automaticServerSwitches ||= new Map()
    session.queuedServerSwitches ||= new Map()
    if (automaticSwitch && session.queuedServerSwitches.has(automaticSwitch)) return
    const token = { timers: new Set() }
    if (automaticSwitch) session.queuedServerSwitches.set(automaticSwitch, token)
    if (kind === 'serverChange' || kind === 'join' && automaticSwitch) session.serverChangeRetryMessage = message
    const delay = Math.max(0, Math.min(Number(delaySeconds) || 0, 30)) * 1000
    const startedAt = Date.now()
    const valid = () => this.sessions.get(id) === session && (!automaticSwitch || session.queuedServerSwitches.get(automaticSwitch) === token)
    const schedule = (callback, wait) => {
      const timer = setTimeout(() => {
        token.timers.delete(timer)
        session.messageTimers.delete(timer)
        session.upcomingMessages?.delete(timer)
        if (valid()) callback()
      }, wait)
      token.timers.add(timer)
      session.messageTimers.add(timer)
      session.upcomingMessages ||= new Map()
      session.upcomingMessages.set(timer, { kind: 'timed-message', label: kind === 'join' ? 'Join message' : kind === 'serverChange' ? 'Server change message' : kind === 'antiAfk' ? 'Anti-AFK message' : 'Scheduled message', at: Date.now() + wait })
      if (automaticSwitch) session.serverChangeRetryAt = Date.now() + wait
    }
    const send = () => {
      if (session.switching || automaticSwitch && !session.worldReadyAt && Date.now() - startedAt < 20_000) {
        schedule(send, 500)
        return
      }
      if (automaticSwitch) {
        const now = Date.now()
        const readyAt = session.worldReadyAt || startedAt + 20_000
        const last = session.automaticServerSwitches.get(automaticSwitch)
        const sendAt = Math.max(readyAt + delay, last == null ? 0 : last + AUTOMATIC_SWITCH_COOLDOWN_MS, this.nextAutomaticServerSwitchAt || 0)
        if (sendAt > now) {
          schedule(send, sendAt - now)
          return
        }
        this.nextAutomaticServerSwitchAt = now + 3000
      }
      sendNow()
    }
    const sendNow = () => {
      if (automaticSwitch) session.queuedServerSwitches.delete(automaticSwitch)
      if (kind === 'join' && message !== session.account.joinMessage || kind === 'serverChange' && message !== session.account.serverChangeMessage) return
      if (kind === 'antiAfk' && (session.account.antiAfk === false || !session.account.antiAfkChatEnabled || message !== session.account.antiAfkChatMessage)) return
      const confirm = (kind === 'join' || kind === 'serverChange') && Number(session.account.serverChangeRetryMinutes ?? 30) > 0
      // Install confirmation before chat(): a proxy may answer synchronously.
      if (confirm) this.startMessageConfirmation(id, session, String(message).slice(0, 256))
      if (automaticSwitch) session.automaticServerSwitches.set(automaticSwitch, Date.now())
      try { this.sendChat(id, String(message).slice(0, 256)) }
      catch (error) {
        this.emit('log', id, { kind: 'error', message: `Automatic message failed: ${error.message}`, at: Date.now() })
        if (confirm && session.pendingMessageConfirmation) this.retryServerChange(id, session, session.pendingMessageConfirmation)
      }
      if (!confirm && session.serverChangeRetryMessage === message) this.clearServerChangeRetry(id, session)
    }
    schedule(send, delay)
    this.updateRejoinStatus(id, session)
  }

  startMessageConfirmation(id, session, message) {
    this.clearServerChangeRetry(id, session, false)
    const pending = { message, startedAt: session.serverChangeRetryStartedAt || Date.now() }
    session.serverChangeRetryMessage = message
    session.serverChangeRetryStartedAt = pending.startedAt
    session.serverChangeRetryAttempts = (session.serverChangeRetryAttempts || 0) + 1
    session.pendingMessageConfirmation = pending
    session.serverChangeRetryAt = Date.now() + MESSAGE_CONFIRMATION_MS
    session.messageConfirmationTimer = this.scheduleNetworkTimer(() => {
      session.messageConfirmationTimer = null
      if (this.sessions.get(id) === session && session.pendingMessageConfirmation === pending) this.confirmServerChange(id, session)
    }, MESSAGE_CONFIRMATION_MS)
    this.updateRejoinStatus(id, session)
  }

  handleMessageConfirmation(id, session, message) {
    if (this.sessions.get(id) !== session) return
    const plain = hud.segments(message).map(part => part.text).join('')
    let kickPattern = DEFAULT_SERVER_CHANGE_KICK_PATTERN
    try { if (session.account.serverChangeKickPattern) kickPattern = new RegExp(session.account.serverChangeKickPattern, 'i') } catch {}
    const failed = kickPattern.test(plain) || /could not connect|unable to connect|server is (?:restarting|offline|starting|down)|not online|is currently (?:offline|unavailable)|connection refused|already connecting/i.test(plain)
    if (failed) {
      if (session.pendingMessageConfirmation) this.retryServerChange(id, session, session.pendingMessageConfirmation)
      else this.requestServerChange(id, session)
      return
    }
    const messageSent = session.pendingMessageConfirmation?.message || session.serverChangeRetryMessage
    if (!messageSent) return
    const target = /^\s*\/(?:server|join|play)\s+(\S+)/i.exec(messageSent)?.[1]
    const escaped = target?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const mentionsTarget = escaped && new RegExp(`(?:^|[^a-z0-9_])${escaped}(?![a-z0-9_])`, 'i').test(plain)
    if (/already connected/i.test(plain) || mentionsTarget && /connecting you to|welcome/i.test(plain)) this.confirmServerChange(id, session)
  }

  retryServerChange(id, session, pending) {
    if (this.sessions.get(id) !== session || session.pendingMessageConfirmation !== pending) return
    this.clearServerChangeRetry(id, session, false)
    session.pendingMessageConfirmation = null
    // A positive legacy retry window enables recovery until confirmed.
    if (Number(session.account.serverChangeRetryMinutes ?? 30) === 0) return this.clearServerChangeRetry(id, session)
    const seconds = SERVER_CHANGE_RETRY_DELAYS[Math.min(Math.max(0, session.serverChangeRetryAttempts - 1), SERVER_CHANGE_RETRY_DELAYS.length - 1)]
    const last = session.automaticServerSwitches?.get(automaticServerSwitchKey(pending.message))
    session.serverChangeRetryAt = Math.max(Date.now() + seconds * 1000, last == null ? 0 : last + AUTOMATIC_SWITCH_COOLDOWN_MS)
    session.nextServerChangeRetry = session.serverChangeRetryAt
    const wait = session.serverChangeRetryAt - Date.now()
    this.emit('log', id, { kind: 'info', message: `Server not ready, retrying ${pending.message} in ${Math.ceil(wait / 1000)}s (attempt ${session.serverChangeRetryAttempts + 1})`, at: Date.now() })
    session.serverChangeRetryTimer = this.scheduleNetworkTimer(() => {
      session.serverChangeRetryTimer = null
      if (this.sessions.get(id) !== session || (pending.message !== session.account.joinMessage && pending.message !== session.account.serverChangeMessage)) return this.clearServerChangeRetry(id, session)
      this.scheduleMessage(id, pending.message, 0, { kind: pending.message === session.account.serverChangeMessage ? 'serverChange' : 'join', retry: true })
    }, wait)
    this.updateRejoinStatus(id, session)
  }

  confirmServerChange(id, session) {
    // Being on the target (for example 'already connected') always ends the rejoin state.
    this.clearServerChangeRetry(id, session)
    session.safetyStatus = session.safetyStatus && /^Rejoining/.test(session.safetyStatus) ? null : session.safetyStatus
    this.updateRejoinStatus?.(id, session)
  }

  clearServerChangeRetry(id, session, clearState = true) {
    if (session.messageConfirmationTimer) this.clearNetworkTimer(session.messageConfirmationTimer)
    if (session.serverChangeRetryTimer) this.clearNetworkTimer(session.serverChangeRetryTimer)
    session.messageConfirmationTimer = null
    session.serverChangeRetryTimer = null
    if (clearState) {
      const wasRejoining = Boolean(session.serverChangeRetryMessage)
      for (const token of session.queuedServerSwitches?.values() || []) {
        for (const timer of token.timers) {
          clearTimeout(timer)
          session.messageTimers.delete(timer)
          session.upcomingMessages?.delete(timer)
        }
      }
      session.queuedServerSwitches?.clear()
      session.pendingMessageConfirmation = null
      session.serverChangeRetryStartedAt = 0
      session.serverChangeRetryAttempts = 0
      session.serverChangeRetryMessage = ''
      session.serverChangeRetryAt = 0
      if (wasRejoining && this.sessions.get(id) === session && session.ready) {
        this.status(id, 'online', `Online as ${session.bot.username}`)
        this.emitTelemetry(id)
      }
    }
  }

  rejoinStatus(session) {
    if (!session?.serverChangeRetryMessage || !automaticServerSwitchKey(session.serverChangeRetryMessage) && session.serverChangeRetryMessage !== session.account.serverChangeMessage) return ''
    const target = /^\s*\/(?:server|join|play)\s+(\S+)/i.exec(session.serverChangeRetryMessage)?.[1] || session.serverChangeRetryMessage
    return `Rejoining ${target} (attempt ${Math.max(1, session.serverChangeRetryAttempts || 0)}, next in ${Math.max(0, Math.ceil(((session.serverChangeRetryAt || Date.now()) - Date.now()) / 1000))}s)`
  }

  updateRejoinStatus(id, session) {
    const detail = this.rejoinStatus(session)
    if (detail && detail !== session.lastRejoinStatus) {
      session.lastRejoinStatus = detail
      this.status(id, session.ready ? 'online' : 'connected', detail)
    }
    if (!detail) session.lastRejoinStatus = ''
  }

  enableAntiAfk(id, input = {}) {
    const session = this.sessions.get(id)
    if (!session) return
    if (session.antiAfkTimer) this.clearAntiAfkTimer(session.antiAfkTimer)
    for (const timer of session.antiAfkActionTimers) this.clearAntiAfkTimer(timer)
    session.antiAfkActionTimers.clear()
    session.antiAfkSettings = normalizeAntiAfkSettings(input)
    if (session.antiAfkChatTimer) this.clearAntiAfkTimer(session.antiAfkChatTimer)
    session.antiAfkChatTimer = null
    const scheduleChat = () => {
      if (this.sessions.get(id) !== session || !session.account.antiAfkChatEnabled || !session.account.antiAfkChatMessage) return
      session.antiAfkChatAt = Date.now() + clampNumber(session.account.antiAfkChatIntervalSec, 10, 86400, 300) * 1000
      session.antiAfkChatTimer = this.scheduleAntiAfkTimer(() => {
        session.antiAfkChatTimer = null
        if (this.sessions.get(id) !== session) return
        this.scheduleMessage(id, session.account.antiAfkChatMessage, 0, { kind: 'antiAfk' })
        scheduleChat()
      }, clampNumber(session.account.antiAfkChatIntervalSec, 10, 86400, 300) * 1000)
    }
    scheduleChat()
    this.scheduleAntiAfk(id)
  }

  emitMovementDiagnostic(accountId, session) {
    const pending = session.pendingServerPosition
    session.pendingServerPosition = null
    if (!pending) return
    const now = Date.now()
    if (now - session.lastMovementDiagnosticAt < 250) return
    session.lastMovementDiagnosticAt = now
    const appliedPosition = vectorSnapshot(session.bot?.entity?.position)
    const clientPosition = pending.clientPosition
    const delta = clientPosition && appliedPosition ? vectorDelta(appliedPosition, clientPosition) : null
    const entry = {
      event: 'movement_correction',
      at: now,
      accountId: String(accountId || '').slice(0, 80),
      version: String(session.bot?.version || session.account?.version || 'auto').slice(0, 32),
      clientPosition,
      serverPosition: pending.serverPosition,
      appliedPosition,
      delta,
      velocity: pending.velocity,
      serverFlags: pending.flags,
      teleportId: pending.teleportId,
      lastSent: pending.lastSent,
      preCorrection: {
        onGround: pending.onGround,
        collidedHorizontally: pending.collidedHorizontally,
        collidedVertically: pending.collidedVertically
      },
      onGround: session.bot?.entity?.onGround === true,
      collidedHorizontally: session.bot?.entity?.isCollidedHorizontally === true,
      isInWater: session.bot?.entity?.isInWater === true,
      flow: Number.isFinite(session.fluidMotion?.currentX) && Number.isFinite(session.fluidMotion?.currentZ)
        ? { x: roundDiagnostic(session.fluidMotion.currentX), z: roundDiagnostic(session.fluidMotion.currentZ) }
        : null,
      headSubmerged: session.fluidMotion?.headSubmerged === true,
      correctionCount: Math.max(0, Number(session.fluidMotion?.serverCorrections) || 0)
    }
    entry.recentMovementPackets = (session.bot?.__afkDeskMovementTrace?.recent || []).slice(-20)
    const movementBlockCaptureKey = clientPosition
      ? `${Math.floor(clientPosition.x)},${Math.floor(clientPosition.y)},${Math.floor(clientPosition.z)}`
      : ''
    if (movementBlockCaptureKey && movementBlockCaptureKey !== session.movementBlockCaptureKey && entry.flow) {
      entry.nearbyBlocks = snapshotNearbyBlocks(session.bot, clientPosition)
      entry.nearbyEntities = snapshotNearbyEntities(session.bot, clientPosition)
      session.movementBlockCaptureKey = movementBlockCaptureKey
    }
    try {
      this.diagnose(entry)
    } catch {}
  }

  scheduleAntiAfk(id) {
    const session = this.sessions.get(id)
    if (!session) return
    const settings = session.antiAfkSettings
    const seconds = settings.minDelay + this.random() * (settings.maxDelay - settings.minDelay)
    session.antiAfkTimer = this.scheduleAntiAfkTimer(() => {
      session.antiAfkTimer = null
      if (!this.sessions.has(id)) return
      this.runAntiAfkCycle(id)
      this.scheduleAntiAfk(id)
    }, Math.round(seconds * 1000))
  }

  runAntiAfkCycle(id) {
    const session = this.sessions.get(id)
    if (!session?.bot?.entity || session.depositing) return
    // A macro holding movement keeps the keys; the next cycle resumes once it lets go.
    if (this.macroHoldsMovement(session)) return
    const { bot } = session
    const settings = session.antiAfkSettings
    const baseDuration = Math.round(settings.duration * 1000)
    const jittered = Math.round((baseDuration * (0.8 + this.random() * 0.4)) / 50) * 50
    const duration = Math.max(100, jittered || baseDuration)
    const actions = [
      settings.jump && 'jump',
      settings.look && 'look',
      settings.sneak && 'sneak',
      settings.swing && 'swing',
      settings.walk && 'walk'
    ].filter(Boolean)
    if (!actions.length) return
    const action = actions[Math.min(actions.length - 1, Math.floor(this.random() * actions.length))]
    if (['jump', 'sneak', 'walk'].includes(action)) this.temporarilyEnablePhysics(session, duration + 200)
    if (action === 'jump' || action === 'sneak') this.holdAntiAfkControl(session, action, duration)
    if (action === 'swing') {
      try { bot.swingArm('right') } catch {}
    }
    if (action === 'look') {
      this.smoothAntiAfkLook(session, settings.lookDegrees)
    }
    if (action === 'walk') {
      const control = session.antiAfkWalkForward === false ? 'back' : 'forward'
      session.antiAfkWalkForward = !session.antiAfkWalkForward
      this.walkAntiAfkDistance(session, control, settings.walkDistance, duration)
    }
  }

  holdAntiAfkControl(session, control, duration) {
    this.claimInput(session.account.id, control, 'antiAfk')
    const timer = this.scheduleAntiAfkTimer(() => {
      session.antiAfkActionTimers.delete(timer)
      if (this.sessions.get(session.account.id) === session) this.releaseInput(session.account.id, control, 'antiAfk')
    }, duration)
    session.antiAfkActionTimers.add(timer)
  }

  walkAntiAfkDistance(session, control, distance, duration) {
    const start = { x: Number(session.bot.entity.position.x), z: Number(session.bot.entity.position.z) }
    this.claimInput(session.account.id, control, 'antiAfk')
    const startedAt = Date.now()
    const check = () => {
      if (this.sessions.get(session.account.id) !== session) return
      const position = session.bot.entity?.position
      const moved = position ? Math.hypot(Number(position.x) - Number(start.x), Number(position.z) - Number(start.z)) : 0
      if (moved >= distance || Date.now() - startedAt >= duration) {
        this.releaseInput(session.account.id, control, 'antiAfk')
        return
      }
      const timer = this.scheduleAntiAfkTimer(() => {
        session.antiAfkActionTimers.delete(timer)
        check()
      }, 50)
      session.antiAfkActionTimers.add(timer)
    }
    check()
  }

  smoothAntiAfkLook(session, lookDegrees) {
    const { bot } = session
    if (!bot?.entity || typeof bot.look !== 'function') return
    const direction = this.random() < 0.5 ? -1 : 1
    const scale = 0.85 + this.random() * 0.3
    const totalYaw = direction * (Number(lookDegrees) || 20) * scale * (Math.PI / 180)
    const pitchDriftDeg = (this.random() * 4 - 2) // subtle +/-2 deg natural pitch drift
    const totalPitch = pitchDriftDeg * (Math.PI / 180)
    const steps = 3 + Math.floor(this.random() * 3) // 3..5 ticks (150..250ms)
    const startYaw = Number(bot.entity.yaw) || 0
    const startPitch = Number(bot.entity.pitch) || 0
    let appliedYaw = 0
    let appliedPitch = 0
    let step = 0
    const advance = () => {
      if (this.sessions.get(session.account.id) !== session || !bot?.entity) return
      step += 1
      const t = step / steps
      // Smoothstep ease-in-out curve
      const eased = t * t * (3 - 2 * t)
      const dy = quantizeLookDelta(totalYaw * eased - appliedYaw)
      const dp = quantizeLookDelta(totalPitch * eased - appliedPitch)
      appliedYaw += dy
      appliedPitch += dp
      const nextPitch = Math.max(-1.45, Math.min(1.45, startPitch + appliedPitch))
      try { Promise.resolve(bot.look(startYaw + appliedYaw, nextPitch, true)).catch(() => {}) } catch {}
      if (step < steps) {
        const timer = this.scheduleAntiAfkTimer(() => {
          session.antiAfkActionTimers.delete(timer)
          advance()
        }, 50)
        session.antiAfkActionTimers.add(timer)
      }
    }
    advance()
  }

  temporarilyEnablePhysics(session, duration) {
    if (!session || session.account.environmentalMovement !== false) return
    if (session.physicsRestoreTimer) this.clearAntiAfkTimer(session.physicsRestoreTimer)
    session.bot.physicsEnabled = true
    const maxWaitAt = Date.now() + Math.max(duration, 0) + 2000
    const checkSettle = () => {
      session.physicsRestoreTimer = null
      if (this.sessions.get(session.account.id) !== session || session.account.environmentalMovement !== false) return
      if (this.hasMovementClaims(session)) return
      const entity = session.bot?.entity
      const vel = entity?.velocity
      const airborne = entity && entity.onGround === false
      const moving = vel && (Math.hypot(Number(vel.x) || 0, Number(vel.z) || 0) >= 0.005 || Math.abs(Number(vel.y) || 0) >= 0.08)
      if ((airborne || moving) && Date.now() < maxWaitAt) {
        session.physicsRestoreTimer = this.scheduleAntiAfkTimer(checkSettle, 100)
        return
      }
      session.bot.physicsEnabled = false
    }
    session.physicsRestoreTimer = this.scheduleAntiAfkTimer(checkSettle, duration)
  }

  setEnvironmentalMovement(id, enabled) {
    const session = this.sessions.get(id)
    if (!session) return
    session.account.environmentalMovement = enabled !== false
    if (session.physicsRestoreTimer) this.clearAntiAfkTimer(session.physicsRestoreTimer)
    session.physicsRestoreTimer = null
    session.bot.physicsEnabled = enabled !== false || this.hasMovementClaims(session)
    resetFluidMotion(session.fluidMotion, enabled === false ? 'disabled' : 'checking')
    this.emitTelemetry(id)
  }

  setAntiAfk(id, account) {
    const session = this.sessions.get(id)
    if (!session) return
    Object.assign(session.account, account)
    if (session.antiAfkTimer) this.clearAntiAfkTimer(session.antiAfkTimer)
    for (const timer of session.antiAfkActionTimers) this.clearAntiAfkTimer(timer)
    session.antiAfkActionTimers.clear()
    if (session.antiAfkChatTimer) this.clearAntiAfkTimer(session.antiAfkChatTimer)
    session.antiAfkChatTimer = null
    this.releaseOwner(id, 'antiAfk')
    session.antiAfkTimer = null
    if (account.antiAfk !== false && session.bot.entity) this.enableAntiAfk(id, account)
  }

  clearSession(id, expectedSession) {
    const session = this.sessions.get(id)
    if (expectedSession && session !== expectedSession) return
    if (session?.safetyTimer) clearInterval(session.safetyTimer)
    this.sessions.delete(id)
    if (session) this.clearTimers(session)
  }

  clearTimers(session) {
    if (session.worldDigging) session.worldDigging.cancelled = true
    try { session.bot.stopDigging?.() } catch {}
    try { if (session.bot.usingHeldItem) session.bot.deactivateItem?.() } catch {}
    session.worldDigging = null
    session.depositRevision += 1
    try { session.activeDepositContainer?.close() } catch {}
    session.activeDepositContainer = null
    for (const timer of session.manualControlTimers || []) this.clearAntiAfkTimer(timer[1])
    session.manualControlTimers?.clear()
    session.inputClaims.clear()
    for (const timer of session.inputActionTimers.values()) this.clearAntiAfkTimer(timer)
    session.inputActionTimers.clear()
    if (session.antiAfkTimer) this.clearAntiAfkTimer(session.antiAfkTimer)
    if (session.antiAfkChatTimer) this.clearAntiAfkTimer(session.antiAfkChatTimer)
    if (session.telemetryTimer) clearInterval(session.telemetryTimer)
    if (session.telemetryThrottleTimer) clearTimeout(session.telemetryThrottleTimer)
    if (session.viewDistanceDecayTimer) clearTimeout(session.viewDistanceDecayTimer)
    if (session.chestScanTimer) clearInterval(session.chestScanTimer)
    if (session.connectionTimer) this.clearNetworkTimer(session.connectionTimer)
    if (session.reconnectResetTimer) this.clearNetworkTimer(session.reconnectResetTimer)
    if (session.networkRecoveryTimer) this.clearNetworkTimer(session.networkRecoveryTimer)
    if (session.physicsRestoreTimer) this.clearAntiAfkTimer(session.physicsRestoreTimer)
    for (const timer of session.antiAfkActionTimers || []) this.clearAntiAfkTimer(timer)
    session.antiAfkActionTimers?.clear()
    for (const timer of session.messageTimers || []) clearTimeout(timer)
    session.messageTimers?.clear()
    this.clearServerChangeRetry(session.account.id, session)
    session.antiAfkTimer = null
    session.telemetryTimer = null
    session.telemetryThrottleTimer = null
    session.viewDistanceDecayTimer = null
    session.chestScanTimer = null
    session.connectionTimer = null
    session.reconnectResetTimer = null
    session.networkRecoveryTimer = null
    session.physicsRestoreTimer = null
  }

  requireOnline(id) {
    const session = this.sessions.get(id)
    if (!session?.bot?.entity) throw new Error('Account is not online yet.')
    return session.bot
  }

  status(id, status, detail) {
    if (status === 'online' || status === 'connected') detail = this.rejoinStatus(this.sessions.get(id)) || detail
    this.emit('status', id, { status, detail, at: Date.now() })
  }
}

function worldEye(bot) {
  return bot.entity.position.offset(0, povMath.eyeHeight({ eyeHeight: bot.entity.eyeHeight, sneaking: bot.controlState?.sneak === true }), 0)
}

function crosshairBlock(bot, required = true, ray) {
  if (!bot.world?.raycast) throw new Error('World raycasting is not available yet.')
  let origin = worldEye(bot)
  let direction = povMath.cameraRay({ position: bot.entity.position, yaw: bot.entity.yaw, pitch: bot.entity.pitch }).direction
  if (ray !== undefined) {
    const vector = value => {
      if (!value || !['x', 'y', 'z'].every(axis => Number.isFinite(value[axis]))) throw new Error('Invalid cursor ray.')
      return new Vec3(value.x, value.y, value.z)
    }
    origin = vector(ray?.origin)
    direction = vector(ray?.direction)
    // The rendered camera interpolates movement; only accept origins near the
    // live eye, and always enforce reach from both eyes on the backend.
    if (origin.distanceTo(worldEye(bot)) > .75 || direction.norm() < .99 || direction.norm() > 1.01) throw new Error('Invalid cursor ray.')
    direction = direction.normalize()
  } else direction = new Vec3(direction.x, direction.y, direction.z)
  const block = bot.world.raycast(origin, direction, 5)
  if (block && (!block.intersect || worldEye(bot).distanceTo(block.intersect) > 5.001 || origin.distanceTo(block.intersect) > 5.001)) throw new Error('Target is outside interaction range.')
  if (!block && required) throw new Error('No visible block is in reach.')
  return block
}

function sendWorldUse(session, block) {
  const bot = session.bot
  const cursor = block.intersect.minus(block.position)
  const packet = { location: block.position, direction: block.face, hand: 0,
    cursorX: Math.max(0, Math.min(1, cursor.x)), cursorY: Math.max(0, Math.min(1, cursor.y)), cursorZ: Math.max(0, Math.min(1, cursor.z)) }
  // Mineflayer 4.37 activateBlock and _genericPlace hardcode sequence: 0.
  // Keep a counter on this connection, including placement and GUI interactions.
  session.worldUseSequence = (session.worldUseSequence || 0) + 1
  if (bot.supportFeature('blockPlaceHasHeldItem')) {
    packet.heldItem = require('prismarine-item')(bot.registry).toNotch(bot.heldItem)
    delete packet.hand
  }
  if (bot.supportFeature('blockPlaceHasHeldItem') || bot.supportFeature('blockPlaceHasHandAndIntCursor')) {
    for (const axis of ['cursorX', 'cursorY', 'cursorZ']) packet[axis] = Math.min(15, Math.floor(packet[axis] * 16))
  }
  if (bot.supportFeature('blockPlaceHasInsideBlock')) Object.assign(packet, { insideBlock: false, sequence: session.worldUseSequence, worldBorderHit: false })
  bot._client.write('block_place', packet)
  bot.swingArm?.()
}

function watchWorldUse(bot, block, position, placed) {
  const state = value => JSON.stringify([value?.name, value?.stateId, value?.getProperties?.()])
  const before = state(block), beforePlaced = placed ? state(bot.blockAt?.(position)) : null
  let finish, timer
  const cleanup = () => {
    clearTimeout(timer)
    bot.removeListener('blockUpdate', update)
    bot.removeListener('windowOpen', opened)
    bot.removeListener('end', ended)
  }
  const promise = new Promise(resolve => { finish = message => { cleanup(); resolve(message) } })
  const label = String(block.name).replace(/^minecraft:/, '').replace(/^(?:oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo|crimson|warped|iron|copper)_((?:trap)?door)$/, '$1').replace(/_/g, ' ')
  const update = (_old, next) => {
    if (next?.position?.equals(block.position) && state(next) !== before) {
      const open = next.getProperties?.().open
      finish(typeof open === 'boolean' ? `${open ? 'Opened' : 'Closed'} ${label}` : `Used ${label}`)
    } else if (placed && next?.position?.equals(position) && state(next) !== beforePlaced) {
      finish(`Placed ${String(next.name).replace(/_/g, ' ')}`)
    }
  }
  const opened = () => finish(`Opened ${label}`)
  const ended = () => finish('No response from server')
  bot.on('blockUpdate', update)
  bot.on('windowOpen', opened)
  bot.on('end', ended)
  timer = setTimeout(() => finish('No response from server'), 500)
  return { promise, cleanup }
}

function validateVisibleBlock(bot, block) {
  if (!block || ['air', 'cave_air', 'void_air'].includes(block.name)) throw new Error('Target block is empty or unloaded.')
  const eye = worldEye(bot)
  const center = block.position.offset(0.5, 0.5, 0.5)
  if (eye.distanceTo(center) > 5) throw new Error('Target is outside interaction range.')
  const hit = bot.world?.raycast?.(eye, center.minus(eye).normalize(), 5)
  if (!hit || !hit.position.equals(block.position)) throw new Error('Target block is not visible.')
}

function blockFaceVector(face) {
  const values = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]
  if (!Number.isInteger(face) || !values[face]) throw new Error('The target block face is not available.')
  return new Vec3(...values[face])
}

function isInteractiveBlock(name) {
  return /(?:chest|barrel|furnace|hopper|dispenser|dropper|crafting_table|anvil|enchanting_table|lectern|stonecutter|grindstone|loom|smithing_table|beacon|brewing_stand|lever|note_block|bell|(?:^|_)(?:door|trapdoor|button|bed|fence_gate))$/.test(String(name))
}

function boundedBlockShapes(block) {
  const shapes = Array.isArray(block.shapes) ? block.shapes : (block.boundingBox === 'block' ? [[0, 0, 0, 1, 1, 1]] : [])
  return shapes.slice(0, 8).filter(shape => Array.isArray(shape) && shape.length === 6 && shape.every(Number.isFinite))
    .map(shape => shape.map(value => Math.max(0, Math.min(value, 1))))
    .filter(shape => shape[3] > shape[0] && shape[4] > shape[1] && shape[5] > shape[2])
}

function normalizeLoginCode(code) {
  if (typeof code === 'string') return { code }
  return {
    code: code?.user_code || code?.userCode || code?.code || '',
    verificationUri: code?.verification_uri || code?.verificationUri || code?.verification_uri_complete || 'https://microsoft.com/link',
    expiresIn: code?.expires_in || code?.expiresIn
  }
}

function describeNetworkError(error) {
  const raw = String(error?.message || error || '')
  const detected = raw.match(/\b(EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE)\b/i)?.[1]
  let code = String(error?.code || detected || '').toUpperCase()
  if (!code && /timed out|timeout/i.test(raw)) code = 'ETIMEDOUT'
  const messages = {
    EAI_AGAIN: 'DNS lookup temporarily failed. Check the network connection or DNS service.',
    ENOTFOUND: 'Could not resolve the server address. Check DNS and the server name.',
    ECONNREFUSED: 'The server refused the connection. It may be offline or the port may be incorrect.',
    ECONNRESET: 'Connection was reset by the server or network.',
    ETIMEDOUT: 'The server stopped responding before the connection completed.',
    EHOSTUNREACH: 'The server host is unreachable from this network.',
    ENETUNREACH: 'The network is unreachable. Check the active internet connection.',
    EPIPE: 'The connection closed while AFK Desk was sending data.'
  }

  if (!messages[code] && /socket hang up/i.test(raw)) code = 'ECONNRESET'
  return {
    code: code || 'UNKNOWN',
    message: messages[code] || raw.slice(0, 180) || 'Unknown connection error.',
    retryable: Boolean(messages[code])
  }
}

function reconnectDelaySeconds(account, reason, attempts) {
  const base = boundedNumber(account?.autoReconnectDelay, 1, 3600, 5)
  const multiplier = boundedNumber(account?.autoReconnectBackoffMultiplier, 1, 10, 2)
  const maximum = Math.max(base, boundedNumber(account?.autoReconnectMaxDelay, 1, 86400, 300))
  const exponential = Math.min(base * (multiplier ** Math.min(Math.max(0, Number(attempts) - 1), 12)), maximum)
  const result = Math.max(exponential, reconnectFloorSeconds(account, reason))
  return Math.max(1, Math.round(result * 10) / 10)
}

const RATE_LIMIT_REASON = /logging in too fast|too many connection attempts|rate.?limit/i
// A duplicate-login kick means the previous ("ghost") session is still registered
// on the server; retrying immediately just gets kicked again.
const GHOST_SESSION_REASON = /already (?:logged|online|connected)|logged in from another location/i

// Smallest delay a disconnect reason allows (1s when it needs no special wait).
function reconnectFloorSeconds(account, reason) {
  const text = String(reason || '')
  if (RATE_LIMIT_REASON.test(text)) return boundedNumber(account?.autoReconnectRateLimitDelay, 1, 86400, 30)
  if (GHOST_SESSION_REASON.test(text)) return boundedNumber(account?.autoReconnectGhostDelay, 30, 86400, 30)
  return 1
}

// +/-20% so many accounts disconnected together do not retry in lockstep.
// Never drops below the floor the disconnect reason requires.
function jitterReconnectDelay(seconds, random = Math.random, floor = 1) {
  const sample = Math.min(1, Math.max(0, Number(random()) || 0))
  const jittered = seconds * (1 + (sample * 2 - 1) * 0.2)
  return Math.max(floor, Math.round(jittered * 10) / 10)
}

function boundedNumber(value, minimum, maximum, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(minimum, Math.min(number, maximum)) : fallback
}

function formatReason(reason) {
  const extracted = extractText(reason)
  if (extracted) return extracted
  try { return JSON.stringify(reason) } catch { return String(reason) }
}

// Text components come from the server, so every walker below is iterative and
// bounded: past the depth or node cap it stops and keeps what it has gathered.
const MAX_COMPONENT_DEPTH = 64
const MAX_COMPONENT_NODES = 4096

function worldEntityLabel(entity, registry) {
  const entityType = String(entity.name || entity.type || '').replace(/^minecraft:/, '')
  const keys = registry?.entitiesByName?.[entityType]?.metadataKeys || []
  const metadata = entity.metadata || {}
  const value = key => metadata[key] ?? (keys.indexOf(key) >= 0 ? metadata[keys.indexOf(key)] : undefined)
  const plain = component => {
    let nodes = 0
    const textOf = (part, depth = 0) => {
      if (++nodes > 256 || depth > 16 || part == null) return ''
      if (typeof part === 'string') {
        if (/^[\s]*[\[{"]/.test(part)) { try { return textOf(JSON.parse(part), depth + 1) } catch {} }
        return part.slice(0, 512)
      }
      if (Array.isArray(part)) return part.slice(0, 32).map(child => textOf(child, depth + 1)).join('').slice(0, 512)
      if (typeof part !== 'object') return ''
      if (['string', 'compound', 'list'].includes(part.type)) return textOf(part.value, depth + 1)
      if (part.value && !part.text && !part.extra) return textOf(part.value, depth + 1)
      return (textOf(part.text, depth + 1) + textOf(part.extra, depth + 1)).slice(0, 512)
    }
    const text = textOf(component)
    return String(text || '').replace(/§[0-9a-fk-orx]/gi, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, 512)
  }
  const customName = plain(entity.customName ?? value('custom_name') ?? metadata[2])
  let label
  if (entityType === 'text_display') label = plain(entity.text ?? value('text'))
  else if (entityType === 'item_display' || entityType === 'block_display') label = ''
  else if (entityType === 'armor_stand') label = customName
  else label = customName || String(entity.username || entity.displayName || entity.name || entity.type || 'entity').slice(0, 80)
  return { entityType, label }
}

function extractText(root) {
  // Post-order walk (each level is trimmed after its children), driven by an explicit stack.
  // Frame phases: 0 enter, 1 JSON-string child returned, 2 own text returned, 3/4 iterate extras.
  const stack = [{ value: root, depth: 0, phase: 0 }]
  let nodes = 0
  let result = ''
  while (stack.length) {
    const frame = stack[stack.length - 1]
    if (frame.phase === 0) {
      const value = frame.value
      if (++nodes > MAX_COMPONENT_NODES || frame.depth > MAX_COMPONENT_DEPTH) { result = ''; stack.pop(); continue }
      if (typeof value === 'string') {
        let parsed
        try { parsed = JSON.parse(value) } catch { result = value; stack.pop(); continue }
        frame.phase = 1
        stack.push({ value: parsed, depth: frame.depth + 1, phase: 0 })
        continue
      }
      if (!value || typeof value !== 'object') { result = ''; stack.pop(); continue }
      if (value.type === 'string' && typeof value.value === 'string') { result = value.value; stack.pop(); continue }
      const source = value.type === 'compound' && value.value ? value.value : value
      const extrasValue = source.extra?.value?.value || source.extra?.value || source.extra
      frame.extras = Array.isArray(extrasValue) ? extrasValue : []
      frame.index = 0
      frame.parts = []
      frame.phase = 2
      stack.push({ value: source.text, depth: frame.depth + 1, phase: 0 })
      continue
    }
    if (frame.phase === 1) {
      // Mirrors `extractText(JSON.parse(value)) || value`.
      if (!result) result = frame.value
      stack.pop()
      continue
    }
    if (frame.phase === 2) { frame.text = result; frame.phase = 3 }
    else if (frame.phase === 4) { frame.parts.push(result); frame.phase = 3 }
    if (frame.index < frame.extras.length && nodes < MAX_COMPONENT_NODES) {
      frame.phase = 4
      stack.push({ value: frame.extras[frame.index++], depth: frame.depth + 1, phase: 0 })
      continue
    }
    result = `${frame.text}${frame.parts.join('')}`.trim()
    stack.pop()
  }
  return result
}

const CHAT_COLORS = {
  0: '#000000', 1: '#0000aa', 2: '#00aa00', 3: '#00aaaa', 4: '#aa0000', 5: '#aa00aa', 6: '#ffaa00', 7: '#aaaaaa',
  8: '#555555', 9: '#5555ff', a: '#55ff55', b: '#55ffff', c: '#ff5555', d: '#ff55ff', e: '#ffff55', f: '#ffffff'
}

function parseMinecraftFormatting(input) {
  const source = String(input || '').slice(0, 8192)
  const segments = []
  let style = {}
  let text = ''
  const flush = () => {
    if (!text) return
    segments.push({ text, ...style })
    text = ''
  }
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] !== '§' || index + 1 >= source.length) {
      text += source[index]
      continue
    }
    const code = source[index + 1].toLowerCase()
    if (code === '#' && /^[0-9a-f]{6}$/i.test(source.slice(index + 2, index + 8))) {
      flush()
      style = { color: `#${source.slice(index + 2, index + 8).toLowerCase()}` }
      index += 7
      continue
    }
    if (CHAT_COLORS[code]) {
      flush()
      style = { color: CHAT_COLORS[code] }
      index += 1
      continue
    }
    if (code === 'r') {
      flush()
      style = {}
      index += 1
      continue
    }
    const formats = { l: 'bold', o: 'italic', n: 'underlined', m: 'strikethrough' }
    if (formats[code]) {
      flush()
      style = { ...style, [formats[code]]: true }
      index += 1
      continue
    }
    if (code === 'k') {
      index += 1
      continue
    }
    text += source[index]
  }
  flush()
  return segments.slice(0, 256)
}

const CHAT_NAMED_COLORS = {
  black: '#000000', dark_blue: '#0000aa', dark_green: '#00aa00', dark_aqua: '#00aaaa', dark_red: '#aa0000',
  dark_purple: '#aa00aa', gold: '#ffaa00', gray: '#aaaaaa', dark_gray: '#555555', blue: '#5555ff', green: '#55ff55',
  aqua: '#55ffff', red: '#ff5555', light_purple: '#ff55ff', yellow: '#ffff55', white: '#ffffff'
}
const CHAT_CLICK_ACTIONS = new Set(['open_url', 'run_command', 'suggest_command', 'copy_to_clipboard'])
const CHAT_URL = /https?:\/\/[^\s<>"']+/gi

function parseInteractiveChat(originalMessage, fallbackMessage = '', formattedMessage = '') {
  const source = originalMessage?.json || originalMessage
  const segments = []
  if (source && typeof source === 'object') appendInteractiveComponent(segments, source, {})
  const visible = segments.map((segment) => segment.text).join('')
  if (!segments.length || (fallbackMessage && visible !== String(fallbackMessage))) {
    const formatted = parseMinecraftFormatting(formattedMessage)
    return linkifyChatSegments(formatted.length ? formatted : [{ text: String(fallbackMessage || '').slice(0, 8192) }])
  }
  return linkifyChatSegments(segments).slice(0, 256)
}

function appendInteractiveComponent(segments, rootComponent, rootInherited) {
  // Pre-order walk with an explicit stack (children are pushed in reverse to keep document order).
  const stack = [{ component: rootComponent, inherited: rootInherited, depth: 0 }]
  let nodes = 0
  while (stack.length) {
    const { component, inherited, depth } = stack.pop()
    if (++nodes > MAX_COMPONENT_NODES) return
    if (depth > MAX_COMPONENT_DEPTH) continue
    if (typeof component === 'string') {
      if (component) segments.push({ text: component, ...inherited })
      continue
    }
    if (!component || typeof component !== 'object' || segments.length >= 256) continue
    const source = component.json && typeof component.json === 'object' ? component.json : component
    const colorName = String(component.color ?? source.color ?? '')
    const color = /^#[0-9a-f]{6}$/i.test(colorName) ? colorName.toLowerCase() : CHAT_NAMED_COLORS[colorName]
    const style = {
      ...inherited,
      ...(color ? { color } : {}),
      ...booleanChatStyle('bold', component, source),
      ...booleanChatStyle('italic', component, source),
      ...booleanChatStyle('underlined', component, source),
      ...booleanChatStyle('strikethrough', component, source)
    }
    const click = normalizeChatClick(component.clickEvent || component.click_event || source.clickEvent || source.click_event)
    const hover = normalizeChatHover(component.hoverEvent || component.hover_event || source.hoverEvent || source.hover_event)
    const actionStyle = { ...style, ...(click ? { click } : {}), ...(hover ? { hover } : {}) }
    const text = component.text ?? source.text
    if (typeof text === 'string' && text) segments.push({ text: text.slice(0, 8192), ...actionStyle })
    const children = component.extra || source.extra || component.with || source.with
    if (Array.isArray(children)) {
      for (let index = Math.min(children.length, MAX_COMPONENT_NODES) - 1; index >= 0; index--) {
        stack.push({ component: children[index], inherited: actionStyle, depth: depth + 1 })
      }
    }
  }
}

function booleanChatStyle(name, component, source) {
  const value = component[name] ?? source[name]
  return value === true ? { [name]: true } : value === false ? { [name]: false } : {}
}

function normalizeChatClick(event) {
  if (!event || typeof event !== 'object') return null
  const action = String(event.action || '').toLowerCase()
  const value = String(event.value ?? event.command ?? event.url ?? '').slice(0, 2048)
  if (!CHAT_CLICK_ACTIONS.has(action) || !value) return null
  if (action === 'open_url') {
    try {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol)) return null
      return { action, value }
    } catch { return null }
  }
  return { action, value }
}

function normalizeChatHover(event) {
  if (!event || typeof event !== 'object' || String(event.action || '') !== 'show_text') return ''
  return String(extractText(event.value ?? event.contents) || '').slice(0, 500)
}

function linkifyChatSegments(segments) {
  return segments.flatMap((segment) => {
    if (segment.click || typeof segment.text !== 'string') return [segment]
    const parts = []
    let cursor = 0
    for (const match of segment.text.matchAll(CHAT_URL)) {
      if (match.index > cursor) parts.push({ ...segment, text: segment.text.slice(cursor, match.index) })
      parts.push({ ...segment, text: match[0], underlined: true, click: { action: 'open_url', value: match[0] }, hover: 'Click to copy link' })
      cursor = match.index + match[0].length
    }
    if (cursor < segment.text.length) parts.push({ ...segment, text: segment.text.slice(cursor) })
    return parts.length ? parts : [segment]
  }).slice(0, 256)
}

function normalizeChatSuggestions(matches, input) {
  const seen = new Set()
  return (Array.isArray(matches) ? matches : []).flatMap((match) => {
    const matchValue = String(typeof match === 'string' ? match : match?.match || '').slice(0, 256)
    if (!matchValue) return []
    const boundary = Math.max(input.lastIndexOf(' '), input.lastIndexOf('\t')) + 1
    const prefix = input.slice(0, boundary)
    const current = input.slice(boundary)
    const value = matchValue.startsWith(input) ? matchValue : matchValue.startsWith(current) ? `${prefix}${matchValue}` : input.startsWith('/') && !matchValue.startsWith('/') && boundary === 0 ? `/${matchValue}` : `${prefix}${matchValue}`
    if (seen.has(value)) return []
    seen.add(value)
    return [{
      value,
      label: value,
      tooltip: String(typeof match === 'object' ? extractText(match.tooltip) : '').slice(0, 180),
      source: 'server'
    }]
  }).filter((match) => match.value.toLowerCase().startsWith(input.toLowerCase()) || input.startsWith('/')).slice(0, 40)
}

function playerNameSuggestions(bot, input) {
  const text = String(input || '').slice(0, 256)
  const boundary = Math.max(text.lastIndexOf(' '), text.lastIndexOf('\t')) + 1
  const prefix = text.slice(0, boundary)
  const query = text.slice(boundary).toLowerCase()
  const self = String(bot?.username || '').toLowerCase()
  return Object.values(bot?.players || {})
    .map((player) => String(player?.username || ''))
    .filter((name) => name && name.toLowerCase() !== self && name.toLowerCase().startsWith(query))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 40)
    .map((name) => ({ value: `${prefix}${name}`, label: name, tooltip: '', source: 'player' }))
}

function normalizeSkinUrl(value) {
  try {
    const url = new URL(String(value || ''))
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'textures.minecraft.net' || !/^\/texture\/[a-z0-9]+$/i.test(url.pathname)) return ''
    url.protocol = 'https:'
    return url.toString()
  } catch { return '' }
}

function findNearestChest(bot, maxDistance = DEFAULT_AUTO_DEPOSIT_RANGE) {
  if (!bot?.entity?.position || typeof bot.findBlock !== 'function') return null
  return bot.findBlock({
    matching: (block) => CHEST_NAMES.has(block?.name),
    maxDistance: normalizeAutoDepositRange(maxDistance),
    useExtraInfo: (block) => {
      try { return typeof bot.canSeeBlock === 'function' && bot.canSeeBlock(block) === true }
      catch { return false }
    }
  })
}

function normalizeAutoDepositRange(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_AUTO_DEPOSIT_RANGE
  return Math.max(1, Math.min(Math.round(number), MAX_AUTO_DEPOSIT_RANGE))
}

function isDepositActive(session, revision) {
  return session?.account?.autoDepositToChest === true && session.depositRevision === revision
}

function shouldAutoDeposit(session, now = Date.now()) {
  const account = session?.account || {}
  const mode = ['immediate', 'interval', 'inventoryFull', 'intervalOrFull'].includes(account.autoDepositMode) ? account.autoDepositMode : 'immediate'
  if (mode === 'immediate') return true
  const locked = lockedSlotSet(account)
  const slots = session.bot.inventory?.slots || []
  let freeSlots = 0
  for (let slot = 9; slot <= 44; slot += 1) if (!locked.has(slot) && !slots[slot]) freeSlots += 1
  const full = freeSlots <= clampNumber(account.autoDepositFullThreshold, 0, 35, 0)
  const interval = now - (session.lastDepositAt || session.joinedAt || now) >= clampNumber(account.autoDepositInterval, 1, 86400, 300) * 1000
  if (mode === 'interval') return interval
  if (mode === 'inventoryFull') return full
  return interval || full
}

function chestLocation(bot, block) {
  const position = block?.position
  const player = bot?.entity?.position
  if (!position || !player) return null
  const deltaX = Number(position.x) - Number(player.x)
  const deltaY = Number(position.y) - Number(player.y)
  const deltaZ = Number(position.z) - Number(player.z)
  return {
    type: String(block?.name || 'chest'),
    x: Math.round(Number(position.x)),
    y: Math.round(Number(position.y)),
    z: Math.round(Number(position.z)),
    distance: Math.round(Math.sqrt(deltaX ** 2 + deltaY ** 2 + deltaZ ** 2) * 10) / 10
  }
}

function normalizeAntiAfkSettings(input) {
  const legacyInterval = typeof input === 'number' ? input : input?.antiAfkInterval
  const minDelay = clampNumber(input?.antiAfkMinDelay ?? legacyInterval, 2, 3600, 45)
  const maxDelay = Math.max(minDelay, clampNumber(input?.antiAfkMaxDelay ?? legacyInterval, 2, 3600, minDelay))
  return {
    minDelay,
    maxDelay,
    duration: clampNumber(input?.antiAfkActionDuration, 0.1, 10, 0.25),
    walkDistance: clampNumber(input?.antiAfkWalkDistance, 0.1, 8, 0.5),
    lookDegrees: clampNumber(input?.antiAfkLookDegrees, 5, 180, 12),
    jump: input?.antiAfkJump !== false,
    look: input?.antiAfkLook !== false,
    sneak: input?.antiAfkSneak === true,
    swing: input?.antiAfkSwing === true,
    walk: input?.antiAfkWalk === true
  }
}

function clampNumber(value, minimum, maximum, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(minimum, Math.min(number, maximum)) : fallback
}

function automaticServerSwitchKey(message) {
  const normalized = String(message || '').trim().replace(/\s+/g, ' ').toLowerCase()
  return /^\/(?:server|join|play)(?:\s|$)/.test(normalized) ? normalized : ''
}

function inspectFluidCurrent(bot, motionState = null) {
  const player = bot?.entity
  if (!player?.position?.floored || typeof bot.blockAt !== 'function') {
    resetFluidMotion(motionState, 'unavailable')
    return false
  }
  try {
    const current = fluidCurrentAtPlayer(bot, player.position)
    if (!current) {
      const recentlyInFlow = motionState &&
        Number.isFinite(motionState.lastFluidAt) && Date.now() - motionState.lastFluidAt <= FLUID_CONTACT_GRACE_MS &&
        Number.isFinite(motionState.currentX) &&
        Number.isFinite(motionState.currentZ)
      if (recentlyInFlow) {
        motionState.status = 'flowing'
        motionState.headSubmerged = false
        motionState.mineflayerInWater = player.isInWater === true
        return true
      }
      resetFluidMotion(motionState, 'dry')
      return false
    }
    if (!current.hasCurrent) {
      resetFluidMotion(motionState, 'still')
      if (motionState) {
        motionState.waterBlocks = current.waterBlocks
        motionState.waterLayers = current.waterLayers
        motionState.headSubmerged = current.headSubmerged
      }
      return false
    }
    const { x: directionX, z: directionZ } = current

    if (motionState) {
      motionState.status = 'flowing'
      motionState.waterBlocks = current.waterBlocks
      motionState.waterLayers = current.waterLayers
      motionState.headSubmerged = current.headSubmerged
      motionState.currentX = directionX
      motionState.currentZ = directionZ
      motionState.lastFluidAt = Date.now()
      motionState.mineflayerInWater = player.isInWater === true
      const moved = Number.isFinite(motionState.x)
        ? Math.hypot(player.position.x - motionState.x, player.position.z - motionState.z)
        : Infinity
      if (moved < 0.002) motionState.stagnantTicks = (motionState.stagnantTicks || 0) + 1
      else {
        motionState.stagnantTicks = 0
        motionState.forcing = false
      }
      // This hook runs after Mineflayer's native physics simulation. It is
      // diagnostics-only so it cannot double-apply current or entity pushes.
      motionState.forcing = false
      motionState.x = player.position.x
      motionState.z = player.position.z
    }
    return true
  } catch {
    resetFluidMotion(motionState, 'error')
    return false
  }
}

// Follow prismarine-physics 1.11.1's player bounding-box and per-block flow model.
// Source: https://github.com/PrismarineJS/prismarine-physics/blob/1.11.1/index.js#L628-L700
function fluidCurrentAtPlayer(bot, position) {
  let flowX = 0
  let flowZ = 0
  let waterBlocks = 0
  const waterLayers = new Set()
  const cursor = position.floored()
  const minX = Math.floor(position.x - 0.299)
  const maxX = Math.floor(position.x + 0.299)
  const minY = Math.floor(position.y)
  const maxY = Math.floor(position.y + 1.399)
  const minZ = Math.floor(position.z - 0.299)
  const maxZ = Math.floor(position.z + 0.299)

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        cursor.x = x
        cursor.y = y
        cursor.z = z
        const water = bot.blockAt(cursor, false)
        if (waterDepth(water) < 0) continue
        waterBlocks++
        waterLayers.add(y)
        const blockFlow = fluidCurrentAtBlock(bot, water)
        flowX += blockFlow.x
        flowZ += blockFlow.z
      }
    }
  }

  if (waterBlocks === 0) return null
  const length = Math.hypot(flowX, flowZ)
  const details = {
    waterBlocks,
    waterLayers: waterLayers.size,
    headSubmerged: [...waterLayers].some((y) => y > Math.floor(position.y))
  }
  return length > 0.001
    ? { x: flowX / length, z: flowZ / length, ...details, hasCurrent: true }
    : { x: 0, z: 0, ...details, hasCurrent: false }
}

function fluidCurrentAtBlock(bot, water) {
  const currentDepth = waterDepth(water)
  let flowX = 0
  let flowZ = 0
  for (const [dx, dz] of FLOW_DIRECTIONS) {
    const adjacentPosition = water.position.offset(dx, 0, dz)
    const adjacent = bot.blockAt(adjacentPosition, false)
    const adjacentDepth = waterDepth(adjacent)
    if (adjacentDepth >= 0) {
      const difference = adjacentDepth - currentDepth
      flowX += dx * difference
      flowZ += dz * difference
    } else if (canFluidSampleBelow(adjacent)) {
      const belowDepth = waterDepth(bot.blockAt(adjacentPosition.offset(0, -1, 0), false))
      if (belowDepth >= 0) {
        const difference = belowDepth - (currentDepth - 8)
        flowX += dx * difference
        flowZ += dz * difference
      }
    }
  }
  const length = Math.hypot(flowX, flowZ)
  return length > 0.001 ? { x: flowX / length, z: flowZ / length } : { x: 0, z: 0 }
}

function canFluidSampleBelow(block) {
  if (!block || block.boundingBox !== 'empty') return false
  return block.material === 'default' || block.name === 'cobweb' || block.name === 'bamboo_sapling'
}

function resetFluidMotion(state, status = 'dry') {
  if (!state) return
  delete state.x
  delete state.z
  delete state.currentX
  delete state.currentZ
  delete state.waterBlocks
  delete state.waterLayers
  delete state.headSubmerged
  delete state.mineflayerInWater
  delete state.lastFluidAt
  delete state.lastServerPosition
  state.stagnantTicks = 0
  state.forcing = false
  state.serverCorrections = 0
  state.stalledCorrections = 0
  state.status = status
}

function recordFluidCorrection(state, serverPosition) {
  if (!state) return
  state.serverCorrections = (state.serverCorrections || 0) + 1
  const position = vectorSnapshot(serverPosition)
  if (!position) {
    state.stalledCorrections = (state.stalledCorrections || 0) + 1
    return
  }
  const previous = state.lastServerPosition
  const progressed = previous && Math.hypot(position.x - previous.x, position.y - previous.y, position.z - previous.z) >= 0.2
  state.lastServerPosition = position
  if (progressed) {
    state.stalledCorrections = 1
  } else {
    state.stalledCorrections = (state.stalledCorrections || 0) + 1
  }
}

function waterDepth(block) {
  if (!block) return -1
  const properties = typeof block.getProperties === 'function' ? block.getProperties() : null
  if (block.isWaterlogged || properties?.waterlogged === true || WATERLIKE_NAMES.has(block.name)) return 0
  if (!WATER_NAMES.has(block.name)) return -1
  const rawLevel = properties?.level ?? block.metadata ?? 0
  const level = Number(rawLevel)
  const safeLevel = Number.isFinite(level) ? level : 0
  return safeLevel >= 8 ? 0 : safeLevel
}

function buildTelemetry(bot, nearestChest = null, environmentalMovement, fluidMotion = null, resourcePack = null) {
  const position = bot?.entity?.position
  const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback
  const bySlot = new Map((bot?.inventory?.items?.() || []).map((item) => [Number(item.slot), item]))
  for (const slot of ARMOR_SLOT_TYPES.keys()) {
    const item = bot?.inventory?.slots?.[slot]
    if (item) bySlot.set(slot, item)
  }
  const inventory = [...bySlot.values()].sort((a, b) => Number(a.slot) - Number(b.slot)).slice(0, 46).map((item) => ({
    slot: Math.max(0, Math.min(Number(item.slot) || 0, 255)),
    slotType: ARMOR_SLOT_TYPES.get(Number(item.slot)) || 'inventory',
    name: String(item.name || '').slice(0, 80),
    displayName: String(item.displayName || item.name || 'Unknown item').slice(0, 100),
    count: Math.max(1, Math.min(Number(item.count) || 1, 127)),
    ...itemDurability(item),
    ...itemTooltipDetails(item, bot?.registry, bot?.__afkDeskEnchantmentsById),
    ...safeItemAppearance(resourcePack, item)
  }))
  const environment = environmentalMovement === undefined ? undefined : {
    enabled: environmentalMovement !== false,
    physicsEnabled: bot?.physicsEnabled !== false,
    waterStatus: String(fluidMotion?.status || 'checking'),
    waterBlocks: Math.max(0, Number(fluidMotion?.waterBlocks) || 0),
    current: Number.isFinite(fluidMotion?.currentX) && Number.isFinite(fluidMotion?.currentZ)
      ? { x: Math.round(fluidMotion.currentX * 100) / 100, z: Math.round(fluidMotion.currentZ * 100) / 100 }
      : null,
    fallbackActive: false,
    mineflayerInWater: fluidMotion?.mineflayerInWater === true,
    serverCorrections: Math.max(0, Number(fluidMotion?.serverCorrections) || 0),
    stalledCorrections: Math.max(0, Number(fluidMotion?.stalledCorrections) || 0)
  }
  return {
    hud: hud.snapshot(bot),
    health: Math.max(0, Math.min(finite(bot?.health), 20)),
    food: Math.max(0, Math.min(finite(bot?.food), 20)),
    position: position ? {
      x: Math.round(finite(position.x) * 10) / 10,
      y: Math.round(finite(position.y) * 10) / 10,
      z: Math.round(finite(position.z) * 10) / 10
    } : null,
    dimension: String(bot?.game?.dimension || 'unknown').slice(0, 80),
    nearestChest,
    inventory,
    selectedHotbarSlot: Math.max(0, Math.min(Number(bot?.quickBarSlot) || 0, 8)),
    ...(environment ? { environment } : {}),
    at: Date.now()
  }
}

const NAMED_CHAT_COLORS = {
  black: '#000000', dark_blue: '#0000aa', dark_green: '#00aa00', dark_aqua: '#00aaaa', dark_red: '#aa0000',
  dark_purple: '#aa00aa', gold: '#ffaa00', gray: '#aaaaaa', dark_gray: '#555555', blue: '#5555ff',
  green: '#55ff55', aqua: '#55ffff', red: '#ff5555', light_purple: '#ff55ff', yellow: '#ffff55', white: '#ffffff'
}

function itemDurability(item) {
  const maximum = Number(item?.maxDurability)
  if (!Number.isFinite(maximum) || maximum <= 0) return {}
  const used = Math.max(0, Math.min(Number(item?.durabilityUsed) || 0, maximum))
  const remaining = Math.round(maximum - used)
  return { durability: { remaining, maximum: Math.round(maximum), percent: Math.round((remaining / maximum) * 100) } }
}

function itemTooltipDetails(item, registry, enchantmentsById) {
  let customName = ''
  let lore = []
  let loreSegments = []
  let enchants = []
  try {
    const rawName = safeItemProperty(item, 'customName') ?? item?.componentMap?.get?.('custom_name')?.data ?? item?.components?.find?.((component) => component?.type === 'custom_name')?.data
    customName = String(extractText(rawName) || '').slice(0, 160)
  } catch {}
  try {
    const rawLore = safeItemProperty(item, 'customLore') ?? item?.componentMap?.get?.('lore')?.data ?? item?.components?.find?.((component) => component?.type === 'lore')?.data
    const loreValue = rawLore?.lines ?? rawLore
    const source = Array.isArray(loreValue) ? loreValue : loreValue ? [loreValue] : []
    const details = source.map(loreLineDetails).filter((line) => line.text).slice(0, 20)
    lore = details.map((line) => line.text)
    loreSegments = details.map((line) => line.segments)
  } catch {}
  try {
    const candidates = [
      safeItemProperty(item, 'enchants'),
      item?.componentMap?.get?.('enchantments')?.data,
      item?.componentMap?.get?.('stored_enchantments')?.data,
      item?.components?.find?.((component) => component?.type === 'enchantments')?.data,
      item?.components?.find?.((component) => component?.type === 'stored_enchantments')?.data
    ]
    for (const candidate of candidates) {
      enchants = normalizeEnchantments(candidate, registry, enchantmentsById)
      if (enchants.length) break
    }
  } catch {}
  return { ...(customName ? { customName } : {}), ...(lore.length ? { lore, loreSegments } : {}), ...(enchants.length ? { enchants } : {}) }
}

function normalizeEnchantments(raw, registry, enchantmentsById) {
  if (raw == null) return []
  const container = Array.isArray(raw) || raw instanceof Map
    ? raw
    : raw?.enchantments ?? raw?.levels ?? (Array.isArray(raw?.entries) ? raw.entries : raw)
  let list
  if (container instanceof Map) list = [...container.entries()].map(([name, level]) => ({ name, level }))
  else if (Array.isArray(container)) {
    list = container.map((entry) => Array.isArray(entry) && entry.length >= 2 ? { name: entry[0], level: entry[1] } : entry)
  } else if (container && typeof container === 'object') {
    list = Object.entries(container).map(([name, level]) => ({ name, level }))
  } else return []

  return list.map((enchant) => {
    const rawId = unwrapComponentValue(enchant?.name ?? enchant?.id ?? enchant?.key ?? enchant?.enchantment)
    const numericId = typeof rawId === 'number' || /^\d+$/.test(String(rawId || '')) ? Number(rawId) : null
    const dynamicName = numericId == null ? null : enchantmentsById?.get?.(numericId)
    const staticEntry = numericId == null || enchantmentsById?.size ? null : registry?.enchantmentsArray?.find?.((entry) => Number(entry?.id) === numericId)
    const name = String(dynamicName ?? staticEntry?.name ?? (numericId == null ? rawId : `enchantment_${numericId}`) ?? '').replace(/^minecraft:/, '').slice(0, 80)
    const rawLevel = unwrapComponentValue(enchant?.lvl ?? enchant?.level ?? enchant?.value)
    const numericLevel = Number(rawLevel)
    return { name, level: Math.max(1, Math.min(Number.isFinite(numericLevel) ? numericLevel : 1, 255)) }
  }).filter((enchant) => enchant.name).slice(0, 20)
}

function unwrapComponentValue(value, depth = 0) {
  if (depth > 6 || value == null) return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value !== 'object') return value
  for (const key of ['value', 'data', 'level', 'lvl', 'id', 'name']) {
    if (value[key] !== undefined && value[key] !== value) return unwrapComponentValue(value[key], depth + 1)
  }
  return value
}

function safeItemProperty(item, key) {
  try { return item?.[key] } catch { return undefined }
}

function loreLineDetails(value) {
  const parsed = parseComponentValue(value)
  const text = String(extractText(parsed) || extractText(value) || '').replaceAll('\r', '').slice(0, 400)
  const segments = componentTextSegments(parsed).filter((segment) => segment.text).slice(0, 64)
  return { text, segments: segments.length ? segments : [{ text }] }
}

function parseComponentValue(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

function componentTextSegments(rootValue, rootInherited = {}) {
  // Pre-order walk with an explicit stack; children are pushed in reverse to keep document order.
  const segments = []
  const stack = [{ value: rootValue, inherited: rootInherited, depth: 0 }]
  let nodes = 0
  const pushChildren = (list, inherited, depth) => {
    for (let index = Math.min(list.length, MAX_COMPONENT_NODES) - 1; index >= 0; index--) stack.push({ value: list[index], inherited, depth })
  }
  while (stack.length && segments.length < MAX_COMPONENT_NODES) {
    const { value, inherited, depth } = stack.pop()
    if (++nodes > MAX_COMPONENT_NODES) break
    if (depth > MAX_COMPONENT_DEPTH) continue
    if (typeof value === 'string') {
      for (const segment of parseMinecraftFormatting(value)) segments.push({ ...inherited, ...segment })
      continue
    }
    if (Array.isArray(value)) { pushChildren(value, inherited, depth + 1); continue }
    if (!value || typeof value !== 'object') continue
    if (value.type === 'string') { stack.push({ value: value.value, inherited, depth: depth + 1 }); continue }
    const source = value.type === 'compound' && value.value ? value.value : value
    const style = { ...inherited }
    const color = componentScalar(source.color)
    if (/^#[0-9a-f]{6}$/i.test(color)) style.color = color.toLowerCase()
    else if (NAMED_CHAT_COLORS[color]) style.color = NAMED_CHAT_COLORS[color]
    for (const key of ['bold', 'italic', 'underlined', 'strikethrough']) {
      const setting = componentScalar(source[key])
      if (typeof setting === 'boolean') style[key] = setting
    }
    const extra = source.extra?.value?.value || source.extra?.value || source.extra
    if (Array.isArray(extra)) pushChildren(extra, style, depth + 1)
    const text = componentScalar(source.text)
    if (typeof text === 'string' && text) stack.push({ value: text, inherited: style, depth: depth + 1 })
  }
  return segments
}

function componentScalar(value) {
  if (value && typeof value === 'object' && 'value' in value) return value.value
  return value
}

function playerInventorySlot(value) {
  const slot = Number(value)
  if (!Number.isInteger(slot) || slot < 5 || slot > 45) throw new Error('Invalid player inventory slot.')
  return slot
}

async function transferPlayerSlot(bot, container, slot, requestedCount) {
  if (typeof bot.transfer !== 'function') throw new Error('Exact-slot inventory transfer is unavailable.')
  const inventoryStart = Number(bot.inventory?.inventoryStart)
  const containerStart = Number(container?.inventoryStart)
  const containerEnd = Number(container?.inventoryEnd)
  const source = containerStart + slot - inventoryStart
  const item = bot.inventory?.slots?.[slot]
  const windowItem = container?.slots?.[source]
  if (!Number.isInteger(inventoryStart) || !Number.isInteger(containerStart) || !Number.isInteger(containerEnd) ||
      !Number.isInteger(source) || source < containerStart || source >= containerEnd ||
      !item || !windowItem || item.type !== windowItem.type || item.metadata !== windowItem.metadata ||
      !isDeepStrictEqual(item.nbt, windowItem.nbt) ||
      !isDeepStrictEqual(item.components, windowItem.components)) throw new Error('The selected inventory stack is no longer available in the container.')
  const count = Math.min(Number(requestedCount), Number(item.count), Number(windowItem.count))
  if (!Number.isInteger(count) || count < 1) throw new Error('The selected inventory stack is empty.')
  await bot.transfer({ window: container, itemType: item.type, metadata: item.metadata ?? null,
    nbt: item.nbt, count, sourceStart: source, sourceEnd: source + 1,
    destStart: 0, destEnd: containerStart })
  return count
}

function codedError(code, message) {
  return Object.assign(new Error(message), { code })
}

function horizontalPosition(bot) {
  const position = bot.entity?.position
  return position ? { x: Number(position.x), z: Number(position.z) } : null
}

// Name selectors match the item id or its display name, case-insensitively.
function itemNameMatches(item, needle) {
  const wanted = String(needle ?? '').toLowerCase()
  if (!wanted) return false
  return [item?.name, item?.displayName].some((value) => String(value ?? '').toLowerCase().includes(wanted))
}

function itemLoreMatches(item, needle) {
  const wanted = String(needle ?? '').toLowerCase()
  if (!wanted) return false
  const lore = itemTooltipDetails(item, null, null).lore || []
  return lore.some((line) => line.toLowerCase().includes(wanted))
}

function windowTitleText(window) {
  return String(extractText(window?.title?.json ?? window?.title) || '')
}

function windowTitleMatches(window, title) {
  const wanted = String(title ?? '').trim().toLowerCase()
  return !wanted || windowTitleText(window).toLowerCase().includes(wanted)
}

// The player-inventory slot a click would change, when it is locked; otherwise null.
// Any click on an occupied locked slot picks up, swaps, moves or drops the stack.
function lockedGuiSlot(window, slot, mode, locked, playerInventoryStart = 9) {
  const windowInventoryStart = Number(window?.inventoryStart)
  if (!Number.isFinite(windowInventoryStart) || slot < windowInventoryStart) return null
  const mapped = playerInventoryStart + slot - windowInventoryStart
  const occupied = Boolean(window.slots?.[slot])
  return locked.has(mapped) && (occupied || mode !== 0) ? mapped : null
}

function delay(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)) }

function resolveEquipmentDestination(item, requested) {
  const allowed = new Set(['auto', 'hand', ...EQUIPMENT_DESTINATION_SLOTS.keys()])
  const destination = String(requested || 'auto')
  if (!allowed.has(destination)) throw new Error('Invalid equipment destination.')
  if (destination !== 'auto') return destination
  const name = String(item?.name || '')
  if (name.endsWith('_helmet') || name.endsWith('_skull') || ['player_head', 'carved_pumpkin'].includes(name)) return 'head'
  if (name.endsWith('_chestplate') || name === 'elytra') return 'torso'
  if (name.endsWith('_leggings')) return 'legs'
  if (name.endsWith('_boots')) return 'feet'
  throw new Error('Choose an equipment destination for this item.')
}

function normalizeLockedSlots(slots) {
  return [...new Set((Array.isArray(slots) ? slots : []).map(Number).filter((slot) => Number.isInteger(slot) && slot >= 0 && slot <= 255))].sort((a, b) => a - b).slice(0, 46)
}

function lockedSlotSet(account) {
  return new Set(normalizeLockedSlots(account?.lockedInventorySlots))
}

function containerLabel(block) {
  if (block?.name === 'barrel') return 'barrel'
  if (block?.name === 'trapped_chest') return 'trapped chest'
  return 'chest'
}

function buildWindowSnapshot(window, registry, enchantmentsById, resourcePack = null) {
  const limit = Math.max(0, Math.min(Number(window?.inventoryStart) || window?.slots?.length || 0, 256))
  const slots = (window?.slots || []).slice(0, limit).map((item, slot) => item ? {
    slot,
    name: String(item.name || '').slice(0, 80),
    displayName: String(item.displayName || item.name || 'Unknown item').slice(0, 100),
    count: Math.max(1, Math.min(Number(item.count) || 1, 127)),
    ...itemDurability(item),
    ...itemTooltipDetails(item, registry, enchantmentsById),
    ...safeItemAppearance(resourcePack, item)
  } : null).filter(Boolean)
  const titleSource = window?.title?.json ?? window?.title
  const resourceTitle = safeTitleAppearance(resourcePack, titleSource)
  const title = resourceTitle ? 'Custom server menu' : String(extractText(window?.title) || 'Server menu').slice(0, 100)
  return { open: true, title, ...(resourceTitle ? { resourceTitle } : {}), size: limit, slots }
}

function safeItemAppearance(resourcePack, item) {
  try { return resourcePack?.itemAppearance?.(item) || {} } catch { return {} }
}

function safeTitleAppearance(resourcePack, title) {
  try { return resourcePack?.titleAppearance?.(title) || null } catch { return null }
}

function safeUrlHost(value) {
  try { return new URL(String(value)).host.slice(0, 120) || 'server' } catch { return 'server' }
}

function rejectResourcePack(bot, first, second, hash) {
  try {
    if (bot?.supportFeature?.('resourcePackUsesUUID')) {
      const uuid = [first, second].find((value) => value && typeof value === 'object')
      if (uuid) return bot._client?.write?.('resource_pack_receive', { uuid, result: 1 })
    }
    if (bot?.supportFeature?.('resourcePackUsesHash')) return bot._client?.write?.('resource_pack_receive', { hash: hash || '', result: 1 })
    return bot?._client?.write?.('resource_pack_receive', { result: 1 })
  } catch {}
}

module.exports = { itemTooltipDetails, BotManager, lockedSlotSet, shouldAutoDeposit, itemNameMatches, itemLoreMatches, windowTitleText, windowTitleMatches, lockedGuiSlot, normalizeLoginCode, extractText, parseMinecraftFormatting, parseInteractiveChat, normalizeSkinUrl, findNearestChest, buildTelemetry, buildWindowSnapshot, normalizeLockedSlots, describeNetworkError, reconnectDelaySeconds, reconnectFloorSeconds, jitterReconnectDelay, normalizeAntiAfkSettings, inspectFluidCurrent, recordFluidCorrection, installMovementPacketCompatibility, installModernPlayerInputCompatibility }
