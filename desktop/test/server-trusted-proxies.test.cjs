'use strict'
// Forwarded headers (X-Forwarded-For / -Proto) must count only when the connection
// comes from a trusted proxy. A client that reaches the port directly controls those
// headers, and the client IP they produce is what the login lockout keys on.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { AppCore } = require('../core/app-core.cjs')
const { createFileSecretBox } = require('../core/secrets.cjs')
const { AuthManager } = require('../server/auth.cjs')
const { createRemoteServer } = require('../server/http-server.cjs')
const { createTrustedProxies, parseTrustedProxies } = require('../server/trusted-proxies.cjs')

const quiet = { log() {}, warn() {}, error() {} }

test('loopback is always trusted; other peers only when listed', async () => {
  const none = createTrustedProxies('')
  assert.equal(none.isTrusted('127.0.0.1'), true)
  assert.equal(none.isTrusted('127.4.5.6'), true)
  assert.equal(none.isTrusted('::1'), true)
  assert.equal(none.isTrusted('::ffff:127.0.0.1'), true)
  assert.equal(none.isTrusted('172.17.0.1'), false, 'the Docker bridge gateway is not trusted by default')
  assert.equal(none.isTrusted('192.168.1.20'), false)
  assert.equal(none.isTrusted(''), false)
  assert.equal(none.isTrusted(undefined), false)

  const listed = createTrustedProxies('10.0.0.5, 172.18.0.0/16, fd00::/8')
  assert.equal(listed.isTrusted('10.0.0.5'), true)
  assert.equal(listed.isTrusted('::ffff:10.0.0.5'), true)
  assert.equal(listed.isTrusted('10.0.0.6'), false)
  assert.equal(listed.isTrusted('172.18.200.3'), true)
  assert.equal(listed.isTrusted('172.19.0.1'), false)
  assert.equal(listed.isTrusted('fd12::1'), true)
})

test('hostnames are resolved on start and refreshed', async () => {
  let answer = [{ address: '172.20.0.7', family: 4 }]
  const lookups = []
  const proxies = createTrustedProxies(['caddy'], {
    lookup: async (host, options) => { lookups.push([host, options]); return answer },
    timers: { setInterval() { return { unref() {} } }, clearInterval() {} },
    logger: quiet
  })
  assert.equal(proxies.isTrusted('172.20.0.7'), false, 'nothing is trusted before the name resolves')
  await proxies.start()
  assert.deepEqual(lookups[0], ['caddy', { all: true }])
  assert.equal(proxies.isTrusted('172.20.0.7'), true)
  answer = [{ address: '172.20.0.9', family: 4 }]
  await proxies.refresh()
  assert.equal(proxies.isTrusted('172.20.0.7'), false, 'an address the name no longer has is dropped')
  assert.equal(proxies.isTrusted('172.20.0.9'), true)
  proxies.stop()
})

test('a DNS hiccup keeps the last known proxy address instead of dropping it', async () => {
  let fail = false
  const proxies = createTrustedProxies('caddy', {
    lookup: async () => { if (fail) throw Object.assign(new Error('timeout'), { code: 'EAI_AGAIN' }); return [{ address: '172.20.0.7', family: 4 }] },
    timers: { setInterval() { return null }, clearInterval() {} },
    logger: quiet
  })
  await proxies.start()
  fail = true
  await proxies.refresh()
  assert.equal(proxies.isTrusted('172.20.0.7'), true)
})

test('slow DNS does not hold up startup, and an unresolved name is reported', async () => {
  const proxies = createTrustedProxies('caddy', { lookup: () => new Promise(() => {}), logger: quiet })
  const started = Date.now()
  await proxies.start({ timeoutMs: 50 })
  proxies.stop()
  assert.ok(Date.now() - started < 2000)
  assert.deepEqual(proxies.unresolvedHosts(), ['caddy'])
})

test('IPv6 zone IDs are ignored rather than crashing', () => {
  const proxies = createTrustedProxies('fe80::1%eth0')
  assert.equal(proxies.isTrusted('fe80::1%eth0'), true)
  assert.equal(proxies.isTrusted('fe80::1'), true)
  assert.equal(createTrustedProxies('').isTrusted('fe80::2%lo'), false)
})

test('a name that does not resolve trusts nothing extra and is reported', async () => {
  const warnings = []
  const proxies = createTrustedProxies('caddy', {
    lookup: async () => { throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' }) },
    timers: { setInterval() { return null }, clearInterval() {} },
    logger: { warn: message => warnings.push(message) }
  })
  await proxies.start()
  assert.equal(proxies.isTrusted('172.20.0.7'), false)
  assert.match(warnings[0], /caddy.*ENOTFOUND/)
})

test('invalid entries are rejected instead of ignored', () => {
  assert.throws(() => parseTrustedProxies('10.0.0.0/33'), /Invalid trusted proxy range/)
  assert.throws(() => parseTrustedProxies('nope/8'), /Invalid trusted proxy range/)
  assert.throws(() => parseTrustedProxies('bad host!'), /Invalid trusted proxy/)
  assert.deepEqual(parseTrustedProxies(' , ').length, 0)
})

// --- Real sockets from a non-loopback peer -------------------------------------

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')) return entry.address
    }
  }
  return null
}

class FakeBotManager {
  connect() { return { status: 'connecting' } }
  disconnect() { return { status: 'offline' } }
  status() { return { status: 'offline', detail: 'Ready', logs: [] } }
  telemetry() { return {} }
  logs() { return [] }
  updateAccountConfig() {}
  getProxyHealth() { return [] }
}

async function startServer(t, bind, serverOptions) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-trusted-proxy-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const core = new AppCore({
    userDataPath: dataDir,
    secretBox: createFileSecretBox({ dataDir }),
    BotManager: FakeBotManager,
    normalizeSkinUrl: url => url || '',
    platform: { getVersion: () => '0.0.0-test' }
  })
  await core.start()
  t.after(() => core.shutdown())
  const auth = new AuthManager({ dataDir })
  auth.setAdminPasswordSync('AdminSecurityPass!2026')
  const remote = createRemoteServer({ core, auth, dataDir, bind, port: 0, logger: quiet, ...serverOptions })
  await remote.start()
  t.after(() => remote.stop())
  return remote.getPort()
}

function request(host, port, headers, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request({
      host, port, method: 'POST', path: '/api/login', localAddress: host,
      headers: { Host: `${host}:${port}`, Origin: `http://${host}:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...headers }
    }, res => { res.resume(); res.on('end', () => resolve(res)) })
    req.on('error', reject)
    req.end(payload)
  })
}

async function guessWithFakeIps(host, port) {
  const statuses = []
  for (let i = 0; i < 12; i++) {
    const res = await request(host, port, { 'X-Forwarded-For': `203.0.113.${i + 1}` }, { username: 'admin', password: `wrong-${i}` })
    statuses.push(res.statusCode)
  }
  return statuses
}

test('a direct peer cannot fake a new client IP per attempt to avoid the login lockout', async (t) => {
  const lan = lanAddress()
  if (!lan) return t.skip('no non-loopback IPv4 interface')
  const port = await startServer(t, lan, { trustProxy: true })
  const statuses = await guessWithFakeIps(lan, port)
  assert.ok(statuses.includes(429), `expected the lockout to apply to the real peer ${lan}, got ${statuses.join(',')}`)
})

test('a direct peer cannot claim HTTPS to get a Secure session cookie path', async (t) => {
  const lan = lanAddress()
  if (!lan) return t.skip('no non-loopback IPv4 interface')
  const port = await startServer(t, lan, { trustProxy: true })
  const res = await request(lan, port, { 'X-Forwarded-Proto': 'https' }, { username: 'admin', password: 'AdminSecurityPass!2026' })
  assert.equal(res.statusCode, 200)
  assert.doesNotMatch(res.headers['set-cookie']?.[0] || '', /;\s*Secure/i, 'an untrusted peer must not be treated as HTTPS')
})

test('a listed proxy is still believed', async (t) => {
  const lan = lanAddress()
  if (!lan) return t.skip('no non-loopback IPv4 interface')
  const port = await startServer(t, lan, { trustProxy: true, trustedProxies: [lan] })
  const res = await request(lan, port, { 'X-Forwarded-Proto': 'https' }, { username: 'admin', password: 'AdminSecurityPass!2026' })
  assert.equal(res.statusCode, 200)
  assert.match(res.headers['set-cookie']?.[0] || '', /;\s*Secure/i)
})
