// Module: attview.  The spacecraft close up in its true attitude: Sun, Earth, Moon, panel normal, the two limits as cones, phi and theta.
// Everything lies on one sphere of directions of radius R round the body.  Power is fine while the Sun stays inside the ring of phi_max round n,
// the link is fine while the Earth stays inside the 72 deg ring round the antenna in use.
// Scene axes as in astro.js: frame (x, y, z) is drawn at (x, z, -y), so the picture has the same directions as the orbit stage.  Unit: H_e (about 1.1 m).
//   views   frame (camera fixed in the frame of the orbit stage), sun, earth, body.  Drag turns, wheel or pinch zooms, double-click resets, key V steps through the views.
//   parts   Line (screen-space wide line, faint where the body hides it), Shell (cone or cap), Labels (2D canvas, no overlaps), AttitudeStage
import * as THREE from 'three';
import { buildSpacecraft, dressMaterials, makeEnvironment } from './spacecraft.js';
import { COL, DAY, FONT, FRAMES, MARK, clamp, el, fmtDay, hiCanvas, num, segColor, segmented } from './util.js';
import { D2R, RE_KM, RM_KM, bodyToScene, cross, dot, earthRotation, qConj, qFromMat, qMul, qRot, toScene, unit } from './astro.js';

const R = 2.08, DISC = 2.25, AX = 1.28;                       // sphere of directions, distance of the discs, length of the body axes
const Y = new THREE.Vector3(0, 1, 0), Q_GLOBE = [Math.SQRT1_2, 0, 0, Math.SQRT1_2], RED = COL.critical;
const VIEWS = {                                             // az, el: camera position in the axes of the view (deg); fov in deg, small = nearly parallel rays
  frame: { az: 52, el: 21, fov: 24, size: 2.42 }, sun: { az: 0, el: 0, fov: 3, size: 2.38 }, earth: { az: 0, el: 0, fov: 3, size: 2.38 }, body: { az: 0, el: 0, fov: 24, size: 2.42 },
};
const BODY_DIR = { A: [-.93, .16, -.33], B: [.9, .24, -.36] };                // body-fixed view: both wings seen, cells towards the camera
const v3 = a => new THREE.Vector3(a[0], a[1], a[2]);
const ease = f => f < .5 ? 4 * f * f * f : 1 - (2 - 2 * f) ** 3 / 2;

// ---------------------------------------------------------------- wide lines
const LINE_V = `uniform float width; uniform vec2 res; uniform float dash; attribute vec3 a; attribute vec3 b; attribute vec2 s; varying float vS;
  void main() { vec4 A = modelViewMatrix * vec4(a, 1.), B = modelViewMatrix * vec4(b, 1.); vec4 p = projectionMatrix * A, q = projectionMatrix * B;
    vec2 d = (q.xy / q.w - p.xy / p.w) * res; d = length(d) > 1e-6 ? normalize(d) : vec2(1., 0.); vec4 c = position.y < .5 ? p : q; vS = position.y < .5 ? s.x : s.y;
    c.xy += (vec2(-d.y, d.x) * position.x * width + d * (position.y - .5) * .7) / res * c.w; gl_Position = c; }`;
const LINE_F = `uniform vec3 color; uniform float opacity; uniform float dash; uniform float fade; varying float vS;
  void main() { if (dash > 0. && fract(vS / dash) > .55) discard; gl_FragColor = vec4(color, opacity * mix(1., clamp(vS, 0., 1.), fade));
    #include <colorspace_fragment>
  }`;
/** Line through points in local coordinates, constant width in CSS pixels.  Drawn twice: full where it is free, faint where the body hides it. */
class Line {
  constructor(n, { color, width = 1.6, opacity = 1, hidden = .22, dash = 0, fade = 0, order = 10 }) {
    const g = this.g = new THREE.InstancedBufferGeometry(); g.setIndex([0, 1, 2, 2, 1, 3]); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    const at = (name, k) => { const x = new THREE.InstancedBufferAttribute(new Float32Array(n * k), k); g.setAttribute(name, x); return x; }; this.a = at('a', 3); this.b = at('b', 3); this.s = at('s', 2); g.instanceCount = 0;
    const mat = (op, func) => new THREE.ShaderMaterial({ uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: op }, width: { value: width }, dash: { value: dash }, fade: { value: fade }, res: Line.res }, vertexShader: LINE_V, fragmentShader: LINE_F, transparent: true, depthWrite: false, depthFunc: func, side: THREE.DoubleSide });
    this.front = mat(opacity, THREE.LessEqualDepth); this.back = mat(opacity * hidden, THREE.GreaterDepth); this.hidden = hidden; this.obj = new THREE.Group(); this.meshes = [this.front, this.back].map(m => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; this.obj.add(o); return o; });
  }
  points(P) { const n = Math.min(P.length - 1, this.a.count); for (let i = 0; i < n; i++) { this.a.setXYZ(i, ...P[i]); this.b.setXYZ(i, ...P[i + 1]); this.s.setXY(i, i / n, (i + 1) / n); } this.g.instanceCount = Math.max(0, n); this.a.needsUpdate = this.b.needsUpdate = this.s.needsUpdate = true; return this; }
  set visible(v) { this.obj.visible = v; }
  get visible() { return this.obj.visible; }
  style({ color, opacity, width }) { for (const m of [this.front, this.back]) { if (color) m.uniforms.color.value.set(color); if (width) m.uniforms.width.value = width; } if (opacity != null) { this.front.uniforms.opacity.value = opacity; this.back.uniforms.opacity.value = opacity * this.hidden; } return this; }
}
Line.res = { value: new THREE.Vector2(1, 1) };
const CIRCLE = Array.from({ length: 145 }, (_, i) => [Math.cos(i * Math.PI / 72), 0, Math.sin(i * Math.PI / 72)]);
/** Ring of half-angle h (deg) round a direction, on the sphere R. */
class Ring extends Line {
  constructor(o) { super(144, o); this.points(CIRCLE); }
  put(dir, h, r = R) { this.dir = dir; this.h = h; this.r = r; const c = Math.cos(h * D2R), s = Math.sin(h * D2R); this.obj.position.copy(dir).multiplyScalar(r * c); this.obj.quaternion.setFromUnitVectors(Y, dir); this.obj.scale.set(r * s, 1, r * s); return this; }
  at(i, n) { const a = 2 * Math.PI * i / n; return new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).applyMatrix4(this.obj.matrixWorld); }
}

// ---------------------------------------------------------------- cone and cap surfaces
const SHELL_V = `uniform float half_; uniform float rad; uniform float cap; varying float vS; varying vec3 vN; varying vec3 vP;
  void main() { float a = position.x, s = position.y, h = half_ * mix(1., s, cap), r = rad * mix(s, 1., cap); vec3 p = r * vec3(sin(h) * cos(a), cos(h), sin(h) * sin(a)); vS = s;
    vec3 n = mix(vec3(cos(h) * cos(a), -sin(h), cos(h) * sin(a)), vec3(sin(h) * cos(a), cos(h), sin(h) * sin(a)), cap); vN = normalMatrix * n; vec4 e = modelViewMatrix * vec4(p, 1.); vP = e.xyz; gl_Position = projectionMatrix * e; }`;
const SHELL_F = `uniform vec3 color; uniform float fill; uniform float limb; uniform float cap; varying float vS; varying vec3 vN; varying vec3 vP;
  void main() { float k = 1. - abs(dot(normalize(vN), normalize(vP))), a = mix(fill * vS * vS, fill * (.35 + .65 * vS * vS), cap) + limb * k * k * k; gl_FragColor = vec4(color, a);
    #include <colorspace_fragment>
  }`;
function shell(cap, color, order) {
  const na = 96, ns = 16, P = [], I = []; for (let j = 0; j <= ns; j++) for (let i = 0; i <= na; i++) P.push(2 * Math.PI * i / na, j / ns, 0); for (let j = 0; j < ns; j++) for (let i = 0; i < na; i++) { const k = j * (na + 1) + i; I.push(k, k + 1, k + na + 1, k + 1, k + na + 2, k + na + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { half_: { value: .5 }, rad: { value: R }, cap: { value: cap }, color: { value: new THREE.Color(color) }, fill: { value: .1 }, limb: { value: 0 } }, vertexShader: SHELL_V, fragmentShader: SHELL_F, transparent: true, depthWrite: false, side: THREE.DoubleSide })); m.frustumCulled = false; m.renderOrder = order;
  m.put = (dir, h) => { m.quaternion.setFromUnitVectors(Y, dir); m.material.uniforms.half_.value = h * D2R; return m; }; m.look = (c, fill, limb = 0) => { const u = m.material.uniforms; u.color.value.set(c); u.fill.value = fill; u.limb.value = limb; }; return m;
}

// ---------------------------------------------------------------- stars, turned with the frame
function sky(hip) {
  const dec = (s, T) => new T(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer), S = hip.stars, ra = dec(S.ra, Uint16Array), de = dec(S.dec, Int16Array), mag = dec(S.mag, Int16Array), n = hip.n ?? S.n, p = new Float32Array(3 * n), z = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) { const a = ra[i] * S.units.deg * D2R, d = de[i] * S.units.deg * D2R, m = mag[i] * S.units.mag; p.set(toScene([Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]), 3 * i); z[2 * i] = clamp(.62 * (6.6 - m), .9, 4.2); z[2 * i + 1] = clamp(.14 + .13 * (6.2 - m), .12, .85); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('look', new THREE.BufferAttribute(z, 2));
  const m = new THREE.ShaderMaterial({ uniforms: { dpr: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false, vertexShader: `attribute vec2 look; uniform float dpr; varying vec2 vL; void main() { vL = look; gl_PointSize = (look.x + 1.4) * dpr; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec2 vL; void main() { float r = length(gl_PointCoord - .5) * (vL.x + 1.4), a = vL.y * (1. - smoothstep(vL.x * .5 - .4, vL.x * .5 + .6, r)); if (a < .004) discard; gl_FragColor = vec4(.86, .9, 1., a); }` });
  const o = new THREE.Points(g, m); o.frustumCulled = false; return o;
}

// ---------------------------------------------------------------- globes and the Sun
const GLOBE_V = `varying vec2 vUv; varying vec3 vN; void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
function globe(map, night, sun, rend) {
  const tex = img => { const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; return t; }, u = { map: { value: tex(map) }, night: { value: night ? tex(night) : null }, sun: { value: sun } };
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ uniforms: u, vertexShader: GLOBE_V, fragmentShader: `uniform sampler2D map; ${night ? 'uniform sampler2D night;' : ''} uniform vec3 sun; varying vec2 vUv; varying vec3 vN;
    void main() { float c = dot(normalize(vN), sun); vec3 d = texture2D(map, vUv).rgb; vec3 col = d * (${night ? '.12 + 2.3' : '.10 + 1.8'} * pow(max(c, 0.), .7)); ${night ? 'col += texture2D(night, vUv).rgb * 1.2 * (1. - smoothstep(-.2, 0., c));' : ''} gl_FragColor = vec4(col, 1.);
      #include <colorspace_fragment>
    }` })); m.ready = cb => { for (const x of [u.map, u.night]) { const t = x.value; if (!t) continue; const f = () => { t.needsUpdate = true; cb(); }; if (t.image.complete && t.image.naturalWidth) f(); else t.image.addEventListener('load', f, { once: true }); } }; return m;
}
function glow() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), q = g.createRadialGradient(64, 64, 0, 64, 64, 64); for (const [s, a] of [[0, 'rgba(255,255,245,1)'], [.2, 'rgba(255,246,205,1)'], [.27, 'rgba(255,222,120,.55)'], [.5, 'rgba(255,205,90,.15)'], [1, 'rgba(255,200,90,0)']]) q.addColorStop(s, a); g.fillStyle = q; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); s.renderOrder = 9; return s;
}

// ---------------------------------------------------------------- labels: placed one by one by weight, never on top of each other, of the overlays or outside the pane
const ANG = [0, 24, -24, 50, -50, 82, -82, 120, -120, 180].map(a => a * D2R), DIST = [7, 15, 26, 40, 58, 80];
class Labels {
  constructor(host) { this.c = hiCanvas(host, 'fill.lab'); this.old = new Map(); this.boxes = []; }
  /** items: { id, text, color, bold, small, anchors: [{ x, y, dx, dy, cost }], gap, must }; blocks: rectangles [x0, y0, x1, y1]; lines: segments [x0, y0, x1, y1]; discs: [x, y, r, cost] */
  draw(items, blocks, lines, discs, dt) {
    const { g, w, h } = this.c; g.clearRect(0, 0, w, h); g.textBaseline = 'middle'; g.lineJoin = 'round'; const placed = [], shown = [], k = dt ? 1 - Math.exp(-dt / 70) : 1; let moving = false;
    const lap = (a, b, p = 0) => Math.max(0, Math.min(a[2], b[2] + p) - Math.max(a[0], b[0] - p)) * Math.max(0, Math.min(a[3], b[3] + p) - Math.max(a[1], b[1] - p));
    const cuts = (b, s) => { let t0 = 0, t1 = 1; const d = [s[2] - s[0], s[3] - s[1]]; for (let i = 0; i < 2; i++) { const lo = b[i], hi = b[i + 2], p = s[i]; if (Math.abs(d[i]) < 1e-6) { if (p < lo || p > hi) return 0; continue; } let a = (lo - p) / d[i], c = (hi - p) / d[i]; if (a > c) [a, c] = [c, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 >= t1) return 0; } return (t1 - t0) * Math.hypot(d[0], d[1]); };
    for (const it of items) {
      g.font = `${it.bold ? 700 : 400} ${it.small ? 10.5 : 11.5}px ${FONT}`; const tw = g.measureText(it.text).width + 2, th = it.small ? 13 : 14, was = this.old.get(it.id); let best = null;
      it.anchors.forEach((a, ai) => { const base = Math.atan2(a.dy, a.dx); for (let i = 0; i < ANG.length; i++) for (let j = 0; j < DIST.length; j++) {
        const q = base + ANG[i], ux = Math.cos(q), uy = Math.sin(q), rr = (it.gap || 0) + DIST[j], cx = a.x + ux * rr + Math.sign(Math.round(ux * 20)) * Math.min(1, Math.abs(ux) * 1.6) * tw / 2, cy = a.y + uy * (rr + th / 2), b = [cx - tw / 2, cy - th / 2, cx + tw / 2, cy + th / 2];
        let hard = 0; for (const p of placed) hard += lap(b, p, 3); for (const p of blocks) hard += lap(b, p, 3); hard += Math.max(0, 6 - b[0]) * 40 + Math.max(0, b[2] - w + 6) * 40 + Math.max(0, 4 - b[1]) * 40 + Math.max(0, b[3] - h + 4) * 40;
        let c = hard * 50 + (a.cost || 0) + Math.abs(ANG[i]) * 7 + DIST[j] * .55; for (const s of lines) c += 1.1 * cuts(b, s); for (const s of discs) { const dx = Math.max(b[0] - s[0], 0, s[0] - b[2]), dy = Math.max(b[1] - s[1], 0, s[1] - b[3]); if (dx * dx + dy * dy < s[2] * s[2]) c += s[3] || 30; }
        if (was && was.ai === ai && was.i === i && was.j === j) c -= 11; if (!best || c < best.c) best = { c, hard, ai, i, j, ox: cx - a.x, oy: cy - a.y, a, b };
      } });
      if (!best || best.hard > 1) { this.old.delete(it.id); continue; } placed.push(best.b); if (was) { best.sx = was.sx + (best.ox - was.sx) * k; best.sy = was.sy + (best.oy - was.sy) * k; if (Math.hypot(best.sx - best.ox, best.sy - best.oy) > .3) moving = true; else { best.sx = best.ox; best.sy = best.oy; } } else { best.sx = best.ox; best.sy = best.oy; } this.old.set(it.id, best); shown.push([it, best, tw, th]);
    }
    // a label on its way to a new place jumps there when it would cross another one
    const live = b => [b.a.x + b.sx - b.w / 2, b.a.y + b.sy - b.h / 2, b.a.x + b.sx + b.w / 2, b.a.y + b.sy + b.h / 2]; for (const [, b, tw, th] of shown) { b.w = tw; b.h = th; } const way = b => b.sx !== b.ox || b.sy !== b.oy;
    for (let again = true; again;) { again = false; for (const [, b] of shown) { if (!way(b)) continue; const p = live(b); if (shown.some(([, c]) => c !== b && lap(p, live(c)) > 0) || blocks.some(c => lap(p, c) > 0)) { b.sx = b.ox; b.sy = b.oy; again = true; } } }
    for (const [it, b, tw, th] of shown) if (DIST[b.j] > 20) {      // leader
      const x = b.a.x + b.sx, y = b.a.y + b.sy, ex = clamp(b.a.x, x - tw / 2, x + tw / 2), ey = clamp(b.a.y, y - th / 2, y + th / 2), d = Math.hypot(ex - b.a.x, ey - b.a.y), s = ((it.gap || 0) + 2) / (d || 1); if (d < 8) continue; g.strokeStyle = it.color; g.globalAlpha = .45; g.lineWidth = 1; g.beginPath(); g.moveTo(b.a.x + (ex - b.a.x) * s, b.a.y + (ey - b.a.y) * s); g.lineTo(ex, ey); g.stroke(); g.globalAlpha = 1;
    }
    for (const [, b, tw, th] of shown) { g.fillStyle = 'rgba(4,6,12,.6)'; g.beginPath(); g.roundRect(b.a.x + b.sx - tw / 2 - 2, b.a.y + b.sy - th / 2 - .5, tw + 4, th + 1, 3); g.fill(); }
    for (const [it, b, tw] of shown) { g.font = `${it.bold ? 700 : 400} ${it.small ? 10.5 : 11.5}px ${FONT}`; const x = b.a.x + b.sx - tw / 2 + 1, y = b.a.y + b.sy + .5; g.strokeStyle = 'rgba(4,6,12,.86)'; g.lineWidth = 3.5; g.strokeText(it.text, x, y); g.fillStyle = it.color; g.fillText(it.text, x, y); }
    this.boxes = shown.map(([it, b]) => ({ id: it.id, text: it.text, box: live(b) })); this.dropped = items.filter(i => !shown.some(s => s[0] === i)).map(i => i.id); for (const id of [...this.old.keys()]) if (!items.some(i => i.id === id)) this.old.delete(id); return moving;
  }
}

// ---------------------------------------------------------------- the stage
export class AttitudeStage {
  constructor(host, D, bus) {
    Object.assign(this, { host, D, bus, view: 'frame', on: { cones: true, vectors: true, axes: false }, off: { az: 0, el: 0, zoom: 1 }, craft: {}, w: 0, h: 0, dirty: false, sel: null }); host.classList.add('att');
    const r = this.r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); r.setClearColor(COL.sky, 1); r.autoClear = false; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.08; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.domElement.className = 'fill gl'; r.domElement.setAttribute('role', 'img'); r.domElement.setAttribute('aria-label', 'Spacecraft in its attitude. Drag to turn, double-click to reset.'); host.append(r.domElement);
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(24, 1, .1, 200); this.env = makeEnvironment(r, { key: 9, fill: 1 }); this.scene.environment = this.env; this.scene.environmentIntensity = .9;
    // light: the Sun with shadows, a soft sky fill and a weak lamp at the camera, so the dark side can be read
    const s = this.sun = new THREE.DirectionalLight(0xfff4e2, 2.9); s.castShadow = true; s.shadow.mapSize.set(2048, 2048); Object.assign(s.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: 1, far: 16 }); s.shadow.bias = -.0005; s.shadow.normalBias = .009; this.lamp = new THREE.DirectionalLight(0xbfd0f0, .34); this.scene.add(s, s.target, new THREE.HemisphereLight(0xbfd0f0, 0x30343f, .42), this.lamp, this.lamp.target);
    this.skyScene = new THREE.Scene(); this.skyCam = new THREE.PerspectiveCamera(46, 1, .1, 10); this.stars = sky(D.assets.hip); this.skyScene.add(this.stars);
    this.body = new THREE.Group(); this.scene.add(this.body); this.sunDir = new THREE.Vector3(1, 0, 0);
    const world = this.world = new THREE.Group(); this.scene.add(world); const add = x => { world.add(x.obj || x); return x; }, seg = o => new Line(1, o).points([[0, 0, 0], [0, 1, 0]]);
    this.earth = add(globe(D.assets.earth, D.assets.night, this.sunDir)); this.moon = add(globe(D.assets.moon, null, this.sunDir)); this.glow = add(glow()); for (const g of [this.earth, this.moon]) g.ready(() => { this.dirty = true; });
    // surfaces and rings
    this.pCone = add(shell(0, COL.sun, 4)); this.pCap = add(shell(1, COL.sun, 5)); this.aCap = add(shell(1, COL.earth, 3)); this.pRing = add(new Ring({ color: COL.sun, width: 2, hidden: .3 })); this.best = add(new Ring({ color: COL.sun, width: 1.1, opacity: .5, dash: 1 / 60, hidden: .4 })); this.flight = add(new Ring({ color: RED, width: 1.4, opacity: .95, dash: 1 / 36, hidden: .45 }));
    this.aRing = add(new Ring({ color: COL.earth, width: 1.5, opacity: .85, hidden: .28 })); this.bRing = add(new Ring({ color: COL.earth, width: 1, opacity: .3, hidden: .4 }));
    this.ghost = Object.fromEntries(['pY', 'mY'].map(k => { const l = new Line(4, { color: '#c3ccd8', width: 1.1, opacity: .6, dash: 1 / 58, hidden: .12 }); this.body.add(l.obj); return [k, l]; }));      // a straight wing, for comparison
    // vectors: shaft of constant width, head of constant size
    const head = new THREE.ConeGeometry(.34, 1, 20).translate(0, -.5, 0), arrow = (color, o = {}) => { const l = seg({ color, width: 2, hidden: .3, ...o }), m = [THREE.LessEqualDepth, THREE.GreaterDepth].map((f, i) => { const x = new THREE.Mesh(head, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: i ? .3 : 1, depthWrite: false, depthFunc: f, toneMapped: false })); x.renderOrder = 11; return x; }), a = { obj: new THREE.Group(), line: l, head: new THREE.Group(), len: R };
      a.head.add(...m); a.obj.add(l.obj, a.head); a.aim = (dir, len = R) => { a.dir = dir.clone(); a.len = len; a.obj.quaternion.setFromUnitVectors(Y, dir); return a; }; a.fit = px => { const h = Math.min(14 * px, a.len * .3); a.head.position.y = a.len; a.head.scale.setScalar(h); l.obj.scale.set(1, a.len - .9 * h, 1); }; return add(a); };
    this.v = { sun: arrow(COL.sun), earth: arrow(COL.earth), n: arrow(COL.normal, { width: 2.2 }), pay: arrow(COL.payload, { width: 3, hidden: .75 }) }; this.toMoon = add(seg({ color: COL.moon, width: 1, opacity: .4 }));
    this.axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]].map((d, i) => { const l = add(seg({ color: '#c4ccd4', width: 1.1, opacity: .8, hidden: .3 })); l.d = d; l.name = ['+X', '+Y', '+Z', '−Z'][i]; return l; }); this.aAxis = add(seg({ color: COL.earth, width: 1.2, opacity: .8, dash: 1 / 26 }));
    this.phi = add(new Line(48, { color: COL.sun, width: 2.4, hidden: .4 })); this.theta = add(new Line(64, { color: COL.earth, width: 1.8, hidden: .35 })); this.turn = add(seg({ color: COL.text, width: 1.4, opacity: .85, dash: 1 / 30 })); this.calm = matchMedia('(prefers-reduced-motion: reduce)'); this.sweep = add(new Line(72, { color: COL.text, width: 1.6, opacity: .7, fade: 1, hidden: .4 }));
    // overlays
    this.labels = new Labels(host);
    this.seg = segmented([['frame', 'Rotating'], ['sun', this._two('Sun view', 'Sun'), 'Seen from the Sun: the cell area that faces it'], ['earth', this._two('Earth view', 'Earth'), 'Seen from the Earth'], ['body', this._two('Body-fixed', 'Body'), 'Camera fixed to the spacecraft: the Sun and the Earth move']], 'frame', v => this.setView(v), 'View'); this.seg.classList.add('hit');
    const chk = (k, name, title) => { const i = el('input', { type: 'checkbox', checked: this.on[k], onchange: () => { this.on[k] = i.checked; this.dirty = true; } }); return el('label.chk.hit', { title }, i, name); };
    this.bar = el('div.over.att-bar', this.seg, el('span.att-gap'), chk('vectors', 'Vectors', 'Directions to the Sun, the Earth and the Moon, panel normal n, antenna axis, angles φ and θ, bend of the wings'), chk('cones', 'Cones', 'Limits: φ max round n for power, 72° round +Z and −Z for the antennas'), chk('axes', 'Axes', 'Body axes X, Y, Z of the paper'));
    this.read = el('div.over.att-read'); this.cap = el('div.over.att-cap'); this.reset = el('button.btn.sm-btn.hit.att-reset', { type: 'button', hidden: true, title: 'Back to the standard view (double-click)', onclick: () => this.home() }, 'Reset view'); host.append(this.bar, this.read, this.cap, this.reset);
    r.domElement.addEventListener('webglcontextrestored', () => { this.env = makeEnvironment(r, { key: 9, fill: 1 }); this.scene.environment = this.env; for (const c of Object.values(this.craft)) for (const [k, m] of Object.entries(c.materials)) if (/^(cells|dead)/.test(k)) { m.envMap = this.env; m.needsUpdate = true; } this.dirty = true; });      // the reflection map lives on the graphics card only
    this._input(r.domElement); this.pose = null; this.tween = null; this.build('A'); setTimeout(() => { try { this.build('B'); } catch (e) { console.error(e); } }, 1500);
  }
  _two(a, b) { const f = document.createDocumentFragment(); f.append(el('span.att-w', a), el('span.att-n', b)); return f; }
  build(sat) {
    if (this.craft[sat]) return this.craft[sat]; const sc = buildSpacecraft(this.D.geometry, sat, { envMap: this.env, anisotropy: Math.min(8, this.r.capabilities.getMaxAnisotropy()) }); dressMaterials(sc);      // the scene's environment is used, it turns with the Sun
    sc.group.traverse(o => { if (o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow = o.receiveShadow = true; }); sc.group.visible = false; this.body.add(sc.group);
    // a light edge round every panel, on the cell side
    for (const k of ['pY', 'mY']) { const w = sc.spec.wings[k], O = v3(w.root); for (const p of w.panels) { const n = v3(p.n_cell).multiplyScalar(.013), c = p.corners.map(q => v3(q).sub(O).add(n).toArray()), l = new Line(4, { color: p.live ? '#a9c2ea' : '#8f959e', width: 1.3, opacity: .95, hidden: 0 }); l.points([...c, c[0]]); sc.wings[k].add(l.obj); } }
    return this.craft[sat] = sc;
  }

  // ---------------------------------------------------------------- views and input
  setView(v) { if (!VIEWS[v]) return; const same = v === this.view; this.view = v; this.seg.set(v); this.off = { az: 0, el: 0, zoom: 1 }; this.labels.old.clear(); this._go(same ? 350 : 650); this._text(); }
  home() { this.setView(this.view); }
  _go(ms) { if (this.calm.matches) this.tween = null; else if (this.pose) this.tween = { q: this.pose.q.clone(), size: this.pose.size, lf: Math.log(this.pose.fov), at: performance.now(), ms }; this.dirty = true; }
  _input(e) {
    const P = new Map(); let gap = 0;
    e.addEventListener('pointerdown', q => { if (q.button) return; e.setPointerCapture(q.pointerId); P.set(q.pointerId, [q.clientX, q.clientY]); this.tween = null; e.classList.add('drag'); if (P.size === 2) { const [a, b] = [...P.values()]; gap = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    e.addEventListener('pointermove', q => { const p = P.get(q.pointerId); if (!p) return; const dx = q.clientX - p[0], dy = q.clientY - p[1]; P.set(q.pointerId, [q.clientX, q.clientY]); if (P.size === 1) { const k = 190 / Math.min(this.w, this.h * 1.4); this.off.az -= dx * k; this.off.el = clamp(this.off.el + dy * k, -88 - this._home().el, 88 - this._home().el); } else { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); this._zoom(gap / d); gap = d; } this.dirty = true; });
    const up = q => { P.delete(q.pointerId); if (!P.size) e.classList.remove('drag'); }; e.addEventListener('pointerup', up); e.addEventListener('pointercancel', up); e.addEventListener('dblclick', () => this.home());
    e.addEventListener('wheel', q => { q.preventDefault(); this.tween = null; this._zoom(Math.exp(clamp(q.deltaY, -120, 120) * .0016)); }, { passive: false });
    addEventListener('keydown', q => { if ((q.key === 'v' || q.key === 'V') && !q.metaKey && !q.ctrlKey && !q.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(q.target.tagName) && !document.querySelector('dialog[open]')) { const k = Object.keys(VIEWS); this.setView(k[(k.indexOf(this.view) + 1) % k.length]); } });
  }
  _zoom(k) { this.off.zoom = clamp(this.off.zoom * k, .28, 1.9); this.dirty = true; }
  _home() { return this.view === 'frame' ? { ...VIEWS.frame, el: this.high ? 47 : VIEWS.frame.el } : VIEWS[this.view]; }
  /** Camera pose of the present view: orientation, half height at the body and field of view. */
  _target() {
    const V = this._home(), o = this.off, m = new THREE.Matrix4(), base = new THREE.Quaternion(), look = (dir, up) => { const z = dir.clone().normalize(), x = up.clone().cross(z).normalize(); return base.setFromRotationMatrix(m.makeBasis(x, z.clone().cross(x), z)); };
    if (this.view === 'frame') look(v3(this.anchor), Y); else if (this.view === 'sun') look(this.sunDir, Y); else if (this.view === 'earth') look(this.v.earth.dir, Y); else { const q = this.body.quaternion; look(v3(BODY_DIR[this.sat]).applyQuaternion(q), new THREE.Vector3(0, 0, 1).applyQuaternion(q)); }
    base.multiply(new THREE.Quaternion().setFromAxisAngle(Y, (V.az + o.az) * D2R)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -(V.el + o.el) * D2R)); return { q: base, size: V.size * o.zoom, fov: V.fov };
  }

  // ---------------------------------------------------------------- contract
  setActive() {}
  resize() { const b = this.host.getBoundingClientRect(), w = Math.round(b.width), h = Math.round(b.height), dpr = Math.min(2, window.devicePixelRatio || 1); if (!w || !h || w === this.w && h === this.h && dpr === this.dpr) return; Object.assign(this, { w, h, dpr }); this.r.setPixelRatio(dpr); this.r.setSize(w, h, false); Line.res.value.set(w, h); this.stars.material.uniforms.dpr.value = dpr; this.labels.c.fit(); this.labels.old.clear(); this.blocks = null; this.dirty = true; this.short = h < 235; this.brief = this.short || w - (this.in || 0) < 430; this.host.classList.toggle('att-short', this.short); this._text(); }
  update(sel) {
    const st = sel.st, F = sel.F, D = this.D, dir = u => v3(toScene(D.eph.dirToFrame(F, u))).normalize(), first = this.sat !== st.sat; this.resize(); if (first || !sel.playing && Math.abs(st.t - this.t) > 1.5 * DAY) this.labels.old.clear(); this.t = st.t; this.sel = sel; this.st = st;      // after a jump the labels start afresh
    const sc = this.build(st.sat); if (first) { for (const [k, c] of Object.entries(this.craft)) c.group.visible = k === st.sat; this.sat = st.sat; this.wing = null; this.lit = null; }
    this.sc = sc; this.body.quaternion.set(...bodyToScene(F, sel.show.q)); this.turning = sel.show.turning; this.F = { key: F.key, R: Float64Array.from(F.R), s: F.s };
    // wings: the blend of the app in playback; after a jump a short one of our own
    const W = sel.show.wing; if (W.f < 1) { this.wing = { from: W.from, to: W.to, f: W.f }; } else if (this.wing && this.wing.to !== W.to) this.wing = { from: this.wing.to, to: W.to, f: 0, at: performance.now() }; else if (!this.wing || !this.wing.at) this.wing = { from: W.to, to: W.to, f: 1 };
    this.sunDir.copy(dir(st.toSun)); this.v.sun.aim(this.sunDir); this.v.earth.aim(dir(st.toEarth)); this.moonDir = dir(st.toMoon); this.toMoon.obj.quaternion.setFromUnitVectors(Y, this.moonDir); this.toMoon.obj.scale.set(1, R, 1);
    // DRO-B, paper cycle: during the payload interval the Moon stands behind the body as seen from the standard place, so the camera sits higher for the whole cycle
    const high = F.key === 'se' && st.sat === 'B' && st.cycle.kind === 'paper'; if (high !== this.high) { const go = this.high != null && this.view === 'frame' && this.pose && !first; this.high = high; if (go) this._go(500); }
    // camera anchor of the frame view: fixed in the frame.  In ECI the Sun walks round once a year, so the camera is set again for each phase cycle
    let a = [-1, 0, 0]; if (F.key === 'eci') { const s = D.eph.sun((st.cycle.t0 + st.cycle.t1) / 2); a = unit([s[0], s[1], 0]); } const an = toScene(a); if (this.anchor && this.view === 'frame' && dot(an, this.anchor) < .9999 && this.pose) { this.anchor = an; this._go(500); } this.anchor = an;
    this.stars.quaternion.set(...qMul(bodyToScene(F, [0, 0, 0, 1]), Q_GLOBE));
    // discs: 4 times their true angular size, at their true directions
    const size = (km, d) => clamp(4 * DISC * km / d, .075, .2); this.earth.position.copy(this.v.earth.dir).multiplyScalar(DISC); this.earth.scale.setScalar(size(RE_KM, st.rangeEarth)); this.moon.position.copy(this.moonDir).multiplyScalar(DISC); this.moon.scale.setScalar(size(RM_KM, st.rangeMoon)); this.glow.position.copy(this.sunDir).multiplyScalar(DISC); this.glow.scale.setScalar(.62);
    this.earth.quaternion.set(...qMul(bodyToScene(F, qConj(qFromMat(earthRotation(st.t)))), Q_GLOBE)); { const x = unit(st.rMoon.map(c => -c)), z0 = [0, -.39777716, .91748206], y = unit(cross(z0, x)), z = cross(x, y); this.moon.quaternion.set(...qMul(bodyToScene(F, qFromMat([x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]])), Q_GLOBE)); }
    // light: from the true Sun, weaker in an eclipse; the reflections turn with it (the lamp of the studio map sits at 6, 7, 5)
    this.sun.position.copy(this.sunDir).multiplyScalar(8); this.sun.intensity = 2.9 * (1 - (st.eclipse ? st.eclipse.max_hidden_fraction : 0)); this.scene.environmentRotation.setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(6, 7, 5).normalize(), this.sunDir)); for (const k of ['cellsP1', 'cellsP2', 'deadP2']) sc.materials[k]?.envMapRotation.copy(this.scene.environmentRotation);
    const lit = st.mode === 'payload' && st.target === 'moon' ? 'payload' : st.antenna === 1 ? 'z1' : 'z2'; if (lit !== this.lit) { sc.setHighlight(lit, lit === 'payload' ? 0x0aac23 : 0x4fc3f7, .5); this.lit = lit; }
    this.powerLevel = st.powerLevel; this.linkLevel = st.linkLevel; this._text(); this.dirty = true;
  }
  frame(now, dt) { if (this.wing?.at) { this.wing.f = clamp((now - this.wing.at) / 700, 0, 1); if (this.wing.f >= 1) this.wing = { from: this.wing.to, to: this.wing.to, f: 1 }; this.dirty = true; } if (this.tween) this.dirty = true; if (!this.dirty || !this.sel || !this.w) return; this.dirty = false; this.render(now, dt); }

  // ---------------------------------------------------------------- caption and readouts
  _text() {
    const st = this.st; if (!st) return; const f = this.F?.key || 'se', key = [st.sat, st.seg, st.panelIndex, st.flight.index, st.level, this.powerLevel, this.linkLevel, !!st.eclipse, this.view, f, this.view === 'sun' ? st.phi.toFixed(2) : this.view === 'earth' ? st.theta.toFixed(1) : '', this.linkLevel ? st.marginTheta.toFixed(1) : '', this.powerLevel ? st.spareA.toFixed(2) + st.marginPhi.toFixed(1) : '', this.short, this.brief, this.turning ? st.seg : ''].join(); if (key === this.textKey) return; this.textKey = key; this.blocks = null;
    const moon = st.target === 'moon', pay = st.mode === 'payload', b = this.seg.children[0]; b.textContent = f === 'eci' ? 'Inertial' : 'Rotating'; b.title = f === 'eci' ? 'Camera fixed to the stars, as in the orbit view; set again for each phase cycle' : `Camera fixed in the ${FRAMES[f].label} frame, as in the orbit view`;
    const br = this.brief, main = pay ? `payload mode · ${moon ? '−X camera tracks the Moon' : '+Z antenna tracks the Earth'}` : `safety mode · ${br ? '' : 'fixed to the stars · '}${st.antennaName} antenna to Earth`;
    const w = this.turning && st.prevSwitch, line = w ? ['', `turning ${num(w.angle, 0)}°, ${w.from} to ${w.to}${w.antennaFrom !== w.antennaTo ? `, ${st.antennaName} antenna takes over` : ''}`] : [st.label, ' ' + main];
    this.cap.replaceChildren(el('div.att-l1', el('i', { style: { background: segColor(st.segment) } }), el('b', line[0]), line[1]), ...this._notes(st).map(([cls, t]) => el(`div.att-l2.${cls}`, t)));
    const top = this.D.sat[st.sat].panelStates.reduce((a, p) => p.eta > a.eta ? p : a); this.read.replaceChildren(...(this.view === 'sun' ? [el('div.att-big', `${num(st.I, 2)} A now`), el('div.att-sub', `need ${st.Imin} A`), el('div.att-sub', `best attitude ${num(st.eta, 2)} A`), ...(top.eta > 1.02 * st.eta ? [el('div.att-sub', `in ${fmtDay(top.t, true).replace(/^\d+ /, '')} ${num(top.eta, 2)} A`)] : [])]
      : this.view === 'earth' ? [el('div.att-big', `θ = ${num(st.theta, 1)}°`), el('div.att-sub', `${st.antennaName} antenna to Earth`), el('div.att-sub', 'limit 72°')] : []));
  }
  _notes(st) {
    const o = [], br = this.brief, say = (l, t) => o.push([l === 'critical' ? 'crit' : 'tight', `${MARK[l]} ${l}: ${t}`]);
    if (st.flightDiffers && st.flight.level) say(st.flight.level, br ? `measured panels allow only ${num(st.flight.phi_max)}°` : `the panels measured ${fmtDay(st.flight.t, true)} allow only ${num(st.flight.phi_max)}°`); else if (this.powerLevel) say(this.powerLevel, st.panel.level ? `${br ? '' : `panels measured ${fmtDay(st.panel.t, true)}, `}${num(st.spareA, 2)} A spare now` : `Sun ${num(st.marginPhi)}° inside the power cone`);
    if (this.linkLevel) say(this.linkLevel, `Earth ${num(st.marginTheta)}° inside the antenna reach`); if (st.eclipse) o.push(['muted', `eclipse by the ${st.eclipse.body}, ${br ? '' : `up to ${num(100 * st.eclipse.max_hidden_fraction, 0)} % of the Sun hidden, `}not in the plan`]); return o.slice(0, 2);
  }

  /** The data panel covers w x h px of the top right corner (0, 0: nothing).  The picture sits in the middle of the rest; labels may use the room under the panel. */
  setCover(w, h) { if (w === this.in && h === this.inH) return; this.in = w; this.inH = h; this.host.style.setProperty('--in', `${w}px`); this.brief = this.short || this.w - w < 430; this.blocks = null; this.labels.old.clear(); this.dirty = true; if (this.sel) this._text(); }

  // ---------------------------------------------------------------- drawing
  _blocks() { if (this.blocks) return this.blocks; const h = this.host.getBoundingClientRect(); const cap = this.cap.getBoundingClientRect(); return this.blocks = [...this.bar.children, ...(this.short ? this.cap.children : []), ...this.read.children, this.reset].filter(e => !e.classList.contains('att-gap')).map(e => { const b = e.getBoundingClientRect(); return [b.left - h.left, b.top - h.top, b.right - h.left, b.bottom - h.top]; }).filter(b => b[2] > b[0]).concat(this.short ? [] : [[0, cap.top + 9 - h.top, this.w, this.h]], this.in ? [[this.w - this.in - 4, 0, this.w, this.inH + 4]] : []); }
  render(now, dt) {
    const { st, sc, cam, v, w, h } = this, free_w = w - (this.in || 0), T = this._target(); let P = T; const q = this.body.quaternion;
    if (this.tween) { const t = this.tween, f = (now - t.at) / t.ms; if (f >= 1) { this.tween = null; this.labels.old.clear(); } else { const e = ease(Math.max(0, f)); P = { q: t.q.clone().slerp(T.q, e), size: t.size + (T.size - t.size) * e, fov: Math.exp(t.lf + (Math.log(T.fov) - t.lf) * e) }; } } this.pose = P;
    // free area between the tool row and the caption; the body sits in its middle
    const B = this._blocks(), sh = this.short, top = sh ? 2 : this.bar.offsetHeight + 8, bot = sh ? 2 : this.cap.offsetHeight - 4, free = Math.max(80, h - top - bot), k = Math.min(free, free_w * .98) / 2 / P.size / h * 2, tan = Math.tan(P.fov * D2R / 2), half = 1 / k;      // half = half height of the whole pane in H_e
    const dist = half / tan; cam.fov = P.fov; cam.aspect = w / h; cam.near = Math.max(.05, dist - 6); cam.far = dist + 8; cam.quaternion.copy(P.q); cam.position.set(0, 0, dist).applyQuaternion(P.q); const side = sh ? .55 * clamp(212 + free / 2 - free_w / 2, 0, Math.max(0, free_w / 2 - free / 2 - 22)) : this.view === 'sun' || this.view === 'earth' ? clamp((free_w - free) / 2 - 6, 0, 74) : 0,      // text column at the left
      sx = this.tween && this.shift != null ? this.shift + (side - this.shift) * .18 : side; this.shift = sx; cam.setViewOffset(w, h, (w - free_w) / 2 - sx, -(top - bot) / 2, w, h); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true); const px = 2 * half / h;      // H_e per CSS pixel at the body
    this.lamp.position.copy(cam.position); const looking = new THREE.Vector3(0, 0, 1).applyQuaternion(P.q), end = d => looking.dot(d) > Math.cos(2.5 * D2R), sunEnd = end(this.sunDir), earthEnd = end(v.earth.dir);

    // at a change of state only the wings slide; normal and allowance are those of the numbers on the page at once
    const W = this.wing, e = W.at ? ease(W.f) : W.f; sc.setWingBlend(W.from, W.to, e); this._ghost(); const phiMax = st.phiMax, n = v3(st.n).applyQuaternion(q).normalize(), z = new THREE.Vector3(0, 0, st.antenna === 1 ? 1 : -1).applyQuaternion(q);
    const { cones, vectors } = this.on, still = !this.turning, pay = st.mode === 'payload', pCol = this.powerLevel === 'critical' ? RED : this.powerLevel === 'tight' ? COL.tight : COL.sun, aCol = this.linkLevel === 'critical' ? RED : this.linkLevel === 'tight' ? COL.tight : COL.earth, flat = this.view === 'sun' && sunEnd ? .25 : 1, hot = this.powerLevel === 'critical' ? 1.7 : 1;
    const forSun = this.view === 'sun' && sunEnd, forEarth = this.view === 'earth' && earthEnd; this.pCone.visible = this.pCap.visible = cones && !forEarth; this.pRing.visible = cones; this.aCap.visible = this.bRing.visible = cones && !forSun; this.aRing.visible = cones;
    this.pCone.put(n, phiMax).look(pCol, .26 * hot * flat, .05 * flat); this.pCap.put(n, phiMax).look(pCol, .10 * hot * flat); this.pRing.put(n, phiMax).style({ color: pCol, width: forEarth ? 1.2 : hot > 1 ? 2.6 : 2, opacity: forEarth ? .4 : 1 }); this.aCap.put(z, st.thetaMax).look(aCol, .022, .10); this.aRing.put(z, st.thetaMax).style({ color: aCol, opacity: forSun ? .3 : .85, width: forSun ? 1 : 1.5 }); this.bRing.put(z.clone().negate(), st.thetaMax);
    // reference rings: the widest allowance of the mission, and the flight state where the plan uses another one
    const top1 = this.D.sat[st.sat].panelStates.reduce((a, p) => p.phi_max > a.phi_max ? p : a), showBest = cones && still && !forEarth && !st.flightDiffers && phiMax < .8 * top1.phi_max; this.best.visible = showBest; if (showBest) this.best.put(n, top1.phi_max);
    const showFlight = cones && still && !forEarth && st.flightDiffers; this.flight.visible = showFlight; if (showFlight) this.flight.put(v3(st.flight.nUnit).applyQuaternion(q), st.flight.phi_max).style({ color: st.flight.level === 'critical' ? RED : COL.tight });
    // vectors
    v.sun.obj.visible = vectors && !sunEnd; v.earth.obj.visible = vectors && !earthEnd && !(pay && st.target === 'earth'); v.n.obj.visible = vectors; v.n.aim(n); v.pay.obj.visible = vectors && pay; if (pay) v.pay.aim(v3(st.payloadBody).applyQuaternion(q)); this.glow.visible = !sunEnd; this.earth.visible = !earthEnd; this.moon.visible = true; this.toMoon.visible = vectors && !(pay && st.target === 'moon'); for (const a of Object.values(v)) a.fit(px);
    for (const a of this.axes) { a.visible = this.on.axes; a.w = v3(a.d).applyQuaternion(q); a.obj.quaternion.setFromUnitVectors(Y, a.w); a.obj.scale.set(1, a.d[1] ? 1.5 : AX, 1); } this.aAxis.visible = vectors && !(pay && st.target === 'earth'); this.aAxis.obj.quaternion.setFromUnitVectors(Y, z); this.aAxis.obj.scale.set(1, R, 1);
    const arc = (l, a, b, r) => { const N = l.a.count, t = a.angleTo(b), s = Math.sin(t), P = []; for (let i = 0; i <= N; i++) { const f = i / N, ka = s > 1e-5 ? Math.sin((1 - f) * t) / s : 1 - f, kb = s > 1e-5 ? Math.sin(f * t) / s : f; P.push([(a.x * ka + b.x * kb) * r, (a.y * ka + b.y * kb) * r, (a.z * ka + b.z * kb) * r]); } l.points(P); return a.clone().add(b).normalize().multiplyScalar(r); };
    this.phi.visible = vectors && still && !forEarth; this.theta.visible = vectors && still && !forSun && st.theta > .5; const pMid = arc(this.phi, n, this.sunDir, .8 * R), tMid = arc(this.theta, z, v.earth.dir, .8 * R);
    // the turn in playback: eigenaxis and the path of the antenna end
    const sw = this.turning && st.prevSwitch; this.turn.visible = this.sweep.visible = !!sw; if (sw) { const ax = v3(toScene(this.D.eph.dirToFrame(this.F, sw.axis))).normalize(), side = ax.dot(this.sunDir) < 0 ? -1 : 1, ang = this.turning.angle * D2R, z0 = z.clone(), P = []; this.axisDir = ax.clone().multiplyScalar(side); this.turn.obj.quaternion.setFromUnitVectors(Y, this.axisDir); this.turn.obj.scale.set(1, 1.18 * R, 1); for (let i = 0; i <= 72; i++) { const u = z0.clone().applyAxisAngle(ax, -ang * this.turning.f * (1 - i / 72)).multiplyScalar(R * .98); P.push(u.toArray()); } this.sweep.points(P); }
    this.scene.updateMatrixWorld(true); this.drawn = { n: n.toArray(), z: z.toArray(), sun: this.sunDir.toArray(), earth: v.earth.dir.toArray(), moon: this.moonDir.toArray(), pay: pay ? v.pay.dir.toArray() : null, normal: sc.normal.toArray(), phiMax, ring: this.pRing.h, color: pCol, flight: showFlight ? this.flight.h : null };

    // draw
    const r = this.r; this.skyCam.aspect = w / h; this.skyCam.fov = 46; this.skyCam.quaternion.copy(P.q); this.skyCam.updateProjectionMatrix(); r.clear(); r.render(this.skyScene, this.skyCam); r.clearDepth(); r.render(this.scene, cam);
    this.reset.hidden = !(this.off.az || this.off.el || this.off.zoom !== 1); if (this.reset.hidden !== this.wasHidden) { this.wasHidden = this.reset.hidden; this.blocks = null; } if (this._labels({ px, n, z, pMid, tMid, sunEnd, earthEnd, forSun, forEarth, phiMax, showBest, best: top1, showFlight, still, pay, B: this._blocks(), pCol, aCol, looking, center: [w / 2 + sx, h / 2 + (top - bot) / 2] }, dt)) this.dirty = true;
  }
  /** Outline of a wing that is not bent: the same two panels, straight out along Y. */
  _ghost() {
    const sc = this.sc, on = this.on.vectors && !this.turning && (this.view === 'frame' || this.view === 'body'); this.straight = {}; for (const k of ['pY', 'mY']) {
      const g = this.ghost[k], w = sc.spec.wings[k], O = v3(w.root); g.visible = on; const y = new THREE.Vector3(0, k === 'pY' ? 1 : -1, 0), q = sc.wings[k].quaternion, r = new THREE.Quaternion().setFromUnitVectors(v3(w.span).applyQuaternion(q).normalize(), y).multiply(q), c = w.panels[0].corners, L = 2 * sc.spec.panel_size.across + .051, [a, b] = [c[0], c[3]].map(p => v3(p).sub(O).applyQuaternion(r).add(O)); this.straight[k] = a.clone().add(b).multiplyScalar(.5).addScaledVector(y, L);
      if (on) { const p = [a, b, b.clone().addScaledVector(y, L), a.clone().addScaledVector(y, L)].map(v => v.toArray()); g.points([p[1], p[2], p[3], p[0]]); g.g.instanceCount = 3; }
    }
  }
  /** Middle and outer end of a wing in the present pose, in the scene. */
  _wing(k) { const w = this.sc.spec.wings[k], O = v3(w.root), c = w.panels[1].corners, g = this.sc.wings[k], at = (a, b) => v3(c[a]).add(v3(c[b])).multiplyScalar(.5).sub(O).applyQuaternion(g.quaternion).add(g.position).applyQuaternion(this.body.quaternion); return { root: g.position.clone().applyQuaternion(this.body.quaternion), mid: at(0, 3), end: at(1, 2) }; }
  /** Does the bus or a panel stand between the camera and a point? */
  _hidden(p) {
    const i = this.body.quaternion.clone().invert(), C = this.cam.position.clone().applyQuaternion(i), d = p.clone().applyQuaternion(i).sub(C), sp = this.sc.spec, c = C.toArray(), e = d.toArray(); let a = 0, b = .999;
    for (let k = 0; k < 3; k++) { const h = sp.bus.size[k] / 2, u = (-h - c[k]) / e[k], v = (h - c[k]) / e[k]; a = Math.max(a, Math.min(u, v)); b = Math.min(b, Math.max(u, v)); } if (a < b) return true;
    for (const k of ['pY', 'mY']) { const w = this.sc.wings[k], root = v3(sp.wings[k].root); for (const q of sp.wings[k].panels) { const [A, B, , E] = q.corners.map(x => v3(x).sub(root).applyQuaternion(w.quaternion).add(w.position)), U = B.sub(A), V = E.sub(A), N = U.clone().cross(V), t = A.clone().sub(C).dot(N) / d.dot(N); if (t <= 0 || t >= .999) continue; const H = C.clone().addScaledVector(d, t).sub(A), x = H.dot(U) / U.lengthSq(), y = H.dot(V) / V.lengthSq(); if (x > 0 && x < 1 && y > 0 && y < 1) return true; } } return false;
  }
  _labels(o, dt) {
    const { st, cam, w, h, v } = this, L = [], lines = [], discs = [], { vectors, cones } = this.on, [cx, cy] = o.center, tmp = new THREE.Vector3(), p2 = p => { tmp.copy(p).project(cam); return [(tmp.x + 1) * w / 2, (1 - tmp.y) * h / 2]; };
    const wide = w - (this.in || 0), small = wide < 330 || this.short, out = (x, y, cost = 0) => { let dx = x - cx, dy = y - cy; if (Math.hypot(dx, dy) < 4) { dx = 1; dy = -.6; } return { x, y, dx, dy, cost }; }, put = (id, text, color, anchors, x = {}) => L.push({ id, text, color, anchors, ...x }), at = (d, r = R) => p2(d.clone().multiplyScalar(r)), line = (d, r) => { const a = at(d, r); lines.push([cx, cy, a[0], a[1]]); };
    const sun = at(this.sunDir, DISC), earth = at(v.earth.dir, DISC), moon = at(this.moonDir, DISC), er = this.earth.scale.x / o.px, mr = this.moon.scale.x / o.px, eye = (x, y, col) => this.eyes.push([x, y, col]), ghosts = [], gone = (d, r) => this._hidden(d.clone().multiplyScalar(r)); this.eyes = [];
    // body and wings stay free of text
    discs.push([cx, cy, (o.forSun || o.forEarth ? .72 : .58) / o.px, 40]); const wing = { pY: this._wing('pY'), mY: this._wing('mY') }; for (const W of Object.values(wing)) for (const [a, b, n] of [[W.root, W.mid, 2], [W.mid, W.end, 3]]) for (let i = 1; i <= n; i++) discs.push([...p2(a.clone().lerp(b, i / n)), .3 / o.px, 26]);
    if (o.sunEnd) { eye(cx, cy, COL.sun); discs.push([cx, cy, 9]); put('sun', 'Sun behind you', COL.sun, [{ x: cx, y: cy, dx: .7, dy: 1 }], { bold: true, gap: 9 }); } else { discs.push([...sun, 11]); if (gone(this.sunDir, DISC)) ghosts.push([...sun, 8, COL.sun]); put('sun', 'Sun', COL.sun, [out(...sun)], { bold: true, gap: 9 }); if (vectors) line(this.sunDir, R); }
    if (o.earthEnd) { eye(cx, cy, COL.earth); discs.push([cx, cy, 9]); put('earth', 'Earth behind you', COL.earth, [{ x: cx, y: cy, dx: .7, dy: 1 }], { bold: true, gap: 9 }); } else { discs.push([...earth, er + 2]); if (gone(v.earth.dir, DISC)) ghosts.push([...earth, er, COL.earth]); put('earth', 'Earth', COL.earth, [out(...earth)], { bold: true, gap: er }); if (vectors) line(v.earth.dir, R); }
    discs.push([...moon, mr + 2]); if (gone(this.moonDir, DISC)) ghosts.push([...moon, mr, COL.text2]);
    if (vectors) {
      const nt = at(o.n); line(o.n, R); put('n', small ? 'n' : 'panel normal n', COL.normal, [out(...nt)], { gap: 2 });
      if (o.still) { if (!o.forEarth) put('phi', `φ ${num(st.phi)}°`, COL.sun, [out(...p2(o.pMid)), { ...out(...p2(o.pMid)), dx: -(p2(o.pMid)[0] - cx), dy: -(p2(o.pMid)[1] - cy), cost: 6 }], { bold: true }); if (st.theta > .5 && !o.forSun) put('theta', `θ ${num(st.theta)}°`, COL.earth, [out(...p2(o.tMid)), { ...out(...p2(o.tMid)), dx: -(p2(o.tMid)[0] - cx), dy: -(p2(o.tMid)[1] - cy), cost: 6 }], { bold: true }); }
      if (o.pay) { const t = at(v.pay.dir); put('pay', `${st.target === 'earth' ? '+Z' : '−X'} ${small ? 'axis' : 'payload axis'}`, '#38c750', [out(...at(v.pay.dir, .72 * R))], {}); line(v.pay.dir, R); void t; }
      if (o.still && !small && (this.view === 'frame' || this.view === 'body')) for (const k of ['pY', 'mY']) { const s = p2(wing[k].end), b = st.panel.bend_deg[k]; put('bend' + k, `bent wing ${num(b, 0)}° (model)`, '#b9cdf0', [out(...s), { ...out(...p2(wing[k].mid)), cost: 10 }], { small: true, gap: 3 }); }
    }
    // points on the rings where a label may hang: the front half is preferred
    const rim = (ring, n) => Array.from({ length: n }, (_, i) => { const p = ring.at(i, n), s = p2(p), c = p2(ring.dir.clone().multiplyScalar(ring.r * Math.cos(ring.h * D2R))), a = { x: s[0], y: s[1], dx: s[0] - c[0], dy: s[1] - c[1] }; if (Math.hypot(a.dx, a.dy) < 3) { a.dx = 0; a.dy = 1; } a.cost = (p.dot(o.looking) < 0 ? 26 : 0) - .05 * Math.hypot(a.dx, a.dy); return a; });
    if (cones) {
      const lv = this.powerLevel; if (!o.forEarth) put('pmax', `${lv ? MARK[lv] + ' ' : ''}φ max ${num(st.phiMax)}°${lv && !small ? ' ' + lv : ''}`, o.pCol, rim(this.pRing, 12), { bold: !!lv });
      if (o.showFlight) put('flight', `${st.flight.level ? MARK[st.flight.level] + ' ' : ''}measured panels ${num(st.flight.phi_max)}°`, st.flight.level === 'critical' ? RED : COL.tight, rim(this.flight, 12), {});
      if (!small) { if (o.showBest) put('best', `${num(o.best.phi_max)}° in ${fmtDay(o.best.t, true).replace(/^\d+ /, '')}`, '#c9b063', rim(this.best, 12), { small: true }); const ll = this.linkLevel; if (!o.forSun) put('amax', `${ll ? MARK[ll] + ' ' : ''}${st.antennaName} reach 72°`, ll ? o.aCol : '#7fb4d0', rim(this.aRing, 16), { small: true }); }
    }
    put('moon', 'Moon', COL.text2, [out(...moon)], { gap: mr, small: true });
    if (vectors && o.still && wide > 480 && (this.view === 'frame' || this.view === 'body')) put('straight', 'straight wing', '#98a3b0', ['pY', 'mY'].map(k => out(...p2(this.straight[k].clone().applyQuaternion(this.body.quaternion)))), { small: true, gap: 3 });
    if (!small) for (const a of this.axes) { const used = vectors && a.name === st.antennaName; if (o.pay && st.target === 'earth' && a.name === '+Z' || !used && !this.on.axes) continue; const len = used ? R : a.d[1] ? 1.5 : AX, s = at(a.w, len); if (used) line(a.w, R); put(a.name, used ? `${a.name} antenna` : a.name, used ? COL.earth : gone(a.w, len) ? '#8d97a1' : '#c4ccd4', [out(...s)], { small: true }); }
    const mv = this.labels.draw(L, o.B, lines, discs, dt), g = this.labels.c.g; for (const [x, y, r, c] of ghosts) { g.strokeStyle = c; g.lineWidth = 1.2; g.setLineDash([3, 3]); g.beginPath(); g.arc(x, y, Math.max(3, r), 0, 7); g.stroke(); g.setLineDash([]); } for (const [x, y, c] of this.eyes) { g.lineWidth = 3.6; g.strokeStyle = 'rgba(4,6,12,.8)'; for (const s of [0, 1]) { g.beginPath(); g.arc(x, y, 7, 0, 7); g.stroke(); g.lineWidth = 1.6; g.strokeStyle = c; } g.fillStyle = c; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); } return mv;
  }
}
