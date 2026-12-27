#!/usr/bin/env node
/**
 * Smoke test: boots the bridge against an unreachable backend and verifies the
 * static surface responds. No Hermes install or network required. A second,
 * access-code-gated bridge exercises the in-app login flow (the iOS home-screen
 * web app cannot show the HTTP Basic prompt, so that flow must work on its own).
 */
import { spawn, execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import https from 'node:https'
import fs from 'node:fs'
import os from 'node:os'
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

/** Spawn a bridge with `--verbose`, capturing stdout so the request/gate trace can
 *  be asserted. @param {string[]} extra */
function startVerboseBridge(extra = []) {
  const port = 7319 + Math.floor(Math.random() * 1500)
  const base = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [path.join(root, 'server', 'bridge.mjs'), '--port', String(port), '--backend', 'http://127.0.0.1:9', '--verbose', ...extra], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv })
  let out = ''
  child.stdout?.on('data', (d) => { out += d })
  child.stderr?.on('data', (d) => { out += d })
  children.push(child)
  return { child, base, output: () => out }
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
  return { status: res.status, type: res.headers.get('content-type') || '', location: res.headers.get('location') || '', cookie: res.headers.get('set-cookie') || '', gate: res.headers.get('x-lcars-gate') || '', headers: res.headers, body: await res.text() }
}

/** POST JSON and read the JSON reply (status + parsed body). */
async function postJson(/** @type {string} */ base, /** @type {string} */ pathname, /** @type {unknown} */ payload) {
  const res = await fetch(base + pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
  /** @type {any} */
  let body = {}
  try { body = await res.json() } catch { /* non-JSON reply */ }
  return { status: res.status, body }
}

/** @type {string[]} */
const tmpDirs = []

/** Spawn a bridge that terminates TLS itself, with a throwaway self-signed cert in
 *  a temp dir — never the repo's `.certs/`, which the live instance may be using. */
function startTlsBridge() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcars-smoke-tls-'))
  const cert = path.join(dir, 'cert.pem')
  const key = path.join(dir, 'key.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert, '-days', '1', '-nodes', '-subj', '/CN=localhost'], { stdio: 'ignore' })
  const port = 5819 + Math.floor(Math.random() * 1500)
  const base = `https://127.0.0.1:${port}`
  const child = spawn(process.execPath, [path.join(root, 'server', 'bridge.mjs'), '--port', String(port), '--backend', 'http://127.0.0.1:9', '--tls-cert', cert, '--tls-key', key], { cwd: root, stdio: 'ignore', env: cleanEnv })
  children.push(child)
  tmpDirs.push(dir)
  return { child, base }
}

/** Spawn a bridge that lets the bridge mint its own certificate (`--tls`), keeping
 *  it in a temp cert dir so the generated SAN set can be inspected without
 *  touching the repo's `.certs/`. */
function startAutoTlsBridge() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcars-smoke-auto-'))
  const port = 5819 + Math.floor(Math.random() * 1500)
  const base = `https://127.0.0.1:${port}`
  const child = spawn(process.execPath, [path.join(root, 'server', 'bridge.mjs'), '--port', String(port), '--backend', 'http://127.0.0.1:9', '--tls'], { cwd: root, stdio: 'ignore', env: { ...cleanEnv, HERMES_UI_TLS_DIR: dir } })
  children.push(child)
  tmpDirs.push(dir)
  return { child, base, cert: path.join(dir, 'lcars-cert.pem') }
}

/** TLS GET that accepts the smoke bridge's self-signed certificate. @param {string} base @param {string} pathname */
function getTls(base, pathname) {
  return new Promise((/** @type {(v: any) => void} */ resolve, /** @type {(e: Error) => void} */ reject) => {
    https.get(base + pathname, { rejectUnauthorized: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body }))
    }).on('error', reject)
  })
}

/** @param {string} base */
async function waitUpTls(base) {
  for (let i = 0; i < 40; i++) {
    try { const r = await getTls(base, '/__ui/health'); if (r.status === 200) return true } catch { /* not up yet */ }
    await sleep(150)
  }
  return false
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

  // ── security headers on the document ──────────────────────────────────────
  const csp = index.headers.get('content-security-policy') || ''
  const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1] || ''
  check('document carries a nonce-based CSP', csp.includes("default-src 'self'") && nonce.length > 0)
  check('CSP nonce is stamped on the injected bootstrap script', nonce.length > 0 && index.body.includes(`nonce="${nonce}"`))
  check('document sets X-Content-Type-Options: nosniff', index.headers.get('x-content-type-options') === 'nosniff')
  check('document blocks cross-origin framing', index.headers.get('x-frame-options') === 'SAMEORIGIN' && csp.includes("frame-ancestors 'self'"))
  check('CSP admits blob frames for the PDF preview', csp.includes("frame-src 'self' blob:"))
  check('document sets Referrer-Policy', index.headers.get('referrer-policy') === 'no-referrer')
  check('document sets a Permissions-Policy', (index.headers.get('permissions-policy') || '').includes('microphone=(self)'))

  // ── HSTS: only over HTTPS, direct TLS or via a TLS-terminating proxy ───────
  const HSTS = 'max-age=31536000; includeSubDomains'
  check('plain-HTTP response carries no HSTS', !index.headers.has('strict-transport-security'))
  const viaProxy = await get(plain.base, '/', { headers: { 'x-forwarded-proto': 'https' } })
  check('X-Forwarded-Proto: https gets HSTS with includeSubDomains', viaProxy.headers.get('strict-transport-security') === HSTS, viaProxy.headers.get('strict-transport-security') || 'absent')
  const viaPlain = await get(plain.base, '/', { headers: { 'x-forwarded-proto': 'http' } })
  check('X-Forwarded-Proto: http gets no HSTS', !viaPlain.headers.has('strict-transport-security'))
  const viaList = await get(plain.base, '/', { headers: { 'x-forwarded-proto': 'HTTPS, http' } })
  check('first X-Forwarded-Proto value wins, case-insensitively', viaList.headers.get('strict-transport-security') === HSTS)

  const tls = startTlsBridge()
  check('TLS bridge listens', await waitUpTls(tls.base))
  const tlsIndex = await getTls(tls.base, '/')
  check('TLS response carries HSTS with includeSubDomains', tlsIndex.headers['strict-transport-security'] === HSTS, String(tlsIndex.headers['strict-transport-security'] || 'absent'))
  check('TLS response still carries the CSP', String(tlsIndex.headers['content-security-policy'] || '').includes("default-src 'self'"))
  check('TLS response is the console HTML', tlsIndex.status === 200 && tlsIndex.body.includes('LCARS'))

  // ── auto self-signed certificate: browsers need a SAN, not just a CN ────────
  const auto = startAutoTlsBridge()
  check('auto-TLS bridge listens', await waitUpTls(auto.base))
  const autoCert = new X509Certificate(fs.readFileSync(auto.cert))
  check('auto-generated certificate carries a subjectAltName', Boolean(autoCert.subjectAltName), autoCert.subjectAltName || 'none')
  check('auto-generated certificate covers localhost', Boolean(autoCert.checkHost('localhost')))
  check('auto-generated certificate covers both loopback IPs', Boolean(autoCert.checkIP('127.0.0.1')) && Boolean(autoCert.checkIP('::1')))
  const hostName = os.hostname()
  check('auto-generated certificate covers the host name', Boolean(autoCert.checkHost(hostName)), hostName)

  const app = await get(plain.base, '/js/app.js')
  check('GET /js/app.js serves module', app.status === 200 && app.body.includes('GatewayClient'))

  const demo = await get(plain.base, '/js/demo.js')
  check('GET /js/demo.js serves demo data', demo.status === 200 && demo.body.includes('DEMO'))

  const css = await get(plain.base, '/styles/lcars.css')
  check('GET /styles/lcars.css serves stylesheet', css.status === 200 && css.body.includes('--lcars-black'))
  check('stylesheet keeps no remote font import', !css.body.includes('fonts.googleapis.com'))

  // ── delivered-file references (the chip parser must survive real paths) ────
  // The parser is plain JS with no DOM dependency, so slice it out of the module
  // and exercise it: a delivery path with a space used to be cut in half, which
  // pointed the chip at a folder and left the raw `MEDIA:` line in the chat.
  {
    const src = fs.readFileSync(path.join(root, 'public', 'js', 'app.js'), 'utf8')
    const from = src.indexOf('const DELIVERED_FILE_RE')
    const to = src.indexOf('\nfunction fileIconForName')
    check('app.js exposes the delivery parser', from > 0 && to > from)
    const parser = /** @type {any} */ (new Function(
      src.slice(from, to) + '\nreturn { deliveredFiles, withoutDeliveryLines }',
    ))()
    const paths = (/** @type {string} */ t) => /** @type {{ path: string }[]} */(parser.deliveredFiles(t)).map((f) => f.path)
    const spacey = '/home/dirk/Obsidian/Vault/Work/2026-12-04 - LBS BC-Supplier/Report final.pdf'
    check('a delivery path with spaces stays whole', paths(`MEDIA:${spacey}`)[0] === spacey, paths(`MEDIA:${spacey}`)[0])
    check('a bold-wrapped delivery keeps no asterisks', paths(`**MEDIA:/tmp/a b/Report.pdf**`)[0] === '/tmp/a b/Report.pdf')
    check('prose after a path is not swallowed', paths('MEDIA:~/.hermes/x.png siehst du oben')[0] === '~/.hermes/x.png')
    check('a mid-sentence reference still yields its chip',
      paths('- **Telegramm:** MEDIA:~/.hermes/scratch/send.pdf')[0] === '~/.hermes/scratch/send.pdf')
    const shown = parser.withoutDeliveryLines('Bereit:\n\n- **Telegramm:** MEDIA:~/.hermes/scratch/send.pdf\n\nDanach weiter.')
    check('the raw reference leaves the display text only',
      !/MEDIA:/.test(shown) && shown.includes('- **Telegramm:**') && shown.endsWith('Danach weiter.'), JSON.stringify(shown))
    check('a bold-wrapped reference takes its asterisks with it',
      parser.withoutDeliveryLines('Fertig.\n\n**MEDIA:/tmp/a b/R.pdf**') === 'Fertig.', JSON.stringify(parser.withoutDeliveryLines('Fertig.\n\n**MEDIA:/tmp/a b/R.pdf**')))
    check('a prose mention of the token makes no chip', paths('die rohe `MEDIA:`-Zeile bleibt').length === 0)
    const demoText = 'Delivered files:\nMEDIA:library/reports/status-report.md\nMEDIA:library/flight-manual.pdf'
    check('one chip per delivery line', paths(demoText).length === 2 && paths(demoText)[1] === 'library/flight-manual.pdf')
    check('the delivery lines leave the displayed body', !/MEDIA:/.test(parser.withoutDeliveryLines(demoText)))
  }

  // ── GFM tables in a reply render as a REAL table, not pipes ────────────────
  {
    const { markdown } = await import('../public/js/util.js')
    const md = markdown('| Coin | Menge |\n| --- | ---: |\n| BTC | **1.234** |\n| ETH | 12 |')
    check('a pipe table becomes a <table>', md.includes('<div class="mdtable"><table>') && md.includes('<thead>') && md.includes('<tbody>'))
    check('header cells and body cells are th/td', md.includes('<th>Coin</th>') && /<td[^>]*><strong>1\.234<\/strong><\/td>/.test(md))
    check('inline markdown inside a cell still renders', md.includes('<strong>1.234</strong>'))
    check('a :--: alignment marker is honoured', md.includes('<th class="md-al--right">Menge</th>'))
    check('no raw pipe row survives into the body', !/^\|/m.test(md) && !md.includes('| --- |'))
    const num = markdown('| Coin | Wert |\n| --- | --- |\n| BTC | 92.400 |\n| ETH | 3.150 |')
    check('an all-numeric column is right-aligned by itself', num.includes('<th class="md-al--right">Wert</th>'))
    const single = markdown('Name | Wert\n--- | ---\nBTC | 92.400')
    check('a table without outer pipes is recognised too', single.includes('<td>BTC</td>') && single.includes('92.400'))
    const esc = markdown('| a |\n| --- |\n| x \\| y |')
    check('an escaped pipe stays in its cell', esc.includes('<td>x | y</td>'))
    const prose = markdown('kein | tabelle\nnur | text')
    check('two pipe lines without a delimiter row stay a paragraph', prose.includes('<p>') && !prose.includes('<table>'))
    const fenced = markdown('```\n| a | b |\n| --- | --- |\n| 1 | 2 |\n```')
    check('a table inside a code fence stays code', fenced.includes('<pre') && !fenced.includes('<table>'))
    const around = markdown('Ergebnis:\n| a | b |\n| --- | --- |\n| 1 | 2 |\nFazit.')
    check('a table sits between two paragraphs', around.includes('</p>') && around.includes('<div class="mdtable">') && around.endsWith('<p>Fazit.</p>'))
  }

  const fontsCss = await get(plain.base, '/styles/fonts.css')
  check('GET /styles/fonts.css serves local @font-face', fontsCss.status === 200 && fontsCss.body.includes('@font-face') && fontsCss.body.includes("'Antonio'"))
  const fontFile = (fontsCss.body.match(/url\((\.\.\/fonts\/[^)]+\.woff2)\)/) || [])[1]
  if (fontFile) {
    const f = await get(plain.base, '/' + fontFile.replace('../', ''))
    check('woff2 font is served with the right MIME', f.status === 200 && f.type.includes('font/woff2'), f.type)
  } else {
    check('fonts.css references a local woff2', false)
  }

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
  check('login page carries the CSP', (login.headers.get('content-security-policy') || '').includes("default-src 'self'"))

  const favicon = await get(g, '/favicon.svg')
  check('login page favicon is served without the gate', favicon.status === 200 && favicon.type.includes('image/svg+xml'), `status ${favicon.status}`)
  const touchIcon = await get(g, '/apple-touch-icon.png')
  check('login page apple-touch-icon is served without the gate', touchIcon.status === 200 && touchIcon.type.includes('image/png'), `status ${touchIcon.status}`)

  const asset = await get(g, '/js/app.js')
  check('unauthenticated asset is a gated 401', asset.status === 401 && asset.gate === 'required')
  check('gated 401 carries nosniff + frame protection', asset.headers.get('x-content-type-options') === 'nosniff' && asset.headers.get('x-frame-options') === 'SAMEORIGIN')

  const sess = await get(g, '/__ui/session')
  check('GET /__ui/session reports gated + unauthenticated', sess.status === 200 && JSON.parse(sess.body).gate === true && JSON.parse(sess.body).authenticated === false)

  const bad = await fetch(g + '/__ui/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'wrong' }) })
  check('POST /__ui/auth rejects a wrong code', bad.status === 401)

  const good = await fetch(g + '/__ui/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: CODE }) })
  const cookie = (good.headers.get('set-cookie') || '').split(';')[0]
  check('POST /__ui/auth accepts the code and sets lcars_gate', good.status === 200 && cookie.startsWith('lcars_gate='))

  const authed = await get(g, '/', { headers: { cookie, accept: 'text/html' } })
  check('GET / with the gate cookie serves the console', authed.status === 200 && authed.body.includes('__HERMES_UI__'))

  // ── showing a file in the HOST's file manager (POST /__ui/open) ────────────
  // The platform opener is replaced by a script that records its argv, so the
  // check drives the real spawn path without launching a file manager on the
  // machine running the tests.
  const openDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcars-smoke-open-'))
  tmpDirs.push(openDir)
  const argvFile = path.join(openDir, 'argv.txt')
  const fakeOpener = path.join(openDir, 'opener.sh')
  fs.writeFileSync(fakeOpener, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argvFile}'\n`, { mode: 0o755 })
  const openTarget = path.join(openDir, 'delivered.txt')
  fs.writeFileSync(openTarget, 'hello from the smoke test\n')
  /** What the platform opener must receive for that file. */
  const expectedArg = process.platform === 'darwin' ? openTarget
    : process.platform === 'win32' ? `/select,${openTarget}`
      : path.dirname(openTarget) // Linux: the containing folder (no select verb)
  const openBridge = startBridge(['--opener', fakeOpener])
  check('opener bridge listens', await waitUp(openBridge.base))

  const openIndex = await get(openBridge.base, '/')
  check('bootstrap advertises the host file manager', openIndex.body.includes('"fileOpen":true') && /"opener":"(Finder|Explorer|Files)"/.test(openIndex.body))

  const rel = await postJson(openBridge.base, '/__ui/open', { path: 'relative/path.txt' })
  check('POST /__ui/open refuses a relative path', rel.status === 400 && rel.body.error === 'invalid_path')
  const ctl = await postJson(openBridge.base, '/__ui/open', { path: `${openDir}/bad\npath.txt` })
  check('POST /__ui/open refuses a control character in the path', ctl.status === 400 && ctl.body.error === 'invalid_path')
  const nf = await postJson(openBridge.base, '/__ui/open', { path: path.join(openDir, 'missing.txt') })
  check('POST /__ui/open answers 404 for a missing file', nf.status === 404 && nf.body.error === 'not_found')

  const opened = await postJson(openBridge.base, '/__ui/open', { path: openTarget })
  await sleep(300)
  check('POST /__ui/open spawns the opener and reports ok', opened.status === 200 && opened.body.ok === true, `status ${opened.status}`)
  const argv = fs.existsSync(argvFile) ? fs.readFileSync(argvFile, 'utf8').trim() : ''
  check('the reveal command receives the platform-shaped path', argv.includes(expectedArg), argv.split('\n').join(' ') || 'nothing recorded')

  const offBridge = startBridge(['--no-file-open'])
  check('file-open-off bridge listens', await waitUp(offBridge.base))
  const offIndex = await get(offBridge.base, '/')
  check('a bridge with file opening off advertises it', offIndex.body.includes('"fileOpen":false'))
  const refused = await postJson(offBridge.base, '/__ui/open', { path: openTarget })
  check('--no-file-open refuses the endpoint', refused.status === 403 && refused.body.error === 'file_open_disabled')

  const gatedOpen = await fetch(g + '/__ui/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: openTarget }) })
  check('POST /__ui/open sits behind the access gate', gatedOpen.status === 401)

  // ── verbose tracing: the gate path is observable on stdout ─────────────────
  const vcode = 'trace-code-9f3a'
  const vb = startVerboseBridge(['--access-code', vcode])
  check('verbose bridge listens', await waitUp(vb.base))
  await get(vb.base, '/', { headers: { accept: 'text/html' }, redirect: 'manual' })
  await get(vb.base, '/js/app.js')
  await get(vb.base, '/__ui/login')
  await fetch(vb.base + '/__ui/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: vcode }) })
  await sleep(300)
  const vlog = vb.output()
  check('verbose traces a served asset with its status', vlog.includes('GET /js/app.js → 401'))
  check('verbose traces the login-page redirect decision', vlog.includes('unauthenticated navigation → 302 /__ui/login'))
  check('verbose traces a non-navigation as a 401, not the login page', vlog.includes('unauthenticated GET /js/app.js → 401'))
  check('verbose traces the login page being served', vlog.includes('serving the in-app login page'))
  check('verbose traces an accepted access code', vlog.includes('access code accepted'))
} catch (/** @type {any} */ err) {
  console.error('smoke error:', err.message)
  failures++
} finally {
  for (const c of children) c.kill('SIGKILL')
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall smoke checks passed')
process.exit(failures ? 1 : 0)
