#!/usr/bin/env node
/**
 * Hermes LCARS bridge
 * -------------------
 * A dependency-free static server + gateway proxy for the LCARS interface.
 *
 * The browser talks to this process on one origin and never sees a credential.
 * The bridge holds the Hermes dashboard session token and:
 *   - serves the static SPA from ../public
 *   - proxies REST under /api/* to the Hermes backend (X-Hermes-Session-Token)
 *   - tunnels the /api/ws JSON-RPC WebSocket (appends ?token=)
 *
 * Usage:
 *   node server/bridge.mjs [--port 4173] [--host 127.0.0.1]
 *                          [--backend http://127.0.0.1:9119]
 *                          [--token <dashboard-session-token>]
 *                          [--spawn]   # start `hermes dashboard` if none is reachable
 *                          [--open]    # open the browser
 *
 * Env equivalents: HERMES_BACKEND_URL, HERMES_SESSION_TOKEN, HERMES_UI_PORT.
 */

import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public')

// ── args ────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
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
const has = (k) => k in args || args.flags.has(k)

const PORT = Number(args.port || process.env.HERMES_UI_PORT || 4173)
const HOST = args.host || process.env.HERMES_UI_HOST || '127.0.0.1'
const BACKEND = (args.backend || process.env.HERMES_BACKEND_URL || 'http://127.0.0.1:9119').replace(/\/+$/, '')
let TOKEN = args.token || process.env.HERMES_SESSION_TOKEN || ''
const SPAWN = has('spawn') || process.env.HERMES_UI_SPAWN === '1'
const OPEN = has('open')
const DEV = has('dev')

const backendUrl = new URL(BACKEND)
const backendIsTls = backendUrl.protocol === 'https:'
const backendPort = Number(backendUrl.port || (backendIsTls ? 443 : 80))
const backendHost = backendUrl.hostname
const backendOrigin = `${backendUrl.protocol}//${backendUrl.host}`

// ── logging ─────────────────────────────────────────────────────────────────
const C = {
  amber: (s) => `\x1b[38;5;214m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
}
const log = (...a) => console.log(C.amber('◤ LCARS'), ...a)

// ── managed backend (--spawn) ───────────────────────────────────────────────
let child = null
function spawnBackend() {
  if (!TOKEN) TOKEN = crypto.randomBytes(24).toString('base64url')
  const bPort = backendUrl.port || '9119'
  log(`starting Hermes dashboard on ${C.dim(`127.0.0.1:${bPort}`)}`)
  child = spawn(
    'hermes',
    ['dashboard', '--skip-build', '--no-open', '--port', String(bPort)],
    { env: { ...process.env, HERMES_DASHBOARD_SESSION_TOKEN: TOKEN }, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  child.stdout.on('data', (d) => process.stdout.write(C.dim('[hermes] ') + d))
  child.stderr.on('data', (d) => process.stderr.write(C.dim('[hermes] ') + d))
  child.on('exit', (code) => {
    log(C.red(`backend exited (${code}); shutting down`))
    shutdown(1)
  })
}

function backendReachable() {
  return new Promise((resolve) => {
    const req = (backendIsTls ? https : http).request(
      { host: backendHost, port: backendPort, path: '/api/status', method: 'GET', timeout: 1500 },
      (res) => { res.resume(); resolve(res.statusCode < 500) },
    )
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.end()
  })
}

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
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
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
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }).end(injectBootstrap(html))
      })
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    const headers = { 'content-type': MIME[ext] || 'application/octet-stream' }
    if (DEV || ext === '.html') headers['cache-control'] = 'no-store'
    else headers['cache-control'] = 'public, max-age=3600'
    const body = ext === '.html' ? injectBootstrap(data) : data
    res.writeHead(200, headers).end(body)
  })
}

function injectBootstrap(html) {
  const cfg = JSON.stringify({ backend: backendOrigin, managed: Boolean(child) })
  return html
    .toString()
    .replace('</head>', `<script>window.__HERMES_UI__=${cfg};</script>\n</head>`)
}

// ── REST proxy ──────────────────────────────────────────────────────────────
function proxyRest(req, res) {
  const target = new URL(req.url, backendOrigin)
  const headers = { ...req.headers }
  delete headers.host
  headers.host = backendUrl.host
  if (req.headers.origin) headers.origin = backendOrigin
  headers['x-forwarded-host'] = backendUrl.host
  if (TOKEN) headers['x-hermes-session-token'] = TOKEN

  const proxyReq = (backendIsTls ? https : http).request(
    { host: backendHost, port: backendPort, path: target.pathname + target.search, method: req.method, headers },
    (proxyRes) => {
      const outHeaders = { ...proxyRes.headers }
      delete outHeaders['content-security-policy']
      res.writeHead(proxyRes.statusCode || 502, outHeaders)
      proxyRes.pipe(res)
    },
  )
  proxyReq.on('error', (err) => {
    if (res.headersSent) { res.destroy(); return }
    res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'bad_gateway', detail: String(err) }))
  })
  req.pipe(proxyReq)
}

// ── WebSocket tunnel ────────────────────────────────────────────────────────
function proxyUpgrade(req, clientSocket, head) {
  // Append the session token so the backend's loopback upgrade gate admits us.
  const u = new URL(req.url, backendOrigin)
  if (TOKEN) u.searchParams.set('token', TOKEN)
  const wirePath = u.pathname + '?' + u.searchParams.toString()

  // Rewrite Host/Origin to the backend's own authority: the backend's DNS-rebinding
  // guard requires the Origin authority to match the dialed Host.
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

  const netSock = (backendIsTls ? tls : net).connect(
    { host: backendHost, port: backendPort, ...(backendIsTls ? { servername: backendHost } : {}) },
    () => {
      netSock.write(raw)
      if (head && head.length) netSock.write(head)
      netSock.pipe(clientSocket)
      clientSocket.pipe(netSock)
    },
  )
  const bail = (err) => {
    log(C.red('ws tunnel error: ') + String(err && err.message))
    try { clientSocket.destroy() } catch {}
    try { netSock.destroy() } catch {}
  }
  netSock.on('error', bail)
  clientSocket.on('error', bail)
  clientSocket.on('close', () => netSock.destroy())
}

// ── server ──────────────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  if (req.url === '/__ui/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ok: true, backend: backendOrigin, managed: Boolean(child) }))
    return
  }
  if (req.url.startsWith('/api/') || req.url === '/api') return proxyRest(req, res)
  if (req.url.startsWith('/assets/') || req.url.startsWith('/dashboard-plugins/')) return proxyRest(req, res)
  serveStatic(req, res)
})
server.on('upgrade', (req, socket, head) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/assets/')) proxyUpgrade(req, socket, head)
  else socket.destroy()
})

function shutdown(code = 0) {
  try { server.close() } catch {}
  if (child) { try { child.kill('SIGTERM') } catch {} }
  process.exit(code)
}
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

async function main() {
  if (SPAWN) {
    if (await backendReachable()) log(`backend already running at ${C.dim(backendOrigin)}`)
    else spawnBackend()
  }
  const ok = await waitForBackend(SPAWN ? 45000 : 2500)
  if (!ok) {
    log(C.red(`no Hermes backend reachable at ${backendOrigin}`))
    log(C.dim('  start one with:  hermes dashboard --skip-build --no-open --port 9119'))
    log(C.dim('  or run:          npm run spawn'))
  } else {
    log(`backend ${C.green('online')} ${C.dim(backendOrigin)}${TOKEN ? '' : C.dim(' (no token configured)')}`)
  }
  server.listen(PORT, HOST, () => {
    log(`LCARS interface at ${C.amber(`http://${HOST}:${PORT}`)}`)
    if (OPEN) openBrowser(`http://${HOST}:${PORT}`)
  })
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  try { spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref() } catch {}
}

main()
