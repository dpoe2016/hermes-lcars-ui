// util.js — tiny DOM + formatting helpers (no dependencies)

/**
 * @param {string} sel
 * @param {Document | Element} [root]
 * @returns {HTMLElement | null}
 */
export const $ = (sel, root = document) => /** @type {HTMLElement | null} */ (root.querySelector(sel))

/**
 * @param {string} sel
 * @param {Document | Element} [root]
 * @returns {HTMLElement[]}
 */
export const $$ = (sel, root = document) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(sel)])

/** @typedef {string | number | Node | null | false | undefined} Child */

/** Build an element from a tag string + attrs + children. */
/**
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {Child[]} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'html') el.innerHTML = v
    else if (k === 'dataset') Object.assign(el.dataset, v)
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (k === 'value') /** @type {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} */(el).value = v
    else el.setAttribute(k, v)
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue
    if (typeof c === 'string' || typeof c === 'number') el.append(document.createTextNode(String(c)))
    else el.append(c.nodeType ? c : document.createTextNode(String(c)))
  }
  return el
}

/**
 * @param {unknown} s
 * @returns {string}
 */
export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Split a GFM table row ("| a | b |" or "a | b") into trimmed cells. An
 * escaped `\|` belongs to the cell text and never splits a column. */
/**
 * @param {string} line
 * @returns {string[]}
 */
function tableCells(line) {
  const s = String(line).trim().replace(/^\|/, '')
  /** @type {string[]} */
  const cells = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue }
    if (ch === '|') { cells.push(cur); cur = ''; continue }
    cur += ch
  }
  cells.push(cur)
  if (cells.length > 1 && s.endsWith('|')) cells.pop() // the trailing pipe opens no cell
  return cells.map((c) => c.trim())
}

/** Right-align a column whose body is entirely numeric (unless marked). */
const NUMERIC_CELL = /^[+-]?[\d][\d.,\s]*\s*(?:%|€|\$|BTC|sats?)?$/i

/**
 * Turn GFM pipe tables into a real <table>. Runs before the inline pass, so a
 * cell may carry bold/code/links while a `|` inside inline code cannot split a
 * column. A table is emitted as its own block (blank lines around it) because
 * the paragraph pass must leave it alone — a <div> inside a <p> is invalid.
 * @param {string} text
 * @returns {string}
 */
function tablesToHtml(text) {
  const lines = text.split('\n')
  /** @type {string[]} */
  const out = []
  let i = 0
  while (i < lines.length) {
    const head = lines[i]
    const delim = lines[i + 1]
    const hCells = head && head.includes('|') ? tableCells(head) : null
    const dCells = delim ? tableCells(delim) : null
    if (hCells && dCells && dCells.length === hCells.length && dCells.every((c) => /^:?-+:?$/.test(c))) {
      /** @type {string[][]} */
      const rows = []
      let j = i + 2
      while (j < lines.length && lines[j].includes('|') && lines[j].trim() !== '') { rows.push(tableCells(lines[j])); j++ }
      const align = dCells.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
      for (let k = 0; k < hCells.length; k++) {
        if (align[k]) continue
        const col = rows.map((r) => (r[k] || '').trim()).filter(Boolean)
        if (col.length && col.every((c) => NUMERIC_CELL.test(c))) align[k] = 'right'
      }
      const cell = (/** @type {string} */ tag, /** @type {string} */ txt, /** @type {number} */ k) =>
        `<${tag}${align[k] ? ` class="md-al--${align[k]}"` : ''}>${txt}</${tag}>`
      const body = rows
        .map((r) => `<tr>${hCells.map((_, k) => cell('td', r[k] || '', k)).join('')}</tr>`)
        .join('')
      out.push('', `<div class="mdtable"><table><thead><tr>${hCells.map((t, k) => cell('th', t, k)).join('')}</tr></thead><tbody>${body}</tbody></table></div>`, '')
      i = j
      continue
    }
    out.push(head)
    i++
  }
  return out.join('\n')
}

/** Minimal, safe-ish Markdown → HTML for agent replies. */
/**
 * @param {string} src
 * @returns {string}
 */
export function markdown(src) {
  if (!src) return ''
  let text = esc(src)
  /** @type {string[]} */
  const blocks = []
  // fenced code
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre data-lang="${lang}">${code.replace(/\n$/, '')}</pre>`)
    return `\u0000${blocks.length - 1}\u0000`
  })
  // tables (GFM)
  text = tablesToHtml(text)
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
    const items = list.trim().split('\n').map((/** @type {string} */ l) => `<li>${l.replace(/^[-*] /, '')}</li>`).join('')
    return `${pre}<ul>${items}</ul>`
  })
  text = text.replace(/(^|\n)((?:\d+\. .*(?:\n|$))+)/g, (_, pre, list) => {
    const items = list.trim().split('\n').map((/** @type {string} */ l) => `<li>${l.replace(/^\d+\. /, '')}</li>`).join('')
    return `${pre}<ol>${items}</ol>`
  })
  // paragraphs (leave existing block tags alone)
  text = text
    .split(/\n{2,}/)
    .map((chunk) => (/^\s*<(h\d|ul|ol|pre|blockquote|div|table)/.test(chunk) || /\u0000/.test(chunk) ? chunk : `<p>${chunk.replace(/\n/g, '<br/>')}</p>`))
    .join('')
  // restore code blocks
  text = text.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)])
  return text
}

/**
 * @param {Date} [d]
 * @returns {string}
 */
export function fmtClock(d = new Date()) {
  return d.toTimeString().slice(0, 8)
}

/**
 * @param {Date} [d]
 * @returns {string}
 */
export function fmtDate(d = new Date()) {
  return d.toISOString().slice(0, 10)
}

/** TNG-style stardate (cosmetic). */
/**
 * @param {Date} [d]
 * @returns {string}
 */
export function stardate(d = new Date()) {
  const year = d.getUTCFullYear()
  const start = Date.UTC(year, 0, 1)
  const frac = (d.getTime() - start) / (365.25 * 864e5)
  return (41000 + (year - 1987) * 1000 + frac * 1000).toFixed(2)
}

/**
 * @param {number | string} epochSeconds
 * @returns {string}
 */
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

/**
 * @param {number | string} epochSeconds
 * @returns {string}
 */
export function timeOf(epochSeconds) {
  const s = Number(epochSeconds)
  if (!s) return ''
  const ms = s > 1e12 ? s : s * 1000
  return new Date(ms).toTimeString().slice(0, 5)
}

/**
 * @param {unknown} id
 * @returns {string}
 */
export function shortId(id) {
  if (!id) return '—'
  const s = String(id)
  return s.length > 14 ? s.slice(0, 8) + '…' + s.slice(-4) : s
}

/**
 * @param {number} n
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
export function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)) }

/**
 * Grow a textarea to fit its content, capped so it never dominates the layout.
 * Without an explicit `max`, the cap tracks the viewport (~40%, up to 320px).
 * @param {HTMLTextAreaElement} ta
 * @param {number} [max]
 */
export function autoGrow(ta, max = 0) {
  const cap = max || Math.min(Math.round(window.innerHeight * 0.4), 320)
  ta.style.height = 'auto'
  ta.style.height = Math.min(ta.scrollHeight, cap) + 'px'
}

/**
 * @param {string} text
 */
export function copy(text) {
  try { navigator.clipboard.writeText(text) } catch {}
}
