const CONFIGURATION_PACKET_NAMES = new Set([
  'start_configuration', 'configuration_acknowledged', 'select_known_packs',
  'finish_configuration', 'settings', 'login', 'respawn', 'chat_command',
  'chat_command_signed'
])

// Mineflayer keeps its play-state plugins alive while node-minecraft-protocol
// temporarily re-enters CONFIGURATION during a modern proxy transfer. Those
// plugins can otherwise write movement, tick, chat, or inventory packets using
// the configuration serializer. Velocity/Paper correctly treats that as a
// protocol violation and closes the destination connection.
const CONFIGURATION_BLOCKED_GAMEPLAY_PACKETS = new Set([
  'position', 'look', 'position_look', 'flying', 'player_input', 'tick_end',
  'entity_action', 'arm_animation', 'held_item_slot', 'block_dig', 'block_place',
  'use_item', 'use_entity', 'window_click', 'close_window',
  'creative_inventory_action', 'spectate', 'teleport_confirm', 'vehicle_move',
  'steer_vehicle', 'chat', 'chat_message', 'chat_command',
  'chat_command_signed', 'tab_complete', 'client_command'
])

function installMovementPacketCompatibility(bot) {
  const client = bot?._client
  if (!client || typeof client.write !== 'function' || client.__afkDeskMovementCompatibility) return
  const write = client.write.bind(client)
  client.write = (name, payload) => {
    if (client.state === 'configuration' && CONFIGURATION_BLOCKED_GAMEPLAY_PACKETS.has(name)) {
      bot.__afkDeskLastPlayerInput = null
      bot.__afkDeskPacketDiagnostic?.({ event: 'protocol_packet_suppressed', direction: 'out', name, state: client.state, at: Date.now() })
      return
    }
    if (name === 'player_input' && bot.supportFeature?.('newPlayerInputPacket')) {
      payload = { inputs: currentPlayerInput(bot, payload?.inputs) }
      const key = JSON.stringify(payload.inputs)
      if (key === bot.__afkDeskLastPlayerInput) return
      bot.__afkDeskLastPlayerInput = key
      bot.__afkDeskPacketDiagnostic?.({ event: 'player_input', direction: 'out', inputs: payload.inputs, at: Date.now() })
    }
    if (CONFIGURATION_PACKET_NAMES.has(name)) {
      bot.__afkDeskPacketDiagnostic?.({ event: 'protocol_packet', direction: 'out', name, at: Date.now() })
    }
    if (['position', 'look', 'position_look'].includes(name) && payload?.flags) {
      payload = {
        ...payload,
        flags: {
          ...payload.flags,
          hasHorizontalCollision: bot.entity?.isCollidedHorizontally === true
        }
      }
    }
    if (['position', 'look', 'position_look'].includes(name)) {
      let trace = bot.__afkDeskMovementTrace
      if (!trace) {
        trace = { lastSent: null, recent: [] }
        bot.__afkDeskMovementTrace = trace
      }
      const previous = trace.lastSent
      const sent = {
        packet: name,
        at: Date.now(),
        position: vectorSnapshot(payload) || previous?.position || null,
        yaw: Number.isFinite(Number(payload?.yaw)) ? roundDiagnostic(payload.yaw) : previous?.yaw ?? null,
        pitch: Number.isFinite(Number(payload?.pitch)) ? roundDiagnostic(payload.pitch) : previous?.pitch ?? null,
        onGround: payload?.flags && typeof payload.flags === 'object'
          ? payload.flags.onGround === true
          : payload?.onGround === true,
        horizontalCollision: payload?.flags && typeof payload.flags === 'object'
          ? payload.flags.hasHorizontalCollision === true
          : null
      }
      trace.lastSent = sent
      if (trace.recent.length >= 20) trace.recent.shift()
      trace.recent.push(sent)
    }
    return write(name, payload)
  }
  client.__afkDeskMovementCompatibility = true
}

function installModernPlayerInputCompatibility(bot) {
  if (!bot || bot.__afkDeskPlayerInputCompatibility) return
  const sendCurrentInput = () => {
    if (!bot.supportFeature?.('newPlayerInputPacket')) return
    bot._client?.write?.('player_input', { inputs: currentPlayerInput(bot) })
  }
  // createBot returns before physics is injected. Queue this after the native
  // plugins so the wrapper also exists on real connections, not just fake bots.
  const install = () => {
    const setControlState = bot.setControlState?.bind(bot)
    if (!setControlState) return
    bot.setControlState = (control, state) => {
      const result = setControlState(control, state)
      // On real connections with active physics and loaded chunks, patched Mineflayer
      // physics emits player_input at the 20Hz tick boundary right before position/tick_end.
      // Send immediately when physics is absent/paused or the current chunk is unloaded.
      if (!bot.physics || !bot.physicsEnabled || !bot.entity?.position || bot.blockAt?.(bot.entity.position) == null) {
        sendCurrentInput()
      }
      return result
    }
  }
  if (typeof bot.loadPlugin === 'function') bot.loadPlugin(install)
  else install()
  bot.on?.('spawn', sendCurrentInput)
  bot.__afkDeskPlayerInputCompatibility = true
}

function currentPlayerInput(bot, overrides = {}) {
  const active = (control) => {
    const packetKey = control === 'sneak' ? 'shift' : control
    if (Object.prototype.hasOwnProperty.call(overrides || {}, packetKey)) return overrides[packetKey] === true
    return bot.getControlState?.(control) === true
  }
  return {
    forward: active('forward'),
    backward: active('back'),
    left: active('left'),
    right: active('right'),
    jump: active('jump'),
    shift: active('sneak'),
    sprint: active('sprint')
  }
}

function quantizeLookDelta(deltaRadians, sensitivity = 0.5) {
  if (!Number.isFinite(deltaRadians) || deltaRadians === 0) return 0
  const sens = Math.max(0.05, Math.min(1, Number(sensitivity) || 0.5))
  const f = sens * 0.6 + 0.2
  const gcdRad = (f * f * f * 8 * 0.15) * (Math.PI / 180)
  return Math.round(deltaRadians / gcdRad) * gcdRad
}

function roundDiagnostic(value) {
  return Math.round(Number(value) * 1_000_000) / 1_000_000
}

function vectorSnapshot(value) {
  if (!value || !['x', 'y', 'z'].every((axis) => Number.isFinite(Number(value[axis])))) return null
  return { x: roundDiagnostic(value.x), y: roundDiagnostic(value.y), z: roundDiagnostic(value.z) }
}

function vectorDelta(to, from) {
  return {
    x: roundDiagnostic(to.x - from.x),
    y: roundDiagnostic(to.y - from.y),
    z: roundDiagnostic(to.z - from.z)
  }
}

function safeMovementFlags(flags) {
  if (Number.isFinite(Number(flags))) return Number(flags)
  if (!flags || typeof flags !== 'object') return null
  return {
    x: flags.x === true,
    y: flags.y === true,
    z: flags.z === true,
    yaw: flags.yaw === true,
    pitch: flags.pitch === true
  }
}

function snapshotNearbyBlocks(bot, position) {
  const blocks = []
  const baseX = Math.floor(position.x)
  const baseY = Math.floor(position.y)
  const baseZ = Math.floor(position.z)
  for (let y = baseY - 1; y <= baseY + 2; y++) {
    for (let x = baseX - 1; x <= baseX + 1; x++) {
      for (let z = baseZ - 1; z <= baseZ + 1; z++) {
        let block
        const entityPosition = bot.entity?.position
        const queryPosition = entityPosition?.offset?.(x - entityPosition.x, y - entityPosition.y, z - entityPosition.z)
        try { block = queryPosition ? bot.blockAt?.(queryPosition, false) : null } catch {}
        if (!block || block.name === 'air') continue
        blocks.push({
          x,
          y,
          z,
          name: String(block.name || 'unknown').slice(0, 80),
          type: Number.isFinite(Number(block.type)) ? Number(block.type) : null,
          metadata: Number.isFinite(Number(block.metadata)) ? Number(block.metadata) : null,
          boundingBox: String(block.boundingBox || '').slice(0, 24),
          shapes: Array.isArray(block.shapes) ? block.shapes.slice(0, 4).map((shape) => shape.slice(0, 6).map(roundDiagnostic)) : []
        })
      }
    }
  }
  return blocks.slice(0, 36)
}

function snapshotNearbyEntities(bot, position, radius = 3) {
  const entities = []
  for (const entity of Object.values(bot?.entities || {})) {
    if (!entity?.position || entity === bot.entity) continue
    const dx = Number(entity.position.x) - Number(position.x)
    const dy = Number(entity.position.y) - Number(position.y)
    const dz = Number(entity.position.z) - Number(position.z)
    const distance = Math.hypot(dx, dy, dz)
    if (!Number.isFinite(distance) || distance > radius) continue
    entities.push({
      id: Number.isFinite(Number(entity.id)) ? Number(entity.id) : null,
      type: String(entity.type || '').slice(0, 32),
      name: String(entity.name || entity.username || '').slice(0, 80),
      position: vectorSnapshot(entity.position),
      velocity: vectorSnapshot(entity.velocity),
      width: Number.isFinite(Number(entity.width)) ? roundDiagnostic(entity.width) : null,
      height: Number.isFinite(Number(entity.height)) ? roundDiagnostic(entity.height) : null,
      distance: roundDiagnostic(distance)
    })
  }
  return entities.sort((a, b) => a.distance - b.distance).slice(0, 24)
}

module.exports = {
  CONFIGURATION_BLOCKED_GAMEPLAY_PACKETS,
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
}
