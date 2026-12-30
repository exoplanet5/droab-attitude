// loadBundle(json) -> D.  Decodes the typed arrays of page/src/data/bundle.json and hangs the ephemeris and the attitude service on it.
import { Ephem } from './ephem.js';
import { Attitude } from './attitude.js';

const bytes = text => { const bin = atob(text), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b.buffer; };
const f32 = s => new Float32Array(bytes(s)), f64 = s => new Float64Array(bytes(s)), i16 = s => new Int16Array(bytes(s)), i8 = s => new Int8Array(bytes(s));

/** Grid of a feasibility map: at(row, col) in degrees or null; rows alpha_hat, columns phi_max. */
const grid = (a, nc) => ({ data: a, at: (r, c) => { const v = a[r * nc + c]; return v === -32768 ? null : v / 100; } });

export function loadBundle(json, assets = {}) {
  const D = typeof json === 'string' ? JSON.parse(json) : json; D.assets = assets; D.moon.rv = f32(D.moon.rv); D.sun.rv = f64(D.sun.rv);
  for (const [key, S] of Object.entries(D.sat)) {
    S.key = key; S.other = key === 'A' ? 'B' : 'A'; S.rv = f32(S.rv); S.src = i8(S.src); S.digitised = S.paperCycle.digitised;
    S.panelStates.forEach((p, i) => { p.index = i; p.end = S.panelStates[i + 1]?.t ?? D.meta.t1; }); S.paperPanel.index = -1;
    S.segments.forEach((s, i) => { s.i = i; });
    let shade = 0; for (const s of S.segments) if (!s.mode) { s.shade = shade; shade ^= 1; } else s.shade = 0;      // two blue steps in turn
    S.plan = { segments: S.segments, slews: S.slews, spans: S.spans };
  }
  for (const m of Object.values(D.regions.maps)) { const nc = m.phi_max.length, s = i8(m.solved); m.power = grid(i16(m.power), nc); m.ttc = grid(i16(m.ttc), nc); m.solved = { data: s, at: (r, c) => s[r * nc + c] }; }
  D.eph = new Ephem(D); D.att = new Attitude(D); for (const S of Object.values(D.sat)) S.eph = { sample: (t, out) => D.eph.sampleSat(S.key, t, out), path: (...a) => D.eph.path(S.key, ...a) };
  return D;
}
