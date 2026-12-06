// app.js — HERMES · LCARS Interface
import { GatewayClient } from './rpc.js'
import { DEMO } from './demo.js'
import {
  $, h, esc, markdown, fmtClock, fmtDate, stardate, relTime, timeOf, shortId, autoGrow, copy,
} from './util.js'

const VER = 'v1.0'
const MAX_ATTACH_BYTES = 64 * 1024 * 1024
const ATTACH_TIMEOUT = 120_000

// ── configuration ───────────────────────────────────────────────────────────
const boot = window.__HERMES_UI__ || null // injected by the bridge
const managed = Boolean(boot)
const demo = new URLSearchParams(location.search).has('demo') || Boolean(window.__HERMES_UI_DEMO__)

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

function restUrl(path) {
  const base = managed ? location.origin : cfg.gateway
  return new URL(path, base).toString()
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) }
  if (!managed && cfg.token) headers['X-Hermes-Session-Token'] = cfg.token
  if (opts.body && !headers['content-type']) headers['content-type'] = 'application/json'
  const res = await fetch(restUrl(path), { ...opts, headers })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(`${res.status} ${text.slice(0, 160)}`)
  }
  const ct = res.headers.get('content-type') || ''
  return ct.includes('application/json') ? res.json() : res.text()
}

// ── state ───────────────────────────────────────────────────────────────────
const state = {
  view: 'comms',
  conn: 'idle',
  ready: null,
  status: null,
  stats: null,
  hermesVersion: '',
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
}

const feedPush = (kind, text) => {
  state.feed.unshift({ t: fmtClock(), kind, text })
  state.feed = state.feed.slice(0, 80)
  if (state.view === 'comms') renderFeed()
}

// Reasoning (thinking) streams into the telemetry feed: one live entry that
// grows while the model thinks, sealed when the turn ends. Renders are
// coalesced so token-by-token deltas don't thrash the DOM.
let feedTimer = 0
const scheduleFeedRender = () => {
  if (feedTimer) return
  feedTimer = setTimeout(() => { feedTimer = 0; if (state.view === 'comms') renderFeed() }, 60)
}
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
const gw = new GatewayClient({
  url: wsUrl(),
  onState: (s, detail) => {
    state.conn = s
    paintConnection(s, detail)
    if (s === 'open') onConnected()
  },
  onEvent: onGatewayEvent,
  onRequest: onGatewayRequest,
  onLog: (kind, detail) => { if (kind === 'protocol_error') toast('Protocol desync from gateway', 'err') },
})

function paintConnection(s, detail) {
  const lamp = $('#lamp-link')
  lamp.className = 'lamp ' + (s === 'open' ? 'on green' : s === 'connecting' || s === 'reconnecting' ? 'on amber' : s === 'error' ? 'on red' : '')
  const map = { idle: 'standby', connecting: 'hailing…', open: 'online', reconnecting: `re-acquiring (${detail?.attempt || ''})`, closed: 'offline', error: 'fault' }
  $('#ft-link').textContent = map[s] || s
  $('#rail-status').innerHTML = `<b>Uplink</b>${esc(map[s] || s)}`
}

let deepLinked = false
let hadConnection = false
async function onConnected() {
  try {
    const st = await api('/api/status')
    state.status = st
    state.hermesVersion = st.version || ''
    $('#ft-hermes').textContent = st.version || '—'
    $('#rd-vessel').textContent = st.hermes_home ? st.hermes_home.split('/').pop() : 'Hermes'
    if (state.view === 'systems') renderView()
  } catch (e) { /* status is optional */ }
  refreshSessions()
  if (!deepLinked) {
    deepLinked = true
    hadConnection = true
    const q = new URLSearchParams(location.search)
    if (q.get('new')) newSession()
    else if (q.get('session')) resumeSession(q.get('session'))
  } else if (hadConnection) {
    // Reconnected: re-resume the open channel so a turn that finished while we were
    // offline (or messages we missed) show up. Skip while a turn is streaming.
    if (state.storedId && !state.streaming) resyncSession()
  }
}

async function resyncSession() {
  try {
    const res = await gw.request('session.resume', { session_id: state.storedId, inline_images: false }, 60_000)
    state.sessionId = res.session_id
    state.storedId = res.resumed || state.storedId
    if (res.info) state.info = res.info
    hydrateTranscript(res.messages || [])
    if (state.view === 'comms') { renderTranscript(); paintSessionChrome(); scrollTranscript() }
  } catch { /* keep the current transcript if the channel is gone */ }
}

// ── gateway events ──────────────────────────────────────────────────────────
function onGatewayEvent(type, payload, params) {
  const sid = params.session_id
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
    case 'message.interim':
      if (forActive && payload.text) appendDelta(payload.text + '\n')
      break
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
      $('#ft-msg').textContent = payload.text || ''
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
      dismissRequest(payload.id)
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

function onGatewayRequest(method, params, id) {
  if (method === 'approval') return cardApproval(params, id)
  if (method === 'clarify') return cardClarify(params, id)
  if (method === 'sudo' || method === 'secret' || method === 'vault.unlock_prompt' ||
      method === 'vault.save_login' || method === 'vault.code') return cardValue(method, params, id)
  // Unhandled: fail fast so the agent doesn't wait out its deadline.
  gw.respondError(id, -32601, `LCARS does not handle the "${method}" request`)
}

function closeRequest(id) {
  const entry = pendingRequests.get(id)
  if (entry) { entry.scrim.remove(); pendingRequests.delete(id) }
}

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

function cardApproval(p, id) {
  const kind = p.kind || 'command'
  const rows = []
  if (p.command) rows.push(h('pre', { class: 'req__cmd' }, p.command))
  if (p.description) rows.push(h('p', { class: 'req__desc' }, p.description))
  if (p.path) rows.push(h('p', { class: 'req__meta' }, `${p.access === 'read_write' ? 'Read + write' : 'Read'} access: ${p.path}`))
  if (p.host) rows.push(h('p', { class: 'req__meta' }, `Network access: ${p.label || p.host}`))
  if (p.risk) rows.push(h('p', { class: 'req__risk' }, p.risk))
  if (p.tool_name) rows.push(h('p', { class: 'req__meta' }, `Tool: ${p.tool_name}`))

  const choices = p.choices && p.choices.length ? p.choices : ['once', 'session', 'always', 'deny']
  const labels = { once: 'Allow once', session: 'Allow for session', always: 'Always allow', deny: 'Deny' }
  const actions = choices.map((c) => h('button', {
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

function cardClarify(p, id) {
  const body = []
  const inputs = new Map()
  for (const q of p.questions || []) {
    const field = h('div', { class: 'field' })
    field.append(h('label', {}, q.question))
    let input
    if (q.choices && q.choices.length) {
      if (q.multi_select) {
        const wrap = h('div', { class: 'req__choices' })
        for (const c of q.choices) wrap.append(h('label', { class: 'req__choice' }, h('input', { type: 'checkbox', value: c }), c))
        input = { node: wrap, value: () => [...wrap.querySelectorAll('input:checked')].map((x) => x.value).join(', ') }
      } else {
        const sel = h('select', {})
        sel.append(h('option', { value: '' }, '—'))
        for (const c of q.choices) sel.append(h('option', { value: c }, c))
        input = { node: sel, value: () => sel.value }
      }
    } else {
      const inp = h('input', { type: 'text', placeholder: 'your answer…' })
      input = { node: inp, value: () => inp.value }
    }
    inputs.set(q.qid, input)
    field.append(input.node)
    body.push(field)
  }
  const scrim = requestModal('Clarification', body, [
    h('button', { class: 'btn btn--ghost', onclick: () => { closeRequest(id); gw.respond(id, { answers: null, outcome: 'cancelled' }) } }, 'Skip'),
    h('button', { class: 'btn btn--blue', onclick: () => {
      const answers = {}
      for (const [qid, inp] of inputs) answers[qid] = inp.value() || null
      closeRequest(id)
      gw.respond(id, { answers, outcome: 'submitted' })
      feedPush('status', 'Clarify answered')
    } }, 'Submit'),
  ])
  pendingRequests.set(id, { scrim })
}

function cardValue(method, p, id) {
  const title = method === 'sudo' ? 'Sudo password'
    : method === 'secret' ? `Secret · ${p.env_var || ''}`
    : method === 'vault.code' ? `One-time code${p.site ? ' · ' + p.site : ''}`
    : method === 'vault.save_login' ? `Save login · ${p.site || p.origin || ''}`
    : `Unlock ${p.display_name || p.backend || 'vault'}`
  const body = []
  const prompt = p.prompt || (p.command ? `Sudo required:\n${p.command}` : '') || p.hint || ''
  if (prompt) body.push(h('p', { class: 'req__desc' }, prompt))

  const submit = (value) => { closeRequest(id); gw.respond(id, { value }) }
  if (method === 'vault.save_login') {
    const idf = h('input', { type: 'text', autocomplete: 'off' })
    const pw = h('input', { type: 'password', autocomplete: 'off' })
    body.push(h('div', { class: 'field' }, h('label', {}, 'Identifier'), idf))
    body.push(h('div', { class: 'field' }, h('label', {}, 'Password'), pw))
    pendingRequests.set(id, { scrim: requestModal(title, body, [
      h('button', { class: 'btn btn--ghost', onclick: () => submit('') }, 'Skip'),
      h('button', { class: 'btn', onclick: () => submit(JSON.stringify({ identifier: idf.value, password: pw.value })) }, 'Save'),
    ]) })
    queueMicrotask(() => idf.focus())
    return
  }
  const inp = h('input', { type: 'password', autocomplete: 'off', placeholder: '••••••••' })
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(inp.value) } })
  body.push(h('div', { class: 'field' }, h('label', {}, 'Value'), inp))
  const scrim = requestModal(title, body, [
    h('button', { class: 'btn btn--ghost', onclick: () => submit('') }, 'Skip'),
    h('button', { class: 'btn', onclick: () => submit(inp.value) }, 'Submit'),
  ])
  pendingRequests.set(id, { scrim })
  queueMicrotask(() => inp.focus())
}

// ── transcript operations ───────────────────────────────────────────────────
function startAssistant() {
  state.streaming = true
  state.tools = new Map()
  state.messages.push({ role: 'assistant', text: '', reasoning: '', ts: Date.now() / 1000 })
  appendMessageNode(state.messages.length - 1)
  scrollTranscript()
  setBusy(true)
}

function appendDelta(text) {
  if (!text) return
  const last = state.messages[state.messages.length - 1]
  if (!last || last.role !== 'assistant') { startAssistant() }
  const m = state.messages[state.messages.length - 1]
  m.text = (m.text || '') + text
  const node = document.querySelector(`[data-msg="${state.messages.length - 1}"] .msg__body`)
  if (node) { node.innerHTML = markdown(m.text); node.classList.add('stream-cursor') }
  scrollTranscript()
}

function appendReasoning(text) {
  if (!text) return
  let last = state.messages[state.messages.length - 1]
  if (!last || last.role !== 'assistant') { startAssistant(); last = state.messages[state.messages.length - 1] }
  last.reasoning = (last.reasoning || '') + text
  feedReasoning(text)
  scrollTranscript()
}

function finishAssistant(payload) {
  state.streaming = false
  const m = state.messages[state.messages.length - 1]
  if (m && m.role === 'assistant') {
    if ((!m.text || !m.text.trim()) && typeof payload.text === 'string' && payload.text.trim()) m.text = payload.text
    m.status = payload.status
    m.ts = Date.now() / 1000
  }
  appendMessageNode(state.messages.length - 1, true)
  commitReasoning()
  if (payload.usage) { state.usage = { ...(state.usage || {}), usage: payload.usage }; renderMeters() }
  setBusy(false)
  scrollTranscript()
}

function startTool(p) {
  state.toolCount++
  $('#lamp-tools').classList.add('on', 'amber')
  const card = {
    id: p.tool_id, name: p.name, context: p.context, args: p.args, argsText: p.args_text,
    status: 'run', startedAt: performance.now(),
  }
  state.tools.set(p.tool_id, card)
  const holder = $('#transcript-inner')
  const node = toolNode(card)
  holder.append(node)
  scrollTranscript()
}

function finishTool(p) {
  const card = state.tools.get(p.tool_id) || { id: p.tool_id, name: p.name }
  Object.assign(card, {
    status: p.error ? 'err' : 'done', result: p.result, summary: p.summary, resultText: p.result_text,
    duration: p.duration_s, diff: p.inline_diff,
  })
  state.tools.set(p.tool_id, card)
  const node = document.querySelector(`.tool[data-id="${cssEscape(p.tool_id)}"]`)
  if (node) node.replaceWith(toolNode(card, true))
  $('#lamp-tools').classList.remove('on')
  scrollTranscript()
}

function toolNode(card, done = false) {
  const running = card.status === 'run'
  const body = h('div', { class: 'tool__body' })
  if (card.args || card.argsText) body.append(h('div', { class: 'tool__label' }, 'Arguments'), h('pre', {}, card.argsText || JSON.stringify(card.args, null, 2)))
  if (card.diff) body.append(h('div', { class: 'tool__label' }, 'Diff'), h('pre', {}, card.diff))
  if (card.result !== undefined || card.resultText) body.append(h('div', { class: 'tool__label' }, 'Result'), h('pre', {}, card.resultText || JSON.stringify(card.result, null, 2).slice(0, 6000)))
  const status = h('span', { class: `tool__status ${running ? 'run' : card.status === 'err' ? 'err' : 'done'}` },
    running ? 'running…' : card.status === 'err' ? 'error' : (card.duration ? `${card.duration.toFixed(1)}s` : 'complete'))
  const node = h('div', { class: 'tool', dataset: { id: card.id } },
    h('div', { class: 'tool__head', onclick: (e) => node.classList.toggle('open') },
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

function messageNode(m, index) {
  const isUser = m.role === 'user'
  const isSystem = m.role === 'system' || m.role === 'tool'
  const cls = isUser ? 'msg--user' : isSystem ? 'msg--system' : 'msg--assistant'
  const who = isUser ? 'Operator' : isSystem ? (m.name || 'System') : 'Hermes'
  const body = h('div', { class: 'msg__body' })
  body.innerHTML = markdown(m.text || '')
  if (state.streaming && index === state.messages.length - 1 && !isUser) body.classList.add('stream-cursor')
  const children = [
    h('div', { class: 'msg__head' },
      h('span', { class: 'msg__who' }, who),
      h('span', { class: 'msg__meta' }, `${timeOf(m.ts)} · ${isUser ? 'inbound' : 'reply'}`),
      !isUser && !isSystem ? copyBtn(m.text) : '',
    ),
    body,
  ]
  return h('div', { class: `msg ${cls}`, dataset: { msg: index } }, ...children)
}

function copyBtn(text) {
  return h('button', { class: 'iconbtn', title: 'Copy', style: 'width:26px;height:22px;font-size:12px', onclick: () => copy(text || '') }, '⧉')
}

function cssEscape(s) { return String(s).replace(/["\\]/g, '\\$&') }

function scrollTranscript() {
  const body = $('#transcript')
  if (body) body.scrollTop = body.scrollHeight
}

function setBusy(busy) {
  state.streaming = busy
  $('#lamp-busy').className = 'lamp ' + (busy ? 'on amber' : '')
  const st = $('#tx-status'); if (st) st.textContent = busy ? 'transmitting…' : 'idle'
  const stop = $('#btn-stop'); if (stop) stop.disabled = !busy
}

function paintModel() {
  const model = state.info?.model || state.ready?.skin?.name || '—'
  $('#rd-model').textContent = model ? String(model).split('/').pop() : '—'
  const chip = $('#comms-model'); if (chip) chip.textContent = model || '—'
}

// ── sessions ────────────────────────────────────────────────────────────────
async function refreshSessions() {
  try {
    const res = await gw.request('session.list', { limit: 60 })
    state.sessions = res.sessions || []
    if (state.view === 'sessions') renderView()
  } catch (e) { /* transient */ }
}

async function resumeSession(id) {
  try {
    toast('Opening session…')
    const res = await gw.request('session.resume', { session_id: id, inline_images: false }, 60_000)
    state.sessionId = res.session_id
    state.storedId = res.resumed || id
    state.info = res.info || null
    hydrateTranscript(res.messages || [])
    setView('comms')
    paintSessionChrome()
    scrollTranscript()
  } catch (e) {
    toast(`Could not open session: ${e.message || e}`, 'err')
  }
}

async function newSession() {
  try {
    const res = await gw.request('session.create', { source: 'desktop' })
    state.sessionId = res.session_id
    state.storedId = res.stored_session_id || res.session_id
    state.info = res.info || null
    state.messages = []
    state.tools = new Map()
    state.usage = null
    setView('comms')
    paintSessionChrome()
    scrollTranscript()
    $('#composer-input')?.focus()
  } catch (e) {
    toast(`Could not create session: ${e.message || e}`, 'err')
  }
}

function hydrateTranscript(messages) {
  state.messages = []
  state.tools = new Map()
  for (const m of messages) {
    if (m.role === 'user') state.messages.push({ role: 'user', text: m.text, ts: m.timestamp })
    else if (m.role === 'assistant') {
      if ((m.text && m.text.trim()) || m.reasoning) state.messages.push({ role: 'assistant', text: m.text || '', reasoning: m.reasoning || m.reasoning_content || '', ts: m.timestamp })
    } else if (m.role === 'tool') {
      state.tools.set(m.tool_call_id, { id: m.tool_call_id, name: m.name, context: m.context, args: m.args, status: 'done', ts: m.timestamp })
    }
  }
}

function paintSessionChrome() {
  $('#rd-session').textContent = state.sessionId ? shortId(state.sessionId) : '—'
  paintModel()
}

function updateSessionTitle(sid, title) {
  const s = state.sessions.find((x) => x.id === sid || x.id === state.storedId)
  if (s) s.title = title
  if (state.view === 'sessions') renderView()
}

// ── voice input ─────────────────────────────────────────────────────────────
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
let recognition = null
let listening = false

function updateVoiceUi(active) {
  const btn = $('#btn-voice')
  const composer = document.querySelector('.composer')
  const hint = document.querySelector('.composer__hint')
  if (btn) {
    btn.classList.toggle('listening', active)
    btn.textContent = active ? 'Listening…' : 'Voice'
  }
  if (composer) composer.classList.toggle('listening', active)
  if (hint) hint.textContent = active ? 'listening…' : 'Enter ↵'
}

function toggleVoice() {
  if (!SpeechRecognition) { toast('Voice input is not supported in this browser', 'err'); return }
  if (!recognition) {
    recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = navigator.language || 'en-US'
    recognition.onstart = () => {
      listening = true
      updateVoiceUi(true)
    }
    recognition.onend = () => {
      listening = false
      updateVoiceUi(false)
    }
    recognition.onresult = (event) => {
      const ta = $('#composer-input')
      if (!ta) return
      let final = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) final += event.results[i][0].transcript
      }
      if (!final) return
      const prefix = ta.value && !ta.value.endsWith(' ') ? ta.value + ' ' : ta.value
      ta.value = prefix + final.trim() + ' '
      autoGrow(ta)
      ta.focus()
    }
    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return
      if (event.error === 'not-allowed') {
        toast('Microphone blocked. Voice needs HTTPS or http://localhost', 'err')
        try { recognition.stop() } catch {}
        return
      }
      toast(`Voice input error: ${event.error}`, 'err')
      try { recognition.stop() } catch {}
    }
  }
  if (listening) { recognition.stop(); return }
  updateVoiceUi(true)
  try { recognition.start() } catch (e) { toast('Could not start voice input', 'err'); updateVoiceUi(false) }
}

function stopVoice() {
  if (recognition && listening) try { recognition.stop() } catch {}
}

// ── composer ────────────────────────────────────────────────────────────────
async function send() {
  const ta = $('#composer-input')
  if (!ta) return
  const typed = ta.value.trim()
  const atts = state.attachments
  if (!typed && !atts.length) return
  stopVoice()
  if (!state.sessionId) {
    await newSession()
    if (!state.sessionId) return
  }
  const wireText = [typed, ...atts.map((a) => a.appendText)].filter(Boolean).join('\n')
  const displayText = typed || atts.map((a) => a.name).join(', ')
  ta.value = ''
  autoGrow(ta)
  state.attachments = []
  renderAttachments()
  state.messages.push({ role: 'user', text: displayText, ts: Date.now() / 1000 })
  appendMessageNode(state.messages.length - 1)
  scrollTranscript()
  try {
    setBusy(true)
    await gw.request('prompt.submit', { session_id: state.sessionId, text: wireText }, 300_000)
  } catch (e) {
    setBusy(false)
    toast(`Transmission failed: ${e.message || e}`, 'err')
  }
}

async function stop() {
  if (!state.sessionId) return
  try {
    await gw.request('session.interrupt', { session_id: state.sessionId })
    toast('Interrupt sent')
  } catch (e) { toast(`Stop failed: ${e.message || e}`, 'err') }
}

// ── views ───────────────────────────────────────────────────────────────────
function setView(v) {
  state.view = v
  document.querySelectorAll('.nav[data-view]').forEach((n) => n.classList.toggle('active', n.dataset.view === v))
  renderView()
}

function renderView() {
  const main = $('#main')
  main.innerHTML = ''
  if (state.view === 'comms') return renderComms(main)
  if (state.view === 'sessions') return renderSessions(main)
  if (state.view === 'systems') return renderSystems(main)
  if (state.view === 'models') return renderModels(main)
  if (state.view === 'about') return renderAbout(main)
}

function strap(title, crumb, ...right) {
  return h('div', { class: 'strap' },
    h('span', { class: 'strap__title' }, title),
    h('span', { class: 'strap__crumb' }, crumb),
    h('span', { class: 'strap__spacer' }),
    ...right,
  )
}

function renderComms(main) {
  main.append(
    strap('Comms', 'Subspace channel · text', 
      h('span', { class: 'chip lav', id: 'comms-model' }, state.info?.model || '—'),
      h('button', { class: 'btn btn--sm btn--blue', onclick: newSession }, 'New channel'),
      h('button', { class: 'btn btn--sm btn--red', id: 'btn-stop', onclick: stop, disabled: !state.streaming }, 'Stop'),
    ),
    h('div', { class: 'workspace' },
      h('section', { class: 'panel' },
        h('div', { class: 'panel__bar' },
          h('span', { class: 'panel__tag' }, 'Transcript'),
          h('span', { class: 'panel__label' }, state.storedId ? shortId(state.storedId) : 'no channel'),
          h('span', { class: 'panel__spacer' }),
          h('span', { class: 'panel__label', id: 'tx-status' }, state.streaming ? 'transmitting…' : 'idle'),
        ),
        h('div', { class: 'panel__body', id: 'transcript' }, h('div', { class: 'transcript', id: 'transcript-inner' })),
        composer(),
      ),
      h('aside', { class: 'workspace__side panel' },
        h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Telemetry'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, 'live')),
        h('div', { class: 'panel__body' },
          h('div', { class: 'meter', id: 'meters' }),
          h('div', { class: 'feed', id: 'feed' }),
        ),
      ),
    ),
  )
  renderTranscript()
  renderFeed()
  renderMeters()
  paintModel()
  setBusy(state.streaming)
}

function composer() {
  const ta = h('textarea', { id: 'composer-input', rows: 1, placeholder: 'Type an order and press Transmit…  (Enter to send · Shift+Enter for new line · drop or paste files)' })
  ta.addEventListener('input', () => autoGrow(ta))
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
  })
  ta.addEventListener('paste', (e) => {
    const files = dataFiles(e.clipboardData)
    if (files.length) { e.preventDefault(); attachFiles(files) }
  })

  const picker = h('input', { id: 'composer-file', type: 'file', multiple: '', style: 'display:none' })
  picker.addEventListener('change', () => { attachFiles(picker.files); picker.value = '' })

  const hasVoice = Boolean(SpeechRecognition)

  const el = h('div', { class: 'composer' },
    h('div', { class: 'composer__field' },
      h('div', { class: 'composer__atts', id: 'composer-atts' }),
      ta,
    ),
    h('div', { class: 'composer__actions' },
      h('button', { class: 'btn btn--ghost', id: 'btn-attach', title: 'Attach files', onclick: () => picker.click() }, 'Attach'),
      hasVoice ? h('button', { class: 'btn btn--ghost', id: 'btn-voice', title: 'Voice input', onclick: toggleVoice }, 'Voice') : '',
      h('button', { class: 'btn', id: 'btn-send', onclick: send }, 'Transmit'),
      h('span', { class: 'composer__hint' }, 'Enter ↵'),
    ),
    picker,
  )
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag') })
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drag') })
  el.addEventListener('drop', (e) => {
    e.preventDefault()
    el.classList.remove('drag')
    const files = dataFiles(e.dataTransfer)
    if (files.length) attachFiles(files)
  })
  queueMicrotask(renderAttachments)
  return el
}

// ── attachments ─────────────────────────────────────────────────────────────
// Pull files out of a clipboard/drop DataTransfer. Screenshots copied from the OS
// clipboard often surface only as items (kind "file") with DataTransfer.files empty
// on some platforms, so fall back to the item list.
function dataFiles(dt) {
  if (!dt) return []
  const direct = [...(dt.files || [])]
  if (direct.length) return direct
  const out = []
  for (const item of dt.items || []) {
    if (item && item.kind === 'file' && typeof item.getAsFile === 'function') {
      const f = item.getAsFile()
      if (f) out.push(f)
    }
  }
  return out
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('could not read file'))
    reader.readAsDataURL(file)
  })
}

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
      toast(`Attach failed: ${e.message || e}`, 'err')
    } finally {
      attaching -= 1
      renderAttachments()
    }
  }
}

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
      h('span', { class: 'att__name', title: a.name }, a.kind === 'image' ? '▣ ' : '▤ ', a.name),
      h('button', { class: 'att__x', title: 'Remove', onclick: () => removeAttachment(a.id) }, '×'),
    ))
  }
  if (busy) holder.append(h('span', { class: 'att att--busy' }, 'staging…'))
}

function renderTranscript() {
  const holder = $('#transcript-inner')
  if (!holder) return
  holder.innerHTML = ''
  if (!state.messages.length && !state.tools.size) {
    holder.append(h('div', { class: 'empty' },
      h('div', { class: 'warp' }, h('i'), h('i'), h('i'), h('i'), h('i')),
      h('h2', {}, 'Awaiting orders'),
      h('p', {}, state.sessionId ? 'Channel open. Type an order below and transmit.' : 'No channel is open. Select “New channel”, or open one from Sessions.'),
    ))
    return
  }
  state.messages.forEach((m, i) => holder.append(messageNode(m, i)))
  if (state.tools.size) holder.append(h('div', { class: 'panel__label', style: 'margin-top:8px' }, 'Tool activity'))
  for (const card of state.tools.values()) holder.append(toolNode(card, true))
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

function meter(label, value, pct, accent = '') {
  const row = h('div', { class: 'meter__row' }, h('span', {}, label), h('b', {}, value))
  if (pct == null) return h('div', { style: 'margin-bottom:10px' }, row)
  const cls = pct > 88 ? 'crit' : pct > 66 ? 'warn' : ''
  return h('div', { style: 'margin-bottom:10px' }, row, h('div', { class: 'meter__bar' }, h('div', { class: `meter__fill ${cls}`, style: `width:${pct}%` })))
}

function renderSessions(main) {
  const list = h('div', { class: 'list' })
  if (!state.sessions.length) list.append(h('div', { class: 'empty' }, h('h2', {}, 'No logs'), h('p', {}, 'No stored sessions were found on this vessel.')))
  state.sessions.forEach((s, i) => {
    list.append(h('div', { class: `card ${s.id === state.storedId ? 'active' : ''}`, onclick: () => resumeSession(s.id) },
      h('div', { class: 'card__idx' }, String(i + 1).padStart(2, '0')),
      h('div', { class: 'card__main' },
        h('div', { class: 'card__title' }, s.title || s.preview || s.id),
        h('div', { class: 'card__preview' }, s.preview || '—'),
      ),
      h('div', { class: 'card__meta' },
        h('span', {}, `${s.message_count} msgs`),
        h('span', {}, relTime(s.started_at)),
      ),
    ))
  })
  main.append(
    strap('Sessions', `${state.sessions.length} stored logs`,
      h('button', { class: 'btn btn--sm btn--blue', onclick: newSession }, 'New channel'),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: refreshSessions }, 'Refresh'),
    ),
    h('section', { class: 'panel', style: 'flex:1' },
      h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Log archive'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, 'select to open')),
      h('div', { class: 'panel__body' }, list),
    ),
  )
}

function renderSystems(main) {
  const st = state.status || {}
  const stats = state.stats || {}
  const wrap = h('div', { class: 'grid' })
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
    card('Disk', st.disk ? `${st.disk.used_percent}%` : '—', st.disk ? `${fmtNum(st.disk.free_mb)} MB free` : '', st.disk && st.disk.pressure !== 'ok' ? '' : 'teal'),
    card('Profiles', esc((st.profiles || []).join(', ') || '—'), st.gateway_mode || '', 'lav'),
  )
  main.append(
    strap('Systems', 'Diagnostics · status',
      h('button', { class: 'btn btn--sm btn--ghost', onclick: refreshStatus }, 'Refresh'),
      h('button', { class: 'btn btn--sm btn--blue', onclick: renderStats }, 'Load stats'),
    ),
    h('section', { class: 'panel', style: 'flex:1' },
      h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Systems status'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, st.connection || 'local')),
      h('div', { class: 'panel__body' }, wrap),
    ),
  )
}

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
    $('#crew-count') && ($('#crew-count').textContent = `${providers.length} providers`)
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
    holder.append(h('div', { class: 'empty' }, h('h2', {}, 'Manifest unavailable'), h('p', {}, String(e.message || e))))
  }
}

let switchingModel = false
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
    let res
    try {
      res = await api('/api/model/set', { method: 'POST', body: JSON.stringify({ scope: 'main', provider: slug, model }) })
    } catch (e) { toast(`Could not set model: ${e.message || e}`, 'err'); return }
    if (res && res.ok === false && res.confirm_required) {
      if (!window.confirm(res.confirm_message || `${model} may be expensive. Use it anyway?`)) { toast('Model unchanged'); return }
      try {
        res = await api('/api/model/set', { method: 'POST', body: JSON.stringify({ scope: 'main', provider: slug, model, confirm_expensive_model: true }) })
      } catch (e) { toast(`Could not set model: ${e.message || e}`, 'err'); return }
    }
    if (res && res.ok === false) { toast(`Model unchanged: ${res.detail || res.message || 'refused'}`, 'err'); return }

    // 2. Hot-swap the live channel so the current chat switches too.
    if (state.sessionId) {
      try {
        const r = await gw.request('slash.exec', { session_id: state.sessionId, command: `/model ${model} --provider ${slug}` }, 120_000)
        const out = (r && r.output ? String(r.output).trim().split('\n')[0] : '')
        toast(out || `Model switched: ${model}`, 'ok')
      } catch (e) {
        toast(`Saved as default; live switch failed: ${e.message || e}`, 'err')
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

function renderAbout(main) {
  main.append(
    strap('About', 'LCARS · interface'),
    h('section', { class: 'panel', style: 'flex:1' },
      h('div', { class: 'panel__bar' }, h('span', { class: 'panel__tag' }, 'Library Computer'), h('span', { class: 'panel__spacer' }), h('span', { class: 'panel__label' }, VER)),
      h('div', { class: 'panel__body' }, h('div', { class: 'grid' },
        h('div', { class: 'stat' }, h('div', { class: 'stat__k' }, 'Interface'), h('div', { class: 'stat__v' }, 'LCARS'), h('div', { class: 'stat__note' }, 'Library Computer Access/Retrieval System')),
        h('div', { class: 'stat lav' }, h('div', { class: 'stat__k' }, 'Agent'), h('div', { class: 'stat__v', html: esc(state.hermesVersion || 'Hermes') }), h('div', { class: 'stat__note' }, 'Hermes agent gateway')),
        h('div', { class: 'stat blue' }, h('div', { class: 'stat__k' }, 'Transport'), h('div', { class: 'stat__v' }, 'JSON-RPC'), h('div', { class: 'stat__note' }, '/api/ws')),
        h('div', { class: 'stat teal' }, h('div', { class: 'stat__k' }, 'Privacy'), h('div', { class: 'stat__v' }, managed ? 'PROXIED' : 'DIRECT'), h('div', { class: 'stat__note' }, managed ? 'Token held by bridge' : 'Token in browser')),
        h('div', { class: 'stat green', style: 'grid-column:1/-1' }, h('div', { class: 'stat__k' }, 'Keyboard'), h('div', { class: 'stat__v', style: 'font-size:18px' }, 'Enter transmit · Shift+Enter newline'), h('div', { class: 'stat__note' }, 'Nav: 1–5 below')),
      )),
    ),
  )
}

async function refreshStatus() {
  try { state.status = await api('/api/status'); if (state.view === 'systems') renderView() } catch (e) { toast(String(e.message || e), 'err') }
}
async function renderStats() {
  try { state.stats = await api('/api/system/stats'); toast('System statistics loaded', 'ok'); if (state.view === 'systems') renderView() } catch (e) { toast(String(e.message || e), 'err') }
}

// ── connection modal ────────────────────────────────────────────────────────
// ── saved uplinks (direct mode only) ─────────────────────────────────────────
function listConnections() {
  try { return JSON.parse(localStorage.getItem('hermes.connections') || '[]') } catch { return [] }
}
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
function deleteConnection(name) {
  const list = listConnections().filter((c) => c.name !== name)
  localStorage.setItem('hermes.connections', JSON.stringify(list))
  return list
}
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
  const gwField = h('input', { id: 'cfg-gw', value: managed ? location.origin : cfg.gateway, disabled: managed })
  const tokField = h('input', { id: 'cfg-tok', type: 'password', value: managed ? '' : cfg.token, placeholder: managed ? '(handled by bridge)' : 'dashboard session token', disabled: managed })

  let renderList = () => {}
  const selectAndConnect = (name) => {
    applyConnection(name)
    gwField.value = cfg.gateway
    tokField.value = cfg.token
    scrim.remove()
    reconnect()
  }
  const doSave = () => {
    const name = $('#cfg-name').value.trim()
    const gateway = $('#cfg-gw').value.trim()
    const token = $('#cfg-tok').value
    if (!gateway) return
    saveConnection(name, gateway, token)
    renderList()
    $('#cfg-name').value = ''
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
          onclick: (e) => { e.stopPropagation(); deleteConnection(c.name); renderList(); toast('Uplink removed') },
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

  const scrim = h('div', { class: 'scrim', id: 'connect-scrim', onclick: (e) => { if (e.target === scrim) scrim.remove() } },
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
            cfg.gateway = $('#cfg-gw').value.trim()
            cfg.token = $('#cfg-tok').value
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

function reconnect() {
  gw.disconnect()
  gw.url = wsUrl()
  gw.connect()
  toast('Re-hailing gateway…')
}

// ── toasts ──────────────────────────────────────────────────────────────────
function toast(text, kind = '') {
  const t = h('div', { class: `toast ${kind}` }, text)
  $('#toasts').append(t)
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; setTimeout(() => t.remove(), 400) }, 4200)
}

function fmtNum(n) {
  const v = Number(n)
  if (!isFinite(v)) return '0'
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M'
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k'
  return String(v)
}

// ── clock ───────────────────────────────────────────────────────────────────
function tick() {
  $('#rd-clock').innerHTML = `${fmtClock()}<br /><span id="rd-date">${fmtDate()}</span>`
  $('#rd-stardate').textContent = stardate()
}
setInterval(tick, 1000)
tick()

// ── boot ────────────────────────────────────────────────────────────────────
$('#ft-ver').textContent = `${VER}${managed ? ' · bridge' : ''}`
document.querySelectorAll('.nav[data-view]').forEach((n) => n.addEventListener('click', () => setView(n.dataset.view)))
$('#btn-connect').addEventListener('click', openConnect)
window.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return
  const map = { '1': 'comms', '2': 'sessions', '3': 'systems', '4': 'models', '5': 'about' }
  if (map[e.key]) setView(map[e.key])
})

setView('comms')
if (!cfg.gateway && !managed && !demo) openConnect()
const initialView = new URLSearchParams(location.search).get('view')
if (initialView) setView(initialView)

if (demo) startDemo()
else gw.connect()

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
  state.messages = DEMO.messages.map((m) => ({ ...m }))
  state.tools = new Map(DEMO.tools.map((t) => [t.id, { ...t }]))
  state.usage = DEMO.usage
  state.feed = DEMO.feed.map((f) => ({ ...f }))
  state.streaming = false
  $('#ft-hermes').textContent = DEMO.status.version
  $('#ft-ver').textContent = `${VER} · demo`
  $('#rd-vessel').textContent = 'demo'
  $('#ft-msg').textContent = 'Demo data — synthetic, read-only preview'
  document.title = 'HERMES · LCARS Interface (demo)'
  paintSessionChrome()
  renderView()
}
