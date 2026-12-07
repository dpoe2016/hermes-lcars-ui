#!/usr/bin/env node
/**
 * Smoke test: boots the bridge against an unreachable backend and verifies the
 * static surface responds. No Hermes install or network required. A second,
 * access-code-gated bridge exercises the in-app login flow (the iOS home-screen
 * web app cannot show the HTTP Basic prompt, so that flow must work on its own).
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (/** @type {string} */ name, /** @type {boolean} */ ok, detail = '') => {
  console.log(`${ok ? '  ok  ' : ' FAIL '}${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures++
}

/** Scrub HERMES_UI_* so a LAN bind or access code from the shell profile cannot
 *  interfere with the loopback smoke runs. */
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('HERMES_UI_')))

/** @type {import('node:child_process').ChildProcess[]} */
const children = []
/** @param {string[]} extra */
function startBridge(extra = []) {
  const port = 4319 + Math.floor(Math.random() * 1500)
  const base = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [path.join(root, 'server', 'bridge.mjs'), '--port', String(port), '--backend', 'http://127.0.0.1:9', ...extra], { cwd: root, stdio: 'ignore', env: cleanEnv })
  children.push(child)
  return { child, base }
}

async function waitUp(/** @type {string} */ base) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(base + '/__ui/health'); if (r.ok) return true } catch { /* not up yet */ }
    await sleep(150)
  }
  return false
}

/** @param {string} base @param {string} pathname @param {{headers?: Record<string,string>, redirect?: 'follow'|'manual'}} [opts] */
async function get(base, pathname, opts = {}) {
  const res = await fetch(base + pathname, { headers: opts.headers, redirect: opts.redirect })
  return { status: res.status, type: res.headers.get('content-type') || '', location: res.headers.get('location') || '', cookie: res.headers.get('set-cookie') || '', gate: res.headers.get('x-lcars-gate') || '', body: await res.text() }
}

try {
  // ── unauthenticated (loopback, no code): the static surface ────────────────
  const plain = startBridge()
  check('bridge listens', await waitUp(plain.base))
  if (!plain.base) throw new Error('bridge never came up')

  const health = await get(plain.base, '/__ui/health')
  check('GET /__ui/health is JSON ok', health.status === 200 && JSON.parse(health.body).ok === true)

  const index = await get(plain.base, '/')
  check('GET / serves HTML', index.status === 200 && index.body.includes('LCARS'))
  check('index injects bootstrap config', index.body.includes('__HERMES_UI__'))

  const app = await get(plain.base, '/js/app.js')
  check('GET /js/app.js serves module', app.status === 200 && app.body.includes('GatewayClient'))

  const demo = await get(plain.base, '/js/demo.js')
  check('GET /js/demo.js serves demo data', demo.status === 200 && demo.body.includes('DEMO'))

  const css = await get(plain.base, '/styles/lcars.css')
  check('GET /styles/lcars.css serves stylesheet', css.status === 200 && css.body.includes('--lcars-black'))

  const missing = await get(plain.base, '/does-not-exist')
  check('unknown path falls back to SPA', missing.status === 200 && missing.body.includes('LCARS'))

  // ── gated (access code): in-app login flow works without HTTP Basic ────────
  const CODE = 'test-code-9f3a'
  const gated = startBridge(['--access-code', CODE])
  check('gated bridge listens', await waitUp(gated.base))
  const g = gated.base

  const nav = await get(g, '/', { headers: { accept: 'text/html' }, redirect: 'manual' })
  check('unauthenticated navigation redirects to login', nav.status === 302 && nav.location === '/__ui/login', `status ${nav.status}`)

  const login = await get(g, '/__ui/login')
  check('GET /__ui/login serves the login page', login.status === 200 && login.body.includes('Access code'))

  const asset = await get(g, '/js/app.js')
  check('unauthenticated asset is a gated 401', asset.status === 401 && asset.gate === 'required')

  const sess = await get(g, '/__ui/session')
  check('GET /__ui/session reports gated + unauthenticated', sess.status === 200 && JSON.parse(sess.body).gate === true && JSON.parse(sess.body).authenticated === false)

  const bad = await fetch(g + '/__ui/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'wrong' }) })
  check('POST /__ui/auth rejects a wrong code', bad.status === 401)

  const good = await fetch(g + '/__ui/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: CODE }) })
  const cookie = (good.headers.get('set-cookie') || '').split(';')[0]
  check('POST /__ui/auth accepts the code and sets lcars_gate', good.status === 200 && cookie.startsWith('lcars_gate='))

  const authed = await get(g, '/', { headers: { cookie, accept: 'text/html' } })
  check('GET / with the gate cookie serves the console', authed.status === 200 && authed.body.includes('__HERMES_UI__'))
} catch (/** @type {any} */ err) {
  console.error('smoke error:', err.message)
  failures++
} finally {
  for (const c of children) c.kill('SIGKILL')
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall smoke checks passed')
process.exit(failures ? 1 : 0)
