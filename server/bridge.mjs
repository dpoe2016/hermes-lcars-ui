#!/usr/bin/env node
/**
 * Hermes LCARS bridge
 * -------------------
 * A dependency-free static server + gateway proxy for the LCARS interface.
 *
 * The browser talks to this process on one origin and never sees a credential.
 * The bridge holds the Hermes gateway session token and:
 *   - serves the static SPA from ../public
 *   - proxies REST under /api/* to the Hermes gateway (X-Hermes-Session-Token)
 *   - tunnels the /api/ws JSON-RPC WebSocket (appends ?token=)
 *
 * It speaks the gateway's native HTTP/WS API directly — it needs no Hermes
 * dashboard UI in the loop.
 *
 * Usage:
 *   node server/bridge.mjs [--port 4173] [--host 127.0.0.1]
 *                          [--backend http://127.0.0.1:9119]
 *                          [--token <gateway-session-token>]
 *                          [--access-code <code>]  # shared gate for non-loopback binds
 *                          [--spawn]   # start a headless `hermes serve` gateway if none is reachable
 *                          [--open]    # open the browser
 *                          [--tls]     # serve over HTTPS (auto self-signed cert)
 *                          [--tls-cert <path> --tls-key <path>]
 *
 * Env equivalents: HERMES_BACKEND_URL, HERMES_SESSION_TOKEN, HERMES_UI_PORT,
 * HERMES_UI_HOST, HERMES_UI_ACCESS_CODE, HERMES_UI_TLS, HERMES_UI_TLS_CERT,
 * HERMES_UI_TLS_KEY, HERMES_UI_TLS_DIR (where the auto self-signed cert is kept),
 * HERMES_UI_FILE_OPEN (0 = refuse to show files in the host's file manager; see
 * `--no-file-open`), HERMES_UI_OPENER.
 */

import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import tls from 'node:tls'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public')

// Cache-busting token for static assets. It changes on every restart so fresh
// code is fetched without requiring users to hard-refresh the browser.
const BUILD_TS = Date.now()

/**
 * Cache-bust stamp for asset URLs. Derived from the newest mtime under
 * `public/` (cached briefly) instead of the process start time: editing or
 * deploying a file then yields a NEW URL for it, so the browser fetches it
 * fresh even though the running bridge keeps serving `max-age=3600`, while
 * unchanged files keep their URL and stay cached.
 * @returns {number}
 */
let _stamp = 0
let _stampAt = 0
function assetStamp() {
  const now = Date.now()
  if (_stamp && now - _stampAt < 2000) return _stamp
  let newest = 0
  /** @param {string} dir */
  const walk = (dir) => {
    /** @type {import('fs').Dirent[]} */
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p); continue }
      try { const s = fs.statSync(p); if (s.mtimeMs > newest) newest = s.mtimeMs } catch { /* ignore */ }
    }
  }
  walk(PUBLIC_DIR)
  _stamp = Math.round(newest) || BUILD_TS
  _stampAt = now
  return _stamp
}

// ── args ────────────────────────────────────────────────────────────────────
/**
 * @typedef {Record<string, any> & { flags: Set<string> }} ParsedArgs
 * @param {string[]} argv
 * @returns {ParsedArgs}
 */
function parseArgs(argv) {
  /** @type {ParsedArgs} */
  const out = { flags: new Set() }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=')
      if (v !== undefined) out[k] = v
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i]
      else out.flags.add(k)
    }
  }
  return out
}
const args = parseArgs(process.argv.slice(2))
const has = (/** @type {string} */ k) => k in args || args.flags.has(k)

const PORT = Number(args.port || process.env.HERMES_UI_PORT || 4173)
const HOST = args.host || process.env.HERMES_UI_HOST || '127.0.0.1'
const BACKEND = (args.backend || process.env.HERMES_BACKEND_URL || 'http://127.0.0.1:9119').replace(/\/+$/, '')
let TOKEN = args.token || process.env.HERMES_SESSION_TOKEN || ''
const SPAWN = has('spawn') || process.env.HERMES_UI_SPAWN === '1'
const OPEN = has('open')
const DEV = has('dev')
// Per-request and access-gate diagnostics. Off by default so a normal run stays
// quiet; `--verbose` / HERMES_UI_VERBOSE=1 traces every request and why the gate
// admitted or refused it (the usual reason a login page "does not appear").
const VERBOSE = has('verbose') || process.env.HERMES_UI_VERBOSE === '1'

// Serving a file reference to the HOST's own file manager. A browser page cannot
// reach the Finder/Explorer of the machine it is viewed on, so "open this file in
// the file manager" is answered by the bridge running the platform opener on the
// machine the bridge runs on (POST /__ui/open). On by default; a deployment that
// must not launch anything can turn it off with `--no-file-open` /
// HERMES_UI_FILE_OPEN=0. `--opener`/HERMES_UI_OPENER replaces the command while
// keeping the platform's argument shape (used by the smoke test).
const FILE_OPEN = !has('no-file-open') && process.env.HERMES_UI_FILE_OPEN !== '0'
const OPENER = args.opener || process.env.HERMES_UI_OPENER || ''

// TLS options (needed for microphone / voice input on non-loopback origins).
// Supplying a certificate/key IS a request for TLS: the documented
// `--tls-cert cert.pem --tls-key key.pem` form (no `--tls` flag) silently served
// plain HTTP before.
const TLS_CERT = args['tls-cert'] || process.env.HERMES_UI_TLS_CERT
const TLS_KEY = args['tls-key'] || process.env.HERMES_UI_TLS_KEY
const TLS_ENABLED = has('tls') || process.env.HERMES_UI_TLS === '1' || Boolean(TLS_CERT || TLS_KEY)
const CERT_DIR = process.env.HERMES_UI_TLS_DIR
  ? path.resolve(process.env.HERMES_UI_TLS_DIR)
  : path.resolve(__dirname, '..', '.certs')
const DEFAULT_CERT = path.join(CERT_DIR, 'lcars-cert.pem')
const DEFAULT_KEY = path.join(CERT_DIR, 'lcars-key.pem')
const DEFAULT_CN = 'lcars'

/**
 * Subject alternative names for the auto-generated certificate. Current browsers
 * ignore a CN and reject a certificate whose SAN does not cover the origin they
 * typed (`ERR_CERT_COMMON_NAME_INVALID`), so a CN-only cert made a LAN bind
 * (`--host 0.0.0.0 --tls`) look unreachable. Cover loopback, the host's own names
 * and every local address, so the certificate validates whichever origin is used.
 * @returns {{ names: string[], ips: string[] }}
 */
function tlsAltNames() {
  /** @type {Set<string>} */
  const names = new Set(['localhost', DEFAULT_CN])
  /** @type {Set<string>} */
  const ips = new Set(['127.0.0.1', '::1'])
  const host = os.hostname()
  if (host) {
    names.add(host)
    if (!host.includes('.')) names.add(`${host}.local`)
  }
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const net of iface || []) {
      if (!net.address || net.internal) continue
      // Link-local IPv6 arrives zone-qualified (`fe80::1%eth0`); the zone id is
      // not part of the address and openssl rejects it in an IP SAN.
      ips.add(net.address.split('%')[0])
    }
  }
  return { names: [...names], ips: [...ips] }
}

/** @param {{ names: string[], ips: string[] }} alt */
function tlsSan(alt) {
  return [...alt.names.map((name) => `DNS:${name}`), ...alt.ips.map((ip) => `IP:${ip}`)].join(',')
}

/**
 * Whether a certificate on disk already covers every required name and address,
 * so a restart reuses it (and the browser keeps trusting it) instead of minting a
 * fresh one. Certificates predating this check carry no SAN at all and fail.
 * @param {string} certPath
 * @param {{ names: string[], ips: string[] }} alt
 */
function certCoversAlt(certPath, alt) {
  try {
    const cert = new crypto.X509Certificate(fs.readFileSync(certPath))
    return (
      alt.names.every((name) => Boolean(cert.checkHost(name))) &&
      alt.ips.every((ip) => Boolean(cert.checkIP(ip)))
    )
  } catch {
    return false
  }
}

function ensureTls() {
  if (!TLS_ENABLED) return null
  if (TLS_CERT && TLS_KEY) {
    try {
      return { cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }
    } catch (/** @type {any} */ e) {
      log(C.red(`cannot read TLS certificate: ${e.message}`))
      return null
    }
  }
  const alt = tlsAltNames()
  try {
    fs.mkdirSync(CERT_DIR, { recursive: true })
    // Reuse a certificate that still covers the current set; a changed address
    // (new DHCP lease, extra interface) mints a fresh one.
    if (!certCoversAlt(DEFAULT_CERT, alt)) {
      const base = `openssl req -x509 -newkey rsa:2048 -keyout "${DEFAULT_KEY}" -out "${DEFAULT_CERT}" -days 365 -nodes -subj "/CN=${DEFAULT_CN}"`
      try {
        execSync(`${base} -addext "subjectAltName=${tlsSan(alt)}"`, { stdio: 'ignore' })
      } catch {
        // openssl < 1.1.1 has no -addext: fall back to the CN-only certificate
        // (browsers warn) rather than refusing to serve TLS at all.
        execSync(base, { stdio: 'ignore' })
      }
    }
    return { cert: fs.readFileSync(DEFAULT_CERT), key: fs.readFileSync(DEFAULT_KEY) }
  } catch (/** @type {any} */ e) {
    log(C.red(`cannot generate self-signed certificate: ${e.message}`))
    log(C.dim('  install openssl or provide --tls-cert / --tls-key'))
    return null
  }
}

// ── access gate ─────────────────────────────────────────────────────────────
// The bridge holds the backend credential, so anyone who can reach its port can
// drive the agent. Binding to anything but loopback therefore requires a shared
// access code: HTTP Basic on the first request (the browser prompts, then caches
// the credential) plus an HttpOnly cookie that the same-origin WebSocket upgrade
// carries automatically. If a non-loopback bind has no code, one is generated.
const LOOPBACK_BIND = ['127.0.0.1', '::1', 'localhost'].includes(HOST)
let ACCESS_CODE = args['access-code'] || process.env.HERMES_UI_ACCESS_CODE || ''
const ACCESS_GENERATED = !ACCESS_CODE && !LOOPBACK_BIND
if (ACCESS_GENERATED) ACCESS_CODE = crypto.randomBytes(9).toString('base64url')
const COOKIE_NAME = 'lcars_gate'
const COOKIE_VALUE = ACCESS_CODE
  ? crypto.createHmac('sha256', crypto.randomBytes(32)).update(ACCESS_CODE).digest('base64url')
  : ''

/**
 * @param {string | Buffer} a
 * @param {string | Buffer} b
 */
function safeEqual(a, b) {
  const ab = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  return ab.length > 0 && ab.length === bb.length && crypto.timingSafeEqual(ab, bb)
}

/**
 * @param {string | string[] | undefined} header
 * @returns {Record<string, string>}
 */
function parseCookies(header) {
  /** @type {Record<string, string>} */
  const out = {}
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

/**
 * @param {http.IncomingMessage} req
 */
function authOk(req) {
  if (!ACCESS_CODE) return true
  const cookie = parseCookies(req.headers.cookie)[COOKIE_NAME]
  if (safeEqual(cookie, COOKIE_VALUE)) { debug(`gate: ${clientIp(req)} admitted via ${COOKIE_NAME} cookie`); return true }
  const header = req.headers.authorization || ''
  if (header.toLowerCase().startsWith('basic ')) {
    let decoded = ''
    try { decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8') } catch { debug(`gate: ${clientIp(req)} sent an undecodable Authorization header`); return false }
    const ok = safeEqual(decoded.slice(decoded.indexOf(':') + 1), ACCESS_CODE)
    debug(`gate: ${clientIp(req)} HTTP Basic ${ok ? 'accepted' : 'rejected'}`)
    return ok
  }
  debug(`gate: ${clientIp(req)} refused (cookie ${cookie ? 'present but invalid' : 'absent'}, authorization ${header ? 'present' : 'absent'})`)
  return false
}
const UNAUTHORIZED = { 'www-authenticate': 'Basic realm="LCARS Operator Console", charset="UTF-8"', 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-lcars-gate': 'required' }

// The HTTP Basic prompt is unavailable inside an installed iOS home-screen web
// app (no browser chrome, no dialog), so a 401 there is a dead end: the page
// cannot load and the code cannot be re-entered. Every unauthenticated browser
// navigation is therefore answered with the in-app login page instead, and the
// page's own form posts the code to /__ui/auth — that path works everywhere.
/**
 * @param {http.IncomingMessage} req
 * @returns {boolean}
 */
function wantsHtml(req) {
  return req.method === 'GET' && String(req.headers.accept || '').includes('text/html')
}

/**
 * What the host's file manager is called there — the label the console shows on
 * its "open in …" control. @returns {string}
 */
function hostOpenerName() {
  return process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'Files'
}

/**
 * The platform command that SHOWS a file in the host's file manager (with the
 * file selected where the platform has such a verb), or opens the containing
 * folder. Arguments are passed as an argv array to `spawn`, never through a
 * shell, so a path with shell metacharacters cannot become a command.
 * @param {string} target absolute path that exists
 * @param {boolean} isDirectory
 * @returns {{ cmd: string, args: string[] }}
 */
function revealCommand(target, isDirectory) {
  if (process.platform === 'darwin') return { cmd: 'open', args: ['-R', target] }
  if (process.platform === 'win32') return { cmd: 'explorer', args: [`/select,${target}`] }
  // Linux desktops have no "select this file" verb; the file manager is handed
  // the file itself (a file manager opens the containing folder with it
  // selected) or the directory when the path already is one.
  return { cmd: 'xdg-open', args: [isDirectory ? target : path.dirname(target)] }
}

/**
 * Show a file in the HOST's file manager: `POST /__ui/open` with `{"path": …}`.
 * Sits behind the same access gate as every other request, and answers JSON.
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
async function handleOpen(req, res) {
  /**
   * @param {number} code
   * @param {Record<string, unknown>} body
   */
  const json = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify(body))
  }
  if (!FILE_OPEN) return json(403, { error: 'file_open_disabled', detail: 'file opening is disabled on this bridge' })
  /** @type {{ path?: unknown }} */
  let body = {}
  try { body = JSON.parse(await readBody(req) || '{}') } catch { body = {} }
  const target = typeof body.path === 'string' ? body.path.trim() : ''
  // The path is handed to a spawned process: require an absolute, control-free
  // path that exists, so the endpoint can never be aimed at a flag or a glob.
  if (!target || target.length > 4096 || /[\u0000-\u001f]/.test(target) || !path.isAbsolute(target)) {
    return json(400, { error: 'invalid_path', detail: 'an absolute filesystem path is required' })
  }
  /** @type {boolean} */
  let isDirectory
  try { isDirectory = fs.statSync(target).isDirectory() } catch { return json(404, { error: 'not_found', detail: target }) }
  const { cmd, args } = revealCommand(target, isDirectory)
  const binary = OPENER || cmd
  try {
    const child = spawn(binary, args, { stdio: 'ignore', detached: true })
    await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('spawn', resolve)
    })
    child.unref()
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    log(C.red(`cannot show ${target} in ${binary}: `) + detail)
    return json(502, { error: 'open_failed', detail })
  }
  debug(`open: ${hostOpenerName()} ← ${binary} ${args.join(' ')}`)
  json(200, { ok: true, opener: hostOpenerName(), target })
}

/**
 * @param {http.IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (chunk) => { data += chunk; if (data.length > 8192) req.destroy() })
    req.on('end', () => resolve(data))
    req.on('error', () => resolve(''))
  })
}

/**
 * @param {http.ServerResponse} res
 * @param {string} nonce
 */
function serveLogin(res, nonce) {
  fs.readFile(path.join(PUBLIC_DIR, 'login.html'), (err, html) => {
    if (err) {
      log(C.red(`cannot read login page: ${err.message}`))
      res.writeHead(401, UNAUTHORIZED).end('Access code required\n')
      return
    }
    debug(`gate: serving the in-app login page (gate ${ACCESS_CODE ? 'active' : 'inactive'})`)
    // `x-lcars-login` tells sw.js to keep this out of the offline shell cache.
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store', 'x-lcars-login': '1' }).end(withNonce(html.toString(), nonce))
  })
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
async function handleLogin(req, res) {
  const raw = await readBody(req)
  let code = ''
  if (String(req.headers['content-type'] || '').includes('application/json')) {
    try { code = String(JSON.parse(raw).code || '') } catch { /* malformed body */ }
  } else {
    code = new URLSearchParams(raw).get('code') || ''
  }
  if (ACCESS_CODE && safeEqual(code, ACCESS_CODE)) {
    log(`access code accepted from ${C.dim(clientIp(req))}`)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': `${COOKIE_NAME}=${COOKIE_VALUE}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`,
    }).end(JSON.stringify({ ok: true }))
    return
  }
  debug(`gate: rejected access code from ${clientIp(req)}`)
  res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    .end(JSON.stringify({ ok: false, error: 'Invalid access code' }))
}

/** @type {URL} */
let backendUrl
let backendIsTls = false
let backendPort = 0
let backendHost = ''
let backendOrigin = ''

/**
 * @param {string} urlStr
 */
function configureBackend(urlStr) {
  backendUrl = new URL(urlStr)
  backendIsTls = backendUrl.protocol === 'https:'
  backendPort = Number(backendUrl.port || (backendIsTls ? 443 : 80))
  backendHost = backendUrl.hostname
  backendOrigin = `${backendUrl.protocol}//${backendUrl.host}`
}
configureBackend(BACKEND)

// ── logging ─────────────────────────────────────────────────────────────────
const C = {
  amber: (/** @type {string} */ s) => `\x1b[38;5;214m${s}\x1b[0m`,
  dim: (/** @type {string} */ s) => `\x1b[2m${s}\x1b[0m`,
  red: (/** @type {string} */ s) => `\x1b[31m${s}\x1b[0m`,
  green: (/** @type {string} */ s) => `\x1b[32m${s}\x1b[0m`,
}
const log = (/** @type {any[]} */ ...a) => console.log(C.amber('◤ LCARS'), ...a)
/** Verbose-only trace. Enable with `--verbose` (HERMES_UI_VERBOSE=1). */
const debug = (/** @type {any[]} */ ...a) => { if (VERBOSE) console.log(C.amber('◤ LCARS'), C.dim('debug'), ...a) }
/**
 * Client address for a request, for logging. Prefers the reverse proxy's
 * `X-Forwarded-For` (left-most entry) and falls back to the socket address.
 * @param {http.IncomingMessage} req
 * @returns {string}
 */
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for']
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim()
  return first || (req.socket && req.socket.remoteAddress) || 'unknown'
}

// ── managed backend (--spawn) ───────────────────────────────────────────────
/** @type {import('node:child_process').ChildProcess | null} */
let child = null
function spawnBackend() {
  if (!TOKEN) TOKEN = crypto.randomBytes(24).toString('base64url')
  const bPort = backendUrl.port || '9119'
  // `hermes serve` is the gateway's headless backend (the same JSON-RPC/WS
  // surface the dashboard mounts, minus its browser UI and asset build). No
  // dashboard process sits between the bridge and the agent.
  log(`starting Hermes gateway on ${C.dim(`127.0.0.1:${bPort}`)}`)
  child = spawn(
    'hermes',
    ['serve', '--no-open', '--port', String(bPort)],
    { env: { ...process.env, HERMES_DASHBOARD_SESSION_TOKEN: TOKEN }, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  child.stdout?.on('data', (d) => process.stdout.write(C.dim('[hermes] ') + d))
  child.stderr?.on('data', (d) => process.stderr.write(C.dim('[hermes] ') + d))
  child.on('exit', (code) => {
    log(C.red(`backend exited (${code}); shutting down`))
    shutdown(1)
  })
}

function backendReachable() {
  return new Promise((resolve) => {
    const req = (backendIsTls ? https : http).request(
      { host: backendHost, port: backendPort, path: '/api/status', method: 'GET', timeout: 1500 },
      (res) => { res.resume(); resolve((res.statusCode || 999) < 500) },
    )
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.end()
  })
}

// Probe /api/status to learn whether a gateway is there and whether it is
// auth-gated (a non-loopback bind installs the sign-in gate, which refuses the
// bridge's session token on the WebSocket upgrade).
function probeBackend() {
  return new Promise((resolve) => {
    const req = (backendIsTls ? https : http).request(
      { host: backendHost, port: backendPort, path: '/api/status', method: 'GET', timeout: 1500 },
      (res) => {
        let body = ''
        res.on('data', (d) => { body += d })
        res.on('end', () => {
          let status = null
          try { status = JSON.parse(body) } catch {}
          resolve({ reachable: (res.statusCode || 999) < 500, authRequired: Boolean(status && status.auth_required) })
        })
      },
    )
    req.on('error', () => resolve({ reachable: false, authRequired: false }))
    req.on('timeout', () => { req.destroy(); resolve({ reachable: false, authRequired: false }) })
    req.end()
  })
}

// Attaching to an already-running gateway with no --token: an ungated headless
// `hermes serve` publishes its token on `GET /` (the same handshake Hermes
// Desktop uses for its /api/ws credential). Read it there so the bridge needs no
// hand-fed secret; a gated backend withholds it and the caller keeps its notice.
function discoverToken() {
  return new Promise((resolve) => {
    const req = (backendIsTls ? https : http).request(
      { host: backendHost, port: backendPort, path: '/', method: 'GET', timeout: 1500 },
      (res) => {
        if ((res.statusCode || 0) >= 400) { res.resume(); return resolve('') }
        let body = ''
        res.on('data', (d) => {
          body += d
          if (body.length > 64 * 1024) { req.destroy(); resolve('') }
        })
        res.on('end', () => {
          const m = body.match(/__HERMES_SESSION_TOKEN__\s*=\s*"([^"]+)"/)
          resolve(m ? m[1] : '')
        })
      },
    )
    req.on('error', () => resolve(''))
    req.on('timeout', () => { req.destroy(); resolve('') })
    req.end()
  })
}

/**
 * @param {number} port
 */
function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(port, '127.0.0.1')
  })
}

/**
 * @param {number} start
 */
async function findFreePort(start) {
  for (let p = start; p < start + 50; p++) if (await portFree(p)) return p
  return start
}

/**
 * @param {number} [deadlineMs]
 */
async function waitForBackend(deadlineMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < deadlineMs) {
    if (await backendReachable()) return true
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}

// ── static files ────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

// ── security headers ────────────────────────────────────────────────────────
// Every response the bridge emits carries a hardening header set. The CSP is
// nonce-based for scripts — the only inline scripts are the injected bootstrap
// config (`injectBootstrap`) and the login page, both nonced per response.
// Styles keep `'unsafe-inline'` because the SPA sets style *attributes* from JS
// (`el.setAttribute('style', …)` in util.js `h`), which a nonce cannot cover. The
// page only ever talks to its own origin, so `connect-src 'self'` covers REST
// (`/api/*`) and the WebSocket (`/api/ws`).
const PERMISSIONS_POLICY = 'camera=(), geolocation=(), microphone=(self), clipboard-write=(self)'

/**
 * @param {string} nonce
 * @returns {string}
 */
function contentSecurityPolicy(nonce) {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    // The managed-file preview renders PDFs in an <iframe> loaded from a
    // blob: object URL (the bytes come back base64 in `data_url`), so frames
    // must admit blob: — `default-src 'self'` alone blocks it. <object>/<embed>
    // stay off (object-src 'none'); only same-origin and blob: frames load.
    "frame-src 'self' blob:",
    "frame-ancestors 'self'",
    "form-action 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "media-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join('; ')
}

/**
 * HSTS. Sent only to clients that reached us over HTTPS: browsers ignore the
 * header on plain-HTTP responses, and pinning a self-signed LAN host that is
 * also reachable over HTTP could lock the console out.
 */
const HSTS_VALUE = 'max-age=31536000; includeSubDomains'

/**
 * Whether this request arrived (and is answered) over HTTPS — either the bridge
 * terminates TLS itself (`--tls`), or a TLS-terminating reverse proxy in front
 * forwarded the request (`X-Forwarded-Proto: https`). Without the proxy case the
 * header silently disappears behind nginx/Caddy, which is exactly what a
 * "missing HSTS" scan reports.
 *
 * Trusting the header is safe here: a client spoofing it on a plain-HTTP
 * request only ever gets an HSTS header back on a response the browser would
 * ignore anyway.
 * @param {http.IncomingMessage} req
 * @returns {boolean}
 */
function isSecureRequest(req) {
  if (TLS_ENABLED) return true
  const raw = req.headers['x-forwarded-proto']
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.split(',')[0].trim().toLowerCase() === 'https'
}

/**
 * Apply the baseline hardening headers to a response and return the per-response
 * CSP nonce (HTML callers stamp it onto inline <script> tags via `withNonce`).
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @returns {string}
 */
function applySecurityHeaders(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64')
  res.setHeader('Content-Security-Policy', contentSecurityPolicy(nonce))
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY)
  if (isSecureRequest(req)) res.setHeader('Strict-Transport-Security', HSTS_VALUE)
  return nonce
}

/**
 * Stamp the response nonce onto every inline <script> tag, so the CSP's
 * `script-src 'nonce-…'` admits the injected bootstrap and login script.
 * External `<script src>` needs no nonce (`'self'` covers it) but a stray one is
 * harmless.
 * @param {string} html
 * @param {string} nonce
 * @returns {string}
 */
function withNonce(html, nonce) {
  return html.replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`)
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {string} nonce
 */
function serveStatic(req, res, nonce) {
  let urlPath = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname)
  if (urlPath === '/') urlPath = '/index.html'
  const filePath = path.join(PUBLIC_DIR, path.normalize(urlPath))
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden')
    return
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
        if (e2) { res.writeHead(404).end('Not found'); return }
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }).end(withNonce(injectBootstrap(html), nonce))
      })
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    /** @type {Record<string, string>} */
    const headers = { 'content-type': MIME[/** @type {keyof typeof MIME} */(ext)] || 'application/octet-stream' }
    if (DEV || ext === '.html') headers['cache-control'] = 'no-store'
    else headers['cache-control'] = 'public, max-age=3600'
    const body = ext === '.html'
      ? withNonce(injectBootstrap(data), nonce)
      : (ext === '.js' || ext === '.mjs')
        ? data.toString().replace(/(from\s+|import\s+)['"](\.[^'"]+)['"]/g, `$1'$2?v=${assetStamp()}'`)
        : data
    res.writeHead(200, headers).end(body)
  })
}

/**
 * @param {Buffer} html
 */
function injectBootstrap(html) {
  // `fileOpen`/`opener` tell the console whether this bridge can show a file in
  // the host's file manager and what it is called there; a bridge that predates
  // the endpoint leaves them out, so the control stays hidden instead of
  // failing on click.
  const cfg = JSON.stringify({ backend: backendOrigin, managed: Boolean(child), fileOpen: FILE_OPEN, opener: hostOpenerName() })
  return html
    .toString()
    // Cache-bust local href/src (relative or root-absolute); skip external/data/anchors.
    .replace(/\b(href|src)=(['"])(?!https?:|\/\/|data:|#|[a-z][a-z0-9+.-]*:)([^'"]+)\2/gi,
      (m, attr, q, p) => `${attr}=${q}${p}?v=${assetStamp()}${q}`)
    .replace('</head>', `<script>window.__HERMES_UI__=${cfg};</script>\n</head>`)
}

// ── REST proxy ──────────────────────────────────────────────────────────────
/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
function proxyRest(req, res) {
  const target = new URL(req.url || '/', backendOrigin)
  /** @type {Record<string, string | string[] | undefined>} */
  const headers = { ...req.headers }
  delete headers.host
  headers.host = backendUrl.host
  if (req.headers.origin) headers.origin = backendOrigin
  headers['x-forwarded-host'] = backendUrl.host
  if (TOKEN) headers['x-hermes-session-token'] = TOKEN

  const proxyReq = (backendIsTls ? https : http).request(
    { host: backendHost, port: backendPort, path: target.pathname + target.search, method: req.method, headers },
    (proxyRes) => {
      /** @type {Record<string, string | string[] | undefined>} */
      const outHeaders = { ...proxyRes.headers }
      delete outHeaders['content-security-policy']
      res.writeHead(proxyRes.statusCode || 502, outHeaders)
      proxyRes.pipe(res)
    },
  )
  proxyReq.on('error', (err) => {
    log(C.red(`proxy error ${req.method} ${req.url}: `) + String(err && err.message))
    if (res.headersSent) { res.destroy(); return }
    res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'bad_gateway', detail: String(err) }))
  })
  req.pipe(proxyReq)
}

// ── WebSocket tunnel ────────────────────────────────────────────────────────
/**
 * @param {http.IncomingMessage} req
 * @param {import('node:stream').Duplex} clientSocket
 * @param {Buffer} head
 */
function proxyUpgrade(req, clientSocket, head) {
  // Append the session token so the backend's loopback upgrade gate admits us.
  const u = new URL(req.url || '/', backendOrigin)
  if (TOKEN) u.searchParams.set('token', TOKEN)
  const wirePath = u.pathname + '?' + u.searchParams.toString()

  // Rewrite Host/Origin to the backend's own authority: the backend's DNS-rebinding
  // guard requires the Origin authority to match the dialed Host.
  /** @type {Record<string, string | string[] | undefined>} */
  const headers = { ...req.headers }
  headers.host = backendUrl.host
  if (req.headers.origin) headers.origin = backendOrigin

  const headerLines = [`${req.method} ${wirePath} HTTP/1.1`]
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined) continue
    if (Array.isArray(v)) v.forEach((vv) => headerLines.push(`${k}: ${vv}`))
    else headerLines.push(`${k}: ${v}`)
  }
  const raw = Buffer.from(headerLines.join('\r\n') + '\r\n\r\n')

  const onConnect = () => {
    netSock.write(raw)
    if (head && head.length) netSock.write(head)
    netSock.pipe(clientSocket)
    clientSocket.pipe(netSock)
  }
  const netSock = backendIsTls
    ? tls.connect({ host: backendHost, port: backendPort, servername: backendHost }, onConnect)
    : net.connect({ host: backendHost, port: backendPort }, onConnect)
  const bail = (/** @type {Error} */ err) => {
    log(C.red('ws tunnel error: ') + String(err && err.message))
    try { clientSocket.destroy() } catch {}
    try { netSock.destroy() } catch {}
  }
  netSock.on('error', bail)
  clientSocket.on('error', bail)
  clientSocket.on('close', () => netSock.destroy())
}

// ── server ──────────────────────────────────────────────────────────────────
/** @type {http.Server | https.Server | null} */
let server = null

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
function handleRequest(req, res) {
  const started = Date.now()
  const nonce = applySecurityHeaders(req, res)
  // Trace every response (status + duration) when verbose. `res.statusCode` is
  // set by whichever handler calls `writeHead`, so the finish line has the final
  // status without wrapping the method.
  if (VERBOSE) {
    res.on('finish', () => debug(`${req.method} ${req.url} → ${res.statusCode} ${Date.now() - started}ms`))
  }
  if (req.url === '/__ui/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ok: true, backend: backendOrigin, managed: Boolean(child) }))
    return
  }
  // Gate handling that must stay reachable without the code: the login page and
  // its submit endpoint, plus a session probe the app polls to notice expiry.
  if (req.url === '/__ui/login') return serveLogin(res, nonce)
  if (req.url === '/__ui/session') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify({ ok: true, gate: Boolean(ACCESS_CODE), authenticated: authOk(req) }))
    return
  }
  if (req.method === 'POST' && req.url === '/__ui/auth') return void handleLogin(req, res)
  // The login page is served before authentication, so its own icon assets must
  // clear the gate too — otherwise the browser gets a 401 and shows no icon.
  // These files are public and non-sensitive.
  const PUBLIC_ASSETS = [
    '/favicon.svg', '/favicon.ico', '/apple-touch-icon.png',
    '/manifest.webmanifest', '/sw.js',
    '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png',
  ]
  if (req.method === 'GET' && PUBLIC_ASSETS.includes(req.url ?? '')) {
    return serveStatic(req, res, nonce)
  }
  if (!authOk(req)) {
    // Browsers get the in-app login page (they cannot show the Basic prompt in
    // an installed iOS web app); API/asset/WS clients still get a Basic 401.
    if (wantsHtml(req)) {
      debug(`gate: ${clientIp(req)} unauthenticated navigation → 302 /__ui/login`)
      res.writeHead(302, { location: '/__ui/login', 'cache-control': 'no-store' }).end()
      return
    }
    // Not a browser navigation: the client gets a Basic 401 instead of the login
    // page. Logged loudly because this is the usual reason "the login page does
    // not appear" — e.g. an XHR/fetch, a non-GET, or a client that omits
    // `Accept: text/html`.
    debug(`gate: ${clientIp(req)} unauthenticated ${req.method} ${req.url} → 401 (accept: ${req.headers.accept || '-'}; use a browser navigation for the login page)`)
    res.writeHead(401, UNAUTHORIZED).end('Access code required\n')
    return
  }
  if (ACCESS_CODE) {
    res.setHeader('set-cookie', `${COOKIE_NAME}=${COOKIE_VALUE}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`)
  }
  // Show a file in the host's file manager (behind the gate, like everything else).
  if (req.method === 'POST' && req.url === '/__ui/open') return void handleOpen(req, res)
  // Proxied responses are backend subresources (JSON, assets, plugin files) —
  // they keep the baseline headers but not the document CSP, which belongs to
  // the bridge-served HTML and could break a plugin that ships its own inline
  // scripts as a document.
  if (req.url?.startsWith('/api/') || req.url === '/api') { res.removeHeader('Content-Security-Policy'); return proxyRest(req, res) }
  if (req.url?.startsWith('/assets/') || req.url?.startsWith('/dashboard-plugins/')) { res.removeHeader('Content-Security-Policy'); return proxyRest(req, res) }
  serveStatic(req, res, nonce)
}

/**
 * @param {http.IncomingMessage} req
 * @param {import('node:stream').Duplex} socket
 * @param {Buffer} head
 */
function handleUpgrade(req, socket, head) {
  if (!authOk(req)) {
    debug(`gate: ${clientIp(req)} rejected WebSocket upgrade ${req.url} → 401`)
    socket.write('HTTP/1.1 401 Unauthorized\r\n'
      + 'www-authenticate: Basic realm="LCARS Operator Console", charset="UTF-8"\r\n'
      + 'Connection: close\r\nContent-Length: 0\r\n\r\n')
    socket.destroy()
    return
  }
  if (req.url?.startsWith('/api/') || req.url?.startsWith('/assets/')) proxyUpgrade(req, socket, head)
  else socket.destroy()
}

/**
 * @param {number} [code]
 */
function shutdown(code = 0) {
  try { server?.close() } catch {}
  if (child) { try { child.kill('SIGTERM') } catch {} }
  process.exit(code)
}
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

async function main() {
  if (SPAWN) {
    const probe = await probeBackend()
    if (probe.reachable && !probe.authRequired) {
      log(`backend already running at ${C.dim(backendOrigin)}`)
    } else {
      if (probe.authRequired) {
        log(C.dim(`existing backend at ${backendOrigin} is auth-gated; launching a dedicated loopback instance`))
      }
      const free = await findFreePort(backendPort)
      if (free !== backendPort) {
        log(C.dim(`port ${backendPort} is busy; using ${free}`))
        configureBackend(`http://127.0.0.1:${free}`)
      }
      spawnBackend()
    }
  } else if (!TOKEN) {
    const probe = await probeBackend()
    if (probe.reachable && probe.authRequired) {
      log(C.red(`backend at ${backendOrigin} is auth-gated; the bridge cannot attach without a credential`))
      log(C.dim('  run with --spawn to launch a headless loopback gateway, or pass --token'))
    } else if (probe.reachable) {
      const discovered = await discoverToken()
      if (discovered) {
        TOKEN = discovered
        log(C.dim('using the session token the gateway publishes for local clients'))
      }
    }
  }
  const ok = await waitForBackend(SPAWN ? 45000 : 2500)
  if (!ok) {
    log(C.red(`no Hermes gateway reachable at ${backendOrigin}`))
    log(C.dim('  start one with:  hermes serve --no-open --port 9119'))
    log(C.dim('  or run:          npm run spawn'))
  } else {
    log(`backend ${C.green('online')} ${C.dim(backendOrigin)}${TOKEN ? '' : C.dim(' (no token configured)')}`)
  }
  // A wildcard IPv4 bind (`0.0.0.0`) is widened to the IPv6 wildcard so the
  // listener is dual-stack: hosts whose name resolves to an IPv6 address (a
  // common LAN/Tailscale case) can reach it too. Falls back to IPv4-only when
  // the host has no IPv6 stack.
  const tlsCreds = ensureTls()
  server = tlsCreds ? https.createServer(tlsCreds, handleRequest) : http.createServer(handleRequest)
  server.on('upgrade', handleUpgrade)
  const scheme = tlsCreds ? 'https' : 'http'

  const wildcard = HOST === '0.0.0.0'
  const onListening = () => {
    const shown = wildcard || HOST === '::' ? '<this-host>' : HOST
    log(`LCARS interface at ${C.amber(`${scheme}://${shown}:${PORT}`)}`)
    if (tlsCreds && !TLS_CERT) log(C.dim('using a self-signed certificate; browsers will show a warning'))
    if (ACCESS_CODE) {
      log(`access code ${C.green(ACCESS_CODE)}${ACCESS_GENERATED ? C.dim(' (generated this run)') : ''} — any username, this as the password`)
      if (!LOOPBACK_BIND) log(C.dim('reachable on the network; keep this code private'))
    } else if (!LOOPBACK_BIND) {
      log(C.red('WARNING: bound to a non-loopback host with no access code'))
    }
    debug(`bind ${HOST}${LOOPBACK_BIND ? ' (loopback)' : ''}; gate ${ACCESS_CODE ? 'active' : 'off'}${ACCESS_CODE ? `; login page at ${scheme}://${shown}:${PORT}/__ui/login` : ''}`)
    if (OPEN) openBrowser(`${scheme}://${HOST}:${PORT}`)
  }
  const onListenError = (/** @type {NodeJS.ErrnoException} */ err) => {
    if (wildcard && (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL' || err.code === 'EINVAL')) {
      log(C.dim('IPv6 stack unavailable; binding IPv4 only'))
      server?.listen(PORT, '0.0.0.0', onListening)
    } else {
      log(C.red(`cannot bind ${HOST}:${PORT}: ${err.message}`))
      process.exit(1)
    }
  }
  server.once('error', onListenError)
  server.listen(PORT, wildcard ? '::' : HOST, onListening)
}

/**
 * @param {string} url
 */
function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  try { spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref() } catch {}
}

main()
