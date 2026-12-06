// util.js — tiny DOM + formatting helpers (no dependencies)

export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

/** Build an element from a tag string + attrs + children. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'html') el.innerHTML = v
    else if (k === 'dataset') Object.assign(el.dataset, v)
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (k === 'value') el.value = v
    else el.setAttribute(k, v)
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue
    el.append(c.nodeType ? c : document.createTextNode(String(c)))
  }
  return el
}

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Minimal, safe-ish Markdown → HTML for agent replies. */
export function markdown(src) {
  if (!src) return ''
  let text = esc(src)
  const blocks = []
  // fenced code
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre data-lang="${lang}">${code.replace(/\n$/, '')}</pre>`)
    return `\u0000${blocks.length - 1}\u0000`
  })
  // inline code
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  // headings
  text = text.replace(/^###### (.*)$/gm, '<h3>$1</h3>')
  text = text.replace(/^##### (.*)$/gm, '<h3>$1</h3>')
  text = text.replace(/^#### (.*)$/gm, '<h3>$1</h3>')
  text = text.replace(/^### (.*)$/gm, '<h3>$1</h3>')
  text = text.replace(/^## (.*)$/gm, '<h2>$1</h2>')
  text = text.replace(/^# (.*)$/gm, '<h1>$1</h1>')
  // bold / italic
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  // links
  text = text.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>')
  // lists
  text = text.replace(/(^|\n)((?:[-*] .*(?:\n|$))+)/g, (_, pre, list) => {
    const items = list.trim().split('\n').map((l) => `<li>${l.replace(/^[-*] /, '')}</li>`).join('')
    return `${pre}<ul>${items}</ul>`
  })
  text = text.replace(/(^|\n)((?:\d+\. .*(?:\n|$))+)/g, (_, pre, list) => {
    const items = list.trim().split('\n').map((l) => `<li>${l.replace(/^\d+\. /, '')}</li>`).join('')
    return `${pre}<ol>${items}</ol>`
  })
  // paragraphs (leave existing block tags alone)
  text = text
    .split(/\n{2,}/)
    .map((chunk) => (/^\s*<(h\d|ul|ol|pre|blockquote)/.test(chunk) || /\u0000/.test(chunk) ? chunk : `<p>${chunk.replace(/\n/g, '<br/>')}</p>`))
    .join('')
  // restore code blocks
  text = text.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)])
  return text
}

export function fmtClock(d = new Date()) {
  return d.toTimeString().slice(0, 8)
}

export function fmtDate(d = new Date()) {
  return d.toISOString().slice(0, 10)
}

/** TNG-style stardate (cosmetic). */
export function stardate(d = new Date()) {
  const year = d.getUTCFullYear()
  const start = Date.UTC(year, 0, 1)
  const frac = (d.getTime() - start) / (365.25 * 864e5)
  return (41000 + (year - 1987) * 1000 + frac * 1000).toFixed(2)
}

export function relTime(epochSeconds) {
  const s = Number(epochSeconds)
  if (!s) return ''
  const ms = s > 1e12 ? s : s * 1000
  const diff = Date.now() - ms
  const min = Math.round(diff / 60000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m ago`
  const hrs = Math.round(min / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.round(hrs / 24)
  return `${days}d ago`
}

export function timeOf(epochSeconds) {
  const s = Number(epochSeconds)
  if (!s) return ''
  const ms = s > 1e12 ? s : s * 1000
  return new Date(ms).toTimeString().slice(0, 5)
}

export function shortId(id) {
  if (!id) return '—'
  const s = String(id)
  return s.length > 14 ? s.slice(0, 8) + '…' + s.slice(-4) : s
}

export function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)) }

export function autoGrow(ta, max = 180) {
  ta.style.height = 'auto'
  ta.style.height = Math.min(ta.scrollHeight, max) + 'px'
}

export function copy(text) {
  try { navigator.clipboard.writeText(text) } catch {}
}
