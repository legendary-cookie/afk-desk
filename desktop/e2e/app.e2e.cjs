'use strict'
// End-to-end tests that drive the real Electron app with Playwright.
// Run: npm run test:e2e
//
// Safety: every launch uses its own temporary data folder via AFKDESK_USER_DATA.
// Without it the app opens the real profile and logs its startup accounts in
// (on Windows, setting APPDATA does not isolate Electron). The suite also checks
// that the real accounts file was not touched.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron: electron } = require('playwright')

const desktopDir = path.join(__dirname, '..')
const realAccounts = path.join(
  process.env.APPDATA || path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Application Support' : '.config'),
  'afkdesk', 'accounts.json')
const realStamp = () => (fs.existsSync(realAccounts) ? fs.statSync(realAccounts).mtimeMs : null)
let realBefore
const profiles = []

function newProfile(settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afkdesk-e2e-'))
  profiles.push(dir)
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ onboardingDone: true, ...settings }))
  return dir
}

async function launch(profile) {
  assert.ok(profile && profile.startsWith(os.tmpdir()), 'refusing to launch without an isolated temporary profile')
  const app = await electron.launch({
    args: [desktopDir],
    env: { ...process.env, AFKDESK_USER_DATA: profile, ELECTRON_ENABLE_LOGGING: '0' },
    timeout: 60_000,
  })
  // Fail fast if isolation did not take effect.
  const userData = await app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(path.resolve(userData), path.resolve(profile), 'app is not using the isolated profile')
  const window = await app.firstWindow()
  await window.waitForLoadState('domcontentloaded')
  return { app, window }
}

async function close(app) {
  // Quit even when background mode keeps the app alive with no windows.
  await app.evaluate(({ app }) => app.quit()).catch(() => {})
  await app.close().catch(() => {})
}

const readSettings = profile => JSON.parse(fs.readFileSync(path.join(profile, 'settings.json'), 'utf8'))

before(() => { realBefore = realStamp() })
after(() => {
  for (const dir of profiles) fs.rmSync(dir, { recursive: true, force: true })
  assert.equal(realStamp(), realBefore, 'the real accounts.json was modified during the e2e run')
})

test('starts on an empty profile without errors', async () => {
  const profile = newProfile()
  const { app, window } = await launch(profile)
  const errors = []
  window.on('pageerror', error => errors.push(error.message))
  try {
    await window.locator('#add-account').waitFor({ state: 'visible' })
    assert.match(await window.title(), /AFK Desk/)
    await window.waitForTimeout(1500)
    assert.deepEqual(errors, [])
    // No accounts were created or connected.
    const accountsFile = path.join(profile, 'accounts.json')
    const accounts = fs.existsSync(accountsFile) ? JSON.parse(fs.readFileSync(accountsFile, 'utf8')) : []
    assert.equal((Array.isArray(accounts) ? accounts : accounts.accounts || []).length, 0)
  } finally { await close(app) }
})

test('the background setting saves and survives a restart', async () => {
  const profile = newProfile()
  let { app, window } = await launch(profile)
  try {
    await window.locator('#open-settings').click()
    await window.locator('#settings-dialog').waitFor({ state: 'visible' })
    const toggle = window.locator('#run-in-background')
    assert.equal(await toggle.isChecked(), false, 'background mode must be off by default')
    await toggle.check({ force: true }) // the native box is visually hidden behind the switch
    await window.locator('#save-settings').click()
    await window.waitForFunction(() => !document.querySelector('#settings-dialog').open)
    assert.equal(readSettings(profile).runInBackground, true)
  } finally { await close(app) }
  ;({ app, window } = await launch(profile))
  try {
    await window.locator('#open-settings').click()
    assert.equal(await window.locator('#run-in-background').isChecked(), true)
  } finally { await close(app) }
})

test('with background mode on, closing the window keeps the app running', async () => {
  const profile = newProfile({ runInBackground: true })
  const { app, window } = await launch(profile)
  try {
    await window.close()
    await new Promise(resolve => setTimeout(resolve, 2000))
    const state = await app.evaluate(({ BrowserWindow }) => ({ windows: BrowserWindow.getAllWindows().length }))
    assert.equal(state.windows, 0, 'the window should be destroyed to free its memory')
    assert.equal(app.process().exitCode, null, 'the app should still be running')
  } finally { await close(app) }
})

test('with background mode off, closing the window quits the app', async () => {
  const profile = newProfile({ runInBackground: false })
  const { app, window } = await launch(profile)
  const exited = new Promise(resolve => app.process().once('exit', resolve))
  await window.close()
  const result = await Promise.race([exited.then(() => 'exited'), new Promise(resolve => setTimeout(() => resolve('still running'), 15_000))])
  if (result !== 'exited') await close(app)
  assert.equal(result, 'exited')
})
