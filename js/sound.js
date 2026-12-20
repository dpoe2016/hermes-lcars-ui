// sound.js — LCARS sound effects.
//
// Every tone is synthesized at runtime with the Web Audio API — no audio files
// and no npm packages, so the project's zero-dependency rule stays intact.
// Browsers block audio until a user gesture, so the AudioContext is created
// lazily and resumed on the first pointer/key event (see sfxUnlock).
//
// The cue bank is a Star-Trek-flavoured rebuild: the classic console voices
// (combadge chirp, computer acknowledge, red-alert klaxon, doors, warp,
// transporter …) are *reconstructions* made from oscillators, noise bursts and
// FM/ring modulation — the same analog-synth vocabulary the originals came
// from. No recording of the shows is bundled or reproduced: the genuine sound
// effects are copyrighted and cannot ship with this MIT package. The tones the
// console played before stay in the bank as `legacy` options, so every event
// can be A/B-ed (`sfxEventList` / `sfxSetPick`, surfaced by the sound console).

const LS_ON = 'hermes.sfx.enabled'
const LS_VOL = 'hermes.sfx.volume'
const LS_PICK = 'hermes.sfx.pick'

/** @type {AudioContext | null} */
let ac = null
let enabled = false
let volume = 0.5
/** @type {Record<string, string>} event id → chosen cue id */
let picks = {}

try { enabled = localStorage.getItem(LS_ON) === '1' } catch { /* private mode */ }
// `Number(null)` is 0 and would pass the range check — an unset key must leave
// the 0.5 default alone, or a fresh profile is silent until the slider is moved.
try {
  const raw = localStorage.getItem(LS_VOL)
  if (raw != null) { const v = Number(raw); if (v >= 0 && v <= 1) volume = v }
} catch { /* private mode */ }
try { const p = JSON.parse(localStorage.getItem(LS_PICK) || '{}'); if (p && typeof p === 'object') picks = p } catch { /* private mode */ }

function save() {
  try {
    localStorage.setItem(LS_ON, enabled ? '1' : '0')
    localStorage.setItem(LS_VOL, String(volume))
    localStorage.setItem(LS_PICK, JSON.stringify(picks))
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
 * A short exponential attack/decay envelope.
 * @param {AudioContext} c
 * @param {number} t0  start time
 * @param {number} dur duration (s)
 * @param {number} peak
 * @param {number} [atk] attack (s)
 * @returns {GainNode}
 */
function env(c, t0, dur, peak, atk) {
  const g = c.createGain()
  const p = Math.max(0.0001, peak)
  const a = Math.min(atk == null ? 0.006 : atk, dur * 0.5)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(p, t0 + Math.max(0.001, a))
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  return g
}

/**
 * A filtered oscillator burst.
 * @param {AudioContext} c
 * @param {{ f: number, dur: number, f2?: number, t?: number, type?: OscillatorType, g?: number, atk?: number, ff?: number, ff2?: number, ft?: BiquadFilterType, q?: number }} o
 */
function tone(c, o) {
  const t0 = c.currentTime + 0.02 + (o.t || 0)
  const osc = c.createOscillator()
  osc.type = o.type || 'sine'
  osc.frequency.setValueAtTime(o.f, t0)
  if (o.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f2), t0 + o.dur)
  /** @type {AudioNode} */
  let node = osc
  if (o.ff) {
    const flt = c.createBiquadFilter()
    flt.type = o.ft || 'lowpass'
    flt.Q.value = o.q == null ? 1 : o.q
    flt.frequency.setValueAtTime(o.ff, t0)
    if (o.ff2) flt.frequency.exponentialRampToValueAtTime(Math.max(40, o.ff2), t0 + o.dur)
    osc.connect(flt)
    node = flt
  }
  const g = env(c, t0, o.dur, (o.g == null ? 0.25 : o.g) * volume, o.atk)
  node.connect(g).connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + o.dur + 0.03)
}

/** Two seconds of white noise, made once and reused by every burst. @type {AudioBuffer | null} */
let nb = null
/** @param {AudioContext} c @returns {AudioBuffer} */
function noiseBuf(c) {
  if (nb && nb.sampleRate === c.sampleRate) return nb
  const len = Math.floor(c.sampleRate * 2)
  const b = c.createBuffer(1, len, c.sampleRate)
  const d = b.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
  nb = b
  return b
}

/**
 * A band filter sweeping across a noise burst — the whoosh/hiss of doors, warp
 * jumps and comms static.
 * @param {AudioContext} c
 * @param {{ f: number, dur: number, f2?: number, t?: number, ft?: BiquadFilterType, q?: number, g?: number, atk?: number }} o
 */
function noise(c, o) {
  const t0 = c.currentTime + 0.02 + (o.t || 0)
  const src = c.createBufferSource()
  src.buffer = noiseBuf(c)
  src.loop = true
  const flt = c.createBiquadFilter()
  flt.type = o.ft || 'bandpass'
  flt.Q.value = o.q == null ? 4 : o.q
  flt.frequency.setValueAtTime(o.f, t0)
  if (o.f2) flt.frequency.exponentialRampToValueAtTime(Math.max(40, o.f2), t0 + o.dur)
  const g = env(c, t0, o.dur, (o.g == null ? 0.2 : o.g) * volume, o.atk)
  src.connect(flt).connect(g).connect(c.destination)
  src.start(t0)
  src.stop(t0 + o.dur + 0.03)
}

/**
 * FM voice: a modulator drives the carrier's frequency, which is what gives the
 * hollow, metallic console timbre (computer beeps, communicator chirps).
 * @param {AudioContext} c
 * @param {{ f: number, dur: number, f2?: number, mf?: number, idx?: number, idx2?: number, t?: number, type?: OscillatorType, g?: number, atk?: number }} o
 */
function fm(c, o) {
  const t0 = c.currentTime + 0.02 + (o.t || 0)
  const car = c.createOscillator()
  car.type = o.type || 'sine'
  car.frequency.setValueAtTime(o.f, t0)
  if (o.f2) car.frequency.exponentialRampToValueAtTime(Math.max(20, o.f2), t0 + o.dur)
  const mod = c.createOscillator()
  mod.type = 'sine'
  mod.frequency.setValueAtTime(o.mf == null ? o.f * 2 : o.mf, t0)
  const mg = c.createGain()
  mg.gain.setValueAtTime(Math.max(1, o.idx == null ? o.f : o.idx), t0)
  if (o.idx2 != null) mg.gain.exponentialRampToValueAtTime(Math.max(1, o.idx2), t0 + o.dur)
  mod.connect(mg).connect(car.frequency)
  const g = env(c, t0, o.dur, (o.g == null ? 0.25 : o.g) * volume, o.atk)
  car.connect(g).connect(c.destination)
  car.start(t0)
  car.stop(t0 + o.dur + 0.03)
  mod.start(t0)
  mod.stop(t0 + o.dur + 0.03)
}

/**
 * Amplitude/ring modulation — the shimmering beat of the transporter.
 * @param {AudioContext} c
 * @param {{ f: number, dur: number, f2?: number, mf?: number, t?: number, g?: number, atk?: number }} o
 */
function am(c, o) {
  const t0 = c.currentTime + 0.02 + (o.t || 0)
  const car = c.createOscillator()
  car.type = 'sine'
  car.frequency.setValueAtTime(o.f, t0)
  if (o.f2) car.frequency.exponentialRampToValueAtTime(o.f2, t0 + o.dur)
  const vca = c.createGain()
  vca.gain.value = 0
  const mod = c.createOscillator()
  mod.type = 'sine'
  mod.frequency.value = o.mf == null ? 32 : o.mf
  const mg = c.createGain()
  mg.gain.value = 1
  mod.connect(mg).connect(vca.gain)
  car.connect(vca)
  const g = env(c, t0, o.dur, (o.g == null ? 0.22 : o.g) * volume, o.atk)
  vca.connect(g).connect(c.destination)
  car.start(t0)
  car.stop(t0 + o.dur + 0.03)
  mod.start(t0)
  mod.stop(t0 + o.dur + 0.03)
}

/**
 * One cue = a small score over the four voices above.
 * @typedef {Object} Cue
 * @property {string} label display name in the sound console
 * @property {string} note  one-line description
 * @property {'classic' | 'legacy'} group
 * @property {(c: AudioContext) => void} play
 */

/** @type {Record<string, Cue>} */
const CUES = {
  /* ── reconstructed console voices ─────────────────────────────────────── */
  combadge: {
    label: 'Combadge chirp', note: 'TNG · opening a channel', group: 'classic',
    play(c) {
      tone(c, { f: 1568, f2: 1318, type: 'triangle', dur: 0.07, g: 0.30, atk: 0.003 })
      tone(c, { f: 1046, f2: 880, type: 'triangle', dur: 0.09, g: 0.30, atk: 0.003, t: 0.085 })
      noise(c, { f: 3000, f2: 1700, q: 6, dur: 0.03, g: 0.10, atk: 0.002 })
      noise(c, { f: 2400, f2: 1300, q: 6, dur: 0.03, g: 0.08, atk: 0.002, t: 0.085 })
    },
  },
  compAck: {
    label: 'Computer acknowledge', note: 'TNG · “acknowledged”', group: 'classic',
    play(c) {
      fm(c, { f: 740, mf: 740, idx: 900, idx2: 250, dur: 0.09, g: 0.32 })
      fm(c, { f: 988, mf: 988, idx: 900, idx2: 250, dur: 0.13, g: 0.32, t: 0.10 })
    },
  },
  tosComm: {
    label: 'Communicator chirp', note: 'TOS · the original whistling flip', group: 'classic',
    play(c) {
      fm(c, { f: 700, f2: 1600, mf: 1400, idx: 1400, idx2: 60, dur: 0.10, g: 0.26 })
      fm(c, { f: 1500, f2: 620, mf: 1400, idx: 1200, idx2: 60, dur: 0.13, g: 0.26, t: 0.10 })
    },
  },
  hail: {
    label: 'Incoming hail', note: 'TNG · someone calling the bridge', group: 'classic',
    play(c) {
      const seq = /** @type {[number, number][]} */ ([[659, 0], [988, 0.16], [659, 0.34], [988, 0.50], [1318, 0.68]])
      for (const [f, t] of seq) tone(c, { f, type: 'triangle', dur: 0.13, g: 0.28, t })
    },
  },
  commChirp: {
    label: 'Comms chirp', note: 'short falling pair', group: 'classic',
    play(c) {
      tone(c, { f: 1318, f2: 1046, type: 'triangle', dur: 0.06, g: 0.28, atk: 0.003 })
      tone(c, { f: 784, type: 'triangle', dur: 0.10, g: 0.26, atk: 0.004, t: 0.07 })
    },
  },
  chimeUp: {
    label: 'Confirmation chime', note: 'soft rising pair', group: 'classic',
    play(c) {
      fm(c, { f: 784, mf: 1568, idx: 500, idx2: 120, dur: 0.09, g: 0.28 })
      fm(c, { f: 1046, mf: 2093, idx: 500, idx2: 120, dur: 0.16, g: 0.30, t: 0.09 })
    },
  },
  lcarsTap: {
    label: 'LCARS touch', note: 'console key contact', group: 'classic',
    play(c) {
      noise(c, { f: 3200, f2: 1600, q: 7, dur: 0.014, g: 0.30, atk: 0.001 })
      tone(c, { f: 1318, type: 'square', dur: 0.032, g: 0.13, atk: 0.002 })
    },
  },
  softPair: {
    label: 'Soft falling pair', note: 'acknowledging, downward', group: 'classic',
    play(c) {
      tone(c, { f: 880, f2: 660, dur: 0.11, g: 0.30, atk: 0.010 })
      tone(c, { f: 587, dur: 0.20, g: 0.28, atk: 0.010, t: 0.12 })
    },
  },
  denied: {
    label: 'Access denied', note: 'blocked, downward', group: 'classic',
    play(c) {
      tone(c, { f: 220, f2: 150, type: 'sawtooth', ff: 900, q: 2, dur: 0.22, g: 0.26 })
      tone(c, { f: 165, f2: 110, type: 'sawtooth', ff: 700, q: 2, dur: 0.34, g: 0.26, t: 0.20 })
      noise(c, { f: 600, f2: 200, q: 1.2, dur: 0.50, g: 0.06 })
    },
  },
  door: {
    label: 'Sliding door', note: 'hiss + thunk', group: 'classic',
    play(c) {
      noise(c, { f: 260, f2: 2400, q: 2.2, dur: 0.42, g: 0.22, atk: 0.06 })
      noise(c, { f: 1700, f2: 420, q: 1.5, dur: 0.16, g: 0.10, t: 0.36 })
      tone(c, { f: 70, f2: 48, dur: 0.28, g: 0.30, t: 0.34 })
    },
  },
  warp: {
    label: 'Warp jump', note: 'whoosh, engines up', group: 'classic',
    play(c) {
      noise(c, { f: 2200, f2: 120, q: 1.6, dur: 0.70, g: 0.24, atk: 0.02 })
      tone(c, { f: 60, f2: 28, dur: 0.70, g: 0.24 })
      tone(c, { f: 180, f2: 420, type: 'sawtooth', ff: 300, ff2: 1800, q: 2, dur: 0.55, g: 0.12, atk: 0.08 })
    },
  },
  transporter: {
    label: 'Transporter', note: 'shimmer, ring-modulated', group: 'classic',
    play(c) {
      am(c, { f: 420, f2: 1500, mf: 34, dur: 0.55, g: 0.16, atk: 0.05 })
      am(c, { f: 1500, f2: 280, mf: 34, dur: 0.55, g: 0.16, atk: 0.05, t: 0.55 })
      tone(c, { f: 880, f2: 1760, dur: 1.10, g: 0.10, atk: 0.10 })
      noise(c, { f: 3000, f2: 1200, q: 2, dur: 1.10, g: 0.07, atk: 0.15 })
    },
  },
  powerUp: {
    label: 'Console power-up', note: 'panel coming online', group: 'classic',
    play(c) {
      tone(c, { f: 220, f2: 880, type: 'triangle', ff: 400, ff2: 4000, q: 2, dur: 0.55, g: 0.22, atk: 0.05 })
      tone(c, { f: 880, f2: 1760, dur: 0.50, g: 0.14, atk: 0.02, t: 0.42 })
      tone(c, { f: 1318, dur: 0.40, g: 0.10, atk: 0.02, t: 0.50 })
    },
  },
  yellowAlert: {
    label: 'Yellow alert', note: 'three beeps', group: 'classic',
    play(c) {
      for (let i = 0; i < 3; i++) fm(c, { f: 880, mf: 880, idx: 1200, idx2: 400, dur: 0.22, g: 0.30, t: i * 0.42 })
    },
  },
  redAlert: {
    label: 'Red alert', note: 'klaxon, three strokes', group: 'classic',
    play(c) {
      for (let i = 0; i < 3; i++) {
        const b = i % 2 ? 311 : 415
        tone(c, { f: b, f2: b * 1.38, type: 'sawtooth', ff: 1500, q: 3, dur: 0.42, g: 0.22, atk: 0.03, t: i * 0.55 })
        tone(c, { f: b / 2, f2: b * 0.69, dur: 0.42, g: 0.12, atk: 0.04, t: i * 0.55 })
        noise(c, { f: 700, f2: 1300, q: 1.2, dur: 0.42, g: 0.05, atk: 0.06, t: i * 0.55 })
      }
    },
  },
  battleStations: {
    label: 'Battle stations', note: 'low, hard klaxon', group: 'classic',
    play(c) {
      for (let i = 0; i < 3; i++) {
        const b = i % 2 ? 233 : 311
        tone(c, { f: b, f2: b * 1.25, type: 'square', ff: 1200, q: 1.5, dur: 0.40, g: 0.15, atk: 0.02, t: i * 0.5 })
        tone(c, { f: b * 2, f2: b * 2.4, type: 'sawtooth', dur: 0.40, g: 0.07, atk: 0.03, t: i * 0.5 })
      }
    },
  },
  bosun: {
    label: "Bosun's whistle", note: 'TOS · signal horn', group: 'classic',
    play(c) {
      fm(c, { f: 2093, mf: 18, idx: 60, dur: 0.32, g: 0.15, atk: 0.02 })
      fm(c, { f: 2637, mf: 18, idx: 60, dur: 0.30, g: 0.15, atk: 0.02, t: 0.30 })
    },
  },

  /* ── the tones this console played before (kept as A/B options) ───────── */
  curTap: {
    label: 'Legacy tap', note: 'square blip', group: 'legacy',
    play(c) { tone(c, { f: 1046, type: 'square', dur: 0.05, g: 0.22, atk: 0.006 }) },
  },
  curSwitch: {
    label: 'Legacy view change', note: 'falling two-tone', group: 'legacy',
    play(c) { tone(c, { f: 988, dur: 0.06, g: 0.40, atk: 0.006 }); tone(c, { f: 740, dur: 0.09, g: 0.40, atk: 0.006, t: 0.05 }) },
  },
  curSend: {
    label: 'Legacy transmit', note: 'rising chirp', group: 'legacy',
    play(c) {
      tone(c, { f: 523, dur: 0.07, g: 0.45, atk: 0.006 })
      tone(c, { f: 659, dur: 0.07, g: 0.45, atk: 0.006, t: 0.07 })
      tone(c, { f: 880, dur: 0.13, g: 0.50, atk: 0.006, t: 0.14 })
    },
  },
  curOnline: {
    label: 'Legacy uplink up', note: 'rising two-tone', group: 'legacy',
    play(c) { tone(c, { f: 587, dur: 0.10, g: 0.45, atk: 0.006 }); tone(c, { f: 880, dur: 0.16, g: 0.50, atk: 0.006, t: 0.09 }) },
  },
  curOffline: {
    label: 'Legacy uplink down', note: 'falling two-tone', group: 'legacy',
    play(c) { tone(c, { f: 660, dur: 0.12, g: 0.45, atk: 0.006 }); tone(c, { f: 392, dur: 0.20, g: 0.45, atk: 0.006, t: 0.11 }) },
  },
  curError: {
    label: 'Legacy fault', note: 'sawtooth buzz', group: 'legacy',
    play(c) {
      tone(c, { f: 196, dur: 0.16, type: 'sawtooth', g: 0.30, atk: 0.006 })
      tone(c, { f: 147, dur: 0.22, type: 'sawtooth', g: 0.30, atk: 0.006, t: 0.13 })
    },
  },
  curOk: {
    label: 'Legacy confirmation', note: 'rising pair', group: 'legacy',
    play(c) { tone(c, { f: 784, dur: 0.07, g: 0.40, atk: 0.006 }); tone(c, { f: 988, dur: 0.12, g: 0.45, atk: 0.006, t: 0.07 }) },
  },
}

/**
 * The events the console fires, each with its cue options — the first one is
 * the default for a fresh browser profile; `sfxSetPick` stores another.
 * @type {{ id: string, label: string, options: string[] }[]}
 */
const EVENT_DEFS = [
  { id: 'tap', label: 'Key / click', options: ['lcarsTap', 'combadge', 'curTap'] },
  { id: 'switch', label: 'View change', options: ['compAck', 'tosComm', 'curSwitch'] },
  { id: 'send', label: 'Transmit', options: ['hail', 'powerUp', 'curSend'] },
  { id: 'online', label: 'Uplink up', options: ['combadge', 'chimeUp', 'curOnline'] },
  { id: 'offline', label: 'Uplink down', options: ['softPair', 'warp', 'curOffline'] },
  { id: 'error', label: 'Fault', options: ['denied', 'redAlert', 'curError'] },
  { id: 'ok', label: 'Confirmation', options: ['chimeUp', 'combadge', 'curOk'] },
]

/**
 * The cue an event resolves to: the stored pick while it is still a valid
 * option of that event, else the event's first (default) option.
 * @param {string} event
 * @returns {string}
 */
function cueFor(event) {
  const def = EVENT_DEFS.find((e) => e.id === event)
  if (!def) return event
  const p = picks[event]
  return p && def.options.includes(p) ? p : def.options[0]
}

/**
 * Play a cue by name; an event name resolves through its stored pick.
 * No-op while disabled or when Web Audio is absent; never throws.
 * @param {string} name
 */
export function sfxPlay(name) {
  if (!enabled) return
  const c = ctx()
  if (!c) return
  const cue = CUES[cueFor(name)]
  if (!cue) return
  preferPlayback()
  // Resume without awaiting: iOS only unlocks audio from *inside* the gesture
  // handler, so a resume().then(play) defers the play past the gesture and is
  // silently dropped. Schedule the tones synchronously instead — a suspended
  // context plays them once it resumes.
  if (c.state === 'suspended') c.resume().catch(() => {})
  try { cue.play(c) } catch { /* ignore */ }
}

/**
 * Play a cue directly, ignoring the picks and the on/off switch — what the
 * sound console uses, so an option can be auditioned before it is chosen.
 * @param {string} id
 */
export function sfxCuePlay(id) {
  const c = ctx()
  if (!c) return
  const cue = CUES[id]
  if (!cue) return
  preferPlayback()
  if (c.state === 'suspended') c.resume().catch(() => {})
  try { cue.play(c) } catch { /* ignore */ }
}

/**
 * Every cue, in display order — the sound console's tone bank.
 * @returns {{ id: string, label: string, note: string, group: string }[]}
 */
export function sfxCueList() {
  return Object.entries(CUES).map(([id, c]) => ({ id, label: c.label, note: c.note, group: c.group }))
}

/**
 * The events and their cue options, with labels resolved.
 * @returns {{ id: string, label: string, options: { id: string, label: string, note: string }[], pick: string }[]}
 */
export function sfxEventList() {
  return EVENT_DEFS.map((e) => ({
    id: e.id,
    label: e.label,
    options: e.options.filter((o) => CUES[o]).map((o) => ({ id: o, label: CUES[o].label, note: CUES[o].note })),
    pick: cueFor(e.id),
  }))
}

/**
 * Choose the cue an event plays from now on.
 * @param {string} event
 * @param {string} cueId
 * @returns {boolean} true when the pick was accepted
 */
export function sfxSetPick(event, cueId) {
  const def = EVENT_DEFS.find((e) => e.id === event)
  if (!def || !def.options.includes(cueId)) return false
  picks[event] = cueId
  save()
  return true
}

/** Drop every pick, going back to the defaults. */
export function sfxResetPicks() {
  picks = {}
  save()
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
