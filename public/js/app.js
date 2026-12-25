// app.js — HERMES · LCARS Interface
import { GatewayClient } from './rpc.js'
import { DEMO, DEMO_FILES, DEMO_FILES_ROOT, DEMO_FILE_TEXT, DEMO_PNG, DEMO_PDF } from './demo.js'
// @ts-ignore -- temporary cache-bust query for the live bridge (it sends no ETag)
import { sfxPlay, sfxUnlock, sfxEnabled, sfxToggle, sfxSetEnabled, sfxVolume, sfxSetVolume, sfxCuePlay, sfxCueList, sfxEventList, sfxSetPick, sfxResetPicks } from './sound.js?v=9'
import {
  $, $$, h, esc, markdown, fmtClock, fmtDate, stardate, relTime, timeOf, shortId, autoGrow, copy,
} from './util.js'

const VER = 'v1.6.8'
const MAX_ATTACH_BYTES = 64 * 1024 * 1024
const ATTACH_TIMEOUT = 120_000

// ── configuration ───────────────────────────────────────────────────────────
const boot = window.__HERMES_UI__ || null // injected by the bridge
const managed = Boolean(boot)
const demo = new URLSearchParams(location.search).has('demo') || Boolean(window.__HERMES_UI_DEMO__)

// The file manager of the machine that runs the bridge (Finder / Explorer /
// Files), or '' when it cannot be reached: a browser page cannot open the
// Finder of the machine it is *viewed* on, so the click is handed to the bridge.
// Direct mode has no bridge, and a bridge older than the /__ui/open endpoint
// sends no `fileOpen` — both leave this empty, which hides the control instead
// of failing on click.
const hostOpener = demo ? 'Files' : String((boot && boot.fileOpen && boot.opener) || '')

const cfg = {
  gateway: localStorage.getItem('hermes.gateway') || (boot ? location.origin : 'http://127.0.0.1:9119'),
  token: localStorage.getItem('hermes.token') || window.__HERMES_SESSION_TOKEN__ || '',
}

function wsUrl() {
  const base = managed ? location.origin : cfg.gateway
  const u = new URL('/api/ws', base)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  if (!managed && cfg.token) u.searchParams.set('token', cfg.token)
  return u.toString()
}

/**
 * @param {string} path
 * @returns {string}
 */
function restUrl(path) {
  const base = managed ? location.origin : cfg.gateway
  return new URL(path, base).toString()
}

/**
 * @param {string} path
 * @param {{ headers?: Record<string, string>, body?: string, method?: string }} [opts]
 * @returns {Promise<any>}
 */
async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) }
  if (!managed && cfg.token) headers['X-Hermes-Session-Token'] = cfg.token
  if (opts.body && !headers['content-type']) headers['content-type'] = 'application/json'
  const res = await fetch(restUrl(path), { ...opts, headers })
  if (res.status === 401 && res.headers.get('x-lcars-gate')) {
    // The bridge gate rejected us — the cookie expired (or was never set),
    // which is common in an installed iOS web app where the HTTP Basic prompt
    // never appears. Send the user to the in-app login page instead of failing.
    gateRedirect()
    throw new Error('401 authentication required')
  }
  if (!res.ok) {
    // Prefer the JSON error body's human message (Hermes returns {detail}/{error}/{message}).
    const errCt = res.headers.get('content-type') || ''
    let detail = res.statusText
    if (errCt.includes('application/json')) {
      try {
        const body = await res.json()
        detail = body.detail || body.error || body.message || detail
      } catch { /* unreadable error body */ }
    } else {
      const text = await res.text().catch(() => res.statusText)
      detail = text.slice(0, 160)
    }
    throw new Error(`${res.status} ${detail}`)
  }
  const ct = res.headers.get('content-type') || ''
  return ct.includes('application/json') ? res.json() : res.text()
}

/**
 * Extract a readable message from anything thrown. The RPC client rejects with
 * plain `{ code, message }` objects, not Error instances, so `.message` is read
 * when present and `String()` is the fallback.
 * @param {unknown} e
 * @returns {string}
 */
function errMsg(e) {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object' && 'message' in e) return String(/** @type {{ message: unknown }} */(e).message)
  return String(e)
}

// ── state ───────────────────────────────────────────────────────────────────
/** @type {{
  view: string
  conn: string
  ready: any
  status: HermesStatus | null
  stats: any
  hermesVersion: string
  agentName: string
  sessions: Session[]
  sessionId: string | null
  storedId: string | null
  info: SessionInfo | null
  messages: Message[]
  tools: Map<string, ToolCard>
  feed: FeedItem[]
  usage: UsageSummary | null
  streaming: boolean
  toolCount: number
  attachments: Attachment[]
  reasoningLive: FeedItem | null
  modelOptions: ModelOptions | null
  serverRequests: string[] | null
  filesPath: string
  filesParent: string | null
  filesEntries: FsEntry[]
  filePreview: FilePreview | null
  commsPreview: FilePreview | null
  filesLoaded: boolean
  filesRoot: string | null
  filesView: 'list' | 'icons'
  filesPreviewW: number
  commsPreviewW: number
  filesQuery: string
  filesScope: 'folder' | 'library'
  filesSearching: boolean
  filesTruncated: boolean
  filesMatches: FsEntry[]
  sessionsQuery: string
  sessionsDateFrom: string
  sessionsDateTo: string
  keypad: boolean
  reducedMotion: boolean
  systemsCollapsed: Record<string, boolean>
}} */
const state = {
  view: 'comms',
  conn: 'idle',
  ready: null,
  status: null,
  stats: null,
  systemsCollapsed: {},
  hermesVersion: '',
  agentName: 'Hermes',
  sessions: [],
  sessionId: null,
  storedId: null,
  info: null,
  messages: [],
  tools: new Map(),
  feed: [],
  usage: null,
  streaming: false,
  toolCount: 0,
  attachments: [],
  reasoningLive: null,
  modelOptions: null,
  serverRequests: null,
  filesPath: '',
  filesParent: null,
  filesEntries: [],
  filePreview: null,
  commsPreview: null,
  filesLoaded: false,
  filesRoot: null,
  filesView: 'list',
  filesPreviewW: 360,
  commsPreviewW: 380,
  filesQuery: '',
  filesScope: 'folder',
  filesSearching: false,
  filesTruncated: false,
  filesMatches: [],
  sessionsQuery: '',
  sessionsDateFrom: '',
  sessionsDateTo: '',
  keypad: false,
  reducedMotion: false,
}
try { const fv = localStorage.getItem('hermes.filesView'); if (fv === 'icons' || fv === 'list') state.filesView = fv } catch { /* private mode */ }
try { const w = Number(localStorage.getItem('hermes.filesPreviewW')); if (w >= 220 && w <= 760) state.filesPreviewW = w } catch { /* private mode */ }
try { const w = Number(localStorage.getItem('hermes.commsPreviewW')); if (w >= 220 && w <= 760) state.commsPreviewW = w } catch { /* private mode */ }
try { const fs = localStorage.getItem('hermes.filesScope'); if (fs === 'library' || fs === 'folder') state.filesScope = fs } catch { /* private mode */ }
try { state.keypad = localStorage.getItem('hermes.keypad') === '1' } catch { /* private mode */ }
// Reduced motion defaults to the OS preference; an explicit choice overrides it.
state.reducedMotion = prefersReducedMotion()
try { const rm = localStorage.getItem('hermes.reducedMotion'); if (rm === '0' || rm === '1') state.reducedMotion = rm === '1' } catch { /* private mode */ }

/**
 * @param {string} kind
 * @param {string} text
 */
const feedPush = (kind, text) => {
  state.feed.unshift({ t: fmtClock(), kind, text })
  state.feed = state.feed.slice(0, 80)
  if (state.view === 'comms') renderFeed()
}

// Reasoning (thinking) streams into the telemetry feed: one live entry that
// grows while the model thinks, sealed when the turn ends. Renders are
// coalesced so token-by-token deltas don't thrash the DOM.
/** @type {ReturnType<typeof setTimeout> | 0} */
let feedTimer = 0
const scheduleFeedRender = () => {
  if (feedTimer) return
  feedTimer = setTimeout(() => { feedTimer = 0; if (state.view === 'comms') renderFeed() }, 60)
}
/**
 * @param {string} text
 */
function feedReasoning(text) {
  if (!text) return
  if (!state.reasoningLive) {
    state.reasoningLive = { t: fmtClock(), kind: 'reasoning', text: '' }
    state.feed.unshift(state.reasoningLive)
    state.feed = state.feed.slice(0, 80)
  }
  state.reasoningLive.text += esc(text)
  scheduleFeedRender()
}
function commitReasoning() {
  state.reasoningLive = null
}

// ── gateway client ──────────────────────────────────────────────────────────
let gateRedirected = false
/** The gate cookie expired or was never set and the bridge rejected us. An
 *  installed iOS web app never shows the HTTP Basic prompt, so show an
 *  in-app login modal (once) instead of leaving a dead 401. */
function gateRedirect() {
  if (gateRedirected) return
  gateRedirected = true
  showLoginModal()
}

/** Show an LCARS-styled in-app login modal. POSTs the code to /__ui/auth,
 *  clears the gate flag, and reinitializes the app on success. */
function showLoginModal() {
  /** @type {HTMLElement} */
  const errNode = h('p', { class: 'field__err', style: { display: 'none' } })
  /** @type {HTMLInputElement} */
  const input = /** @type {HTMLInputElement} */(h('input', {
    type: 'password',
    class: 'field__input',
    placeholder: 'Access code',
    autofocus: true,
  }))
  /** @type {HTMLButtonElement} */
  const authBtn = /** @type {HTMLButtonElement} */(h('button', {
    class: 'btn',
    textContent: 'Authenticate',
    onclick() {
      const code = input.value
      if (!code) { input.focus(); return }
      authBtn.disabled = true
      authBtn.textContent = 'Authenticating…'
      errNode.style.display = 'none'
      fetch('/__ui/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ code }),
      })
        .then(async (res) => {
          const data = await res.json()
          if (!data.ok) { errNode.textContent = data.error || 'Authentication failed'; errNode.style.display = '' }
          else { errNode.style.display = 'none' /* success */ }
          return res
        })
        .then((res) => {
          if (res.ok) {
            gateRedirected = false
            gw.disconnect()
            deepLinked = false
            hadConnection = false
            gw.connect()
          }
        })
        .catch(() => { errNode.textContent = 'Network error'; errNode.style.display = '' })
        .finally(() => {
          authBtn.disabled = false
          authBtn.textContent = 'Authenticate'
        })
    },
  }))
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') authBtn.click() })
  requestModal('Gate Required', [
    h('p', {}, 'Authentication is required to access this console.'),
    h('label', {}, 'Access Code'),
    input,
    errNode,
  ], [ authBtn ])
}

/** Ask the bridge whether the gate is still satisfied. Used when the WebSocket
 *  keeps failing to open: a gated upgrade answers 401, which surfaces to the
 *  client only as a generic close — the probe tells us it is auth, not a fault. */
async function probeGate() {
  if (!managed || gateRedirected) return
  try {
    const res = await fetch('/__ui/session', { cache: 'no-store' })
    if (!res.ok) return
    const s = await res.json()
    if (s.gate && !s.authenticated) gateRedirect()
  } catch { /* backend/offline — leave the reconnect loop to it */ }
}

const gw = new GatewayClient({
  url: wsUrl(),
  onState: (s, detail) => {
    state.conn = s
    paintConnection(s, detail)
    if (s === 'open') onConnected()
    else if (s === 'reconnecting' || s === 'error') probeGate()
  },
  onEvent: onGatewayEvent,
  onRequest: onGatewayRequest,
  onLog: (kind, detail) => { if (kind === 'protocol_error') toast('Protocol desync from gateway', 'err') },
})

let lastConn = 'idle'
/**
 * @param {string} s
 * @param {any} [detail]
 */
function paintConnection(s, detail) {
  const lamp = $('#lamp-link')
  if (lamp) lamp.className = 'lamp ' + (s === 'open' ? 'on green' : s === 'connecting' || s === 'reconnecting' ? 'on amber' : s === 'error' ? 'on red' : '')
  /** @type {Record<string, string>} */
  const map = { idle: 'standby', connecting: 'hailing…', open: 'online', reconnecting: `re-acquiring (${detail?.attempt || ''})`, closed: 'offline', error: 'fault' }
  const ft = $('#ft-link'); if (ft) ft.textContent = map[s] || s
  // Uplink audio cues on state transitions (not on every repaint).
  if (s !== lastConn) {
    if (s === 'open') sfxPlay('online')
    else if (s === 'error') sfxPlay('error')
    else if (s === 'closed' && lastConn === 'open') sfxPlay('offline')
    lastConn = s
  }
}

let deepLinked = false
let hadConnection = false
async function onConnected() {
  try {
    const st = await api('/api/status')
    state.status = st
    state.hermesVersion = st.version || ''
    const ft = $('#ft-hermes'); if (ft) ft.textContent = st.version || '—'
    const rd = $('#rd-vessel'); if (rd) rd.textContent = st.hermes_home ? st.hermes_home.split('/').pop() : 'Hermes'
    if (state.view === 'systems') renderView()
  } catch (e) { /* status is optional */ }
  loadAgentIdentity()
  refreshSessions()
  if (!deepLinked) {
    deepLinked = true
    hadConnection = true
    const q = new URLSearchParams(location.search)
    if (q.get('new')) newSession()
    else if (q.get('session')) resumeSession(q.get('session') || '')
  } else if (hadConnection) {
    // Reconnected: re-resume the open channel so a turn that finished while we
    // were offline (or messages we missed) show up. Skip while a turn is
    // streaming — but arm the replay guard: the gateway re-attaches the active
    // stream and re-sends its deltas from the start.
    if (state.storedId) {
      if (state.streaming) {
        const streamingMsg = state.messages[state.messages.length - 1]
        if (streamingMsg && streamingMsg.role === 'assistant') streamingMsg.replayPos = 0
      } else {
        resyncSession()
      }
    }
  }
}

async function resyncSession() {
  const stored = state.storedId
  if (!stored) return
  try {
    const res = await resumeOn(stored)
    state.sessionId = res.session_id
    state.storedId = res.stored_session_id || res.resumed || state.storedId
    if (res.info) state.info = res.info
    hydrateTranscript(res.display_messages || res.messages || [])
    applyUsage(res.info)
    if (state.view === 'comms') { renderTranscript(); renderToolActivity(); paintSessionChrome(); scrollTranscript() }
  } catch { /* keep the current transcript if the channel is gone */ }
}

// The agent's human name comes from the active Hermes profile: its presentation
// `display_name`, else the Bot-Mode `bot_title`, else the profile id itself.
async function loadAgentIdentity() {
  try {
    const active = await api('/api/profiles/active')
    const activeName = (active && (active.active || active.current)) || ''
    let label = activeName
    try {
      const list = await api('/api/profiles')
      const profiles = /** @type {any[]} */((list && list.profiles) || [])
      const prof = profiles.find((p) => p && p.name === activeName)
      if (prof) label = prof.display_name || prof.bot_title || prof.name || label
    } catch { /* profile list is optional */ }
    applyAgentName(label)
  } catch { /* keep the default name */ }
}

/**
 * @param {string} [name]
 */
function applyAgentName(name) {
  const label = String(name || '').trim() || 'Hermes'
  state.agentName = label
  const brand = document.querySelector('.brand__name'); if (brand) brand.textContent = label
  const rd = $('#rd-vessel'); if (rd) rd.textContent = label
  refreshTitle()
  // Re-render the transcript so existing message headers pick up the new name.
  if (state.view === 'comms' && state.messages.length) renderTranscript()
  if (state.view === 'about') renderView()
}

// ── completion notifications (PWA) ──────────────────────────────────────────
let unread = 0
function refreshTitle() {
  document.title = `${unread ? `(${unread}) ` : ''}${state.agentName} · LCARS Interface`
}
function updateBadge() {
  const nav = /** @type {any} */(navigator)
  try { if (unread) nav.setAppBadge?.(unread); else nav.clearAppBadge?.() } catch { /* unsupported */ }
}
function clearUnread() {
  if (unread) { unread = 0; refreshTitle(); updateBadge() }
}
/** @param {string} summary */
function notifyTurn(summary) {
  unread += 1
  refreshTitle()
  updateBadge()
  try {
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      const n = new Notification(state.agentName || 'Hermes', { body: String(summary || 'Reply ready').slice(0, 140), tag: 'lcars-turn', icon: '/icon-192.png' })
      n.onclick = () => { try { window.focus() } catch { /* ignore */ } n.close() }
    }
  } catch { /* notifications unavailable */ }
}
window.addEventListener('focus', clearUnread)
document.addEventListener('visibilitychange', () => { if (!document.hidden) clearUnread() })

// ── gateway events ──────────────────────────────────────────────────────────
/**
 * @param {string} type
 * @param {any} payload
 * @param {any} params
 */
function onGatewayEvent(type, payload, params) {
  const sid = params?.session_id
  const forActive = !sid || !state.sessionId || sid === state.sessionId

  switch (type) {
    case 'gateway.ready':
      state.ready = payload
      feedPush('ready', 'Gateway ready · protocol online')
      advertiseCapabilities()
      break
    case 'message.start':
      if (forActive) { commitReasoning(); startAssistant() }
      break
    case 'message.delta':
      if (!forActive) break
      appendDelta(payload.text ?? '')
      break
    case 'reasoning.delta':
    case 'thinking.delta':
    case 'reasoning.available':
      if (forActive) appendReasoning(payload.text || '')
      break
    case 'message.interim': {
      // A segment boundary, not a delta: the gateway re-posts this segment's
      // full text here (already delivered as message.delta frames) and flags it
      // `already_streamed`. Appending it again doubles the text on screen, so
      // only take commentary that was never streamed — and never re-take text
      // that is already the tail of the open message.
      if (!forActive) break
      const text = payload.text || ''
      if (!text) break
      const last = state.messages[state.messages.length - 1]
      const shown = last && last.role === 'assistant' ? (last.text || '') : ''
      if (payload.already_streamed || shown.trimEnd().endsWith(text.trim())) break
      appendDelta(text + '\n')
      break
    }
    case 'message.complete':
      if (forActive) finishAssistant(payload)
      break
    case 'tool.start':
      if (forActive) startTool(payload)
      feedPush('tool', `<b>${esc(payload.name)}</b> dispatched`)
      break
    case 'tool.complete':
      if (forActive) finishTool(payload)
      feedPush('tool', `<b>${esc(payload.name)}</b> complete${payload.duration_s ? ` · ${payload.duration_s.toFixed(1)}s` : ''}`)
      break
    case 'tool.generating':
      feedPush('tool', `composing <b>${esc(payload.name)}</b>…`)
      break
    case 'session.usage':
      state.usage = payload
      renderMeters()
      break
    case 'status.update':
      { const ft = $('#ft-msg'); if (ft) ft.textContent = payload.text || '' }
      if (payload.text) feedPush('status', esc(payload.text))
      break
    case 'session.title':
      if (payload.session_id) updateSessionTitle(payload.session_id, payload.title)
      break
    case 'sessions.changed':
      refreshSessions()
      break
    case 'session.info':
      if (forActive) { state.info = payload; paintModel() }
      break
    case 'error':
    case 'gateway.protocol_error':
      toast(payload.message || payload.preview || 'Gateway error', 'err')
      feedPush('error', esc(payload.message || 'error'))
      break
    case 'notice':
      toast(payload.text || payload.message || 'Notice')
      break
    case 'request.cancel':
      closeRequest(payload.id)
      break
    default:
      // Housekeeping events (skills.changed, cron.changed, session.reclaimed, …) arrive with an
      // empty payload; dumping raw JSON used to litter the feed with "{}" rows. Only surface an
      // unknown event when it carries operator-facing text.
      if (type && !type.includes('delta') && type !== 'session.usage') {
        const text = typeof payload === 'string' ? payload : (payload && (payload.text || payload.message)) || ''
        if (text) feedPush(type, esc(String(text)))
      }
  }
}

// ── server→client requests (approvals, clarify, secrets) ─────────────────────
// The backend asks the operator questions over the same socket as JSON-RPC
// requests (approval, clarify, sudo, secret, vault.*). A client must advertise
// {server_requests:true} once per connection or the backend fails those requests
// fast without ever sending them.
/** @type {Map<string | number, PendingRequest>} */
const pendingRequests = new Map() // request id -> scrim

async function advertiseCapabilities() {
  try {
    const res = await gw.request('client.capabilities', {
      server_requests: true,
      client: { name: 'hermes-lcars', version: VER, kind: 'web' },
    }, 15_000)
    state.serverRequests = res?.server_requests || []
  } catch { /* older backend: stay silent, it fails requests fast for us */ }
}

/**
 * @param {string} method
 * @param {any} params
 * @param {string | number} id
 */
function onGatewayRequest(method, params, id) {
  if (method === 'approval') return cardApproval(params, id)
  if (method === 'clarify') return cardClarify(params, id)
  if (method === 'sudo' || method === 'secret' || method === 'vault.unlock_prompt' ||
      method === 'vault.save_login' || method === 'vault.code') return cardValue(method, params, id)
  // Unhandled: fail fast so the agent doesn't wait out its deadline.
  gw.respondError(id, -32601, `LCARS does not handle the "${method}" request`)
}

/**
 * @param {string | number} id
 */
function closeRequest(id) {
  const entry = pendingRequests.get(id)
  if (entry) { entry.scrim.remove(); pendingRequests.delete(id) }
}

/**
 * @param {string} title
 * @param {Node[]} bodyNodes
 * @param {HTMLElement[]} actions
 * @returns {HTMLElement}
 */
function requestModal(title, bodyNodes, actions) {
  const modal = h('div', { class: 'modal' },
    h('div', { class: 'modal__bar' }, title),
    h('div', { class: 'modal__body' }, ...bodyNodes.filter(Boolean)),
    h('div', { class: 'modal__actions' }, ...actions),
  )
  const scrim = h('div', { class: 'scrim' }, modal)
  document.body.append(scrim)
  return scrim
}

/**
 * @param {any} p
 * @param {string | number} id
 */
function cardApproval(p, id) {
  const kind = p.kind || 'command'
  /** @type {HTMLElement[]} */
  const rows = []
  if (p.command) rows.push(h('pre', { class: 'req__cmd' }, p.command))
  if (p.description) rows.push(h('p', { class: 'req__desc' }, p.description))
  if (p.path) rows.push(h('p', { class: 'req__meta' }, `${p.access === 'read_write' ? 'Read + write' : 'Read'} access: ${p.path}`))
  if (p.host) rows.push(h('p', { class: 'req__meta' }, `Network access: ${p.label || p.host}`))
  if (p.risk) rows.push(h('p', { class: 'req__risk' }, p.risk))
  if (p.tool_name) rows.push(h('p', { class: 'req__meta' }, `Tool: ${p.tool_name}`))

  const choices = p.choices && p.choices.length ? p.choices : ['once', 'session', 'always', 'deny']
  /** @type {Record<string, string>} */
  const labels = { once: 'Allow once', session: 'Allow for session', always: 'Always allow', deny: 'Deny' }
  const actions = choices.map((/** @type {string} */ c) => h('button', {
    class: `btn btn--sm ${c === 'deny' ? 'btn--red' : c === 'once' ? 'btn--blue' : ''}`,
    onclick: () => {
      closeRequest(id)
      gw.respond(id, { choice: c })
      feedPush('status', `Approval <b>${esc(c)}</b> · ${esc(kind)}`)
    },
  }, labels[c] || c))
  const scrim = requestModal(`Approval · ${kind}`, rows, actions)
  pendingRequests.set(id, { scrim })
}

/**
 * @param {any} p
 * @param {string | number} id
 */
function cardClarify(p, id) {
  /** @type {HTMLElement[]} */
  const body = []
  /** @type {Map<string, { node: HTMLElement, value: () => string }>} */
  const inputs = new Map()
  for (const q of p.questions || []) {
    const field = h('div', { class: 'field' })
    field.append(h('label', {}, q.question))
    /** @type {{ node: HTMLElement, value: () => string }} */
    let input
    if (q.choices && q.choices.length) {
      if (q.multi_select) {
        const wrap = h('div', { class: 'req__choices' })
        for (const c of q.choices) wrap.append(h('label', { class: 'req__choice' }, h('input', { type: 'checkbox', value: c }), c))
        input = { node: wrap, value: () => [.../** @type {NodeListOf<HTMLInputElement>} */(wrap.querySelectorAll('input:checked'))].map((x) => x.value).join(', ') }
      } else {
        const sel = h('select', {})
        sel.append(h('option', { value: '' }, '—'))
        for (const c of q.choices) sel.append(h('option', { value: c }, c))
        input = { node: sel, value: () => /** @type {HTMLSelectElement} */(sel).value }
      }
    } else {
      const inp = h('input', { type: 'text', placeholder: 'your answer…' })
      input = { node: inp, value: () => /** @type {HTMLInputElement} */(inp).value }
    }
    inputs.set(q.qid, input)
    field.append(input.node)
    body.push(field)
  }
  const scrim = requestModal('Clarification', body, [
    h('button', { class: 'btn btn--ghost', onclick: () => { closeRequest(id); gw.respond(id, { answers: null, outcome: 'cancelled' }) } }, 'Skip'),
    h('button', { class: 'btn btn--blue', onclick: () => {
      /** @type {Record<string, string | null>} */
      const answers = {}
      for (const [qid, inp] of inputs) answers[qid] = inp.value() || null
      closeRequest(id)
      gw.respond(id, { answers, outcome: 'submitted' })
      feedPush('status', 'Clarify answered')
    } }, 'Submit'),
  ])
  pendingRequests.set(id, { scrim })
}

/**
 * @param {string} method
 * @param {any} p
 * @param {string | number} id
 */
function cardValue(method, p, id) {
  const title = method === 'sudo' ? 'Sudo password'
    : method === 'secret' ? `Secret · ${p.env_var || ''}`
    : method === 'vault.code' ? `One-time code${p.site ? ' · ' + p.site : ''}`
    : method === 'vault.save_login' ? `Save login · ${p.site || p.origin || ''}`
    : `Unlock ${p.display_name || p.backend || 'vault'}`
  /** @type {HTMLElement[]} */
  const body = []
  const prompt = p.prompt || (p.command ? `Sudo required:\n${p.command}` : '') || p.hint || ''
  if (prompt) body.push(h('p', { class: 'req__desc' }, prompt))

  /**
   * @param {string} value
   */
  const submit = (value) => { closeRequest(id); gw.respond(id, { value }) }
  if (method === 'vault.save_login') {
    const idf = h('input', { type: 'text', autocomplete: 'off' })
    const pw = h('input', { type: 'password', autocomplete: 'off' })
    body.push(h('div', { class: 'field' }, h('label', {}, 'Identifier'), idf))
    body.push(h('div', { class: 'field' }, h('label', {}, 'Password'), pw))
    pendingRequests.set(id, { scrim: requestModal(title, body, [
      h('button', { class: 'btn btn--ghost', onclick: () => submit('') }, 'Skip'),
      h('button', { class: 'btn', onclick: () => submit(JSON.stringify({ identifier: /** @type {HTMLInputElement} */(idf).value, password: /** @type {HTMLInputElement} */(pw).value })) }, 'Save'),
    ]) })
    queueMicrotask(() => /** @type {HTMLInputElement} */(idf).focus())
    return
  }
  const inp = h('input', { type: 'password', autocomplete: 'off', placeholder: '••••••••' })
  inp.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') { e.preventDefault(); submit(/** @type {HTMLInputElement} */(inp).value) } })
  body.push(h('div', { class: 'field' }, h('label', {}, 'Value'), inp))
  const scrim = requestModal(title, body, [
    h('button', { class: 'btn btn--ghost', onclick: () => submit('') }, 'Skip'),
    h('button', { class: 'btn', onclick: () => submit(/** @type {HTMLInputElement} */(inp).value) }, 'Submit'),
  ])
  pendingRequests.set(id, { scrim })
  queueMicrotask(() => /** @type {HTMLInputElement} */(inp).focus())
}

// ── transcript operations ───────────────────────────────────────────────────
function startAssistant() {
  state.streaming = true
  state.tools = new Map()
  // Don't render an empty assistant bubble yet — appendDelta creates it on the
  // first text. A turn with only reasoning/tool calls then never shows a blank.
  state.messages.push({ role: 'assistant', text: '', reasoning: '', ts: Date.now() / 1000 })
  scrollTranscript()
  setBusy(true)
}

/**
 * @param {string} text
 */
function appendDelta(text) {
  if (!text) return
  const last = state.messages[state.messages.length - 1]
  if (!last || last.role !== 'assistant') { startAssistant() }
  const m = state.messages[state.messages.length - 1]
  // After a reconnect the gateway re-sends the active message's deltas from the
  // start (catch-up replay). If a chunk matches the text at the replay cursor it
  // is already on screen — consume it instead of appending it a second time. The
  // first chunk that does not match ends the replay and the cursor then rides
  // the live tail again.
  const cur = m.text || ''
  const pos = typeof m.replayPos === 'number' ? m.replayPos : 0
  if (pos < cur.length && cur.slice(pos, pos + text.length) === text) {
    m.replayPos = pos + text.length
    return
  }
  m.text = (m.text || '') + text
  m.replayPos = m.text.length
  const idx = state.messages.length - 1
  if (!document.querySelector(`[data-msg="${idx}"]`)) appendMessageNode(idx)
  const node = document.querySelector(`[data-msg="${idx}"] .msg__body`)
  if (node) { node.innerHTML = markdown(m.text); node.classList.add('stream-cursor') }
  scrollTranscript()
}

/**
 * @param {string} text
 */
function appendReasoning(text) {
  if (!text) return
  let last = state.messages[state.messages.length - 1]
  if (!last || last.role !== 'assistant') { startAssistant(); last = state.messages[state.messages.length - 1] }
  if (last) {
    last.reasoning = (last.reasoning || '') + text
    feedReasoning(text)
  }
  scrollTranscript()
}

/**
 * @param {any} payload
 */
function finishAssistant(payload) {
  state.streaming = false
  const m = state.messages[state.messages.length - 1]
  if (m && m.role === 'assistant') {
    // `message.complete` carries the definitive full text; if the streamed text
    // diverged (e.g. a replayed chunk was mis-consumed), trust the final message.
    if (typeof payload.text === 'string' && payload.text.trim()) m.text = payload.text
    m.status = payload.status
    m.ts = Date.now() / 1000
  }
  // Drop a turn that produced no text (only reasoning/tool calls) so the chat
  // doesn't keep a blank assistant bubble.
  if (m && m.role === 'assistant' && !hasContent(m)) state.messages.pop()
  commitReasoning()
  if (payload.usage) { state.usage = { ...(state.usage || {}), usage: payload.usage }; renderMeters() }
  setBusy(false)
  if (state.view === 'comms') renderTranscript()
  scrollTranscript()
  if (document.hidden) notifyTurn(m && hasContent(m) ? String(m.text) : '')
}

/**
 * @param {any} p
 */
function startTool(p) {
  state.toolCount++
  $('#lamp-tools')?.classList.add('on', 'amber')
  /** @type {ToolCard} */
  const card = {
    id: p.tool_id, name: p.name, context: p.context, args: p.args, argsText: p.args_text,
    status: 'run', startedAt: performance.now(),
  }
  state.tools.set(p.tool_id, card)
  const holder = $('#toolfeed')
  if (holder) holder.append(toolNode(card))
  const sec = $('#tools'); if (sec) sec.style.display = ''
}

/**
 * @param {any} p
 */
function finishTool(p) {
  /** @type {ToolCard} */
  const card = state.tools.get(p.tool_id) || { id: p.tool_id, name: p.name, status: 'done' }
  Object.assign(card, {
    status: p.error ? 'err' : 'done', result: p.result, summary: p.summary, resultText: p.result_text,
    duration: p.duration_s, diff: p.inline_diff,
  })
  state.tools.set(p.tool_id, card)
  const node = document.querySelector(`#toolfeed .tool[data-id="${cssEscape(p.tool_id)}"]`)
  if (node) node.replaceWith(toolNode(card, true))
  $('#lamp-tools')?.classList.remove('on')
}

/**
 * @param {ToolCard} card
 * @param {boolean} [done]
 * @returns {HTMLElement}
 */
function toolNode(card, done = false) {
  const running = card.status === 'run'
  const body = h('div', { class: 'tool__body' })
  if (card.args || card.argsText) body.append(h('div', { class: 'tool__label' }, 'Arguments'), h('pre', {}, card.argsText || JSON.stringify(card.args, null, 2)))
  if (card.diff) body.append(h('div', { class: 'tool__label' }, 'Diff'), h('pre', {}, card.diff))
  if (card.result !== undefined || card.resultText) body.append(h('div', { class: 'tool__label' }, 'Result'), h('pre', {}, card.resultText || JSON.stringify(card.result, null, 2).slice(0, 6000)))
  const status = h('span', { class: `tool__status ${running ? 'run' : card.status === 'err' ? 'err' : 'done'}` },
    running ? 'running…' : card.status === 'err' ? 'error' : (card.duration ? `${card.duration.toFixed(1)}s` : 'complete'))
  const node = h('div', { class: 'tool', dataset: { id: card.id } },
    h('div', { class: 'tool__head', onclick: () => node.classList.toggle('open') },
      h('span', { class: 'tool__name' }, card.name || 'tool'),
      card.context ? h('span', { class: 'tool__ctx' }, card.context) : '',
      card.summary ? h('span', { class: 'tool__ctx' }, String(card.summary).slice(0, 90)) : '',
      status,
    ),
    body,
  )
  if (done && card.status === 'err') node.classList.add('open')
  return node
}

/**
 * @param {number} index
 * @param {boolean} [replace]
 */
function appendMessageNode(index, replace = false) {
  const m = state.messages[index]
  if (!m) return
  const holder = $('#transcript-inner')
  if (!holder) return
  const node = messageNode(m, index)
  const existing = holder.querySelector(`[data-msg="${index}"]`)
  if (existing) existing.replaceWith(node)
  else holder.append(node)
}

/**
 * @param {Message} m
 * @param {number} index
 * @returns {HTMLElement}
 */
function messageNode(m, index) {
  const isUser = m.role === 'user'
  const isSystem = m.role === 'system' || m.role === 'tool'
  const cls = isUser ? 'msg--user' : isSystem ? 'msg--system' : 'msg--assistant'
  const who = isUser ? 'Operator' : isSystem ? (m.name || 'System') : (state.agentName || 'Hermes')
  const files = !isUser && !isSystem ? deliveredFiles(m.text || '') : []
  const body = h('div', { class: 'msg__body' })
  // A delivery line is replaced by its chip below, so the raw `MEDIA:/…` does
  // not linger in the transcript. Copy/Speak still use the untrimmed text.
  body.innerHTML = markdown(files.length ? withoutDeliveryLines(m.text || '') : (m.text || ''))
  if (state.streaming && index === state.messages.length - 1 && !isUser) body.classList.add('stream-cursor')
  const children = [
    h('div', { class: 'msg__head' },
      h('span', { class: 'msg__who' }, who),
      h('span', { class: 'msg__meta' }, `${timeOf(m.ts || 0)} · ${isUser ? 'inbound' : 'reply'}`),
      !isUser && !isSystem ? h('span', { class: 'msg__btns' }, copyBtn(m.text), speakBtn(m.text)) : '',
    ),
    body,
    files.length ? msgFiles(files) : '',
  ]
  return h('div', { class: `msg ${cls}`, dataset: { msg: index } }, ...children)
}

// ── delivered files (chat artifacts) ────────────────────────────────────────
// A reply announces a delivered file with a `MEDIA:<path>` line (the delivery
// convention) or an `@file:<path>` reference from the composer. Each becomes an
// LCARS file chip under the message; clicking one opens it in the preview pane
// beside the chat (the same renderer the Files view uses).
const DELIVERED_FILE_RE = /(?:MEDIA:|@file:)[ \t]*([^\n"'`<>|]+)/g

/**
 * The path behind a delivery token. Paths DO contain spaces
 * (`…/Work/2026-12-04 - LBS BC-Supplier AnySystems/Fragenkatalog.pdf`), which a
 * token-based match used to cut in half — the chip then pointed at a folder that
 * is not the file. So the token keeps its spaces while the tail still looks like
 * a path: text after the first space counts only when it contains a separator
 * (`/` or `\`). Prose that merely follows a path ("…/x.png siehst du oben") ends
 * the path at that space.
 * @param {string} rest everything after the token's own whitespace
 * @returns {string}
 */
function deliveryPath(rest) {
  const t = String(rest || '').trim()
  const sp = t.search(/\s/)
  if (sp < 0) return t
  return /[/\\]/.test(t.slice(sp)) ? t : t.slice(0, sp)
}

/**
 * Strip the markdown/quote wrappers and the sentence punctuation a delivery
 * path may carry (`**MEDIA:/x.pdf**`, `@file:\`x.md\``).
 * @param {string} raw
 * @returns {string}
 */
function cleanDeliveryPath(raw) {
  return String(raw || '')
    .replace(/^[*_`"'\s]+/, '')
    .replace(/[*_`"'\s]+$/, '')
    .replace(/[.,;:)\]]+$/, '')
}

/**
 * Every delivery reference in `text`, with the exact span a chip stands for, so
 * the display text can drop precisely that (an `@file:` mid-sentence keeps its
 * sentence).
 * @param {string} text
 * @returns {{ path: string, start: number, end: number }[]}
 */
function deliveryRefs(text) {
  const src = String(text || '')
  /** @type {{ path: string, start: number, end: number }[]} */
  const out = []
  DELIVERED_FILE_RE.lastIndex = 0
  let m
  while ((m = DELIVERED_FILE_RE.exec(src))) {
    const raw = deliveryPath(m[1])
    const path = cleanDeliveryPath(raw)
    if (!path) continue
    out.push({ path, start: m.index, end: m.index + m[0].length - (m[1].length - raw.length) })
  }
  return out
}

/**
 * @param {string} text
 * @returns {DeliveredFile[]}
 */
function deliveredFiles(text) {
  /** @type {DeliveredFile[]} */
  const out = []
  const seen = new Set()
  for (const ref of deliveryRefs(text)) {
    if (seen.has(ref.path)) continue
    seen.add(ref.path)
    out.push({ path: ref.path, name: ref.path.split(/[\\/]/).pop() || ref.path })
  }
  return out
}

/**
 * Drop the delivery references a chip now stands for, so the transcript shows
 * the LCARS file card instead of a raw `MEDIA:/…`/`@file:…` reference. Only the
 * reference goes: what surrounds it (a `Telegramm:` prefix, the sentence after
 * it) stays.
 * @param {string} text
 * @returns {string}
 */
function withoutDeliveryLines(text) {
  const src = String(text || '')
  let out = ''
  let last = 0
  for (const ref of deliveryRefs(src)) {
    // Take any markdown wrapper that immediately surrounds the reference with it.
    const wrap = src.slice(Math.max(0, ref.start - 2), ref.start) === '**' && src.slice(ref.end, ref.end + 2) === '**' ? 2 : 0
    out += src.slice(last, ref.start - wrap)
    last = ref.end + wrap
  }
  out += src.slice(last)
  return out
    .replace(/^[ \t]*(?:[-*+][ \t]*)?`{0,3}\*{0,2}`{0,3}[ \t]*$/gm, '') // a line/bullet left holding nothing
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * @param {string} name
 * @returns {string}
 */
function fileIconForName(name) {
  const n = name || ''
  if (/\.pdf$/i.test(n)) return SVG_PDF
  if (/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(n)) return SVG_IMG
  return SVG_FILE
}

/**
 * @param {DeliveredFile[]} files
 * @returns {HTMLElement}
 */
function msgFiles(files) {
  return h('div', { class: 'msg__files' },
    ...files.map((f) => h('span', { class: 'filechip-set' },
      h('button', {
        class: 'filechip', title: f.path, onclick: () => openCommsPreview(f),
      },
        h('span', { class: 'filechip__icon', html: fileIconForName(f.name) }),
        h('span', { class: 'filechip__name' }, f.name),
        h('span', { class: 'filechip__act' }, 'Preview'),
      ),
      // A second, separate target: the chip previews in the console, this shows
      // the file in the host's file manager (a different machine — see below).
      hostOpener ? h('button', {
        class: 'filechip__reveal', title: `Show in ${hostOpener}`, 'aria-label': `Show in ${hostOpener}`,
        onclick: () => openInHost(f.path),
      },
        h('span', { class: 'filechip__reveal-icon', html: SVG_FOLDER_OPEN }),
        h('span', { class: 'filechip__reveal-label' }, hostOpener),
      ) : null,
    )),
  )
}

/**
 * Show a file in the file manager of the machine the BRIDGE runs on
 * (`POST /__ui/open`). The browser cannot reach the viewer's own Finder/Explorer,
 * so this is what "open the file link in the Finder" can actually mean: the
 * bridge spawns the platform opener (Finder `open -R`, Explorer `/select,`,
 * else `xdg-open`) with the path.
 * @param {string} path
 */
async function openInHost(path) {
  if (!hostOpener) { toast('No host file manager for this connection', 'err'); return }
  if (demo) { toast('Demo mode — the bridge is not running', ''); return }
  try {
    const res = await api('/__ui/open', { method: 'POST', body: JSON.stringify({ path }) })
    toast(`Opened in ${res && res.opener ? res.opener : hostOpener}`, 'ok')
  } catch (err) { toast(`${hostOpener}: ${errMsg(err)}`, 'err') }
}

/**
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function copyBtn(text) {
  return h('button', { class: 'msgbtn', title: 'Copy', onclick: () => copy(text || '') }, 'Copy')
}

/** Currently playing speech segment; a new Speak (or a Stop) replaces it. @type {HTMLAudioElement | null} */
let speakAudio = null
/** Settles the segment currently playing early (a new Speak, or a Stop). @type {(() => void) | null} */
let speakFinish = null
/** Bumped by every new Speak run; a run whose id is stale abandons its remaining segments. */
let speakRun = 0
/** One error toast per Speak run, not one per failed segment. */
let speakWarned = false
/**
 * The reply text currently being read aloud, or null. Bumped/cleared by every
 * Speak run and Stop; drives the Speak↔Stop toggle on the message buttons.
 * Keyed by the message's own text so the state survives a transcript re-render.
 * @type {string | null}
 */
let speakActiveKey = null

/**
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function speakBtn(text) {
  const key = String(text || '').trim()
  const active = speakActiveKey !== null && speakActiveKey === key
  return h('button', {
    class: `msgbtn msgbtn--speak${active ? ' is-speaking' : ''}`,
    title: active ? 'Stop reading' : 'Read aloud (Hermes TTS)',
    dataset: { speakKey: key },
    onclick: () => toggleSpeak(key),
  }, active ? 'Stop' : 'Speak')
}

/**
 * Speak a reply, or stop it if that same reply is already being read aloud.
 * @param {string} [text]
 */
function toggleSpeak(text) {
  const key = String(text || '').trim()
  if (speakActiveKey !== null && speakActiveKey === key) { stopSpeaking(); return }
  speakText(key)
}

/** Repaint every Speak button to match the current playing/stopped state. */
function refreshSpeakButtons() {
  for (const btn of $$('.msgbtn--speak')) {
    const active = speakActiveKey !== null && btn.dataset.speakKey === speakActiveKey
    btn.classList.toggle('is-speaking', active)
    btn.textContent = active ? 'Stop' : 'Speak'
    btn.title = active ? 'Stop reading' : 'Read aloud (Hermes TTS)'
  }
}

/** Stop playback and invalidate the running Speak queue. */
function stopSpeaking() {
  speakRun++
  const audio = speakAudio
  const finish = speakFinish
  speakAudio = null
  speakFinish = null
  if (audio) audio.pause()
  if (finish) finish()
  speakActiveKey = null
  refreshSpeakButtons()
}

/**
 * Cut reply text into speakable segments.
 *
 * Sentence-sized, not the whole reply: the free Edge voice has no chunked
 * stream, so the gateway synthesizes every request whole — one long request
 * delays the first tone by the length of the whole message and risks the
 * gateway's 60 s per-chunk timeout, after which nothing is spoken at all.
 * Fragments below MIN merge into their neighbour so abbreviations ("z. B.") do
 * not each cost a request; anything above MAX wraps at a word boundary.
 * @param {string} text
 * @returns {string[]}
 */
function speechSegments(text) {
  const MIN = 24
  const MAX = 400
  const raw = String(text || '').split(/\n+/).flatMap(line => line.match(/[\s\S]*?(?:[.!?…]+(?=\s|$)|$)/g) || [])
  /** @type {string[]} */
  const merged = []
  for (const piece of raw) {
    const s = piece.trim()
    if (!s) continue
    const last = merged.length ? merged[merged.length - 1] : null
    if (last !== null && (last.length < MIN || s.length < MIN)) merged[merged.length - 1] = `${last} ${s}`
    else merged.push(s)
  }
  /** @type {string[]} */
  const out = []
  for (const seg of merged) {
    let rest = seg
    while (rest.length > MAX) {
      const cut = rest.lastIndexOf(' ', MAX)
      const at = cut > MAX / 2 ? cut : MAX
      out.push(rest.slice(0, at).trim())
      rest = rest.slice(at).trim()
    }
    if (rest) out.push(rest)
  }
  return out
}

/**
 * Synthesize one segment. Never rejects: a failed segment is skipped so the
 * rest of the reply still speaks, with a single toast per run.
 * @param {string} segment
 * @param {number} run
 * @returns {Promise<string | null>} audio data URL, or null
 */
async function synthesizeSpeech(segment, run) {
  try {
    const res = await api('/api/audio/speak', { method: 'POST', body: JSON.stringify({ text: segment }) })
    const url = res && res.data_url
    if (!url) throw new Error('Speech synthesis returned no audio')
    return url
  } catch (e) {
    if (run === speakRun && !speakWarned) { speakWarned = true; toast(`Speak failed: ${errMsg(e)}`, 'err') }
    return null
  }
}

/**
 * Play one synthesized segment; resolves when it ends, fails or is stopped.
 * The cap keeps a stream that never fires `ended` from wedging the queue.
 * @param {string} url
 * @param {number} run
 * @returns {Promise<void>}
 */
function playSpeechSegment(url, run) {
  return new Promise(resolve => {
    const audio = new Audio(url)
    let guard = 0
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      window.clearTimeout(guard)
      if (speakAudio === audio) speakAudio = null
      if (speakFinish === done) speakFinish = null
      resolve()
    }
    speakAudio = audio
    speakFinish = done
    guard = window.setTimeout(done, 60000)
    audio.onended = done
    audio.onerror = done
    audio.play().catch(() => {
      done()
      if (run === speakRun) toast('Could not play audio', 'err')
    })
  })
}

/**
 * Read a reply aloud, segment by segment.
 *
 * The gateway synthesizes one request at a time and the free Edge voice cannot
 * stream, so asking it for the whole reply leaves the console silent until the
 * entire message is rendered — measured 26 s for 187 characters and 2-3 minutes
 * (then a hard failure) around 1000. Sentence-sized segments put the first tone
 * on the speaker after the first sentence; the next segment is requested while
 * the current one plays, so they join without a gap.
 * @param {string} text
 */
async function speakText(text) {
  const t = String(text || '').trim()
  if (!t) return
  if (demo) { toast('Speak is unavailable in demo mode'); return }
  stopSpeaking()
  const run = speakRun
  speakWarned = false
  // Clean the markdown-ish text down to something TTS reads well.
  const plain = t.replace(/```[\s\S]*?```/g, ' code block ').replace(/[*_`#>]/g, '').slice(0, 8000)
  const segments = speechSegments(plain)
  if (!segments.length) return
  speakActiveKey = t
  refreshSpeakButtons()
  /** @type {Promise<string | null>} */
  let ahead = synthesizeSpeech(segments[0], run)
  for (let i = 0; i < segments.length; i++) {
    const current = ahead
    ahead = i + 1 < segments.length ? synthesizeSpeech(segments[i + 1], run) : Promise.resolve(null)
    const url = await current
    if (run !== speakRun) return
    if (!url) continue
    await playSpeechSegment(url, run)
    if (run !== speakRun) return
  }
  // Finished naturally (not stopped/replaced by a newer run): relight as Speak.
  if (run === speakRun) { speakActiveKey = null; refreshSpeakButtons() }
}

/**
 * @param {string} s
 * @returns {string}
 */
function cssEscape(s) { return String(s).replace(/["\\]/g, '\\$&') }

function scrollTranscript() {
  const body = $('#transcript')
  if (body) body.scrollTop = body.scrollHeight
}

/**
 * @param {boolean} busy
 */
function setBusy(busy) {
  state.streaming = busy
  const lamp = $('#lamp-busy'); if (lamp) lamp.className = 'lamp ' + (busy ? 'on amber' : '')
  const st = $('#tx-status'); if (st) st.textContent = busy ? 'transmitting…' : 'idle'
  const stop = /** @type {HTMLButtonElement} */($('#btn-stop')); if (stop) stop.disabled = !busy
}

function paintModel() {
  const model = state.info?.model || state.ready?.skin?.name || '—'
  const rd = $('#rd-model'); if (rd) rd.textContent = model ? String(model).split('/').pop() || '—' : '—'
  const chip = $('#comms-model'); if (chip) chip.textContent = model || '—'
}

// ── sessions ────────────────────────────────────────────────────────────────
async function refreshSessions() {
  try {
    // The gateway serves TWO disjoint feeds for `session.list`:
    //   - default (`scope: 'live'`): the sessions currently open — the newest,
    //     still-running ones (the current chat included);
    //   - `scope: 'stored'`: the finished archive.
    // Neither alone is the log archive: live-only showed a handful, stored-only
    // dropped every session still in progress. Fetch both and merge (dedupe by
    // id), newest first — the card shows `started_at`, so sort on it.
    const [live, stored] = await Promise.all([
      gw.request('session.list', { limit: 60 }).catch(() => ({ sessions: [] })),
      gw.request('session.list', { limit: 60, scope: 'stored' }).catch(() => ({ sessions: [] })),
    ])
    const byId = new Map()
    for (const s of [...(live.sessions || []), ...(stored.sessions || [])]) {
      if (s && s.id && !byId.has(s.id)) byId.set(s.id, s)
    }
    state.sessions = [...byId.values()].sort((a, b) => (b.started_at || 0) - (a.started_at || 0))
    if (state.view === 'sessions') renderView()
  } catch (e) { /* transient */ }
}

/**
 * `session.resume` with the display projection, which returns renderer-ready rows
 * (`text` plus tool `args`/`context`). A gateway that does not accept the
 * projection param (older builds refuse unknown keys with `invalid_params`) falls
 * back to the minimal closed key set; hydration then reads the raw `content`.
 * @param {string} id
 */
async function resumeOn(id) {
  try {
    return await gw.request('session.resume', { session_id: id, display_projection: true }, 60_000)
  } catch (e) {
    if (!/invalid[_ ]?params/i.test(errMsg(e))) throw e
    return await gw.request('session.resume', { session_id: id }, 60_000)
  }
}

/**
 * Seed (or clear) the telemetry meters from a resume's `info.usage`, so an opened
 * session shows its own counters instead of a stale or blank meter set.
 * @param {any} info
 */
function applyUsage(info) {
  const usage = info && info.usage
  state.usage = usage && typeof usage === 'object' ? { usage } : null
  renderMeters()
}

/**
 * @param {string} id
 */
async function resumeSession(id) {
  try {
    toast('Opening session…')
    const res = await resumeOn(id)
    state.sessionId = res.session_id
    state.storedId = res.stored_session_id || res.resumed || id
    state.info = res.info || null
    // The Telemetry column is per-channel: clear the previous channel's feed,
    // meters and tool activity before hydrating this channel's own rows (so the
    // resumed channel's tool cards, rebuilt below, are kept).
    resetTelemetry()
    hydrateTranscript(res.display_messages || res.messages || [])
    applyUsage(res.info)
    setView('comms')
    paintSessionChrome()
    scrollTranscript()
  } catch (e) {
    toast(`Could not open session: ${errMsg(e)}`, 'err')
  }
}

async function newSession() {
  try {
    const res = await gw.request('session.create', { source: 'desktop' })
    state.sessionId = res.session_id
    state.storedId = res.stored_session_id || res.session_id
    state.info = res.info || null
    state.messages = []
    // A fresh channel starts with an empty Telemetry column — nothing from the
    // previous channel (feed, meters, used tools) may carry over.
    resetTelemetry()
    setView('comms')
    paintSessionChrome()
    scrollTranscript()
    $('#composer-input')?.focus()
  } catch (e) {
    toast(`Could not create session: ${errMsg(e)}`, 'err')
  }
}

/**
 * @param {any[]} messages
 */
function hydrateTranscript(messages) {
  state.messages = []
  state.tools = new Map()
  for (const m of messages) {
    // The canonical `messages` rows keep the text in `content`; the display
    // projection (`display_messages`) exposes it as `text` (plus tool args).
    const text = typeof m.text === 'string' ? m.text : (typeof m.content === 'string' ? m.content : '')
    if (m.role === 'user') state.messages.push({ role: 'user', text, ts: m.timestamp })
    else if (m.role === 'assistant') {
      if ((text && text.trim()) || m.reasoning || m.reasoning_content) state.messages.push({ role: 'assistant', text, reasoning: m.reasoning || m.reasoning_content || '', ts: m.timestamp })
    } else if (m.role === 'tool') {
      const id = m.tool_call_id || m._tool_call_uid
      state.tools.set(id, { id, name: m.name || m.tool_name, context: m.context, args: m.args, status: 'done', ts: m.timestamp })
    }
  }
  // Arm the replay guard on the last hydrated assistant message: a gateway that
  // re-sends this message's deltas after a reconnect now consumes them here.
  if (state.messages.length) {
    const lastMsg = state.messages[state.messages.length - 1]
    if (lastMsg.role === 'assistant') lastMsg.replayPos = 0
  }
}

function paintSessionChrome() {
  const rd = $('#rd-session'); if (rd) rd.textContent = state.sessionId ? shortId(state.sessionId) : '—'
  paintModel()
}

/**
 * @param {string} sid
 * @param {string} title
 */
function updateSessionTitle(sid, title) {
  const s = state.sessions.find((x) => x.id === sid || x.id === state.storedId)
  if (s) s.title = title
  if (state.view === 'sessions') renderView()
}

// ── voice input ─────────────────────────────────────────────────────────────
// Record the microphone with MediaRecorder and let the Hermes backend transcribe
// it (POST /api/audio/transcribe, proxied by the bridge with the session token).
// This works in any browser — unlike the Web Speech API, which is unavailable in
// Brave/Chromium and unreliable in Safari — because transcription runs
// server-side with the profile's configured STT provider. The transcript is
// inserted into the composer for review before sending.
/** @type {MediaRecorder | null} */
let recorder = null
/** @type {MediaStream | null} */
let micStream = null
let recording = false
/** @type {Blob[]} */
let recordedChunks = []
/** @type {string} */
let recordMime = ''
let recordedAt = 0

function canRecordVoice() {
  return typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
}

function pickRecordMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return ''
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac']
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
}

function releaseMic() {
  if (micStream) { for (const t of micStream.getTracks()) try { t.stop() } catch {} micStream = null }
}

/**
 * @param {'' | 'recording' | 'transcribing'} phase
 */
function updateVoiceUi(phase) {
  voicePhase = phase
  const composer = document.querySelector('.composer')
  if (composer) composer.classList.toggle('listening', phase === 'recording')
  paintInput()
}

async function startRecording() {
  if (!canRecordVoice()) { toast('Voice recording is not supported in this browser', 'err'); return }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
      toast('Microphone blocked. Voice needs HTTPS or http://localhost', 'err')
    } else {
      toast(`Could not open the microphone: ${e instanceof DOMException ? e.name : errMsg(e)}`, 'err')
    }
    return
  }
  recordMime = pickRecordMime()
  try {
    recorder = recordMime ? new MediaRecorder(micStream, { mimeType: recordMime }) : new MediaRecorder(micStream)
  } catch (e) {
    releaseMic()
    toast('Could not start recording', 'err')
    return
  }
  recordedChunks = []
  recordedAt = Date.now()
  recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) recordedChunks.push(ev.data) }
  recorder.onerror = () => { toast('Recording error', 'err') }
  recorder.onstop = () => { finishRecording() }
  // A timeslice flushes chunks periodically so the container is well-formed even
  // if the clip is cut short; some decoders (faster-whisper/av) reject truncated webm.
  recorder.start(1000)
  recording = true
  updateVoiceUi('recording')
}

/**
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('could not read the recording'))
    reader.readAsDataURL(blob)
  })
}

async function finishRecording() {
  recording = false
  releaseMic()
  const seconds = recordedAt ? (Date.now() - recordedAt) / 1000 : 0
  const chunks = recordedChunks
  recordedChunks = []
  const type = (recordMime ? recordMime.split(';')[0] : chunks[0]?.type) || 'audio/webm'
  const blob = new Blob(chunks, { type })
  if (!blob.size) { updateVoiceUi(''); toast('No audio was recorded'); return }
  if (seconds < 0.4) { updateVoiceUi(''); toast('Recording too short — hold the button and speak'); return }
  updateVoiceUi('transcribing')
  try {
    const dataUrl = await blobToDataUrl(blob)
    const res = await api('/api/audio/transcribe', {
      method: 'POST',
      body: JSON.stringify({ data_url: dataUrl, mime_type: type }),
    })
    const text = res && res.transcript ? String(res.transcript).trim() : ''
    if (!text) { toast('No speech detected — check your microphone input'); return }
    insertTranscript(text)
    toast('Transcribed — review and press Transmit', 'ok')
  } catch (e) {
    toast(`Transcription failed: ${errMsg(e)}`, 'err')
  } finally {
    updateVoiceUi('')
  }
}

/**
 * @param {string} text
 */
function insertTranscript(text) {
  const ta = /** @type {HTMLTextAreaElement | null} */($('#composer-input'))
  if (!ta) return
  const needsSpace = ta.value.length > 0 && !/\s$/.test(ta.value)
  ta.value = (needsSpace ? ta.value + ' ' : ta.value) + text + ' '
  autoGrow(ta)
  ta.focus()
}

function toggleVoice() {
  if (recording) { try { recorder?.stop() } catch {} return }
  startRecording()
}

function stopVoice() {
  if (recording) try { recorder?.stop() } catch {}
}

// ── composer ────────────────────────────────────────────────────────────────
async function send() {
  const ta = /** @type {HTMLTextAreaElement | null} */($('#composer-input'))
  if (!ta) return
  const typed = ta.value.trim()
  const atts = state.attachments
  if (!typed && !atts.length) return
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission() } catch { /* ignore */ }
  if (!state.sessionId) {
    await newSession()
    if (!state.sessionId) return
  }
  const wireText = [typed, ...atts.map((a) => a.appendText)].filter(Boolean).join('\n')
  const displayText = typed || atts.map((a) => a.name).join(', ')
  ta.value = ''
  autoGrow(ta)
  saveDraft('')
  if (typed) { inputHistory.push(typed); if (inputHistory.length > 50) inputHistory.shift() }
  historyIndex = -1
  state.attachments = []
  renderAttachments()
  state.messages.push({ role: 'user', text: displayText, ts: Date.now() / 1000 })
  appendMessageNode(state.messages.length - 1)
  scrollTranscript()
  try {
    setBusy(true)
    // The owner requires a client-side admission key on `prompt.submit` (`submission_id`,
    // wire code 4001 `invalid_params` without it). One id per message: the owner dedupes on
    // it, so a redelivered frame cannot run the same order twice.
    await gw.request('prompt.submit', {
      session_id: state.sessionId,
      text: wireText,
      submission_id: submissionId(),
    }, 300_000)
    sfxPlay('send')
  } catch (e) {
    setBusy(false)
    toast(`Transmission failed: ${errMsg(e)}`, 'err')
  }
}

/** Admission key for `prompt.submit`: `crypto.randomUUID` where available, else a random fallback. */
function submissionId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch { /* fall through */ }
  return `lcars-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

async function stop() {
  if (!state.sessionId) return
  try {
    await gw.request('session.interrupt', { session_id: state.sessionId })
    toast('Interrupt sent')
  } catch (e) { toast(`Stop failed: ${errMsg(e)}`, 'err') }
}

// ── views ───────────────────────────────────────────────────────────────────
/**
 * @param {string} v
 */
function setView(v) {
  if (v !== state.view) sfxPlay('switch')
  state.view = v
  document.querySelectorAll('.nav[data-view]').forEach((n) => n.classList.toggle('active', (/** @type {HTMLElement} */(n)).dataset.view === v))
  renderView()
}

/** @type {ReturnType<typeof setInterval> | 0} */
let sysLogTimer = 0

function renderView() {
  const main = $('#main')
  if (!main) return
  if (sysLogTimer) { clearInterval(sysLogTimer); sysLogTimer = 0 }
  main.innerHTML = ''
  if (state.view === 'comms') return renderComms(main)
  if (state.view === 'sessions') return renderSessions(main)
  if (state.view === 'systems') return renderSystems(main)
  if (state.view === 'models') return renderModels(main)
  if (state.view === 'files') return renderFiles(main)
  if (state.view === 'about') return renderAbout(main)
}

/**
 * @param {string} title
 * @param {string} crumb
 * @param {Node[]} right
 * @returns {HTMLElement}
 */
function strap(title, crumb, ...right) {
  return h('div', { class: 'strap' },
    h('span', { class: 'strap__title' }, title),
    h('span', { class: 'strap__crumb' }, crumb),
    h('span', { class: 'strap__spacer' }),
    ...right,
  )
}

/**
 * @param {HTMLElement} main
 */
function renderComms(main) {
  main.append(
    strap('Comms', 'Subspace channel · text', 
      h('button', { class: 'chip lav chip--act', id: 'comms-model', type: 'button', title: 'Change the model for this channel', onclick: openChannelModel }, state.info?.model || '—'),
      h('button', { class: 'btn btn--sm btn--blue', onclick: newSession }, 'New channel'),
      h('button', { class: 'btn btn--sm btn--red', id: 'btn-stop', onclick: stop, disabled: !state.streaming }, 'Stop'),
    ),
    h('div', { class: `workspace workspace--comms${state.commsPreview ? ' has-preview' : ''}`, id: 'comms-ws', style: `--preview-w:${state.commsPreviewW}px` },
      h('section', { class: 'panel panel--transcript' },
        h('div', { class: 'panel__bar' },
          h('span', { class: 'panel__tag' }, 'Transcript'),
          h('span', { class: 'panel__label' }, state.storedId ? shortId(state.storedId) : 'no channel'),
          h('span', { class: 'panel__spacer' }),
          h('span', { class: 'panel__label', id: 'tx-status' }, state.streaming ? 'transmitting…' : 'idle'),
        ),
        h('div', { class: 'panel__body', id: 'transcript' }, h('div', { class: 'transcript', id: 'transcript-inner' })),
        composer(),
      ),
      h('div', { class: 'splitter', id: 'comms-split', title: 'Drag to resize', onpointerdown: startSplitDrag }),
      h('aside', { class: 'workspace__side panel panel--preview' },
        h('div', { class: 'panel__bar' },
          h('span', { class: 'panel__tag' }, 'Preview'),
          h('span', { class: 'panel__spacer' }),
          h('button', { class: 'btn btn--sm btn--ghost', id: 'comms-preview-close', title: 'Close the preview', onclick: closeCommsPreview }, 'Close'),
        ),
        h('div', { class: 'panel__body' }, h('div', { class: 'filepreview', id: 'comms-preview' })),
      ),
      h('aside', { class: 'workspace__side panel panel--telemetry' },
        h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Telemetry'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, 'live')),
        h('div', { class: 'panel__body' },
          h('div', { class: 'meter', id: 'meters' }),
          h('div', { class: 'feed', id: 'feed' }),
          h('div', { class: 'tools', id: 'tools' },
            h('div', { class: 'panel__label' }, 'Tool activity'),
            h('div', { class: 'toolfeed', id: 'toolfeed' }),
          ),
        ),
      ),
    ),
  )
  renderTranscript()
  renderFeed()
  renderMeters()
  renderToolActivity()
  paintCommsPreview()
  paintModel()
  setBusy(state.streaming)
}

/**
 * @returns {HTMLElement}
 */
// ── composer draft + history ────────────────────────────────────────────────
const DRAFT_PREFIX = 'hermes.draft:'
/** @type {string[]} */
let inputHistory = []
let historyIndex = -1

function draftKey() { return DRAFT_PREFIX + (state.storedId || state.sessionId || 'new') }
/** @param {string} v */
function saveDraft(v) { try { if (v) localStorage.setItem(draftKey(), v); else localStorage.removeItem(draftKey()) } catch { /* private mode */ } }

// Voice recording phase, mirrored from updateVoiceUi so paintInput can reflect
// it onto the Input menu trigger (red "Stop") and its menu item.
/** @type {'' | 'recording' | 'transcribing'} */
let voicePhase = ''

/** Repaint the Input menu (keypad + voice) from state.keypad / voicePhase. */
function paintInput() {
  const kp = $('#btn-keypad')
  if (kp) {
    kp.classList.toggle('on', state.keypad)
    kp.setAttribute('aria-pressed', String(state.keypad))
    kp.textContent = state.keypad ? 'Keypad · On' : 'Keypad'
  }
  const vc = $('#btn-voice')
  if (vc) {
    vc.classList.toggle('listening', voicePhase === 'recording')
    vc.textContent = voicePhase === 'recording' ? 'Stop' : voicePhase === 'transcribing' ? 'Transcribing…' : 'Voice'
  }
  const trigger = $('#btn-input')
  if (trigger) {
    const rec = voicePhase === 'recording'
    const on = state.keypad || rec || voicePhase === 'transcribing'
    trigger.classList.toggle('on', on)
    trigger.classList.toggle('listening', rec)
    const lbl = trigger.querySelector('.composer__label')
    if (lbl) lbl.textContent = rec ? 'Stop' : voicePhase === 'transcribing' ? 'Transcribing' : 'Input'
  }
}

// The composer is rebuilt on every Comms render, so the outside-click / Esc
// dismissal for the composer menus (Attach / Input) is installed exactly once
// at document level, closing any open pop whose wrapper is not the click target.
let composerDismissReady = false
function installComposerDismiss() {
  if (composerDismissReady) return
  composerDismissReady = true
  const closePop = (/** @type {Element} */ pop) => {
    if (/** @type {HTMLElement} */ (pop).hidden) return
    /** @type {HTMLElement} */ (pop).hidden = true
    const trigger = pop.parentElement && pop.parentElement.querySelector('.composer__tool--menu')
    if (trigger) { trigger.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false') }
  }
  document.addEventListener('pointerdown', (e) => {
    document.querySelectorAll('.composer__pop').forEach((pop) => {
      const wrap = pop.parentElement
      if (wrap && wrap.contains(/** @type {Node} */ (e.target))) return
      closePop(pop)
    })
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    document.querySelectorAll('.composer__pop').forEach(closePop)
  })
}

function composer() {
  const ta = /** @type {HTMLTextAreaElement} */(h('textarea', { id: 'composer-input', rows: 1, placeholder: 'Type an order and press Transmit…' }))
  try { ta.value = localStorage.getItem(draftKey()) || '' } catch { /* private mode */ }
  autoGrow(ta)
  /** @type {ReturnType<typeof setTimeout> | 0} */
  let draftTimer = 0
  ta.addEventListener('input', () => {
    autoGrow(ta)
    if (draftTimer) clearTimeout(draftTimer)
    draftTimer = setTimeout(() => saveDraft(ta.value), 250)
  })
  ta.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) { e.preventDefault(); send(); return }
    if (e.key === 'ArrowUp' && ta.selectionStart === 0 && !ta.value.includes('\n')) {
      if (!inputHistory.length) return
      e.preventDefault()
      historyIndex = historyIndex === -1 ? inputHistory.length - 1 : Math.max(0, historyIndex - 1)
      ta.value = inputHistory[historyIndex]
      ta.selectionStart = ta.selectionEnd = ta.value.length
      return
    }
    if (e.key === 'ArrowDown' && historyIndex >= 0) {
      e.preventDefault()
      historyIndex += 1
      if (historyIndex >= inputHistory.length) { historyIndex = -1; ta.value = '' }
      else ta.value = inputHistory[historyIndex]
      ta.selectionStart = ta.selectionEnd = ta.value.length
    }
  })
  ta.addEventListener('paste', (/** @type {ClipboardEvent} */ e) => {
    const files = dataFiles(e.clipboardData)
    if (files.length) { e.preventDefault(); attachFiles(files) }
  })

  const hasVoice = canRecordVoice()
  // Local device picker (iPad photo/files, desktop files). The sheet itself is
  // OS-rendered and cannot be styled; the trigger button is LCARS.
  const devicePicker = /** @type {HTMLInputElement} */(h('input', { id: 'composer-device', type: 'file', multiple: '', style: 'display:none' }))
  devicePicker.addEventListener('change', () => { attachFiles(devicePicker.files); devicePicker.value = '' })

  const keypad = h('div', { class: 'keypad', id: 'composer-keypad' })
  // Tapping a key must not steal focus from the textarea (else the native
  // keyboard would reopen) — suppress the default focus shift, act on click.
  keypad.addEventListener('pointerdown', (e) => e.preventDefault())
  keypad.addEventListener('click', (e) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('.keypad__key'))
    if (!b) return
    sfxPlay('tap')
    keypadPress(b.dataset.k || '', b.dataset.ch)
  })

  // Composer menus — one compact trigger per group of secondary controls,
  // matching the LCARS pill style. Open state is read from the DOM
  // (`pop[hidden]`) so the document-level dismiss in installComposerDismiss
  // stays in sync with the trigger.
  /**
   * @param {string} id
   * @param {string} label
   * @param {string} title
   * @param {(HTMLElement | '')[]} items
   * @param {(trigger: HTMLButtonElement) => boolean} [intercept] return true to
   *   swallow the trigger click (e.g. the Input trigger stops a live recording)
   */
  function buildMenu(id, label, title, items, intercept) {
    const pop = h('div', { class: 'composer__pop', id, hidden: '' }, ...items)
    const labelEl = h('span', { class: 'composer__label' }, label)
    const trigger = /** @type {HTMLButtonElement} */(h('button', {
      class: 'composer__tool composer__tool--menu', id, type: 'button', title,
      'aria-haspopup': 'true', 'aria-expanded': 'false',
    }, labelEl, h('span', { class: 'composer__caret', 'aria-hidden': 'true' }, '▾')))
    const wrap = h('div', { class: 'composer__menu' }, trigger, pop)
    /** @param {boolean} open */
    const setOpen = (open) => {
      pop.hidden = !open
      trigger.setAttribute('aria-expanded', String(open))
      trigger.classList.toggle('open', open)
    }
    // A trigger click opens/closes unless the caller intercepts it.
    trigger.addEventListener('click', (/** @type {MouseEvent} */ e) => {
      e.stopPropagation()
      if (intercept && intercept(trigger)) return
      setOpen(pop.hasAttribute('hidden'))
    })
    // Any item click runs its handler, then closes the menu.
    pop.addEventListener('click', (/** @type {MouseEvent} */ e) => {
      if (/** @type {Element} */(e.target).closest('.composer__pop-item')) setOpen(false)
    })
    return wrap
  }

  // Attach menu — replaces the old Library + Device buttons (both just "attach
  // a file"; Library browses the backend's managed files, Device opens the OS
  // file sheet).
  const attachMenu = buildMenu('btn-attach', 'Attach', 'Attach a file — from the managed library or this device', [
    h('button', { class: 'composer__pop-item', id: 'btn-library', type: 'button', onclick: openFilePicker }, 'Library'),
    h('button', { class: 'composer__pop-item', id: 'btn-device', type: 'button', onclick: () => devicePicker.click() }, 'Device'),
  ])

  // Input menu — combines the Keypad toggle and Voice input. The trigger
  // reflects state: highlight when the keypad is on, and a red "Stop" while
  // recording (a click then stops recording instead of opening the menu).
  /** @type {(HTMLElement | '')[]} */
  const inputItems = [
    h('button', { class: 'composer__pop-item', id: 'btn-keypad', type: 'button', 'aria-pressed': String(state.keypad), onclick: toggleKeypad }, 'Keypad'),
  ]
  if (hasVoice) inputItems.push(h('button', { class: 'composer__pop-item', id: 'btn-voice', type: 'button', onclick: toggleVoice }, 'Voice'))
  const inputMenu = buildMenu('btn-input', 'Input', 'Text input — LCARS on-screen keypad or voice', inputItems,
    () => { if (voicePhase === 'recording') { toggleVoice(); return true } return false })
  installComposerDismiss()

  const el = h('div', { class: 'composer' },
    keypad,
    h('div', { class: 'composer__bar' },
      h('div', { class: 'composer__field' },
        h('div', { class: 'composer__atts', id: 'composer-atts' }),
        ta,
      ),
      h('div', { class: 'composer__actions' },
        inputMenu,
        attachMenu,
        h('button', { class: 'btn', id: 'btn-send', onclick: send }, 'Transmit'),
      ),
    ),
    devicePicker,
  )
  el.addEventListener('dragover', (/** @type {DragEvent} */ e) => { e.preventDefault(); el.classList.add('drag') })
  el.addEventListener('dragleave', (/** @type {DragEvent} */ e) => { if (!el.contains(/** @type {Node} */(e.relatedTarget))) el.classList.remove('drag') })
  el.addEventListener('drop', (/** @type {DragEvent} */ e) => {
    e.preventDefault()
    el.classList.remove('drag')
    const files = dataFiles(e.dataTransfer)
    if (files.length) attachFiles(files)
  })
  queueMicrotask(renderAttachments)
  queueMicrotask(() => applyKeypad(false))
  return el
}

// ── LCARS on-screen keypad (tablet input) ───────────────────────────────────
// A touch keypad drawn entirely from LCARS primitives, for iPads/tablets where
// the OS keyboard itself cannot be themed. It is toggled on/off (persisted);
// while on, the composer textarea runs with inputmode="none" so the native
// keyboard never appears and every keystroke is routed through the LCARS keys.
/** @typedef {{ k?: string, t?: string, w?: number } | string} KeySpec */
/** @type {Record<string, KeySpec[][]>} */
const KEYPAD_ROWS = {
  abc: [
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    [{ k: 'shift', t: '⇧', w: 1.6 }, 'z', 'x', 'c', 'v', 'b', 'n', 'm', { k: 'back', t: '⌫', w: 1.6 }],
    [{ k: 'num', t: '?123', w: 2 }, ',', { k: 'space', w: 5 }, '.', { k: 'enter', t: '↵', w: 2 }],
  ],
  num: [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['-', '/', ':', ';', '(', ')', '$', '&', '@', '"'],
    ['#', '%', '+', '=', '*', '!', '?', "'", { k: 'back', t: '⌫', w: 1.6 }],
    [{ k: 'abc', t: 'ABC', w: 2 }, ',', { k: 'space', w: 5 }, '.', { k: 'enter', t: '↵', w: 2 }],
  ],
}
let keypadLayer = 'abc'
let keypadShift = false

/**
 * @param {number} [w]
 * @returns {string}
 */
const keypadWidthClass = (w) => (w === 1.6 ? ' keypad__key--w16' : w === 2 ? ' keypad__key--w2' : w === 5 ? ' keypad__key--w5' : '')

/** Rebuild the keypad keys for the current layer / shift state. */
function renderKeypad() {
  const pad = $('#composer-keypad')
  if (!pad) return
  pad.innerHTML = ''
  for (const row of KEYPAD_ROWS[keypadLayer] || []) {
    const r = h('div', { class: 'keypad__row' })
    for (const spec of row) {
      const s = typeof spec === 'string' ? { t: spec } : spec
      const label = s.k === 'space' ? 'SPACE' : (keypadShift && s.t && /^[a-z]$/.test(s.t) ? s.t.toUpperCase() : (s.t ?? ''))
      const on = (s.k === 'shift' && keypadShift) || (s.k === keypadLayer)
      const cls = 'keypad__key'
        + (s.k ? ' keypad__key--fn' : '')
        + (s.k === 'shift' || s.k === 'back' || s.k === 'enter' ? ' keypad__key--accent' : '')
        + (s.k === 'space' ? ' keypad__key--space' : '')
        + keypadWidthClass(s.w)
        + (on ? ' on' : '')
      r.append(h('button', {
        class: cls, type: 'button',
        'data-ch': typeof spec === 'string' ? spec : undefined,
        'data-k': s.k || undefined,
        title: s.k === 'space' ? 'Space' : label,
        'aria-label': s.k === 'space' ? 'Space' : label,
      }, label))
    }
    pad.append(r)
  }
}

/**
 * Insert text at the caret of the composer textarea, then keep focus so the
 * caret stays usable. Firing an `input` event keeps autoGrow + draft saving.
 * @param {string} text
 */
function keypadInsert(text) {
  const ta = /** @type {HTMLTextAreaElement | null} */ ($('#composer-input'))
  if (!ta) return
  const s = ta.selectionStart ?? ta.value.length
  const e = ta.selectionEnd ?? s
  ta.value = ta.value.slice(0, s) + text + ta.value.slice(e)
  const pos = s + text.length
  ta.selectionStart = ta.selectionEnd = pos
  ta.dispatchEvent(new Event('input', { bubbles: true }))
  ta.focus()
}

function keypadBackspace() {
  const ta = /** @type {HTMLTextAreaElement | null} */ ($('#composer-input'))
  if (!ta) return
  let s = ta.selectionStart ?? 0
  const e = ta.selectionEnd ?? 0
  if (s === e) { if (s === 0) return; s -= 1 }
  ta.value = ta.value.slice(0, s) + ta.value.slice(e)
  ta.selectionStart = ta.selectionEnd = s
  ta.dispatchEvent(new Event('input', { bubbles: true }))
  ta.focus()
}

/**
 * @param {string} k   function-key id (shift / num / abc / back / space / enter)
 * @param {string} [ch] the literal character for a plain key
 */
function keypadPress(k, ch) {
  if (k === 'shift') { keypadShift = !keypadShift; renderKeypad(); return }
  if (k === 'num' || k === 'abc') { keypadLayer = k; renderKeypad(); return }
  if (k === 'back') { keypadBackspace(); return }
  if (k === 'space') { keypadInsert(' '); return }
  if (k === 'enter') { keypadInsert('\n'); return }
  if (typeof ch === 'string') {
    let text = ch
    if (keypadShift && /^[a-z]$/.test(text)) { text = text.toUpperCase(); keypadShift = false; renderKeypad() }
    keypadInsert(text)
  }
}

/**
 * Reflect state.keypad onto the DOM: the docked keypad, the textarea's
 * inputmode (native keyboard off) and the toggle button.
 * @param {boolean} [focus] focus the textarea (only for a user-initiated toggle)
 */
function applyKeypad(focus = false) {
  const ta = /** @type {HTMLTextAreaElement | null} */ ($('#composer-input'))
  const pad = $('#composer-keypad')
  if (pad) pad.classList.toggle('on', state.keypad)
  if (ta) ta.setAttribute('inputmode', state.keypad ? 'none' : 'text')
  paintInput()
  if (state.keypad) {
    keypadLayer = 'abc'
    keypadShift = false
    renderKeypad()
    if (focus && ta) ta.focus()
  }
}

/** @param {boolean} on */
function setKeypad(on) {
  state.keypad = Boolean(on)
  try { localStorage.setItem('hermes.keypad', state.keypad ? '1' : '0') } catch { /* private mode */ }
  applyKeypad(true)
  sfxPlay('switch')
}

function toggleKeypad() { setKeypad(!state.keypad) }

// ── reduced motion (display preference) ─────────────────────────────────────
/** Does the OS ask for reduced motion? */
function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/** Reflect the reduced-motion preference onto the document. */
function applyReducedMotion() {
  document.body.classList.toggle('reduced-motion', Boolean(state.reducedMotion))
}

/**
 * Set and persist the reduced-motion preference (drives the CSS that mutes
 * transitions/animations across the console).
 * @param {boolean} on
 */
function setReducedMotion(on) {
  state.reducedMotion = Boolean(on)
  try { localStorage.setItem('hermes.reducedMotion', state.reducedMotion ? '1' : '0') } catch { /* private mode */ }
  applyReducedMotion()
  sfxPlay('switch')
}

// ── attachments ─────────────────────────────────────────────────────────────
// Pull files out of a clipboard/drop DataTransfer. Screenshots copied from the OS
// clipboard often surface only as items (kind "file") with DataTransfer.files empty
// on some platforms, so fall back to the item list.
/**
 * @param {DataTransfer | null} dt
 * @returns {File[]}
 */
function dataFiles(dt) {
  if (!dt) return []
  const direct = [...(dt.files || [])]
  if (direct.length) return direct
  /** @type {File[]} */
  const out = []
  for (const item of dt.items || []) {
    if (item && item.kind === 'file' && typeof item.getAsFile === 'function') {
      const f = item.getAsFile()
      if (f) out.push(f)
    }
  }
  return out
}

/**
 * @param {File} file
 * @returns {Promise<string>}
 */
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('could not read file'))
    reader.readAsDataURL(file)
  })
}

/**
 * @param {number} bytes
 * @returns {string}
 */
function humanSize(bytes) {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

async function ensureSession() {
  if (state.sessionId) return true
  await newSession()
  return Boolean(state.sessionId)
}

let attaching = 0
/**
 * @param {FileList | File[] | null} fileList
 */
async function attachFiles(fileList) {
  const files = [...(fileList || [])]
  if (!files.length) return
  if (!demo && !(await ensureSession())) return
  for (const file of files) {
    const isImage = file.type.startsWith('image/')
    const name = file.name || (isImage ? 'screenshot.png' : 'attachment')
    if (file.size > MAX_ATTACH_BYTES) {
      toast(`${name} is too large (max ${humanSize(MAX_ATTACH_BYTES)})`, 'err')
      continue
    }
    if (demo) {
      state.attachments.push({ id: `a${Date.now()}${Math.random().toString(36).slice(2)}`, kind: isImage ? 'image' : 'file', name, appendText: `[User attached ${isImage ? 'image' : 'file'}: ${name}]` })
      renderAttachments()
      continue
    }
    attaching += 1
    renderAttachments()
    try {
      const dataUrl = await fileToDataUrl(file)
      if (isImage) {
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
        const res = await gw.request('image.attach_bytes', { session_id: state.sessionId, content_base64: base64, filename: name }, ATTACH_TIMEOUT)
        state.attachments.push({ id: `a${Date.now()}${Math.random().toString(36).slice(2)}`, kind: 'image', name: res.name || name, path: res.path, appendText: res.text || `[User attached image: ${name}]` })
      } else {
        const res = await gw.request('file.attach', { session_id: state.sessionId, data_url: dataUrl, name }, ATTACH_TIMEOUT)
        state.attachments.push({ id: `a${Date.now()}${Math.random().toString(36).slice(2)}`, kind: 'file', name: res.name || name, appendText: res.ref_text || `@file:${res.path}` })
      }
      toast(`Attached ${name}`, 'ok')
    } catch (e) {
      toast(`Attach failed: ${errMsg(e)}`, 'err')
    } finally {
      attaching -= 1
      renderAttachments()
    }
  }
}

/**
 * @param {string} id
 */
async function removeAttachment(id) {
  const gone = state.attachments.find((a) => a.id === id)
  state.attachments = state.attachments.filter((a) => a.id !== id)
  renderAttachments()
  if (gone && gone.kind === 'image' && gone.path && state.sessionId && !demo) {
    try { await gw.request('image.detach', { session_id: state.sessionId, path: gone.path }) } catch {}
  }
}

function renderAttachments() {
  const holder = $('#composer-atts')
  if (!holder) return
  holder.innerHTML = ''
  const busy = attaching > 0
  if (!state.attachments.length && !busy) { holder.classList.remove('has'); return }
  holder.classList.add('has')
  for (const a of state.attachments) {
    holder.append(h('span', { class: `att att--${a.kind}` },
      h('span', { class: 'att__ico', html: a.kind === 'image' ? SVG_IMG : SVG_FILE }),
      h('span', { class: 'att__name', title: a.name }, a.name),
      h('button', { class: 'att__x', title: 'Remove', html: SVG_X, onclick: () => removeAttachment(a.id) }),
    ))
  }
  if (busy) holder.append(h('span', { class: 'att att--busy' }, 'staging…'))
}

// LCARS file picker: browse the backend's managed library and attach a file
// (instead of relying only on the OS file dialog / drag-drop).
async function openFilePicker() {
  if (demo) { toast('File library is unavailable in demo mode'); return }
  const crumbBox = h('div', { class: 'crumbs' })
  const listBox = h('div', { class: 'filelist' })
  const scrim = h('div', { class: 'scrim', onclick: (/** @type {MouseEvent} */ e) => { if (e.target === scrim) scrim.remove() } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal__bar' }, 'Attach from library'),
      h('div', { class: 'modal__body' },
        crumbBox,
        h('div', { class: 'pickerbody' }, listBox),
        h('div', { class: 'hint' }, 'Choose a file to attach it to your next message.'),
        h('div', { class: 'modal__actions' }, h('button', { class: 'btn btn--ghost', onclick: () => scrim.remove() }, 'Cancel')),
      ),
    ),
  )
  /**
   * @param {string} path
   */
  const load = async (path) => {
    let data
    try {
      data = await api(path ? `/api/files?path=${encodeURIComponent(path)}` : '/api/files')
    } catch (err) { toast(`Files: ${errMsg(err)}`, 'err'); return }
    const cur = data && data.path ? String(data.path) : ''
    const root = data && (data.locked_root || data.root) ? String(data.locked_root || data.root) : null
    const entries = data && Array.isArray(data.entries) ? data.entries : []
    const segs = crumbsFor(cur, root)
    crumbBox.textContent = ''
    segs.forEach((s, i) => {
      const last = i === segs.length - 1
      crumbBox.append(h('button', { class: `crumb${last ? ' crumb--cur' : ''}`, title: s.path, disabled: last, onclick: () => { if (!last) load(s.path) } }, s.label))
      if (!last) crumbBox.append(h('span', { class: 'crumb__sep' }, '›'))
    })
    listBox.textContent = ''
    if (!entries.length) { listBox.append(h('div', { class: 'syslog__empty' }, '(empty directory)')); return }
    for (const e of entries) {
      const kind = e.is_directory ? 'dir' : (e.mime_type || '').startsWith('image/') ? 'img' : 'file'
      listBox.append(h('button', { class: `filerow filerow--${kind}`, title: e.path, onclick: () => { if (e.is_directory) load(e.path); else attachLibraryEntry(e).then(() => scrim.remove()) } },
        h('span', { class: 'filerow__name' }, (e.is_directory ? '▸ ' : '') + e.name),
        h('span', { class: 'filerow__size' }, e.is_directory ? 'dir' : humanSize(e.size || 0)),
      ))
    }
  }
  document.body.append(scrim)
  load('')
}

/**
 * @param {FsEntry} e
 */
async function attachLibraryEntry(e) {
  try {
    const res = await api(`/api/files/read?path=${encodeURIComponent(e.path)}`)
    const dataUrl = res.data_url || ''
    const name = res.name || e.name
    const isImage = (res.mime_type || e.mime_type || '').startsWith('image/')
    if (!dataUrl) { toast('Could not read file', 'err'); return }
    if (!(await ensureSession())) return
    const id = `a${Date.now()}${Math.random().toString(36).slice(2)}`
    if (isImage) {
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
      const r = await gw.request('image.attach_bytes', { session_id: state.sessionId, content_base64: base64, filename: name }, ATTACH_TIMEOUT)
      state.attachments.push({ id, kind: 'image', name: r.name || name, path: r.path, appendText: r.text || `[User attached image: ${name}]` })
    } else {
      const r = await gw.request('file.attach', { session_id: state.sessionId, data_url: dataUrl, name }, ATTACH_TIMEOUT)
      state.attachments.push({ id, kind: 'file', name: r.name || name, appendText: r.ref_text || `@file:${r.path}` })
    }
    renderAttachments()
    toast(`Attached ${name}`, 'ok')
  } catch (err) { toast(`Attach failed: ${errMsg(err)}`, 'err') }
}

/**
 * A message is worth showing in the chat only when it has rendered text. Turns
 * that produced only reasoning or tool calls would otherwise leave a blank bubble.
 * @param {Message} m
 * @returns {boolean}
 */
function hasContent(m) {
  return Boolean(m.text && String(m.text).trim())
}

function renderTranscript() {
  const holder = $('#transcript-inner')
  if (!holder) return
  holder.innerHTML = ''
  const visible = state.messages
    .map((m, i) => ({ m, i }))
    .filter(({ m, i }) => hasContent(m) || (state.streaming && i === state.messages.length - 1 && m.role === 'assistant'))
  if (!visible.length) {
    holder.append(h('div', { class: 'empty' },
      h('div', { class: 'warp' }, h('i'), h('i'), h('i'), h('i'), h('i')),
      h('h2', {}, 'Awaiting orders'),
      h('p', {}, state.sessionId ? 'Channel open. Type an order below and transmit.' : 'No channel is open. Select “New channel”, or open one from Sessions.'),
    ))
    return
  }
  for (const { m, i } of visible) holder.append(messageNode(m, i))
}

// Tool activity lives in the Telemetry column (not the chat transcript).
function renderToolActivity() {
  const holder = $('#toolfeed')
  if (!holder) return
  holder.textContent = ''
  for (const card of state.tools.values()) holder.append(toolNode(card, true))
  const sec = $('#tools')
  if (sec) sec.style.display = state.tools.size ? '' : 'none'
}

function renderFeed() {
  const el = $('#feed')
  if (!el) return
  el.innerHTML = ''
  if (!state.feed.length) { el.append(h('div', { class: 'panel__label' }, 'No traffic yet.')); return }
  for (const f of state.feed.slice(0, 30)) {
    el.append(h('div', { class: `feed__item${f.kind === 'reasoning' ? ' feed__item--reasoning' : ''}` },
      h('span', { class: 'feed__t' }, f.t),
      h('span', { class: 'feed__x', html: f.text }),
    ))
  }
}

function renderMeters() {
  const el = $('#meters')
  if (!el) return
  el.innerHTML = ''
  const u = state.usage || {}
  const usage = u.usage || {}
  const ctx = usage.context_used ?? usage.context_tokens ?? u.context_tokens ?? 0
  const len = usage.context_max ?? usage.context_length ?? u.context_length ?? 0
  const pct = len ? Math.min(100, Math.round((ctx / len) * 100)) : (usage.context_percent ?? 0)
  el.append(
    meter('Context', `${fmtNum(ctx)} / ${len ? fmtNum(len) : '—'}`, pct),
    meter('Input tokens', fmtNum(usage.input ?? usage.input_tokens ?? u.input_tokens ?? 0), null, 'lav'),
    meter('Output tokens', fmtNum(usage.output ?? usage.output_tokens ?? u.output_tokens ?? 0), null, 'blue'),
    meter('API calls', fmtNum(usage.calls ?? usage.api_calls ?? u.api_calls ?? 0), null, 'teal'),
  )
}

/**
 * @param {string} label
 * @param {string} value
 * @param {number | null} pct
 * @param {string} [accent]
 * @returns {HTMLElement}
 */
function meter(label, value, pct, accent = '') {
  const row = h('div', { class: 'meter__row' }, h('span', {}, label), h('b', {}, value))
  if (pct == null) return h('div', { style: 'margin-bottom:10px' }, row)
  const cls = pct > 88 ? 'crit' : pct > 66 ? 'warn' : ''
  return h('div', { style: 'margin-bottom:10px' }, row, h('div', { class: 'meter__bar' }, h('div', { class: `meter__fill ${cls}`, style: `width:${pct}%` })))
}

/**
 * Clear the Telemetry column at a channel boundary. The live feed, the meters,
 * the tool activity (used tools) and the amber tool lamp all describe ONE
 * channel, so starting or opening a channel must not carry the previous one's
 * telemetry over. Repaints the panels where they are on screen, so the reset is
 * visible at once (a following setView('comms') re-renders them regardless).
 */
function resetTelemetry() {
  state.feed = []
  state.reasoningLive = null
  state.usage = null
  state.tools = new Map()
  state.toolCount = 0
  $('#lamp-tools')?.classList.remove('on', 'amber')
  renderFeed()
  renderMeters()
  renderToolActivity()
}

/**
 * @param {HTMLElement} main
 */
function renderSessions(main) {
  main.append(
    strap('Sessions', `${state.sessions.length} logs`,
      h('button', { class: 'btn btn--sm btn--blue', onclick: newSession }, 'New channel'),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: refreshSessions }, 'Refresh'),
    ),
    h('section', { class: 'panel', style: 'flex:1' },
      h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Log archive'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, 'select to open')),
      h('div', { class: 'panel__bar panel__bar--search' },
        h('span', { class: 'filesearch' },
          h('span', { class: 'filesearch__icon', html: SVG_SEARCH }),
          h('input', {
            class: 'filesearch__input', id: 'sessions-search', type: 'text', spellcheck: 'false',
            placeholder: 'Search title, preview, source…', value: state.sessionsQuery,
            oninput: (/** @type {Event} */ e) => setSessionsQuery(/** @type {HTMLInputElement} */(e.target).value),
            onkeydown: (/** @type {KeyboardEvent} */ e) => {
              if (e.key === 'Escape') { clearSessionsFilters(); /** @type {HTMLInputElement | null} */($('#sessions-search'))?.focus() }
              else if (e.key === 'Enter') { const rows = sessionsFiltered(); if (rows.length) { e.preventDefault(); resumeSession(rows[0].id) } }
            },
          }),
          h('button', { class: 'filesearch__clear', id: 'sessions-search-clear', title: 'Clear search & filters', hidden: !sessionsFilterActive(), onclick: () => { clearSessionsFilters(); /** @type {HTMLInputElement | null} */($('#sessions-search'))?.focus() } }, '×'),
        ),
        h('span', { class: 'daterange' },
          h('input', {
            class: 'daterange__input', id: 'sessions-from', type: 'date', title: 'Show logs on or after this date',
            value: state.sessionsDateFrom, 'aria-label': 'From date',
            oninput: (/** @type {Event} */ e) => setSessionsDate('from', /** @type {HTMLInputElement} */(e.target).value),
          }),
          h('span', { class: 'daterange__sep' }, '→'),
          h('input', {
            class: 'daterange__input', id: 'sessions-to', type: 'date', title: 'Show logs on or before this date',
            value: state.sessionsDateTo, 'aria-label': 'To date',
            oninput: (/** @type {Event} */ e) => setSessionsDate('to', /** @type {HTMLInputElement} */(e.target).value),
          }),
        ),
        h('span', { class: 'panel__spacer' }),
        h('span', { class: 'panel__label', id: 'sessions-search-status' }, ''),
      ),
      h('div', { class: 'panel__body' }, h('div', { class: 'list', id: 'session-list' })),
    ),
  )
  refreshSessionsSearchChrome()
  renderSessionList()
}

// ── Sessions: search ────────────────────────────────────────────────────────
// The stored-session list is already a small in-memory array (session.list,
// capped at 60), so this is a plain local filter — no tree walk, no network.
/** @param {string} v */
function setSessionsQuery(v) {
  state.sessionsQuery = v
  refreshSessionsSearchChrome()
  renderSessionList()
}

/**
 * @param {'from' | 'to'} which
 * @param {string} v
 */
function setSessionsDate(which, v) {
  if (which === 'from') state.sessionsDateFrom = v
  else state.sessionsDateTo = v
  refreshSessionsSearchChrome()
  renderSessionList()
}

/** Clear the text query and both date bounds, then repaint the list. */
function clearSessionsFilters() {
  state.sessionsQuery = ''
  state.sessionsDateFrom = ''
  state.sessionsDateTo = ''
  refreshSessionsSearchChrome()
  renderSessionList()
}

/** Is any filter (query or date bound) narrowing the list? */
function sessionsFilterActive() {
  return Boolean(state.sessionsQuery.trim() || state.sessionsDateFrom || state.sessionsDateTo)
}

/**
 * A stored-session timestamp (epoch seconds or ms) as milliseconds, or null.
 * @param {number | string | undefined} started
 * @returns {number | null}
 */
function sessionEpoch(started) {
  const n = Number(started)
  if (!isFinite(n) || n <= 0) return null
  return n > 1e12 ? n : n * 1000
}

/**
 * The calendar day (YYYY-MM-DD) a stored session began, or '—'.
 * @param {number | string | undefined} started
 * @returns {string}
 */
function sessionDay(started) {
  const t = sessionEpoch(started)
  return t == null ? '—' : new Date(t).toISOString().slice(0, 10)
}

/**
 * Does a session match the (lowercased) free-text query across its fields?
 * @param {Session} s
 * @param {string} q
 * @returns {boolean}
 */
function sessionMatchesQuery(s, q) {
  return [s.title, s.preview, s.id, s.source].some((f) => (f || '').toLowerCase().includes(q))
}

/**
 * Sessions matching the current query (title / preview / id / source) and the
 * date range (inclusive, on `started_at`).
 * @returns {Session[]}
 */
function sessionsFiltered() {
  const q = state.sessionsQuery.trim().toLowerCase()
  const from = state.sessionsDateFrom ? Date.parse(state.sessionsDateFrom) : null
  const to = state.sessionsDateTo ? Date.parse(state.sessionsDateTo) : null
  // Dates are calendar days; the "to" bound covers the whole day (23:59:59.999).
  const toEnd = to != null && isFinite(to) ? to + 86_400_000 - 1 : null
  if (!q && from == null && toEnd == null) return state.sessions
  return state.sessions.filter((s) => {
    if (q && !sessionMatchesQuery(s, q)) return false
    if (from != null || toEnd != null) {
      const t = sessionEpoch(s.started_at)
      if (t == null) return false
      if (from != null && isFinite(from) && t < from) return false
      if (toEnd != null && t > toEnd) return false
    }
    return true
  })
}

/** Sync the search box, date inputs, clear button and match-count label. */
function refreshSessionsSearchChrome() {
  const input = /** @type {HTMLInputElement | null} */($('#sessions-search'))
  if (input && input.value !== state.sessionsQuery) input.value = state.sessionsQuery
  const from = /** @type {HTMLInputElement | null} */($('#sessions-from'))
  if (from && from.value !== state.sessionsDateFrom) from.value = state.sessionsDateFrom
  const to = /** @type {HTMLInputElement | null} */($('#sessions-to'))
  if (to && to.value !== state.sessionsDateTo) to.value = state.sessionsDateTo
  const clear = $('#sessions-search-clear'); if (clear) clear.hidden = !sessionsFilterActive()
  const el = $('#sessions-search-status')
  if (el) {
    if (!sessionsFilterActive()) { el.textContent = '' }
    else {
      const n = sessionsFiltered().length
      el.textContent = `${n} match${n === 1 ? '' : 'es'}${n ? ' · ↵ opens first' : ''}`
    }
  }
}

/** Paint the stored-session list (filtered by the search query + date range). */
function renderSessionList() {
  const list = $('#session-list')
  if (!list) return
  list.textContent = ''
  const rows = sessionsFiltered()
  const q = state.sessionsQuery.trim()
  if (!rows.length) {
    list.append(sessionsFilterActive()
      ? h('div', { class: 'empty' }, h('h2', {}, 'No matches'), h('p', {}, 'No stored sessions match the current search and date range.'))
      : h('div', { class: 'empty' }, h('h2', {}, 'No logs'), h('p', {}, 'No stored sessions were found on this vessel.')))
    return
  }
  rows.forEach((s, i) => {
    list.append(h('div', { class: `card ${s.id === state.storedId ? 'active' : ''}`, onclick: () => resumeSession(s.id) },
      h('div', { class: 'card__idx' }, String(i + 1).padStart(2, '0')),
      h('div', { class: 'card__main' },
        h('div', { class: 'card__title' }, highlight(s.title || s.preview || s.id, q)),
        h('div', { class: 'card__preview' }, s.preview ? highlight(s.preview, q) : '—'),
      ),
      h('div', { class: 'card__meta' },
        h('span', {}, `${s.message_count} msgs`),
        h('span', {}, sessionDay(s.started_at)),
        h('span', {}, relTime(s.started_at || 0)),
      ),
      h('button', { class: 'card__del', title: 'Delete session', 'aria-label': 'Delete session', html: SVG_X, onclick: (/** @type {MouseEvent} */ e) => { e.stopPropagation(); deleteSession(s) } }),
    ))
  })
  // Scroll-to-result: a re-filtered list changes length, so park the view on the
  // first match rather than leaving the operator mid-list.
  if (sessionsFilterActive()) list.scrollTop = 0
}

/**
 * Wrap every occurrence of `q` inside `text` in an LCARS `<mark>`, returning a
 * plain text node when there is no query or no hit. Keeps matching title /
 * preview text visible without re-rendering the list on every keystroke.
 * @param {string} text
 * @param {string} q
 * @returns {Node}
 */
function highlight(text, q) {
  const src = String(text ?? '')
  const needle = q.trim()
  if (!needle || !src) return document.createTextNode(src)
  const lower = src.toLowerCase()
  const n = needle.toLowerCase()
  if (!lower.includes(n)) return document.createTextNode(src)
  /** @type {Node[]} */
  const parts = []
  let i = 0
  let at = lower.indexOf(n)
  while (at >= 0) {
    if (at > i) parts.push(document.createTextNode(src.slice(i, at)))
    parts.push(h('mark', {}, src.slice(at, at + needle.length)))
    i = at + needle.length
    at = lower.indexOf(n, i)
  }
  if (i < src.length) parts.push(document.createTextNode(src.slice(i)))
  return h('span', {}, ...parts)
}

// ── Command palette (Ctrl/⌘+K) ──────────────────────────────────────────────
// A scrim modal that lists the console's views, common actions and every stored
// session, then runs the chosen one. Purely local (no network, no dependency):
// the command set is rebuilt from state each time it opens.
/** @typedef {{ id: string, label: string, kind: string, icon: string, hint?: string, run: () => void }} Command */

/**
 * Human-sized truncation for palette labels (session title or preview).
 * @param {string} text
 * @param {number} n
 * @returns {string}
 */
function truncate(text, n) {
  const s = String(text ?? '')
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

/**
 * The palette's command set: navigation, actions and one entry per stored session.
 * @returns {Command[]}
 */
function paletteCommands() {
  /** @type {Command[]} */
  const cmds = [
    { id: 'nav-comms', label: 'Go to Comms', kind: 'Navigate', icon: SVG_CHAT, hint: '1', run: () => setView('comms') },
    { id: 'nav-sessions', label: 'Go to Sessions', kind: 'Navigate', icon: SVG_SEARCH, hint: '2', run: () => setView('sessions') },
    { id: 'nav-systems', label: 'Go to Systems', kind: 'Navigate', icon: SVG_BOLT, hint: '3', run: () => setView('systems') },
    { id: 'nav-models', label: 'Go to Model', kind: 'Navigate', icon: SVG_BOLT, hint: '4', run: () => setView('models') },
    { id: 'nav-files', label: 'Go to Files', kind: 'Navigate', icon: SVG_FILE, hint: '5', run: () => setView('files') },
    { id: 'nav-about', label: 'Go to About', kind: 'Navigate', icon: SVG_BOLT, hint: '6', run: () => setView('about') },
    { id: 'act-new', label: 'New channel', kind: 'Action', icon: SVG_CHAT, run: () => { void newSession() } },
    { id: 'act-refresh', label: 'Refresh sessions', kind: 'Action', icon: SVG_SEARCH, run: () => { void refreshSessions() } },
    { id: 'act-settings', label: 'Open settings', kind: 'Action', icon: SVG_GEAR, run: () => openSettings() },
    { id: 'act-sound', label: `Turn sound ${sfxEnabled() ? 'off' : 'on'}`, kind: 'Action', icon: SVG_SPK, run: () => { sfxSetEnabled(!sfxEnabled()); paintSfx() } },
    { id: 'act-reload', label: 'Reload console', kind: 'Action', icon: SVG_BOLT, run: () => { void hardReload() } },
  ]
  for (const s of state.sessions) {
    const label = s.title || s.preview || s.id
    cmds.push({ id: `sess-${s.id}`, label: truncate(label, 40), kind: 'Session', icon: SVG_CHAT, hint: 'open', run: () => { void resumeSession(s.id) } })
  }
  return cmds
}

/** @type {HTMLElement | null} */
let paletteScrim = null

function closeCommandPalette() {
  if (!paletteScrim) return
  paletteScrim.remove()
  paletteScrim = null
}

function openCommandPalette() {
  if (paletteScrim) { closeCommandPalette(); return }
  closeSettings()
  const cmds = paletteCommands()
  const input = /** @type {HTMLInputElement} */(h('input', {
    class: 'cmd__input', type: 'text', spellcheck: 'false', autocomplete: 'off',
    placeholder: 'Search commands and sessions…', 'aria-label': 'Command search',
  }))
  const listEl = h('div', { class: 'cmd__list', role: 'listbox' })
  const countEl = h('div', { class: 'cmd__count' }, '')
  const scrim = h('div', { class: 'scrim cmd-scrim', onclick: (/** @type {MouseEvent} */ e) => { if (e.target === scrim) closeCommandPalette() } },
    h('div', { class: 'cmd', role: 'dialog', 'aria-label': 'Command palette' },
      h('div', { class: 'cmd__bar' }, 'Command', h('span', { class: 'cmd__bar-hint' }, '↑↓ navigate · ↵ run · esc close')),
      h('div', { class: 'cmd__search' }, h('span', { class: 'cmd__search-icon', html: SVG_SEARCH }), input),
      listEl,
      h('div', { class: 'cmd__foot' }, countEl),
    ),
  )
  paletteScrim = scrim
  document.body.append(scrim)

  /** @type {Command[]} */
  let results = cmds
  let active = 0
  /** @returns {HTMLElement[]} */
  const items = () => /** @type {HTMLElement[]} */([...listEl.querySelectorAll('.cmd__item')])
  const markActive = () => {
    items().forEach((el, i) => el.classList.toggle('cmd__item--active', i === active))
    const cur = items()[active]
    if (cur) cur.scrollIntoView({ block: 'nearest' })
  }
  /** @param {Command | undefined} c */
  const run = (c) => {
    if (!c) return
    closeCommandPalette()
    c.run()
  }
  const paint = () => {
    const q = input.value.trim().toLowerCase()
    results = q ? cmds.filter((c) => c.label.toLowerCase().includes(q) || c.kind.toLowerCase().includes(q)) : cmds
    active = 0
    listEl.textContent = ''
    if (!results.length) {
      listEl.append(h('div', { class: 'cmd__empty' }, 'No matching commands'))
      countEl.textContent = '0 results'
      return
    }
    results.forEach((c, i) => {
      listEl.append(h('button', {
        class: `cmd__item${i === 0 ? ' cmd__item--active' : ''}`, type: 'button', role: 'option',
        onmousemove: () => { if (active !== i) { active = i; markActive() } },
        onclick: () => run(c),
      },
        h('span', { class: 'cmd__item-icon', html: c.icon }),
        h('span', { class: 'cmd__item-main' },
          h('span', { class: 'cmd__item-label' }, c.label),
          h('span', { class: 'cmd__item-kind' }, c.kind),
        ),
        c.hint ? h('span', { class: 'cmd__item-hint' }, c.hint) : '',
      ))
    })
    countEl.textContent = `${results.length} result${results.length === 1 ? '' : 's'}`
  }
  input.addEventListener('input', paint)
  input.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (active < results.length - 1) { active += 1; markActive() } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (active > 0) { active -= 1; markActive() } }
    else if (e.key === 'Enter') { e.preventDefault(); run(results[active]) }
  })
  paint()
  queueMicrotask(() => input.focus())
}

// ── Settings panel ──────────────────────────────────────────────────────────
// A scrim modal surfacing the console's persisted preferences: sound (the same
// state as the header control), the touch-keypad default, the Files layout and
// the keyboard map. Every control reuses its existing setter, so behaviour is
// identical whichever surface flips it.
/** @type {HTMLElement | null} */
let settingsScrim = null

function closeSettings() {
  if (!settingsScrim) return
  settingsScrim.remove()
  settingsScrim = null
}

/**
 * A labelled LCARS on/off pill. Returns the row plus a paint() so a later change
 * made on another surface (e.g. the header sound toggle) stays reflected here.
 * @param {string} label
 * @param {string} desc
 * @param {boolean} on
 * @param {(next: boolean) => void} onToggle
 * @returns {{ row: HTMLElement, paint: (on: boolean) => void }}
 */
function settingsToggle(label, desc, on, onToggle) {
  const btn = h('button', { class: `settings-toggle${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on) }, on ? 'On' : 'Off')
  /** @param {boolean} v */
  const paint = (v) => { btn.classList.toggle('on', v); btn.setAttribute('aria-pressed', String(v)); btn.textContent = v ? 'On' : 'Off' }
  // No explicit cue here: the document-level blip already fires for every
  // <button>, and toggles whose handler plays its own cue (keypad, motion)
  // would otherwise blip twice.
  btn.addEventListener('click', () => { const next = !btn.classList.contains('on'); paint(next); onToggle(next) })
  return {
    row: h('div', { class: 'settings-row' },
      h('div', { class: 'settings-row__main' }, h('div', { class: 'settings-row__k' }, label), h('div', { class: 'settings-row__desc' }, desc)),
      h('div', { class: 'settings-row__v' }, btn),
    ),
    paint,
  }
}

/**
 * One keyboard-shortcut line: the key caps plus a description.
 * @param {string} keys
 * @param {string} desc
 * @returns {HTMLElement}
 */
function settingsKey(keys, desc) {
  return h('div', { class: 'settings-key' },
    h('span', { class: 'settings-key__k' }, ...keys.split(' ').map((k) => h('span', { class: 'kbd' }, k))),
    h('span', { class: 'settings-key__desc' }, desc),
  )
}

function openSettings() {
  if (settingsScrim) { closeSettings(); return }
  closeCommandPalette()

  // Sound — the shared sfx state; keeps the header control in lockstep.
  const vol = /** @type {HTMLInputElement} */(h('input', { class: 'settings-vol', type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(sfxVolume() * 100)), 'aria-label': 'Sound volume' }))
  vol.addEventListener('input', () => { sfxSetVolume(Number(vol.value) / 100); if (sfxVol) sfxVol.value = vol.value })
  // Preview the level on release, so the operator hears what they set (a no-op
  // while sound is off).
  vol.addEventListener('change', () => sfxPlay('tap'))
  const sound = settingsToggle('Sound effects', 'Console confirmation tones and feedback blips.', sfxEnabled(),
    (next) => { sfxSetEnabled(next); vol.disabled = !next; paintSfx() })

  const keypad = settingsToggle('On-screen keypad', 'Dock the LCARS touch keypad in the composer.', state.keypad, (next) => setKeypad(next))
  const motion = settingsToggle('Reduced motion', 'Mute interface animations and transitions.', state.reducedMotion, (next) => setReducedMotion(next))

  // Files layout — a segmented control mirroring the Files view toolbar.
  const layoutList = h('button', { class: `seg__btn seg__btn--list${state.filesView === 'list' ? ' on' : ''}`, type: 'button', onclick: () => { setFilesView('list'); paintLayout() } }, 'List')
  const layoutIcons = h('button', { class: `seg__btn seg__btn--icons${state.filesView === 'icons' ? ' on' : ''}`, type: 'button', onclick: () => { setFilesView('icons'); paintLayout() } }, 'Icons')
  function paintLayout() {
    layoutList.classList.toggle('on', state.filesView === 'list')
    layoutIcons.classList.toggle('on', state.filesView === 'icons')
  }

  /** Repaint every control from the current preferences (after a reset). */
  function syncAll() {
    sound.paint(sfxEnabled())
    vol.disabled = !sfxEnabled()
    vol.value = String(Math.round(sfxVolume() * 100))
    keypad.paint(state.keypad)
    motion.paint(state.reducedMotion)
    paintLayout()
  }

  // Restore the app defaults: sound off at 50%, keypad off, list layout and the
  // OS motion preference.
  function resetAll() {
    sfxSetEnabled(false)
    sfxSetVolume(0.5)
    setKeypad(false)
    setFilesView('list')
    setReducedMotion(prefersReducedMotion())
    paintSfx()
    syncAll()
    toast('Settings reset to defaults', 'ok')
  }

  const scrim = h('div', { class: 'scrim', onclick: (/** @type {MouseEvent} */ e) => { if (e.target === scrim) closeSettings() } },
    h('div', { class: 'modal', role: 'dialog', 'aria-label': 'Settings' },
      h('div', { class: 'modal__bar modal__bar--settings' }, 'Settings',
        h('button', { class: 'modal__x', type: 'button', title: 'Close', 'aria-label': 'Close settings', html: SVG_X, onclick: closeSettings })),
      h('div', { class: 'modal__body' },
        h('div', { class: 'settings' },
          h('div', { class: 'settings__section' },
            h('div', { class: 'settings__title' }, 'Audio'),
            sound.row,
            h('div', { class: 'settings-row' },
              h('div', { class: 'settings-row__main' }, h('div', { class: 'settings-row__k' }, 'Volume'), h('div', { class: 'settings-row__desc' }, 'Level for all console tones.')),
              h('div', { class: 'settings-row__v' }, vol),
            ),
          ),
          h('div', { class: 'settings__section' },
            h('div', { class: 'settings__title' }, 'Display'),
            keypad.row,
            motion.row,
            h('div', { class: 'settings-row' },
              h('div', { class: 'settings-row__main' }, h('div', { class: 'settings-row__k' }, 'Files layout'), h('div', { class: 'settings-row__desc' }, 'Default view for the managed library.')),
              h('div', { class: 'settings-row__v' }, h('span', { class: 'seg' }, layoutList, layoutIcons)),
            ),
          ),
          h('div', { class: 'settings__section' },
            h('div', { class: 'settings__title' }, 'Keyboard'),
            h('div', { class: 'settings-keys' },
              settingsKey('Ctrl/⌘ K', 'Open the command palette'),
              settingsKey('1 2 3 4 5 6', 'Switch views (Comms … About)'),
              settingsKey('Enter', 'Transmit the message (Composer)'),
              settingsKey('Shift Enter', 'Insert a new line'),
              settingsKey('Esc', 'Close the open dialog'),
            ),
          ),
        ),
        h('div', { class: 'modal__actions' },
          h('button', { class: 'btn btn--ghost', title: 'Restore the default preferences', onclick: resetAll }, 'Reset to defaults'),
          h('button', { class: 'btn btn--ghost', onclick: closeSettings }, 'Close'),
        ),
      ),
    ),
  )
  settingsScrim = scrim
  document.body.append(scrim)
  syncAll()
}

// LCARS confirmation modal (reused for destructive actions).
/**
 * @param {string} title
 * @param {string} body
 * @param {string} confirmLabel
 * @param {() => void} onConfirm
 */
function confirmModal(title, body, confirmLabel, onConfirm) {
  const scrim = h('div', { class: 'scrim', onclick: (/** @type {MouseEvent} */ e) => { if (e.target === scrim) scrim.remove() } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal__bar' }, title),
      h('div', { class: 'modal__body' },
        h('p', { class: 'req__desc' }, body),
        h('div', { class: 'modal__actions' },
          h('button', { class: 'btn btn--ghost', onclick: () => scrim.remove() }, 'Cancel'),
          h('button', { class: 'btn btn--red', onclick: () => { scrim.remove(); onConfirm() } }, confirmLabel),
        ),
      ),
    ),
  )
  document.body.append(scrim)
}

/**
 * @param {Session} s
 */
function deleteSession(s) {
  const label = s.title || s.preview || s.id
  confirmModal('Delete session', `Delete “${label}” permanently? Its transcript is removed; this cannot be undone.`, 'Delete', () => { void performDeleteSession(s) })
}

/**
 * @param {Session} s
 */
async function performDeleteSession(s) {
  try {
    // Deleting the open channel: close it first so the backend stops refusing.
    if (state.storedId && s.id === state.storedId) {
      try { await gw.request('session.close', { session_id: state.sessionId }) } catch { /* not live */ }
      state.sessionId = null; state.storedId = null; state.messages = []; state.info = null
      resetTelemetry()
    }
    await gw.request('session.delete', { session_id: s.id })
    toast('Session deleted', 'ok')
    refreshSessions()
    if (state.view === 'sessions') renderView()
  } catch (e) { toast(`Delete failed: ${errMsg(e)}`, 'err') }
}

/**
 * The sound console: every event with its cue options — click a pill to hear
 * that cue and make it the event's tone — plus the whole tone bank for free
 * auditioning. Picks persist in localStorage (sound.js) and survive a reload.
 * @returns {HTMLElement}
 */
function soundBank() {
  const events = h('div', { class: 'sbank__events' })
  for (const ev of sfxEventList()) {
    const opts = h('div', { class: 'sbank__opts' })
    for (const o of ev.options) {
      const btn = h('button', {
        class: `sbank__opt${o.id === ev.pick ? ' on' : ''}`,
        type: 'button',
        title: o.note,
        onclick: () => {
          sfxSetPick(ev.id, o.id)
          sfxCuePlay(o.id)
          opts.querySelectorAll('.sbank__opt').forEach((b) => b.classList.toggle('on', b === btn))
        },
      }, o.label)
      opts.append(btn)
    }
    events.append(h('div', { class: 'sbank__row' }, h('span', { class: 'sbank__ev' }, ev.label), opts))
  }
  /** @param {string} group */
  const bankOf = (group) => {
    const box = h('div', { class: 'sbank__bank' })
    for (const c of sfxCueList()) {
      if (c.group !== group) continue
      box.append(h('button', {
        class: 'sbank__cue', type: 'button', title: c.note, onclick: () => sfxCuePlay(c.id),
      }, c.label))
    }
    return box
  }
  return h('div', { class: 'sbank' },
    h('div', { class: 'sbank__hint' }, 'Pick the tone each event plays; click any pill or cue to hear it. The classic voices are synthesized reconstructions — nothing sampled from the shows.'),
    h('div', { class: 'sbank__group' }, h('span', { class: 'sbank__glabel' }, 'Events'), events),
    h('div', { class: 'sbank__group' }, h('span', { class: 'sbank__glabel' }, 'Tone bank'), bankOf('classic')),
    h('div', { class: 'sbank__group' }, h('span', { class: 'sbank__glabel' }, 'Previous tones'), bankOf('legacy')),
  )
}

/**
 * A collapsible Systems panel: the bar's tag pill is the toggle (click it to
 * fold the body away), and the folded state is remembered in
 * `state.systemsCollapsed` so it survives a view re-render or the 5s refresh.
 * A folded panel drops out of the column entirely (bar only, no wasted space).
 * @param {string} id
 * @param {string} tag
 * @param {HTMLElement[]} barLeft controls between the tag and the spacer (e.g. the log picker)
 * @param {HTMLElement[]} barRight controls after the spacer, pinned right
 * @param {HTMLElement} body
 * @param {string} style
 * @returns {HTMLElement}
 */
function sysPanel(id, tag, barLeft, barRight, body, style) {
  const collapsed = !!state.systemsCollapsed[id]
  const toggle = h('button', {
    class: 'panel__tag panel__tag--toggle',
    type: 'button',
    title: collapsed ? 'Expand section' : 'Collapse section',
    'aria-expanded': String(!collapsed),
    onclick: (/** @type {Event} */ e) => {
      const el = /** @type {HTMLElement} */ (e.currentTarget)
      const next = !section.classList.contains('is-collapsed')
      section.classList.toggle('is-collapsed', next)
      state.systemsCollapsed[id] = next
      el.setAttribute('aria-expanded', String(!next))
      el.setAttribute('title', next ? 'Expand section' : 'Collapse section')
    },
  }, h('span', { class: 'panel__caret', html: SVG_CHEV }), tag)
  const section = h('section', { class: `panel${collapsed ? ' is-collapsed' : ''}`, style },
    h('div', { class: 'panel__bar' }, toggle, ...barLeft, h('span', { class: 'panel__spacer' }), ...barRight),
    h('div', { class: 'panel__body' }, body),
  )
  return section
}

/**
 * @param {HTMLElement} main
 */
function renderSystems(main) {
  const st = state.status || {}
  const stats = state.stats || {}
  const wrap = h('div', { class: 'grid' })
  /**
   * @param {string} k
   * @param {string} v
   * @param {string} [note]
   * @param {string} [accent]
   * @returns {HTMLElement}
   */
  const card = (k, v, note, accent) => h('div', { class: `stat ${accent || ''}` },
    h('div', { class: 'stat__k' }, k),
    h('div', { class: 'stat__v', html: v }),
    note ? h('div', { class: 'stat__note' }, note) : '',
  )
  wrap.append(
    card('Overall', st.overall === 'ok' ? 'NOMINAL' : esc(String(st.overall || '—')), st.gateway_state || '', st.overall === 'ok' ? 'green' : ''),
    card('Hermes', esc(st.version || '—'), st.release_date || '', 'lav'),
    card('Gateway', st.gateway_running ? 'RUNNING' : 'STOPPED', `pid ${st.gateway_pid || '—'}`, st.gateway_running ? 'green' : ''),
    card('Active agents', esc(String(st.active_agents ?? 0)), `${st.active_sessions ?? 0} sessions`, 'blue'),
    card('Disk', st.disk ? `${st.disk.used_percent}%` : '—', st.disk ? fmtDiskFree(st.disk.free_mb) : '', st.disk && st.disk.pressure !== 'ok' ? '' : 'teal'),
    card('Profiles', esc((st.profiles || []).join(', ') || '—'), st.gateway_mode || '', 'lav'),
  )
  // Gateway messaging-platform connections (from /api/status).
  const platforms = st.gateway_platforms || {}
  for (const [pname, info] of Object.entries(platforms)) {
    const pstate = (info && info.state) || 'unknown'
    const ok = pstate === 'connected'
    wrap.append(card(pname, ok ? 'CONNECTED' : esc(String(pstate).toUpperCase()), (info && info.error_message) || '', ok ? 'green' : ''))
  }
  const logFiles = ['agent', 'errors', 'gateway', 'gui', 'desktop', 'mcp']
  const logSelect = h('select', { id: 'sys-log-file', title: 'Log file', onchange: () => loadHermesLog() },
    ...logFiles.map((f) => h('option', { value: f }, f)),
  )
  main.append(
    strap('Systems', 'Diagnostics · status',
      h('button', { class: 'btn btn--sm btn--ghost', onclick: refreshStatus }, 'Refresh'),
      h('button', { class: 'btn btn--sm btn--blue', onclick: renderStats }, 'Load stats'),
    ),
    sysPanel('status', 'Systems status', [], [h('span', { class: 'panel__label' }, st.connection || 'local')], wrap, 'flex:none'),
    sysPanel('audio', 'Sound console', [], [h('button', { class: 'btn btn--sm btn--ghost', onclick: () => { sfxResetPicks(); renderView() } }, 'Reset tones')], soundBank(), 'flex:none'),
    sysPanel('cron', 'Cron jobs', [], [h('button', { class: 'btn btn--sm btn--ghost', onclick: () => loadCronJobs() }, 'Refresh')], h('div', { class: 'cronlist', id: 'cron-list' }, 'loading…'), 'flex:none; max-height:240px'),
    sysPanel('log', 'Hermes log', [logSelect], [h('button', { class: 'btn btn--sm btn--ghost', onclick: () => loadHermesLog() }, 'Refresh')], h('div', { class: 'syslog', id: 'sys-log' }, 'loading…'), 'flex:1; min-height:0'),
  )
  loadHermesLog()
  loadCronJobs()
  if (sysLogTimer) clearInterval(sysLogTimer)
  sysLogTimer = setInterval(() => { loadHermesLog(); loadCronJobs() }, 5000)
}

// Cron jobs via the backend's `GET /api/cron/jobs` (proxied by the bridge).
async function loadCronJobs() {
  const box = $('#cron-list')
  if (!box) return
  if (demo) { box.textContent = ''; box.append(h('div', { class: 'syslog__empty' }, '(demo mode — cron unavailable)')); return }
  try {
    const res = await api('/api/cron/jobs?profile=all')
    const jobs = Array.isArray(res) ? res : (res && res.jobs) || []
    box.textContent = ''
    if (!jobs.length) { box.append(h('div', { class: 'syslog__empty' }, '(no cron jobs)')); return }
    for (const j of jobs) box.append(cronRow(j))
  } catch (e) {
    box.textContent = ''
    box.append(h('div', { class: 'syslog__empty' }, `Could not load cron: ${errMsg(e)}`))
  }
}

/**
 * @param {any} j
 * @returns {HTMLElement}
 */
function cronRow(j) {
  const enabled = j.enabled !== false
  const state = j.state || (enabled ? 'scheduled' : 'paused')
  const meta = `${j.next_run_at ? 'next ' + relTime(j.next_run_at) : '—'}${j.last_status ? ' · last ' + j.last_status : ''}`
  return h('div', { class: 'cronrow' },
    h('span', { class: 'cronrow__name', title: j.name || j.id }, j.name || j.id),
    h('span', { class: 'cronrow__sched' }, j.schedule_display || (j.schedule && j.schedule.display) || ''),
    h('span', { class: `badge ${enabled ? '' : 'off'}` }, state),
    h('span', { class: 'cronrow__meta' }, meta),
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => cronAction(j.id, enabled ? 'pause' : 'resume') }, enabled ? 'Pause' : 'Resume'),
    h('button', { class: 'btn btn--sm btn--blue', onclick: () => cronAction(j.id, 'trigger') }, 'Run'),
  )
}

/**
 * @param {string} id
 * @param {string} action
 */
async function cronAction(id, action) {
  try {
    await api(`/api/cron/jobs/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: '{}' })
    toast(`Cron ${action}: ${id}`, 'ok')
    loadCronJobs()
  } catch (e) { toast(`Cron ${action} failed: ${errMsg(e)}`, 'err') }
}

// Tail the Hermes logs via the backend's `GET /api/logs` (proxied by the bridge).
async function loadHermesLog() {
  const box = $('#sys-log')
  if (!box) return
  if (demo) {
    box.textContent = ''
    box.append(h('div', { class: 'syslog__empty' }, '(demo mode — live log unavailable)'))
    return
  }
  const sel = /** @type {HTMLSelectElement | null} */($('#sys-log-file'))
  const file = sel ? sel.value : 'agent'
  const scroller = box.closest('.panel__body')
  // Newest first: keep the reader's place across the 5s refresh by measuring the
  // prepended height, and stay pinned to the top only when already at the top.
  const prevTop = scroller instanceof HTMLElement ? scroller.scrollTop : 0
  const prevHeight = scroller instanceof HTMLElement ? scroller.scrollHeight : 0
  const atTop = prevTop < 24
  try {
    const res = await api(`/api/logs?file=${encodeURIComponent(file)}&lines=300`)
    const lines = res && Array.isArray(res.lines) ? res.lines : []
    box.textContent = ''
    if (!lines.length) { box.append(h('div', { class: 'syslog__empty' }, '(log is empty)')); return }
    for (const line of lines.slice().reverse()) box.append(logLineNode(line))
    if (scroller instanceof HTMLElement) {
      scroller.scrollTop = atTop ? 0 : prevTop + (scroller.scrollHeight - prevHeight)
    }
  } catch (e) {
    box.textContent = ''
    box.append(h('div', { class: 'syslog__empty' }, `Could not load log: ${errMsg(e)}`))
  }
}

/**
 * Render one Hermes log line as an LCARS row: timestamp chip, level pill,
 * component label, then the message. Unrecognised lines fall back to plain text.
 * @param {unknown} line
 * @returns {HTMLElement}
 */
function logLineNode(line) {
  const text = String(line).replace(/\r?\n$/, '')
  const m = text.match(/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{3})\s+([A-Z]+)\s+([^:]+):\s?([\s\S]*)$/)
  const ts = m ? m[1] : ''
  const level = m ? m[2] : ''
  const comp = m ? m[3] : ''
  const msg = m ? m[4] : text
  const lvl = level.toLowerCase()
  const kind = lvl.startsWith('crit') || lvl.startsWith('err') ? 'err'
    : lvl.startsWith('warn') ? 'warn'
      : lvl === 'debug' || lvl === 'trace' ? 'debug' : 'info'
  return h('div', { class: `logline logline--${kind}`, title: text },
    ts ? h('span', { class: 'logline__t' }, ts) : '',
    level ? h('span', { class: 'logline__lvl' }, level) : '',
    comp ? h('span', { class: 'logline__comp' }, comp) : '',
    h('span', { class: 'logline__msg' }, msg),
  )
}

/**
 * @param {HTMLElement} main
 */
function renderModels(main) {
  const body = h('div', {})
  body.append(h('div', { class: 'empty' }, h('h2', {}, 'Loading crew manifest…')))
  main.append(
    strap('Crew', 'Model providers',
      h('span', { class: 'chip lav', id: 'crew-current' }, modelLabel()),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: () => loadModels(main) }, 'Refresh'),
    ),
    h('section', { class: 'panel', style: 'flex:1' },
      h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Provider manifest'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label', id: 'crew-count' }, '')),
      h('div', { class: 'panel__body', id: 'crew-body' }, body),
    ),
  )
  loadModels(main)
}

function modelLabel() {
  const m = state.info?.model || state.ready?.skin?.name || state.modelOptions?.model
  const p = state.info?.provider || state.modelOptions?.provider
  return m ? `${p ? p + ' · ' : ''}${String(m).split('/').pop()}` : '—'
}

/**
 * @param {HTMLElement} main
 */
async function loadModels(main) {
  const holder = $('#crew-body')
  if (!holder) return
  try {
    const res = demo ? { providers: DEMO.providers, model: state.info?.model, provider: 'hermes' } : await gw.request('model.options', {})
    state.modelOptions = res
    const providers = res.providers || []
    const currentModel = res.model || state.info?.model
    const currentProvider = res.provider || state.info?.provider
    holder.innerHTML = ''
    const count = $('#crew-count'); if (count) count.textContent = `${providers.length} providers`
    for (const p of providers) {
      const models = p.models || []
      const featured = p.featured_models || []
      const ordered = [...new Set([...featured, ...models])]
      const grid = h('div', { class: 'model__grid', hidden: true })
      if (!models.length) grid.append(h('span', { class: 'model__name' }, 'no models'))
      for (const m of ordered) {
        const cur = m === currentModel && (!currentProvider || currentProvider === p.slug)
        grid.append(h('button', {
          class: `modelbtn${cur ? ' cur' : ''}`,
          title: `${p.slug} · ${m}${cur ? ' (current)' : ''}`,
          onclick: () => selectModel(p.slug, m),
        }, m))
      }
      const row = h('div', { class: 'model' },
        h('span', { class: 'model__provider' }, p.name || p.slug),
        h('span', { class: 'model__name' }, `${models.length} models${featured.length ? ' · ' + featured[0] : ''}`),
        h('span', { class: `badge ${p.is_current ? 'current' : p.authenticated ? '' : 'off'}` }, p.is_current ? 'current' : p.authenticated ? 'linked' : 'offline'),
      )
      row.addEventListener('click', () => {
        const open = grid.hasAttribute('hidden')
        if (open) grid.removeAttribute('hidden'); else grid.setAttribute('hidden', '')
        row.classList.toggle('open', open)
      })
      holder.append(row, grid)
    }
    if (!providers.length) holder.append(h('div', { class: 'empty' }, h('h2', {}, 'No providers'), h('p', {}, 'No model providers are configured on this vessel.')))
  } catch (e) {
    holder.innerHTML = ''
    holder.append(h('div', { class: 'empty' }, h('h2', {}, 'Manifest unavailable'), h('p', {}, errMsg(e))))
  }
}

let switchingModel = false
/**
 * @param {string} slug
 * @param {string} model
 */
async function selectModel(slug, model) {
  if (switchingModel) return
  if (demo) {
    state.info = { ...(state.info || {}), model, provider: slug }
    paintModel()
    if (state.view === 'models') renderView()
    toast(`Model → ${model} (demo)`, 'ok')
    return
  }
  switchingModel = true
  const lamp = $('#crew-current')
  if (lamp) lamp.textContent = `switching · ${model}…`
  try {
    // 1. Persist as the default model for new channels.
    /** @type {any} */
    let res
    try {
      res = await api('/api/model/set', { method: 'POST', body: JSON.stringify({ scope: 'main', provider: slug, model }) })
    } catch (e) { toast(`Could not set model: ${errMsg(e)}`, 'err'); return }
    if (res && res.ok === false && res.confirm_required) {
      if (!window.confirm(res.confirm_message || `${model} may be expensive. Use it anyway?`)) { toast('Model unchanged'); return }
      try {
        res = await api('/api/model/set', { method: 'POST', body: JSON.stringify({ scope: 'main', provider: slug, model, confirm_expensive_model: true }) })
      } catch (e) { toast(`Could not set model: ${errMsg(e)}`, 'err'); return }
    }
    if (res && res.ok === false) { toast(`Model unchanged: ${res.detail || res.message || 'refused'}`, 'err'); return }

    // 2. Hot-swap the live channel too — the same session-scoped `session.mutate`
    //    the Comms chip uses. (`slash.exec '/model …'` is refused: /model is a
    //    client-held view control on the gateway.)
    if (state.sessionId) {
      try {
        const r = await mutateSessionModel(state.sessionId, slug, model)
        if (r && r.status === 'confirmation_required') {
          toast(`Saved as default; the open channel needs confirming: ${r.confirm_message || model}`, 'err')
        } else if (r && r.status === 'deferred') {
          toast(`Default model → ${model} (new channels); the open channel picks it up on the next turn`, 'ok')
        } else {
          toast(r && r.note ? String(r.note) : `Model switched: ${(r && r.model) || model}`, 'ok')
        }
      } catch (e) {
        toast(`Saved as default; live switch failed: ${errMsg(e)}`, 'err')
      }
    } else {
      toast(`Default model → ${model} (new channels)`, 'ok')
    }
    state.info = { ...(state.info || {}), model, provider: slug }
    paintModel()
    if (state.view === 'models') renderView()
  } finally {
    switchingModel = false
  }
}

// The Comms header's model chip is the PER-CHANNEL model control. It switches
// ONLY the open channel's session model (`/model` → `session.mutate model`) and
// deliberately never touches `~/.hermes/config.yaml` — the global default (what
// new channels start on) stays as it is, and so do other surfaces. The Models
// view (`selectModel`) remains the place to change the global default.
/**
 * Open the per-channel model picker (a scrim dialog over the console).
 */
async function openChannelModel() {
  if (!state.sessionId && !demo) { toast('No channel is open — create one first', 'err'); return }
  const current = state.info?.model || ''
  const holder = h('div', { class: 'modelpick' }, h('div', { class: 'empty' }, h('h2', {}, 'Reading crew manifest…')))
  const scrim = requestModal('Channel model', [
    h('p', { class: 'modelpick__hint' }, 'Switches this channel only — the default model for new channels is unchanged.'),
    holder,
  ], [h('button', { class: 'btn btn--ghost', onclick: () => scrim.remove() }, 'Close')])
  try {
    const res = demo ? { providers: DEMO.providers } : await gw.request('model.options', {})
    const providers = res.providers || []
    holder.innerHTML = ''
    for (const p of providers) {
      const models = p.models || []
      const featured = p.featured_models || []
      const ordered = [...new Set([...featured, ...models])]
      const grid = h('div', { class: 'model__grid' })
      if (!models.length) grid.append(h('span', { class: 'model__name' }, 'no models'))
      for (const m of ordered) {
        const cur = m === current
        grid.append(h('button', {
          class: `modelbtn${cur ? ' cur' : ''}`,
          title: `${p.slug} · ${m}${cur ? ' (current)' : ''}`,
          onclick: () => selectChannelModel(p.slug, m, scrim),
        }, m))
      }
      holder.append(h('div', { class: 'model' },
        h('span', { class: 'model__provider' }, p.name || p.slug),
        h('span', { class: 'model__name' }, `${models.length} models${featured.length ? ' · ' + featured[0] : ''}`),
        h('span', { class: `badge ${p.is_current ? 'current' : p.authenticated ? '' : 'off'}` }, p.is_current ? 'current' : p.authenticated ? 'linked' : 'offline'),
      ), grid)
    }
    if (!providers.length) holder.append(h('div', { class: 'empty' }, h('h2', {}, 'No providers'), h('p', {}, 'No model providers are configured on this vessel.')))
  } catch (e) {
    holder.innerHTML = ''
    holder.append(h('div', { class: 'empty' }, h('h2', {}, 'Manifest unavailable'), h('p', {}, errMsg(e))))
  }
}

let switchingChannelModel = false
/**
 * The CAS tuple (revision + execution_generation) every `session.mutate` is fenced
 * with, read off a fresh `session.resume`.
 * @param {string} sid
 */
async function readCasTuple(sid) {
  const snap = await gw.request('session.resume', { session_id: sid })
  const revision = snap && snap.revision
  const generation = snap && snap.execution_generation
  if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(generation)) {
    throw new Error('session identity unavailable')
  }
  return { revision, generation }
}

function rndId() {
  try { return crypto.randomUUID() } catch { return `lcars-${Date.now()}-${Math.random().toString(16).slice(2)}` }
}

/**
 * One revision-fenced `session.mutate` (`operation: 'model'`) — the canonical
 * session-scoped model switch. NOTE: `/model` is a CLIENT command on the gateway
 * (a view control the TUI owns), so `slash.exec '/model …'` is refused with
 * `unsupported_command`; `session.mutate` is the verb that really switches a
 * session's route. The owner may answer `confirmation_required` (guarded target:
 * cost / data policy / large context) — then nothing was written and the caller
 * re-sends ONCE with the owner's one-time `confirm` token.
 * @param {string} sid
 * @param {string} slug
 * @param {string} model
 * @param {string} [confirm]
 */
async function mutateSessionModel(sid, slug, model, confirm) {
  const { revision, generation } = await readCasTuple(sid)
  /** @type {Record<string, any>} */
  const payload = { model }
  if (slug) payload.provider = slug
  if (confirm) payload.confirm = confirm
  return gw.request('session.mutate', {
    session_id: sid,
    request_id: rndId(),
    expected_revision: revision,
    expected_generation: generation,
    operation: 'model',
    payload,
  }, 120_000)
}

/**
 * Switch ONLY the open channel's model — session-scoped `session.mutate`, the
 * counterpart of `selectModel` in the Models view (which also writes the global
 * default).
 * @param {string} slug
 * @param {string} model
 * @param {any} [scrim]
 * @param {string} [confirm]
 */
async function selectChannelModel(slug, model, scrim, confirm) {
  if (switchingChannelModel) return
  if (demo) {
    state.info = { ...(state.info || {}), model, provider: slug }
    paintModel()
    toast(`Channel model → ${model} (demo)`, 'ok')
    if (scrim) scrim.remove()
    return
  }
  if (!state.sessionId) { toast('No channel is open — create one first', 'err'); return }
  const apply = (/** @type {string} */ m, /** @type {string} */ p) => {
    state.info = { ...(state.info || {}), model: m, provider: p }
    paintModel()
  }
  switchingChannelModel = true
  try {
    let res = await mutateSessionModel(state.sessionId, slug, model, confirm)
    // A guarded target: the owner wrote nothing and handed back a one-time token.
    if (res && res.status === 'confirmation_required') {
      // A confirmed re-send refused again (a turn or another switch landed first): report, never re-ask.
      if (confirm) { toast('Model unchanged: the owner refused it again', 'err'); return }
      if (!res.confirm) { toast('Model unchanged: the owner refused it', 'err'); return }
      switchingChannelModel = false
      // The picker folds away behind the confirm dialog — one dialog at a time.
      if (scrim) scrim.remove()
      confirmModal('Switch model anyway',
        res.confirm_message || `${res.target_model || model} may be expensive. Switch this channel to it?`,
        'Switch anyway',
        () => { void selectChannelModel(slug, res.target_model || model, undefined, res.confirm) })
      return
    }
    if (res && res.status === 'deferred') {
      // A turn is running: the owner keeps the pick for the next turn.
      apply(res.model || model, res.provider || slug)
      toast(`${res.model || model} queued — a turn is running, it applies on the next one`, 'ok')
      if (scrim) scrim.remove()
      return
    }
    apply((res && res.model) || model, (res && res.provider) || slug)
    toast(res && res.note ? String(res.note) : `Channel model → ${(res && res.model) || model}`, 'ok')
    if (scrim) scrim.remove()
  } catch (e) {
    const refusal = /** @type {any} */ (e)
    if (refusal && refusal.data && refusal.data.reason === 'revision_conflict') {
      toast('Channel changed while switching — try again', 'err')
    } else {
      toast(`Could not switch channel model: ${errMsg(e)}`, 'err')
    }
  } finally {
    switchingChannelModel = false
  }
}

// ── Files (managed file library) ────────────────────────────────────────────
// Browse the backend's managed files (`GET /api/files`), preview (`/api/files/read`)
// and download. Paths come from the server (its own root + denylist); the client
// never builds them.
/**
 * @param {HTMLElement} main
 */
function renderFiles(main) {
  const crumb = state.filesPath ? state.filesPath.split('/').filter(Boolean).slice(-2).join('/') : 'Library'
  main.append(
    strap('Files', crumb,
      h('button', { class: 'btn btn--sm btn--ghost', id: 'files-up', disabled: !state.filesParent, onclick: () => { if (state.filesParent) loadFiles(state.filesParent || '') } }, 'Up'),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: () => loadFiles(state.filesPath) }, 'Refresh'),
    ),
    h('div', { class: 'workspace workspace--files', style: `--preview-w:${state.filesPreviewW}px` },
      h('section', { class: 'panel' },
        h('div', { class: 'panel__bar' },
          h('span', { class: 'panel__tag' }, 'Library'),
          h('div', { class: 'crumbs', id: 'files-crumbs' }),
          h('span', { class: 'panel__spacer' }),
          h('span', { class: 'seg' },
            h('button', { class: `seg__btn seg__btn--list${state.filesView === 'list' ? ' on' : ''}`, id: 'files-view-list', title: 'List view', onclick: () => setFilesView('list') }, 'List'),
            h('button', { class: `seg__btn seg__btn--icons${state.filesView === 'icons' ? ' on' : ''}`, id: 'files-view-icons', title: 'Icon view', onclick: () => setFilesView('icons') }, 'Icons'),
          ),
        ),
        h('div', { class: 'panel__bar panel__bar--search' },
          h('span', { class: 'filesearch' },
            h('span', { class: 'filesearch__icon', html: SVG_SEARCH }),
            h('input', {
              class: 'filesearch__input', id: 'files-search', type: 'text', spellcheck: 'false',
              placeholder: 'Search the library…', value: state.filesQuery,
              oninput: (/** @type {Event} */ e) => setFilesQuery(/** @type {HTMLInputElement} */(e.target).value),
              onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { setFilesQuery(''); refreshFilesSearchChrome() } },
            }),
            h('button', { class: 'filesearch__clear', id: 'files-search-clear', title: 'Clear search', hidden: !state.filesQuery, onclick: () => { setFilesQuery(''); refreshFilesSearchChrome(); /** @type {HTMLInputElement | null} */($('#files-search'))?.focus() } }, '×'),
          ),
          h('span', { class: 'seg' },
            h('button', { class: `seg__btn${state.filesScope === 'folder' ? ' on' : ''}`, id: 'files-scope-folder', title: 'Filter the current folder', onclick: () => setFilesScope('folder') }, 'Folder'),
            h('button', { class: `seg__btn seg__btn--icons${state.filesScope === 'library' ? ' on' : ''}`, id: 'files-scope-library', title: 'Search the whole library', onclick: () => setFilesScope('library') }, 'Library'),
          ),
          h('span', { class: 'panel__spacer' }),
          h('span', { class: 'panel__label', id: 'files-search-status' }, ''),
        ),
        h('div', { class: 'panel__body' }, h('div', { class: 'filelist', id: 'file-list' }, 'loading…')),
      ),
      h('div', { class: 'splitter', id: 'files-split', title: 'Drag to resize', onpointerdown: startSplitDrag }),
      h('aside', { class: 'workspace__side panel' },
        h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Preview'), h('span', { class: 'panel__spacer' })),
        h('div', { class: 'panel__body' }, h('div', { class: 'filepreview', id: 'file-preview' })),
      ),
    ),
  )
  renderFileList()
  paintBreadcrumbs()
  paintFilePreview()
  refreshFilesSearchChrome()
  if (!state.filesLoaded) loadFiles('')
}

/**
 * Drag a workspace splitter to resize its preview pane (persisted per pane).
 * Serves both the Files view and the Comms preview.
 * @param {PointerEvent} e
 */
function startSplitDrag(e) {
  const split = /** @type {HTMLElement} */(e.currentTarget)
  const ws = split.closest('.workspace--files, .workspace--comms')
  if (!(ws instanceof HTMLElement)) return
  const comms = ws.classList.contains('workspace--comms')
  const store = comms ? 'hermes.commsPreviewW' : 'hermes.filesPreviewW'
  e.preventDefault()
  split.classList.add('dragging')
  const startX = e.clientX
  const startW = comms ? state.commsPreviewW : state.filesPreviewW
  const onMove = (/** @type {PointerEvent} */ ev) => {
    const w = Math.max(220, Math.min(760, startW + (startX - ev.clientX)))
    if (comms) state.commsPreviewW = w
    else state.filesPreviewW = w
    ws.style.setProperty('--preview-w', w + 'px')
  }
  const onUp = () => {
    document.removeEventListener('pointermove', onMove)
    document.removeEventListener('pointerup', onUp)
    split.classList.remove('dragging')
    try { localStorage.setItem(store, String(comms ? state.commsPreviewW : state.filesPreviewW)) } catch { /* private mode */ }
  }
  document.addEventListener('pointermove', onMove)
  document.addEventListener('pointerup', onUp)
}

/**
 * @param {string} path
 */
async function loadFiles(path) {
  try {
    const res = await listDir(path)
    const next = res && res.path ? String(res.path) : ''
    const changed = next !== state.filesPath
    state.filesPath = next
    state.filesParent = res && res.parent ? String(res.parent) : null
    state.filesRoot = res && (res.locked_root || res.root) ? String(res.locked_root || res.root) : null
    state.filesEntries = res && Array.isArray(res.entries) ? res.entries : []
    state.filesLoaded = true
    if (changed) { state.filesQuery = ''; state.filesScope = 'folder' }
    const up = /** @type {HTMLButtonElement | null} */($('#files-up')); if (up) up.disabled = !state.filesParent
    const label = document.querySelector('.strap__crumb'); if (label && state.view === 'files') label.textContent = state.filesPath ? (state.filesPath.split('/').filter(Boolean).pop() || '/') : 'Library'
    paintBreadcrumbs()
    refreshFilesSearchChrome()
    applyFilesSearch()
  } catch (e) { toast(`Files: ${errMsg(e)}`, 'err') }
}

// ── Files: search ───────────────────────────────────────────────────────────
// The managed-files API lists one directory at a time (no server-side search),
// so "Library" scope walks the tree breadth-first over `GET /api/files?path=`
// and filters locally. Bounds keep a deep or huge tree from hanging the tab.
const SEARCH_MAX_DIRS = 2000
const SEARCH_MAX_RESULTS = 300
const SEARCH_CONCURRENCY = 12
const SEARCH_TIME_BUDGET_MS = 10000
const SEARCH_DEBOUNCE = 220
/** @type {ReturnType<typeof setTimeout> | 0} */
let filesSearchTimer = 0
let filesSearchToken = 0
// Display root of the last library search, so result rows can show a path
// relative to it (the API's `root`/`locked_root` may not be pinned), plus how
// many folders it managed to walk (for the truncation notice).
let filesSearchBase = ''
let filesSearchDirs = 0

/**
 * List one managed directory (real backend, or synthetic tree in demo mode).
 * @param {string} path
 * @returns {Promise<any>}
 */
async function listDir(path) {
  if (demo) return demoList(path)
  return api(path ? `/api/files?path=${encodeURIComponent(path)}` : '/api/files')
}

/**
 * Build a `GET /api/files`-shaped response from the synthetic demo tree.
 * @param {string} path
 * @returns {{ path: string, parent: string | null, root: string, locked_root: string, entries: FsEntry[] }}
 */
function demoList(path) {
  const key = (path || DEMO_FILES_ROOT).replace(/\/+$/, '') || DEMO_FILES_ROOT
  const raw = DEMO_FILES[key] || []
  const entries = raw.map((f) => /** @type {FsEntry} */({
    name: f.name,
    path: `${key}/${f.name}`,
    is_directory: Boolean(f.is_directory),
    size: f.size || 0,
    mtime: 1796556900,
    mime_type: f.mime_type || (f.is_directory ? '' : 'application/octet-stream'),
  }))
  entries.sort((a, b) => (Number(b.is_directory) - Number(a.is_directory)) || a.name.localeCompare(b.name))
  const parts = key.split('/').filter(Boolean)
  return {
    path: key,
    parent: parts.length > 1 ? parts.slice(0, -1).join('/') : null,
    root: DEMO_FILES_ROOT,
    locked_root: DEMO_FILES_ROOT,
    entries,
  }
}

/** @param {string} name @param {string} q @returns {boolean} */
function nameMatches(name, q) { return (name || '').toLowerCase().includes(q) }

/**
 * Folder path of a file relative to the library root ('' at the root).
 * @param {string} p @param {string | null} root @returns {string}
 */
function relDir(p, root) {
  const normRoot = (root || '').replace(/\/+$/, '')
  let rel = p || ''
  if (normRoot && rel.startsWith(normRoot)) rel = rel.slice(normRoot.length)
  const parts = rel.split('/').filter(Boolean)
  parts.pop()
  return parts.join('/')
}

/** @param {string} v */
function setFilesQuery(v) {
  state.filesQuery = v
  applyFilesSearch()
  refreshFilesSearchChrome()
}

/** @param {'folder' | 'library'} scope */
function setFilesScope(scope) {
  state.filesScope = scope === 'library' ? 'library' : 'folder'
  try { localStorage.setItem('hermes.filesScope', state.filesScope) } catch { /* private mode */ }
  applyFilesSearch()
  refreshFilesSearchChrome()
}

/** Decide whether to run the deep search or just re-filter the loaded folder. */
function applyFilesSearch() {
  if (filesSearchTimer) { clearTimeout(filesSearchTimer); filesSearchTimer = 0 }
  if (state.filesScope === 'library' && state.filesQuery.trim()) {
    state.filesSearching = true
    filesSearchTimer = setTimeout(runLibrarySearch, SEARCH_DEBOUNCE)
  } else {
    filesSearchToken++
    state.filesSearching = false
    state.filesTruncated = false
    state.filesMatches = []
  }
  paintSearchStatus()
  renderFileList()
}

/** Sync the search box, clear button, scope pills and status label with state. */
function refreshFilesSearchChrome() {
  const input = /** @type {HTMLInputElement | null} */($('#files-search'))
  if (input && input.value !== state.filesQuery) input.value = state.filesQuery
  const clear = $('#files-search-clear'); if (clear) clear.hidden = !state.filesQuery
  const f = $('#files-scope-folder'); if (f) f.classList.toggle('on', state.filesScope === 'folder')
  const l = $('#files-scope-library'); if (l) l.classList.toggle('on', state.filesScope === 'library')
  paintSearchStatus()
}

function paintSearchStatus() {
  const el = $('#files-search-status')
  if (!el) return
  const q = state.filesQuery.trim()
  if (state.filesScope !== 'library' || !q) { el.textContent = ''; return }
  if (state.filesSearching) { el.textContent = `scanning · ${state.filesMatches.length}`; return }
  const n = state.filesMatches.length
  el.textContent = `${n} match${n === 1 ? '' : 'es'}`
}

/** Breadth-first walk of the library, filtering names locally. Aborts on a new query. */
async function runLibrarySearch() {
  const q = state.filesQuery.trim().toLowerCase()
  if (!q) return
  const token = ++filesSearchToken
  state.filesSearching = true
  state.filesTruncated = false
  state.filesMatches = []
  paintSearchStatus()
  renderFileList()
  const root = state.filesRoot || ''
  filesSearchBase = root
  filesSearchDirs = 0
  const startedAt = Date.now()
  let frontier = [root]
  const seen = new Set()
  let dirs = 0
  let rendered = 0
  while (frontier.length && state.filesMatches.length < SEARCH_MAX_RESULTS && dirs < SEARCH_MAX_DIRS && (Date.now() - startedAt) < SEARCH_TIME_BUDGET_MS) {
    if (token !== filesSearchToken) return
    const batch = frontier.splice(0, SEARCH_CONCURRENCY)
    const listings = await Promise.all(batch.map(async (dir) => {
      if (dir == null || seen.has(dir)) return null
      seen.add(dir)
      try { return await listDir(dir) } catch { return null }
    }))
    if (token !== filesSearchToken) return
    const next = []
    for (const data of listings) {
      if (!data) continue
      dirs++
      if (!filesSearchBase && data.path) filesSearchBase = String(data.path)
      for (const e of /** @type {FsEntry[]} */((data && data.entries) || [])) {
        if (e.is_directory) next.push(e.path)
        if (nameMatches(e.name, q)) state.filesMatches.push(e)
      }
    }
    frontier = frontier.concat(next)
    // Repaint only when the result count grew — one render per new match, so a
    // wide tree does not thrash the DOM once per directory walked.
    if (state.filesMatches.length !== rendered) { rendered = state.filesMatches.length; renderFileList() }
    paintSearchStatus()
  }
  if (token !== filesSearchToken) return
  state.filesSearching = false
  filesSearchDirs = dirs
  state.filesTruncated = dirs >= SEARCH_MAX_DIRS || state.filesMatches.length >= SEARCH_MAX_RESULTS || (Date.now() - startedAt) >= SEARCH_TIME_BUDGET_MS
  state.filesMatches.sort((a, b) => (Number(b.is_directory) - Number(a.is_directory)) || a.path.localeCompare(b.path))
  paintSearchStatus()
  renderFileList()
}

// Breadcrumb segments: from the locked root when the server pins one, else from "/".
/**
 * @param {string} path
 * @param {string | null} root
 * @returns {{ label: string, path: string }[]}
 */
function crumbsFor(path, root) {
  if (!path) return []
  const normRoot = root ? root.replace(/\/+$/, '') : null
  if (normRoot && path.startsWith(normRoot)) {
    /** @type {{ label: string, path: string }[]} */
    const items = [{ label: normRoot.split('/').filter(Boolean).pop() || normRoot, path: normRoot }]
    let acc = normRoot
    for (const seg of path.slice(normRoot.length).split('/').filter(Boolean)) { acc += '/' + seg; items.push({ label: seg, path: acc }) }
    return items
  }
  /** @type {{ label: string, path: string }[]} */
  const items = [{ label: 'root', path: '/' }]
  let acc = ''
  for (const seg of path.split('/').filter(Boolean)) { acc += '/' + seg; items.push({ label: seg, path: acc }) }
  return items
}

function crumbItems() {
  return crumbsFor(state.filesPath, state.filesRoot)
}

function paintBreadcrumbs() {
  const bar = $('#files-crumbs')
  if (!bar) return
  bar.textContent = ''
  const items = crumbItems()
  if (!items.length) { bar.append(h('span', { class: 'crumb crumb--dim' }, '—')); return }
  items.forEach((it, i) => {
    const last = i === items.length - 1
    bar.append(h('button', { class: `crumb${last ? ' crumb--cur' : ''}`, title: it.path, disabled: last, onclick: () => { if (!last) loadFiles(it.path) } }, it.label))
    if (!last) bar.append(h('span', { class: 'crumb__sep' }, '›'))
  })
  bar.scrollLeft = bar.scrollWidth
}

/**
 * @param {'list' | 'icons'} v
 */
function setFilesView(v) {
  state.filesView = v === 'icons' ? 'icons' : 'list'
  try { localStorage.setItem('hermes.filesView', state.filesView) } catch { /* private mode */ }
  const l = $('#files-view-list'); if (l) l.classList.toggle('on', state.filesView === 'list')
  const ic = $('#files-view-icons'); if (ic) ic.classList.toggle('on', state.filesView === 'icons')
  renderFileList()
}

function renderFileList() {
  const list = $('#file-list')
  if (!list) return
  list.textContent = ''
  const q = state.filesQuery.trim().toLowerCase()
  const deep = state.filesScope === 'library' && Boolean(q)
  if (deep) {
    list.className = 'filelist'
    if (!state.filesMatches.length) {
      list.append(h('div', { class: 'syslog__empty' }, state.filesSearching ? 'Searching the library…' : `No matches for “${state.filesQuery.trim()}”${state.filesTruncated ? ' in the folders searched' : ''}`))
      return
    }
    const root = state.filesRoot || ''
    for (const e of state.filesMatches) list.append(fileRow(e, relDir(e.path, filesSearchBase || root)))
    if (!state.filesSearching && state.filesTruncated) {
      list.append(h('div', { class: 'syslog__empty' }, `Stopped after ${filesSearchDirs} folders — some results may be missing.`))
    }
    return
  }
  const entries = q ? state.filesEntries.filter((e) => nameMatches(e.name, q)) : state.filesEntries
  if (!entries.length) {
    list.className = 'filelist'
    list.append(h('div', { class: 'syslog__empty' }, q ? `No matches for “${state.filesQuery.trim()}”` : '(empty directory)'))
    return
  }
  if (state.filesView === 'icons') {
    list.className = 'filegrid'
    for (const e of entries) list.append(fileCell(e))
  } else {
    list.className = 'filelist'
    for (const e of entries) list.append(fileRow(e))
  }
}

/**
 * @param {FsEntry} e
 * @param {string} [dirLabel] Folder of the file, shown in library-search results.
 * @returns {HTMLElement}
 */
function fileRow(e, dirLabel = '') {
  const kind = fileKind(e)
  const sel = state.filePreview && state.filePreview.path === e.path
  return h('button', { class: `filerow filerow--${kind}${sel ? ' sel' : ''}`, title: e.path, onclick: () => (e.is_directory ? loadFiles(e.path) : loadFilePreview(e)) },
    h('span', { class: 'filerow__name' }, (e.is_directory ? '▸ ' : '') + e.name),
    dirLabel ? h('span', { class: 'filerow__dir', title: dirLabel }, dirLabel) : null,
    h('span', { class: 'filerow__size' }, e.is_directory ? 'dir' : humanSize(e.size || 0)),
    h('span', { class: 'filerow__time' }, e.mtime ? relTime(e.mtime) : ''),
  )
}

const SVG_DIR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h3.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'
const SVG_IMG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 18l5-5 3 3 3-3 4 4"/></svg>'
const SVG_FILE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5"/></svg>'
const SVG_PDF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5"/><path d="M8.5 13h7M8.5 16.5h4.5"/></svg>'
const SVG_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
const SVG_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5 21 21"/></svg>'
const SVG_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
const SVG_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>'
const SVG_BOLT = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg>'
const SVG_GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.4 5.4l2.1 2.1M16.5 16.5l2.1 2.1M18.6 5.4l-2.1 2.1M7.5 16.5l-2.1 2.1"/></svg>'
const SVG_SPK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h3l5-4v14l-5-4H4z" fill="currentColor" stroke="none"/><path d="M15 8.5a4.5 4.5 0 0 1 0 7"/><path d="M17.6 6a8 8 0 0 1 0 12"/></svg>'
// Folder with an arrow out: "hand this file to the host's file manager".
const SVG_FOLDER_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h3.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 16.5V11"/><path d="M9.4 13.4 12 10.8l2.6 2.6"/></svg>'

/**
 * @param {FsEntry} e
 * @returns {'dir' | 'img' | 'pdf' | 'file'}
 */
function fileKind(e) {
  if (e.is_directory) return 'dir'
  const m = (e.mime_type || '').toLowerCase()
  if (isPdf(m, e.name)) return 'pdf'
  if (m.startsWith('image/')) return 'img'
  return 'file'
}

/**
 * @param {FsEntry} e
 * @returns {string}
 */
function fileIconSvg(e) {
  const kind = fileKind(e)
  if (kind === 'dir') return SVG_DIR
  if (kind === 'img') return SVG_IMG
  if (kind === 'pdf') return SVG_PDF
  return SVG_FILE
}

/**
 * @param {FsEntry} e
 * @returns {HTMLElement}
 */
function fileCell(e) {
  const kind = fileKind(e)
  const sel = state.filePreview && state.filePreview.path === e.path
  return h('button', { class: `filecell filecell--${kind}${sel ? ' sel' : ''}`, title: e.path, onclick: () => (e.is_directory ? loadFiles(e.path) : loadFilePreview(e)) },
    h('span', { class: 'filecell__icon', html: fileIconSvg(e) }),
    h('span', { class: 'filecell__name' }, e.name),
  )
}

/**
 * @param {FsEntry} e
 */
async function loadFilePreview(e) {
  try {
    const res = demo ? demoRead(e) : await api(`/api/files/read?path=${encodeURIComponent(e.path)}`)
    state.filePreview = {
      name: res.name || e.name, path: res.path || e.path,
      mime: res.mime_type || e.mime_type || '', size: res.size || 0, dataUrl: res.data_url || '',
    }
    renderFileList()
    paintFilePreview()
  } catch (e2) { toast(`Read failed: ${errMsg(e2)}`, 'err') }
}

/**
 * Synthetic `GET /api/files/read` response for demo mode.
 * @param {{ name: string, path: string, mime_type?: string | null, size?: number | null }} e
 * @returns {{ name: string, path: string, mime_type: string, size: number, data_url: string }}
 */
function demoRead(e) {
  const mime = e.mime_type || 'application/octet-stream'
  let dataUrl = ''
  if (mime === 'image/png') dataUrl = DEMO_PNG
  else if (isPdf(mime, e.name)) dataUrl = DEMO_PDF
  else {
    const bytes = new TextEncoder().encode(DEMO_FILE_TEXT[e.path] || `(demo file) ${e.name}\n`)
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    dataUrl = 'data:text/plain;base64,' + btoa(bin)
  }
  return { name: e.name, path: e.path, mime_type: mime, size: e.size || 0, data_url: dataUrl }
}

/**
 * Render a file preview (head, actions, body) into `box`.
 *
 * Shared by the Files view's preview pane and the Comms preview pane, so a file
 * previewed from a chat message behaves exactly like one opened in the library.
 * @param {HTMLElement} box
 * @param {FilePreview | null} p
 * @param {string} [emptyText] Message shown while nothing is selected.
 */
function paintPreview(box, p, emptyText = 'Select a file to preview.') {
  revokePreviewBlob(box)
  box.textContent = ''
  if (!p) { box.append(h('div', { class: 'syslog__empty' }, emptyText)); return }
  box.append(
    h('div', { class: 'filepreview__head' },
      h('span', { class: 'filepreview__name', title: p.path }, p.name),
      h('span', { class: 'panel__label' }, `${p.mime || 'file'} · ${humanSize(p.size)}`),
    ),
    h('div', { class: 'filepreview__acts' },
      h('button', { class: 'btn btn--sm btn--blue', onclick: () => downloadDataUrl(p.dataUrl, p.name) }, 'Download'),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: () => copy(p.path) }, 'Copy path'),
      // Same action as a chat file chip's reveal segment: hand the file to the
      // file manager of the machine the bridge runs on.
      hostOpener ? h('button', { class: 'btn btn--sm btn--ghost', title: `Show in ${hostOpener}`, onclick: () => openInHost(p.path) }, `Show in ${hostOpener}`) : null,
    ),
  )
  if (p.mime.startsWith('image/')) box.append(h('img', { class: 'filepreview__img', src: p.dataUrl, alt: p.name }))
  else if (isPdf(p.mime, p.name)) {
    // The read API hands back the bytes base64 in `data_url`; an <iframe> wants a
    // URL, and a data: frame is blocked by the CSP (`frame-src`), so promote the
    // payload to a blob: object URL (allowed by `frame-src 'self' blob:`).
    const url = dataUrlToObjectUrl(p.dataUrl, 'application/pdf')
    if (url) {
      previewBlobs.set(box, url)
      box.append(h('iframe', { class: 'filepreview__pdf', src: url, title: `${p.name} — PDF preview` }))
    } else {
      box.append(h('div', { class: 'syslog__empty' }, 'No inline preview — use Download.'))
    }
  }
  else if (isMarkdown(p.mime, p.name)) box.append(h('div', { class: 'filepreview__md msg__body', html: markdown(decodeDataUrlText(p.dataUrl).slice(0, 400000)) }))
  else if (isTexty(p.mime)) box.append(h('pre', { class: 'filepreview__text' }, decodeDataUrlText(p.dataUrl).slice(0, 200000)))
  else box.append(h('div', { class: 'syslog__empty' }, 'No inline preview — use Download.'))
}

function paintFilePreview() {
  const box = $('#file-preview')
  if (box) paintPreview(box, state.filePreview)
}

// ── Comms: preview a file delivered in a message ────────────────────────────
/**
 * Open a delivered file (a message chip) in the Comms preview pane beside the
 * chat. Reads the same managed-files API the Files view uses.
 * @param {DeliveredFile} ref
 */
async function openCommsPreview(ref) {
  try {
    const res = demo
      ? demoRead({ name: ref.name, path: ref.path, mime_type: ref.mime || guessMime(ref.name) })
      : await api(`/api/files/read?path=${encodeURIComponent(ref.path)}`)
    state.commsPreview = {
      name: res.name || ref.name, path: res.path || ref.path,
      mime: res.mime_type || guessMime(ref.name), size: res.size || 0, dataUrl: res.data_url || '',
    }
    paintCommsPreview()
  } catch (e) { toast(`Preview: ${errMsg(e)}`, 'err') }
}

/** Fill the Comms preview pane (and show/hide it) from state.commsPreview. */
function paintCommsPreview() {
  const ws = $('#comms-ws')
  if (ws) ws.classList.toggle('has-preview', Boolean(state.commsPreview))
  const box = $('#comms-preview')
  if (box) paintPreview(box, state.commsPreview, 'Click a delivered file to preview it here.')
}

function closeCommsPreview() {
  state.commsPreview = null
  paintCommsPreview()
}

// The blob: URLs backing PDF previews, one per preview box, revoked whenever
// that box is repainted so the objects do not leak across selections.
/** @type {Map<HTMLElement, string>} */
const previewBlobs = new Map()

/**
 * @param {HTMLElement} box
 */
function revokePreviewBlob(box) {
  const url = previewBlobs.get(box)
  if (url) { try { URL.revokeObjectURL(url) } catch { /* noop */ } previewBlobs.delete(box) }
}

/**
 * Turn the read API's base64 `data:` URL into a `blob:` object URL an <iframe>
 * can load (a `data:` frame is refused by the CSP).
 * @param {string} dataUrl
 * @param {string} [fallbackMime]
 * @returns {string} the object URL, or '' if the payload could not be decoded
 */
function dataUrlToObjectUrl(dataUrl, fallbackMime = 'application/octet-stream') {
  const blob = dataUrlToBlob(dataUrl, fallbackMime)
  if (!blob) return ''
  try { return URL.createObjectURL(blob) } catch { return '' }
}

/**
 * @param {string} dataUrl
 * @param {string} [fallbackMime]
 * @returns {Blob | null}
 */
function dataUrlToBlob(dataUrl, fallbackMime = 'application/octet-stream') {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return null
  const meta = dataUrl.slice(5, comma)
  const mime = meta.split(';')[0] || fallbackMime
  const payload = dataUrl.slice(comma + 1)
  try {
    if (/;base64/i.test(meta)) {
      const bin = atob(payload)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      return new Blob([bytes], { type: mime })
    }
    return new Blob([decodeURIComponent(payload)], { type: mime })
  } catch { return null }
}

/**
 * @param {string} mime
 * @param {string} name
 * @returns {boolean}
 */
function isPdf(mime, name) {
  const m = (mime || '').toLowerCase()
  return m === 'application/pdf' || m === 'application/x-pdf' || /\.pdf$/i.test(name || '')
}

/**
 * @param {string} mime
 * @param {string} name
 * @returns {boolean}
 */
function isMarkdown(mime, name) {
  const m = (mime || '').toLowerCase()
  return m.includes('markdown') || /\.(md|markdown|mdown)$/i.test(name || '')
}

/**
 * @param {string} mime
 * @returns {boolean}
 */
function isTexty(mime) {
  const m = (mime || '').toLowerCase()
  return m.startsWith('text/') || m.includes('json') || m.includes('xml') || m.includes('javascript') ||
    m.includes('yaml') || m.includes('shellscript') || m.includes('csv') || m === 'application/x-sh'
}

// Extension → MIME, used when a delivered file arrives without one (demo mode,
// or a read response that omits `mime_type`).
/** @type {Record<string, string>} */
const EXT_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif',
  pdf: 'application/pdf', md: 'text/markdown', markdown: 'text/markdown',
  txt: 'text/plain', log: 'text/plain', csv: 'text/csv', json: 'application/json',
  xml: 'application/xml', yml: 'text/yaml', yaml: 'text/yaml', html: 'text/html', htm: 'text/html',
}

/**
 * @param {string} name
 * @returns {string}
 */
function guessMime(name) {
  const ext = String(name || '').toLowerCase().split('.').pop() || ''
  return EXT_MIME[ext] || 'application/octet-stream'
}

/**
 * @param {string} dataUrl
 * @returns {string}
 */
function decodeDataUrlText(dataUrl) {
  try {
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch { return '' }
}

/**
 * @param {string} dataUrl
 * @param {string} name
 */
function downloadDataUrl(dataUrl, name) {
  if (!dataUrl) return
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = name || 'download'
  document.body.append(a)
  a.click()
  a.remove()
}

/**
 * @param {HTMLElement} main
 */
function renderAbout(main) {
  main.append(
    strap('About', 'LCARS · interface'),
    h('section', { class: 'panel', style: 'flex:1' },
      h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Library Computer'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, VER)),
      h('div', { class: 'panel__body' }, h('div', { class: 'grid' },
        h('div', { class: 'stat' }, h('div', { class: 'stat__k' }, 'Interface'), h('div', { class: 'stat__v' }, 'LCARS'), h('div', { class: 'stat__note' }, 'Library Computer Access/Retrieval System')),
        h('div', { class: 'stat lav' }, h('div', { class: 'stat__k' }, 'Agent'), h('div', { class: 'stat__v', html: esc(state.agentName) }), h('div', { class: 'stat__note' }, `Hermes agent gateway${state.hermesVersion ? ' · ' + state.hermesVersion : ''}`)),
        h('div', { class: 'stat blue' }, h('div', { class: 'stat__k' }, 'Transport'), h('div', { class: 'stat__v' }, 'JSON-RPC'), h('div', { class: 'stat__note' }, '/api/ws')),
        h('div', { class: 'stat teal' }, h('div', { class: 'stat__k' }, 'Privacy'), h('div', { class: 'stat__v' }, managed ? 'PROXIED' : 'DIRECT'), h('div', { class: 'stat__note' }, managed ? 'Token held by bridge' : 'Token in browser')),
        h('div', { class: 'stat green', style: 'grid-column:1/-1' }, h('div', { class: 'stat__k' }, 'Keyboard'), h('div', { class: 'stat__v', style: 'font-size:18px' }, 'Ctrl/⌘+K commands · Enter transmit'), h('div', { class: 'stat__note' }, 'Shift+Enter newline · Nav: 1–6 · Settings from the header')),
      )),
    ),
  )
}

async function refreshStatus() {
  try { state.status = await api('/api/status'); if (state.view === 'systems') renderView() } catch (e) { toast(errMsg(e), 'err') }
}
async function renderStats() {
  try { state.stats = await api('/api/system/stats'); toast('System statistics loaded', 'ok'); if (state.view === 'systems') renderView() } catch (e) { toast(errMsg(e), 'err') }
}

// ── connection modal ────────────────────────────────────────────────────────
// ── saved uplinks (direct mode only) ─────────────────────────────────────────
/**
 * @returns {{ name: string, gateway: string, token: string, t: number }[]}
 */
function listConnections() {
  try { return JSON.parse(localStorage.getItem('hermes.connections') || '[]') } catch { return [] }
}

/**
 * @param {string} name
 * @param {string} gateway
 * @param {string} token
 */
function saveConnection(name, gateway, token) {
  const list = listConnections()
  const key = (name || gateway).trim()
  const idx = list.findIndex((c) => c.name === key)
  const entry = { name: key, gateway: gateway.trim(), token, t: Date.now() }
  if (idx >= 0) list[idx] = entry
  else list.push(entry)
  localStorage.setItem('hermes.connections', JSON.stringify(list.slice(0, 12)))
  return list
}

/**
 * @param {string} name
 */
function deleteConnection(name) {
  const list = listConnections().filter((c) => c.name !== name)
  localStorage.setItem('hermes.connections', JSON.stringify(list))
  return list
}

/**
 * @param {string} name
 */
function applyConnection(name) {
  const c = listConnections().find((x) => x.name === name)
  if (!c) return
  cfg.gateway = c.gateway
  cfg.token = c.token
  localStorage.setItem('hermes.gateway', c.gateway)
  localStorage.setItem('hermes.token', c.token)
}

function openConnect() {
  const existing = $('#connect-scrim')
  if (existing) existing.remove()
  const gwField = /** @type {HTMLInputElement} */(h('input', { id: 'cfg-gw', value: managed ? location.origin : cfg.gateway, disabled: managed }))
  const tokField = /** @type {HTMLInputElement} */(h('input', { id: 'cfg-tok', type: 'password', value: managed ? '' : cfg.token, placeholder: managed ? '(handled by bridge)' : 'gateway session token', disabled: managed }))

  /** @type {Function} */
  let renderList = () => {}
  /**
   * @param {string} name
   */
  const selectAndConnect = (name) => {
    applyConnection(name)
    gwField.value = cfg.gateway
    tokField.value = cfg.token
    scrim.remove()
    reconnect()
  }
  const doSave = () => {
    const name = /** @type {HTMLInputElement} */($('#cfg-name')).value.trim()
    const gateway = /** @type {HTMLInputElement} */($('#cfg-gw')).value.trim()
    const token = /** @type {HTMLInputElement} */($('#cfg-tok')).value
    if (!gateway) return
    saveConnection(name, gateway, token)
    renderList()
    /** @type {HTMLInputElement} */($('#cfg-name')).value = ''
    toast('Uplink saved')
  }
  const connNode = () => {
    const list = listConnections()
    if (!list.length) return h('div', { class: 'hint' }, 'No saved uplinks yet.')
    const wrap = h('div', { class: 'conn-list' })
    for (const c of list) {
      const card = h('div', { class: 'conn-card', title: `Connect to ${c.name}` },
        h('span', { class: 'conn-card__name' }, c.name),
        h('span', { class: 'conn-card__gw' }, c.gateway),
        h('button', {
          class: 'conn-card__x',
          title: 'Remove',
          onclick: (/** @type {MouseEvent} */ e) => { e.stopPropagation(); deleteConnection(c.name); renderList(); toast('Uplink removed') },
        }, '×'),
      )
      card.addEventListener('click', () => selectAndConnect(c.name))
      wrap.append(card)
    }
    return wrap
  }

  const listSection = h('div', { class: 'field' })
  renderList = () => { listSection.innerHTML = ''; listSection.append(connNode()) }

  const savedBlock = managed ? '' : h('div', { class: 'field' },
    h('label', {}, 'Saved uplinks'),
    listSection,
    h('div', { class: 'save-row' },
      h('input', { id: 'cfg-name', type: 'text', placeholder: 'Name for this uplink' }),
      h('button', { class: 'btn btn--sm', onclick: doSave }, 'Save'),
    ),
  )

  const scrim = h('div', { class: 'scrim', id: 'connect-scrim', onclick: (/** @type {MouseEvent} */ e) => { if (e.target === scrim) scrim.remove() } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal__bar' }, 'Uplink Configuration'),
      h('div', { class: 'modal__body' },
        savedBlock,
        h('div', { class: 'field' }, h('label', {}, 'Gateway endpoint'), gwField),
        h('div', { class: 'field' }, h('label', {}, 'Access code'), tokField),
        h('div', { class: 'hint' }, managed
          ? 'This interface is running through the local bridge; the session token is held server-side and never exposed to the browser.'
          : 'Direct mode: the token is stored in this browser and sent to the gateway. For the most secure setup, run the interface via the bridge (npm start) so the token never leaves the server.'),
        h('div', { class: 'modal__actions' },
          h('button', { class: 'btn btn--ghost', onclick: () => scrim.remove() }, 'Cancel'),
          !managed ? h('button', { class: 'btn btn--blue', onclick: () => {
            cfg.gateway = /** @type {HTMLInputElement} */($('#cfg-gw')).value.trim()
            cfg.token = /** @type {HTMLInputElement} */($('#cfg-tok')).value
            localStorage.setItem('hermes.gateway', cfg.gateway)
            localStorage.setItem('hermes.token', cfg.token)
            scrim.remove()
            reconnect()
          } }, 'Reconnect') : '',
          managed ? h('button', { class: 'btn', onclick: () => scrim.remove() }, 'Close') : '',
        ),
      ),
    ),
  )
  document.body.append(scrim)
  renderList()
}

// ── agent profile switcher ──────────────────────────────────────────────────
async function openProfiles() {
  if (demo) { toast('Profiles are unavailable in demo mode'); return }
  /** @type {any[]} */
  let list = []
  try {
    const res = await api('/api/profiles')
    list = (res && res.profiles) || []
  } catch (e) { toast(`Could not load profiles: ${errMsg(e)}`, 'err'); return }
  const cur = state.agentName
  const rows = list.map((p) => h('button', { class: `conn-card${(p.name === cur || p.display_name === cur) ? ' cur' : ''}`, title: p.name, onclick: () => selectProfile(p.name) },
    h('span', { class: 'conn-card__name' }, p.display_name || p.name),
    h('span', { class: 'conn-card__gw' }, `${p.name}${p.model ? ' · ' + p.model : ''}`),
  ))
  const scrim = h('div', { class: 'scrim', id: 'profiles-scrim', onclick: (/** @type {MouseEvent} */ e) => { if (e.target === scrim) scrim.remove() } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal__bar' }, 'Agent profile'),
      h('div', { class: 'modal__body' },
        h('div', { class: 'conn-list' }, ...(rows.length ? rows : [h('div', { class: 'hint' }, 'No profiles found.')])),
        h('div', { class: 'hint' }, 'Selecting a profile sets the sticky active profile — used by new sessions and CLI/gateway runs. Restart the bridge to run the dashboard under it.'),
        h('div', { class: 'modal__actions' }, h('button', { class: 'btn btn--ghost', onclick: () => scrim.remove() }, 'Close')),
      ),
    ),
  )
  document.body.append(scrim)
}

/**
 * @param {string} name
 */
async function selectProfile(name) {
  try {
    await api('/api/profiles/active', { method: 'POST', body: JSON.stringify({ name }) })
    document.getElementById('profiles-scrim')?.remove()
    await loadAgentIdentity()
    toast(`Active profile set to ${name}`, 'ok')
  } catch (e) { toast(`Could not set profile: ${errMsg(e)}`, 'err') }
}

function reconnect() {
  gw.disconnect()
  gw.url = wsUrl()
  gw.connect()
  toast('Re-hailing gateway…')
}

// ── toasts ──────────────────────────────────────────────────────────────────
/**
 * @param {string} text
 * @param {string} [kind]
 */
function toast(text, kind = '') {
  sfxPlay(kind === 'err' ? 'error' : kind === 'ok' ? 'ok' : 'tap')
  const toasts = $('#toasts')
  if (!toasts) return
  const t = h('div', { class: `toast ${kind}` }, text)
  toasts.append(t)
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; setTimeout(() => t.remove(), 400) }, 4200)
}

/**
 * @param {number | string} n
 * @returns {string}
 */
function fmtNum(n) {
  const v = Number(n)
  if (!isFinite(v)) return '0'
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M'
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k'
  return String(v)
}

/**
 * Format a free-disk figure (in MB) with a size-appropriate unit, so a large
 * volume reads in GB instead of a raw "147.1k MB".
 * @param {number | string} mb
 * @returns {string}
 */
function fmtDiskFree(mb) {
  const v = Number(mb)
  if (!isFinite(v)) return '— free'
  if (v >= 1e6) return (v / 1e6).toFixed(1) + ' TB free'
  if (v >= 1e3) return (v / 1e3).toFixed(1) + ' GB free'
  return String(v) + ' MB free'
}

// ── clock ───────────────────────────────────────────────────────────────────
function tick() {
  const rd = $('#rd-clock'); if (rd) rd.innerHTML = `${fmtClock()}<br /><span id="rd-date">${fmtDate()}</span>`
  const sd = $('#rd-stardate'); if (sd) sd.textContent = stardate()
}
setInterval(tick, 1000)
tick()

// ── boot ───────────────────────────────────────────────────────────────────
const ftVer = $('#ft-ver'); if (ftVer) ftVer.textContent = `${VER}${managed ? ' · bridge' : ''}`

// Sound effects: the AudioContext unlocks on the first user gesture, and the
// header control reflects/persists the enabled state and volume.
sfxUnlock()
// iOS grants Web Audio "user activation" only for specific events: a touch
// `pointerdown` does NOT qualify, but `pointerup`/`touchend`/`click`/`keydown`
// do (a mouse `pointerdown` also does). Listen on the qualifying ones so the
// context actually unlocks on a touch device.
for (const ev of ['pointerup', 'touchend', 'click', 'keydown', 'pointerdown']) {
  window.addEventListener(ev, sfxUnlock, { once: true, passive: true })
}
const sfxBtn = $('#sfx-toggle')
const sfxVol = /** @type {HTMLInputElement | null} */($('#sfx-vol'))
function paintSfx() {
  if (sfxBtn) { sfxBtn.classList.toggle('on', sfxEnabled()); sfxBtn.setAttribute('aria-pressed', String(sfxEnabled())) }
  if (sfxVol) { sfxVol.value = String(Math.round(sfxVolume() * 100)); sfxVol.disabled = !sfxEnabled() }
}
sfxBtn?.addEventListener('click', () => { sfxToggle(); paintSfx() })
sfxVol?.addEventListener('input', () => sfxSetVolume(Number(sfxVol.value) / 100))
paintSfx()
applyReducedMotion()
// A crisp blip on any control press (nav switches play their own 'switch' cue).
document.addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target.closest('button, .btn, .seg__btn, .chip, .crumb, .filecell') : null
  if (el && !el.classList.contains('nav')) sfxPlay('tap')
})

document.querySelectorAll('.nav[data-view]').forEach((n) => n.addEventListener('click', () => setView((/** @type {HTMLElement} */(n)).dataset.view || 'comms')))
$('#btn-connect')?.addEventListener('click', openConnect)
$('#btn-refresh')?.addEventListener('click', () => {
  if (swUpdateReady) {
    toast('New version — refreshing…', 'info')
    hardReload()
  } else {
    toast('No update pending — forced reload', 'info')
    hardReload()
  }
})
document.querySelector('.brand')?.addEventListener('click', openProfiles)
$('#btn-settings')?.addEventListener('click', openSettings)
$('#btn-command')?.addEventListener('click', openCommandPalette)
window.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
  // Ctrl/⌘+K toggles the command palette from anywhere — checked before the
  // input/textarea guard so it also works while the composer is focused.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault()
    openCommandPalette()
    return
  }
  if (e.key === 'Escape') {
    if (paletteScrim) { closeCommandPalette(); return }
    if (settingsScrim) { closeSettings(); return }
    const scrim = document.getElementById('connect-scrim')
    if (scrim) { scrim.remove(); return }
  }
  const target = e.target
  if (target instanceof HTMLElement && target.matches('input, textarea')) return
  // While a modal (palette / settings) is open, don't let the view shortcuts
  // switch the console behind it.
  if (paletteScrim || settingsScrim) return
  /** @type {Record<string, string>} */
  const map = { '1': 'comms', '2': 'sessions', '3': 'systems', '4': 'models', '5': 'files', '6': 'about' }
  if (map[e.key]) setView(map[e.key])
})

setView('comms')
if (!cfg.gateway && !managed && !demo) openConnect()
const initialView = new URLSearchParams(location.search).get('view')
if (initialView) setView(initialView)

// ── Service Worker update tracking (PWA hard-refresh) ──────────────────
/** @type {ServiceWorkerRegistration | null} */
let swReg = null
let swUpdateReady = false

if ('serviceWorker' in navigator && !demo && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      swReg = reg
      // Listen for new versions arriving while this tab is open.
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            // New SW is ready behind the old one — mark for refresh button.
            swUpdateReady = true
            paintConnection(state.conn)
          }
        })
      })
      // If an SW from a previous visit is already controlling, check if
      // the registered script differs (stale SW scenario).
      if (reg.active && reg.installing === null) {
        // No 'updatefound' fires for already-active SWs — compare script URL.
        navigator.serviceWorker.getRegistrations().then((regs) => {
          regs.forEach((/** @type {any} */ r) => {
            if (r.scriptURL !== 'http://localhost/sw.js' &&
                r.scriptURL !== location.origin + '/sw.js') return
            // Already controlled, no install event — nothing to do.
          })
        }).catch(() => {})
      }
    }).catch(() => {})
  })
}

// ── Auto-update (PWA): pick up a redeployed build without a manual refresh ──
// The bridge stamps every asset URL with a cache-bust token derived from the
// newest mtime under `public/` (assetStamp), and index.html is served `no-store`
// — so the app.js script URL in the served HTML is a live fingerprint of the
// deployed code. Poll it (a small GET of index.html, no-store) and reload when it
// changes, so an installed home-screen app picks up a new build on its own. A
// bridge started before the assetStamp change freezes that token, so the poll
// cannot see an edit there; the manual Refresh button (revalidateAssets, which
// bypasses the HTTP cache) stays the fallback, and a bridge restart restores it.
const AUTO_UPDATE_MS = 30_000
let deployStamp = ''
let updatePending = false

/** The app.js URL the page actually loaded (bridge-stamped), or '' if absent. */
function loadedAssetStamp() {
  const el = document.querySelector('script[src*="app.js"]')
  return el ? (el.getAttribute('src') || '') : ''
}

/** The app.js URL the bridge currently serves, read from the shell HTML. */
async function servedAssetStamp() {
  const res = await fetch('index.html', { cache: 'no-store' })
  if (!res.ok) return null
  const html = await res.text()
  const m = /<script[^>]*\bsrc=["']([^"']*app\.js[^"']*)["']/i.exec(html)
  return m ? m[1] : null
}

/** Is the operator mid-task (streaming, or a non-empty draft to lose)? */
function operatorBusy() {
  if (state.streaming) return true
  const ta = /** @type {HTMLTextAreaElement | null} */(document.getElementById('composer-input'))
  return Boolean(ta && ta.value.trim())
}

/** Poll the served shell for a changed build and reload into it once idle. */
async function checkForUpdate() {
  if (document.visibilityState !== 'visible' || !deployStamp) return
  let served = null
  try { served = await servedAssetStamp() } catch { return } // offline / transient
  if (!served || served === deployStamp) return
  if (updatePending) {
    // Already flagged once — reload the moment the operator is idle.
    if (!operatorBusy()) hardReload()
    return
  }
  updatePending = true
  if (operatorBusy()) { toast('New version available — reloading when idle', 'info'); return }
  toast('New version — reloading…', 'info')
  hardReload()
}

if (window.isSecureContext) {
  deployStamp = loadedAssetStamp()
  if (deployStamp) {
    setInterval(() => { void checkForUpdate() }, AUTO_UPDATE_MS)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkForUpdate() })
    window.addEventListener('online', () => { void checkForUpdate() })
  }
}
if (demo) window.__lcarsCheckUpdate = checkForUpdate

/**
 * Hard-refresh: revalidate every same-origin asset this page loaded, then reload.
 * A plain reload only re-fetches index.html (served `no-store`); the JS/CSS URLs
 * keep their `?v=` query and the bridge serves them `public, max-age=3600`, so
 * modules would come back from the HTTP cache — the page then still runs the old
 * code while reporting a fresh load. Re-fetching each loaded resource with
 * `cache: 'reload'` overwrites those cache entries first, so the reload that
 * follows reads the code on disk even while the bridge process keeps running.
 * Falls back to a cache-busting reload if no SW update is available.
 */
async function hardReload() {
  await revalidateAssets()
  if (swReg && swReg.installing) {
    // Message the installing SW to skip-wait, then claim + reload.
    swReg.installing.postMessage({ type: 'skip-waiting' })
    const reg = swReg
    swReg.installing.addEventListener('statechange', function onReady() {
      if (reg.installing?.state === 'activated') {
        reg.installing.removeEventListener('statechange', onReady)
        reg.update()
        // Force reload with cache-bust to avoid serving from any intermediate cache.
        location.replace(reloadUrl())
      }
    })
    return
  }
  // No SW update available — just force a fresh load.
  location.replace(reloadUrl())
}

/**
 * The current URL with a fresh `refresh` cache-bust token. Built through
 * URLSearchParams so an existing query (e.g. `?view=…`, `?demo=1`) is preserved
 * instead of being corrupted into `…?view=…?refresh=…`.
 * @returns {string}
 */
function reloadUrl() {
  const u = new URL(location.href)
  u.searchParams.set('refresh', String(Date.now()))
  return u.href
}

/**
 * Re-fetch every same-origin static resource this document loaded with
 * `cache: 'reload'` (bypasses the HTTP cache and refreshes the stored entry).
 * Uses the resource timing buffer as the list — it is exactly what the page
 * pulled in, modules included. Best effort: a failure must never block the reload.
 */
async function revalidateAssets() {
  try {
    /** @type {Set<string>} */
    const urls = new Set()
    for (const entry of performance.getEntriesByType('resource')) {
      const u = entry.name
      if (!u.startsWith(location.origin)) continue
      const p = new URL(u).pathname
      if (p.startsWith('/api/') || p.startsWith('/__ui/')) continue
      if (!/\.(js|mjs|css|webmanifest|png|svg|woff2?)$/i.test(p)) continue
      urls.add(u)
    }
    await Promise.allSettled([...urls].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})))
  } catch { /* best effort */ }
}

if (demo) startDemo()
else { gw.connect(); probeGate() }

function startDemo() {
  document.body.classList.add('demo')
  state.conn = 'open'
  paintConnection('open')
  state.status = DEMO.status
  state.hermesVersion = DEMO.status.version
  state.sessions = DEMO.sessions
  state.sessionId = DEMO.session.runtimeId
  state.storedId = DEMO.session.storedId
  state.info = { model: DEMO.session.model }
  state.messages = /** @type {Message[]} */(DEMO.messages.map((m) => ({ ...m })))
  state.tools = /** @type {Map<string, ToolCard>} */(new Map(DEMO.tools.map((t) => [t.id, { ...t }])))
  state.usage = DEMO.usage
  state.feed = DEMO.feed.map((f) => ({ ...f }))
  state.streaming = false
  const ftHermes = $('#ft-hermes'); if (ftHermes) ftHermes.textContent = DEMO.status.version
  const ftVer2 = $('#ft-ver'); if (ftVer2) ftVer2.textContent = `${VER} · demo`
  const rdVessel = $('#rd-vessel'); if (rdVessel) rdVessel.textContent = 'demo'
  const ftMsg = $('#ft-msg'); if (ftMsg) ftMsg.textContent = 'Demo data — synthetic, read-only preview'
  document.title = 'HERMES · LCARS Interface (demo)'
  paintSessionChrome()
  renderView()
}
