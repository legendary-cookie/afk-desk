'use strict'
// Krypton-inspired network pipeline optimizations for headless AFK bots:
// 1. Drop purely cosmetic play-state packets (particles, sounds, light updates,
//    recipe books, advancements, animations, statistics, maps) by reading only
//    the 1-2 byte VarInt packet ID before ProtoDef deserialization or Buffer/JS
//    object allocation runs.
// 2. Enable TCP_NODELAY and TCP keepalive on game sockets (direct and proxied)
//    so small keepalive/movement packets avoid Nagle stalls and half-open hangs.
const minecraftData = require('minecraft-data')

const IGNORED_PLAY_PACKETS = new Set([
  'world_particles',
  'sound_effect',
  'named_sound_effect',
  'entity_sound_effect',
  'stop_sound',
  'world_event',
  'animation',
  'hurt_animation',
  'update_light',
  'declare_recipes',
  'unlock_recipes',
  'recipe_book_add',
  'recipe_book_remove',
  'recipe_book_settings',
  'advancements',
  'select_advancement_tab',
  'statistics',
  'map',
  'look_at',
  'camera',
  // VMP-inspired cosmetic entity packet shedding (purely visual; never affects
  // entity positions, playerAppears, attack-nearest, or player knockback).
  'entity_head_rotation',
  'entity_look',
  'entity_equipment',
  'spawn_entity_experience_orb',
  'collect'
])

const ignoredIdsCache = new Map()

function readVarInt(buffer) {
  if (!buffer || buffer.length === 0) return -1
  let value = 0
  let shift = 0
  const max = Math.min(buffer.length, 5)
  for (let i = 0; i < max; i += 1) {
    const byte = buffer[i]
    value |= (byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return value
    shift += 7
  }
  return -1
}

function ignoredPacketIdsForVersion(version) {
  if (!version) return null
  const key = String(version)
  if (ignoredIdsCache.has(key)) return ignoredIdsCache.get(key)
  const ids = new Set()
  try {
    const mcData = minecraftData(key)
    const packetDef = mcData?.protocol?.play?.toClient?.types?.packet
    const fields = Array.isArray(packetDef) ? packetDef[1] : null
    const nameField = Array.isArray(fields) ? fields.find((f) => f?.name === 'name') : null
    const mappings = nameField?.type?.[1]?.mappings
    if (mappings && typeof mappings === 'object') {
      for (const [rawId, packetName] of Object.entries(mappings)) {
        if (!IGNORED_PLAY_PACKETS.has(packetName)) continue
        const numeric = rawId.startsWith('0x') || rawId.startsWith('0X')
          ? Number.parseInt(rawId, 16)
          : Number.parseInt(rawId, 10)
        if (Number.isInteger(numeric) && numeric >= 0) ids.add(numeric)
      }
    }
  } catch {}
  ignoredIdsCache.set(key, ids)
  return ids
}

function attachDeserializerFilter(client) {
  if (!client || client.state !== 'play') return
  const deserializer = client.deserializer
  if (!deserializer || typeof deserializer._transform !== 'function' || deserializer.__afkDeskPacketFilter) return
  const ignoredIds = ignoredPacketIdsForVersion(client.version)
  if (!ignoredIds || ignoredIds.size === 0) return
  const originalTransform = deserializer._transform.bind(deserializer)
  deserializer._transform = function filteredTransform(chunk, encoding, callback) {
    if (Buffer.isBuffer(chunk) && chunk.length > 0) {
      const id = readVarInt(chunk)
      if (id >= 0 && ignoredIds.has(id)) {
        client.__afkDeskDroppedPackets = (client.__afkDeskDroppedPackets || 0) + 1
        callback()
        return
      }
    }
    return originalTransform(chunk, encoding, callback)
  }
  deserializer.__afkDeskPacketFilter = true
}

function installPacketFilter(client) {
  if (!client || client.__afkDeskPacketFilterInstalled) return
  client.__afkDeskPacketFilterInstalled = true
  client.__afkDeskDroppedPackets = 0
  if (client.state === 'play') attachDeserializerFilter(client)
  client.on?.('state', (newState) => {
    if (newState === 'play') attachDeserializerFilter(client)
  })
}

function tuneGameSocket(socket) {
  if (!socket) return
  try { socket.setNoDelay?.(true) } catch {}
  try { socket.setKeepAlive?.(true, 30_000) } catch {}
}

module.exports = {
  IGNORED_PLAY_PACKETS,
  readVarInt,
  ignoredPacketIdsForVersion,
  installPacketFilter,
  tuneGameSocket
}
