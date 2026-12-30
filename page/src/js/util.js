// Shared small things: the colour roles of DESIGN.md, number and time formats, a bus, DOM and canvas helpers.
export const DAY = 86400000, HOUR = 3600000;

export const COL = {
  page: '#101418', card: '#171c22', sky: '#04060c', line: '#28303a', grid: '#1f262e', text: '#e8eaed', text2: '#9aa4ae', text3: '#7b8794',
  dwellA: '#338ced', dwellB: '#2467b0', payload: '#0aac23',
  sun: '#ffd54f', sunLine: '#d28e05', earth: '#4fc3f7', normal: '#ffffff', critical: '#ff5a5f', tight: '#ffb84f',
  sz: '#338ced', sy: '#e76624', sx: '#00a888', moon: '#9aa4ae',
};
export const FONT = 'Menlo, "SF Mono", Consolas, "DejaVu Sans Mono", monospace';
export const MARK = { critical: '▲', tight: '△' };
/** Where things come from: the same three names everywhere on the page. */
export const SOURCE = { flight: 'flight data', paper: 'paper plan', ours: 'our reconstruction' };
/** Colour between two hex colours, f = 0..1 */
export const mix = (a, b, f) => { const h = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), p = h(a), q = h(b); return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * f).toString(16).padStart(2, '0')).join(''); };
export const FRAMES = {
  se: { key: 'se', label: 'Sun–Earth rotating', short: 'Sun–Earth', note: 'Earth at the centre, Sun fixed on −x, ecliptic north up' },
  eci: { key: 'eci', label: 'ECI', short: 'ECI', note: 'Earth at the centre, ICRF axes, celestial north up' },
  em: { key: 'em', label: 'Earth–Moon rotating', short: 'Earth–Moon', note: 'Earth at the centre, Moon fixed on +x, lunar orbit normal up' },
};
// Dwell colour: two blue steps in turn, green in payload mode.  Always write the label next to it.
export const segColor = seg => seg.mode ? COL.payload : seg.shade ? COL.dwellB : COL.dwellA;

// ---- numbers and times
export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const p2 = n => String(n).padStart(2, '0');
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2025-02-26 00:00 (sec: add seconds) */
export function fmtUTC(ms, sec = false) {
  const q = sec ? 1000 : 60000, d = new Date(Math.round(ms / q) * q);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}${sec ? ':' + p2(d.getUTCSeconds()) : ''}`;
}
export const fmtDate = ms => fmtUTC(ms).slice(0, 10);
export const fmtDay = (ms, year = false) => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ' ' + d.getUTCFullYear() : ''}`; };
/** Number with a true minus sign and fixed decimals. */
export const num = (v, d = 1) => v == null || !Number.isFinite(v) ? '–' : (v < 0 && Math.abs(v) >= 0.5 * 10 ** -d ? '−' : '') + Math.abs(v).toFixed(d);
export const deg = (v, d = 1) => `${num(v, d)}°`;
export const km = v => `${Math.round(v).toLocaleString('en-US')} km`;
/** Duration: 45 min, 7.5 h, 6.9 d */
export const span = ms => { const h = Math.abs(ms) / HOUR; return h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`; };
/** UTC typed by a person: "2025-02-26", "2025-02-26 12:30", "26 Feb 2025 12:30", ISO with or without Z.  NaN when unreadable. */
export function parseUTC(s) {
  const q = String(s).trim().replace(/\s*(UTC|Z)$/i, '').replace(/\//g, '-'); let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2})(?::(\d{1,2}))?(?::(\d{1,2})(?:\.\d+)?)?)?$/.exec(q);
  const real = (y, k, d, h, n, s) => { const t = Date.UTC(y, k, d, h, n, s), q = new Date(t); return q.getUTCMonth() === k && q.getUTCDate() === d && q.getUTCHours() === h && q.getUTCMinutes() === n ? t : NaN; };      // 30 February and 25:00 are refused, not moved on
  if (m) return real(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})(?:\s+(\d{1,2})(?::(\d{1,2}))?)?$/.exec(q); if (!m) return NaN;
  const k = MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase()); return k < 0 ? NaN : real(+m[3], k, +m[1], +(m[4] || 0), +(m[5] || 0), 0);
}

// ---- bus: on(name, fn) returns an unsubscribe function
export class Bus {
  constructor() { this.map = new Map(); }
  on(name, fn) { if (!this.map.has(name)) this.map.set(name, new Set()); this.map.get(name).add(fn); return () => this.map.get(name).delete(fn); }
  emit(name, ...args) { for (const fn of this.map.get(name) || []) fn(...args); }
}

// ---- DOM: el('button.btn', {title: 'x', onclick: f}, 'text', child, ...)
export function el(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.'), e = document.createElement(tag || 'div'); if (cls.length) e.className = cls.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node)) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v); else e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
/** Segmented control: seg([['se','Sun–Earth'],...], value, onpick) -> element with .set(value) */
export function segmented(items, value, onpick, label) {
  const box = el('div.seg', { role: 'group', 'aria-label': label });
  for (const [v, text, title] of items) box.append(el('button', { type: 'button', 'data-v': v, title, onclick: () => onpick(v) }, text));
  box.set = v => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); return box; };
  return box.set(value);
}

/** Canvas that fills its host and stays crisp.  c = hiCanvas(host); c.fit() -> true when the size changed; draw in CSS pixels on c.g (c.w x c.h). */
export function hiCanvas(host, cls = 'fill') {
  const cv = el(`canvas.${cls}`), c = { cv, g: cv.getContext('2d'), w: 0, h: 0, dpr: 1 }; host.append(cv);
  c.fit = () => {
    const b = cv.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), w = Math.round(b.width), h = Math.round(b.height); if (!w || !h) return false;
    if (w === c.w && h === c.h && dpr === c.dpr) return false;
    c.w = w; c.h = h; c.dpr = dpr; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); c.g.setTransform(dpr, 0, 0, dpr, 0, 0); return true;
  };
  return c;
}

/** The first use of a symbol that Menlo lacks (such as the p of γₚ) makes the browser look for another font, which can take 60 ms.  Do it once after loading, not in the middle of a playback. */
export function warmFonts() {
  const g = document.createElement('canvas').getContext('2d'); g.canvas.width = 400; for (const px of [9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13]) for (const w of ['', 'bold ']) { g.font = `${w}${px}px ${FONT}`; for (const s of ['σ₀σ₁σ₂σ₃γₚ′', 'DRO-A γₚ', 't₀t₁t₂t₃t₄t₅', 'φθηα', '▲△◂▸○−°–·']) { g.measureText(s); g.strokeText(s, 0, 12); g.fillText(s, 0, 12); } }
}
