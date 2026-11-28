'use strict'
// Same rule as the desktop: a server address with a line break must never reach
// the HTTP proxy CONNECT line, whether it arrives in a share link or a saved account.
const test = require('node:test')
const assert = require('node:assert/strict')
const net = require('node:net')
const { EventEmitter, once } = require('node:events')
const bridge = require('../share-bridge.cjs')
const desktop = require('../../../../desktop/electron/share-links.cjs')
const { createProxyConnect } = require('../proxy-connect.cjs')

const injected = 'play.example.com:25565 HTTP/1.1\r\nX-Injected: yes\r\nX-Pad:'

test('a share link with a line break in the server address is refused', () => {
  assert.throws(() => bridge.previewShare(desktop.encode('profile', { host: injected, port: 25565 })), /valid server address/)
  assert.equal(bridge.previewShare(desktop.encode('profile', { host: 'mc.example.com', port: 25565 })).data.host, 'mc.example.com')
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
  assert.equal(received, '')
})
