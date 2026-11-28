'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { riskyRemoteAccessChanges, confirmRemoteAccessChange } = require('../electron/remote-access-guard.cjs')

const local = { enabled: true, bind: '127.0.0.1', port: 8787, trustProxy: false }

test('replacing an existing admin password asks; setting the first one does not', () => {
  assert.deepEqual(riskyRemoteAccessChanges({ adminPassword: 'new-pass-123' }, local, { hasAdmin: true }), ['Replace the remote admin password.'])
  assert.deepEqual(riskyRemoteAccessChanges({ adminPassword: 'first-pass-123' }, { enabled: false }, { hasAdmin: false }), [])
})

test('opening the console to the network asks, staying local or unchanged does not', () => {
  assert.match(riskyRemoteAccessChanges({ _update: true, bind: '0.0.0.0' }, local, { hasAdmin: true })[0], /reachable from other devices at 0\.0\.0\.0:8787/)
  assert.match(riskyRemoteAccessChanges({ enabled: true, bind: '192.168.1.5' }, { enabled: false, bind: '192.168.1.5' }, { hasAdmin: true })[0], /192\.168\.1\.5/)
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, enabled: true, bind: '127.0.0.1' }, { enabled: false }, { hasAdmin: true }), [])
  const reachable = { enabled: true, bind: '0.0.0.0', port: 8787, allowedHosts: ['a.example'] }
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, bind: '0.0.0.0', allowedHosts: ['a.example'] }, reachable, { hasAdmin: true }), [], 'saving an already reachable setup again does not ask')
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, enabled: false, bind: '0.0.0.0' }, local, { hasAdmin: true }), [], 'turning remote access off never asks')
})

test('turning on trust proxy asks; token actions never do', () => {
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, trustProxy: true }, local, { hasAdmin: true }), ['Trust forwarded headers from a reverse proxy.'])
  assert.deepEqual(riskyRemoteAccessChanges({ action: 'create-token', bind: '0.0.0.0' }, local, { hasAdmin: true }), [])
  assert.deepEqual(riskyRemoteAccessChanges(undefined, local), [])
})

test('an unknown action cannot carry a password or exposure past the guard', () => {
  const reasons = riskyRemoteAccessChanges({ action: 'x', adminPassword: 'pw-123456', enabled: true, bind: '0.0.0.0', trustProxy: true }, local, { hasAdmin: true })
  assert.equal(reasons.length, 3)
  assert.deepEqual(riskyRemoteAccessChanges({ action: 'revoke-token', tokenId: 't1' }, local, { hasAdmin: true }), [])
})

test('while reachable, widening allowed hosts or allowing plain HTTP asks', () => {
  const reachable = { enabled: true, bind: '0.0.0.0', port: 8787, allowedHosts: ['afk.example.com'] }
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, allowedHosts: ['afk.example.com', 'evil.example'] }, reachable, { hasAdmin: true }), ['Change which addresses the remote console answers to.'])
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, allowedHosts: ['afk.example.com'] }, reachable, { hasAdmin: true }), [])
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, iUnderstandPlainHttp: true }, reachable, { hasAdmin: true }), ['Allow the remote console over plain HTTP.'])
  assert.deepEqual(riskyRemoteAccessChanges({ _update: true, allowedHosts: ['a.example'] }, local, { hasAdmin: true }), [], 'local-only setups do not ask')
})

test('the change goes ahead only when Allow is chosen', () => {
  const reasons = ['Replace the remote admin password.']
  let shown
  assert.doesNotThrow(() => confirmRemoteAccessChange(reasons, options => { shown = options; return 1 }))
  assert.deepEqual(shown.buttons, ['Cancel', 'Allow'])
  assert.equal(shown.cancelId, 0)
  assert.match(shown.detail, /Replace the remote admin password/)
  assert.throws(() => confirmRemoteAccessChange(reasons, () => 0), /cancelled/)
  let asked = false
  confirmRemoteAccessChange([], () => { asked = true; return 0 })
  assert.equal(asked, false, 'safe changes never show the dialog')
})

test('main asks before it changes the password or saves remote access settings', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8')
  const save = main.slice(main.indexOf('function saveRemoteAccessSettings'), main.indexOf('core = new AppCore'))
  const guard = save.indexOf('confirmRemoteAccessChange(')
  assert.ok(guard > 0, 'saveRemoteAccessSettings must call the guard')
  const refuse = save.indexOf("if (input.action !== undefined) throw new Error('Unknown remote access action.')")
  assert.ok(refuse > save.indexOf("input.action === 'revoke-token'") && refuse < guard, 'unknown actions are refused after the token actions and before any write')
  assert.ok(guard < save.indexOf('auth.setAdminPasswordSync'), 'the guard must run before the password is changed')
  assert.ok(guard < save.indexOf('auth.saveRemoteConfig'), 'the guard must run before the config is saved')
})
