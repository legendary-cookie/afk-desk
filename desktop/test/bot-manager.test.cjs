const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { Vec3 } = require('vec3')
const { BotManager, shouldAutoDeposit, normalizeLoginCode, extractText, parseMinecraftFormatting, parseInteractiveChat, normalizeSkinUrl, findNearestChest, buildTelemetry, buildWindowSnapshot, describeNetworkError, reconnectDelaySeconds, inspectFluidCurrent, recordFluidCorrection, installMovementPacketCompatibility, installModernPlayerInputCompatibility } = require('../electron/bot-manager.cjs')

test('malformed resource-pack art cannot prevent inventory or menu snapshots', () => {
  const badPack = { itemAppearance: () => { throw new Error('invalid model') }, titleAppearance: () => null }
  const item = { slot: 9, name: 'stone', type: 1, metadata: 0, nbt: null, count: 4 }
  const bot = new FakeBot()
  bot.inventory.items = () => [item]
  assert.equal(buildTelemetry(bot, null, false, null, badPack).inventory[0].name, 'stone')
  assert.equal(buildWindowSnapshot({ inventoryStart: 1, slots: [item], title: 'Chest' }, null, null, badPack).slots[0].name, 'stone')
})

test('auto-deposit trigger modes and locked main-inventory slots', () => {
  const slots = Array(46).fill(null)
  slots[5] = { name: 'helmet' }
  slots[45] = { name: 'shield' }
  const session = { bot: { inventory: { slots } }, account: {}, joinedAt: 1000, lastDepositAt: 0 }
  session.account.autoDepositMode = 'immediate'
  assert.equal(shouldAutoDeposit(session, 1000), true)
  session.account.autoDepositMode = 'interval'
  session.account.autoDepositInterval = 10
  assert.equal(shouldAutoDeposit(session, 10999), false)
  assert.equal(shouldAutoDeposit(session, 11000), true)
  session.account.autoDepositMode = 'inventoryFull'
  session.account.autoDepositFullThreshold = 0
  session.account.lockedInventorySlots = [9]
  assert.equal(shouldAutoDeposit(session, 2000), false)
  slots[10] = { name: 'stone' }
  for (let slot = 11; slot <= 44; slot += 1) slots[slot] = { name: 'stone' }
  assert.equal(shouldAutoDeposit(session, 2000), true)
  session.account.autoDepositMode = 'intervalOrFull'
  session.account.autoDepositInterval = 10
  slots[10] = null
  assert.equal(shouldAutoDeposit(session, 2000), false)
  assert.equal(shouldAutoDeposit(session, 11000), true)
  session.lastDepositAt = 1000
  assert.equal(shouldAutoDeposit(session, 2000), false)
  slots[10] = { name: 'stone' }
  assert.equal(shouldAutoDeposit(session, 2000), true)
})
const { computeSignedChatChecksum } = require('../electron/protocol-fixes.cjs')
const { snapshotNearbyEntities } = require('../electron/movement-compatibility.cjs')

class FakeBot extends EventEmitter {
  constructor() {
    super()
    this.username = 'Player'
    this.uuid = '123456781234123412341234567890ab'
    this.players = {}
    this.health = 20
    this.food = 18
    this.game = { dimension: 'overworld' }
    this.inventory = new EventEmitter()
    this.inventory.items = () => []
    this.inventory.slots = []
    this.entity = null
    this.controls = []
    this.messages = []
    this.writes = []
    this.settings = { locale: 'en_us' }
    this.quickBarSlot = 0
    this._client = new EventEmitter()
    this._client.write = (name, payload) => this.writes.push([name, payload])
  }
  chat(message) { this.messages.push(message) }
  tabComplete(text) { this.completed = text; return Promise.resolve([{ match: 'server', tooltip: 'Switch servers' }, '/spawn']) }
  setSettings(settings) { this.writes.push(['settings', settings]) }
  setControlState(control, value) { this.controls.push([control, value]) }
  look() { return Promise.resolve() }
  tossStack(item) { this.tossed = item; return Promise.resolve() }
  clickWindow(slot, mouseButton, mode) { this.clickedWindow = [slot, mouseButton, mode]; return Promise.resolve() }
  moveSlotItem(sourceSlot, destinationSlot) { this.movedSlot = [sourceSlot, destinationSlot]; return Promise.resolve() }
  equip(item, destination) { this.equippedItem = [item, destination]; if (destination === 'hand') this.quickBarSlot = item.slot >= 36 && item.slot <= 44 ? item.slot - 36 : 2; return Promise.resolve() }
  setQuickBarSlot(slot) { this.quickBarSlot = slot }
  closeWindow(window) { this.closedWindow = window; this.currentWindow = null; this.emit('windowClose', window) }
  end(reason) { this.emit('end', reason) }
  quit() { this.emit('end', 'quit') }
  supportFeature(name) { return name === 'seperateSignedChatCommandPacket' }
}

test('normalizes Microsoft device codes', () => {
  assert.deepEqual(normalizeLoginCode({
    user_code: 'ABCD-EFGH',
    verification_uri: 'https://microsoft.com/link',
    expires_in: 900
  }), {
    code: 'ABCD-EFGH',
    verificationUri: 'https://microsoft.com/link',
    expiresIn: 900
  })
})

test('Forge auto matching performs a fresh ping even with a remembered version', (t) => {
  const bot = new FakeBot()
  let options
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: input => { options = input; return bot } })
  t.after(() => manager.disconnect('forge-auto'))
  manager.connect({id: 'forge-auto', username: 'fixture', host: 'localhost', modLoader: 'forge', version: '', lastSuccessfulVersion: '1.12.2', antiAfk: false, autoReconnect: false})
  assert.equal(options.version, false)
})

test('default auto loader performs a fresh ping even with a remembered version', (t) => {
  let options
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: input => { options = input; return new FakeBot() } })
  t.after(() => manager.disconnect('default-auto'))
  manager.connect({ id: 'default-auto', username: 'fixture', host: 'localhost', version: '', lastSuccessfulVersion: '1.12.2', antiAfk: false, autoReconnect: false })
  assert.equal(options.version, false)
})

test('invalid account or identity paths are rejected before connection state or bot creation', () => {
  let calls = 0
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => { calls++; return new FakeBot() } })
  for (const unsafe of ['../outside', '..\\outside', 'C:\\outside', 'CON', 'account/child']) {
    for (const fields of [{ id: unsafe }, { id: 'safe', identityId: unsafe }]) {
      assert.throws(() => manager.connect({ username: 'fixture', host: 'localhost', ...fields }), /Invalid profile identifier/)
      assert.equal(calls, 0)
      assert.equal(manager.sessions.size, 0)
      assert.equal(manager.reconnects.size, 0)
    }
  }
})

test('connects, emits status, sends chat, and disconnects', () => {
  const events = []
  const bot = new FakeBot()
  let options
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: (input) => { options = input; return bot }
  })
  const account = { id: 'one', username: 'user@example.com', host: 'localhost', port: 25565, antiAfk: false, autoReconnect: false }

  manager.connect(account)
  assert.equal(options.auth, 'microsoft')
  options.onMsaCode({ user_code: 'CODE', verification_uri: 'https://microsoft.com/link' })
  assert.equal(events.at(-1)[0], 'login-code')

  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  manager.sendChat('one', 'hello')
  assert.deepEqual(bot.messages, ['hello'])
  assert.equal(events.some(([type, id, payload]) => type === 'status' && id === 'one' && payload.status === 'online'), true)

  manager.disconnect('one')
  assert.equal(events.at(-1)[2].status, 'offline')
})

test('a late end from a disconnected bot cannot clear its replacement session', (t) => {
  const events = []
  const oldBot = new FakeBot()
  oldBot.quit = () => {}
  const replacement = new FakeBot()
  const bots = [oldBot, replacement]
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bots.shift() })
  const account = { id: 'late-end', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: true }
  t.after(() => manager.disconnect(account.id))
  manager.connect(account)
  manager.disconnect(account.id)
  manager.connect(account)
  const session = manager.sessions.get(account.id)
  const reconnect = manager.reconnects.get(account.id)
  const count = events.length
  oldBot.emit('end', 'delayed network close')
  assert.equal(manager.sessions.get(account.id), session)
  assert.equal(manager.reconnects.get(account.id), reconnect)
  assert.equal(events.length, count)
})

test('disconnect detaches the old session before quit callbacks can connect again', (t) => {
  const oldBot = new FakeBot()
  const replacement = new FakeBot()
  const bots = [oldBot, replacement]
  const events = []
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bots.shift() })
  const account = { id: 'reentrant-quit', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false }
  t.after(() => manager.disconnect(account.id))
  manager.connect(account)
  oldBot.quit = () => {
    oldBot.emit('end', 'quit')
    manager.connect(account)
  }
  manager.disconnect(account.id)
  assert.equal(manager.sessions.get(account.id)?.bot, replacement)
  assert.equal(events.filter(([type]) => type === 'status').at(-1)[2].status, 'connecting')
})

test('chat completion returns bounded server suggestions and online player names', async () => {
  const bot = new FakeBot()
  bot.entity = { yaw: 0, pitch: 0 }
  bot.players = { Player: { username: 'Player' }, StarrySea: { username: 'StarrySea' } }
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'complete', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot.emit('spawn')
  assert.deepEqual(await manager.completeChat('complete', '/ser'), [
    { value: '/server', label: '/server', tooltip: 'Switch servers', source: 'server' },
    { value: '/spawn', label: '/spawn', tooltip: '', source: 'server' }
  ])
  assert.equal(bot.completed, '/ser')
  assert.deepEqual(await manager.completeChat('complete', 'Sta'), [
    { value: 'StarrySea', label: 'StarrySea', tooltip: '', source: 'player' }
  ])
  manager.disconnect('complete')
})

test('interactive chat preserves Minecraft click actions and detects plain links', () => {
  const segments = parseInteractiveChat({
    text: 'Visit ',
    extra: [
      { text: 'website', color: 'aqua', clickEvent: { action: 'open_url', value: 'https://example.com' }, hoverEvent: { action: 'show_text', value: { text: 'Open site' } } },
      { text: ' or ', color: 'white' },
      { text: '[Teleport]', clickEvent: { action: 'run_command', value: '/spawn' } }
    ]
  }, 'Visit website or [Teleport]')
  assert.deepEqual(segments[1].click, { action: 'open_url', value: 'https://example.com' })
  assert.equal(segments[1].hover, 'Open site')
  assert.deepEqual(segments[3].click, { action: 'run_command', value: '/spawn' })
  assert.deepEqual(parseInteractiveChat(null, 'Docs: https://example.com/help').at(-1).click, { action: 'open_url', value: 'https://example.com/help' })
})

test('sends separate join and server-change messages', async (t) => {
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({
    id: 'messages', username: 'user@example.com', host: 'localhost', port: 25565,
    antiAfk: false, autoReconnect: false, joinMessage: 'joined', serverChangeMessage: '/server survival', messageDelay: 0
  })
  t.after(() => manager.disconnect('messages'))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  await new Promise((resolve) => setTimeout(resolve, 5))
  bot.emit('respawn')
  bot.emit('health')
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(bot.messages, ['joined', '/server survival'])
  assert.deepEqual(bot.writes, [])
})

test('vanilla Auto detects the current server version even after a previous successful connection', () => {
  const events = []
  const bot = new FakeBot()
  bot.version = '1.21.1'
  let options
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: (input) => { options = input; return bot }
  })
  manager.connect({
    id: 'auto-version', username: 'user@example.com', host: 'localhost', port: 25565,
    modLoader: 'vanilla', version: '', lastSuccessfulVersion: '1.21.1', antiAfk: false, autoReconnect: false
  })
  assert.equal(options.version, false)
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  assert.deepEqual(events.find(([type]) => type === 'version'), ['version', 'auto-version', { version: '1.21.1', automatic: true, stable: false }])
  manager.disconnect('auto-version')
})

test('an auto-detected version is confirmed only after a stable minute online', () => {
  const events = []
  const bot = new FakeBot()
  bot.version = '1.21.1'
  let stableCallback
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: () => bot,
    scheduleNetworkTimer: (callback, delay) => {
      if (delay === 60_000) stableCallback = callback
      return `network-${delay}`
    },
    clearNetworkTimer: () => {}
  })
  manager.connect({ id: 'stable-version', username: 'user@example.com', host: 'localhost', version: '', antiAfk: false, autoReconnect: false })
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  assert.equal(events.filter(([type]) => type === 'version').length, 1)
  stableCallback()
  assert.deepEqual(events.filter(([type]) => type === 'version').at(-1), ['version', 'stable-version', { version: '1.21.1', automatic: true, stable: true }])
  manager.disconnect('stable-version')
})

test('Auto reconnect always detects the current server version', () => {
  const bots = [new FakeBot(), new FakeBot()]
  const versions = []
  let scheduled
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: () => {},
    createBot: (input) => { versions.push(input.version); return bots[versions.length - 1] },
    scheduleReconnectTimer: (callback) => { scheduled = callback; return 'retry' }
  })
  manager.connect({
    id: 'stale-version', username: 'user@example.com', host: 'localhost', port: 25565,
    modLoader: 'vanilla', version: '', lastSuccessfulVersion: '1.21.1', antiAfk: false, autoReconnect: true
  })
  bots[0].emit('end', 'unsupported protocol')
  scheduled()
  assert.deepEqual(versions, [false, false])
  manager.disconnect('stale-version')
})

test('Auto does not retry when general reconnect is off', () => {
  const bots = [new FakeBot(), new FakeBot()]
  const versions = []
  let scheduled
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {},
    createBot: (input) => { versions.push(input.version); return bots[versions.length - 1] },
    scheduleReconnectTimer: (callback) => { scheduled = callback; return 'retry' }
  })
  manager.connect({ id: 'one-shot-auto', username: 'user@example.com', host: 'localhost', modLoader: 'vanilla', version: '', lastSuccessfulVersion: '1.21.1', antiAfk: false, autoReconnect: false })
  bots[0].emit('end', 'unsupported protocol')
  assert.equal(scheduled, undefined)
  assert.deepEqual(versions, [false])
  manager.disconnect('one-shot-auto')
})

test('nearby entity diagnostics are bounded and contain no account credentials', () => {
  const self = { id: 1, position: new Vec3(0, 64, 0) }
  const bot = {
    entity: self,
    entities: {
      1: self,
      2: { id: 2, type: 'mob', name: 'zombie', position: new Vec3(1, 64, 0), velocity: new Vec3(0, 0, 0), width: 0.6, height: 1.95 },
      3: { id: 3, type: 'player', username: 'NearbyPlayer', position: new Vec3(2, 64, 0), velocity: new Vec3(0.1, 0, 0), width: 0.6, height: 1.8 },
      4: { id: 4, type: 'mob', name: 'far-away', position: new Vec3(20, 64, 0) }
    }
  }

  const result = snapshotNearbyEntities(bot, self.position)
  assert.deepEqual(result.map((entity) => entity.name), ['zombie', 'NearbyPlayer'])
  assert.equal(result[0].distance, 1)
  assert.equal(JSON.stringify(result).includes('accessToken'), false)
})

test('does not resend the same automatic server switch after its resulting respawn', async (t) => {
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({
    id: 'one-switch', username: 'user@example.com', host: 'localhost', port: 25565,
    antiAfk: false, autoReconnect: false, joinMessage: '/server towny', serverChangeMessage: '/server towny', messageDelay: 0
  })
  t.after(() => manager.disconnect('one-switch'))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  await new Promise((resolve) => setTimeout(resolve, 5))
  bot.emit('respawn')
  bot.emit('health')
  await new Promise((resolve) => setTimeout(resolve, 5))

  assert.deepEqual(bot.messages, ['/server towny'])
  assert.deepEqual(bot.writes, [])
})

test('automatic server switches wait until the world reports ready', async (t) => {
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({
    id: 'wait-for-world', username: 'user@example.com', host: 'localhost', port: 25565,
    antiAfk: false, autoReconnect: false, joinMessage: '/server towny', messageDelay: 0
  })
  t.after(() => manager.disconnect('wait-for-world'))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(bot.writes, [])

  bot.emit('health')
  await new Promise((resolve) => setTimeout(resolve, 550))
  assert.deepEqual(bot.messages, ['/server towny'])
  assert.deepEqual(bot.writes, [])
})

test('automatic server message retries after proxy failure and is confirmed by chat', async (t) => {
  const timers = []
  const events = []
  const bot = new FakeBot()
  const manager = new BotManager({
    profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot,
    scheduleNetworkTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer },
    clearNetworkTimer: (timer) => { timer.cleared = true }
  })
  manager.connect({ id: 'message-retry', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false, joinMessage: '/server towny', messageDelay: 0, serverChangeRetryMinutes: 30 })
  t.after(() => manager.disconnect('message-retry'))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(bot.messages, ['/server towny'])
  bot.emit('messagestr', 'Could not connect to that server')
  assert.ok(events.some(([type, , entry]) => type === 'log' && entry.kind === 'info' && /retrying \/server towny in 60s/.test(entry.message)))
  const retry = manager.sessions.get('message-retry').serverChangeRetryTimer
  assert.ok(retry)
  bot.emit('respawn')
  assert.equal(retry.cleared, false)
  bot.emit('messagestr', 'Connecting you to towny')
  assert.equal(retry.cleared, true)
})

test('server messages keep retrying past the old window, and zero disables retries', async (t) => {
  for (const [id, retryMinutes, expire] of [['message-retry-expired', 1, true], ['message-retry-disabled', 0, false]]) {
    const timers = []
    const bot = new FakeBot()
    const manager = new BotManager({
      profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
      scheduleNetworkTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer },
      clearNetworkTimer: (timer) => { timer.cleared = true }
    })
    manager.connect({ id, username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false, joinMessage: '/server towny', messageDelay: 0, serverChangeRetryMinutes: retryMinutes })
    t.after(() => manager.disconnect(id))
    bot.entity = { yaw: 0, pitch: 0 }
    bot.emit('spawn')
    bot.emit('health')
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (expire) manager.sessions.get(id).pendingMessageConfirmation.startedAt = Date.now() - 61_000
    bot.emit('messagestr', 'Connection refused')
    assert.equal(Boolean(manager.sessions.get(id).serverChangeRetryTimer), expire)
  }
})

test('a /server message without another kick is confirmed after twenty seconds', async (t) => {
  const timers = []
  const events = []
  const bot = new FakeBot()
  const manager = new BotManager({
    profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot,
    scheduleNetworkTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer },
    clearNetworkTimer: (timer) => { timer.cleared = true }
  })
  manager.connect({ id: 'message-no-world-change', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false, joinMessage: '/server towny', messageDelay: 0, serverChangeRetryMinutes: 30 })
  t.after(() => manager.disconnect('message-no-world-change'))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  await new Promise(resolve => setTimeout(resolve, 5))
  const confirmation = timers.find(timer => timer.ms === 20_000 && !timer.cleared)
  assert.ok(confirmation)
  confirmation.callback()
  assert.equal(manager.sessions.get('message-no-world-change').pendingMessageConfirmation, null)
  assert.equal(manager.sessions.get('message-no-world-change').serverChangeRetryTimer, null)
})

test('already-connected proxy response confirms the message without retrying', async (t) => {
  const timers = []
  const bot = new FakeBot()
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleNetworkTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer },
    clearNetworkTimer: (timer) => { timer.cleared = true }
  })
  manager.connect({ id: 'message-already-connected', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false, joinMessage: '/server towny', messageDelay: 0, serverChangeRetryMinutes: 30 })
  t.after(() => manager.disconnect('message-already-connected'))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  await new Promise(resolve => setTimeout(resolve, 5))
  bot.emit('messagestr', 'You are already connected to that server')
  assert.equal(manager.sessions.get('message-already-connected').pendingMessageConfirmation, null)
  assert.equal(manager.sessions.get('message-already-connected').serverChangeRetryTimer, null)
})

test('clearing an automatic message cancels its pending retry', async (t) => {
  const timers = []
  const bot = new FakeBot()
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleNetworkTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer },
    clearNetworkTimer: (timer) => { timer.cleared = true }
  })
  const account = { id: 'message-cleared', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false, joinMessage: '/server towny', messageDelay: 0, serverChangeRetryMinutes: 30 }
  manager.connect(account)
  t.after(() => manager.disconnect(account.id))
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  await new Promise(resolve => setTimeout(resolve, 5))
  bot.emit('messagestr', 'Could not connect')
  const retry = manager.sessions.get(account.id).serverChangeRetryTimer
  assert.ok(retry)
  manager.updateAccountConfig({ ...account, joinMessage: '' })
  assert.equal(retry.cleared, true)
})

test('live chat marks a session online and a late login event cannot downgrade it', () => {
  const events = []
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  manager.connect({ id: 'ordering', username: 'user@example.com', host: 'localhost', port: 25565, antiAfk: false, autoReconnect: false })
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('messagestr', 'Welcome')
  bot.emit('login')
  const statuses = events.filter(([type]) => type === 'status').map(([, , payload]) => payload.status)
  assert.equal(statuses.at(-1), 'online')
  manager.sendChat('ordering', 'works')
  manager.control('ordering', 'jump', 100)
  assert.deepEqual(bot.messages, ['works'])
  assert.deepEqual(bot.controls[0], ['jump', true])
  manager.disconnect('ordering')
})

test('uses the protocol chat path so modern proxy commands include required session fields', () => {
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'proxy', username: 'user@example.com', host: 'localhost', port: 25565, antiAfk: false, autoReconnect: false })
  bot.entity = { yaw: 0, pitch: 0 }
  manager.sendChat('proxy', '/server towny')
  assert.deepEqual(bot.writes, [])
  assert.deepEqual(bot.messages, ['/server towny'])
  manager.sendChat('proxy', '/home')
  assert.deepEqual(bot.messages, ['/server towny', '/home'])
  manager.disconnect('proxy')
})

test('converts 1.21.11 checksums to signed i8 and formats component kick reasons', () => {
  assert.equal(computeSignedChatChecksum([{ signature: Buffer.from([255, 255]) }]), -64)
  assert.equal(extractText({ type: 'compound', value: { color: { type: 'string', value: 'red' }, text: { type: 'string', value: 'An internal error occurred.' } } }), 'An internal error occurred.')
})

test('converts Minecraft chat formatting into safe styled text segments', () => {
  assert.deepEqual(parseMinecraftFormatting('§aGreen §lBold§r plain §#123456Hex'), [
    { text: 'Green ', color: '#55ff55' },
    { text: 'Bold', color: '#55ff55', bold: true },
    { text: ' plain ' },
    { text: 'Hex', color: '#123456' }
  ])
  assert.equal(normalizeSkinUrl('https://textures.minecraft.net/texture/abcdef123'), 'https://textures.minecraft.net/texture/abcdef123')
  assert.equal(normalizeSkinUrl('http://textures.minecraft.net/texture/abcdef123'), 'https://textures.minecraft.net/texture/abcdef123')
  assert.equal(normalizeSkinUrl('https://example.com/texture/abcdef123'), '')
})

test('emits the authenticated Minecraft identity and official skin texture', () => {
  const events = []
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  manager.connect({ id: 'skin', username: 'user@example.com', host: 'localhost', port: 25565, antiAfk: false, autoReconnect: false })
  bot.player = {
    username: 'Player',
    uuid: bot.uuid,
    skinData: { url: 'https://textures.minecraft.net/texture/abcdef123' }
  }
  bot.emit('playerUpdated', bot.player)
  assert.deepEqual(events.find(([type]) => type === 'identity'), ['identity', 'skin', {
    username: 'Player',
    uuid: bot.uuid,
    skinUrl: 'https://textures.minecraft.net/texture/abcdef123'
  }])
  manager.disconnect('skin')
})

test('builds a bounded player health, position, and inventory snapshot', () => {
  const bot = new FakeBot()
  bot.health = 17.5
  bot.entity = { position: { x: 12.34, y: 64, z: -8.76 } }
  bot.inventory.items = () => [{ slot: 36, name: 'diamond_sword', displayName: 'Diamond Sword', count: 1, nbt: { secret: true } }]
  const snapshot = buildTelemetry(bot)
  assert.equal(typeof snapshot.at, 'number')
  delete snapshot.at
  assert.deepEqual(snapshot.hud, { bossBars: [], effects: [], scoreboard: null })
  delete snapshot.hud
  assert.deepEqual(snapshot, {
    health: 17.5,
    food: 18,
    position: { x: 12.3, y: 64, z: -8.8 },
    dimension: 'overworld',
    nearestChest: null,
    inventory: [{ slot: 36, slotType: 'inventory', name: 'diamond_sword', displayName: 'Diamond Sword', count: 1 }],
    selectedHotbarSlot: 0
  })
})

test('includes armor slots and remaining durability for equipment and inventory tools', () => {
  const bot = new FakeBot()
  const helmet = { slot: 5, name: 'diamond_helmet', displayName: 'Diamond Helmet', count: 1, maxDurability: 363, durabilityUsed: 13 }
  const sword = { slot: 36, name: 'diamond_sword', displayName: 'Diamond Sword', customName: 'Town Blade', customLore: ['{"text":"Bound ","color":"gold","extra":[{"text":"to town","italic":false}]}', '{"text":"Soulbound","color":"dark_purple"}'], enchants: [{ name: 'sharpness', lvl: 5 }], count: 1, maxDurability: 1561, durabilityUsed: 61 }
  bot.inventory.slots[5] = helmet
  bot.inventory.slots[36] = sword
  bot.inventory.items = () => [sword]

  const snapshot = buildTelemetry(bot)

  assert.deepEqual(snapshot.inventory, [
    { slot: 5, slotType: 'helmet', name: 'diamond_helmet', displayName: 'Diamond Helmet', count: 1, durability: { remaining: 350, maximum: 363, percent: 96 } },
    { slot: 36, slotType: 'inventory', name: 'diamond_sword', displayName: 'Diamond Sword', count: 1, durability: { remaining: 1500, maximum: 1561, percent: 96 }, customName: 'Town Blade', lore: ['Bound to town', 'Soulbound'], loreSegments: [[{ text: 'Bound ', color: '#ffaa00' }, { text: 'to town', color: '#ffaa00', italic: false }], [{ text: 'Soulbound', color: '#aa00aa' }]], enchants: [{ name: 'sharpness', level: 5 }] }
  ])
})

test('reads modern component enchantments, lore, and names when item getters are unavailable', () => {
  const bot = new FakeBot()
  const item = {
    slot: 36, name: 'netherite_sword', displayName: 'Netherite Sword', count: 1,
    get customName () { throw new Error('unsupported getter') },
    get customLore () { throw new Error('unsupported getter') },
    get enchants () { throw new Error('unsupported getter') },
    componentMap: new Map([
      ['custom_name', { data: '{"text":"Star Blade","color":"aqua"}' }],
      ['lore', { data: { lines: ['{"text":"Ancient relic","color":"dark_purple"}'] } }],
      ['enchantments', { data: { levels: { 'minecraft:sharpness': 5, 'minecraft:mending': 1 } } }]
    ])
  }
  bot.inventory.slots[36] = item
  bot.inventory.items = () => [item]

  const [snapshot] = buildTelemetry(bot).inventory
  assert.equal(snapshot.customName, 'Star Blade')
  assert.deepEqual(snapshot.lore, ['Ancient relic'])
  assert.deepEqual(snapshot.enchants, [{ name: 'sharpness', level: 5 }, { name: 'mending', level: 1 }])
})

test('reads numeric modern enchantment components and wrapped levels without defaulting to level one', () => {
  const bot = new FakeBot()
  bot.__afkDeskEnchantmentsById = new Map([[10, 'efficiency'], [11, 'sharpness'], [12, 'unbreaking']])
  const item = {
    slot: 36, name: 'diamond_sword', displayName: 'Diamond Sword', count: 1,
    get enchants () { return { enchantments: [{ id: 11, level: 5 }, { id: { value: 12 }, level: { type: 'varint', value: 3 } }] } }
  }
  bot.inventory.slots[36] = item
  bot.inventory.items = () => [item]

  const [snapshot] = buildTelemetry(bot).inventory
  assert.deepEqual(snapshot.enchants, [{ name: 'sharpness', level: 5 }, { name: 'unbreaking', level: 3 }])
})

test('uses the server enchantment registry order instead of alphabetic static ids', () => {
  const events = []
  const diagnostics = []
  const bot = new FakeBot()
  bot.registry = { enchantmentsArray: [{ id: 0, name: 'aqua_affinity' }, { id: 1, name: 'bane_of_arthropods' }] }
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), diagnose: (entry) => diagnostics.push(entry), createBot: () => bot })
  manager.connect({ id: 'dynamic-enchants', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot._client.emit('registry_data', {
    id: 'minecraft:enchantment',
    entries: [{ key: 'minecraft:protection' }, { key: 'minecraft:fire_protection' }, { key: 'minecraft:feather_falling' }]
  })
  const item = {
    slot: 36, name: 'diamond_boots', displayName: 'Diamond Boots', count: 1,
    enchants: { enchantments: [{ id: 2, level: 4 }] }
  }
  bot.inventory.slots[36] = item
  bot.inventory.items = () => [item]
  bot.entity = { position: { x: 0, y: 64, z: 0 } }
  bot.emit('health')

  const telemetry = events.findLast(([type]) => type === 'telemetry')?.[2]
  assert.deepEqual(telemetry.inventory[0].enchants, [{ name: 'feather_falling', level: 4 }])
  assert.deepEqual(diagnostics.find((entry) => entry.event === 'enchantment_registry')?.entries, [[0, 'protection'], [1, 'fire_protection'], [2, 'feather_falling']])
  manager.disconnect('dynamic-enchants')
})

test('reads stored enchantments when the generic item getter returns an empty list', () => {
  const bot = new FakeBot()
  const item = {
    slot: 36, name: 'enchanted_book', displayName: 'Enchanted Book', count: 1,
    enchants: [],
    componentMap: new Map([['stored_enchantments', { data: { levels: new Map([['minecraft:fortune', { value: 3 }]]) } }]])
  }
  bot.inventory.slots[36] = item
  bot.inventory.items = () => [item]

  const [snapshot] = buildTelemetry(bot).inventory
  assert.deepEqual(snapshot.enchants, [{ name: 'fortune', level: 3 }])
})

test('drops only the inventory stack selected by slot', async () => {
  const events = []
  const bot = new FakeBot()
  const selected = { slot: 37, type: 264, metadata: 0, name: 'diamond', displayName: 'Diamond', count: 3 }
  bot.inventory.items = () => [selected]
  bot.inventory.slots[37] = selected
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  manager.connect({ id: 'drop', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot.entity = { position: { x: 0, y: 64, z: 0 } }

  await manager.dropStack('drop', 37)

  assert.equal(bot.tossed, selected)
  assert.match(events.find(([type]) => type === 'log')?.[2].message, /Dropped 3 × Diamond/)
  await assert.rejects(manager.dropStack('drop', 38), /no longer available/i)
  manager.disconnect('drop')
})

test('locked inventory stacks cannot be dropped', async () => {
  const bot = new FakeBot()
  const selected = { slot: 37, type: 264, metadata: 0, name: 'diamond', displayName: 'Diamond', count: 3 }
  bot.inventory.items = () => [selected]
  bot.inventory.slots[37] = selected
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'locked-drop', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, lockedInventorySlots: [37] })
  bot.entity = { position: { x: 0, y: 64, z: 0 } }

  await assert.rejects(manager.dropStack('locked-drop', 37), /locked/i)
  assert.equal(bot.tossed, undefined)
  manager.disconnect('locked-drop')
})

test('moves or swaps player inventory slots and blocks changes while a server window is open', async () => {
  const bot = new FakeBot()
  const item = { slot: 9, type: 1, name: 'stone', displayName: 'Stone', count: 1 }
  bot.inventory.slots[9] = item
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'move', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot.entity = { position: { x: 0, y: 64, z: 0 } }

  await manager.moveInventorySlot('move', 9, 36)
  assert.deepEqual(bot.movedSlot, [9, 36])
  await assert.rejects(manager.moveInventorySlot('move', 9, 9), /different destination/i)
  bot.currentWindow = { id: 2 }
  await assert.rejects(manager.moveInventorySlot('move', 9, 37), /close the server menu/i)
  manager.disconnect('move')
})

test('equips selected gear and can hold an inventory or hotbar item', async () => {
  const bot = new FakeBot()
  const helmet = { slot: 9, type: 310, name: 'diamond_helmet', displayName: 'Diamond Helmet', count: 1 }
  const sword = { slot: 40, type: 276, name: 'diamond_sword', displayName: 'Diamond Sword', count: 1 }
  bot.inventory.slots[9] = helmet
  bot.inventory.slots[40] = sword
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'equip', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot.entity = { position: { x: 0, y: 64, z: 0 } }

  assert.deepEqual(await manager.equipInventoryItem('equip', 9, 'auto'), { sourceSlot: 9, targetSlot: 5, destination: 'head' })
  assert.deepEqual(bot.equippedItem, [helmet, 'head'])
  assert.deepEqual(await manager.equipInventoryItem('equip', 40, 'hand'), { sourceSlot: 40, targetSlot: 40, destination: 'hand' })
  assert.equal(bot.quickBarSlot, 4)
  await assert.rejects(manager.equipInventoryItem('equip', 9, 'invalid'), /equipment destination/i)
  manager.disconnect('equip')
})

test('finds the closest chest and deposits all inventory stacks only when enabled', async () => {
  const events = []
  const bot = new FakeBot()
  const items = [
    { slot: 36, type: 4, metadata: 0, nbt: null, name: 'cobblestone', displayName: 'Cobblestone', count: 64 },
    { slot: 37, type: 264, metadata: 0, nbt: null, name: 'diamond', displayName: 'Diamond', count: 2 }
  ]
  bot.inventory.items = () => items
  bot.inventory.inventoryStart = 9
  for (const item of items) bot.inventory.slots[item.slot] = item
  bot.entity = { position: { x: 10, y: 64, z: 10 } }
  bot.findBlock = ({ matching, maxDistance }) => {
    assert.equal(maxDistance, 5)
    const block = { name: 'chest', position: { x: 11, y: 64, z: 10 } }
    return matching(block) ? block : null
  }
  bot.canSeeBlock = () => true
  const deposits = []
  let closed = false
  const depositClosed = Promise.withResolvers()
  bot.openChest = async () => ({
    inventoryStart: 27,
    inventoryEnd: 63,
    slots: Array.from({ length: 63 }, (_, slot) => bot.inventory.slots[slot - 18] || null),
    close: () => { closed = true; depositClosed.resolve() }
  })
  bot.transfer = async ({ itemType, metadata, count, nbt }) => deposits.push([itemType, metadata, count, nbt])
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  manager.connect({ id: 'chest', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, autoDepositToChest: false })

  await manager.refreshChest('chest')
  assert.deepEqual(deposits, [])
  assert.deepEqual(events.filter(([type]) => type === 'telemetry').at(-1)[2].nearestChest, { type: 'chest', x: 11, y: 64, z: 10, distance: 1 })

  manager.setAutoDeposit('chest', true)
  await depositClosed.promise
  assert.deepEqual(deposits, [[4, 0, 64, null], [264, 0, 2, null]])
  assert.equal(closed, true)
  assert.match(events.filter(([type]) => type === 'log').at(-1)[2].message, /Deposited 66 items into chest at 11, 64, 10/)
  manager.disconnect('chest')
})

test('auto-deposit search uses the account range and rejects containers without line of sight', () => {
  const bot = new FakeBot()
  bot.entity = { position: { x: 10, y: 64, z: 10 } }
  const hidden = { name: 'chest', position: { x: 11, y: 64, z: 10 } }
  const visible = { name: 'barrel', position: { x: 17, y: 64, z: 10 } }
  let expectedRange = 9
  bot.canSeeBlock = (block) => block === visible
  bot.findBlock = ({ matching, maxDistance, useExtraInfo }) => {
    assert.equal(maxDistance, expectedRange)
    assert.equal(matching(hidden), true)
    assert.equal(useExtraInfo(hidden), false)
    assert.equal(useExtraInfo(visible), true)
    return visible
  }

  assert.equal(findNearestChest(bot, 9), visible)
  expectedRange = 16
  assert.equal(findNearestChest(bot, 100), visible)
  expectedRange = 1
  assert.equal(findNearestChest(bot, 0), visible)
})

test('turning auto-deposit off cancels the remaining queued stacks and closes the container', async (t) => {
  const bot = new FakeBot()
  const firstDepositStarted = Promise.withResolvers()
  const releaseFirstDeposit = Promise.withResolvers()
  const depositClosed = Promise.withResolvers()
  const deposits = []
  let closed = false
  const items = [
    { slot: 36, type: 4, metadata: 0, nbt: null, count: 64 },
    { slot: 37, type: 264, metadata: 0, nbt: null, count: 2 }
  ]
  bot.inventory.items = () => items
  bot.inventory.inventoryStart = 9
  for (const item of items) bot.inventory.slots[item.slot] = item
  bot.entity = { position: { x: 10, y: 64, z: 10 } }
  bot.canSeeBlock = () => true
  bot.findBlock = ({ useExtraInfo }) => {
    const block = { name: 'chest', position: { x: 11, y: 64, z: 10 } }
    return useExtraInfo(block) ? block : null
  }
  bot.openChest = async () => ({
    inventoryStart: 27,
    inventoryEnd: 63,
    slots: Array.from({ length: 63 }, (_, slot) => bot.inventory.slots[slot - 18] || null),
    close: () => { closed = true; depositClosed.resolve() }
  })
  bot.transfer = async ({ itemType, metadata, count, nbt }) => {
    deposits.push([itemType, metadata, count, nbt])
    if (deposits.length === 1) {
      firstDepositStarted.resolve()
      await releaseFirstDeposit.promise
    }
  }
  const events = []
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  t.after(() => manager.disconnect('cancel-deposit'))
  manager.connect({
    id: 'cancel-deposit', username: 'user@example.com', host: 'localhost', antiAfk: false,
    autoReconnect: false, autoDepositToChest: false
  })

  manager.setAutoDeposit('cancel-deposit', true)
  await firstDepositStarted.promise
  manager.setAutoDeposit('cancel-deposit', false)
  releaseFirstDeposit.resolve()
  await depositClosed.promise
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(deposits, [[4, 0, 64, null]])
  assert.equal(closed, true)
  assert.equal(events.some(([type, , payload]) => type === 'log' && /Auto-deposit failed/.test(payload.message)), false)
})

test('auto-deposit supports barrels and leaves locked stacks in inventory', async (t) => {
  const events = []
  const bot = new FakeBot()
  const locked = { slot: 36, type: 276, metadata: 0, nbt: null, name: 'diamond_sword', displayName: 'Diamond Sword', count: 1 }
  const unlocked = { slot: 37, type: 4, metadata: 0, nbt: null, name: 'cobblestone', displayName: 'Cobblestone', count: 12 }
  bot.inventory.items = () => [locked, unlocked]
  bot.inventory.inventoryStart = 9
  bot.inventory.slots[36] = locked
  bot.inventory.slots[37] = unlocked
  bot.entity = { position: { x: 10, y: 64, z: 10 } }
  bot.findBlock = ({ matching }) => {
    const block = { name: 'barrel', position: { x: 10, y: 64, z: 11 } }
    return matching(block) ? block : null
  }
  bot.canSeeBlock = () => true
  const deposits = []
  bot.openContainer = async () => {
    const container = {
      inventoryStart: 27,
      inventoryEnd: 63,
      slots: Array.from({ length: 63 }, (_, slot) => bot.inventory.slots[slot - 18] || null),
      close: () => bot.emit('windowClose', container)
    }
    bot.emit('windowOpen', container)
    return container
  }
  bot.transfer = async ({ itemType, metadata, count, nbt }) => deposits.push([itemType, metadata, count, nbt])
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  t.after(() => manager.disconnect('barrel'))
  manager.connect({
    id: 'barrel', username: 'user@example.com', host: 'localhost', antiAfk: false,
    autoReconnect: false, autoDepositToChest: true, lockedInventorySlots: [36]
  })
  await manager.refreshChest('barrel')

  assert.deepEqual(deposits, [[4, 0, 12, null]])
  assert.equal(events.filter(([type]) => type === 'telemetry').at(-1)[2].nearestChest.type, 'barrel')
  assert.match(events.filter(([type]) => type === 'log').at(-1)[2].message, /Deposited 12 items into barrel/i)
  assert.equal(events.some(([type]) => type === 'window'), false)
})

test('auto-deposit and manual deposit preserve a locked stack when an identical unlocked stack exists', async (t) => {
  const bot = new FakeBot()
  bot.entity = { position: { x: 10, y: 64, z: 10 } }
  bot.inventory.inventoryStart = 9
  const stone = (slot) => ({ slot, type: 1, metadata: 0, nbt: null, name: 'stone', displayName: 'Stone', count: 64 })
  bot.inventory.slots[9] = stone(9)
  bot.inventory.slots[10] = stone(10)
  bot.inventory.items = () => bot.inventory.slots.filter(Boolean)
  bot.findBlock = ({ matching }) => {
    const block = { name: 'chest', position: { x: 11, y: 64, z: 10 } }
    return matching(block) ? block : null
  }
  bot.canSeeBlock = () => true
  const closed = Promise.withResolvers()
  bot.openChest = async () => ({
    inventoryStart: 27,
    inventoryEnd: 63,
    slots: Array.from({ length: 63 }, (_, slot) => slot === 27 ? bot.inventory.slots[9] : slot === 28 ? bot.inventory.slots[10] : null),
    deposit: async (type) => {
      const slot = bot.inventory.slots.findIndex((item) => item?.type === type)
      bot.inventory.slots[slot] = null
    },
    close: () => closed.resolve()
  })
  bot.transfer = async ({ window, itemType, sourceStart, sourceEnd }) => {
    const source = window.slots.findIndex((item, slot) => slot >= sourceStart && slot < sourceEnd && item?.type === itemType)
    assert.notEqual(source, -1)
    bot.inventory.slots[source - (window.inventoryStart - bot.inventory.inventoryStart)] = null
  }
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  t.after(() => manager.disconnect('locked-identical'))
  manager.connect({ id: 'locked-identical', username: 'fixture', host: 'localhost', antiAfk: false, autoReconnect: false, autoDepositToChest: true, lockedInventorySlots: [9] })
  await manager.refreshChest('locked-identical')
  await closed.promise
  assert.equal(bot.inventory.slots[9]?.count, 64)
  assert.equal(bot.inventory.slots[10], null)

  bot.inventory.slots[10] = stone(10)
  await manager.depositSlot('locked-identical', 10, 64)
  assert.equal(bot.inventory.slots[9]?.count, 64)
  assert.equal(bot.inventory.slots[10], null)
})

test('dropping part of an unlocked stack cannot consume a matching locked stack', async (t) => {
  const bot = new FakeBot()
  bot.entity = { position: { x: 0, y: 64, z: 0 } }
  bot.inventory.inventoryStart = 9
  bot.inventory.inventoryEnd = 45
  bot.inventory.slots[9] = { slot: 9, type: 1, metadata: 0, nbt: null, name: 'stone', count: 64 }
  bot.inventory.slots[10] = { slot: 10, type: 1, metadata: 0, nbt: null, name: 'stone', count: 64 }
  bot.toss = async (type, _metadata, count) => {
    const slot = bot.inventory.slots.findIndex(item => item?.type === type)
    bot.inventory.slots[slot].count -= count
  }
  bot.transfer = async ({ sourceStart, count }) => { bot.inventory.slots[sourceStart].count -= count }
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  t.after(() => manager.disconnect('locked-partial-drop'))
  manager.connect({ id: 'locked-partial-drop', username: 'fixture', host: 'localhost', antiAfk: false,
    autoReconnect: false, lockedInventorySlots: [9] })
  await manager.dropItems('locked-partial-drop', 10, 5)
  assert.equal(bot.inventory.slots[9].count, 64)
  assert.equal(bot.inventory.slots[10].count, 59)
})

test('emits server container menus and supports safe left-click interaction', async () => {
  const events = []
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  manager.connect({ id: 'menu', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot.entity = { position: { x: 0, y: 64, z: 0 } }
  bot.emit('spawn')
  const menu = {
    id: 4,
    title: 'Town Menu',
    inventoryStart: 9,
    slots: [{ slot: 0, name: 'emerald', displayName: 'Join Town', count: 1 }, null]
  }
  bot.currentWindow = menu

  bot.emit('windowOpen', menu)
  assert.deepEqual(events.filter(([type]) => type === 'window').at(-1)[2], {
    open: true,
    title: 'Town Menu',
    size: 9,
    slots: [{ slot: 0, name: 'emerald', displayName: 'Join Town', count: 1 }]
  })

  await manager.clickWindowSlot('menu', 0)
  assert.deepEqual(bot.clickedWindow, [0, 0, 0])
  await assert.rejects(manager.clickWindowSlot('menu', 'not-a-slot'), /invalid server-menu slot/i)
  await assert.rejects(manager.clickWindowSlot('menu', 9), /only server-menu slots/i)
  manager.closeWindow('menu')
  assert.equal(bot.closedWindow, menu)
  assert.deepEqual(events.filter(([type]) => type === 'window').at(-1)[2], { open: false })
  manager.disconnect('menu')
})

test('loads and accepts a server resource pack before refreshing custom menu art', async () => {
  const events = []
  const bot = new FakeBot()
  let accepted = 0
  let loaded
  bot.acceptResourcePack = () => { accepted++ }
  bot.denyResourcePack = () => { throw new Error('resource pack should load') }
  const resourcePack = {
    source: 'https://packs.example/menu.zip',
    sha1: 'abc',
    itemAppearance: (item) => item.name === 'gold_nugget' ? { resourceIcon: 'data:image/png;base64,custom', resourceModel: 'veridian:item/mission' } : {},
    titleAppearance: () => ({ text: '\ue001', glyphs: [{ character: '\ue001', image: 'data:image/png;base64,custom', advance: 16 }] })
  }
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: () => bot,
    resourcePackLoader: { load: async (...args) => { loaded = args; return resourcePack } }
  })
  manager.connect({ id: 'pack', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  bot.currentWindow = { title: '\ue001', inventoryStart: 9, slots: [{ name: 'gold_nugget', displayName: 'Mission', count: 1 }] }

  bot.emit('resourcePack', '0123456789012345678901234567890123456789', 'https://packs.example/menu.zip?token=private')
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(loaded, ['https://packs.example/menu.zip?token=private', '0123456789012345678901234567890123456789', { allowPrivateHosts: false, useLauncherPackCache: true }])
  assert.equal(accepted, 1)
  const menu = events.filter(([type]) => type === 'window').at(-1)[2]
  assert.equal(menu.title, 'Custom server menu')
  assert.equal(menu.resourceTitle.text, '\ue001')
  assert.equal(menu.slots[0].resourceModel, 'veridian:item/mission')
  assert.match(menu.slots[0].resourceIcon, /^data:image\/png/)
  assert.equal(events.some(([type]) => type === 'window'), true)
  assert.equal(events.some(([type, , payload]) => type === 'log' && /Custom menu art is enabled/.test(payload.message)), true)
  manager.disconnect('pack')
})

test('resends client settings after Velocity enters configuration', async () => {
  const events = []
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: (...event) => events.push(event), createBot: () => bot })
  manager.connect({ id: 'velocity', username: 'user@example.com', host: 'localhost', port: 25565, antiAfk: false, autoReconnect: false })

  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('health')
  bot._client.on('start_configuration', () => bot._client.write('configuration_acknowledged', {}))
  bot._client.emit('start_configuration')
  await new Promise((resolve) => queueMicrotask(resolve))

  assert.deepEqual(bot.writes.map(([name]) => name), ['configuration_acknowledged', 'settings'])
  assert.equal(events.at(-1)[2].detail, 'Switching servers…')
  bot._client.emit('finish_configuration')
  assert.equal(events.filter(([type]) => type === 'status').at(-1)[2].detail, 'Joining world…')
  bot.emit('login')
  assert.equal(events.filter(([type]) => type === 'status').at(-1)[2].status, 'online')
  bot.emit('messagestr', 'Towny is ready')
  assert.equal(events.filter(([type]) => type === 'status').at(-1)[2].status, 'online')
  manager.disconnect('velocity')
})

test('automatically reconnects after a kick and manual disconnect cancels retries', () => {
  const events = []
  const bots = [new FakeBot(), new FakeBot()]
  let created = 0
  let scheduled
  const cleared = []
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: () => bots[created++],
    scheduleReconnectTimer: (callback, delay) => { scheduled = { callback, delay }; return 'retry-timer' },
    random: () => 0.5,
    clearReconnectTimer: (timer) => cleared.push(timer)
  })
  const account = {
    id: 'retry', username: 'user@example.com', host: 'localhost', port: 25565,
    antiAfk: false, autoReconnect: true, autoReconnectDelay: 5, autoReconnectMaxAttempts: 3
  }

  manager.connect(account)
  bots[0].emit('kicked', 'Temporary failure')
  bots[0].emit('end', 'socketClosed')
  assert.equal(scheduled.delay, 5000)
  assert.equal(events.at(-1)[2].status, 'reconnecting')

  scheduled.callback()
  assert.equal(created, 2)
  assert.equal(events.at(-1)[2].detail, 'Reconnect attempt 1…')
  manager.disconnect('retry')
  assert.equal(events.at(-1)[2].status, 'offline')
  assert.deepEqual(cleared, [])
})

test('only resets reconnect backoff after a stable minute online', () => {
  const bot = new FakeBot()
  const networkTimers = []
  let reconnectTimer
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleNetworkTimer: (callback, delay) => { networkTimers.push({ callback, delay }); return `network-${networkTimers.length}` },
    clearNetworkTimer: () => {}, random: () => 0.5,
    scheduleReconnectTimer: (callback, delay) => { reconnectTimer = { callback, delay }; return 'reconnect' }
  })
  const account = { id: 'stable', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: true, autoReconnectDelay: 5 }
  manager.reconnects.set(account.id, { attempts: 1, timer: null, manual: false, account })
  manager.connect(account, { reconnecting: true })
  bot.entity = { yaw: 0, pitch: 0 }
  bot.emit('spawn')
  bot.emit('kicked', 'Backend switch failed')
  bot.emit('end', 'socketClosed')

  assert.equal(networkTimers.some(({ delay }) => delay === 60_000), true)
  assert.equal(reconnectTimer.delay, 10_000)
})

test('rate-limit reconnects wait at least thirty seconds', () => {
  assert.equal(reconnectDelaySeconds({ autoReconnectDelay: 5 }, 'You are logging in too fast, try again later.', 1), 30)
  assert.equal(reconnectDelaySeconds({ autoReconnectDelay: 5 }, 'socketClosed', 2), 10)
})

test('classifies common network failures with useful retry details', () => {
  assert.deepEqual(describeNetworkError(Object.assign(new Error('getaddrinfo ENOTFOUND play.invalid'), { code: 'ENOTFOUND' })), {
    code: 'ENOTFOUND',
    message: 'Could not resolve the server address. Check DNS and the server name.',
    retryable: true
  })
  assert.deepEqual(describeNetworkError(new Error('client timed out after 45000 milliseconds')), {
    code: 'ETIMEDOUT',
    message: 'The server stopped responding before the connection completed.',
    retryable: true
  })
})

test('ends a stuck network session so auto-reconnect can recover it', () => {
  const events = []
  const bot = new FakeBot()
  const networkTimers = []
  let reconnectTimer
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: () => bot,
    scheduleNetworkTimer: (callback, delay) => { networkTimers.push({ callback, delay }); return `network-${networkTimers.length}` },
    clearNetworkTimer: () => {}, random: () => 0.5,
    scheduleReconnectTimer: (callback, delay) => { reconnectTimer = { callback, delay }; return 'reconnect' }
  })
  manager.connect({ id: 'network', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: true, autoReconnectDelay: 5 })
  const error = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
  bot.emit('error', error)

  assert.equal(networkTimers[0].delay, 60_000)
  assert.equal(networkTimers[1].delay, 1_000)
  assert.match(events.find(([type]) => type === 'log')?.[2].message, /Connection was reset/)
  networkTimers[1].callback()
  assert.equal(reconnectTimer.delay, 5000)
  assert.equal(events.filter(([type]) => type === 'status').at(-1)[2].status, 'reconnecting')
})

test('schedules one randomly selected anti-AFK action within the chosen delay range', () => {
  const bot = new FakeBot()
  const timers = []
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot, random: () => 0.5,
    scheduleAntiAfkTimer: (callback, delay) => { timers.push({ callback, delay }); return `afk-${timers.length}` },
    clearAntiAfkTimer: () => {}
  })
  manager.connect({
    id: 'custom-afk', username: 'user@example.com', host: 'localhost', autoReconnect: false,
    antiAfk: true, antiAfkMinDelay: 20, antiAfkMaxDelay: 40, antiAfkActionDuration: 0.5,
    antiAfkJump: true, antiAfkLook: false, antiAfkSneak: true, antiAfkSwing: true, antiAfkWalk: false
  })
  bot.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 }, velocity: { x: 0, y: 0, z: 0 } }
  bot.swingArm = (hand) => { bot.swung = hand }
  bot.emit('spawn')

  assert.equal(timers[0].delay, 30_000)
  timers[0].callback()
  assert.deepEqual(bot.controls.slice(0, 1), [['sneak', true]])
  assert.equal(bot.swung, undefined)
  assert.equal(timers.some(({ delay }) => delay === 500), true)
  assert.equal(timers.filter(({ delay }) => delay === 30_000).length, 2)
  manager.disconnect('custom-afk')
})

test('environmental movement defaults on and can be disabled without breaking manual controls', () => {
  const bot = new FakeBot()
  const timers = []
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleAntiAfkTimer: (callback, delay) => { timers.push({ callback, delay }); return `physics-${timers.length}` },
    clearAntiAfkTimer: () => {}
  })
  manager.connect({ id: 'physics', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, environmentalMovement: false })
  bot.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 }, velocity: { x: 0, y: 0, z: 0 } }
  assert.equal(bot.physicsEnabled, false)
  manager.control('physics', 'forward', 350)
  assert.equal(bot.physicsEnabled, true)
  const release = timers.find(({ delay }) => delay === 350)
  assert.ok(release)
  release.callback()
  const restore = timers.find(({ delay }) => delay === 200)
  assert.ok(restore)
  restore.callback()
  assert.equal(bot.physicsEnabled, false)
  manager.disconnect('physics')
})

test('manual movement stays active until release and repeated presses cannot release a newer hold', (t) => {
  const bot = new FakeBot()
  const timers = []
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleAntiAfkTimer: (callback, delay) => {
      const timer = { callback, delay, cleared: false }
      timers.push(timer)
      return timer
    },
    clearAntiAfkTimer: (timer) => { timer.cleared = true }
  })
  manager.connect({ id: 'held-controls', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
  t.after(() => manager.disconnect('held-controls'))
  bot.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 }, velocity: { x: 0, y: 0, z: 0 } }

  manager.setControlState('held-controls', 'forward', true)
  assert.deepEqual(bot.controls.at(-1), ['forward', true])
  assert.equal(timers.length, 0)

  manager.control('held-controls', 'forward', 350)
  const oldRelease = timers.at(-1)
  manager.setControlState('held-controls', 'forward', true)
  assert.equal(oldRelease.cleared, true)
  oldRelease.callback()
  assert.notDeepEqual(bot.controls.at(-1), ['forward', false])

  manager.setControlState('held-controls', 'forward', false)
  assert.deepEqual(bot.controls.at(-1), ['forward', false])
})

test('environment diagnostics do not add a second movement simulation after Mineflayer physics', (t) => {
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'native-physics', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, environmentalMovement: true })
  t.after(() => manager.disconnect('native-physics'))
  bot.entity = { id: 1, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0.0112, 0, 0), height: 1.8 }
  bot.entities = {
    1: bot.entity,
    2: { id: 2, type: 'mob', position: new Vec3(0.8, 64, 0.5), height: 1.8, isValid: true }
  }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    const metadata = x === 1 && y === 64 && z === 0 ? 2 : 1
    return { name: 'water', metadata, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }

  bot.emit('physicsTick')

  assert.deepEqual(bot.entity.velocity, new Vec3(0.0112, 0, 0))
})

test('flowing water inspection reports current without changing velocity', () => {
  const bot = new FakeBot()
  bot.entity = { position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    const key = `${Math.floor(position.x)},${Math.floor(position.y)},${Math.floor(position.z)}`
    const metadata = key === '1,64,0' ? 2 : 1
    return { name: 'water', metadata, position: new Vec3(Math.floor(position.x), Math.floor(position.y), Math.floor(position.z)), boundingBox: 'empty' }
  }

  assert.equal(inspectFluidCurrent(bot), true)
  assert.deepEqual(bot.entity.velocity, new Vec3(0, 0, 0))

  bot.entity.velocity = new Vec3(0, 0, 0)
  bot.blockAt = (position) => ({ name: 'stone', metadata: 0, position })
  assert.equal(inspectFluidCurrent(bot), false)
  assert.deepEqual(bot.entity.velocity, new Vec3(0, 0, 0))
})

test('fluid diagnostics do not report current through a solid wall', () => {
  const bot = new FakeBot()
  const motion = {}
  bot.entity = { position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0), height: 1.8 }
  bot.blockAt = (position) => {
    const point = position.floored()
    if (point.equals(new Vec3(0, 64, 0))) return { name: 'water', metadata: 0, position: point, boundingBox: 'empty' }
    if (point.equals(new Vec3(1, 64, 0))) return { name: 'water', metadata: 1, position: point, boundingBox: 'empty' }
    if (point.equals(new Vec3(0, 64, 1))) return { name: 'stone', metadata: 0, position: point, boundingBox: 'block' }
    if (point.equals(new Vec3(0, 63, 1))) return { name: 'water', metadata: 1, position: point, boundingBox: 'empty' }
    return { name: point.y < 64 ? 'stone' : 'air', metadata: 0, position: point, boundingBox: point.y < 64 ? 'block' : 'empty' }
  }

  assert.equal(inspectFluidCurrent(bot, motion), true)
  assert.ok(Math.abs(motion.currentX - 1) < 1e-9)
  assert.ok(Math.abs(motion.currentZ) < 1e-9, `solid wall leaked Z current: ${motion.currentZ}`)
})

test('fluid diagnostics do not report current through a dry wall sign', () => {
  const bot = new FakeBot()
  const motion = {}
  bot.entity = { position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0), height: 1.8 }
  bot.blockAt = (position) => {
    const point = position.floored()
    if (point.equals(new Vec3(0, 64, 0))) return { name: 'water', metadata: 0, position: point, boundingBox: 'empty', material: 'default' }
    if (point.equals(new Vec3(1, 64, 0))) return { name: 'water', metadata: 1, position: point, boundingBox: 'empty', material: 'default' }
    if (point.equals(new Vec3(0, 64, 1))) return { name: 'spruce_wall_sign', metadata: 1, position: point, boundingBox: 'empty', material: 'mineable/axe', isWaterlogged: false }
    if (point.equals(new Vec3(0, 63, 1))) return { name: 'water', metadata: 1, position: point, boundingBox: 'empty', material: 'default' }
    return { name: point.y < 64 ? 'stone' : 'air', metadata: 0, position: point, boundingBox: point.y < 64 ? 'block' : 'empty', material: point.y < 64 ? 'mineable/pickaxe' : 'default' }
  }

  assert.equal(inspectFluidCurrent(bot, motion), true)
  assert.ok(Math.abs(motion.currentX - 1) < 1e-9)
  assert.ok(Math.abs(motion.currentZ) < 1e-9, `wall sign leaked Z current: ${motion.currentZ}`)
})

test('flowing water intersecting the player bounding box is detected without changing velocity', () => {
  const bot = new FakeBot()
  bot.entity = { position: new Vec3(0.8, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    if ((x !== 1 && x !== 2) || y !== 64 || z !== 0) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    return { name: 'water', metadata: x === 1 ? 1 : 2, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }

  assert.equal(inspectFluidCurrent(bot), true)
  assert.deepEqual(bot.entity.velocity, new Vec3(0, 0, 0))
})

test('surface water flicker preserves diagnostics briefly but genuine dry movement resets it', () => {
  const bot = new FakeBot()
  bot.entity = { position: new Vec3(0.8, 64, 0.5), velocity: new Vec3(0, 0, 0), isInWater: true }
  let waterVisible = true
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    if (!waterVisible || (x !== 1 && x !== 2) || y !== 64 || z !== 0) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    return { name: 'water', metadata: x === 1 ? 1 : 2, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }
  const motion = { serverCorrections: 12, stalledCorrections: 12 }

  assert.equal(inspectFluidCurrent(bot, motion), true)
  waterVisible = false
  bot.entity.isInWater = false
  assert.equal(inspectFluidCurrent(bot, motion), true)
  assert.equal(motion.stalledCorrections, 12)

  motion.lastFluidAt = Date.now() - 1000
  assert.equal(inspectFluidCurrent(bot, motion), false)
  assert.equal(motion.stalledCorrections, 0)
  assert.equal(motion.status, 'dry')
})

test('repeated water diagnostics never force client coordinates or velocity', () => {
  const bot = new FakeBot()
  bot.entity = { position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    const metadata = x === 1 && y === 64 && z === 0 ? 2 : 1
    return { name: 'water', metadata, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }
  const motionState = {}

  for (let tick = 0; tick < 5; tick++) inspectFluidCurrent(bot, motionState)

  assert.deepEqual(bot.entity.position, new Vec3(0.5, 64, 0.5))
  assert.deepEqual(bot.entity.velocity, new Vec3(0, 0, 0))
})

test('water correction diagnostics distinguish jitter from accepted movement', () => {
  const motion = { stalledCorrections: 0, serverCorrections: 0 }

  recordFluidCorrection(motion, { x: 10, y: 64, z: 20 })
  recordFluidCorrection(motion, { x: 10.04, y: 64.04, z: 20 })

  assert.equal(motion.stalledCorrections, 2)

  recordFluidCorrection(motion, { x: 10.3, y: 64.04, z: 20 })

  assert.equal(motion.stalledCorrections, 1)
})

test('historical water corrections keep environmental movement passive', (t) => {
  const bot = new FakeBot()
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'progressed-water', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, environmentalMovement: true })
  t.after(() => manager.disconnect('progressed-water'))
  bot.entity = { yaw: 0, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0), isInWater: true }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    if (y !== 64) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    return { name: 'water', metadata: x === 1 && z === 0 ? 2 : 1, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }
  Object.assign(manager.sessions.get('progressed-water').fluidMotion, { serverCorrections: 40, stalledCorrections: 0 })

  bot.emit('physicsTick')

  assert.deepEqual(bot.controls, [])
})

test('passive environmental water movement never injects player controls', (t) => {
  const bot = new FakeBot()
  const timers = []
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleAntiAfkTimer: (callback, delay) => { timers.push({ callback, delay }); return `fluid-${timers.length}` },
    clearAntiAfkTimer: () => {}
  })
  manager.connect({ id: 'fluid-assist', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, environmentalMovement: true })
  t.after(() => manager.disconnect('fluid-assist'))
  bot.entity = { yaw: 0, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    if (y !== 64) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    const metadata = x === 1 && y === 64 && z === 0 ? 2 : 1
    return { name: 'water', metadata, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }
  Object.assign(manager.sessions.get('fluid-assist').fluidMotion, { serverCorrections: 3, stalledCorrections: 3 })

  bot.emit('physicsTick')

  assert.deepEqual(bot.controls, [])
  assert.deepEqual(timers, [])
})

test('a single shallow-water correction does not synthesize movement input', (t) => {
  const bot = new FakeBot()
  const timers = []
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleAntiAfkTimer: (callback, delay) => { timers.push({ callback, delay }); return `blocked-water-${timers.length}` },
    clearAntiAfkTimer: () => {}
  })
  manager.connect({ id: 'blocked-water', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, environmentalMovement: true })
  t.after(() => manager.disconnect('blocked-water'))
  bot.entity = { yaw: 0, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0), isInWater: true, isCollidedHorizontally: true }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    if (y !== 64) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    return { name: 'water', metadata: x === 1 && z === 0 ? 2 : 1, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }
  Object.assign(manager.sessions.get('blocked-water').fluidMotion, { serverCorrections: 1, stalledCorrections: 1 })

  bot.emit('physicsTick')

  assert.deepEqual(bot.controls, [])
  assert.deepEqual(timers, [])
})

test('rising head-level water remains passive and input-free', (t) => {
  const bot = new FakeBot()
  const timers = []
  const manager = new BotManager({
    profilesPath: 'profiles', emit: () => {}, createBot: () => bot,
    scheduleAntiAfkTimer: (callback, delay) => { timers.push({ callback, delay }); return `rising-water-${timers.length}` },
    clearAntiAfkTimer: () => {}
  })
  manager.connect({ id: 'rising-water', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, environmentalMovement: true })
  t.after(() => manager.disconnect('rising-water'))
  bot.entity = { yaw: 0, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0), isInWater: true, isCollidedHorizontally: true }
  let upperLayerWater = false
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    if (y === 65 && !upperLayerWater) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    if (![64, 65].includes(y) || z !== 0 || ![0, 1].includes(x)) return { name: 'stone', metadata: 0, position: new Vec3(x, y, z), boundingBox: 'block' }
    return { name: 'water', metadata: x === 1 ? 2 : 1, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }
  Object.assign(manager.sessions.get('rising-water').fluidMotion, { serverCorrections: 1, stalledCorrections: 1 })

  bot.emit('physicsTick')
  assert.deepEqual(bot.controls, [])

  upperLayerWater = true
  bot.emit('physicsTick')

  assert.deepEqual(bot.controls, [])
  assert.deepEqual(timers, [])
})

test('modern movement packets report the collision state calculated by physics', () => {
  const bot = new FakeBot()
  bot.entity = { isCollidedHorizontally: true }
  installMovementPacketCompatibility(bot)

  bot._client.write('position', {
    x: 1,
    y: 64,
    z: 2,
    flags: { onGround: false, hasHorizontalCollision: undefined }
  })

  assert.deepEqual(bot.writes, [['position', {
    x: 1,
    y: 64,
    z: 2,
    flags: { onGround: false, hasHorizontalCollision: true }
  }]])
})

test('legacy movement packets are left unchanged', () => {
  const bot = new FakeBot()
  bot.entity = { isCollidedHorizontally: true }
  installMovementPacketCompatibility(bot)

  bot._client.write('position', { x: 1, y: 64, z: 2, onGround: false })

  assert.deepEqual(bot.writes, [['position', { x: 1, y: 64, z: 2, onGround: false }]])
})

test('modern prediction servers receive complete initial and changed player input', () => {
  const bot = new FakeBot()
  const diagnostics = []
  bot.supportFeature = (name) => name === 'newPlayerInputPacket'
  bot.__afkDeskPacketDiagnostic = (entry) => diagnostics.push(entry)
  const states = new Map()
  bot.getControlState = (control) => states.get(control) === true
  bot.setControlState = (control, state) => states.set(control, state)
  installMovementPacketCompatibility(bot)
  installModernPlayerInputCompatibility(bot)

  bot.emit('spawn')
  bot.setControlState('forward', true)

  assert.deepEqual(bot.writes, [
    ['player_input', { inputs: { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false } }],
    ['player_input', { inputs: { forward: true, backward: false, left: false, right: false, jump: false, shift: false, sprint: false } }]
  ])
  assert.deepEqual(diagnostics.map((entry) => entry.inputs), bot.writes.map(([, payload]) => payload.inputs))
})

test('gameplay packets are quiesced while a modern server transfer is configuring', () => {
  const bot = new FakeBot()
  const diagnostics = []
  bot.supportFeature = (name) => name === 'newPlayerInputPacket'
  bot.__afkDeskPacketDiagnostic = (entry) => diagnostics.push(entry)
  installMovementPacketCompatibility(bot)

  bot._client.state = 'configuration'
  bot._client.write('tick_end', {})
  bot._client.write('player_input', { inputs: { forward: true } })
  bot._client.write('position', { x: 1, y: 64, z: 2, flags: { onGround: true } })
  bot._client.write('settings', { locale: 'en_us' })

  assert.deepEqual(bot.writes, [['settings', { locale: 'en_us' }]])
  assert.deepEqual(diagnostics.filter((entry) => entry.event === 'protocol_packet_suppressed').map((entry) => entry.name), [
    'tick_end', 'player_input', 'position'
  ])

  bot._client.state = 'play'
  bot._client.write('tick_end', {})
  assert.deepEqual(bot.writes.at(-1), ['tick_end', {}])
})

test('installed Mineflayer closes modern client ticks and sends complete input state', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'mineflayer', 'lib', 'plugins', 'physics.js'), 'utf8')
  assert.match(source, /finally \{\s*if \(supportsClientTickEnd\) bot\._client\.write\('tick_end'/)
  assert.match(source, /backward: controlState\.back/)
  assert.match(source, /sprint: controlState\.sprint/)
})

test('installed Mineflayer samples time more often than a physics tick on Windows', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'mineflayer', 'lib', 'plugins', 'physics.js'), 'utf8')
  assert.match(source, /const PHYSICS_SCHEDULER_INTERVAL_MS = 10/)
  assert.match(source, /registerPhysicsCallback\(doPhysics\)/)
  assert.match(source, /PHYSICS_SCHEDULER_INTERVAL_MS/)
})

test('movement corrections emit structured packet diagnostics without account credentials', (t) => {
  const diagnostics = []
  const bot = new FakeBot()
  bot.version = '1.21.1'
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: () => {},
    diagnose: (entry) => diagnostics.push(entry),
    createBot: () => bot
  })
  manager.connect({ id: 'trace-account', username: 'user@example.com', host: 'private.example', antiAfk: false, autoReconnect: false, environmentalMovement: true })
  t.after(() => manager.disconnect('trace-account'))
  bot.entity = {
    position: new Vec3(10.12, 64, 20.25),
    velocity: new Vec3(0.0112, -0.02, 0.003),
    onGround: false,
    isCollidedHorizontally: true,
    isInWater: true
  }
  bot.emit('spawn')
  bot._client.write('position', { x: 10.12, y: 64, z: 20.25, onGround: false })
  bot._client.emit('position', { x: 10, y: 64, z: 20, flags: 0, teleportId: 7 })
  bot.entity.position = new Vec3(10, 64, 20)
  bot.emit('forcedMove')

  assert.equal(diagnostics.length, 1)
  assert.equal(diagnostics[0].event, 'movement_correction')
  assert.equal(diagnostics[0].accountId, 'trace-account')
  assert.equal(diagnostics[0].version, '1.21.1')
  assert.deepEqual(diagnostics[0].clientPosition, { x: 10.12, y: 64, z: 20.25 })
  assert.deepEqual(diagnostics[0].serverPosition, { x: 10, y: 64, z: 20 })
  assert.deepEqual(diagnostics[0].delta, { x: -0.12, y: 0, z: -0.25 })
  assert.deepEqual(diagnostics[0].velocity, { x: 0.0112, y: -0.02, z: 0.003 })
  assert.deepEqual(diagnostics[0].lastSent.position, { x: 10.12, y: 64, z: 20.25 })
  assert.equal(diagnostics[0].recentMovementPackets.length, 1)
  assert.deepEqual(diagnostics[0].recentMovementPackets[0].position, { x: 10.12, y: 64, z: 20.25 })
  assert.equal(JSON.stringify(diagnostics[0]).includes('user@example.com'), false)
  assert.equal(JSON.stringify(diagnostics[0]).includes('private.example'), false)
})

test('flowing-water blocks override a stale dry-player flag', () => {
  const bot = new FakeBot()
  let blockReads = 0
  bot.entity = { isInWater: false, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    blockReads++
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    const metadata = x === 1 && y === 64 && z === 0 ? 2 : 1
    return { name: 'water', metadata, position: new Vec3(x, y, z), boundingBox: 'empty' }
  }

  assert.equal(inspectFluidCurrent(bot, {}), true)
  assert.ok(blockReads > 0)
  assert.deepEqual(bot.entity.velocity, new Vec3(0, 0, 0))
})

test('modern water block-state level is used when metadata is unavailable', () => {
  const bot = new FakeBot()
  bot.entity = { position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    const x = Math.floor(position.x)
    const y = Math.floor(position.y)
    const z = Math.floor(position.z)
    const level = x === 1 && y === 64 && z === 0 ? '2' : '1'
    return { name: 'water', metadata: undefined, getProperties: () => ({ level }), position: new Vec3(x, y, z), boundingBox: 'empty' }
  }

  assert.equal(inspectFluidCurrent(bot, {}), true)
  assert.deepEqual(bot.entity.velocity, new Vec3(0, 0, 0))
})

test('modern water block-state level takes priority over stale legacy metadata', () => {
  const bot = new FakeBot()
  bot.entity = { isInWater: false, position: new Vec3(0.5, 64, 0.5), velocity: new Vec3(0, 0, 0) }
  bot.blockAt = (position) => {
    const point = position.floored()
    if (point.x === 0 && point.y === 64 && point.z === 0) {
      return { name: 'water', metadata: 3, getProperties: () => ({ level: '4' }), position: point, boundingBox: 'empty' }
    }
    if (point.x === 1 && point.y === 64 && point.z === 0) {
      return { name: 'water', metadata: 0, getProperties: () => ({ level: '0' }), position: point, boundingBox: 'empty' }
    }
    return { name: 'stone', metadata: 0, position: point, boundingBox: 'block' }
  }
  const motion = {}

  assert.equal(inspectFluidCurrent(bot, motion), true)
  assert.equal(motion.currentX, -1)
  assert.equal(motion.currentZ, 0)
})

test('environment diagnostics expose detected current without synthetic fallback', () => {
  const bot = new FakeBot()
  bot.physicsEnabled = true
  bot.entity = { position: new Vec3(1.25, 64, -2.5) }
  const snapshot = buildTelemetry(bot, null, true, {
    status: 'flowing', waterBlocks: 2, currentX: 1, currentZ: 0, mineflayerInWater: false
  })

  assert.deepEqual(snapshot.environment, {
    enabled: true,
    physicsEnabled: true,
    waterStatus: 'flowing',
    waterBlocks: 2,
    current: { x: 1, z: 0 },
    fallbackActive: false,
    mineflayerInWater: false,
    serverCorrections: 0,
    stalledCorrections: 0
  })
})


// --- Server-controlled component trees: bounded, iterative traversal ---

function deepExtraChain(depth, leafText = 'deep') {
  const root = { text: '', extra: [] }
  let current = root
  for (let index = 0; index < depth; index++) {
    const child = { text: '', extra: [] }
    current.extra.push(child)
    current = child
  }
  current.text = leafText
  return root
}

test('a 12,000-level nested chat component chain does not overflow the stack', () => {
  const chain = deepExtraChain(12_000)
  let segments
  assert.doesNotThrow(() => { segments = parseInteractiveChat(chain, 'deep', 'deep') })
  assert.equal(Array.isArray(segments), true)
  assert.equal(segments.map((segment) => segment.text).join(''), 'deep')
  assert.doesNotThrow(() => extractText(chain))
  assert.doesNotThrow(() => extractText({ text: '', extra: { value: { value: chain.extra } } }))
})

test('component walkers stop at depth 64 and keep what was gathered', () => {
  const within = deepExtraChain(60, 'near')
  within.text = 'head '
  assert.equal(extractText(within), 'head near')
  assert.equal(parseInteractiveChat(within, 'head near', 'head near').map((segment) => segment.text).join(''), 'head near')
  const beyond = deepExtraChain(200, 'far')
  beyond.text = 'head'
  assert.equal(extractText(beyond), 'head')
  const bot = new FakeBot()
  const item = { slot: 36, name: 'stone', count: 1, customLore: [deepExtraChain(12_000)] }
  bot.inventory.slots[36] = item
  bot.inventory.items = () => [item]
  assert.doesNotThrow(() => buildTelemetry(bot))
})

test('a 100k-node wide component is capped by the node budget', () => {
  const wide = { text: 'start', extra: Array.from({ length: 100_000 }, (_, index) => ({ text: `n${index}` })) }
  const started = Date.now()
  const segments = parseInteractiveChat(wide, 'start', 'start')
  assert.equal(segments.length <= 256, true)
  assert.equal(extractText(wide).length < 100_000 * 3, true)
  assert.equal(extractText(wide).startsWith('startn0n1'), true)
  assert.equal(Date.now() - started < 2000, true)
})

test('normal chat keeps click events, colors, and nested styling', () => {
  const message = {
    text: '[Shop] ', color: 'gold',
    extra: [
      { text: 'Click', color: '#112233', bold: true, clickEvent: { action: 'run_command', value: '/warp shop' }, hoverEvent: { action: 'show_text', value: 'Teleport' } },
      { text: ' now', extra: [{ text: '!' }] }
    ]
  }
  const segments = parseInteractiveChat(message, '[Shop] Click now!', '')
  assert.deepEqual(segments.map((segment) => segment.text), ['[Shop] ', 'Click', ' now', '!'])
  assert.equal(segments[0].color, '#ffaa00')
  assert.deepEqual(segments[1].click, { action: 'run_command', value: '/warp shop' })
  assert.equal(segments[1].color, '#112233')
  assert.equal(segments[1].bold, true)
  assert.equal(segments[3].color, '#ffaa00')
  assert.equal(extractText({ text: 'a', extra: [{ text: 'b' }, 'c'] }), 'abc')
})

// --- Reconnect: live account config, jitter, ghost sessions ---

function reconnectHarness(overrides = {}) {
  const bots = []
  const events = []
  const timers = []
  const cleared = []
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    createBot: (options) => { const bot = new FakeBot(); bot.options = options; bots.push(bot); return bot },
    scheduleReconnectTimer: (callback, delay) => { const timer = { callback, delay, id: `retry-${timers.length}` }; timers.push(timer); return timer },
    clearReconnectTimer: (timer) => cleared.push(timer),
    random: () => 0.5,
    ...overrides
  })
  const account = { id: 'cfg', username: 'user@example.com', host: 'old.example', port: 25565, antiAfk: false, autoReconnect: true, autoReconnectDelay: 5 }
  return { manager, bots, events, timers, cleared, account }
}

test('updateAccountConfig disabling auto-reconnect cancels the pending retry', () => {
  const { manager, bots, events, timers, cleared, account } = reconnectHarness()
  manager.connect(account)
  bots[0].emit('end', 'socketClosed')
  assert.equal(timers.length, 1)

  assert.equal(manager.updateAccountConfig({ ...account, autoReconnect: false }), true)
  assert.deepEqual(cleared, [timers[0]])
  assert.equal(events.filter(([type]) => type === 'status').at(-1)[2].status, 'offline')
  timers[0].callback()
  assert.equal(bots.length, 1)
})

test('updateAccountConfig applies a changed destination to the next reconnect', () => {
  const { manager, bots, timers, account } = reconnectHarness()
  manager.connect(account)
  bots[0].emit('end', 'socketClosed')
  manager.updateAccountConfig({ ...account, host: 'new.example', port: 25570 })
  timers[0].callback()
  assert.equal(bots.length, 2)
  assert.equal(bots[1].options.host, 'new.example')
  assert.equal(bots[1].options.port, 25570)
  manager.disconnect('cfg')
})

test('a session started before the profile save uses the saved config on its next disconnect', () => {
  const stale = reconnectHarness()
  stale.manager.connect(stale.account)
  stale.manager.updateAccountConfig({ ...stale.account, autoReconnect: false })
  stale.bots[0].emit('end', 'socketClosed')
  assert.equal(stale.timers.length, 0)
  assert.equal(stale.events.filter(([type]) => type === 'status').at(-1)[2].status, 'offline')

  const moved = reconnectHarness()
  moved.manager.connect(moved.account)
  moved.manager.updateAccountConfig({ ...moved.account, host: 'moved.example' })
  moved.bots[0].emit('end', 'socketClosed')
  moved.timers[0].callback()
  assert.equal(moved.bots[1].options.host, 'moved.example')
  moved.manager.disconnect('cfg')
})

test('updateAccountConfig never drops a live session', () => {
  const { manager, bots, account } = reconnectHarness()
  manager.connect(account)
  let quit = 0
  bots[0].quit = () => { quit++ }
  assert.equal(manager.updateAccountConfig({ ...account, autoReconnect: false, host: 'elsewhere.example' }), true)
  assert.equal(quit, 0)
  assert.equal(manager.sessions.has('cfg'), true)
  assert.equal(manager.updateAccountConfig({ id: 'unknown', username: 'x' }), false)
})

test('reconnect delays get +/-20% jitter from the injected random source', () => {
  for (const [random, expected] of [[0, 4000], [0.5, 5000], [1, 6000]]) {
    const { manager, bots, timers, account } = reconnectHarness({ random: () => random })
    manager.connect(account)
    bots[0].emit('end', 'socketClosed')
    assert.equal(timers[0].delay, expected)
  }
})

test('duplicate-login kicks wait at least thirty seconds plus jitter', () => {
  for (const reason of ['You are already connected to this proxy!', 'Player already online', 'You logged in from another location', 'already logged in']) {
    const low = reconnectHarness({ random: () => 0 })
    low.manager.connect(low.account)
    low.bots[0].emit('kicked', reason)
    low.bots[0].emit('end', 'socketClosed')
    assert.equal(low.timers[0].delay, 30_000, reason)

    const high = reconnectHarness({ random: () => 1 })
    high.manager.connect(high.account)
    high.bots[0].emit('kicked', reason)
    high.bots[0].emit('end', 'socketClosed')
    assert.equal(high.timers[0].delay, 36_000, reason)
  }
  assert.equal(reconnectDelaySeconds({ autoReconnectDelay: 5 }, 'already connected', 1), 30)
  assert.equal(reconnectDelaySeconds({ autoReconnectDelay: 5 }, 'Kicked for flying', 1), 5)
})

// --- Resource packs: proxy routing and destination policy ---

function packHarness(account) {
  const bot = new FakeBot()
  const events = []
  const diagnostics = []
  let loaded
  bot.acceptResourcePack = () => { bot.accepted = true }
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: (...event) => events.push(event),
    diagnose: (entry) => diagnostics.push(entry),
    createBot: () => bot,
    resourcePackLoader: { load: async (...args) => { loaded = args; return { source: 'x', sha1: 'y', itemAppearance: () => ({}), titleAppearance: () => null } } }
  })
  manager.connect({ id: 'pack-acct', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false, ...account })
  return { bot, events, diagnostics, getLoaded: () => loaded }
}

test('resource packs are not downloaded directly when the account uses a proxy', async () => {
  const proxy = { enabled: true, type: 'socks5', host: '127.0.0.1', port: 1080 }
  const blocked = packHarness({ proxy })
  blocked.bot.emit('resourcePack', '0123456789012345678901234567890123456789', 'https://packs.example/a.zip')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(blocked.getLoaded(), undefined)
  // Not downloaded, but still accepted: declining makes many servers kick the account.
  assert.equal(blocked.bot.accepted, true)
  assert.match(blocked.events.filter(([type]) => type === 'log').at(-1)[2].message, /proxy/i)
  assert.equal(blocked.diagnostics.some((entry) => entry.event === 'resource_pack_skipped_proxy'), true)
  assert.equal(blocked.bot.writes.some(([name]) => name === 'resource_pack_receive'), false)

  const allowed = packHarness({ proxy, allowDirectPackDownload: true })
  allowed.bot.emit('resourcePack', '0123456789012345678901234567890123456789', 'https://packs.example/a.zip')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(allowed.getLoaded()[0], 'https://packs.example/a.zip')
  assert.equal(allowed.bot.accepted, true)
})

test('a pack blocked by destination policy or a download failure is accepted without loading', async () => {
  const { HostPolicyError } = require('../electron/net-policy.cjs')
  const run = async (loadError) => {
    const bot = new FakeBot()
    const diagnostics = []
    const events = []
    bot.acceptResourcePack = () => { bot.accepted = true }
    const manager = new BotManager({
      profilesPath: 'profiles', emit: (...event) => events.push(event), diagnose: (entry) => diagnostics.push(entry), createBot: () => bot,
      resourcePackLoader: { load: async () => { throw loadError } }
    })
    manager.connect({ id: 'pack-policy', username: 'user@example.com', host: 'localhost', antiAfk: false, autoReconnect: false })
    bot.emit('resourcePack', '0123456789012345678901234567890123456789', 'http://10.0.0.5/a.zip')
    await new Promise((resolve) => setImmediate(resolve))
    return { bot, diagnostics, events, declined: bot.writes.some(([name]) => name === 'resource_pack_receive') }
  }

  const blocked = await run(new HostPolicyError('Resource pack host is not allowed (private or loopback address).'))
  assert.equal(blocked.bot.accepted, true)
  assert.equal(blocked.declined, false)
  assert.equal(blocked.diagnostics.some((entry) => entry.event === 'resource_pack_skipped_policy'), true)

  const broken = await run(new Error('Resource pack download failed with HTTP 500.'))
  assert.equal(broken.bot.accepted, true)
  assert.equal(broken.declined, false)
  assert.equal(broken.diagnostics.some((entry) => entry.event === 'resource_pack_unavailable' && entry.host === '10.0.0.5' && entry.reason.includes('HTTP 500')), true)
  assert.match(broken.events.filter(([type]) => type === 'log').at(-1)[2].message, /accepted without custom menu art so the server will not kick/)

  const timeout = await run(new Error('Resource pack request timed out.'))
  assert.equal(timeout.bot.accepted, true)
  assert.equal(timeout.declined, false)
  assert.equal(timeout.diagnostics.some((entry) => entry.event === 'resource_pack_unavailable' && entry.reason.includes('timed out')), true)
})

test('allowPrivatePackHosts from the account config is passed to the pack loader', async () => {
  const harness = packHarness({ allowPrivatePackHosts: true })
  harness.bot.emit('resourcePack', '0123456789012345678901234567890123456789', 'http://192.168.1.5/a.zip')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(harness.getLoaded()[2], { allowPrivateHosts: true, useLauncherPackCache: true })
})

test('anti-AFK chat uses its own interval and cancels when disabled', () => {
  const timers = []
  const cleared = []
  const manager = new BotManager({ profilesPath: '/tmp/profiles', emit: () => {}, scheduleAntiAfkTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer }, clearAntiAfkTimer: (timer) => cleared.push(timer) })
  const account = { id: 'chat-afk', antiAfk: true, antiAfkChatEnabled: true, antiAfkChatMessage: '/ping', antiAfkChatIntervalSec: 10 }
  const session = { account, bot: { entity: {} }, antiAfkActionTimers: new Set(), inputClaims: new Map(), inputActionTimers: new Map() }
  manager.sessions.set(account.id, session)
  const sent = []
  manager.scheduleMessage = (...args) => sent.push(args)
  manager.enableAntiAfk(account.id, account)
  const chatTimer = timers.find((timer) => timer.ms === 10000)
  assert.ok(chatTimer)
  chatTimer.fn()
  assert.deepEqual(sent[0], [account.id, '/ping', 0, { kind: 'antiAfk' }])
  const next = session.antiAfkChatTimer
  manager.setAntiAfk(account.id, { ...account, antiAfk: false })
  assert.ok(cleared.includes(next))
  assert.equal(session.antiAfkChatTimer, null)
})

test('upcoming runs report pending session deadlines in order and omit cancelled work', () => {
  const manager = new BotManager({ profilesPath: '/tmp/profiles', emit: () => {} })
  assert.deepEqual(manager.getUpcomingRuns('missing'), [])
  const session = {
    account: { autoDepositToChest: true, autoDepositMode: 'interval', autoDepositInterval: 10 },
    joinedAt: 1000, lastDepositAt: 0, chestScanTimer: 1, nextChestScanAt: 6000,
    antiAfkChatTimer: 2, antiAfkChatAt: 20000,
    serverChangeRetryTimer: 3, serverChangeRetryAt: 12000,
    upcomingMessages: new Map([[1, { kind: 'timed-message', label: 'Join message', at: 9000 }]])
  }
  manager.sessions.set('a', session)
  assert.deepEqual(manager.getUpcomingRuns('a'), [
    { kind: 'timed-message', label: 'Join message', at: 9000 },
    { kind: 'auto-deposit', label: 'Auto-deposit check', at: 11000 },
    { kind: 'server-change-retry', label: 'Server change retry', at: 12000 },
    { kind: 'timed-message', label: 'Anti-AFK message', at: 20000 }
  ])
  session.upcomingMessages.clear(); session.serverChangeRetryTimer = null; session.antiAfkChatTimer = null
  session.account.autoDepositToChest = false
  assert.deepEqual(manager.getUpcomingRuns('a'), [])
})
