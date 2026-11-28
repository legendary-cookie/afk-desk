'use strict'
// How many chunks each bot asks the server to send. Every chunk column a bot receives
// is held in memory, and mineflayer's default ('far') asks for 12, which is 625 columns
// per bot. Six chunks (96 blocks) covers the minimap (up to 96 blocks), the map view
// (radius in blocks, up to 12), auto-deposit and normal walking; the 3D view asks for
// more when its render distance (in chunks, up to 8) is set higher.
//
// This only limits what the server sends to the bot. Which chunks the server keeps
// loaded and ticking (farms, mob spawning) is the server's simulation distance.
const BASE_VIEW_DISTANCE = 6
const MAX_VIEW_DISTANCE = 12

function botViewDistance(settings = {}) {
  const pov = Math.round(Number(settings.povRenderDistance)) || 0
  return Math.max(2, Math.min(MAX_VIEW_DISTANCE, Math.max(BASE_VIEW_DISTANCE, pov)))
}

module.exports = { botViewDistance, BASE_VIEW_DISTANCE, MAX_VIEW_DISTANCE }
