'use strict'
// How many chunks each bot asks the server to send. Every chunk column a bot receives
// is held in memory, and mineflayer's default ('far') asks for 12, which is 625 columns
// per bot. While purely AFK (POV and minimap closed), IDLE_VIEW_DISTANCE = 2 (25 columns,
// 32-block radius) still covers auto-deposit (max 16 blocks) and local water/physics with
// ~85% fewer chunks than 6. When POV or minimap opens, BotManager dynamically elevates
// viewDistance up to botViewDistance(settings) (6..12) and decays back to idle once closed.
//
// This only limits what the server sends to the bot. Which chunks the server keeps
// loaded and ticking (farms, mob spawning) is the server's simulation distance.
const IDLE_VIEW_DISTANCE = 2
const BASE_VIEW_DISTANCE = 6
const MAX_VIEW_DISTANCE = 12

function botViewDistance(settings = {}) {
  const pov = Math.round(Number(settings.povRenderDistance)) || 0
  return Math.max(2, Math.min(MAX_VIEW_DISTANCE, Math.max(BASE_VIEW_DISTANCE, pov)))
}

function idleViewDistance() {
  return IDLE_VIEW_DISTANCE
}

module.exports = { botViewDistance, idleViewDistance, IDLE_VIEW_DISTANCE, BASE_VIEW_DISTANCE, MAX_VIEW_DISTANCE }
