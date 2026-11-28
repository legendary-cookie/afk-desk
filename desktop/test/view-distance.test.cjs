const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { botViewDistance, BASE_VIEW_DISTANCE } = require('../electron/view-distance.cjs')
const { BotManager } = require('../electron/bot-manager.cjs')

test('bots ask for six chunks unless the 3D view render distance needs more, never past twelve', () => {
  assert.equal(BASE_VIEW_DISTANCE, 6)
  assert.equal(botViewDistance({}), 6)
  assert.equal(botViewDistance({ povRenderDistance: 8 }), 8)
  assert.equal(botViewDistance({ povRenderDistance: 40 }), 12)
  // The map view radius is in blocks (at most 12), so it always fits in the base.
  assert.equal(botViewDistance({ povViewMode: 'map', povRadius: 12 }), 6)
  assert.equal(botViewDistance({ povRenderDistance: 'nonsense' }), 6)
})

test('new bots get the computed view distance and live bots follow settings changes', () => {
  let options
  const bot = Object.assign(new EventEmitter(), { _client: new EventEmitter(), loadPlugin() {}, settings: { viewDistance: 6 }, applied: [] })
  bot.setSettings = (change) => { bot.applied.push(change); Object.assign(bot.settings, change) }
  let chunks = 6
  const manager = new BotManager({ profilesPath: 'profiles', emit: () => {}, viewDistance: () => chunks, createBot: (input) => { options = input; return bot } })
  manager.connect({ id: 'acct', username: 'u', host: 'example.net', port: '25565' })
  assert.equal(options.viewDistance, 6)
  bot.entity = { position: {} }
  manager.setViewDistance(9)
  manager.setViewDistance(9) // unchanged settings are not re-sent
  assert.deepEqual(bot.applied, [{ viewDistance: 9 }])
  chunks = 8
  try { manager.disconnect('acct') } catch {}
})
