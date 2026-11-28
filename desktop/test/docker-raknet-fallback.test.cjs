'use strict'
// The Docker image falls back to the JavaScript RakNet when the native build fails
// (common on arm64, which has no prebuild). `npm prune` later restores packages that
// are missing from the lockfile tree, so it must neither rebuild RakNet (which fails
// the image) nor leave it behind (which undoes the fallback).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const dockerfile = fs.readFileSync(path.join(__dirname, '..', '..', 'docker', 'Dockerfile'), 'utf8').replace(/\r\n/g, '\n')
const step = name => {
  const match = dockerfile.match(new RegExp(`RUN <<'${name}'\\n([\\s\\S]*?)\\n${name}\\n`))
  assert.ok(match, `Dockerfile step ${name} not found`)
  return match[1]
}

test('the RakNet fallback leaves a marker for the prune step', () => {
  const build = step('BUILD_NATIVE')
  const fallback = build.slice(build.indexOf('if (!usable)'))
  assert.match(fallback, /rmSync\('node_modules\/raknet-native'/)
  assert.match(fallback, /writeFileSync\('\/tmp\/raknet-fallback'/)
})

test('npm prune runs without install scripts and removes RakNet again after a fallback', () => {
  const prune = step('PRUNE')
  const pruneLine = prune.split('\n').find(line => /^npm prune\b/.test(line))
  assert.ok(pruneLine, 'npm prune missing')
  assert.match(pruneLine, /--ignore-scripts/)
  const after = prune.slice(prune.indexOf(pruneLine) + pruneLine.length)
  assert.match(after, /if \[ -f \/tmp\/raknet-fallback \]; then rm -rf node_modules\/raknet-native/)
})
