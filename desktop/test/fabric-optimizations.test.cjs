'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const minecraftData = require('minecraft-data')
const { readVarInt, ignoredPacketIdsForVersion, installPacketFilter, tuneGameSocket } = require('../electron/packet-filter.cjs')
const { IDLE_VIEW_DISTANCE, BASE_VIEW_DISTANCE, idleViewDistance } = require('../electron/view-distance.cjs')
const { sendToWindow } = require('../electron/window-events.cjs')
const { installMovementPacketCompatibility, quantizeLookDelta } = require('../electron/movement-compatibility.cjs')
const { BotManager } = require('../electron/bot-manager.cjs')

test('readVarInt decodes 1-byte and multi-byte Minecraft packet IDs', () => {
  assert.equal(readVarInt(Buffer.from([0x00])), 0)
  assert.equal(readVarInt(Buffer.from([0x29, 0xaa, 0xbb])), 0x29)
  assert.equal(readVarInt(Buffer.from([0x80, 0x01])), 128)
  assert.equal(readVarInt(Buffer.alloc(0)), -1)
})

test('packet filter resolves cosmetic play packets across versions and never drops critical packets', () => {
  for (const version of ['1.8.8', '1.16.5', '1.21.1', '1.21.11']) {
    const ids = ignoredPacketIdsForVersion(version)
    assert.ok(ids && ids.size > 0, `expected ignored IDs for ${version}`)
    const mappings = minecraftData(version).protocol.play.toClient.types.packet[1].find(f => f.name === 'name').type[1].mappings
    const idOf = (name) => {
      const entry = Object.entries(mappings).find(([, n]) => n === name)
      return entry ? Number.parseInt(entry[0], entry[0].startsWith('0x') ? 16 : 10) : -1
    }
    const particlesId = idOf('world_particles')
    if (particlesId >= 0) assert.equal(ids.has(particlesId), true, `world_particles should be dropped on ${version}`)
    for (const critical of ['keep_alive', 'map_chunk', 'position', 'update_health', 'login', 'respawn']) {
      const cid = idOf(critical)
      if (cid >= 0) assert.equal(ids.has(cid), false, `${critical} must never be dropped on ${version}`)
    }
  }
})

test('installPacketFilter short-circuits ignored play packets before ProtoDef deserialization', () => {
  const client = new EventEmitter()
  client.version = '1.21.1'
  client.state = 'login'
  const passed = []
  client.deserializer = {
    _transform(chunk, _enc, cb) {
      passed.push(chunk)
      cb()
    }
  }
  installPacketFilter(client)
  client.state = 'play'
  client.emit('state', 'play')

  const ignored = [...ignoredPacketIdsForVersion('1.21.1')]
  const dropId = ignored[0]
  const keepId = 0x00 // never ignored unless in set
  const safeKeepId = ignored.includes(keepId) ? 0x7f : keepId

  let cbCount = 0
  client.deserializer._transform(Buffer.from([dropId, 1, 2, 3]), null, () => { cbCount++ })
  client.deserializer._transform(Buffer.from([safeKeepId, 4, 5]), null, () => { cbCount++ })

  assert.equal(cbCount, 2)
  assert.equal(passed.length, 1)
  assert.equal(passed[0][0], safeKeepId)
  assert.equal(client.__afkDeskDroppedPackets, 1)
})

test('tuneGameSocket enables TCP_NODELAY and 30s keepalive', () => {
  const calls = []
  tuneGameSocket({
    setNoDelay(v) { calls.push(['noDelay', v]) },
    setKeepAlive(v, ms) { calls.push(['keepAlive', v, ms]) }
  })
  assert.deepEqual(calls, [['noDelay', true], ['keepAlive', true, 30_000]])
})

test('idle AFK bots default to IDLE_VIEW_DISTANCE=2 and elevate dynamically on worldSnapshot', () => {
  assert.equal(IDLE_VIEW_DISTANCE, 2)
  assert.equal(idleViewDistance(), 2)
  let requestedOptions
  const bot = Object.assign(new EventEmitter(), {
    _client: new EventEmitter(),
    settings: { viewDistance: 2 },
    entity: { position: { x: 0, y: 64, z: 0, distanceTo: () => 0, offset: (dx, dy, dz) => ({ x: dx, y: 64 + dy, z: dz }) }, yaw: 0, pitch: 0 },
    blockAt: () => null,
    entities: {},
    applied: [],
    end() {},
    quit() {},
    setSettings(change) { this.applied.push(change); Object.assign(this.settings, change) }
  })
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: () => {},
    createBot: (opts) => { requestedOptions = opts; return bot }
  })
  manager.connect({ id: 'idle1', username: 'u', host: 'example.net', port: '25565' })
  assert.equal(requestedOptions.viewDistance, IDLE_VIEW_DISTANCE)
  manager.worldSnapshot('idle1', 6)
  assert.equal(bot.settings.viewDistance, BASE_VIEW_DISTANCE)
  assert.ok(bot.applied.some(c => c.viewDistance === BASE_VIEW_DISTANCE))
  try { manager.disconnect('idle1') } catch {}
})

test('sendToWindow culls telemetry while minimized or hidden but keeps status/log', () => {
  const sent = []
  const win = {
    isDestroyed: () => false,
    isMinimized: () => true,
    isVisible: () => true,
    webContents: { isDestroyed: () => false, send: (ch, p) => sent.push([ch, p]) }
  }
  assert.equal(sendToWindow(win, 'bot:event', { type: 'telemetry', id: 'a', payload: {} }), false)
  assert.equal(sendToWindow(win, 'bot:event', { type: 'status', id: 'a', payload: {} }), true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0][1].type, 'status')
})

test('movement trace mutates a single bounded array in place without reallocating', () => {
  const client = { state: 'play', write: () => {} }
  const bot = { _client: client, entity: { isCollidedHorizontally: false } }
  installMovementPacketCompatibility(bot)
  for (let i = 0; i < 30; i += 1) {
    client.write('position', { x: i, y: 64, z: 0, onGround: true })
  }
  const firstRef = bot.__afkDeskMovementTrace.recent
  client.write('position', { x: 31, y: 64, z: 0, onGround: true })
  assert.equal(bot.__afkDeskMovementTrace.recent, firstRef)
  assert.equal(bot.__afkDeskMovementTrace.recent.length, 20)
  assert.equal(bot.__afkDeskMovementTrace.lastSent.position.x, 31)
})

test('quantizeLookDelta snaps deltas to vanilla mouse-sensitivity GCD steps', () => {
  const f = 0.5 * 0.6 + 0.2
  const gcdRad = (f * f * f * 8 * 0.15) * (Math.PI / 180)
  const q = quantizeLookDelta(0.25, 0.5)
  assert.ok(Math.abs(q / gcdRad - Math.round(q / gcdRad)) < 1e-9)
  assert.equal(quantizeLookDelta(0), 0)
})

test('anti-AFK look interpolates smoothly over multiple ticks instead of snapping in one tick', () => {
  const scheduled = []
  const looks = []
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: () => {},
    random: () => 0.75,
    scheduleAntiAfkTimer: (fn, ms) => { const t = { fn, ms }; scheduled.push(t); return t },
    clearAntiAfkTimer: () => {}
  })
  const session = {
    account: { id: 'look1' },
    bot: { entity: { yaw: 0, pitch: 0 }, look: (y, p) => { looks.push([y, p]); return Promise.resolve() } },
    antiAfkActionTimers: new Set()
  }
  manager.sessions.set('look1', session)
  manager.smoothAntiAfkLook(session, 30)
  assert.equal(looks.length, 1)
  while (scheduled.length > 0) {
    const next = scheduled.shift()
    assert.equal(next.ms, 50)
    next.fn()
  }
  assert.ok(looks.length >= 3 && looks.length <= 5, `expected 3..5 look steps, got ${looks.length}`)
  // Each step moves smoothly rather than jumping the full angle on tick 1
  assert.ok(Math.abs(looks[0][0]) < Math.abs(looks.at(-1)[0]))
})

test('temporarilyEnablePhysics waits until airborne bot lands before disabling physics', () => {
  const scheduled = []
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: () => {},
    scheduleAntiAfkTimer: (fn, ms) => { const t = { fn, ms }; scheduled.push(t); return t },
    clearAntiAfkTimer: () => {}
  })
  const session = {
    account: { id: 'jump1', environmentalMovement: false },
    bot: { physicsEnabled: false, entity: { onGround: false, velocity: { x: 0, y: 0.25, z: 0 } } },
    inputClaims: new Map()
  }
  manager.sessions.set('jump1', session)
  manager.temporarilyEnablePhysics(session, 300)
  assert.equal(session.bot.physicsEnabled, true)
  // First timer fires while still airborne -> physics stays enabled
  scheduled.shift().fn()
  assert.equal(session.bot.physicsEnabled, true)
  assert.equal(scheduled.length, 1)
  // Bot lands and settles -> next check disables physics cleanly
  session.bot.entity.onGround = true
  session.bot.entity.velocity = { x: 0, y: 0, z: 0 }
  scheduled.shift().fn()
  assert.equal(session.bot.physicsEnabled, false)
})

test('VMP entity packet shedding drops cosmetic entity packets while keeping movement/knockback', () => {
  const ids = ignoredPacketIdsForVersion('1.21.1')
  const mappings = minecraftData('1.21.1').protocol.play.toClient.types.packet[1].find(f => f.name === 'name').type[1].mappings
  const idOf = (name) => {
    const entry = Object.entries(mappings).find(([, n]) => n === name)
    return entry ? Number.parseInt(entry[0], entry[0].startsWith('0x') ? 16 : 10) : -1
  }
  for (const dropped of ['entity_head_rotation', 'entity_look', 'entity_equipment', 'spawn_entity_experience_orb', 'collect']) {
    const id = idOf(dropped)
    if (id >= 0) assert.equal(ids.has(id), true, `${dropped} should be shed`)
  }
  for (const kept of ['entity_velocity', 'rel_entity_move', 'entity_teleport', 'spawn_entity']) {
    const id = idOf(kept)
    if (id >= 0) assert.equal(ids.has(id), false, `${kept} must be kept`)
  }
})

test('MoreCulling hides 6-neighbor-occluded solid blocks in multi-chunk worldSnapshot', () => {
  const bot = Object.assign(new EventEmitter(), {
    _client: new EventEmitter(),
    settings: { viewDistance: 6 },
    entity: { position: { x: 0, y: 64, z: 0, distanceTo: () => 0, offset: (dx, dy, dz) => ({ x: dx, y: 64 + dy, z: dz }) }, yaw: 0, pitch: 0 },
    entities: {},
    end() {},
    quit() {},
    setSettings() {},
    // Flat terrain: y <= 63 is solid stone, y >= 64 is air
    blockAt: (pos) => pos.y <= 63
      ? { position: { x: pos.x, y: pos.y, z: pos.z }, name: 'stone', boundingBox: 'block', transparent: false, stateId: 1 }
      : { position: { x: pos.x, y: pos.y, z: pos.z }, name: 'air', boundingBox: 'empty', transparent: true, stateId: 0 }
  })
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, createBot: () => bot })
  manager.connect({ id: 'cull1', username: 'u', host: 'example.net', port: '25565' })
  const snap = manager.worldSnapshot('cull1', 16)
  // Radius 16 has 33x33 = 1089 surface blocks at y=63; buried y=60..62 (3267 blocks) must all be culled!
  assert.equal(snap.blocks.length, 33 * 33)
  assert.ok(snap.blocks.every(b => b.y === 63))
  try { manager.disconnect('cull1') } catch {}
})

test('auto-deposit paces container clicks and skips while manual movement is held', async () => {
  const { Vec3 } = require('vec3')
  const clickTimes = []
  const chestPos = new Vec3(1, 64, 0)
  const bot = Object.assign(new EventEmitter(), {
    _client: new EventEmitter(),
    registry: { blocksByName: { chest: { id: 54 } } },
    entity: { position: new Vec3(0, 64, 0) },
    inventory: {
      inventoryStart: 9,
      slots: { 9: { slot: 9, type: 1, count: 16, name: 'stone' }, 10: { slot: 10, type: 2, count: 8, name: 'dirt' } },
      items: () => [{ slot: 9, type: 1, count: 16, name: 'stone' }, { slot: 10, type: 2, count: 8, name: 'dirt' }]
    },
    world: { raycast: () => ({ position: chestPos }) },
    findBlock: () => ({ name: 'chest', position: chestPos }),
    blockAt: () => ({ name: 'chest', position: chestPos }),
    openContainer: async () => {
      const chestSlots = new Array(63).fill(null)
      chestSlots[27] = { slot: 27, type: 1, count: 16, name: 'stone' }
      chestSlots[28] = { slot: 28, type: 2, count: 8, name: 'dirt' }
      return {
        inventoryStart: 27,
        inventoryEnd: 63,
        slots: chestSlots,
        deposit: async () => { clickTimes.push(Date.now()) },
        close() {}
      }
    },
    transfer: async () => { clickTimes.push(Date.now()) },
    setControlState() {},
    end() {},
    quit() {}
  })
  const manager = new BotManager({
    profilesPath: 'profiles',
    emit: () => {},
    createBot: () => bot,
    containerClickDelay: () => 40
  })
  manager.connect({ id: 'dep1', username: 'u', host: 'example.net', port: '25565', autoDepositToChest: true, autoDepositMode: 'immediate', antiAfk: false })
  const session = manager.sessions.get('dep1')
  // Hold manual movement -> auto-deposit must defer
  manager.claimInput('dep1', 'forward', 'manual')
  await manager.refreshChest('dep1')
  assert.equal(clickTimes.length, 0)
  // Release movement -> auto-deposit runs with pacing between slots
  manager.releaseInput('dep1', 'forward', 'manual')
  session.lastChestScanKey = ''
  await manager.refreshChest('dep1')
  assert.equal(clickTimes.length, 2)
  assert.ok(clickTimes[1] - clickTimes[0] >= 30, `expected paced clicks, got ${clickTimes[1] - clickTimes[0]}ms`)
  try { manager.disconnect('dep1') } catch {}
})
