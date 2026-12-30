// Vectors, quaternions, Earth orientation.  Matrices are row-major 3x3 in flat arrays; quaternions are [x, y, z, w].
// Earth orientation: IAU 1976 precession times mean sidereal angle (UT1 = UTC, no nutation), enough to turn the globe.
import { D2R, R2D, clamp } from './util.js';
export { D2R, R2D };
export const RE_KM = 6378.137, RM_KM = 1737.4, RS_KM = 695700, LD_KM = 384400, AU_KM = 149597870.7;
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0), AS = D2R / 3600;

export const daysJ2000 = ms => (ms - J2000_MS) / 86400000;
export const gmstRad = ms => { const d = daysJ2000(ms), T = d / 36525; return ((((280.46061837 + 360.98564736629 * d + 0.000387933 * T * T) % 360) + 360) % 360) * D2R; };
/** ICRF -> Earth-fixed. */
export function earthRotation(ms, out = new Float64Array(9)) {
  const T = daysJ2000(ms) / 36525;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) * AS, z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) * AS, th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) * AS;
  const cz = Math.cos(zeta), sz = Math.sin(zeta), cZ = Math.cos(z), sZ = Math.sin(z), ct = Math.cos(th), st = Math.sin(th);
  const p = [cz * ct * cZ - sz * sZ, -sz * ct * cZ - cz * sZ, -st * cZ, cz * ct * sZ + sz * cZ, -sz * ct * sZ + cz * cZ, -st * sZ, cz * st, -sz * st, ct];
  const g = gmstRad(ms), c = Math.cos(g), s = Math.sin(g);
  for (let j = 0; j < 3; j++) { out[j] = c * p[j] + s * p[3 + j]; out[3 + j] = -s * p[j] + c * p[3 + j]; out[6 + j] = p[6 + j]; }
  return out;
}

// ---- vectors
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = a => Math.hypot(a[0], a[1], a[2]);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const unit = a => { const n = norm(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
/** Angle in degrees, stable near 0 and 180. */
export const angle = (a, b) => Math.atan2(norm(cross(a, b)), dot(a, b)) * R2D;
/** M v and its transpose. */
export const mul = (M, v, out = [0, 0, 0]) => { const [x, y, z] = v; out[0] = M[0] * x + M[1] * y + M[2] * z; out[1] = M[3] * x + M[4] * y + M[5] * z; out[2] = M[6] * x + M[7] * y + M[8] * z; return out; };
export const mulT = (M, v, out = [0, 0, 0]) => { const [x, y, z] = v; out[0] = M[0] * x + M[3] * y + M[6] * z; out[1] = M[1] * x + M[4] * y + M[7] * z; out[2] = M[2] * x + M[5] * y + M[8] * z; return out; };
export const matMul = (A, B, out = new Float64Array(9)) => { const o = new Float64Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; out.set(o); return out; };

// ---- quaternions
export const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qConj = q => [-q[0], -q[1], -q[2], q[3]];
export const qUnit = q => { const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; };
/** v turned by q (body vector -> ICRF vector for an attitude quaternion). */
export const qRot = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
export function slerp(a, b, f) {
  let c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1; if (c < 0) { c = -c; s = -1; }
  let ka = 1 - f, kb = f; if (c < 0.999999) { const w = Math.acos(c), sn = Math.sin(w); ka = Math.sin((1 - f) * w) / sn; kb = Math.sin(f * w) / sn; }
  return qUnit([ka * a[0] + s * kb * b[0], ka * a[1] + s * kb * b[1], ka * a[2] + s * kb * b[2], ka * a[3] + s * kb * b[3]]);
}
/** Shortest rotation from a to b: { angle (deg), axis (in the frame the quaternions map to) }. */
export function qDelta(a, b) { let d = qMul(b, qConj(a)); if (d[3] < 0) d = d.map(v => -v); const n = Math.hypot(d[0], d[1], d[2]); return { angle: 2 * Math.atan2(n, d[3]) * R2D, axis: n > 1e-12 ? [d[0] / n, d[1] / n, d[2] / n] : [0, 0, 1] }; }
export const qToMat = (q, o = new Float64Array(9)) => { const [x, y, z, w] = q; o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y - z * w); o[2] = 2 * (x * z + y * w); o[3] = 2 * (x * y + z * w); o[4] = 1 - 2 * (x * x + z * z); o[5] = 2 * (y * z - x * w); o[6] = 2 * (x * z - y * w); o[7] = 2 * (y * z + x * w); o[8] = 1 - 2 * (x * x + y * y); return o; };
export function qFromMat(M) {
  const [a, b, c, d, e, f, g, h, i] = M, t = a + e + i;
  if (t > 0) { const s = 2 * Math.sqrt(t + 1); return [(h - f) / s, (c - g) / s, (d - b) / s, s / 4]; }
  if (a > e && a > i) { const s = 2 * Math.sqrt(1 + a - e - i); return [s / 4, (b + d) / s, (c + g) / s, (h - f) / s]; }
  if (e > i) { const s = 2 * Math.sqrt(1 + e - a - i); return [(b + d) / s, s / 4, (f + h) / s, (c - g) / s]; }
  const s = 2 * Math.sqrt(1 + i - a - e); return [(c + g) / s, (f + h) / s, s / 4, (d - b) / s];
}
/** [sz, sy, sx] in degrees with R = Rz(sz) Ry(sy) Rx(sx). */
export function qToEuler(q) { const M = qToMat(q); return [Math.atan2(M[3], M[0]) * R2D, Math.asin(clamp(-M[6], -1, 1)) * R2D, Math.atan2(M[7], M[8]) * R2D]; }

// ---- three.js scene axes.  Frame coordinates (x, y, z) are drawn at scene (x, z, -y), so the frame's z is up on the screen.
export const toScene = (v, k = 1) => [v[0] * k, v[2] * k, -v[1] * k];
const Q_SCENE = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
/** Scene quaternion of a body: F from ephem.frame(), q body -> ICRF.  obj.quaternion.set(...bodyToScene(F, q)) */
export const bodyToScene = (F, q) => qUnit(qMul(Q_SCENE, qMul(qFromMat(F.R), q)));
