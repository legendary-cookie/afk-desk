'use strict'
// A server address reaches the HTTP proxy CONNECT line. Share links can carry one,
// so a line break in it must never get as far as the proxy.
const test = require('node:test')
const assert = require('node:assert/strict')
const net = require('node:net')
const { EventEmitter, once } = require('node:events')
const { validateAccount } = require('../core/app-core.cjs')
const shareLinks = require('../electron/share-links.cjs')
const { createProxyConnect } = require('../electron/proxy-connect.cjs')

const injected = 'play.example.com:25565 HTTP/1.1\r\nX-Injected: yes\r\nX-Pad:'

test('account validation rejects a server address with line breaks, spaces or control characters', () => {
  for (const host of [injected, 'play.example.com\nX: 1', 'play example.com', 'play.example.com\u0000', 'a'.repeat(256)]) {
    assert.throws(() => validateAccount({ host, username: 'user@example.com' }, null, null), /valid server address/, JSON.stringify(host))
  }
  for (const host of ['play.example.com', '203.0.113.5', '2001:db8::1', 'mc.example.com:25570']) {
    assert.equal(validateAccount({ host, username: 'user@example.com' }, null, null).host, host)
  }
})

test('a share link carrying such an address is refused when previewed', () => {
  const link = shareLinks.encode('profile', { host: injected, port: 25565, edition: 'java' })
  const data = shareLinks.profileData(shareLinks.decode(link).data)
  assert.equal(data.host, injected, 'the link really carries the address')
  assert.throws(() => validateAccount({ ...data, username: 'share-preview' }, null, null), /valid server address/)
})

test('the HTTP proxy connector refuses to write a CONNECT line containing a line break', async (t) => {
  let received = ''
  const proxyServer = net.createServer(socket => socket.on('data', chunk => { received += chunk.toString('latin1') }))
  proxyServer.listen(0, '127.0.0.1')
  await once(proxyServer, 'listening')
  t.after(() => proxyServer.close())
  const client = new EventEmitter()
  client.setSocket = () => {}
  createProxyConnect({ enabled: true, type: 'http', host: '127.0.0.1', port: proxyServer.address().port, username: 'u', password: 'p' }, { host: injected, port: 25565 })(client)
  const [error] = await once(client, 'error')
  assert.match(error.message, /Invalid server address/)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(received, '', 'nothing may reach the proxy')
})
