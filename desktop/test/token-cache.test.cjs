'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Authflow, Titles } = require('prismarine-auth')
const { createFileSecretBox } = require('../core/secrets.cjs')
const { tokenCache, TokenFileCache, userHash } = require('../core/token-cache.cjs')
const { BotManager } = require('../electron/bot-manager.cjs')

const REFRESH = 'M.C512_BAY.0.U.-refresh-token-value'
const tempDir = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-token-cache-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const files = dir => fs.readdirSync(dir).sort()

test('tokens are written encrypted and read back', async (t) => {
  const root = tempDir(t)
  const box = createFileSecretBox({ dataDir: root, keyFromEnv: '' })
  const folder = path.join(root, 'profiles', 'acct')
  const cache = tokenCache(folder, box)({ cacheName: 'live', username: 'owner@example.com' })
  await cache.setCached({ token: { refresh_token: REFRESH } })
  const name = `${userHash('owner@example.com')}_live-cache.enc`
  assert.deepEqual(files(folder), [name])
  const onDisk = fs.readFileSync(path.join(folder, name), 'utf8')
  assert.ok(!onDisk.includes(REFRESH), 'the refresh token must not be readable on disk')
  const again = tokenCache(folder, box)({ cacheName: 'live', username: 'owner@example.com' })
  assert.deepEqual(await again.getCached(), { token: { refresh_token: REFRESH } })
})

test('a plain token file from an older version keeps the sign-in and is replaced by an encrypted one', async (t) => {
  const root = tempDir(t)
  const box = createFileSecretBox({ dataDir: root, keyFromEnv: '' })
  const folder = path.join(root, 'profiles', 'acct')
  fs.mkdirSync(folder, { recursive: true })
  const hash = userHash('owner@example.com')
  // Exactly what prismarine-auth's FileCache writes.
  fs.writeFileSync(path.join(folder, `${hash}_live-cache.json`), JSON.stringify({ token: { refresh_token: REFRESH } }))
  fs.writeFileSync(path.join(folder, `${hash}_xbl-cache.json`), JSON.stringify({ userToken: 'xbl-user' }))

  const factory = tokenCache(folder, box)
  assert.deepEqual(await factory({ cacheName: 'live', username: 'owner@example.com' }).getCached(), { token: { refresh_token: REFRESH } })
  assert.deepEqual(files(folder), [`${hash}_live-cache.enc`, `${hash}_xbl-cache.json`], 'only the file that was read is migrated')
  assert.deepEqual(await factory({ cacheName: 'xbl', username: 'owner@example.com' }).getCached(), { userToken: 'xbl-user' })
  assert.deepEqual(files(folder), [`${hash}_live-cache.enc`, `${hash}_xbl-cache.enc`])
})

test('without encryption the files stay plain but owner-only', async (t) => {
  const root = tempDir(t)
  const folder = path.join(root, 'profiles', 'acct')
  const cache = tokenCache(folder, { available: () => false })({ cacheName: 'mca', username: 'u' })
  await cache.setCachedPartial({ mca: { access_token: 'abc' } })
  const file = path.join(folder, `${userHash('u')}_mca-cache.json`)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { mca: { access_token: 'abc' } })
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    assert.equal(fs.statSync(folder).mode & 0o777, 0o700)
  }
})

test('a damaged or undecryptable file means signing in again, not a crash', async (t) => {
  const root = tempDir(t)
  const folder = path.join(root, 'acct')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, `${userHash('u')}_live-cache.enc`), 'v1:not-really-encrypted')
  const box = createFileSecretBox({ dataDir: root, keyFromEnv: '' })
  assert.deepEqual(await tokenCache(folder, box)({ cacheName: 'live', username: 'u' }).getCached(), {})
  assert.throws(() => tokenCache(folder, box)({ cacheName: 'nope', username: 'u' }), /unknown ID/)
})

test('losing encryption later does not force a sign-in on every launch', async (t) => {
  const root = tempDir(t)
  const folder = path.join(root, 'acct')
  const box = createFileSecretBox({ dataDir: root, keyFromEnv: '' })
  await tokenCache(folder, box)({ cacheName: 'live', username: 'u' }).setCached({ token: 'old' })
  const noEncryption = { available: () => false, decrypt() { throw new Error('unavailable') } }
  const first = tokenCache(folder, noEncryption)({ cacheName: 'live', username: 'u' })
  assert.deepEqual(await first.getCached(), {}, 'the unreadable encrypted file means signing in once')
  await first.setCached({ token: 'new' })
  assert.deepEqual(files(folder), [`${userHash('u')}_live-cache.json`], 'the stale encrypted file is removed')
  assert.deepEqual(await tokenCache(folder, noEncryption)({ cacheName: 'live', username: 'u' }).getCached(), { token: 'new' })
})

test('prismarine-auth uses the cache for every token it stores', (t) => {
  const root = tempDir(t)
  const box = createFileSecretBox({ dataDir: root, keyFromEnv: '' })
  const flow = new Authflow('owner@example.com', tokenCache(path.join(root, 'acct'), box), { flow: 'live', authTitle: Titles.MinecraftNintendoSwitch, deviceType: 'Nintendo' })
  for (const manager of [flow.msa, flow.xbl, flow.mca]) assert.ok(manager.cache instanceof TokenFileCache)
})

test('Java bots get the encrypting cache instead of a plain folder', (t) => {
  const root = tempDir(t)
  let options
  const manager = new BotManager({
    profilesPath: path.join(root, 'profiles'),
    secretBox: createFileSecretBox({ dataDir: root, keyFromEnv: '' }),
    emit() {},
    createBot: opts => { options = opts; throw new Error('stop after capturing options') },
    resourcePackLoader: {}
  })
  try { manager.connect({ id: 'acct', username: 'owner@example.com', host: 'localhost' }) } catch {}
  assert.equal(typeof options?.profilesFolder, 'function')
  assert.ok(options.profilesFolder({ cacheName: 'live', username: 'owner@example.com' }) instanceof TokenFileCache)
})
