// sound.js — LCARS sound effects.
//
// Every tone is synthesized at runtime with the Web Audio API — no audio files
// and no npm packages, so the project's zero-dependency rule stays intact.
// Browsers block audio until a user gesture, so the AudioContext is created
// lazily and resumed on the first pointer/key event (see sfxUnlock).

const LS_ON = 'hermes.sfx.enabled'
const LS_VOL = 'hermes.sfx.volume'

/** @type {AudioContext | null} */
let ac = null
let enabled = false
let volume = 0.5

try { enabled = localStorage.getItem(LS_ON) === '1' } catch { /* private mode */ }
try { const v = Number(localStorage.getItem(LS_VOL)); if (v >= 0 && v <= 1) volume = v } catch { /* private mode */ }

function save() {
  try {
    localStorage.setItem(LS_ON, enabled ? '1' : '0')
    localStorage.setItem(LS_VOL, String(volume))
  } catch { /* private mode */ }
}

/** Lazily create the AudioContext; returns null when Web Audio is unavailable. */
function ctx() {
  if (ac) return ac
  const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext
  if (!AC) return null
  try { ac = new AC() } catch { ac = null }
  return ac
}

/**
 * iOS routes Web Audio output to the ringer/ambient channel, so the hardware
 * silent switch mutes it (media <audio> keeps playing — Web Audio does not).
 * iOS 17+ exposes `navigator.audioSession`: switching it to 'playback' moves
 * output to the media channel so the silent switch no longer mutes us. Must be
 * set from inside a user gesture; a no-op everywhere else.
 */
function preferPlayback() {
  const s = /** @type {any} */ (navigator).audioSession
  if (s && s.type !== 'playback') { try { s.type = 'playback' } catch { /* ignore */ } }
}

/**
 * One tone burst with an exponential attack/decay envelope.
 * @param {AudioContext} c
 * @param {number} f    start frequency (Hz)
 * @param {number} d    duration (s)
 * @param {{ f2?: number, t?: number, type?: OscillatorType, g?: number }} [o]
 *   f2 glide target, t start offset, type waveform, g base gain (0..1)
 */
function tone(c, f, d, o = {}) {
  const osc = c.createOscillator()
  const gain = c.createGain()
  osc.type = o.type || 'triangle'
  const t0 = c.currentTime + (o.t || 0)
  osc.frequency.setValueAtTime(f, t0)
  if (o.f2 && o.f2 !== f) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f2), t0 + d)
  const peak = Math.max(0.0001, (o.g ?? 0.5) * volume)
  gain.gain.setValueAtTime(0.0001, t0)
  gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + d)
  osc.connect(gain).connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + d + 0.02)
}

/**
 * @typedef {[number, number, { f2?: number, t?: number, type?: OscillatorType, g?: number }?]} Note
 * @type {Record<string, Note[]>}
 */
const SFX = {
  // crisp high blip — button press
  tap: [[1046, 0.05, { type: 'square', g: 0.22 }]],
  // soft descending two-tone — view / tab change
  switch: [[988, 0.06, { g: 0.4 }], [740, 0.09, { t: 0.05, g: 0.4 }]],
  // ascending chirp — transmit (TNG comms)
  send: [[523, 0.07, { g: 0.45 }], [659, 0.07, { t: 0.07, g: 0.45 }], [880, 0.13, { t: 0.14, g: 0.5 }]],
  // rising two-tone — uplink established
  online: [[587, 0.1, { g: 0.45 }], [880, 0.16, { t: 0.09, g: 0.5 }]],
  // falling two-tone — uplink lost
  offline: [[660, 0.12, { g: 0.45 }], [392, 0.2, { t: 0.11, g: 0.45 }]],
  // low buzz — fault / error
  error: [[196, 0.16, { type: 'sawtooth', g: 0.3 }], [147, 0.22, { t: 0.13, type: 'sawtooth', g: 0.3 }]],
  // gentle ascending pair — confirmation
  ok: [[784, 0.07, { g: 0.4 }], [988, 0.12, { t: 0.07, g: 0.45 }]],
}

/**
 * Play a named effect. No-op while disabled or when Web Audio is absent;
 * never throws.
 * @param {string} name
 */
export function sfxPlay(name) {
  if (!enabled) return
  const c = ctx()
  if (!c) return
  const seq = SFX[name]
  if (!seq) return
  preferPlayback()
  // Resume without awaiting: iOS only unlocks audio from *inside* the gesture
  // handler, so a resume().then(play) defers the play past the gesture and is
  // silently dropped. Schedule the tones synchronously instead — a suspended
  // context plays them once it resumes.
  if (c.state === 'suspended') c.resume().catch(() => {})
  try { for (const [f, d, o] of seq) tone(c, f, d, o) } catch { /* ignore */ }
}

/** Resume the AudioContext after the first user gesture (unlock). */
export function sfxUnlock() {
  const c = ctx()
  if (!c) return
  preferPlayback()
  if (c.state === 'suspended') c.resume().catch(() => {})
  // Starting a (silent) buffer source inside the gesture fully unlocks iOS
  // audio output; harmless elsewhere.
  try {
    const src = c.createBufferSource()
    src.buffer = c.createBuffer(1, 1, 22050)
    src.connect(c.destination)
    src.start(0)
  } catch { /* ignore */ }
}

/** @returns {boolean} */
export function sfxEnabled() { return enabled }

/** @param {boolean} v */
export function sfxSetEnabled(v) {
  enabled = Boolean(v)
  save()
  if (enabled) { sfxUnlock(); sfxPlay('switch') }
}

/** @returns {boolean} the new state */
export function sfxToggle() { sfxSetEnabled(!enabled); return enabled }

/** @returns {number} 0..1 */
export function sfxVolume() { return volume }

/** @param {number} v 0..1 */
export function sfxSetVolume(v) {
  const n = Number(v)
  volume = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : volume
  save()
}
