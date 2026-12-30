// Tracks of the two spacecraft, the Moon and the Sun (geocentric ICRF, km, km/s; t in UTC ms) and the display frames.
// Cubic Hermite inside one track arc.  Arcs end where the orbit solution changes; the last hour before such a break is
// stepped from the near side with the pull of the Earth and the Moon, so nothing is ever interpolated across a jump.
import { LD_KM, RE_KM, mul, mulT, norm } from './astro.js';
import { clamp } from './util.js';

export const MU_EM = 0.0121506, MU_SE = 3.0404e-6;
const GM_E = 398600.4418, GM_M = 4902.8, EPS = 23.4392911 * Math.PI / 180, SE_N = [0, -Math.sin(EPS), Math.cos(EPS)];   // ecliptic north, J2000

function hermite(rv, i, u, h, out) {
  const u2 = u * u, u3 = u2 * u, a = i * 6, b = a + 6, h00 = 2 * u3 - 3 * u2 + 1, h10 = (u3 - 2 * u2 + u) * h, h01 = -2 * u3 + 3 * u2, h11 = (u3 - u2) * h;
  const d00 = (6 * u2 - 6 * u) / h, d10 = 3 * u2 - 4 * u + 1, d11 = 3 * u2 - 2 * u;
  for (let k = 0; k < 3; k++) { out[k] = h00 * rv[a + k] + h10 * rv[a + k + 3] + h01 * rv[b + k] + h11 * rv[b + k + 3]; out[k + 3] = d00 * (rv[a + k] - rv[b + k]) + d10 * rv[a + k + 3] + d11 * rv[b + k + 3]; }
  return out;
}

function newton(f, df, g) { for (let k = 0; k < 100; k++) { const d = f(g) / df(g); g -= d; if (Math.abs(d) < 1e-15) break; } return g; }
/** Distances of L1, L2 from the smaller body and of L3 from the larger one, in units of the separation. */
export function collinear(mu) {
  const g0 = Math.cbrt(mu / 3);
  return { g1: newton(g => g ** 5 - (3 - mu) * g ** 4 + (3 - 2 * mu) * g ** 3 - mu * g ** 2 + 2 * mu * g - mu, g => 5 * g ** 4 - 4 * (3 - mu) * g ** 3 + 3 * (3 - 2 * mu) * g ** 2 - 2 * mu * g + 2 * mu, g0),
    g2: newton(g => g ** 5 + (3 - mu) * g ** 4 + (3 - 2 * mu) * g ** 3 - mu * g ** 2 - 2 * mu * g - mu, g => 5 * g ** 4 + 4 * (3 - mu) * g ** 3 + 3 * (3 - 2 * mu) * g ** 2 - 2 * mu * g - 2 * mu, g0),
    g3: newton(g => g ** 5 + (2 + mu) * g ** 4 + (1 + 2 * mu) * g ** 3 - (1 - mu) * g ** 2 - 2 * (1 - mu) * g - (1 - mu), g => 5 * g ** 4 + 4 * (2 + mu) * g ** 3 + 3 * (1 + 2 * mu) * g ** 2 - 2 * (1 - mu) * g - 2 * (1 - mu), 1 - 7 * mu / 12) };
}

export class Ephem {
  /** raw = bundle with decoded arrays (data.js) */
  constructor(raw) {
    const m = raw.meta; this.t0 = m.t0; this.t1 = m.t1; this.step = m.step_s * 1000; this.n = m.n; this.names = m.source_codes; this.g = { moon: raw.moon, sun: raw.sun };
    this.s = Object.fromEntries(['A', 'B'].map(k => [k, { rv: raw.sat[k].rv, src: raw.sat[k].src, arcs: raw.sat[k].arcs }]));
    this.L = collinear(MU_EM); this.LS = collinear(MU_SE); this._m = new Float64Array(6); this._s = new Float64Array(6);
  }
  clamp(t) { return clamp(t, this.t0, this.t1); }
  _grid(g, t, out) { const x = (this.clamp(t) - g.t0) / 1000 / g.step_s, i = clamp(Math.floor(x), 0, g.n - 2); return hermite(g.rv, i, x - i, g.step_s, out); }
  /** [x, y, z, vx, vy, vz] */
  moon(t, out = new Float64Array(6)) { return this._grid(this.g.moon, t, out); }
  sun(t, out = new Float64Array(6)) { return this._grid(this.g.sun, t, out); }

  /** Index of the track arc holding t.  Arc k covers [t0, t1); its jump_km is the step at its start. */
  arcAt(sat, t) { const a = this.s[sat].arcs; let lo = 0, hi = a.length - 1; while (lo < hi) { const k = lo + hi + 1 >> 1; if (a[k].t0 <= t) lo = k; else hi = k - 1; } return lo; }
  arcs(sat) { return this.s[sat].arcs; }
  /** State of a spacecraft: { rv, source, arc, breakBefore }.  breakBefore = the jump that opens this arc, null in the first one. */
  sampleSat(sat, t, out = new Float64Array(6)) {
    t = this.clamp(t); const S = this.s[sat], k = this.arcAt(sat, t), a = S.arcs[k], x = (t - this.t0) / this.step; let i = clamp(Math.floor(x), a.i0, a.i1 - 1);
    if (x < a.i0 || x > a.i1 - 1) this._ballistic(S.rv, i = x < a.i0 ? a.i0 : a.i1 - 1, t, out);
    else { if (i === a.i1 - 1) i = Math.max(a.i0, i - 1); hermite(S.rv, i, x - i, this.step / 1000, out); }
    return { rv: out, source: this.names[S.src[clamp(Math.floor(x + 1e-9), a.i0, a.i1 - 1)]], arc: k, breakBefore: k ? { t: a.t0, jump_km: a.jump_km, kind: a.start } : null };
  }
  _ballistic(rv, i, t, out) {      // up to one hour from node i: second order, Earth and Moon point masses
    const o = 6 * i, dt = (t - this.t0 - i * this.step) / 1000, m = this.moon(t, this._m), r = Math.hypot(rv[o], rv[o + 1], rv[o + 2]), d = [m[0] - rv[o], m[1] - rv[o + 1], m[2] - rv[o + 2]], q = norm(d), rm = norm(m);
    for (let k = 0; k < 3; k++) { const a = -GM_E * rv[o + k] / r ** 3 + GM_M * (d[k] / q ** 3 - m[k] / rm ** 3); out[k] = rv[o + k] + dt * rv[o + k + 3] + 0.5 * dt * dt * a; out[k + 3] = rv[o + k + 3] + dt * a; }
    return out;
  }

  // Display frame at t.  F.R rows are the frame axes in ICRF; F.s is a scale for positions only.
  //   se   the paper's ECSER: x from the Sun to the Earth (Sun on -x), z ecliptic north
  //   eci  ICRF axes
  //   em   x to the Moon, z along the lunar orbit normal; positions are divided by the present Earth-Moon distance and shown at 384,400 km, so the Moon and L1..L5 stay put
  frame(key, t, F = { R: new Float64Array(9), s: 1, key: '' }) {
    const R = F.R; F.key = key; F.s = 1; if (key === 'eci') { R.fill(0); R[0] = R[4] = R[8] = 1; return F; }
    let x, z;
    if (key === 'se') { const s = this.sun(t, this._s), n = -norm(s); x = [s[0] / n, s[1] / n, s[2] / n]; z = SE_N; }
    else { const m = this.moon(t, this._m), n = norm(m); x = [m[0] / n, m[1] / n, m[2] / n]; z = [m[1] * m[5] - m[2] * m[4], m[2] * m[3] - m[0] * m[5], m[0] * m[4] - m[1] * m[3]]; F.s = LD_KM / n; }
    let y0 = z[1] * x[2] - z[2] * x[1], y1 = z[2] * x[0] - z[0] * x[2], y2 = z[0] * x[1] - z[1] * x[0]; const yn = Math.hypot(y0, y1, y2); y0 /= yn; y1 /= yn; y2 /= yn;
    R[0] = x[0]; R[1] = x[1]; R[2] = x[2]; R[3] = y0; R[4] = y1; R[5] = y2; R[6] = x[1] * y2 - x[2] * y1; R[7] = x[2] * y0 - x[0] * y2; R[8] = x[0] * y1 - x[1] * y0; return F;
  }
  /** Position (ICRF km) -> frame km at display scale. */
  toFrame(F, r, out = [0, 0, 0]) { mul(F.R, r, out); if (F.s !== 1) { out[0] *= F.s; out[1] *= F.s; out[2] *= F.s; } return out; }
  /** Direction (ICRF) -> frame, no scale; and back. */
  dirToFrame(F, u, out = [0, 0, 0]) { return mul(F.R, u, out); }
  dirFromFrame(F, u, out = [0, 0, 0]) { return mulT(F.R, u, out); }
  /** Earth-Moon L1..L5 and Sun-Earth L1, L2: geocentric ICRF km at t. */
  lagrange(t) {
    const m = this.moon(t), s = this.sun(t), d = norm(m), F = this.frame('em', t), at = (x, y) => mulT(F.R, [d * x, d * y, 0]), h = Math.sqrt(3) / 2, { g1, g2, g3 } = this.L;
    return { L1: at(1 - g1, 0), L2: at(1 + g2, 0), L3: at(-g3, 0), L4: at(.5, h), L5: at(.5, -h), 'SE-L1': [0, 1, 2].map(k => this.LS.g1 * s[k]), 'SE-L2': [0, 1, 2].map(k => -this.LS.g2 * s[k]) };
  }
  /** Track of a body over [a, b] in a display frame, each sample turned into the frame at its own time (rotating frames draw the usual rotating curve).
   *  body 'A' | 'B' | 'moon'.  -> [{ t: Float64Array, xyz: Float32Array (frame km), arc }], one piece per track arc, never across a jump. */
  path(body, frameKey, a, b, stepMs = this.step) {
    a = this.clamp(a); b = this.clamp(b); const F = this.frame(frameKey, a), s = new Float64Array(6), p = [0, 0, 0], out = [], cuts = body === 'moon' ? [{ t0: a, t1: b }] : this.arcs(body).filter(c => c.t1 > a && c.t0 < b);
    for (const c of cuts) {
      const u = Math.max(a, c.t0), v = Math.min(b, c.t1), n = Math.max(2, Math.ceil((v - u) / stepMs) + 1), t = new Float64Array(n), xyz = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) { const q = t[i] = u + (v - u) * i / (n - 1), e = i === n - 1 && v === c.t1 && v < this.t1 ? q - 1 : q; if (body === 'moon') this.moon(q, s); else this.sampleSat(body, e, s); this.toFrame(this.frame(frameKey, q, F), s, p); xyz.set(p, 3 * i); }
      out.push({ t, xyz, arc: body === 'moon' ? 0 : this.arcAt(body, u) });
    }
    return out;
  }
  altitude(r) { return norm(r) - RE_KM; }
}
