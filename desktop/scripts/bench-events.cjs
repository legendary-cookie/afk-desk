'use strict'
// Times AppCore's bot-event path (store lookup, diagnostics, persisted events) with
// realistic accounts.json, in a throwaway data folder. Prints microseconds per event.
//   node scripts/bench-events.cjs [events]
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { AppCore } = require('../core/app-core.cjs')

const EVENTS = Number(process.argv[2] || 20000)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afkdesk-bench-events-'))
const accounts = Array.from({ length: 8 }, (_, i) => ({ id: `acct${i}`, username: `user${i}`, host: 'play.example.net', port: '25565', notes: 'x'.repeat(1800) }))
fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify(accounts, null, 2))
const idleBots = { connect() {}, disconnect() {}, sessions: new Map(), reconnects: new Map(), on() {} }
const core = new AppCore({ userDataPath: dir, botManager: idleBots, secretBox: { encrypt: v => v, decrypt: v => v, isAvailable: () => false } })

const kinds = [
  i => ['telemetry', { at: Date.now(), position: { x: i % 50, y: 64, z: 3 }, health: 20, food: 20 }],
  i => ['playerAppears', { at: Date.now(), username: `p${i % 30}` }],
  i => ['log', { at: Date.now(), kind: 'chat', message: `hello ${i}` }],
  i => ['status', { at: Date.now(), status: 'online', detail: 'Online' }]
]
for (let i = 0; i < 500; i++) { const [type, payload] = kinds[i % 4](i); core.emitBotEvent(type, `acct${i % 8}`, payload) } // warm up
const cpu0 = process.cpuUsage(); const t0 = process.hrtime.bigint()
for (let i = 0; i < EVENTS; i++) { const [type, payload] = kinds[i % 4](i); core.emitBotEvent(type, `acct${i % 8}`, payload) }
const wall = Number(process.hrtime.bigint() - t0) / 1000
const cpu = process.cpuUsage(cpu0)
Promise.resolve(core.diagnosticLog.flushSync?.()).then(() => {
  console.log(JSON.stringify({ events: EVENTS, usPerEvent: +(wall / EVENTS).toFixed(1), cpuUsPerEvent: +((cpu.user + cpu.system) / EVENTS).toFixed(1) }))
  try { core.eventStore.close?.() } catch {}
  fs.rmSync(dir, { recursive: true, force: true })
})
