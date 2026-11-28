'use strict'
// Chat clicks come from the server: the tooltip shows what a click does, and a
// command is sent only after the user confirms the exact text.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer.js'), 'utf8')
const slice = source.slice(source.indexOf('function chatClickTitle('), source.indexOf('function toast('))

function load({ confirmAnswer }) {
  const calls = { sent: [], confirms: [], opened: [], copied: [] }
  const context = {
    confirm: message => { calls.confirms.push(message); return confirmAnswer },
    sendChatMessage: async value => { calls.sent.push(value) },
    run: async fn => fn(),
    api: { openExternal: async url => { calls.opened.push(url) } },
    navigator: { clipboard: { writeText: async text => { calls.copied.push(text) } } },
    toast() {},
    el: {},
    scheduleChatCompletion() {}
  }
  vm.runInNewContext(slice, context)
  return { context, calls }
}

test('the tooltip says what a click does, next to the server hover text', () => {
  const { context } = load({ confirmAnswer: false })
  assert.equal(context.chatClickTitle({ hover: 'Claim your reward', click: { action: 'run_command', value: '/pay attacker 100000' } }), 'Claim your reward\nRuns: /pay attacker 100000')
  assert.equal(context.chatClickTitle({ click: { action: 'open_url', value: 'https://example.com' } }), 'Link: https://example.com')
  assert.equal(context.chatClickTitle({ hover: 'Just text' }), 'Just text')
})

test('a command is not sent when the user cancels', async () => {
  const { context, calls } = load({ confirmAnswer: false })
  await context.activateChatClick({ action: 'run_command', value: '/pay attacker 100000' })
  assert.deepEqual(calls.sent, [])
  assert.match(calls.confirms[0], /\/pay attacker 100000/)
})

test('a command is sent after the user confirms', async () => {
  const { context, calls } = load({ confirmAnswer: true })
  await context.activateChatClick({ action: 'run_command', value: '/spawn' })
  assert.deepEqual(calls.sent, ['/spawn'])
})

test('links still need Ctrl-click to open, and a plain click copies them', async () => {
  const { context, calls } = load({ confirmAnswer: true })
  await context.activateChatClick({ action: 'open_url', value: 'https://example.com' })
  assert.deepEqual(calls.opened, [])
  assert.deepEqual(calls.copied, ['https://example.com'])
  await context.activateChatClick({ action: 'open_url', value: 'https://example.com' }, { ctrlKey: true })
  assert.deepEqual(calls.opened, ['https://example.com'])
  assert.deepEqual(calls.confirms, [], 'links never ask through confirm()')
})
