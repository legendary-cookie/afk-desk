'use strict'
// Which peers may set X-Forwarded-For / X-Forwarded-Proto. With trust proxy on,
// those headers decide the client IP that the login lockout keys on, so believing
// them from any peer lets a client that reaches the server directly fake a new IP
// on every attempt. Loopback is always trusted (a proxy on the same host); anything
// else must be listed: IPs, CIDR ranges, or hostnames such as a Compose service
// name, which are resolved at start and refreshed while the server runs.
const net = require('node:net')
const dns = require('node:dns')

const REFRESH_MS = 60 * 1000

function parseTrustedProxies(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(',')
  const entries = []
  for (const raw of list) {
    const value = String(raw || '').trim().replace(/%[^/]*/, '')
    if (!value) continue
    const slash = value.indexOf('/')
    if (slash !== -1) {
      const address = value.slice(0, slash)
      const prefix = Number(value.slice(slash + 1))
      const family = net.isIP(address)
      const max = family === 4 ? 32 : 128
      if (!family || !Number.isInteger(prefix) || prefix < 0 || prefix > max) throw new Error(`Invalid trusted proxy range "${value}"`)
      entries.push({ kind: 'cidr', address, prefix, family })
    } else if (net.isIP(value)) {
      entries.push({ kind: 'ip', address: value, family: net.isIP(value) })
    } else if (/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(value)) {
      entries.push({ kind: 'host', host: value })
    } else {
      throw new Error(`Invalid trusted proxy "${value}"`)
    }
  }
  return entries
}

function unmapIPv4(ip) {
  // Drop brackets and an IPv6 zone ID (fe80::1%eth0): BlockList takes neither.
  const raw = String(ip || '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw)
  return m ? m[1] : raw
}

function buildList(entries, resolved) {
  const list = new net.BlockList()
  list.addSubnet('127.0.0.0', 8, 'ipv4')
  list.addAddress('::1', 'ipv6')
  const add = (address, family) => list.addAddress(address, family === 6 ? 'ipv6' : 'ipv4')
  for (const entry of entries) {
    if (entry.kind === 'ip') add(entry.address, entry.family)
    else if (entry.kind === 'cidr') list.addSubnet(entry.address, entry.prefix, entry.family === 6 ? 'ipv6' : 'ipv4')
  }
  for (const { address, family } of resolved) add(address, family)
  return list
}

function createTrustedProxies(input, { lookup = dns.promises.lookup, timers = globalThis, refreshMs = REFRESH_MS, logger = console } = {}) {
  const entries = parseTrustedProxies(input)
  const hosts = entries.filter(entry => entry.kind === 'host').map(entry => entry.host)
  let list = buildList(entries, [])
  let timer = null
  const lastGood = new Map() // host -> addresses from its last successful lookup

  async function refresh() {
    if (!hosts.length) return
    for (const host of hosts) {
      try {
        const addresses = await lookup(host, { all: true })
        lastGood.set(host, addresses.map(({ address, family }) => ({ address: unmapIPv4(address), family: net.isIP(unmapIPv4(address)) || family })))
      } catch (error) {
        // Keep the last known addresses: dropping the proxy on a DNS hiccup would give
        // every user the proxy's IP as their lockout key.
        logger.warn?.(`[AFK Desk Server] Trusted proxy "${host}" did not resolve: ${error.code || error.message}`)
      }
    }
    list = buildList(entries, [...lastGood.values()].flat())
  }

  async function start({ timeoutMs = 5000 } = {}) {
    // Do not hold up startup on slow DNS; the timer below keeps trying.
    let timeout
    await Promise.race([refresh(), new Promise(resolve => { timeout = timers.setTimeout?.(resolve, timeoutMs) })])
    if (timeout) timers.clearTimeout?.(timeout)
    if (hosts.length && !timer) {
      timer = timers.setInterval?.(() => { refresh().catch(() => {}) }, refreshMs)
      timer?.unref?.()
    }
  }

  function stop() {
    if (timer) timers.clearInterval?.(timer)
    timer = null
  }

  function isTrusted(ip) {
    const address = unmapIPv4(ip)
    const family = net.isIP(address)
    if (!family) return false
    return list.check(address, family === 6 ? 'ipv6' : 'ipv4')
  }

  // Configured names that have never resolved: forwarded headers from them are ignored.
  const unresolvedHosts = () => hosts.filter(host => !lastGood.has(host))
  return { isTrusted, refresh, start, stop, entries, unresolvedHosts, onlyLoopback: entries.length === 0 }
}

module.exports = { createTrustedProxies, parseTrustedProxies }
