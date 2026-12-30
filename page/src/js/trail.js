// Lines of constant width on the screen (instanced quads, after three.js LineMaterial and change6 c3d/js/trail.js).
//   FatLine   a track with a time at every vertex: solid up to uNow, dashed after it, the dwell in force a little wider.  Playback only changes uniforms.
//             set([{ t, xyz, color, scale }]) takes separate pieces and never joins them, so a break in the orbit data stays a gap.
//   Rays      a few straight segments with a colour each (vectors, lines of sight).
import * as THREE from 'three';

const VERT = /* glsl */`
uniform float width; uniform vec2 resolution; uniform float uNow; uniform vec2 uHot; uniform float uFuture; uniform float uHotWidth; uniform float uPush;
attribute vec3 a0; attribute vec3 a1; attribute vec2 aT; attribute vec4 aColor; attribute float aW;
varying float vX; varying float vHalf; varying float vT; varying vec4 vColor;
void trim(const in vec4 a, inout vec4 b) { float k = projectionMatrix[2][2], c = projectionMatrix[3][2], near = -0.5 * c / k; b.xyz = mix(a.xyz, b.xyz, (near - a.z) / (b.z - a.z)); }
void main() {
  bool end = position.y > 0.5; vT = end ? aT.y : aT.x; vColor = aColor; vX = position.x;
  vec4 p = modelViewMatrix * vec4(a0, 1.0), q = modelViewMatrix * vec4(a1, 1.0);
  if (p.z < 0.0 && q.z >= 0.0) trim(p, q); else if (q.z < 0.0 && p.z >= 0.0) trim(q, p);
  vec4 cp = projectionMatrix * p, cq = projectionMatrix * q; vec2 px = resolution * 0.5, d = (cq.xy / cq.w - cp.xy / cp.w) * px;
  d = length(d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0);
  float mid = 0.5 * (aT.x + aT.y), w = width * aW; if (mid > uNow) w *= uFuture; if (mid >= uHot.x && mid <= uHot.y) w *= uHotWidth;
  vHalf = 0.5 * w + 0.6; vec4 c = end ? cq : cp; c.xy += (vec2(d.y, -d.x) * position.x * vHalf) / px * c.w;
  if (uPush > 0.0) { vec4 e = projectionMatrix * vec4((end ? q : p).xyz - vec3(0.0, 0.0, uPush), 1.0); c.z = e.z / e.w * c.w; }      // drawn as if a little farther away, so that a spacecraft on the line covers it
  gl_Position = c;
}`;
const FRAG = /* glsl */`
uniform float uNow; uniform float uDash; uniform float uDuty; uniform float uFutureAlpha; uniform float opacity;
varying float vX; varying float vHalf; varying float vT; varying vec4 vColor;
void main() {
  float a = vColor.a * opacity; if (vT > uNow) { a *= uFutureAlpha; if (uDash > 0.0 && fract(vT / uDash) > uDuty) discard; }
  a *= clamp((1.0 - abs(vX)) * vHalf, 0.0, 1.0); if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb, a);
  #include <colorspace_fragment>
}`;

function quads(capacity) {
  const g = new THREE.InstancedBufferGeometry(); g.setIndex([0, 1, 2, 2, 1, 3]); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  for (const [k, n] of [['a0', 3], ['a1', 3], ['aT', 2], ['aColor', 4], ['aW', 1]]) { const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); }
  g.instanceCount = 0; return g;
}
const C = new THREE.Color(), rgb = new Map(), linear = css => { if (!rgb.has(css)) { C.set(css); rgb.set(css, [C.r, C.g, C.b]); } return rgb.get(css); };

class Quads {
  constructor(capacity, o = {}) {
    this.cap = capacity; this.geometry = quads(capacity);
    this.material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: o.depthTest ?? true, side: THREE.DoubleSide,
      uniforms: { width: { value: o.width ?? 2 }, resolution: { value: new THREE.Vector2(1, 1) }, uNow: { value: o.now ?? 1e9 }, uHot: { value: new THREE.Vector2(1, -1) }, uHotWidth: { value: o.hot ?? 1 }, uFuture: { value: o.future ?? 1 }, uFutureAlpha: { value: o.futureAlpha ?? 1 }, uDash: { value: o.dash ?? 0 }, uDuty: { value: o.duty ?? .55 }, opacity: { value: o.opacity ?? 1 }, uPush: { value: 0 } } });
    this.mesh = new THREE.Mesh(this.geometry, this.material); this.mesh.frustumCulled = false; this.mesh.renderOrder = o.order ?? 2;
  }
  get u() { return this.material.uniforms; }
  _room(n) { if (n <= this.cap) return; this.cap = Math.ceil(n * 1.4); this.geometry.dispose(); this.geometry = this.mesh.geometry = quads(this.cap); }
  _done(n) { this.geometry.instanceCount = n; for (const k of ['a0', 'a1', 'aT', 'aColor', 'aW']) { const a = this.geometry.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, n) * a.itemSize); a.needsUpdate = true; } }
  dispose() { this.geometry.dispose(); this.material.dispose(); }
}

export class FatLine extends Quads {
  /** pieces: { t (any unit, the same as uNow), xyz (scene units, 3 per vertex), color, alpha }.  Vertices are joined inside a piece only. */
  set(pieces) {
    this._room(pieces.reduce((n, p) => n + Math.max(0, p.t.length - 1), 0)); const { a0, a1, aT, aColor, aW } = this.geometry.attributes; let k = 0;
    for (const p of pieces) { const c = linear(p.color), al = p.alpha ?? 1; for (let i = 0; i + 1 < p.t.length; i++, k++) { for (let j = 0; j < 3; j++) { a0.array[3 * k + j] = p.xyz[3 * i + j]; a1.array[3 * k + j] = p.xyz[3 * i + 3 + j]; } aT.array[2 * k] = p.t[i]; aT.array[2 * k + 1] = p.t[i + 1]; aColor.array.set(c, 4 * k); aColor.array[4 * k + 3] = al; aW.array[k] = 1; } }
    this._done(k);
  }
}
export class Rays extends Quads {
  /** list: { a, b (arrays or Vector3), color, alpha, w (width factor) } */
  set(list) {
    this._room(list.length); const { a0, a1, aT, aColor, aW } = this.geometry.attributes, xyz = v => v.isVector3 ? [v.x, v.y, v.z] : v;
    list.forEach((r, k) => { a0.array.set(xyz(r.a), 3 * k); a1.array.set(xyz(r.b), 3 * k); aT.array[2 * k] = 0; aT.array[2 * k + 1] = 1; aColor.array.set(linear(r.color), 4 * k); aColor.array[4 * k + 3] = r.alpha ?? 1; aW.array[k] = r.w ?? 1; }); this._done(list.length);
  }
}

// The paper's DRO-B orbit continued on both sides of its cycle, only to show the closed 3:2 figure in the Earth-Moon frame (HPOP, work/orbit_stage/paper_orbit_extension.py).
// Geocentric ICRF, int16 times km, one sample every step ms from t0.
export const PAPER_B_EXT = { step: 3 * 3600000, km: 16, parts: [{ t0: 1751443200000, xyz: 'us3vSvgzEcz/Sb0zb8oESXsz1sj+RzAzRsfsRt0yvsXQRYMyQMSpRCAyy8J4Q7YxX8E9QkUx/r/3QMswp76nP0owWr1OPsIvGLzqPDIv4bp+O5outbkHOvstlbiIOFQtgbf/NqYsebZtNfErfrXSMzQrkLQvMnAqr7ODMKQp27LPLtEoFrITLfcnX7FOKxYntrCCKS4mHbCuJz4lk6/TJUgkGa/xI0ojsK4HIkUiV64XIDkhEK4gHicg2q0jHA0ft60gGu0dp60XGMYcqq0IFpgbwq31E2Qa7q3cESkZL66/D+cXhq6fDaAW9K56C1IVeq9TCf4TF7ApB6QSzrD8BEQRnrHPAt8PibKgAHUOkLNx/gUNs7RE/JEL9LUX+hgKU7fu95sI0rjI9RoHcrqm85YFNbyL8Q8EGr5374cCJMBt7fwAVMJu63L/q8R76ef9KseY517808nH5dj6p8wL5Fb5ps9m4tn30tLd4GT2LNZz3/n0tNks3przad0O3UnyTOEd3ArxW+Vf2+Hvk+nb2tDu8u2V2t3tcvKV2gztD/fg2mDsvvt82+DreABu3I7rMgW53XDr3Qld34jrbg5b4djr1hKv42HsCRdT5iHt+hpA6RfuoR5s7D/v9SHM75Tw8SRW8xDylSf+9q/z3im6+mn10CuB/jn3bS1LAhr5uS4QBgj7uC/MCf38cTB4Dff+6DASEfIAITGXFOwCIjEEGOME8DBYG9UGjjCRHsAIATCwIaMKTS+yJH4MdS6ZJ08Oey1kKhYQZCwTLdIRMiumL4QT5ikfMisVhCh8NMYWDSe/NlUYhCXoONkZ6iP3OlIbQCLuPL8ciCDMPiAewx6SQHYf8xxBQsEgGRvYQwAiNhlZRTMjShfERlwkVxUaSHolXRNaSYwmXhGGSpQnWg+eS5EoUg2iTIMpRguSTWsqNwlwTkgrJQc7TxssEgXzT+Qs/QKaUKMt5wAvUVgu0f6zUQMvu/wmUqQvpvqIUjwwkfjbUskwfvYdU04xbPRPU8kxXPJyUzsyTvCFU6MyQ+6KUwMzO+yAU1kzN+pnU6czNehBU+szOOYMUyc0P+TJUlo0SuJ5UoU0WuAbUqc0b96wUcA0idw4UdE0qdqzUNk0z9giUNk0+taET9E0LNXZTsA0ZNMjTqg0' }, { t0: 1754698800000, xyz: 'abieOycvPrdQOpMuHrb6OPgtCbWbN1Yt/7M0NqwsAbPFNPwrDrJOM0UrKLHOMYgqTrBHMMMpga+5LvgowK4jLSYoDa6GK04nZ63hKW8m0Kw2KIklRqyEJp0ky6vLJKsjX6sMI7IiAqtGIbMhtap7H64geKqqHaIfS6rTG5AeL6r2GXgdJaoVGFocLKouFjcbRqpDFA0ac6pUEt0Ys6pgEKgXB6tpDm0Wb6tuDC0V7atxCugTgKxxCJ0SKq1uBk0R661qBPkPxK5lAp8Otq9fAEENwrBZ/t8L57FU/HkKKLNQ+g8JhrRO+KIHALZP9jIGmbdV9MAEUblf8ksDKrtw8NUBJb2J7l0AQr+r7Ob+hMHX6m/968MR6fr7eMZZ54f6Lsmz5Rn5Dcwg5K/3Fs+l4kz2TNJD4fL0rdUA4KPzPNnf3mHy+Nzl3S/x4uAX3RDw+OR83AjvOekZ3Bvuo+31207tL/IX3KXs2vaI3CbsmvtN3dfrZgBu3r3rMAXu39zr6gnS4TrshA4Z5Nrs6xLA5rvtDhfC6d3u3hoT7T7wTx6o8NbxViFx9J/z8CNi+JL1GiZp/KX31id8AM/5KSmNBAv8GSqTCFD+riqGDJgA7iphEOAC4iofFCIFkSq9F10HAio4G40JPCmQHrALRSjDIcUNIifSJMwP2CW9J8MRbCSDKqoT4SInLYEVOyGoL0cXfR8HMv0Yqh1FNKMaxRtkNjgczxljOL0dyxdEOjIfuxUIPJggoBOwPe4hexE8PzUjTw+uQG0kHQ0FQpcl5ApEQ7ImqAhqRMAnZwZ4Rb8oJQRwRrEp4AFQR5Uqm/8cSG0rVf3RSDgsD/tzSfYsyvgASqgth/Z5Sk0uRfTgSucuB/I0S3Uvy+92S/gvku2mS28wXevES9swLenSSzwxAefQS5Mx2uS9S98xuOKaSyAynOBpS1cyhd4oS4UyddzYSqgybNp6SsEyadgOStEybdaUSdcyedQMSdQyjNJ4SMgyp9DWR7Iyy84oR5Qy9sxtRmwyKsumRTwyZ8nTRAMyrcf0Q8Ix/MUKQ3gxVcQVQiYxt8IUQcwwJMEJQGkwmr/zPv8vG77TPYwvp7ypPBIvPbt1O48u37k2OgYujLjvOHQtRbeeN9ssCbZENjss2rThNJMrtrN1M+QqoLIAMi4qlrGEMHApmrD/Lqwoqq9yLeEnya7dKw4n9a1BKjUmMK2dKFYleazzJm8k' }] };
