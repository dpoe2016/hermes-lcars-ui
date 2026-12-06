#!/usr/bin/env node
/**
 * Smoke test: boots the bridge against an unreachable backend and verifies the
 * static surface responds. No Hermes install or network required.
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4319 + Math.floor(Math.random() * 200)
const base = `http://127.0.0.1:${PORT}`

const child = spawn(process.execPath, [path.join(root, 'server', 'bridge.mjs'), '--port', String(PORT), '--backend', 'http://127.0.0.1:9'], {
  cwd: root,
  stdio: 'ignore',
  // Scrub HERMES_UI_* so the loopback smoke run stays hermetic: a LAN bind or
  // access code exported in the shell profile would gate every static check.
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('HERMES_UI_'))),
})

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (/** @type {string} */ name, /** @type {boolean} */ ok, detail = '') => {
  console.log(`${ok ? '  ok  ' : ' FAIL '}${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures++
}

async function get(/** @type {string} */ pathname) {
  const res = await fetch(base + pathname)
  return { status: res.status, type: res.headers.get('content-type') || '', body: await res.text() }
}

try {
  // wait for the listener
  let up = false
  for (let i = 0; i < 40 && !up; i++) {
    try { const r = await fetch(base + '/__ui/health'); up = r.ok; if (!up) await sleep(150) } catch { await sleep(150) }
  }
  check('bridge listens', up)
  if (!up) throw new Error('bridge never came up')

  const health = await get('/__ui/health')
  check('GET /__ui/health is JSON ok', health.status === 200 && JSON.parse(health.body).ok === true)

  const index = await get('/')
  check('GET / serves HTML', index.status === 200 && index.body.includes('LCARS'))
  check('index injects bootstrap config', index.body.includes('__HERMES_UI__'))

  const app = await get('/js/app.js')
  check('GET /js/app.js serves module', app.status === 200 && app.body.includes('GatewayClient'))

  const demo = await get('/js/demo.js')
  check('GET /js/demo.js serves demo data', demo.status === 200 && demo.body.includes('DEMO'))

  const css = await get('/styles/lcars.css')
  check('GET /styles/lcars.css serves stylesheet', css.status === 200 && css.body.includes('--lcars-black'))

  const missing = await get('/does-not-exist')
  check('unknown path falls back to SPA', missing.status === 200 && missing.body.includes('LCARS'))
} catch (/** @type {any} */ err) {
  console.error('smoke error:', err.message)
  failures++
} finally {
  child.kill('SIGKILL')
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall smoke checks passed')
process.exit(failures ? 1 : 0)
