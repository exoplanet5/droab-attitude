// Low-poly spacecraft for the orbit stage, from the same geometry as spacecraft.js: bus, antennas, both bent wings in any panel state.
//   const kit = lowPolyKit(D.geometry, 'A');  const m = kit.make();  scene.add(m.group)
//   m.setWing(from, to, f)   wing pose between two panel states;  m.wings() = points along both wings;  m.sun = scene direction of the Sun;  m.antenna(1 | 2) = body-frame place of that antenna
// One shader with vertex colours: every model has its own Sun, because in a rotating frame each dwell has its own epoch.
// The two link antennas are drawn 1.6 times larger than in the detailed model, otherwise they vanish at this size.
import * as THREE from 'three';

const V = a => new THREE.Vector3(a[0], a[1], a[2]), lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const TONE = { A: { bus: lin('#dd8a35'), trim: lin('#8f5420') }, B: { bus: lin('#d9b45c'), trim: lin('#8a7236') }, dish: lin('#eef1f4'), back: lin('#a9b1ba'), metal: lin('#c3cad2'), dark: lin('#3a4048'), panelBack: lin('#8b8f94') };
const PLAIN = 0, FOIL = 1, CELLS = 2, DEAD = 3;

/** Triangle soup with flat normals: position, normal, colour, kind, uv, cell counts. */
class Soup {
  constructor() { this.p = []; this.n = []; this.c = []; this.k = []; }
  tri(a, b, c, col, kind = PLAIN, uv = [0, 0, 0, 0, 0, 0]) { const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize(); [a, b, c].forEach((v, i) => { this.p.push(v.x, v.y, v.z); this.n.push(n.x, n.y, n.z); this.c.push(...col); this.k.push(kind, uv[2 * i], uv[2 * i + 1]); }); }
  quad(a, b, c, d, col, kind) { this.tri(a, b, c, col, kind, [0, 0, 1, 0, 1, 1]); this.tri(a, c, d, col, kind, [0, 0, 1, 1, 0, 1]); }
  /** Box from centre and three half axes; kinds/cols per face [+u -u +v -v +w -w] */
  box(o, u, v, w, col, kind = PLAIN, front = null) {
    const at = (i, j, k) => o.clone().addScaledVector(u, i).addScaledVector(v, j).addScaledVector(w, k); const q = (a, b, c, d, cc = col, kk = kind) => this.quad(a, b, c, d, cc, kk);
    q(at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), at(1, -1, 1)); q(at(-1, 1, -1), at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1)); q(at(1, 1, -1), at(-1, 1, -1), at(-1, 1, 1), at(1, 1, 1)); q(at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1));
    if (front) q(at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1), front.col, front.kind); else q(at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)); q(at(-1, 1, -1), at(1, 1, -1), at(1, -1, -1), at(-1, -1, -1));
  }
  rod(a, b, r, col) { const d = b.clone().sub(a), h = d.length() / 2; d.normalize(); const x = (Math.abs(d.x) < .8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(d).normalize(), y = d.clone().cross(x); this.box(a.clone().add(b).multiplyScalar(.5), x.multiplyScalar(r), y.multiplyScalar(r), d.multiplyScalar(h), col); }
  /** Surface of revolution about axis at o: profile [[r, h], ...]; both sides */
  turn(o, axis, prof, n, col, inner = null) {
    const d = axis.clone().normalize(), x = (Math.abs(d.x) < .8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(d).normalize(), y = d.clone().cross(x), at = ([r, h], i) => { const a = 2 * Math.PI * i / n; return o.clone().addScaledVector(x, r * Math.cos(a)).addScaledVector(y, r * Math.sin(a)).addScaledVector(d, h); };
    for (let k = 0; k + 1 < prof.length; k++) for (let i = 0; i < n; i++) { const a = at(prof[k], i), b = at(prof[k], i + 1), c = at(prof[k + 1], i + 1), e = at(prof[k + 1], i); if (prof[k][0] > 1e-6) this.tri(a, b, c, col); if (prof[k + 1][0] > 1e-6) this.tri(a, c, e, col); if (inner) { if (prof[k][0] > 1e-6) this.tri(a, c, b, inner); if (prof[k + 1][0] > 1e-6) this.tri(a, e, c, inner); } }
  }
  geometry() { const g = new THREE.BufferGeometry(); for (const [k, a, n] of [['position', this.p, 3], ['normal', this.n, 3], ['tone', this.c, 3], ['kind', this.k, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); return g; }
}

const VERT = /* glsl */`
attribute vec3 tone; attribute vec3 kind; varying vec3 vN; varying vec3 vTone; varying vec3 vKind; varying vec3 vView;
void main() { vN = normalize(mat3(modelMatrix) * normal); vTone = tone; vKind = kind; vec4 w = modelMatrix * vec4(position, 1.0); vView = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = /* glsl */`
uniform vec3 sun; uniform float gain; varying vec3 vN; varying vec3 vTone; varying vec3 vKind; varying vec3 vView;
float line(float x, float n, float w) { float f = abs(fract(x * n - 0.5) - 0.5) / n, p = fwidth(x); return (1.0 - smoothstep(w, w + 1.2 * p, f)) * clamp(1.6 - 4.0 * p * n, 0.0, 1.0); }
float border(vec2 uv, float px) { vec2 e = min(uv, 1.0 - uv) / max(fwidth(uv), vec2(1e-5)); return 1.0 - smoothstep(px - 0.5, px + 0.5, min(e.x, e.y)); }
void main() {
  vec3 N = normalize(vN), E = normalize(vView); float c = dot(N, sun), d = max(c, 0.0); vec3 col; vec2 uv = vKind.yz;
  if (vKind.x > 1.5) {                                                      // solar cells: dark blue, brighter with the Sun on them
    float on = smoothstep(-0.02, 0.12, c), live = vKind.x < 2.5 ? 1.0 : 0.0; vec3 base = mix(vec3(0.075, 0.075, 0.08), vec3(0.016, 0.058, 0.30), live);
    col = base * (0.45 + 1.35 * d); float grid = max(line(uv.x, 6.0, 0.004), line(uv.y, 4.0, 0.006)); col = mix(col, mix(vec3(0.10), vec3(0.16, 0.30, 0.62), live) * (0.35 + d), grid * 0.7);
    vec3 H = normalize(sun + E); col += on * live * vec3(0.30, 0.42, 0.70) * pow(max(dot(N, H), 0.0), 26.0) * 0.55;
    col = mix(col, vec3(0.50, 0.57, 0.68) * (0.40 + 0.75 * d), border(uv, 1.0) * 0.9);
  } else {
    float sky = 0.5 + 0.5 * N.y; col = vTone * (0.17 + 0.10 * sky + 0.95 * d);
    if (vKind.x > 0.5) { col *= 1.0 - 0.5 * border(uv, 1.0); vec3 H = normalize(sun + E); col += vTone * 0.5 * pow(max(dot(N, H), 0.0), 18.0); }
  }
  gl_FragColor = vec4(col * gain, 1.0);
  #include <colorspace_fragment>
}`;

export function lowPolyKit(geometry, sat) {
  const d = geometry['dro_' + sat.toLowerCase()], T = TONE[sat], [X, Y, Z] = d.bus.size, body = new Soup(), part = n => d.parts.find(p => p.name === n), z1 = d.parts.find(p => p.antenna === 'z1'), z2 = d.parts.find(p => p.antenna === 'z2'), GROW = 1.6;
  body.box(new THREE.Vector3(), new THREE.Vector3(X / 2, 0, 0), new THREE.Vector3(0, Y / 2, 0), new THREE.Vector3(0, 0, Z / 2), T.bus, FOIL);
  const dish = (p, k) => { const o = V(p.pos), a = V(p.axis), r = p.r * k, h = p.h * k, e = p.depth * k; body.turn(o, a, [[r * .28, 0], [r * .22, h - e * .6]], 10, TONE.metal); body.turn(o, a, [[1e-7, h - e], [r * .55, h - e * .72], [r, h]], 20, TONE.back, TONE.dish); body.rod(o.clone().addScaledVector(a, h - e), o.clone().addScaledVector(a, h + p.feed * k), r * .05, TONE.dark); body.turn(o, a, [[1e-7, h + p.feed * k * .8], [r * .16, h + p.feed * k * .9], [1e-7, h + p.feed * k * 1.1]], 8, TONE.metal); };
  const hga = part('high-gain dish'); if (hga) dish(hga, 1.12); dish(z1, hga ? 1.25 : GROW * 1.25); dish(z2, GROW);
  const dome = part('dome'); if (dome) body.turn(V(dome.pos), V(dome.axis), Array.from({ length: 6 }, (_, i) => [Math.max(1e-7, dome.r * Math.cos(i * Math.PI / 10)), dome.r * Math.sin(i * Math.PI / 10)]), 18, TONE.dish);
  for (const p of d.parts.filter(p => p.style === 'cup' || p.style === 'foot')) body.turn(V(p.pos), V(p.axis), [[p.r * .6, 0], [p.r, p.h], [1e-7, p.h]], 8, TONE.metal);
  const pay = d.parts.find(p => p.payload); if (pay) body.turn(V(pay.pos), V(pay.axis), [[pay.r * 1.3, 0], [pay.r * 1.3, pay.h], [1e-7, pay.h * .8]], 12, TONE.dark);
  const wing = w => {
    const s = new Soup(), O = V(w.root), rel = p => V(p).sub(O), H = .014; for (const p of w.panels) { const c = p.corners.map(rel), n = V(p.n_cell), u = c[1].clone().sub(c[0]).multiplyScalar(.5), v = c[3].clone().sub(c[0]).multiplyScalar(.5), flip = u.clone().cross(v).dot(n) < 0; if (flip) v.negate(); s.box(c[0].clone().add(c[2]).multiplyScalar(.5), u, v, n.clone().multiplyScalar(H), TONE.panelBack, PLAIN, { col: TONE.panelBack, kind: p.live ? CELLS : DEAD }); }
    const y = w.yoke; for (const [a, b] of [y.arm, y.bar, ...y.links, y.brace]) s.rod(rel(a), rel(b), y.r * 1.5, TONE.metal); const q = w.panels.map(p => p.corners.map(rel)), h = V(w.hinge).multiplyScalar(d.panel_size.along_hinge * .4), m = [q[0][1].clone().add(q[0][2]).multiplyScalar(.5), q[1][0].clone().add(q[1][3]).multiplyScalar(.5)]; for (const e of [-1, 1]) s.rod(m[0].clone().addScaledVector(h, e), m[1].clone().addScaledVector(h, e), .013, TONE.metal); return s.geometry();
  };
  const geo = { bus: body.geometry(), pY: wing(d.wings.pY), mY: wing(d.wings.mY) }, root = { pY: V(d.wings.pY.root), mY: V(d.wings.mY.root) }, st = d.states, tip = (p, k) => V(p.pos).addScaledVector(V(p.axis), p.h * k), at = { 1: hga ? tip(hga, 1.6) : tip(z1, 2), 2: tip(z2, 2) };
  const edge = Object.fromEntries(['pY', 'mY'].map(k => { const c = d.wings[k].panels[1].corners, O = V(d.wings[k].root), mid = (a, b) => V(c[a]).add(V(c[b])).multiplyScalar(.5).sub(O); return [k, [mid(0, 3), mid(1, 2)]]; }));      // inner and outer edge of the outer panel, from the wing root
  return {
    antenna: k => at[k],
    make() {
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, uniforms: { sun: { value: new THREE.Vector3(1, 0, 0) }, gain: { value: 1 } } }); mat.side = THREE.FrontSide;
      const group = new THREE.Group(), w = { pY: new THREE.Mesh(geo.pY, mat), mY: new THREE.Mesh(geo.mY, mat) }, bus = new THREE.Mesh(geo.bus, mat), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), va = new THREE.Vector3(); group.add(bus, w.pY, w.mY); for (const m of [bus, w.pY, w.mY]) m.frustumCulled = false;
      return { group, material: mat, sun: mat.uniforms.sun.value, gain: mat.uniforms.gain,
        setWing(i, j = i, f = 1) { const a = st[i], b = st[j]; for (const k of ['pY', 'mY']) { qa.fromArray(a.wing_quat[k]).normalize(); qb.fromArray(b.wing_quat[k]).normalize(); w[k].quaternion.slerpQuaternions(qa, qb, f); w[k].position.copy(root[k]).add(va.fromArray(a.wing_offset[k]).lerp(V(b.wing_offset[k]), f)); } },
        /** Body-frame points along both wings in the present pose: [[root, bend, tip], [root, bend, tip]] */
        wings() { return ['pY', 'mY'].map(k => [w[k].position.clone(), ...edge[k].map(p => p.clone().applyQuaternion(w[k].quaternion).add(w[k].position))]); },
        dispose() { mat.dispose(); } };
    },
    dispose() { for (const g of Object.values(geo)) g.dispose(); },
  };
}
