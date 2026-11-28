'use strict'
// Measures the RAM and CPU cost of connected AFK sessions, offline and repeatably.
//
//   node --expose-gc scripts/bench-footprint.cjs [--bots 5] [--seconds 30] [--version 1.21.1] [--view-distance N]
//
// --core runs the full AppCore (accounts store, event log, diagnostics) like the
// Electron main process does, instead of a bare BotManager.
//
// A local offline server (child process, not measured) streams realistic chunks
// within the view distance each client asks for, like a vanilla server capped at 12.
// Real BotManager sessions connect to it in this process, which is what Electron's
// main process runs. Prints one JSON line with heap/RSS after settling and CPU
// usage over an idle window.
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { fork } = require('node:child_process')

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback }

if (process.env.AFKDESK_BENCH_SERVER) return runServer()

const BOTS = Number(opt('bots', 5))
const SECONDS = Number(opt('seconds', 30))
const VERSION = opt('version', '1.21.1')
const FORCE_VIEW = opt('view-distance', null)

function runServer() {
  const protocol = require('minecraft-protocol')
  const registry = require('prismarine-registry')(process.env.AFKDESK_BENCH_VERSION)
  const Chunk = require('prismarine-chunk')(process.env.AFKDESK_BENCH_VERSION)
  const { Vec3 } = require('vec3')
  const version = process.env.AFKDESK_BENCH_VERSION
  const SERVER_VIEW = 12
  // One realistic chunk: solid terrain to y=64 with mixed blocks and ores, so
  // sections have real palettes instead of compressing to a single value.
  const tall = registry.supportFeature('tallWorld')
  const chunk = tall ? new Chunk({ minY: -64, worldHeight: 384 }) : new Chunk()
  const ids = ['stone', 'dirt', 'gravel', 'andesite', 'coal_ore', 'iron_ore', 'granite', 'deepslate'].map(n => registry.blocksByName[n]?.id).filter(Boolean)
  let seed = 7
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let y = tall ? -60 : 1; y < 64; y++) for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) chunk.setBlockType(new Vec3(x, y, z), ids[Math.floor(rand() * ids.length)])
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) chunk.setBlockType(new Vec3(x, 64, z), registry.blocksByName.grass_block.id)
  const lights = chunk.dumpLight()
  const data = chunk.dump()
  const packet = (x, z) => ({
    x, z, groundUp: true, biomes: chunk.dumpBiomes?.(),
    heightmaps: { type: 'compound', name: '', value: { MOTION_BLOCKING: { type: 'longArray', value: new Array(36).fill([0, 0]) } } },
    bitMap: chunk.getMask(), chunkData: data, blockEntities: [], trustEdges: false,
    skyLightMask: lights?.skyLightMask, blockLightMask: lights?.blockLightMask,
    emptySkyLightMask: lights?.emptySkyLightMask, emptyBlockLightMask: lights?.emptyBlockLightMask,
    skyLight: lights?.skyLight, blockLight: lights?.blockLight
  })
  const server = protocol.createServer({ 'online-mode': false, host: '127.0.0.1', port: 0, version })
  server.on('listening', () => process.send({ port: server.socketServer.address().port }))
  server.on('playerJoin', client => {
    const login = registry.supportFeature('usesLoginPacket') ? { ...registry.loginPacket, entityId: 1, viewDistance: SERVER_VIEW, simulationDistance: SERVER_VIEW } : { entityId: 1 }
    client.write('login', login)
    let sent = 0
    const sendChunks = (view) => {
      const r = Math.min(SERVER_VIEW, Math.max(2, view))
      for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) { client.write('map_chunk', packet(x, z)); sent++ }
      process.send({ chunks: sent, view: r })
    }
    let started = false
    client.on('settings', p => { if (!started) { started = true; sendChunks(Number(p.viewDistance) || SERVER_VIEW) } })
    setTimeout(() => { if (!started) { started = true; sendChunks(SERVER_VIEW) } }, 1500)
    client.write('position', { x: 8.5, y: 65, z: 8.5, yaw: 0, pitch: 0, flags: registry.version['>=']('1.21.3') ? {} : 0, teleportId: 1 })
    client.write('update_health', { health: 20, food: 20, foodSaturation: 5 })
    // Light steady traffic, like a quiet server: time updates once a second.
    let n = 0
    const tick = setInterval(() => {
      try {
        client.write('update_time', { age: [0, 0], time: [0, 6000], tickDayTime: true })
        client.write('system_chat', { content: JSON.stringify({ text: `Server notice ${++n}` }), isActionBar: false })
      } catch {}
    }, 1000)
    client.on('end', () => clearInterval(tick))
  })
}

async function main() {
  const { BotManager } = require('../electron/bot-manager.cjs')
  const mineflayer = require('mineflayer')
  const server = fork(__filename, args, { env: { ...process.env, AFKDESK_BENCH_SERVER: '1', AFKDESK_BENCH_VERSION: VERSION }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const port = await new Promise(resolve => server.on('message', m => m.port && resolve(m.port)))
  let chunksSent = 0, viewServed = 0
  server.on('message', m => { if (m.chunks) { chunksSent += 0; viewServed = m.view } })
  const profiles = fs.mkdtempSync(path.join(os.tmpdir(), 'afkdesk-bench-'))
  const offlineCreateBot = options => {
    const { onMsaCode, profilesFolder, ...rest } = options
    if (FORCE_VIEW != null) rest.viewDistance = Number(FORCE_VIEW)
    return mineflayer.createBot({ ...rest, auth: 'offline' })
  }
  const accounts = Array.from({ length: BOTS }, (_, i) => ({ id: `bench${i}`, username: `Bench${i}`, host: '127.0.0.1', port: String(port), version: VERSION, antiAfk: true, autoReconnect: false,
    // Realistic settings payload so accounts.json is a few KB per account, like real profiles.
    joinMessage: '', notes: 'x'.repeat(1500), lockedSlots: [], macros: [] }))
  let manager, core
  if (args.includes('--core')) {
    const { AppCore } = require('../core/app-core.cjs')
    fs.writeFileSync(path.join(profiles, 'accounts.json'), JSON.stringify(accounts, null, 2))
    class OfflineBotManager extends BotManager { constructor(options) { super({ ...options, createBot: offlineCreateBot, resourcePackLoader: { load: async () => null, prepare: async () => null } }) } }
    core = new AppCore({ userDataPath: profiles, BotManager: OfflineBotManager, secretBox: { encrypt: v => v, decrypt: v => v, isAvailable: () => false } })
    await core.start()
    manager = core.botManager.java || core.botManager
  } else {
    manager = new BotManager({ profilesPath: profiles, emit: () => {}, resourcePackLoader: { load: async () => null, prepare: async () => null }, createBot: offlineCreateBot })
  }
  gc?.(); const base = process.memoryUsage()
  for (const account of accounts) core ? core.connect(account.id) : manager.connect({ ...account, port })
  const online = () => [...manager.sessions.values()].filter(s => s.bot?.entity).length
  const deadline = Date.now() + 30_000
  while (online() < BOTS && Date.now() < deadline) await new Promise(r => setTimeout(r, 250))
  await new Promise(r => setTimeout(r, 8000)) // let chunks arrive and parse
  global.gc?.(); global.gc?.()
  const settled = process.memoryUsage()
  const chunksHeld = [...manager.sessions.values()].reduce((n, s) => n + Object.keys(s.bot?.world?.async?.columns || {}).length, 0)
  const cpu0 = process.cpuUsage(); const t0 = process.hrtime.bigint()
  await new Promise(r => setTimeout(r, SECONDS * 1000))
  const cpu = process.cpuUsage(cpu0); const wall = Number(process.hrtime.bigint() - t0) / 1e6
  global.gc?.()
  const end = process.memoryUsage()
  const mb = n => Math.round(n / 1048576 * 10) / 10
  console.log(JSON.stringify({
    mode: core ? 'AppCore' : 'BotManager', version: VERSION, bots: BOTS, online: online(), viewDistanceRequested: FORCE_VIEW ?? 'app default', viewServed, chunksHeld,
    heapMB: mb(settled.heapUsed - base.heapUsed), rssMB: mb(settled.rss), rssDeltaMB: mb(settled.rss - base.rss), externalMB: mb(settled.external - base.external), arrayBuffersMB: mb(settled.arrayBuffers - base.arrayBuffers),
    heapEndMB: mb(end.heapUsed - base.heapUsed),
    cpuPercentOfOneCore: Math.round((cpu.user + cpu.system) / 1000 / wall * 1000) / 10, idleSeconds: SECONDS
  }))
  if (core) { try { await core.shutdown?.() } catch {} } else for (const id of manager.sessions.keys()) { try { manager.disconnect(id) } catch {} }
  server.kill(); fs.rmSync(profiles, { recursive: true, force: true })
  setTimeout(() => process.exit(0), 300)
}

main().catch(error => { console.error(error); process.exit(1) })
