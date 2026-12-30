// Placeholder of the attitude history: three plain lanes (phi, theta, I) over the window, with a cursor and click to seek.
import { COL, FONT, fmtDay, fmtUTC, hiCanvas, num, segColor } from '../util.js';
export class HistoryLanes {
  constructor(host, D, bus) { this.D = D; this.bus = bus; this.c = hiCanvas(host); const at = e => { const b = this.c.cv.getBoundingClientRect(), [a, z] = this.win; bus.emit('seek', a + (z - a) * (e.clientX - b.left - 60) / (this.c.w - 76)); }; this.c.cv.addEventListener('pointerdown', e => { this.c.cv.setPointerCapture(e.pointerId); at(e); }); this.c.cv.addEventListener('pointermove', e => { if (e.buttons) at(e); }); }
  setActive() {}
  resize() { this.c.fit(); }
  update(sel) {
    this.c.fit(); const { g, w, h } = this.c; if (!w) return; const S = this.D.sat[sel.sat], [a, b] = this.win = sel.window, X = t => 60 + (w - 76) * (t - a) / (b - a), H = (h - 50) / 3; g.clearRect(0, 0, w, h); g.font = `11px ${FONT}`;
    const segs = S.segments.filter(s => s.t1 > a && s.t0 < b); for (const s of segs) { g.fillStyle = segColor(s); const x = Math.max(60, X(s.t0)); g.fillRect(x, 8, Math.min(w - 16, X(s.t1)) - x - 1, 10); }
    [['φ', 'phi', 0, 40, 'phiMax', COL.sunLine], ['θ', 'theta', 0, 90, null, COL.earth], ['I', 'I', S.Imin - .5, S.panelStates.reduce((m, p) => Math.max(m, p.eta), S.paperPanel.eta) + .2, 'eta', COL.text]].forEach(([name, key, lo, hi, lim, col], k) => {
      const y0 = 26 + k * H, Y = v => y0 + (H - 12) * (1 - (v - lo) / (hi - lo)); g.strokeStyle = COL.line; g.lineWidth = 1; g.strokeRect(60.5, Math.round(y0) + .5, w - 77, Math.round(H - 12)); g.fillStyle = COL.text2; g.fillText(name, 10, y0 + 14); g.fillText(num(sel.st[key], 2), 10, y0 + 30); g.save(); g.beginPath(); g.rect(60, y0, w - 76, H); g.clip();
      for (const s of segs) { const z = this.D.att.segmentSeries(sel.sat, s.i); for (const [q, c] of [[lim, COL.critical], [key, col]]) { if (!q) continue; g.strokeStyle = c; g.globalAlpha = q === lim ? .6 : 1; g.beginPath(); for (let i = 0; i < z.n; i++) { const x = X(z.t[i]), y = Y(z[q][i]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.globalAlpha = 1; } } g.restore();
    });
    g.fillStyle = COL.text3; g.fillText(fmtDay(a, true), 60, h - 8); g.textAlign = 'right'; g.fillText(fmtDay(b, true), w - 16, h - 8); g.textAlign = 'center'; g.fillText('placeholder: attitude history', w / 2, h - 8); g.textAlign = 'left'; const x = X(sel.t); if (x > 60 && x < w - 16) { g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(x, 6); g.lineTo(x, h - 22); g.stroke(); g.fillStyle = COL.text; g.fillText(fmtUTC(sel.t), Math.min(x + 5, w - 130), h - 24); }
  }
}
