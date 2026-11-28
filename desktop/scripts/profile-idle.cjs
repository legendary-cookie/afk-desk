'use strict'
// Records a CPU profile of the idle Electron app (main + renderer) and prints the
// hottest functions. Uses a throwaway APPDATA so real user data is never touched.
//   node scripts/profile-idle.cjs [seconds]
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const WebSocket = require('ws')

const seconds = Number(process.argv[2] || 10)
const root = path.resolve(__dirname, '..')
const electron = require('electron')
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'afkdesk-profile-'))
const child = spawn(electron, ['--inspect=9339', '--remote-debugging-port=9338', root], { env: { ...process.env, AFKDESK_USER_DATA: appData }, stdio: 'ignore' })

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function targets(port) { for (let i = 0; i < 40; i++) { try { return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() } catch { await sleep(500) } } return [] }
function cdp(url) {
  const ws = new WebSocket(url, { perMessageDeflate: false })
  let id = 0; const pending = new Map()
  ws.on('message', raw => { const m = JSON.parse(raw); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id) } })
  const ready = new Promise(r => ws.once('open', r))
  return { ready, send: (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) }), close: () => ws.close() }
}
function summarize(name, profile) {
  const self = new Map(); const byId = new Map(profile.nodes.map(n => [n.id, n]))
  const dt = new Map(); for (let i = 0; i < profile.samples.length; i++) dt.set(profile.samples[i], (dt.get(profile.samples[i]) || 0) + (profile.timeDeltas[i] || 0))
  let total = 0
  for (const [nid, us] of dt) { const n = byId.get(nid); const f = n.callFrame; const key = `${f.functionName || '(anonymous)'} ${f.url ? path.basename(f.url) : ''}:${f.lineNumber + 1}`; self.set(key, (self.get(key) || 0) + us); total += us }
  const idle = [...self].filter(([k]) => /^\((idle|program|garbage collector)\)/.test(k))
  console.log(`\n== ${name}: ${(total / 1000).toFixed(0)} ms sampled; ${idle.map(([k, v]) => `${k.split(' ')[0]} ${(v / total * 100).toFixed(1)}%`).join(', ')}`)
  for (const [k, v] of [...self].filter(([k]) => !/^\(idle\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`  ${(v / total * 100).toFixed(1).padStart(5)}%  ${k}`)
  if (process.env.STACK) { // print the call chain of the hottest node matching STACK
    const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id)
    const hot = [...dt].filter(([nid]) => (byId.get(nid).callFrame.functionName || '').includes(process.env.STACK)).sort((a, b) => b[1] - a[1])[0]
    if (hot) { let id = hot[0]; const chain = []; while (id) { const f = byId.get(id).callFrame; chain.push(`${f.functionName || '(anon)'} ${f.url ? f.url.replace(/.*node_modules[\/]/, 'nm/').replace(/.*desktop[\/]/, '') : ''}:${f.lineNumber + 1}`); id = parent.get(id) } console.log('  stack:\n    ' + chain.slice(0, 22).join('\n    ')) }
  }
}
async function profileTarget(name, url) {
  const c = cdp(url); await c.ready
  await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start')
  await sleep(seconds * 1000)
  const { profile } = await c.send('Profiler.stop'); c.close(); summarize(name, profile)
}
;(async () => {
  try {
    const main = (await targets(9339))[0]
    const pages = (await targets(9338)).filter(t => t.type === 'page' && /index\.html/.test(t.url))
    await sleep(15000) // let startup finish
    await Promise.all([profileTarget('main process', main.webSocketDebuggerUrl), pages[0] && profileTarget('renderer', pages[0].webSocketDebuggerUrl)])
  } finally { child.kill(); await sleep(500); fs.rmSync(appData, { recursive: true, force: true }); process.exit(0) }
})()
