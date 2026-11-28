'use strict'
// Microsoft / Xbox / Minecraft tokens for prismarine-auth. Its own FileCache writes
// them as plain JSON with default permissions, so anyone who can read the data folder
// (another local user, a copied volume or backup) gets reusable refresh tokens.
//
// This cache encrypts each file with the app's secret box (Windows credential
// protection on desktop, AES-256-GCM with the server's key otherwise). Files are
// owner-only either way. A plain file left by an older version is read once,
// re-saved encrypted and removed, so existing sign-ins keep working.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// prismarine-auth's cache IDs and file naming (src/MicrosoftAuthFlow.js, common/Util.js).
const CACHE_IDS = new Set(['msal', 'live', 'sisu', 'xbl', 'bed', 'mca', 'mcs', 'pfb'])
const userHash = username => crypto.createHash('sha1').update(username ?? '', 'binary').digest('hex').substr(0, 6)
const posix = process.platform !== 'win32'

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  // A folder owned by another user (e.g. a bind mount) cannot be changed; the files
  // inside are still written owner-only.
  if (posix) { try { fs.chmodSync(dir, 0o700) } catch {} }
}

function writePrivate(file, text) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(temp, text, { mode: 0o600 })
  if (posix) fs.chmodSync(temp, 0o600)
  // Windows refuses to replace a file another process (antivirus, indexer) holds open
  // for a moment; retry briefly, then write in place rather than lose the token.
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(temp, file); return } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) { fs.rmSync(temp, { force: true }); throw error }
      if (attempt >= 4) break
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1))
    }
  }
  fs.rmSync(temp, { force: true })
  fs.writeFileSync(file, text, { mode: 0o600 })
}

function readIfExists(file) {
  try { return fs.readFileSync(file, 'utf8') } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

class TokenFileCache {
  constructor({ folder, cacheName, username, secretBox }) {
    const base = path.join(folder, `${userHash(username)}_${cacheName}-cache`)
    this.folder = folder
    this.plainFile = `${base}.json`
    this.encryptedFile = `${base}.enc`
    this.secretBox = secretBox
    this.cache = undefined
  }

  encrypts() {
    try { return this.secretBox?.available?.() === true } catch { return false }
  }

  load() {
    const sealed = readIfExists(this.encryptedFile)
    if (sealed !== null) {
      try { return JSON.parse(this.secretBox.decrypt(sealed)) } catch {} // key lost or file damaged: try the plain file
    }
    const plain = readIfExists(this.plainFile)
    if (plain === null) return {} // nothing usable: sign in again
    let value
    try { value = JSON.parse(plain) } catch { return {} }
    if (this.encrypts()) {
      this.save(value) // migrate a file written by an older version
    } else if (posix) {
      try { fs.chmodSync(this.plainFile, 0o600) } catch {}
    }
    return value
  }

  save(value) {
    ensurePrivateDir(this.folder)
    const text = JSON.stringify(value)
    if (this.encrypts()) {
      writePrivate(this.encryptedFile, this.secretBox.encrypt(text))
      fs.rmSync(this.plainFile, { force: true })
    } else {
      writePrivate(this.plainFile, text)
      // An encrypted file this run cannot read would otherwise shadow the newer tokens.
      fs.rmSync(this.encryptedFile, { force: true })
    }
  }

  async reset() { return this.setCached({}) }
  async getCached() { if (this.cache === undefined) this.cache = this.load(); return this.cache }
  async setCached(value) { this.cache = value; this.save(value); return value }
  async setCachedPartial(value) { return this.setCached({ ...(await this.getCached()), ...value }) }
}

// Pass the result as `profilesFolder` (minecraft-protocol, bedrock-protocol) or as
// the cache argument of a prismarine-auth Authflow: both accept a cache factory.
function tokenCache(folder, secretBox) {
  ensurePrivateDir(path.dirname(folder))
  ensurePrivateDir(folder)
  return ({ cacheName, username }) => {
    if (!CACHE_IDS.has(cacheName)) throw new Error(`Cannot instantiate cache for unknown ID: '${cacheName}'`)
    return new TokenFileCache({ folder, cacheName, username, secretBox })
  }
}

module.exports = { tokenCache, TokenFileCache, userHash }
