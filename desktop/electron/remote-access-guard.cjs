'use strict'
// Remote-access changes that page code could abuse if the window were ever
// compromised: replacing the admin password, opening the web console to the network,
// or trusting forwarded headers. The main process confirms these in a native dialog,
// which page code cannot click.
const { isLoopbackIp } = require('../server/http-server.cjs')

const TOKEN_ACTIONS = new Set(['create-token', 'revoke-token'])

function riskyRemoteAccessChanges(input, current = {}, { hasAdmin = false } = {}) {
  if (!input || typeof input !== 'object') return []
  // Token actions return before anything else is saved; any other action is refused by main.
  if (TOKEN_ACTIONS.has(input.action)) return []
  const reasons = []
  if (hasAdmin && typeof input.adminPassword === 'string' && input.adminPassword.length > 0) {
    reasons.push('Replace the remote admin password.')
  }
  const pick = key => (input[key] !== undefined ? input[key] : current[key])
  const enabled = Boolean(pick('enabled'))
  const bind = String(pick('bind') || '127.0.0.1')
  const port = pick('port') || 8787
  const wasReachable = Boolean(current.enabled) && !isLoopbackIp(current.bind || '127.0.0.1')
  if (enabled && !isLoopbackIp(bind) && (!wasReachable || bind !== String(current.bind))) {
    reasons.push(`Make the remote console reachable from other devices at ${bind}:${port}.`)
  }
  if (Boolean(pick('trustProxy')) && !current.trustProxy) {
    reasons.push('Trust forwarded headers from a reverse proxy.')
  }
  if (enabled && !isLoopbackIp(bind)) {
    const hosts = value => (Array.isArray(value) ? value.map(String).sort().join(',') : '')
    if (input.allowedHosts !== undefined && hosts(input.allowedHosts) !== hosts(current.allowedHosts)) {
      reasons.push('Change which addresses the remote console answers to.')
    }
    if (Boolean(pick('iUnderstandPlainHttp')) && !current.iUnderstandPlainHttp) {
      reasons.push('Allow the remote console over plain HTTP.')
    }
  }
  return reasons
}

// `showMessageBoxSync` is Electron's dialog.showMessageBoxSync, bound to a window or not.
function confirmRemoteAccessChange(reasons, showMessageBoxSync) {
  if (!reasons.length) return
  const choice = showMessageBoxSync({
    type: 'warning',
    title: 'Remote access',
    message: 'Allow this remote access change?',
    detail: `AFK Desk is about to:\n${reasons.map(reason => `• ${reason}`).join('\n')}\n\nChoose Allow only if you made this change in Settings.`,
    buttons: ['Cancel', 'Allow'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  if (choice !== 1) throw new Error('Remote access change cancelled.')
}

module.exports = { riskyRemoteAccessChanges, confirmRemoteAccessChange, TOKEN_ACTIONS }
