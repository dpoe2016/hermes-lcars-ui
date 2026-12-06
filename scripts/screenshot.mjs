#!/usr/bin/env node
/**
 * Headless screenshot helper (dev tool, no dependencies).
 *
 *   node scripts/screenshot.mjs <url> <out.png> [width] [height] [waitMs]
 *
 * Drives a bundled/located Chrome over the DevTools Protocol, waits *real* time
 * (so async WebSocket data settles), then captures the page.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'

const [url = 'http://127.0.0.1:4173/', out = '/tmp/lcars.png', w = '1600', h = '1000', waitMs = '6000'] = process.argv.slice(2)

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    ...fs.readdirSync(process.env.HOME + '/.hermes/tools', { withFileTypes: true })
      .filter((d) => d.name.startsWith('chromium-'))
      .map((d) => `${process.env.HOME}/.hermes/tools/${d.name}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean)
  for (const c of candidates) { try { fs.accessSync(c); return c } catch {} }
  throw new Error('No Chrome/Chromium found; set CHROME_PATH')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PORT = 9333 + Math.floor(Math.random() * 400)

const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--window-size=${w},${h}`, 'about:blank',
], { stdio: 'ignore' })

async function cdp() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return } catch {}
    await sleep(200)
  }
  throw new Error('Chrome did not expose DevTools')
}

let ws
function send(method, params = {}) {
  return new Promise((resolve) => {
    const id = Math.floor(Math.random() * 1e9)
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id === id) { ws.removeEventListener('message', onMsg); resolve(m.result) }
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ id, method, params }))
  })
}

try {
  await cdp()
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json()
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: Number(w), height: Number(h), deviceScaleFactor: 2, mobile: false })
  await send('Page.navigate', { url })
  await sleep(Number(waitMs))
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(out, Buffer.from(data, 'base64'))
  console.log(`screenshot → ${out}`)
} finally {
  try { ws?.close() } catch {}
  chrome.kill('SIGKILL')
}
