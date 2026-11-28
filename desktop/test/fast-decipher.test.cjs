const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')

// Loaded fresh so the getCiphers() stub below is seen by createDecipher.
const encryptionPath = require.resolve('minecraft-protocol/src/transforms/encryption')
const { NativeCfb8Decipher, createDecipher } = require(encryptionPath)

function reference(secret, plain) {
  return crypto.createCipheriv('aes-128-cfb8', secret, secret).update(plain)
}

function splitUnevenly(buffer, seed) {
  const pieces = []
  for (let offset = 0, size = 1; offset < buffer.length; offset += size) {
    size = ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 9000) + 1
    if (seed % 5 === 0) size = (seed % 17) + 1 // many reads shorter than one AES block
    pieces.push(buffer.subarray(offset, Math.min(buffer.length, offset + size)))
  }
  return pieces
}

test('native CFB8 decipher matches AES-128-CFB8 across uneven socket-sized reads', () => {
  for (const length of [0, 1, 15, 16, 17, 4095, 4096, 4097, 200_000]) {
    const secret = crypto.randomBytes(16)
    const plain = crypto.randomBytes(length)
    const decipher = new NativeCfb8Decipher(secret)
    const out = Buffer.concat(splitUnevenly(reference(secret, plain), length + 1).map(piece => decipher.decrypt(piece)))
    assert.ok(out.equals(plain), `round trip failed for ${length} bytes`)
  }
})

test('native CFB8 decipher works as a stream transform, one byte at a time', async () => {
  const secret = crypto.randomBytes(16)
  const plain = crypto.randomBytes(300)
  const decipher = new NativeCfb8Decipher(secret)
  const chunks = []
  decipher.on('data', chunk => chunks.push(chunk))
  for (const byte of reference(secret, plain)) decipher.write(Buffer.from([byte]))
  decipher.end()
  await new Promise(resolve => decipher.on('end', resolve))
  assert.ok(Buffer.concat(chunks).equals(plain))
})

test('createDecipher uses native AES when the runtime lacks AES-CFB8, as Electron does', t => {
  const real = crypto.getCiphers
  t.after(() => { crypto.getCiphers = real })
  crypto.getCiphers = () => real().filter(name => name !== 'aes-128-cfb8')
  assert.ok(createDecipher(crypto.randomBytes(16)) instanceof NativeCfb8Decipher)
  crypto.getCiphers = real
  assert.ok(!(createDecipher(crypto.randomBytes(16)) instanceof NativeCfb8Decipher))
})
