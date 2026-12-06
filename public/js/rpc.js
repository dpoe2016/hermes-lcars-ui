// rpc.js — JSON-RPC over WebSocket for the Hermes tui_gateway (/api/ws)
//
// Wire: newline-free JSON frames, {"jsonrpc":"2.0","id":n,"method":..,"params":..}
// Server pushes events as {"jsonrpc":"2.0","method":"event","params":{"type","payload",...}}
// The backend answers `gateway.ping` for liveness.

const DEFAULT_TIMEOUT = 180_000
const HEARTBEAT_MS = 15_000

/**
 * @typedef {object} GatewayClientOptions
 * @property {string} url
 * @property {(state: string, detail?: any) => void} [onState]
 * @property {(type: string, payload: any, params: any) => void} [onEvent]
 * @property {(method: string, params: any, id: string | number) => void} [onRequest]
 * @property {(kind: string, detail: any) => void} [onLog]
 */

/**
 * @typedef {object} Pending
 * @property {(value: any) => void} resolve
 * @property {(reason: any) => void} reject
 * @property {ReturnType<typeof setTimeout>} timer
 */

export class GatewayClient {
  /**
   * @param {GatewayClientOptions} options
   */
  constructor({ url, onState, onEvent, onRequest, onLog }) {
    this.url = url
    this.onState = onState || (() => {})
    this.onEvent = onEvent || (() => {})
    this.onRequest = onRequest || (() => {})
    this.onLog = onLog || (() => {})
    /** @type {WebSocket | null} */
    this.ws = null
    this.seq = 0
    /** @type {Map<string | number, Pending>} */
    this.pending = new Map()
    this.state = 'idle'
    this.attempt = 0
    this.shouldReconnect = true
    /** @type {ReturnType<typeof setInterval> | null} */
    this.heartbeat = null
    this.capabilities = {}
  }

  /**
   * @param {string} s
   * @param {any} [detail]
   */
  setState(s, detail) {
    this.state = s
    this.onState(s, detail)
  }

  connect() {
    this.shouldReconnect = true
    this._open()
  }

  disconnect() {
    this.shouldReconnect = false
    if (this.heartbeat) clearInterval(this.heartbeat)
    try { this.ws?.close() } catch {}
    this.setState('closed')
  }

  _open() {
    this.setState('connecting')
    /** @type {WebSocket} */
    let ws
    try {
      ws = new WebSocket(this.url)
    } catch (err) {
      this.setState('error', String(err))
      return this._scheduleReconnect()
    }
    this.ws = ws

    ws.onopen = () => {
      this.attempt = 0
      this.setState('open')
      if (this.heartbeat) clearInterval(this.heartbeat)
      this.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({ jsonrpc: '2.0', id: `ping-${++this.seq}`, method: 'gateway.ping', params: {} })) } catch {}
        }
      }, HEARTBEAT_MS)
    }
    ws.onmessage = (ev) => this._onFrame(ev.data)
    ws.onerror = () => {}
    ws.onclose = (ev) => {
      if (this.heartbeat) clearInterval(this.heartbeat)
      for (const [, p] of this.pending) p.reject({ code: -32000, message: `gateway ${ev.code} ${ev.reason || 'closed'}` })
      this.pending.clear()
      if (this.shouldReconnect) this._scheduleReconnect(ev.code)
      else this.setState('closed')
    }
  }

  /**
   * @param {number} [code]
   */
  _scheduleReconnect(code) {
    if (!this.shouldReconnect) return
    this.attempt += 1
    const delay = Math.min(500 * 2 ** (this.attempt - 1), 8000)
    this.setState('reconnecting', { attempt: this.attempt, delay, code })
    setTimeout(() => this.shouldReconnect && this._open(), delay)
  }

  /**
   * @param {string} data
   */
  _onFrame(data) {
    let msg
    try { msg = JSON.parse(data) } catch { this.onLog('protocol_error', String(data).slice(0, 200)); return }

    if (msg.id !== undefined && (('result' in msg) || ('error' in msg))) {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.error) p.reject(msg.error)
      else p.resolve(msg.result)
      return
    }
    if (msg.method === 'event' && msg.params) {
      const { type, payload } = msg.params
      if (type === 'gateway.ready') {
        this.capabilities = payload || {}
        this.onLog('ready', payload ? 'gateway.ready' : '')
      }
      this.onEvent(type, payload || {}, msg.params)
      return
    }
    // A server→client request (approval, clarify, sudo, …): a JSON-RPC request from the backend
    // that we must answer with respond()/respondError() on the same id.
    if (msg.method && msg.id !== undefined) {
      this.onRequest(msg.method, msg.params || {}, msg.id)
    }
  }

  /** Answer a server→client request. */
  /**
   * @param {string | number} id
   * @param {any} [result]
   */
  respond(id, result) {
    try { this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, result: result ?? {} })) } catch {}
  }

  /** Decline a server→client request (e.g. an unhandled method) so the backend settles it at once. */
  /**
   * @param {string | number} id
   * @param {number} code
   * @param {string} message
   */
  respondError(id, code, message) {
    try { this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })) } catch {}
  }

  /**
   * @param {string} method
   * @param {Record<string, any>} [params]
   * @param {number} [timeout]
   * @returns {Promise<any>}
   */
  request(method, params = {}, timeout = DEFAULT_TIMEOUT) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject({ code: -32000, message: 'gateway not connected' })
        return
      }
      const id = ++this.seq
      const timer = setTimeout(() => { this.pending.delete(id); reject({ code: -32001, message: `timeout: ${method}` }) }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      try { this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })) }
      catch (err) { clearTimeout(timer); this.pending.delete(id); reject({ code: -32002, message: String(err) }) }
    })
  }
}
