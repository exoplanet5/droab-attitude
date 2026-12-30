// Small chart kit of the analysis tabs (panels.js): SVG elements, scales, axes, one tooltip, time cursors, label placement, and a flat drawing of the spacecraft.
// Rules: hairline solid grids, thin marks, text in text colours with the coloured mark beside it, limits as thin dashed red lines with a label.
import { clamp, COL } from './util.js';
import { mul, qRot, unit, cross, add, scale, sub as minus } from './astro.js';

const NS = 'http://www.w3.org/2000/svg';
/** svg('circle.dot', { cx, cy }, child, 'text', ...) */
export function svg(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.'), e = document.createElementNS(NS, tag); if (cls.length) e.setAttribute('class', cls.join(' '));
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, typeof v === 'number' ? +v.toFixed(2) : v === true ? '' : v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c); return e;
}
/** Chart text size in px: larger in a large window.  The CSS reads --fs. */
export let FS = 10.5; export const setFont = px => { FS = px; };
/** Menlo is monospaced: width of a text in px.  Combining marks take no room. */
export const textW = (s, px = FS) => [...String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')].length * px * .6021;

/** Text with subscripts for a <text>: 'F~SGO~ edge' -> tspans */
export const sub = s => String(s).split('~').map((q, i) => i % 2 ? svg('tspan', { 'font-size': '8px', dy: 2.5 }, q) : i ? svg('tspan', { dy: -2.5 }, q) : q);

// ---------------------------------------------------------------- scales and paths
export function lin(d0, d1, r0, r1) { const k = (r1 - r0) / (d1 - d0), f = v => r0 + (v - d0) * k; f.inv = r => d0 + (r - r0) / k; f.d = [d0, d1]; f.r = [r0, r1]; f.k = k; return f; }
export const range = (a, b, step) => { const o = []; for (let i = 0, v = a; v <= b + step * 1e-6; v = a + ++i * step) o.push(+v.toFixed(6)); return o; };
/** Path through (x[i], y[i]); lift(i) true starts a new piece at i; values that are not finite also lift. */
export function line(xs, ys, X, Y, lift = null) { let d = '', pen = false; for (let i = 0; i < xs.length; i++) { const y = ys[i]; if (!Number.isFinite(y)) { pen = false; continue; } if (lift && lift(i)) pen = false; d += `${pen ? 'L' : 'M'}${X(xs[i]).toFixed(1)} ${Y(y).toFixed(1)}`; pen = true; } return d; }
/** Step path: value v[i] holds from t[i] to t[i + 1]; the last one to end. */
export function steps(t, v, end, X, Y) { let d = ''; for (let i = 0; i < t.length; i++) d += `${i ? 'L' : 'M'}${X(t[i]).toFixed(1)} ${Y(v[i]).toFixed(1)}L${X(t[i + 1] ?? end).toFixed(1)} ${Y(v[i]).toFixed(1)}`; return d; }
/** Index of the last a[i] <= v in an ascending list. */
export const at = (a, v) => { let lo = 0, hi = a.length - 1; while (lo < hi) { const k = lo + hi + 1 >> 1; if (a[k] <= v) lo = k; else hi = k - 1; } return lo; };
export const nearest = (a, v) => { const i = at(a, v); return i + 1 < a.length && a[i + 1] - v < v - a[i] ? i + 1 : i; };

// ---------------------------------------------------------------- axes and labels
/** Grid and axis text of a plot box { x, y, w, h }.  o: { X, Y, xt, yt, xf, yf, xl, yl, base }.  xl: centred under the axis, yl: above the plot at the left. */
export function axes(g, b, o) {
  const { X, Y, xt = [], yt = [], xf = String, yf = String } = o, L = svg('g.ax'); g.append(L);
  for (const v of yt) { const y = Math.round(Y(v)) + .5; L.append(svg('line', { x1: b.x, x2: b.x + b.w, y1: y, y2: y }), svg('text', { x: b.x - 6, y: y + 3.5, 'text-anchor': 'end' }, yf(v))); }
  for (const v of xt) { const x = Math.round(X(v)) + .5; L.append(svg('line', { x1: x, x2: x, y1: b.y, y2: b.y + b.h + (o.tick ?? 3) }), xf === null ? '' : svg('text', { x, y: b.y + b.h + 3.5 + FS, 'text-anchor': 'middle' }, xf(v))); }
  L.append(svg('line.base', { x1: b.x, x2: b.x + b.w, y1: b.y + b.h + .5, y2: b.y + b.h + .5 }));
  if (o.xl) L.append(svg('text.name', { x: b.x + b.w / 2, y: b.y + b.h + 28, 'text-anchor': 'middle' }, o.xl)); if (o.yl) L.append(svg('text.name', { x: b.x, y: b.y - 7 }, o.yl)); return L;
}
/** Text with a surface-coloured outline, so it stays readable over lines. */
export const label = (x, y, s, o = {}) => svg(`text.lb${o.cls ? '.' + o.cls : ''}`, { x, y, 'text-anchor': o.a || 'start', 'font-size': o.px, transform: o.rot ? `rotate(${o.rot} ${x} ${y})` : null }, s);
/** Limit line: thin, dashed, red at 70 %, with its name. */
export const limit = (x1, x2, y, s, o = {}) => svg('g', null, svg('line.lim', { x1, x2, y1: y, y2: y }), s ? label(o.a === 'start' ? x1 + 4 : x2 - 4, y + (o.dy ?? -5), s, { a: o.a || 'end' }) : null);
/** Key of a line or an area beside its name: returns a group; width in .w */
export function key(x, y, items) { const g = svg('g.key'); let q = x; for (const [name, col, kind] of items) { g.append(kind === 'area' ? svg('rect', { x: q, y: y - 8, width: 12, height: 8, rx: 1.5, fill: col, 'fill-opacity': .45 }) : kind === 'dot' ? svg('circle', { cx: q + 6, cy: y - 4, r: 2.6, fill: 'none', stroke: col, 'stroke-width': 1.2 }) : svg('line', { x1: q, x2: q + 12, y1: y - 3.5, y2: y - 3.5, stroke: col, 'stroke-width': 2, 'stroke-dasharray': kind === 'dash' ? '4 2.5' : null }), svg('text', { x: q + 17, y }, name)); q += 17 + textW(name) + 16; } g.w = q - x - 16; return g; }

/** Places text labels beside points without overlaps.  pts [{ x, y, s, r }], box { x, y, w, h }, segs [[x1, y1, x2, y2]], blocks [[x, y, w, h]] -> [{ x, y, a, line }] (text baseline, anchor, leader needed) */
export function placeLabels(pts, box, segs = [], blocks = [], px = FS) {
  const H = px + 1, cand = []; for (const [k, d] of [[0, 12], [1, 21], [2, 33]]) for (const [ax, ay] of [[1, 0], [-1, 0], [0, -1], [0, 1], [.8, -.8], [-.8, -.8], [.8, .8], [-.8, .8]]) cand.push([ax * d, ay * d, k]);
  const over = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const cross1 = (r, s) => { let [x1, y1, x2, y2] = s, t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1; for (const [p, q] of [[-dx, x1 - r[0]], [dx, r[0] + r[2] - x1], [-dy, y1 - r[1]], [dy, r[1] + r[3] - y1]]) { if (!p) { if (q < 0) return 0; } else { const t = q / p; if (p < 0) { if (t > t1) return 0; t0 = Math.max(t0, t); } else { if (t < t0) return 0; t1 = Math.min(t1, t); } } } return (t1 - t0) * Math.hypot(dx, dy); };
  const out = pts.map(() => null), rect = (p, c) => { const w = textW(p.s, px), a = c[0] > 1 ? 'start' : c[0] < -1 ? 'end' : 'middle', x = p.x + c[0], y = p.y + c[1]; return { r: [a === 'start' ? x : a === 'end' ? x - w : x - w / 2, y - H / 2 + (c[0] ? 0 : c[1] > 0 ? H / 2 + 1 : -H / 2 - 1), w, H], a, x }; };
  for (let pass = 0; pass < 4; pass++) pts.forEach((p, i) => {
    let best = null; for (const c of cand) { const q = rect(p, c), r = q.r, pad = [r[0] - 2, r[1] - 1, r[2] + 4, r[3] + 2]; let v = c[2] * 60 + (c[0] && c[1] ? 14 : 0) + (c[0] < 0 ? 4 : 0);
      if (r[0] < box.x + 2 || r[0] + r[2] > box.x + box.w - 2 || r[1] < box.y + 1 || r[1] + r[3] > box.y + box.h - 1) v += 5000; pts.forEach((o, j) => { const q = j === i ? 5 : 7; v += 9 * over(pad, [o.x - q, o.y - q, 2 * q, 2 * q]); if (j !== i && out[j]) v += 12 * over(pad, out[j].r); }); for (const b of blocks) v += 12 * over(pad, b); for (const s of segs) v += 3 * cross1(r, s); if (!best || v < best.v) best = { ...q, v, far: c[2] > 0 }; } out[i] = best;
  });
  return out.map((o, i) => ({ x: o.x, y: o.r[1] + H - 2.6, a: o.a, r: o.r, line: o.far ? [pts[i].x, pts[i].y, clamp(pts[i].x, o.r[0], o.r[0] + o.r[2]), clamp(pts[i].y, o.r[1], o.r[1] + H)] : null }));
}

// ---------------------------------------------------------------- one tooltip for all charts
let tipBox = null;
/** rows: [[value, name, colour | null], ...].  Text only, no HTML. */
export function tip(x, y, title, rows, foot) {
  if (!tipBox) { tipBox = document.createElement('div'); tipBox.className = 'ctip'; tipBox.setAttribute('role', 'status'); document.body.append(tipBox); }
  const h = document.createElement('div'); h.className = 'h'; h.textContent = title; const kids = [h];
  for (const [v, n, c] of rows) { const r = document.createElement('div'), k = document.createElement('i'), a = document.createElement('b'), b = document.createElement('span'); r.className = 'r'; if (c) k.style.background = c; else k.className = 'none'; a.textContent = v; b.textContent = n; r.append(k, a, b); kids.push(r); }
  if (foot) { const f = document.createElement('div'); f.className = 'f'; f.textContent = foot; kids.push(f); } tipBox.replaceChildren(...kids); tipBox.classList.add('on');
  const w = tipBox.offsetWidth, q = tipBox.offsetHeight; let l = x + 14, t = y - q - 10; if (l + w > innerWidth - 6) l = x - w - 14; if (t < 6) t = Math.min(y + 16, innerHeight - q - 6); tipBox.style.transform = `translate(${Math.max(6, l)}px, ${t}px)`;
}
export const tipOff = () => tipBox && tipBox.classList.remove('on');

/** Pointer and keyboard on a horizontal axis.  A transparent rect over box; o: { name, min, max, step, value(), move(v, x, y), leave(), pick(v), text(v) }.  Arrow keys move, Enter picks. */
export function scrub(b, X, o) {
  const r = svg('rect.hit', { x: b.x, y: b.y, width: b.w, height: b.h, tabindex: 0, role: 'slider', 'aria-label': o.name, 'aria-valuemin': o.min, 'aria-valuemax': o.max }); let v = null;
  const inv = e => { const q = r.ownerSVGElement.getBoundingClientRect(); return clamp(X.inv(e.clientX - q.left), o.min, o.max); }, where = u => { const q = r.ownerSVGElement.getBoundingClientRect(); return [q.left + X(u), q.top + b.y + Math.min(34, b.h / 2)]; };
  const say = u => { v = u; r.setAttribute('aria-valuenow', +u.toFixed(3)); if (o.text) r.setAttribute('aria-valuetext', o.text(u)); };
  r.addEventListener('pointermove', e => { const u = inv(e); say(u); o.move(u, e.clientX, e.clientY); }); r.addEventListener('pointerleave', () => { tipOff(); o.leave && o.leave(); }); r.addEventListener('click', e => { if (o.pick) o.pick(inv(e)); });
  r.addEventListener('focus', () => { say(clamp(o.value ? o.value() : v, o.min, o.max)); if (r.matches(':focus-visible')) o.move(v, ...where(v)); }); r.addEventListener('blur', () => { tipOff(); o.leave && o.leave(); });
  r.addEventListener('keydown', e => { const d = { ArrowLeft: -1, ArrowRight: 1, PageDown: -5, PageUp: 5 }[e.key]; if (d || e.key === 'Home' || e.key === 'End') { say(e.key === 'Home' ? o.min : e.key === 'End' ? o.max : clamp((v ?? o.min) + d * (e.shiftKey ? 5 : 1) * o.step, o.min, o.max)); o.move(v, ...where(v)); } else if ((e.key === 'Enter' || e.key === ' ') && o.pick) o.pick(v ?? o.min); else return; e.preventDefault(); e.stopPropagation(); });
  say(clamp(o.value ? o.value() : o.min, o.min, o.max)); return r;
}
/** Marks a focusable, clickable thing: Enter and Space act as a click. */
export function press(e, name, fn, over, out = tipOff) { e.setAttribute('tabindex', 0); e.setAttribute('role', 'button'); e.setAttribute('aria-label', name); e.classList.add('press'); e.addEventListener('click', fn); e.addEventListener('keydown', q => { if (q.key === 'Enter' || q.key === ' ') { q.preventDefault(); q.stopPropagation(); fn(q); } }); if (over) { const c = () => { const r = e.getBoundingClientRect(); over(r.left + r.width / 2, r.top + r.height / 2); }; e.addEventListener('pointerenter', c); e.addEventListener('pointerleave', out); e.addEventListener('focus', () => e.matches(':focus-visible') && c()); e.addEventListener('blur', out); } return e; }

// ---------------------------------------------------------------- flat drawing of the spacecraft
const mix = (a, b, f) => { const p = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * clamp(f, 0, 1)).toString(16).padStart(2, '0')).join(''); };
/** Faces of one spacecraft in a wing state, body frame, in H_e.  Same geometry as the 3D model: bus box, antennas on +Z and -Z, yokes, panels. */
export function craft(geometry, sat, wing) {
  const g = geometry[sat === 'A' ? 'dro_a' : 'dro_b'], st = g.states[wing], [a, b, c] = g.bus.size.map(v => v / 2), F = [], L = [], N = {};
  for (const [n, p] of [[[1, 0, 0], [[a, -b, -c], [a, b, -c], [a, b, c], [a, -b, c]]], [[-1, 0, 0], [[-a, -b, -c], [-a, -b, c], [-a, b, c], [-a, b, -c]]], [[0, 1, 0], [[-a, b, -c], [-a, b, c], [a, b, c], [a, b, -c]]], [[0, -1, 0], [[-a, -b, -c], [a, -b, -c], [a, -b, c], [-a, -b, c]]], [[0, 0, 1], [[-a, -b, c], [a, -b, c], [a, b, c], [-a, b, c]]], [[0, 0, -1], [[-a, -b, -c], [-a, b, -c], [a, b, -c], [a, -b, -c]]]]) F.push({ p, n, kind: 'bus' });
  for (const q of g.parts) if (q.shape === 'dish') { const n = unit(q.axis), u = unit(cross(n, Math.abs(n[0]) > .9 ? [0, 1, 0] : [1, 0, 0])), v = cross(n, u), o = add(q.pos, scale(n, q.h + .06)), p = []; for (let i = 0; i < 20; i++) { const w = i * Math.PI / 10; p.push(add(o, add(scale(u, q.r * Math.cos(w)), scale(v, q.r * Math.sin(w))))); } F.push({ p, n, kind: 'dish', on: q.axis }); L.push({ p: [q.pos, o], kind: 'arm' }); }
  for (const k of ['pY', 'mY']) {
    const w = g.wings[k], Q = st.wing_quat[k], O = st.wing_offset[k], T = p => add(add(w.root, O), qRot(Q, minus(p, w.root)));
    for (const s of [w.yoke.arm, w.yoke.bar, w.yoke.brace, ...w.yoke.links]) L.push({ p: s.map(T), kind: 'arm' });
    let m = [0, 0, 0], live = 0; for (const q of w.panels) { F.push({ p: q.corners.map(T), n: qRot(Q, q.n_cell), kind: q.live ? 'panel' : 'dead' }); if (q.live) { m = add(m, qRot(Q, q.n_cell)); live++; } } const c = w.panels[0].corners.map(T), d = w.panels[1].corners.map(T); N[k] = { n: unit(m), live, c: scale(c.concat(live > 1 ? d : c).reduce(add), 1 / 8) };
  }
  return { F, L, wings: N };
}
/** Draws it.  M: body -> view, rows right, up, toward the viewer; k px per H_e; sun: unit vector in the body frame for the shading. */
export function drawCraft(g, m, M, x, y, k, sun) {
  const P = p => { const v = mul(M, p); return [x + k * v[0], y - k * v[1], v[2]]; }, items = [], pts = q => q.map(v => `${v[0].toFixed(1)},${v[1].toFixed(1)}`).join(' ');
  for (const f of m.F) {
    const n = mul(M, f.n), q = f.p.map(P), z = q.reduce((s, v) => s + v[2], 0) / q.length, lit = Math.max(0, f.n[0] * sun[0] + f.n[1] * sun[1] + f.n[2] * sun[2]), two = f.kind !== 'bus'; if (!two && n[2] <= 0) continue; const front = n[2] > 0;
    const col = f.kind === 'bus' ? mix('#3a3226', '#a98a55', lit) : f.kind === 'dish' ? mix('#4a525b', '#cfd6dd', front ? lit : .15) : f.kind === 'dead' ? '#2a2d31' : front ? mix('#16283f', '#3f7fc4', lit ** 1.5) : '#3b3a36', o = [svg('polygon', { points: pts(q), fill: col, stroke: f.kind === 'bus' ? '#1a1610' : f.kind === 'dead' ? '#565d65' : '#0b1016', 'stroke-width': .8, 'stroke-linejoin': 'round' })];
    if (f.kind === 'panel' && front && k > 26) { let d = ''; for (const s of [1, 2, 3, 4, 5]) for (const [a, b, c, e] of [[0, 1, 3, 2], [1, 2, 0, 3]]) { const u = [0, 1].map(j => q[a][j] + (q[b][j] - q[a][j]) * s / 6), v = [0, 1].map(j => q[c][j] + (q[e][j] - q[c][j]) * s / 6); d += `M${u[0].toFixed(1)} ${u[1].toFixed(1)}L${v[0].toFixed(1)} ${v[1].toFixed(1)}`; } o.push(svg('path', { d, stroke: '#0b1a2c', 'stroke-opacity': .55, 'stroke-width': .6, fill: 'none' })); }
    if (f.kind === 'dead') o.push(svg('path', { d: `M${q[0][0].toFixed(1)} ${q[0][1].toFixed(1)}L${q[2][0].toFixed(1)} ${q[2][1].toFixed(1)}M${q[1][0].toFixed(1)} ${q[1][1].toFixed(1)}L${q[3][0].toFixed(1)} ${q[3][1].toFixed(1)}`, stroke: '#565d65', 'stroke-width': .8 }));
    items.push([z, o]);
  }
  for (const l of m.L) { const q = l.p.map(P); items.push([(q[0][2] + q[1][2]) / 2 - .02, [svg('line', { x1: q[0][0], y1: q[0][1], x2: q[1][0], y2: q[1][1], stroke: '#8a939c', 'stroke-width': Math.max(.8, k * .018), 'stroke-linecap': 'round' })]]); }
  items.sort((a, b) => a[0] - b[0]); for (const i of items) g.append(...i[1]); return P;
}
/** Arrow in the page plane with a small head.  o: { w, both, dash } */
export function arrow(x1, y1, x2, y2, col, o = {}) {
  const L = Math.hypot(x2 - x1, y2 - y1); if (L < 3) return svg('circle', { cx: x2, cy: y2, r: 2.4, fill: col }); const ux = (x2 - x1) / L, uy = (y2 - y1) / L, w = o.w || 1.6, h = o.h || 7, b = h * .42;
  return svg('g', null, svg('line', { x1, y1, x2: x2 - ux * h * .8, y2: y2 - uy * h * .8, stroke: col, 'stroke-width': w, 'stroke-dasharray': o.dash }), svg('path', { d: `M${x2.toFixed(1)} ${y2.toFixed(1)}L${(x2 - ux * h - uy * b).toFixed(1)} ${(y2 - uy * h + ux * b).toFixed(1)}L${(x2 - ux * h + uy * b).toFixed(1)} ${(y2 - uy * h - ux * b).toFixed(1)}Z`, fill: col }));
}
export const POWER = COL.sunLine, LINK = COL.earth, BATTERY = '#9085e9', QUIET = '#7b8794';
