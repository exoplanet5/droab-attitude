// Attitude, angles and margins at any time.  Same definitions as src/planner.py and src/history.py:
//   phi = angle(R n, to Sun);  theta = the smaller angle between +Z or -Z and the Earth;  I = eta cos(phi);  phi_max = arccos(I_min / eta);  theta_max = 72 deg.
// Safety dwells hold one quaternion in ICRF.  Payload attitudes are slerped between the 10 min samples of the plan.
// Directions are geometric (no light time), as in the paper.  Longitudes are in the Sun-Earth rotating frame, 0..360 deg, Sun near 180.
import { angle, cross, dot, norm, qDelta, qRot, qToEuler, qToMat, slerp, unit, mul, mulT } from './astro.js';
import { R2D, D2R, DAY, HOUR, clamp } from './util.js';

const SUB = ['₀', '₁', '₂', '₃'], lon = u => { const a = Math.atan2(u[1], u[0]) * R2D; return a < 0 ? a + 360 : a; }, lat = u => Math.asin(clamp(u[2], -1, 1)) * R2D;
const last = (a, t, key = 't0') => { let lo = 0, hi = a.length - 1; while (lo < hi) { const k = lo + hi + 1 >> 1; if (a[k][key] <= t) lo = k; else hi = k - 1; } return lo; };
export const KEYS = ['alpha', 'phi', 'theta', 'I', 'phiMax', 'eta', 'antenna', 'mode', 'seg', 'panelIndex', 'lonEarth', 'latEarth', 'lonAntenna', 'latAntenna', 'lonNormal', 'latNormal', 'lonSun', 'sz', 'sy', 'sx', 'flightPhiMax', 'flightEta', 'flightI'];

export class Attitude {
  constructor(D) { this.D = D; this.eph = D.eph; this.cache = {}; this.F = { R: new Float64Array(9), s: 1 }; for (const S of Object.values(D.sat)) S.segments.forEach((s, i, G) => { if (!s.mode) s.M = qToMat(s.q); const p = G[i - 1]; s.prime = !!(p && !s.mode && !p.mode && s.dwell === p.dwell && !p.prime); /* a new plan that starts with the dwell of the same number: σ₂, then σ₂′ */ }); for (const S of Object.values(D.sat)) { for (const p of [...S.panelStates, S.paperPanel]) { p.nUnit = unit(p.n); p.level = level(p.headroom_pct); } } }

  // ---------------------------------------------------------------- what is in force at t
  /** Index of the dwell holding t.  A dwell covers [t0, t1); a payload interval also holds its end, as in history_X.json. */
  segIndex(sat, t) { const a = this.D.sat[sat].segments, k = last(a, t); return k && a[k].t0 === t && a[k - 1].mode ? k - 1 : k; }
  /** Index into panelStates by the flight table (Tables B.9, B.10). */
  flightIndex(sat, t) { return last(this.D.sat[sat].panelStates, t, 't'); }
  /** Panel state the plan uses in a dwell: a flight state, or the Table 5 state (index -1) in the DRO-B paper cycle. */
  panelOf(sat, seg) { const S = this.D.sat[sat]; return seg.panel < 0 ? S.paperPanel : S.panelStates[seg.panel]; }
  quatAt(seg, t) { if (!seg.mode) return seg.q; const T = seg.qt, n = T.length; let lo = 0, hi = n - 1; while (lo < hi) { const k = lo + hi + 1 >> 1; if (T[k] <= t) lo = k; else hi = k - 1; } if (t <= T[0]) return seg.q[0]; if (lo >= n - 1) return seg.q[n - 1]; return slerp(seg.q[lo], seg.q[lo + 1], (t - T[lo]) / (T[lo + 1] - T[lo])); }
  label(seg) { return seg.mode ? 'γₚ' : 'σ' + (SUB[seg.dwell] ?? '') + (seg.prime ? '′' : ''); }
  plain(seg) { return seg.mode ? 'gamma-p' : `sigma-${seg.dwell}${seg.prime ? '-prime' : ''}`; }

  // angles for one attitude at one place; o is filled with numbers only (used 12,505 times per spacecraft)
  _angles(M, ant, n, r, sun, t, o) {
    const e = [-r[0], -r[1], -r[2]], s = [sun[0] - r[0], sun[1] - r[1], sun[2] - r[2]], N = mul(M, n), Z = [M[2], M[5], M[8]], t1 = angle(Z, e); if (ant === 2) { Z[0] = -Z[0]; Z[1] = -Z[1]; Z[2] = -Z[2]; }
    o.alpha = angle(e, s); o.phi = angle(N, s); o.theta1 = t1; o.theta = Math.min(t1, 180 - t1); o.antenna = t1 <= 90 ? 1 : 2;
    const F = this.eph.frame('se', t, this.F).R, E = mul(F, unit(e)), A = mul(F, Z), Q = mul(F, N), U = mul(F, unit(s)); o.lonEarth = lon(E); o.latEarth = lat(E); o.lonAntenna = lon(A); o.latAntenna = lat(A); o.lonNormal = lon(Q); o.latNormal = lat(Q); o.lonSun = lon(U); return o;
  }

  /** Everything the page shows about one spacecraft at time t.  See README.md for the fields. */
  stateAt(sat, t) {
    const D = this.D, S = D.sat[sat], eph = this.eph; t = eph.clamp(t); const k = this.segIndex(sat, t), seg = S.segments[k], q = this.quatAt(seg, t), p = this.panelOf(sat, seg), tr = eph.sampleSat(sat, t), r = [tr.rv[0], tr.rv[1], tr.rv[2]], m = eph.moon(t), s = eph.sun(t), rMoon = [m[0], m[1], m[2]], rSun = [s[0], s[1], s[2]];
    const M = qToMat(q), o = { sat, name: S.name, t, seg: k, segment: seg, mode: seg.mode ? 'payload' : 'safety', dwell: seg.dwell, label: this.label(seg), plain: this.plain(seg), q, sigma: seg.mode ? qToEuler(q) : seg.sigma, M };
    this._angles(M, seg.antenna, p.nUnit, r, rSun, t, o); const e = [-r[0], -r[1], -r[2]], ts = [rSun[0] - r[0], rSun[1] - r[1], rSun[2] - r[2]], tm = [rMoon[0] - r[0], rMoon[1] - r[1], rMoon[2] - r[2]], pay = S.paperCycle.payload;
    Object.assign(o, { antennaName: o.antenna === 1 ? '+Z' : '−Z', target: seg.mode ? pay.target : null, rSat: r, vSat: [tr.rv[3], tr.rv[4], tr.rv[5]], rMoon, rSun, toEarth: unit(e), toSun: unit(ts), toMoon: unit(tm), rangeEarth: norm(e), rangeMoon: norm(tm), rangeSun: norm(ts),
      n: p.nUnit, nICRF: mul(M, p.nUnit), antennaICRF: mul(M, [0, 0, o.antenna === 1 ? 1 : -1]), payloadBody: pay.axis_body, payloadICRF: mul(M, pay.axis_body) });
    o.psi = angle(o.payloadICRF, pay.target === 'earth' ? o.toEarth : o.toMoon);
    // power and links against their limits
    o.eta = p.eta; o.Imin = S.Imin; o.I = p.eta * Math.max(0, Math.cos(o.phi * D2R)); o.phiMax = p.phi_max; o.thetaMax = D.meta.theta_max; o.marginPhi = o.phiMax - o.phi; o.marginTheta = o.thetaMax - o.theta; o.marginPhiPct = 100 * o.marginPhi / o.phiMax; o.marginThetaPct = 100 * o.marginTheta / o.thetaMax;
    o.headroomA = p.eta - S.Imin; o.headroomPct = 100 * (p.eta / S.Imin - 1); o.spareA = o.I - S.Imin; o.alphaHat = p.alpha_hat;
    o.panelIndex = seg.panel; o.panel = p; o.wing = p.wing; o.flight = S.panelStates[this.flightIndex(sat, t)]; o.flightDiffers = seg.panel < 0;
    o.flightPhi = o.flightDiffers ? angle(mul(M, o.flight.nUnit), ts) : o.phi; o.flightI = o.flight.eta * Math.max(0, Math.cos(o.flightPhi * D2R));      // the same attitude with the panels measured in flight
    o.low = S.lowMargin.find(w => t >= w.t0 && t < w.t1) || null; // one status for power (current to spare and angle to spare are the same limit), one for the antenna
    o.powerLevel = worst(o.flightDiffers ? null : p.level, angleLevel(o.marginPhi)); o.linkLevel = angleLevel(o.marginTheta); o.level = worst(o.flight.level, o.powerLevel, o.linkLevel);      // the status of this moment; low = the window of the history file, on whole hours
    o.eclipse = S.eclipses.find(w => t >= w.t0 && t <= w.t1) || null;
    // place in the plan
    const c = S.paperCycle; o.inPaperCycle = t >= c.t0 && t < c.t1; o.reconstructed = !o.inPaperCycle; o.cycle = this.cycleAt(sat, t); o.cycleDay = (t - o.cycle.t0) / DAY; o.cycleLength = (o.cycle.t1 - o.cycle.t0) / DAY; o.dwellStart = seg.t0; o.dwellEnd = seg.t1; const sw = this.switches(sat); o.prevSwitch = k ? sw[k - 1] : null; o.nextSwitch = sw[k] || null;
    o.orbitSource = tr.source; o.sourceText = D.meta.source_text[tr.source]; o.breakBefore = tr.breakBefore; return o;
  }

  // ---------------------------------------------------------------- series
  /** Typed arrays on the 1 h grid of the whole period: t and every name in KEYS (cached). */
  series(sat) { const c = this.cache[sat] ||= {}; if (c.series) return c.series; const n = this.eph.n, t = new Float64Array(n); for (let i = 0; i < n; i++) t[i] = this.eph.t0 + i * HOUR; return c.series = this._run(sat, t); }
  /** The same names inside dwell k, 1 h grid plus both exact ends, so a curve can be drawn from switch to switch (cached). */
  segmentSeries(sat, k) {
    const c = (this.cache[sat] ||= {}).segs ||= []; if (c[k]) return c[k]; const s = this.D.sat[sat].segments[k], g = [s.t0]; for (let q = Math.floor(s.t0 / HOUR) * HOUR + HOUR; q < s.t1; q += HOUR) g.push(q); g.push(s.t1); return c[k] = this._run(sat, Float64Array.from(g), k);
  }
  _run(sat, t, k0 = -1) {
    const S = this.D.sat[sat], n = t.length, z = { t, n }, o = {}, rv = new Float64Array(6), sun = new Float64Array(6), M = new Float64Array(9); for (const key of KEYS) z[key] = key === 'seg' || key === 'panelIndex' ? new Int16Array(n) : key === 'antenna' || key === 'mode' ? new Int8Array(n) : new Float32Array(n);
    let k = k0 < 0 ? 0 : k0, f = 0;
    for (let i = 0; i < n; i++) {
      const ti = t[i]; if (k0 < 0) k = this.segIndex(sat, ti); const seg = S.segments[k], p = this.panelOf(sat, seg); this.eph.sampleSat(sat, k0 >= 0 && i === n - 1 && ti < this.eph.t1 ? ti - 1 : ti, rv); this.eph.sun(ti, sun); let R = seg.M, e = seg.sigma; if (seg.mode) { const q = this.quatAt(seg, ti); R = qToMat(q, M); e = qToEuler(q); }
      this._angles(R, seg.antenna, p.nUnit, rv, sun, ti, o); for (const key of ['alpha', 'phi', 'theta', 'antenna', 'lonEarth', 'latEarth', 'lonAntenna', 'latAntenna', 'lonNormal', 'latNormal', 'lonSun']) z[key][i] = o[key];
      while (f + 1 < S.panelStates.length && S.panelStates[f + 1].t <= ti) f++; while (f && S.panelStates[f].t > ti) f--;
      z.I[i] = p.eta * Math.max(0, Math.cos(o.phi * D2R)); z.phiMax[i] = p.phi_max; z.eta[i] = p.eta; z.mode[i] = seg.mode; z.seg[i] = k; z.panelIndex[i] = seg.panel; z.sz[i] = e[0]; z.sy[i] = e[1]; z.sx[i] = e[2]; z.flightPhiMax[i] = S.panelStates[f].phi_max; z.flightEta[i] = S.panelStates[f].eta; z.flightI[i] = seg.panel < 0 ? S.panelStates[f].eta * Math.max(0, Math.cos(angle(mul(R, S.panelStates[f].nUnit), [sun[0] - rv[0], sun[1] - rv[1], sun[2] - rv[2]]) * D2R)) : z.I[i];
    }
    return z;
  }
  /** Any other plan { t_switch, q, antenna } of the paper cycle, for example S.paperCycle.sgo.  -> { t, day, seg, alpha, phi, theta, I } */
  planSeries(sat, plan, stepMs = HOUR) {
    const S = this.D.sat[sat], c = S.paperCycle, T = [c.t0, ...plan.t_switch, c.t1], p = S.paperPanel, g = []; for (let k = 0; k < plan.q.length; k++) { g.push([T[k], k]); for (let q = c.t0 + Math.ceil((T[k] - c.t0 + 1) / stepMs) * stepMs; q < T[k + 1]; q += stepMs) g.push([q, k]); g.push([T[k + 1], k]); }
    const z = { t: Float64Array.from(g, x => x[0]), seg: Int8Array.from(g, x => x[1]) }, n = g.length, rv = new Float64Array(6), sun = new Float64Array(6), Ms = plan.q.map(q => qToMat(q)), o = {}; for (const key of ['day', 'alpha', 'phi', 'theta', 'I']) z[key] = new Float32Array(n);
    g.forEach(([t, k], i) => { this.eph.sampleSat(sat, Math.min(t, c.t1 - 1), rv); this.eph.sun(t, sun); this._angles(Ms[k], plan.antenna[k], p.nUnit, rv, sun, t, o); z.day[i] = (t - c.t0) / DAY; z.alpha[i] = o.alpha; z.phi[i] = o.phi; z.theta[i] = o.theta; z.I[i] = p.eta * Math.cos(o.phi * D2R); }); return z;
  }

  // ---------------------------------------------------------------- switches, cycles, margins
  /** Every change of dwell: { t, i (index of the dwell that starts), angle (deg, shortest turn), kind, reason, from, to }.
   *  kind: 'switch' safety to safety, 'payload' into or out of payload mode, 'seam' where the orbit data jump. */
  switches(sat) {
    const c = this.cache[sat] ||= {}; if (c.sw) return c.sw; const S = this.D.sat[sat], G = S.segments;
    return c.sw = S.slews.map((w, i) => { const a = G[i], b = G[i + 1], qa = this.quatAt(a, a.t1), qb = this.quatAt(b, b.t0), d = qDelta(qa, qb); return { ...w, i: i + 1, from: this.label(a), to: this.label(b), antennaFrom: a.antenna, antennaTo: b.antenna, axis: d.axis, kind: /^(paper cycle|orbit)/.test(w.reason) ? 'seam' : a.mode || b.mode ? 'payload' : 'switch' }; });
  }
  /** Phase cycles: alpha maximum to alpha maximum, cut where the orbit data jump by more than 2,000 km.  { t0, t1, kind: 'paper' | 'reconstructed', whole } */
  cycles(sat) {
    const c = this.cache[sat] ||= {}; if (c.cyc) return c.cyc; const S = this.D.sat[sat], z = this.series(sat), P = S.paperCycle, edges = [this.eph.t0, ...S.orbit.breaks.filter(b => b.jump_km > 2000).map(b => b.t), this.eph.t1], out = [];
    for (let e = 0; e + 1 < edges.length; e++) {
      const [a, b] = [edges[e], edges[e + 1]]; if (a === P.t0) { out.push({ t0: a, t1: b, kind: 'paper', whole: true }); continue; }
      const cut = [], i0 = Math.ceil((a - this.eph.t0) / HOUR) + 1, i1 = Math.floor((b - this.eph.t0) / HOUR) - 1; for (let i = i0; i < i1; i++) if (z.alpha[i] > 150 && z.alpha[i] >= z.alpha[i - 1] && z.alpha[i] > z.alpha[i + 1]) { const j = cut.at(-1); if (j != null && i - j < 120) { if (z.alpha[i] > z.alpha[j]) cut[cut.length - 1] = i; } else cut.push(i); }
      const T = [a, ...cut.map(i => z.t[i]), b], n = T.length, near = (x, y) => y - x < 3.5 * DAY, head = n > 3 && near(T[0], T[1]), tail = n > 3 && near(T[n - 2], T[n - 1]); if (tail) T.splice(-2, 1); if (head) T.splice(1, 1);      // a scrap beside a cut joins its neighbour
      for (let i = 0; i + 1 < T.length; i++) out.push({ t0: T[i], t1: T[i + 1], kind: 'reconstructed', whole: (i > 0 || head) && (i + 2 < T.length || tail) });
    }
    return c.cyc = out;
  }
  cycleAt(sat, t) { const c = this.cycles(sat); return c[last(c, t)]; }
  /** Smallest margins over [t0, t1], exact dwell ends included (their t is the last whole minute inside the dwell, so that seeking there shows that dwell): { power: { value (deg), t }, ttc: { value (deg), t }, current: { value (A above I_min), t } } */
  minMargins(sat, t0, t1) {
    const S = this.D.sat[sat], a = this.segIndex(sat, t0), b = this.segIndex(sat, t1), o = { power: { value: Infinity, t: t0 }, ttc: { value: Infinity, t: t0 }, current: { value: Infinity, t: t0 } }, put = (k, v, t) => { if (v < o[k].value - 1e-3) o[k] = { value: v, t }; };
    for (let k = a; k <= b; k++) { const z = this.segmentSeries(sat, k); for (let i = 0; i < z.n; i++) if (z.t[i] >= t0 && z.t[i] <= t1) { const t = i < z.n - 1 || k === S.segments.length - 1 ? z.t[i] : Math.max(z.t[0], Math.ceil(z.t[i] / 60000 - 1) * 60000); put('power', z.phiMax[i] - z.phi[i], t); put('ttc', this.D.meta.theta_max - z.theta[i], t); put('current', z.I[i] - S.Imin, t); } }
    return o;
  }
}
/** Status of a flight state by its current headroom (percent): below 2 critical, below 6 tight. */
export const level = pct => pct < 2 ? 'critical' : pct < 6 ? 'tight' : null;
/** Status of the angle left to a limit (deg): below 5 critical, below 10 tight. */
export const angleLevel = m => m < 5 ? 'critical' : m < 10 ? 'tight' : null;
/** The worst of several statuses. */
export const worst = (...l) => l.find(x => x === 'critical') || l.find(x => x) || null;
/** Status of the power limit over a whole dwell: panel state and smallest angle left.  p: panel state the plan uses. */
export const powerStatus = (seg, p) => worst(seg.panel < 0 ? null : p.level, angleLevel(seg.mPhi));
