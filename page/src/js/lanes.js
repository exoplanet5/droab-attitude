// Attitude history: the lanes of the lower part (DESIGN.md, section 4).  Contract: README.md.
//   base canvas   lanes, curves, limits; redrawn when window, spacecraft, size, or the dwell at the clock changes
//   top canvas    clock line, crosshair and the dots on the curves; redrawn at every update
//   ink canvas    all texts; above the clock line, so that the line passes behind them; redrawn with the base
//   gutter        real buttons with the lane names (a click folds the lane) and the values at the clock
// Curves are drawn one dwell at a time from D.att.segmentSeries, so no line crosses a switch or a jump of the orbit.
// Hatching means low margin and nothing else.  Solid dwells: paper plan.  Outlined dwells: our reconstruction.
import { COL, DAY, D2R, FONT, HOUR, MARK, MONTHS, R2D, SOURCE, clamp, el, fmtDate, fmtDay, fmtUTC, hiCanvas, mix, num, segColor, span } from './util.js';
import { angleLevel as levelOf, powerStatus } from './attitude.js';
import { SegmentTable } from './segtable.js';

const WELL = '#0b0f13', GRID = '#1b2229', SWITCH = '#38434f', BAR = '#c5ccd3', AXIS = '#ffffff', PLATE = '#14181df0', FLAG = '#aab4be';
const LANES = [      // key, name, short name, weight (0 = own height), note in the gutter, title
  ['over', 'Power-angle limit', 'φ max', 0, SOURCE.flight, 'Whole period, flight data: φ max of each panel state, the largest angle between panel normal and Sun that still gives the current needed. The frame is the time window: drag it, or pull its edges.'],
  ['mode', 'Mode', 'Mode', 0, '', 'Dwells σ₀ to σ₃ (one attitude, fixed to the stars) and the payload mode γₚ. The ticks on top are the turns; their height is the angle. Solid blocks: paper plan, the cycle planned in the paper, solved again. Outlined blocks: our reconstruction, the same method for the other weeks.'],
  ['wing', 'Solar wings', 'Wings', 0, '', 'The panel state measured in flight. The wings are not locked, so a maneuver can move them. The small figure is the spacecraft seen from its +X side with both wings in the pose of our model. The number is the angle between the cell sides of the two wings, a model value.'],
  ['chase', 'Pointing', 'Point', 1.75, 'seen from the north,\nSun at 180°', 'Where things are, seen from ecliptic north: longitude in the Sun–Earth rotating frame, from the spacecraft. The Earth goes round once per cycle. The antenna axis waits for it, then jumps ahead or changes ends. The panel normal n stays on the Sun. The grey band is the 72° reach of the antenna at the latitude of the Earth.'],
  ['euler', 'Euler angles', 'Euler', .85, 'body to ICRF', 'Body to ICRF, Z-Y-X order: R = Rz(sz) Ry(sy) Rx(sx).'],
  ['phi', 'Power angle φ', 'φ', 1.4, 'limit: ' + SOURCE.flight, 'Angle between the panel normal n and the Sun, against its limit φ max. The limit comes from flight data, in the paper cycle of DRO-B from the paper’s Table 5. The scale is stretched at small angles.'],
  ['theta', 'Antenna angle θ', 'θ', 1.15, '', 'Angle between the antenna in use and the Earth. The limit is 72°. The strip shows which antenna is in use.'],
  ['I', 'Current I', 'I', .95, 'stretched scale', 'Current of the panels, η cos φ, between the need and the largest current η of the panel state. The scale is stretched near the need, so that a small rest can be seen.'],
].map(([key, name, short, weight, note, title]) => ({ key, name, short, weight, note, title, on: true, y: 0, h: 0 }));
const stretch = v => Math.asinh(v / 5), PHI_TOP = 38;                                  // φ scale: linear below 5 deg, then closing up
const wrap180 = v => ((v + 180) % 360 + 360) % 360 - 180;
const lower = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const k = lo + hi >> 1; if (a[k] < v) lo = k + 1; else hi = k; } return lo; };
const unwrap = a => { const o = new Float32Array(a.length); let k = 0; for (let i = 0; i < a.length; i++) { if (i) { const d = a[i] - a[i - 1]; if (d > 180) k -= 360; else if (d < -180) k += 360; } o[i] = a[i] + k; } return o; };

export class HistoryLanes {
  constructor(host, D, bus) {
    Object.assign(this, { host, D, bus, active: true, pills: [], ticks: [], paper: false, tableOn: false, sel: null, hover: null, drag: null, last: 'paper', key: '', cache: {}, pointers: new Map() }); this.lanes = LANES.map(l => ({ ...l })); this.L = Object.fromEntries(this.lanes.map(l => [l.key, l]));
    this.base = hiCanvas(host); this.top = hiCanvas(host); this.ink = hiCanvas(host); this.ink.cv.classList.add('lanes-ink'); for (const c of [this.base, this.ink]) c.cv.setAttribute('aria-hidden', 'true'); Object.assign(this.top.cv, { tabIndex: 0 }); this.top.cv.setAttribute('role', 'img'); this.top.cv.classList.add('lanes-top');
    this.gut = el('div.lanes-gut'); host.append(this.gut);
    for (const l of this.lanes) { l.val = el('span.v'); l.sub = el('span.d', l.note); l.btn = el('button.lane', { type: 'button', title: `${l.title}\nClick to fold or open.`, 'aria-expanded': 'true', onclick: () => this.fold(l) }, el('span.n', el('i', { 'aria-hidden': 'true' }), el('b.lg2', l.name), el('b.sm2', l.short)), l.val, l.sub); l.btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }); this.gut.append(l.btn); }
    this.tip = el('div.lanes-tip', { hidden: true }); host.append(this.tip); this.table = new SegmentTable(host, D, bus); this.tools(); this.events();
  }

  // ---------------------------------------------------------------- tools beside the tabs
  tools() {
    const slot = document.getElementById('tools-history'), chk = el('input', { type: 'checkbox', 'aria-label': 'Paper curves', onchange: () => { this.paper = chk.checked; this.bus.emit('redraw'); } }), three = (a, b, c) => [el('span.lg2', a), el('span.sm2', b), el('span.xs2', c)];
    this.bTable = el('button.btn.sm-btn', { type: 'button', 'aria-pressed': 'false', title: 'The dwells of this window as a table, with CSV download', onclick: () => this.showTable(!this.tableOn) }, 'Table');
    this.cPaper = el('label.chk.sm-btn', { title: 'Values read from the figures of the paper (Fig 18b, 21b and 22), as open dots inside the paper cycle' }, chk, ...three('Paper curves ○', 'Paper ○', '○'));
    this.bReset = el('button.btn.sm-btn', { type: 'button', hidden: true, 'aria-label': 'Reset zoom', title: 'Back to the last preset window (double-click on the lanes, or key 0)', onclick: () => this.reset() }, ...three('Reset zoom', 'Reset', '↺')); slot?.append(this.bTable, this.cPaper, this.bReset);
  }
  showTable(on) { this.tableOn = on; this.bTable.setAttribute('aria-pressed', String(on)); this.cPaper.hidden = on; this.hideTip(); this.key = ''; this.layout(); this.bus.emit('redraw'); }
  fold(l) { l.on = !l.on; l.btn.setAttribute('aria-expanded', String(l.on)); this.key = ''; this.layout(); this.bus.emit('redraw'); }
  reset() { this.bus.emit('pickWindow', this.last); }

  // ---------------------------------------------------------------- contract
  setActive(on) { this.active = on; if (!on) this.hideTip(); }
  resize() { this.fit(); this.key = ''; this.layout(); }
  fit() { return this.base.fit() | this.top.fit() | this.ink.fit(); }
  update(sel) {
    if (this.fit()) { this.key = ''; this.layout(); } if (!this.base.w) return; this.sel = sel; const [a, b] = this.win = sel.window; if (sel.windowKey) this.last = sel.windowKey; this.bReset.hidden = !!sel.windowKey;
    const key = [sel.sat, a, b, this.paper, sel.t < a || sel.t > b ? '' : sel.st.panelIndex].join(); if (key !== this.key) { this.key = key; this.S = this.D.sat[sel.sat]; this.view(); this.draw(); this.top.cv.setAttribute('aria-label', `Attitude history of ${this.S.name}, ${fmtDate(a)} to ${fmtDate(b)}: mode, solar wings, pointing, Euler angles, power angle, antenna angle and current. The Table button gives the numbers.`); if (this.hover && !this.hover.key) this.setHover(this.hover.x, this.hover.y, this.hover.inOver); }
    if (this.tableOn) this.table.update(sel); this.values(sel.st); if (this.hover?.key) this.showClock(); else this.overlay();
  }

  // ---------------------------------------------------------------- geometry
  layout() {
    const { w, h } = this.base; if (!w) return; const small = this.small = w < 700, tight = h < 350, big = this.big = w >= 1600 && h > 480; this.host.classList.toggle('narrow', small); this.host.classList.toggle('big', big); this.x0 = small ? 66 : big ? 214 : 176; this.x1 = w - (small ? 50 : big ? 104 : 88); this.fs = small ? 10 : big ? 12 : 10.5;
    const gap = tight ? 4 : 5, axis = big ? 20 : 18, FOLD = 15, own = { over: this.tableOn ? 52 : clamp(h * .11, 38, 64), mode: clamp(h * .076, 26, 42), wing: clamp(h * .064, 24, 36) }; let y = 4;
    this.lanes.forEach(l => { l.off = false; }); let need = y + axis; const cost = l => (l.on ? own[l.key] || 24 : FOLD) + gap; for (const l of this.lanes) need += cost(l); for (const k of ['wing', 'euler', 'I', 'theta', 'chase', 'mode']) if (need > h + gap && !this.tableOn) { this.L[k].off = true; need -= cost(this.L[k]); }
    const free = h - y - axis - this.lanes.reduce((s, l) => s + (l.off ? 0 : (l.on ? own[l.key] || 0 : FOLD) + gap), 0), sum = this.lanes.reduce((s, l) => s + (l.on && !l.off ? l.weight : 0), 0) || 1;
    for (const l of this.lanes) { if (l.off) { l.y = -999; l.h = 0; l.btn.hidden = true; continue; } l.y = Math.round(y); l.h = Math.round(!l.on ? FOLD : own[l.key] || Math.max(24, free * l.weight / sum)); y = l.y + l.h + gap; const s = l.btn.style; l.btn.hidden = this.tableOn && l.key !== 'over'; s.top = l.y + 'px'; s.height = l.h + 'px'; s.width = (l.on ? this.x0 - (small ? 26 : 34) : this.x0 - 4) + 'px'; l.btn.classList.toggle('flat', l.h < 24); l.sub.hidden = !l.note || !l.on || l.h < (big ? 50 : 42); }
    this.gut.style.width = this.x0 + 'px'; this.yAxis = Math.min(h - axis, y - gap + 2); this.table.place(this.tableOn, this.L.over.y + this.L.over.h + 8);
  }
  X(t) { return this.x0 + (this.x1 - this.x0) * (t - this.win[0]) / (this.win[1] - this.win[0]); }
  T(x) { return this.win[0] + (this.win[1] - this.win[0]) * (x - this.x0) / (this.x1 - this.x0); }
  X0(t) { const m = this.D.meta; return this.x0 + (this.x1 - this.x0) * (t - m.t0) / (m.t1 - m.t0); }
  T0(x) { const m = this.D.meta; return m.t0 + (m.t1 - m.t0) * (x - this.x0) / (this.x1 - this.x0); }
  /** Lane coordinates: y of a value.  Current: square-root scale on both sides of the need, so that a rest of 0.1 A is not lost in a range of 2.5 A. */
  yOf(key, v) {
    const l = this.L[key], y0 = l.y, y1 = l.y + l.h, S = this.S;
    if (key === 'chase') return y1 - 2 - (l.h - 4) * (v + 78) / 516; if (key === 'euler') return y1 - 4 - (l.h - 8) * (v + 180) / 360; if (key === 'phi') return y1 - 3 - (l.h - 4) * stretch(v) / stretch(PHI_TOP);
    if (key === 'theta') return y1 - 3 - (l.h - this.strip - 4) * v / 79; const d = v - S.Imin, top = S.Imin === 13 ? 2.55 : 1.95, f = d >= 0 ? this.foot + (.97 - this.foot) * Math.sqrt(d / top) : this.foot * (1 - Math.sqrt(-d / .34)); return y1 - 1 - (l.h - 2) * f;
  }
  /** Longitudes of one instant on the scale of the pointing lane: the axis between 0 and 360 deg on average over its dwell, the Earth on the same turn. */
  lonOf(st) { const c = this.chase(st.seg), A = c.mid + wrap180(st.lonAntenna - c.mid); return { antenna: A, earth: A + wrap180(st.lonEarth - st.lonAntenna), normal: st.lonNormal }; }
  /** What the window holds: dwells, switches, panel states and the usual width of a dwell. */
  view() {
    const { S, D, sel } = this, [a, b] = this.win, m = D.meta; this.strip = clamp(this.L.theta.h * .2, 9, 14); this.segs = S.segments.filter(s => s.t1 > a && s.t0 < b); const ws = this.segs.map(s => this.X(Math.min(b, s.t1)) - this.X(Math.max(a, s.t0))).sort((p, q) => p - q); this.wide = ws[ws.length >> 1] || 0; this.sw = D.att.switches(sel.sat).filter(s => s.t >= a && s.t <= b);
    this.states = S.panelStates.map((p, i) => ({ p, t0: i ? p.t : m.t0, t1: p.end })); this.moves = this.states.slice(1).filter(s => s.t0 > a && s.t0 < b); const c = S.paperCycle; this.plan = S.paperPanel.eta !== S.panelStates[D.att.flightIndex(sel.sat, c.t0)].eta;     // DRO-B: the plan of the paper cycle does not use the panels measured in flight
    // the limit the plan was made with, as steps
    this.steps = []; const put = (p, t0, t1) => { if (t1 > t0) this.steps.push({ p, t0, t1 }); }; for (const s of this.states) { if (!this.plan || s.t1 <= c.t0 || s.t0 >= c.t1) put(s.p, s.t0, s.t1); else { put(s.p, s.t0, Math.min(s.t1, c.t0)); if (s.t0 <= c.t0) put(S.paperPanel, c.t0, c.t1); put(s.p, Math.max(s.t0, c.t1), s.t1); } }
    // the limit named at the right end: that of the clock, or of the state that fills most of the window
    const part = s => Math.min(b, s.t1) - Math.max(a, s.t0); this.at = sel.t >= a && sel.t <= b && this.steps.find(s => sel.t >= s.t0 && sel.t < s.t1) || this.steps.reduce((p, q) => part(q) > part(p) ? q : p); this.foot = this.plan && b > c.t0 && a < c.t1 ? .36 : .1;
  }
  // ---------------------------------------------------------------- drawing helpers
  /** Text on the ink canvas, with a dark rim or on a plate (bg).  Returns its box, or null when it would touch an earlier label of this lane (free: true) or leave [xa, xb]. */
  text(s, x, y, { align = 'left', col = COL.text2, px = this.fs, bold = false, free = false, rim = true, mark = null, xa = this.x0 + 2, xb = this.x1 - 2, pad = 3, bg = null, rimCol = WELL } = {}) {
    const g = this.ink.g; g.font = `${bold ? '700 ' : ''}${px}px ${FONT}`; const w = g.measureText(s).width, l = align === 'left' ? x : align === 'right' ? x - w : x - w / 2, r = [l - pad, y - px * .5 - 1, l + w + pad, y + px * .5 + 1];
    if (free) { if (l < xa || l + w > xb || this.boxes.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) return null; this.boxes.push(r); }
    g.textAlign = 'left'; g.textBaseline = 'middle'; if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(l - 4, y - px * .5 - 2, w + 8, px + 4, 3); g.fill(); } else if (rim) { g.strokeStyle = rimCol; g.lineWidth = 3.5; g.lineJoin = 'round'; g.strokeText(s, l, y + .5); }
    g.fillStyle = col; g.fillText(s, l, y + .5); if (mark) { g.fillStyle = mark; g.fillText(s[0], l, y + .5); } return r;
  }
  textW(s, px = this.fs, bold = false) { const g = this.ink.g; g.font = `${bold ? '700 ' : ''}${px}px ${FONT}`; return g.measureText(s).width; }
  line(x0, y0, x1, y1, col, lw = 1, dash = null, a = 1) { const g = this.base.g; g.strokeStyle = col; g.lineWidth = lw; g.globalAlpha = a; if (dash) g.setLineDash(dash); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); if (dash) g.setLineDash([]); g.globalAlpha = 1; }
  /** Diagonal hatch that stays crisp at any pixel ratio. */
  hatch(col, step = 6, lw = 1) {
    const d = this.base.dpr, id = [col, step, lw, d].join(); if (this.cache[id]) return this.cache[id]; const n = Math.round(step * d), c = el('canvas', { width: n, height: n }), g = c.getContext('2d'); g.strokeStyle = col; g.lineWidth = lw * d; g.lineCap = 'square'; g.beginPath(); for (const k of [-n, 0, n]) { g.moveTo(k, n); g.lineTo(k + n, 0); } g.stroke(); const p = g.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix().scale(1 / d)); return this.cache[id] = p;
  }
  lane(key, fn) {
    const l = this.L[key], g = this.base.g, k2 = this.ink.g, { x0, x1 } = this; this.boxes = []; if (l.off) return; if (!l.on) { this.line(x0, l.y + l.h / 2, x1, l.y + l.h / 2, COL.line); return; } g.fillStyle = WELL; g.fillRect(x0, l.y, x1 - x0, l.h);
    if (key !== 'over') { for (const k of this.ticks) if (k.x > x0 + 1 && k.x < x1 - 1) this.line(k.x, l.y, k.x, l.y + l.h, GRID); if (key !== 'mode' && key !== 'wing' && this.wide > 22) for (const s of this.sw) { const x = Math.round(this.X(s.t)) + .5; this.line(x, l.y, x, l.y + l.h, SWITCH, 1, null, this.wide > 60 ? 1 : .5); } }
    for (const q of [g, k2]) { q.save(); q.beginPath(); q.rect(x0, l.y, x1 - x0, l.h); q.clip(); } fn(l, g);
    if (!['over', 'mode', 'wing'].includes(key)) for (const s of this.moves) { const x = Math.round(this.X(s.t0)) + .5; this.line(x, l.y, x, l.y + l.h, FLAG, 1, [2, 2], .9); } g.restore(); k2.restore();
  }
  grid(key, vals, fmt) { if (!this.L[key].on) return; let last = 1e9; for (const v of vals) { const y = this.yOf(key, v); if (Math.abs(last - y) < 11) continue; last = y; this.line(this.x0, Math.round(y) + .5, this.x1, Math.round(y) + .5, GRID); this.later.push(() => this.text(fmt(v), this.x0 - 6, clamp(y, this.L[key].y + 5, this.L[key].y + this.L[key].h - 5), { align: 'right', col: COL.text3, rim: false })); } }
  /** Names at the right end, moved apart where they would touch.  items: { y, text, col, dash, w } */
  ends(key, items) {
    const l = this.L[key], hpx = this.fs + 1.5, a = items.filter(i => Number.isFinite(i.y)).sort((p, q) => p.y - q.y); if (!a.length) return; for (const i of a) i.z = clamp(i.y, l.y + 5, l.y + l.h - 5); for (let n = 0; n < 12; n++) for (let i = 1; i < a.length; i++) { const d = hpx - (a[i].z - a[i - 1].z); if (d > 0) { a[i].z += d / 2; a[i - 1].z -= d / 2; } } const over = a.at(-1).z - (l.y + l.h - 5); if (over > 0) for (const i of a) i.z -= over; const under = l.y + 5 - a[0].z; if (under > 0) for (const i of a) i.z += under;
    this.later.push(() => { const x = this.x1; for (const i of a) { const z = Math.round(i.z) + ((i.w || 2) === 2 ? 0 : .5); this.line(x + 1, i.y, x + 5, z, i.col, 1, null, .55); this.line(x + 5, z, x + 13, z, i.col, i.w || 2, i.dash); this.text(i.text, x + 16, i.z, { rim: false, xb: this.base.w }); } });
  }
  /** One curve of one dwell, about three points per pixel, both ends always kept; the pen is lifted where an angle wraps. */
  path(g, z, vals, Y, off = 0) { const [a, b] = this.win, i0 = Math.max(0, lower(z.t, a) - 1), i1 = Math.min(z.n - 1, lower(z.t, b)), px = (this.X(z.t[i1]) - this.X(z.t[i0])) || 1, step = Math.max(1, Math.floor((i1 - i0) / px / 3)); for (let i = i0, last = NaN; ; i = Math.min(i1, i + step)) { const v = vals[i] + off, x = this.X(z.t[i]), y = Y(v); Math.abs(v - last) <= 180 ? g.lineTo(x, y) : g.moveTo(x, y); last = v; if (i >= i1) break; } }
  curve(g, seg, name, Y, col, lw) { const z = this.D.att.segmentSeries(this.sel.sat, seg.i); g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.lineCap = 'butt'; g.beginPath(); this.path(g, z, z[name], Y); g.stroke(); }
  /** Steps of a panel state value: fn(state) -> value; the riser is a real change and is drawn. */
  stepPath(g, steps, Y, fn) { const [a, b] = this.win; g.beginPath(); let on = false; for (const s of steps) { if (s.t1 < a || s.t0 > b) continue; const y = Math.round(Y(fn(s.p))) + .5; if (on) g.lineTo(this.X(s.t0), y); else g.moveTo(Math.max(this.x0, this.X(s.t0)), y); g.lineTo(Math.min(this.x1, this.X(s.t1)), y); on = true; } }

  timeTicks() {
    const [a, b] = this.win, pd = (this.x1 - this.x0) / (b - a) * DAY, want = this.small ? 52 : this.big ? 78 : 68, out = [], put = (t, s, big) => out.push({ t, x: Math.round(this.X(t)) + .5, s, big }); let year = null; const yr = t => { const y = new Date(t).getUTCFullYear(), n = y !== year; year = y; return n ? ` ${y}` : ''; };
    const hs = [1, 3, 6, 12].find(h => pd * h / 24 >= want); if (hs) { for (let t = Math.ceil(a / (hs * HOUR)) * hs * HOUR; t <= b; t += hs * HOUR) { const d = new Date(t), h = d.getUTCHours(); const hh = `${String(h).padStart(2, '0')}:00`; put(t, !h ? fmtDay(t) + yr(t) : out.length ? hh : `${fmtDay(t)} ${hh}`, !h); } return out; }
    const ds = [1, 2, 5, 10, 15].find(d => pd * d >= want); if (ds) { for (let t = Math.ceil(a / DAY) * DAY; t <= b; t += DAY) { const d = new Date(t).getUTCDate(); if ((d - 1) % ds || ds > 1 && new Date(t + ds * .5 * DAY).getUTCMonth() !== new Date(t).getUTCMonth()) continue; put(t, fmtDay(t) + yr(t), d === 1); } return out; }
    const ms = [1, 2, 3, 6].find(m => pd * 30.4 * m >= (this.small ? 34 : this.big ? 54 : 46)) || 12, d0 = new Date(a); for (let i = 0; ; i++) { const t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i, 1), m = new Date(t).getUTCMonth(); if (t > b) break; if (t < a || m % ms) continue; put(t, MONTHS[m] + yr(t), !m); } return out;
  }

  // ---------------------------------------------------------------- the picture
  draw() {
    const { g, w, h } = this.base; g.clearRect(0, 0, w, h); this.ink.g.clearRect(0, 0, w, h); this.later = []; this.ticks = this.timeTicks(); this.boxes = []; this.drawOver(); if (this.tableOn) { for (const f of this.later) f(); return; }
    this.drawMode(); this.drawWing(); this.drawChase(); this.drawEuler(); this.drawPhi(); this.drawTheta(); this.drawCurrent(); for (const f of this.later) f();
    for (const k of this.ticks) this.line(k.x, this.yAxis, k.x, this.yAxis + 3, COL.text3); this.text('UTC', this.small ? 6 : 21, this.yAxis + (this.big ? 11 : 10), { col: COL.text3, rim: false });
  }

  drawOver() {
    const l = this.L.over, m = this.D.meta, S = this.S, X = t => this.X0(t); if (!l.on) return this.lane('over', () => {}); const sm = this.big ? 11 : 10, foot = this.footPx = this.big ? 15 : 13, y1 = l.y + l.h - foot, y0 = l.y + 1, Y = v => y1 - (y1 - y0) * v / 40, frame = this.win.map(X), [fa, fb] = frame, cuts = w => frame.some(e => e > w[0] - 2 && e < w[1] + 2);
    // neighbours with the same status are one window with one name
    const low = []; for (const s of this.states) if (s.p.level) { const p = low.at(-1); if (p && p.level === s.p.level && p.t1 === s.t0) { p.t1 = s.t1; p.v = Math.min(p.v, s.p.phi_max); p.y = Math.min(p.y, Y(s.p.phi_max)); } else low.push({ level: s.p.level, t0: s.t0, t1: s.t1, v: s.p.phi_max, y: Y(s.p.phi_max) }); }
    this.lane('over', (_, g) => {
      g.fillStyle = COL.page; g.fillRect(this.x0, y1, this.x1 - this.x0, foot); const steps = () => { g.beginPath(); this.states.forEach((s, i) => { const y = Y(s.p.phi_max); i ? g.lineTo(X(s.t0), y) : g.moveTo(X(s.t0), y); g.lineTo(X(s.t1), y); }); };
      for (const [a, b, f] of [[this.x0, fa, .5], [fa, fb, 1], [fb, this.x1, .5]]) { if (b - a < .5) continue; g.save(); g.beginPath(); g.rect(a, y0 - 2, b - a, y1 - y0 + 2); g.clip(); steps(); g.strokeStyle = COL.text2; g.lineWidth = 1.25; g.globalAlpha = f; g.stroke(); g.lineTo(this.x1, y1); g.lineTo(this.x0, y1); g.closePath(); g.fillStyle = COL.text2; g.globalAlpha = .17 * f; g.fill(); g.restore(); }
      for (const s of this.states) if (s.p.level) { const xa = X(s.t0), xb = X(s.t1), y = Y(s.p.phi_max), c = COL[s.p.level]; g.fillStyle = WELL; g.fillRect(xa, y - 1, xb - xa, y1 - y + 1); g.fillStyle = c; g.globalAlpha = s.p.level === 'critical' ? .5 : .3; g.fillRect(xa, y, xb - xa, y1 - y); g.globalAlpha = 1; this.line(xa, y, xb, y, c, 2); }
      const ant = S.lowMargin.filter(w => !/headroom/.test(w.reason)); for (const w of ant) { g.fillStyle = COL[w.level]; const x = X(w.t0); g.fillRect(x - .5, y1 - 5, Math.max(2, X(w.t1) - x), 5); }
      // names, status first
      for (const w of low) { const xa = X(w.t0), xb = X(w.t1), y = w.y - y0 > sm + 3 ? w.y - sm * .5 - 3 : y1 - w.y > sm + 4 ? w.y + sm * .5 + 3 : y0 + sm * .5 + 1, bold = w.level === 'critical'; if (this.small && xb - xa < 20) continue; for (const q of [`${MARK[w.level]} ${w.level} ${num(w.v)}°`, `${MARK[w.level]} ${num(w.v)}°`, MARK[w.level]]) { const n = this.textW(q, sm, bold), c = [xa + 4, (xa + xb - n) / 2, xb - n - 4, ...(xb > this.x1 - 4 ? [this.x1 - n - 4] : []), ...frame.flatMap(e => [e + 7, e - n - 7])].filter(x => x >= xa + 1 && x + n <= xb - 1 || xb > this.x1 - 4 && x + n <= this.x1 - 3 && x + n > xa); if (c.some(x => !cuts([x, x + n]) && this.text(q, x, y, { col: COL.text, px: sm, bold, free: true, mark: COL[w.level] }))) break; } }
      const c = S.paperCycle, xa = X(c.t0), xb = X(c.t1); g.strokeStyle = COL.dwellA; g.lineWidth = 2; g.beginPath(); g.moveTo(xa + 1, y0 + 5); g.lineTo(xa + 1, y0 + 1); g.lineTo(xb - 1, y0 + 1); g.lineTo(xb - 1, y0 + 5); g.stroke();
      if (!this.small) { const yp = Y(S.panelStates[this.D.att.flightIndex(this.sel.sat, (c.t0 + c.t1) / 2)].phi_max), y = yp < y0 + 20 ? Math.max(yp, y0 + 1) + sm * .5 + 4 : y0 + sm * .5 + 4; if (y < y1 - sm * .5) name: for (const q of [SOURCE.paper, 'paper']) { const n = this.textW(q, sm), mid = (xa + xb) / 2; for (const x of [mid - n / 2, xa - n - 6, xb + 6]) if (!cuts([x, x + n]) && this.text(q, x, y, { col: COL.text, px: sm, free: true })) break name; } }
      if (ant.length && !this.small) { const lv = ant.some(w => w.level === 'critical') ? 'critical' : 'tight', q = `${MARK[lv]} antenna ${lv}`, n = this.textW(q, sm); for (const w of ant) { const x = X(w.t0) - 2; if ([x, x - n + 4].some(x => !cuts([x, x + n]) && !low.some(w => X(w.t0) < x + n && X(w.t1) > x) && this.text(q, x, y1 - 11, { col: COL.text, px: sm, free: true, mark: COL[lv] }))) break; } }
      for (const s of [...this.states].filter(s => !s.p.level).sort((p, q) => (q.t1 - q.t0) - (p.t1 - p.t0))) { const xa = X(s.t0), xb = X(s.t1), y = Y(s.p.phi_max), v = num(s.p.phi_max) + '°', n = this.textW(v, sm), yy = y - y0 > sm + 3 ? y - sm * .5 - 3 : y + sm * .5 + 3; for (const x of [xa + 4, xb - n - 5, ...frame.flatMap(e => [e + 7, e - n - 7])]) if (x > xa && x + n < xb - 2 && !cuts([x, x + n]) && this.text(v, x, yy, { col: x >= fa && x + n <= fb ? COL.text2 : COL.text3, px: sm, free: true })) break; }
      for (const s of this.states.slice(1)) { const x = Math.round(X(s.t0)) + .5; this.line(x, y1 - 3, x, y1 + 3, COL.text); }
    });
    this.boxes = []; const first = new Date(m.t0); for (let i = 1; ; i++) { const t = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1); if (t >= m.t1) break; const x = Math.round(X(t)) + .5, k = new Date(t), q = MONTHS[k.getUTCMonth()]; this.line(x, y1, x, y1 + 3, COL.text3); this.text(i === 1 || !k.getUTCMonth() ? `${q} ${k.getUTCFullYear()}` : q, x + 3, y1 + foot / 2 + 1, { col: COL.text3, px: sm - .5, free: true, rim: false }); }
    this.later.push(() => { this.text('40°', this.x0 - 6, y0 + 5, { align: 'right', col: COL.text3, rim: false }); this.text('0', this.x0 - 6, y1 - 3, { align: 'right', col: COL.text3, rim: false }); });
    // the time window
    this.later.push(() => { const g = this.base.g, xa = X(this.win[0]), xb = X(this.win[1]); g.strokeStyle = COL.text; g.lineWidth = 1; g.strokeRect(Math.round(xa) + .5, l.y + .5, Math.max(3, Math.round(xb - xa) - 1), l.h - foot - 1); g.fillStyle = COL.text; for (const x of [xa, xb]) { g.beginPath(); g.roundRect(x - 2, l.y + (l.h - foot) / 2 - 7, 4, 14, 2); g.fill(); } });
  }

  drawMode() {
    const top = this.big ? 14 : 12, W = this.wide, c = this.S.paperCycle, inPaper = s => s.t0 >= c.t0 && s.t0 < c.t1, tone = s => mix(WELL, segColor(s), inPaper(s) ? .62 : .17); this.lane('mode', (l, g) => {
      const yb = l.y + top, hb = l.h - top, sm = this.fs - .75; g.fillStyle = COL.page; g.fillRect(this.x0, l.y, this.x1 - this.x0, top);
      for (const s of this.segs) {
        const xa = Math.max(this.x0 - 2, this.X(s.t0)), xb = Math.min(this.x1 + 2, this.X(s.t1)), gap = W > 8 ? 1 : 0, w = Math.max(.6, xb - xa - gap); g.fillStyle = tone(s); g.fillRect(xa, yb, w, hb);
        if (inPaper(s)) { g.fillStyle = segColor(s); g.fillRect(xa, yb, w, 2); } else if (w > 5) { g.strokeStyle = segColor(s); g.lineWidth = 1; g.globalAlpha = .8; g.strokeRect(Math.round(xa) + .5, yb + .5, Math.max(1, Math.round(w) - 1), hb - 1); g.globalAlpha = 1; } else { g.fillStyle = segColor(s); g.globalAlpha = .55; g.fillRect(xa, yb, w, hb); g.globalAlpha = 1; }
      }
      for (const s of this.segs) {      // names on a patch of the block colour: the clock line passes behind them
        const xa = Math.max(this.x0, this.X(s.t0)), xb = Math.min(this.x1, this.X(s.t1)), n = this.D.att.label(s); if (W < (this.small ? 11 : 24) && !s.mode) continue; const px = this.fs + .5, ym = yb + 1 + hb / 2;
        for (const q of s.mode ? [`${n} payload mode`, `${n} payload`, n] : xb - xa > 118 ? [`${n}  ${span(s.t1 - s.t0)}`, n] : [n]) { const tw = this.textW(q, px, true); if (tw + 6 > xb - xa) continue; this.text(q, (xa + xb) / 2, ym, { align: 'center', col: COL.text, bold: true, px, rim: false, bg: tone(s) }); break; }
      }
      this.sw.forEach((s, i) => { const x = this.X(s.t), hh = Math.max(1.5, (top - 1) * s.angle / 180), room = (this.sw[i + 1] ? this.X(this.sw[i + 1].t) : this.x1) - x - 6; g.fillStyle = BAR; g.fillRect(x - .75, yb - hh, 1.5, hh); for (const q of W > 28 || room > 60 ? [`${num(s.angle, 0)}° turn`, `${num(s.angle, 0)}°`] : []) if (this.textW(q, sm) < room - (q.length > 5 ? 30 : 0)) { this.text(q, x + 4, yb - top / 2 + .5, { px: sm, col: COL.text2, rim: false }); break; } });
    });
    const l = this.L.mode; if (l.on && !this.small) this.later.push(() => { const g = this.base.g, x = this.x1 + 6, a = this.fs + 1.5, yy = l.y + l.h / 2 - a + 1; for (const [i, t] of [[0, SOURCE.paper], [1, 'our recon-']]) { const y = yy + i * a; g.fillStyle = mix(WELL, COL.dwellA, i ? .17 : .62); g.fillRect(x, y - 4, 9, 8); if (i) { g.strokeStyle = COL.dwellA; g.globalAlpha = .8; g.lineWidth = 1; g.strokeRect(x + .5, y - 3.5, 8, 7); g.globalAlpha = 1; } this.text(t, x + 14, y, { rim: false }); } this.text('struction', x + 14, yy + 2 * a, { rim: false }); });
  }

  /** The panel state measured in flight, block by block: when the wings moved, a small figure of both wings in the model pose, and the angle between them. */
  drawWing() {
    const G = this.D.geometry['dro_' + this.sel.sat.toLowerCase()], c = this.S.paperCycle; this.lane('wing', (l, g) => {
      for (const s of this.states) {
        if (s.t1 <= this.win[0] || s.t0 >= this.win[1]) continue; const xa = Math.max(this.x0, this.X(s.t0)), xb = Math.min(this.x1, this.X(s.t1)), w = xb - xa, y = l.y + l.h / 2, p = s.p, moved = s.t0 > this.win[0]; if (p.level) { g.fillStyle = COL[p.level]; g.globalAlpha = .1; g.fillRect(xa, l.y, w, l.h); g.globalAlpha = 1; }
        // a thin step line: the splay on a scale of 0 to 90 deg
        const ys = l.y + l.h - 2 - (l.h - 5) * p.splay_deg / 90; g.fillStyle = BAR; g.globalAlpha = .08; g.fillRect(xa, ys, w, l.y + l.h - ys); g.globalAlpha = .55; g.fillRect(xa, ys - .5, w, 1); g.globalAlpha = 1;
        if (moved) { const x = Math.round(xa) + .5; this.line(x, l.y, x, l.y + l.h, FLAG, 1.5); g.fillStyle = FLAG; g.beginPath(); g.moveTo(x, l.y); g.lineTo(x + 7, l.y + 4); g.lineTo(x, l.y + 8); g.fill(); }
        const k = l.h * .5, iw = 1.9 * k, d = `${num(p.splay_deg, 0)}°`, day = fmtDay(p.t, this.win[1] - this.win[0] > 200 * DAY || !moved), plan = this.plan && Math.min(s.t1, c.t1, this.win[1]) - Math.max(s.t0, c.t0, this.win[0]) > .6 * (Math.min(s.t1, this.win[1]) - Math.max(s.t0, this.win[0])), full = moved ? [`panels moved, new state ${day}: ${d} apart`, `panels moved ${day}: ${d}`, `new state ${day}: ${d}`, `moved ${day}`, d] : [`measured ${day}: wings ${d} apart`, `state of ${day}: ${d}`, day, d];
        if (plan) full.unshift(...full.slice(0, 1).map(q => `${q}, the plan assumes ${num(this.S.paperPanel.splay_deg, 0)}°`)); let x = xa + (moved ? 11 : 6); const icon = w > iw + 16; if (icon) { this.figure(this.ink.g, G, G.states[p.wing], x + iw / 2, y, k, p.level ? COL[p.level] : COL.text); x += iw + 7; }
        for (const q of full) if (x + this.textW(q) < xb - 5) { this.text(q, x, y, { col: moved ? COL.text : COL.text2, bg: PLATE }); break; }
      }
    }); const l = this.L.wing; if (l.on && !l.off && !this.small) this.later.push(() => this.text('model', this.x1 + 6, l.y + l.h / 2, { rim: false }));
  }
  /** Spacecraft from its +X side: Y to the right, Z up; wings from the root along their span in the pose of a state. */
  figure(g, G, state, x, y, k, col) {
    const b = G.bus.size, u = k / 2.25; g.fillStyle = '#0b0f13'; g.beginPath(); g.roundRect(x - .98 * k - 3, y - k - 1, 1.96 * k + 6, 2 * k + 2, 3); g.fill(); g.lineCap = 'round'; g.strokeStyle = COL.text3; g.lineWidth = 1; g.setLineDash([1.5, 2]); g.beginPath(); g.moveTo(x - 2.1 * u, y); g.lineTo(x + 2.1 * u, y); g.stroke(); g.setLineDash([]);
    g.strokeStyle = col; g.lineWidth = 2; for (const q of ['pY', 'mY']) { const s = state.wing_span[q], r = q === 'pY' ? .47 : -.47; g.beginPath(); g.moveTo(x + r * u, y); g.lineTo(x + (r + 1.75 * s[1]) * u, y - 1.75 * s[2] * u); g.stroke(); } g.fillStyle = '#d9a04a'; g.fillRect(x - b[1] / 2 * u, y - b[2] / 2 * u, b[1] * u, b[2] * u); g.lineCap = 'butt';
  }
  /** One dwell on the pointing lane (cached): antenna axis (its middle between 0 and 360 deg), the Earth on the same turn, the reach at the latitude of the Earth.  So no band wraps. */
  chase(k) {
    const c = this.cache['chase' + this.sel.sat] ||= []; if (c[k]) return c[k]; const z = this.D.att.segmentSeries(this.sel.sat, k), c72 = Math.cos(this.D.meta.theta_max * D2R), A = unwrap(z.lonAntenna), E = new Float32Array(z.n), up = new Float32Array(z.n), dn = new Float32Array(z.n); let mid = 0; for (const v of A) mid += v / z.n; const o = -360 * Math.floor(mid / 360);
    for (let i = 0; i < z.n; i++) { A[i] += o; E[i] = A[i] + wrap180(z.lonEarth[i] - z.lonAntenna[i]); const p = z.latAntenna[i] * D2R, q = z.latEarth[i] * D2R, r = Math.acos(clamp((c72 - Math.sin(p) * Math.sin(q)) / (Math.cos(p) * Math.cos(q)), -1, 1)) * R2D; up[i] = A[i] + r; dn[i] = A[i] - r; } return c[k] = { z, A, E, up, dn, mid: mid + o };
  }
  /** Is a text of this lane clear of some curves?  curves: x -> y */
  clear(xa, xb, y, curves, gap) { for (let x = xa; x <= xb + 5; x += 5) for (const f of curves) if (Math.abs(f(Math.min(x, xb)) - y) < gap) return false; return true; }
  drawChase() {
    const Y = v => this.yOf('chase', v), W = this.wide, BAND = '#9aa4ae'; this.grid('chase', this.L.chase.h > 88 ? [0, 90, 180, 270, 360] : [0, 180, 360], v => v + '°');
    this.lane('chase', (l, g) => {
      for (const v of [0, 90, 180, 270, 360]) this.line(this.x0, Math.round(Y(v)) + .5, this.x1, Math.round(Y(v)) + .5, GRID);
      for (const s of this.segs) {
        const { z, up, dn } = this.chase(s.i); g.beginPath(); this.path(g, z, up, Y); g.lineTo(this.X(z.t[z.n - 1]), Y(dn[z.n - 1])); for (let i = z.n - 1, st = Math.max(1, Math.floor(z.n / 60)); i > 0; i = Math.max(0, i - st)) g.lineTo(this.X(z.t[i]), Y(dn[i])); g.lineTo(this.X(z.t[0]), Y(dn[0])); g.closePath(); g.fillStyle = BAND; g.globalAlpha = .13; g.fill();
        g.globalAlpha = .5; g.strokeStyle = BAND; g.lineWidth = 1; if (W > 8) for (const q of [up, dn]) { g.beginPath(); this.path(g, z, q, Y); g.stroke(); } g.globalAlpha = 1;
      }
      const ys = Math.round(Y(180)) + .5; this.line(this.x0, ys, this.x1, ys, COL.sun, 5, null, .3); for (const s of this.segs) this.curve(g, s, 'lonNormal', Y, COL.normal, 1.25);
      if (W > 30) g.setLineDash([7, 4]); for (const s of this.segs) { const { z, A } = this.chase(s.i); g.strokeStyle = AXIS; g.lineWidth = 1.5; g.globalAlpha = W > 30 ? 1 : .8; g.beginPath(); this.path(g, z, A, Y); g.stroke(); } g.setLineDash([]); g.globalAlpha = 1;
      for (const [c, lw] of [[WELL, 4.5], [COL.earth, 2.25]]) for (const s of this.segs) { const { z, E } = this.chase(s.i); g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); this.path(g, z, E, Y); g.stroke(); }
      // names: which end of the antenna axis, and once what the band is
      if (W < 60) return; const px = this.fs, sun = () => ys, list = this.segs.map(s => ({ s, xa: Math.max(this.x0, this.X(s.t0)), xb: Math.min(this.x1, this.X(s.t1)) })).filter(q => q.xb - q.xa > 40).sort((p, q) => q.xb - q.xa - (p.xb - p.xa)); let reach = false;
      for (const { s, xa, xb } of list) {
        const c = this.chase(s.i), f = arr => x => Y(arr[clamp(lower(c.z.t, this.T(x)), 0, c.z.n - 1)]), E = f(c.E), A = f(c.A), up = f(c.up), dn = f(c.dn), n = s.antenna === 1 ? '+Z' : '−Z', free = (q, side, near, gap) => { const w = this.textW(q); for (const k of [.03, .5, .97, .25, .75]) { const x = xa + 7 + k * (xb - xa - 14 - w); if (x < xa + 4) return true; const y = near(x + w / 2) + side * (px * .5 + 5); if (y > l.y + px * .5 && y < l.y + l.h - px * .5 && this.clear(x, x + w, y, gap, px * .5 + 2.5) && this.text(q, x, y, { free: true, col: q[0] === 'a' ? '#b4bcc5' : COL.text })) return true; } return false; };
        for (const q of xb - xa > 200 ? [`${n} antenna axis`, n] : [n]) if (free(q, -1, A, [E, sun, A]) || free(q, 1, A, [E, sun, A])) break; if (!reach && xb - xa > 170) reach = free('antenna reach ±72°', 1, dn, [E, sun, dn]) || free('antenna reach ±72°', -1, up, [E, sun, up]);
      }
    });
    if (!this.L.chase.on) return; const s = this.segs.at(-1), i = s && clamp(lower(this.chase(s.i).z.t, this.win[1]) - 1, 0, 1e9); if (s) { const q = this.chase(s.i); this.ends('chase', [{ y: Y(q.E[i]), text: 'Earth', col: COL.earth }, { y: Y(q.A[i]), text: this.small ? 'ant.' : 'antenna', col: AXIS, w: 1.5, dash: [4, 2] }, { y: Y(180), text: this.small ? 'Sun' : 'n on Sun', col: COL.sun, w: 2.5 }]); }
  }
  drawEuler() {
    const Y = v => this.yOf('euler', v), names = [['sz', COL.sz], ['sy', COL.sy], ['sx', COL.sx]]; this.grid('euler', this.L.euler.h > 70 ? [-180, -90, 0, 90, 180] : [-180, 0, 180], v => num(v, 0) + '°');
    this.lane('euler', (l, g) => { for (const [n, col] of names) for (const s of this.segs) { const z = this.D.att.segmentSeries(this.sel.sat, s.i); g.strokeStyle = col; g.lineWidth = this.wide > 22 ? 2 : 1.75; g.beginPath(); if (!s.mode) { const y = Y(s.sigma[names.findIndex(q => q[0] === n)]), gap = this.wide > 8 ? .8 : 0; g.moveTo(Math.max(this.x0, this.X(s.t0) + gap), y); g.lineTo(Math.min(this.x1, this.X(s.t1) - gap), y); } else { this.path(g, z, z[n], Y); } g.stroke(); } });
    const s = this.segs.at(-1); if (this.L.euler.on && s) { const e = s.mode ? null : s.sigma, z = this.D.att.segmentSeries(this.sel.sat, s.i); this.ends('euler', names.map(([n, col], i) => ({ y: Y(e ? e[i] : z[n][z.n - 1]), text: n, col }))); }
  }

  /** Room above the power limit: plain while there is current to spare, hatched in the status colour when tight or critical. */
  ceiling(l, g, Y, fn, say) {
    const [a, b] = this.win, c = this.S.paperCycle; for (const s of this.states) {
      if (s.t1 <= a || s.t0 >= b) continue; const xa = Math.max(this.x0, this.X(s.t0)), xb = Math.min(this.x1, this.X(s.t1)), y = Y(fn(s.p)), lv = s.p.level; if (!lv) { g.fillStyle = COL.card; g.fillRect(xa, l.y, xb - xa, y - l.y); continue; }
      g.fillStyle = COL[lv]; g.globalAlpha = .1; g.fillRect(xa, l.y, xb - xa, y - l.y); g.globalAlpha = .36; g.fillStyle = this.hatch(COL[lv], 6, 1); g.fillRect(xa, l.y, xb - xa, y - l.y); g.globalAlpha = 1; const h = y - l.y; if (h < 13) continue;
      const flight = this.plan && Math.min(s.t1, c.t1, b) - Math.max(s.t0, c.t0, a) > .5 * (Math.min(s.t1, b) - Math.max(s.t0, a)); for (const q of say(s.p, lv, flight)) if (this.textW(q) + 14 <= xb - xa && this.text(q, xa + 8, l.y + Math.min(h / 2, this.fs + 6), { col: COL.text, mark: COL[lv], bg: PLATE, free: true })) break;
    }
  }
  /** Smallest margin of each dwell: a thin gauge from the curve to the limit at that moment, with the angle left.  The number always stands inside its own dwell, on the side where there is room;
   *  where it does not fit it is left out.  Two exceptions, on a plate: the lowest one of the window and the payload mode.  While the current itself is short only the lowest dwell carries the mark. */
  gauges(key, l, g) {
    const Y = v => this.yOf(key, v), W = this.wide, px = this.fs, phi = key === 'phi', M = phi ? ['mPhi', 'tPhi', 'phiPeak'] : ['mTheta', 'tTheta', 'thetaPeak'], [a, b] = this.win, D = this.D, sat = this.sel.sat;
    const seen = s => (Math.min(b, s.t1) - Math.max(a, s.t0)) / (s.t1 - s.t0), items = this.segs.filter(s => s[M[1]] >= a && s[M[1]] <= b && !(s.mode && s[M[2]] < 1) && (seen(s) > .4 || this.segs.length < 3)).map(s => { const xa = Math.max(this.x0, this.X(s.t0)), xb = Math.min(this.x1, this.X(s.t1)), t = s[M[1]], p = D.att.panelOf(sat, s); return { s, p, xa, xb, m: s[M[0]], v: s[M[2]], right: t - s.t0 <= s.t1 - t, x: clamp(this.X(t), xa + 2.5, Math.max(xa + 2.5, xb - 2.5)), low: phi ? powerStatus(s, p) : levelOf(s[M[0]]), short: phi && s.panel >= 0 && !!p.level }; }).sort((p, q) => p.m - q.m); if (!items.length) return;
    const best = new Set([items[0]]); if (phi) for (const st of this.states) if (st.p.level) { const i = items.find(i => i.short && i.p === st.p); if (i) best.add(i); }
    const show = items.filter(i => best.has(i) || W >= 26 || i.s.mode && W > 8); for (const i of show) {
      if (i.short && !best.has(i)) i.low = null; i.y0 = Y(i.v); i.y1 = Y(i.v + i.m); const c = i.low ? COL[i.low] : BAR, full = W > 60 || best.has(i); if (full) { this.line(i.x, i.y0 - 2, i.x, i.y1 + 1, c, 1, null, i.low ? .95 : .6); this.line(i.x - 3, i.y1 + 1, i.x + 3, i.y1 + 1, c, 1, null, i.low ? .95 : .6); this.boxes.push([i.x - 1, i.y1, i.x + 1, i.y0]); } g.fillStyle = c; g.beginPath(); g.arc(i.x, i.y0, full ? 2.4 : 1.6, 0, 7); g.fill();
    }
    const said = (this.said ||= {})[key] = [];      // what was written where: for the checks
    for (const i of [...show].sort((p, q) => q.s.mode - p.s.mode)) {
      const v = num(i.m) + '°', mk = i.low ? MARK[i.low] + ' ' : '', first = i === items[0], q = first && W < 60 ? `${mk}lowest ${v}` : W > 60 ? `${mk}${v} left` : mk + v, z = D.att.segmentSeries(sat, i.s.i), cy = x => Y(z[key][clamp(lower(z.t, this.T(x)), 0, z.n - 1)]), o = { col: best.has(i) || i.low || i.s.mode ? COL.text : COL.text2, mark: i.low && COL[i.low], free: true }, inside = y => y > l.y + px * .5 + (phi ? 0 : this.strip) && y < l.y + l.h - px * .5;
      const put = (q, dx) => { const w = this.textW(q), x = i.right ? i.x + dx : i.x - dx - w; if (x < i.xa + 2 || x + w > i.xb - 2) return false; let hi = 1e9, lo = -1e9; for (let u = x; u <= x + w; u += 6) { const y = cy(u); hi = Math.min(hi, y); lo = Math.max(lo, y); } return [hi - px * .5 - 4, lo + px * .5 + 4].some((y, k) => inside(y) && (k || y > i.y1 + px * .5 + 2) && this.text(q, x, y, o) && said.push({ q, x0: x, x1: x + w, seg: i.s.i, xa: i.xa, xb: i.xb, m: i.m })); };
      if ([6, 14, 28, 46].some(d => put(q, d)) || q.endsWith('left') && [6, 14].some(d => put(mk + v, d)) || !best.has(i) && !i.s.mode) continue;
      // on a plate, beside the dwell
      const t = i.s.mode ? `γₚ ${v} left` : q, w = this.textW(t), y = (i.y0 + i.y1) / 2; plate: for (const x of i.s.mode ? [i.xb + 8, i.xa - 8 - w] : i.right ? [i.x + 8, i.x - 8 - w] : [i.x - 8 - w, i.x + 8]) for (const k of [y, i.y1 - px, i.y0 + px, i.y1 + px, i.y0 - px]) if (inside(k) && Math.abs(k - i.y1) > px * .5 + 2 && this.text(t, x, k, { ...o, bg: PLATE })) break plate;
    }
  }
  /** Names of the two limits where the plan and the flight table differ (DRO-B paper cycle). */
  planNames(l, g, Y, fn, say) {
    if (!this.plan) return; const c = this.S.paperCycle, xa = Math.max(this.x0, this.X(c.t0)), xb = Math.min(this.x1, this.X(c.t1)); if (xb - xa < 150) return; this.text(say(this.S.paperPanel), xb - 8, Y(fn(this.S.paperPanel)) + this.fs * .5 + 4, { align: 'right', col: COL.text, free: true, bg: PLATE });
  }
  dots(key, g) {
    if (!this.paper) return; const c = this.S.paperCycle, d = this.S.digitised, P = d.payload[key], a = P.t_days[0], b = P.t_days.at(-1), Y = v => this.yOf(key, v); g.lineWidth = 1.1; let last = -9, gap = 7; for (const [q, inside] of [[d.sqp[key], false], [P, true]]) q.t_days.forEach((t, i) => { if (!inside && t > a - .1 && t < b) return; const x = this.X(c.t0 + t * DAY); if (x < this.x0 || x > this.x1 || Math.abs(x - last) < gap) return; last = x; g.beginPath(); g.arc(x, Y(q.v[i]), 2.3, 0, 7); g.fillStyle = WELL; g.fill(); g.strokeStyle = COL.text; g.stroke(); });
  }

  drawPhi() {
    const Y = v => this.yOf('phi', v), V = [0, 5, 10, 20, 30]; this.grid('phi', V, v => v + '°'); this.lane('phi', (l, g) => {
      this.ceiling(l, g, Y, p => p.phi_max, (p, lv, fl) => [...(fl ? [`${MARK[lv]} ${lv}: the panels measured in flight allow only ${num(p.phi_max)}°`, `${MARK[lv]} ${lv}: measured panels, ${num(p.phi_max)}°`] : [`${MARK[lv]} ${lv}: limit ${num(p.phi_max)}°, ${num(p.headroom_A, 2)} A spare at best`]), `${MARK[lv]} ${lv}: ${num(p.phi_max)}°`, `${MARK[lv]} ${lv}`, MARK[lv]]); this.hairs(V, Y);
      for (const s of this.segs) { const z = this.D.att.segmentSeries(this.sel.sat, s.i), top = Y(z.phiMax[0]); g.beginPath(); this.path(g, z, z.phi, Y); g.lineTo(this.X(z.t[z.n - 1]), top); g.lineTo(this.X(z.t[0]), top); g.closePath(); g.fillStyle = COL.sunLine; g.globalAlpha = s.panel < 0 ? .05 : .11; g.fill(); g.globalAlpha = 1; }
      this.limits(l, g, Y, p => p.phi_max); for (const s of this.segs) this.curve(g, s, 'phi', Y, COL.sunLine, this.wide > 20 ? 2 : 1.25); this.gauges('phi', l, g); this.planNames(l, g, Y, p => p.phi_max, p => `limit assumed in the plan ${num(p.phi_max)}°`); this.dots('phi', g);
    });
    const p = this.at.p; if (this.L.phi.on) this.ends('phi', [{ y: Y(p.phi_max), text: this.small ? `${num(p.phi_max, 0)}°` : `max ${num(p.phi_max)}°`, col: COL.critical, w: 1, dash: [3, 2] }]);
  }
  /** Clip to the axis range of a lane, so that a wrapped band shows once. */
  within(g, key, lo, hi) { const y0 = this.yOf(key, hi) - 1, y1 = this.yOf(key, lo) + 1; g.beginPath(); g.rect(this.x0, y0, this.x1 - this.x0, y1 - y0); g.clip(); }
  hairs(vals, Y) { for (const v of vals) this.line(this.x0, Math.round(Y(v)) + .5, this.x1, Math.round(Y(v)) + .5, '#232b34'); }
  /** Limit lines: dashed for the limit of the plan; solid and thin where the flight table says something else (DRO-B paper cycle). */
  limits(l, g, Y, fn) {
    g.strokeStyle = COL.critical; g.globalAlpha = .75; g.lineWidth = 1; g.setLineDash([5, 3]); this.stepPath(g, this.steps, Y, fn); g.stroke(); g.setLineDash([]); if (this.plan) { const c = this.S.paperCycle, f = this.states.filter(s => s.t1 > c.t0 && s.t0 < c.t1).map(s => ({ p: s.p, t0: Math.max(s.t0, c.t0), t1: Math.min(s.t1, c.t1) })); g.globalAlpha = 1; this.stepPath(g, f, Y, fn); g.stroke(); } g.globalAlpha = 1;
  }

  drawTheta() {
    const Y = v => this.yOf('theta', v), q = this.strip; this.grid('theta', this.L.theta.h > 60 ? [0, 30, 60] : [0, 40], v => v + '°'); this.lane('theta', (l, g) => {
      for (const s of this.segs) { const xa = Math.max(this.x0, this.X(s.t0)), xb = Math.min(this.x1, this.X(s.t1)), w = Math.max(.5, xb - xa - (this.wide > 8 ? 1 : 0)); if (s.antenna === 1) { g.fillStyle = COL.earth; g.globalAlpha = .34; g.fillRect(xa, l.y, w, q - 1); g.globalAlpha = 1; } else { g.fillStyle = COL.card; g.fillRect(xa, l.y, w, q - 1); if (w > 4) { g.strokeStyle = COL.earth; g.globalAlpha = .45; g.lineWidth = 1; g.strokeRect(xa + .5, l.y + .5, w - 1, q - 2); g.globalAlpha = 1; } } if (w > 26 && this.wide > 26) this.text(s.antenna === 1 ? '+Z' : '−Z', xa + w / 2, l.y + (q - 1) / 2 + .5, { align: 'center', px: Math.min(this.fs - .5, q - 1), col: COL.text, rimCol: s.antenna === 1 ? mix(WELL, COL.earth, .34) : COL.card }); }
      const yl = Y(this.D.meta.theta_max); for (const lv of ['tight', 'critical']) for (const w of this.S.lowMarginByConstraint) { if (w.constraint !== 'TT&C angle' || w.level !== lv || w.t1 < this.win[0] || w.t0 > this.win[1]) continue; const x = this.X(w.t0), ww = Math.max(3, this.X(w.t1) - x); g.fillStyle = COL[lv]; g.globalAlpha = .16; g.fillRect(x, yl, ww, l.y + l.h - yl); g.globalAlpha = .5; g.fillStyle = this.hatch(COL[lv], 6, 1); g.fillRect(x, yl, ww, l.y + l.h - yl); g.globalAlpha = 1; }
      for (const s of this.segs) { const z = this.D.att.segmentSeries(this.sel.sat, s.i); g.beginPath(); this.path(g, z, z.theta, Y); g.lineTo(this.X(z.t[z.n - 1]), yl); g.lineTo(this.X(z.t[0]), yl); g.closePath(); g.fillStyle = COL.earth; g.globalAlpha = .07; g.fill(); g.globalAlpha = 1; }
      this.line(this.x0, Math.round(yl) + .5, this.x1, Math.round(yl) + .5, COL.critical, 1, [5, 3], .75); for (const s of this.segs) this.curve(g, s, 'theta', Y, COL.earth, this.wide > 20 ? 2 : 1.25); this.gauges('theta', l, g); this.dots('theta', g);
    });
    if (this.L.theta.on) this.ends('theta', [{ y: Y(72), text: this.small ? '72°' : 'max 72°', col: COL.critical, w: 1, dash: [3, 2] }]);
  }

  drawCurrent() {
    const S = this.S, Y = v => this.yOf('I', v), c = S.paperCycle, ticks = S.Imin === 13 ? [13, 13.5, 15] : [8, 8.5, 9.5], ym = Y(S.Imin), measured = this.plan && this.segs.filter(s => s.panel < 0); this.grid('I', ticks, v => v + (this.small ? '' : ' A')); this.lane('I', (l, g) => {
      this.hairs(ticks, Y);
      // the spare current: between the need and the curve, in the status colour while it is short
      for (const s of this.segs) { const z = this.D.att.segmentSeries(this.sel.sat, s.i), lv = s.panel < 0 ? null : this.S.panelStates[s.panel].level; g.beginPath(); this.path(g, z, z.I, Y); g.lineTo(this.X(z.t[z.n - 1]), ym); g.lineTo(this.X(z.t[0]), ym); g.closePath(); g.fillStyle = lv ? COL[lv] : COL.sunLine; g.globalAlpha = lv ? .42 : .1; g.fill(); g.globalAlpha = 1; }
      g.strokeStyle = COL.text3; g.lineWidth = 1; this.stepPath(g, this.steps, Y, p => p.eta); g.stroke();
      // DRO-B, paper cycle: the same attitudes with the panels measured in those days
      if (measured) for (const s of measured) { const z = this.D.att.segmentSeries(this.sel.sat, s.i); g.beginPath(); this.path(g, z, z.flightI, Y); g.lineTo(this.X(z.t[z.n - 1]), ym); g.lineTo(this.X(z.t[0]), ym); g.closePath(); g.fillStyle = COL.critical; g.globalAlpha = .3; g.fill(); g.globalAlpha = 1; this.curve(g, s, 'flightI', Y, COL.critical, 1.5); }
      this.line(this.x0, Math.round(ym) + .5, this.x1, Math.round(ym) + .5, COL.critical, 1, [5, 3], .85); for (const s of this.segs) this.curve(g, s, 'I', Y, COL.sunLine, this.wide > 20 ? 1.75 : 1.25);
      const ecl = S.eclipses.filter(e => e.t1 > this.win[0] && e.t0 < this.win[1]); for (const e of ecl) { const x = this.X((e.t0 + e.t1) / 2); this.boxes.push([x - 5, l.y, x + 5, l.y + l.h]); }
      const say = (list, xa, xb, y, lv) => { for (const q of list) if (this.textW(q) + 14 <= xb - xa && this.text(q, xa + 8, y, { col: COL.text, mark: COL[lv], bg: PLATE, free: true })) return; }, f = c.with_flight_state?.full_flight_state;
      if (measured?.length && f) say([`▲ with the panels measured in flight: below the need in ${f.failing} of ${f.samples} hours, least ${num(f.I_min_A, 1)} A`, `▲ measured panels: below the need in ${f.failing} of ${f.samples} h`, '▲ measured panels: below the need'], Math.max(this.x0, this.X(c.t0)), Math.min(this.x1, this.X(c.t1)), (Y(S.paperPanel.eta) + ym) / 2 + 1, 'critical');
      for (const s of this.states) { const lv = s.p.level; if (!lv || s.t1 <= this.win[0] || s.t0 >= this.win[1]) continue; const a = this.plan && s.t0 < c.t1 && s.t1 > c.t0 ? s.t0 < c.t0 ? [s.t0, c.t0] : [c.t1, s.t1] : [s.t0, s.t1], y = Math.max(l.y + this.fs * .5 + 3, Math.min(l.y + l.h * .4, Y(s.p.eta) - this.fs * .5 - 5)); say([`${MARK[lv]} ${num(s.p.headroom_A, 2)} A spare at best, ${num(s.p.headroom_pct)} % of the need`, `${MARK[lv]} ${num(s.p.headroom_A, 2)} A spare`, `${MARK[lv]} ${num(s.p.headroom_A, 2)} A`, MARK[lv]], Math.max(this.x0, this.X(a[0])), Math.min(this.x1, this.X(a[1])), y, lv); }
      for (const e of ecl) { const x = this.X((e.t0 + e.t1) / 2), y = l.y + l.h - 6; this.line(x, l.y, x, l.y + l.h, COL.sky, 3); this.line(x, l.y, x, l.y + l.h, COL.text2, 1); g.beginPath(); g.arc(x, y, 4, 0, 7); g.fillStyle = COL.sky; g.fill(); g.strokeStyle = COL.text2; g.lineWidth = 1.25; g.stroke(); const o = { free: true, bg: PLATE, px: this.fs - .75, col: COL.text }; this.text('eclipse', x + 12, y, o) || this.text('eclipse', x - 12, y, { ...o, align: 'right' }) || this.text('eclipse', x + 12, l.y + 8, o); } this.dots('I', g);
    });
    const p = this.at.p; if (this.L.I.on) this.ends('I', [{ y: Y(p.eta), text: this.small ? num(p.eta) : `η ${num(p.eta, 2)}`, col: COL.text3, w: 1 }, { y: ym, text: this.small ? 'need' : `need ${S.Imin} A`, col: COL.critical, w: 1, dash: [3, 2] }]);
  }

  // ---------------------------------------------------------------- clock line, crosshair, values
  values(st) {
    const set = (k, s) => { const v = this.L[k].val; if (v._s !== s) v.textContent = v._s = s; }, D = this.D, lim = 'limit: ' + (st.flightDiffers ? SOURCE.paper : SOURCE.flight), sub = this.L.phi.sub; if (sub.textContent !== lim) sub.textContent = lim; set('over', this.small ? `${num(st.flight.phi_max)}°` : `${num(st.flight.phi_max)}°, ${fmtDay(st.flight.t, true)}`); set('wing', this.small ? `${num(st.flight.splay_deg, 0)}°` : `${num(st.flight.splay_deg, 0)}° apart`); set('mode', this.small ? st.label : `${st.label} ${st.mode === 'payload' ? 'payload' : 'safety'} mode`); set('chase', this.small ? `${num(st.lonEarth, 0)}°` : `Earth ${num(st.lonEarth, 0)}°, ${st.antennaName} ${num(st.lonAntenna, 0)}°`);
    const e = this.L.euler.val, s = st.sigma.map(v => num(v, 0)).join(); if (e._s !== s) { e._s = s; if (!e.firstChild) for (const c of ['sz', 'sy', 'sx']) e.append(el('span.eu', { style: `--c:var(--${c})` })); st.sigma.forEach((v, i) => { e.children[i].textContent = num(v, 0); }); }
    set('phi', this.small ? `${num(st.phi)}°` : `${num(st.phi)}° of ${num(st.phiMax)}°`); set('theta', this.small ? `${num(st.theta)}°` : `${num(st.theta)}° of 72°, ${st.antennaName}`); set('I', this.small ? num(st.I, 2) : `${num(st.I, 2)} A, need ${st.Imin}`);
  }
  marks(g, st, x, r) {
    const dot = (key, v, c) => { const l = this.L[key]; if (!l.on || l.off) return; const y = this.yOf(key, v); g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = c; g.fill(); g.strokeStyle = WELL; g.lineWidth = 1.5; g.stroke(); };
    const L = this.lonOf(st); dot('chase', L.normal, COL.sun); dot('chase', L.antenna, AXIS); dot('chase', L.earth, COL.earth); st.sigma.forEach((v, i) => dot('euler', v, COL[['sz', 'sy', 'sx'][i]])); dot('phi', st.phi, COL.sunLine); dot('theta', st.theta, COL.earth); dot('I', st.I, COL.sunLine);
  }
  overlay() {
    const { g, w, h } = this.top, s = this.sel; if (!s) return; g.clearRect(0, 0, w, h); const over = this.L.over, foot = this.footPx || 13, bar = (x, col, lw) => { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); for (const l of this.lanes) if (l.key !== 'over' && !this.tableOn) { g.moveTo(x, l.y); g.lineTo(x, l.y + l.h); } g.stroke(); };
    if (over.on) { const x = this.X0(s.t); g.fillStyle = '#fff'; g.fillRect(x - .75, over.y, 1.5, over.h - foot); if (this.hover) { g.fillStyle = COL.text2; g.fillRect(this.X0(this.hover.t) - .5, over.y, 1, over.h - foot); } } if (this.tableOn) return;
    if (this.hover && !this.drag) { const x = this.X(this.hover.t); if (x >= this.x0 && x <= this.x1) { bar(Math.round(x) + .5, COL.text2, 1); this.marks(g, this.hover.st, x, 3); if (Math.abs(x - this.X(s.t)) > 92) this.pill(g, x, this.hover.t, false); } }
    const x = this.X(s.t); if (x >= this.x0 - .5 && x <= this.x1 + .5) { bar(x, '#fff', 1.5); this.marks(g, s.st, x, 3.75); this.pill(g, x, s.t, true); } else this.pill(g, x, s.t, true, x < this.x0 ? -1 : 1);
    this.axis(g);
  }
  /** Dates under the lanes; the ones under a pill give way. */
  axis(g) {
    g.font = `${this.fs}px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'; let end = 0; for (const k of this.ticks) { const w = k.w ||= g.measureText(k.s).width, l = k.x - w / 2; if (l < this.x0 - 34 || l + w > this.top.w - 2 || l < end + 8 || this.pills.some(p => l < p[1] + 4 && l + w > p[0] - 4)) continue; end = l + w; g.fillStyle = k.big ? COL.text : COL.text2; g.fillText(k.s, l, this.yAxis + (this.big ? 11 : 10)); } this.pills = [];
  }
  /** Date under the lanes; side -1 or 1: the clock is outside the window, an arrow at that end tells where. */
  pill(g, x, t, live, side = 0) {
    g.font = `${live ? '700 ' : ''}${this.fs}px ${FONT}`; const q = this.win[1] - this.win[0] < 80 * DAY ? fmtUTC(t).slice(5) : fmtUTC(t).slice(0, 10), d = `${Number(q.slice(-5, -3)) >= 0 && q.length === 11 ? `${fmtDay(t)} ${q.slice(-5)}` : fmtDay(t, true)}`, s = side < 0 ? `◂ ${fmtDay(t, true)}` : side > 0 ? `${fmtDay(t, true)} ▸` : d, w = g.measureText(s).width + 10, l = side ? side < 0 ? this.x0 - 4 : this.x1 - w + 4 : clamp(x - w / 2, this.x0 - 4, this.top.w - w - 2), H = this.big ? 18 : 15, y = this.yAxis + 2; this.pills.push([l, l + w]); g.fillStyle = live && !side ? '#e8eaed' : '#313c48'; g.beginPath(); g.roundRect(l, y, w, H, 3); g.fill(); g.fillStyle = live && !side ? '#101418' : COL.text; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(s, l + 5, y + H / 2 + .5);
  }

  // ---------------------------------------------------------------- tooltip
  hideTip() { if (!this.hover) return; this.hover = null; this.tip.hidden = true; this.overlay(); }
  /** Keyboard focus on the lanes: the same box, at the clock. */
  showClock() { const { t, st } = this.sel, x = clamp(this.X(t), this.x0, this.x1); this.hover = { t, x, y: this.base.h / 2, inOver: false, st, key: true }; this.fillTip(); this.overlay(); }
  setHover(x, y, inOver) { const t = clamp(inOver ? this.T0(x) : this.T(x), this.D.meta.t0, this.D.meta.t1); this.hover = { t, x, y, inOver, st: this.D.att.stateAt(this.sel.sat, t) }; this.fillTip(); this.overlay(); }
  fillTip() {
    const { t, x, y, st } = this.hover, S = this.S, row = (k, v, c) => el('div.r', { style: c && `--c:${c}` }, el('span.k' + (c ? '.key' : ''), k), el('span', v)), pct = v => `${num(v)}° left`, lv = st.powerLevel, lt = st.linkLevel, kids = [];
    kids.push(el('div.h', el('b', `${fmtUTC(t)} UTC`), el('span', `day ${num(st.cycleDay)} of ${num(st.cycleLength)}`)));
    const mark = (l, s) => l ? el('span', el('i.' + (l === 'critical' ? 'crit' : 'tight'), `${MARK[l]} `), `${s}, ${l}`) : s;
    kids.push(row('Mode', `${st.label} ${st.mode === 'payload' ? `payload, ${st.target === 'earth' ? 'antenna on the Earth' : 'camera on the Moon'}` : 'safety, fixed to the stars'}`, segColor(st.segment)), row('Earth', `${num(st.lonEarth, 0)}° lon, antenna ${st.antennaName} at ${num(st.lonAntenna, 0)}°`, COL.earth), row('Normal n', `${num(st.lonNormal, 0)}° lon, Sun at ${num(st.lonSun, 0)}°`, COL.normal), row('sz, sy, sx', st.sigma.map(v => num(v) + '°').join(', ')), row('φ', el('span', `${num(st.phi)}° of ${num(st.phiMax)}°, `, mark(lv, pct(st.marginPhi))), COL.sunLine), row('θ', el('span', `${num(st.theta)}° of 72°, `, mark(lt, pct(st.marginTheta))), COL.earth), row('I', el('span', `${num(st.I, 2)} A, need ${st.Imin} A, `, mark(lv, `${num(st.spareA, 2)} A spare now`)), COL.sunLine), row('Solar wings', `${st.panelIndex < 0 ? 'Table 5 of the paper' : `measured ${fmtDate(st.panel.t)}`}, η ${num(st.eta, 2)} A, ${num(st.panel.splay_deg, 0)}° apart`), row('Source', st.inPaperCycle ? `${SOURCE.paper}, solved again` : SOURCE.ours));
    if (st.flightDiffers) kids.push(el('div.note', el('i.' + (st.flight.level === 'critical' ? 'crit' : 'tight'), MARK[st.flight.level] + ' '), `Panels measured ${fmtDay(st.flight.t, true)}: η ${num(st.flight.eta, 2)} A. In this attitude ${num(st.flightI, 2)} A, need ${st.Imin} A`)); else if (st.panel.level) kids.push(el('div.note', el('i.' + (st.panel.level === 'critical' ? 'crit' : 'tight'), MARK[st.panel.level] + ' '), `${num(st.headroomA, 2)} A spare at best (${num(st.headroomPct)} % of the need)`));
    const near = (this.hover.inOver ? this.T0(4) - this.T0(0) : this.T(4) - this.T(0)), sw = this.hover.inOver ? null : this.sw.find(s => Math.abs(s.t - t) < near), ec = S.eclipses.find(e => t > e.t0 - near && t < e.t1 + near); if (sw && this.wide > 8) kids.push(el('div.note', `Switch ${sw.from} to ${sw.to}: ${num(sw.angle, 0)}° turn at ${fmtUTC(sw.t)}`)); if (ec) kids.push(el('div.note', `Eclipse by the ${ec.body}, ${num(ec.hours)} h, ${num(100 * ec.max_hidden_fraction, 0)} % hidden, current down to ${num(ec.I_lowest_A)} A. Not in the plan.`));
    this.tip.replaceChildren(...kids); this.tip.hidden = false; const W = this.host.clientWidth, H = this.host.clientHeight, b = this.tip.getBoundingClientRect(), left = x + 16 + b.width > W - 4 ? x - 16 - b.width : x + 16; this.tip.style.left = `${clamp(left, 4, Math.max(4, W - b.width - 4))}px`; this.tip.style.top = `${clamp(y - b.height / 2, 4, Math.max(4, H - b.height - 4))}px`;
  }

  // ---------------------------------------------------------------- pointer, wheel, keys
  events() {
    const cv = this.top.cv, at = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }, win = w => this.bus.emit('window', w), inOver = y => this.L.over.on && y < this.L.over.y + this.L.over.h + 2, seek = x => this.bus.emit('seek', clamp(this.T(clamp(x, this.x0, this.x1)), ...this.win));
    const edge = (x, touch) => { const r = touch ? 16 : 6, a = this.X0(this.win[0]), b = this.X0(this.win[1]); return Math.abs(x - a) < r && (Math.abs(x - a) <= Math.abs(x - b)) ? 'a' : Math.abs(x - b) < r ? 'b' : x > a && x < b ? 'in' : 'out'; }, all = () => this.win[1] - this.win[0] > .97 * (this.D.meta.t1 - this.D.meta.t0);
    this.zoom = (t, f) => { const [a, b] = this.win, L = clamp((b - a) * f, 6 * HOUR, this.D.meta.t1 - this.D.meta.t0), k = (t - a) / (b - a); win([t - k * L, t + (1 - k) * L]); };
    cv.addEventListener('pointerdown', e => {
      if (e.button || !this.sel) return; const [x, y] = at(e); cv.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, x); cv.focus({ preventScroll: true }); const touch = e.pointerType !== 'mouse';
      if (this.pointers.size === 2) { const [p, q] = [...this.pointers.values()]; this.drag = { kind: 'pinch', d: Math.max(20, Math.abs(p - q)), t: this.T((p + q) / 2), win: [...this.win] }; return; }
      if (inOver(y)) { const k = edge(x, touch); if (all() && k !== 'a' && k !== 'b') this.drag = { kind: 'new', t: this.T0(x), x }; else { if (k === 'out') { const L = this.win[1] - this.win[0], t = this.T0(x); win([t - L / 2, t + L / 2]); } this.drag = { kind: k === 'a' || k === 'b' ? k : 'brush', x, win: k === 'out' ? [this.T0(x) - (this.win[1] - this.win[0]) / 2, this.T0(x) + (this.win[1] - this.win[0]) / 2] : [...this.win] }; } this.hideTip(); return; }
      if (x < this.x0 - 4 || this.tableOn) return; if (e.shiftKey) { this.drag = { kind: 'pan', x, win: [...this.win] }; cv.style.cursor = 'grabbing'; this.hideTip(); return; } this.drag = { kind: 'scrub', resume: this.sel.playing }; if (this.sel.playing) this.bus.emit('play', false); this.setHover(clamp(x, this.x0, this.x1), y, false); seek(x);
    });
    cv.addEventListener('pointermove', e => {
      const [x, y] = at(e), d = this.drag; if (!this.sel) return; if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, x); const day = (this.D.meta.t1 - this.D.meta.t0) / (this.x1 - this.x0);
      if (!d) { if (inOver(y)) { const k = edge(x); cv.style.cursor = k === 'a' || k === 'b' ? 'ew-resize' : all() ? 'crosshair' : k === 'in' ? 'grab' : 'pointer'; } else cv.style.cursor = x < this.x0 ? 'default' : 'crosshair'; if (x < this.x0 || x > this.x1 || this.tableOn && !inOver(y)) this.hideTip(); else if (e.pointerType === 'mouse') this.setHover(x, y, inOver(y)); return; }
      if (d.kind === 'pinch') { if (this.pointers.size < 2) return; const [p, q] = [...this.pointers.values()], L = clamp((d.win[1] - d.win[0]) * d.d / Math.max(20, Math.abs(p - q)), 6 * HOUR, this.D.meta.t1 - this.D.meta.t0), k = ((p + q) / 2 - this.x0) / (this.x1 - this.x0); win([d.t - k * L, d.t + (1 - k) * L]); }
      else if (d.kind === 'scrub') { this.setHover(clamp(x, this.x0, this.x1), y, false); seek(x); } else if (d.kind === 'pan') { const s = (d.win[1] - d.win[0]) * (d.x - x) / (this.x1 - this.x0); win([d.win[0] + s, d.win[1] + s]); } else if (d.kind === 'brush') { cv.style.cursor = 'grabbing'; const s = (x - d.x) * day; win([d.win[0] + s, d.win[1] + s]); }
      else if (d.kind === 'a') win([Math.min(this.T0(x), d.win[1] - 6 * HOUR), d.win[1]]); else if (d.kind === 'b') win([d.win[0], Math.max(this.T0(x), d.win[0] + 6 * HOUR)]); else if (d.kind === 'new' && Math.abs(x - d.x) > 5) { const t = this.T0(x); win([Math.min(t, d.t), Math.max(t, d.t)]); }
    });
    const up = e => { this.pointers.delete(e.pointerId); const d = this.drag; if (d && (d.kind !== 'pinch' || this.pointers.size < 1)) { this.drag = null; if (d.kind === 'scrub' && d.resume) this.bus.emit('play', true); if (e.pointerType !== 'mouse') this.hideTip(); cv.style.cursor = ''; this.bus.emit('redraw'); } }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', () => { if (!this.drag) this.hideTip(); });
    cv.addEventListener('dblclick', () => this.reset()); cv.addEventListener('focus', () => { if (this.sel && !this.tableOn && cv.matches(':focus-visible')) this.showClock(); }); cv.addEventListener('blur', () => { if (this.hover?.key) this.hideTip(); });
    cv.addEventListener('wheel', e => { if (!this.sel || !e.ctrlKey && matchMedia('(max-width: 860px)').matches) return; e.preventDefault(); const [x, y] = at(e), k = e.deltaMode === 1 ? 16 : 1, over = inOver(y), L = this.win[1] - this.win[0]; if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { const s = L * e.deltaX * k / (this.x1 - this.x0); win([this.win[0] + s, this.win[1] + s]); } else this.zoom(over ? clamp(this.T0(x), ...this.win) : this.T(clamp(x, this.x0, this.x1)), Math.exp(clamp(e.deltaY * k, -120, 120) * (e.ctrlKey ? .01 : .0022))); }, { passive: false });
    addEventListener('keydown', e => { if (!this.active || !this.sel || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return; const c = clamp(this.sel.t, ...this.win), f = { '+': () => this.zoom(c, .7), '=': () => this.zoom(c, .7), '-': () => this.zoom(c, 1 / .7), 0: () => this.reset() }[e.key]; if (f) { e.preventDefault(); f(); } });
  }
}
