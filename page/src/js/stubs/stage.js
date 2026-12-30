// Placeholder of the orbit stage: a flat view from the frame's north, enough to check tracks, frames and dwell colours.
import { COL, FONT, FRAMES, hiCanvas, segColor } from '../util.js';
import { RE_KM } from '../astro.js';
export class OrbitStage {
  constructor(host, D, bus) { this.D = D; this.bus = bus; this.c = hiCanvas(host); this.key = ''; }
  setActive() {}
  resize() { if (this.c.fit()) this.key = ''; }
  update(sel) {
    this.c.fit(); const { g, w, h } = this.c, { D } = this, E = D.eph, st = sel.st, cy = st.cycle, k = Math.min(w, h) / 1.12e6, X = p => w / 2 + p[0] * k, Y = p => h / 2 - p[1] * k; if (!w) return; g.clearRect(0, 0, w, h); g.lineWidth = 1.6; g.font = `11px ${FONT}`;
    const key = [sel.sat, sel.frame, cy.t0].join(); if (key !== this.key) { this.key = key; this.moon = E.path('moon', sel.frame, cy.t0, cy.t1, 6 * 36e5); this.parts = D.sat[sel.sat].segments.filter(s => s.t1 > cy.t0 && s.t0 < cy.t1).map(s => ({ s, p: E.path(sel.sat, sel.frame, Math.max(s.t0, cy.t0), Math.min(s.t1, cy.t1)) })); }
    const line = (p, col, a = 1) => { g.strokeStyle = col; g.globalAlpha = a; g.beginPath(); for (let i = 0; i < p.t.length; i++) { const q = [p.xyz[3 * i], p.xyz[3 * i + 1]]; i ? g.lineTo(X(q), Y(q)) : g.moveTo(X(q), Y(q)); } g.stroke(); g.globalAlpha = 1; };
    this.moon.forEach(p => line(p, COL.moon, .4)); for (const { s, p } of this.parts) p.forEach(q => line(q, segColor(s), s.i === st.seg ? 1 : .6));
    const dot = (p, r, col, name) => { g.fillStyle = col; g.beginPath(); g.arc(X(p), Y(p), r, 0, 7); g.fill(); if (name) { g.fillStyle = COL.text2; g.fillText(name, X(p) + r + 5, Y(p) + 4); } };
    dot([0, 0], Math.max(4, RE_KM * k), '#6fa8dc', 'Earth'); dot(E.toFrame(sel.F, st.rMoon), 3.5, COL.moon, 'Moon'); dot(E.toFrame(sel.F, sel.other.r), 2.5, COL.text3, sel.other.name); const p = E.toFrame(sel.F, st.rSat); dot(p, 4.5, '#fff', st.name);
    for (const [u, col] of [[st.toSun, COL.sun], [st.toEarth, COL.earth], [st.nICRF, COL.normal]]) { const d = E.dirToFrame(sel.F, u); g.strokeStyle = col; g.beginPath(); g.moveTo(X(p), Y(p)); g.lineTo(X(p) + 46 * d[0], Y(p) - 46 * d[1]); g.stroke(); }
    g.fillStyle = COL.text2; g.fillText(FRAMES[sel.frame].note, 10, 18); g.fillStyle = COL.text3; g.fillText('placeholder: orbit stage', 10, h - 10);
  }
}
