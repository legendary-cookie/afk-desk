function sendToWindow(window, channel, payload) {
  if (!window || window.isDestroyed?.() || !window.webContents || window.webContents.isDestroyed?.()) return false
  // EntityCulling-style IPC culling: skip high-frequency telemetry frames while
  // the window is minimized or hidden; main.cjs pushes a fresh snapshot on restore/show.
  if (channel === 'bot:event' && payload?.type === 'telemetry') {
    if (window.isMinimized?.() === true || window.isVisible?.() === false) return false
  }
  window.webContents.send(channel, payload)
  return true
}

module.exports = { sendToWindow }
