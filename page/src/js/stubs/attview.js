// Placeholder of the attitude stage: body axes, panel normal and lines of sight, seen from the north of the chosen frame.
import { COL, FONT, hiCanvas, num } from '../util.js';
import { qRot } from '../astro.js';
export class AttitudeStage {
  constructor(host, D, bus) { this.D = D; this.bus = bus; this.c = hiCanvas(host); }
  setActive() {}
  resize() { this.c.fit(); }
  update(sel) {
    this.c.fit(); const { g, w, h } = this.c, st = sel.st, E = this.D.eph, r = Math.min(w, h) * .34, cx = w / 2, cy = h / 2; if (!w) return; g.clearRect(0, 0, w, h); g.font = `11px ${FONT}`; g.lineWidth = 1.5;
    const ray = (u, col, name, k = 1) => { const d = E.dirToFrame(sel.F, u), x = cx + r * k * d[0], y = cy - r * k * d[1]; g.strokeStyle = g.fillStyle = col; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.fillText(name, x + 5, y + 4); };
    ['X', 'Y', 'Z'].forEach((n, i) => ray(qRot(sel.show.q, [+(i === 0), +(i === 1), +(i === 2)]), COL.text3, n, .7)); ray(st.toSun, COL.sun, 'to Sun'); ray(st.toEarth, COL.earth, 'to Earth'); ray(qRot(sel.show.q, st.n), COL.normal, 'n', .9);
    g.fillStyle = COL.text2; g.fillText(`${st.label} · φ ${num(st.phi)}° · θ ${num(st.theta)}°${sel.show.turning ? ' · turning' : ''}`, 10, 18); g.fillStyle = COL.text3; g.fillText('placeholder: attitude stage', 10, h - 10);
  }
}
