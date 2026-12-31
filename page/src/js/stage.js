// Orbit stage: attitude along the orbit.  The current phase cycle as a ring coloured by dwell; at the middle of each dwell an enlarged
// low-poly spacecraft in its true orientation with its panel normal (white) and the line from the antenna in use to the Earth (cyan).
// Scene: Earth at the origin, 1 unit = 1000 km, frame (x, y, z) drawn at (x, z, -y).  Spacecraft, Earth and Moon are drawn larger than life
// (constant size on the screen until the true size is larger).  Everything is drawn on demand: update() marks the picture dirty, frame() draws it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RE_KM, RM_KM, LD_KM, bodyToScene, earthRotation, matMul, qDelta, qRot, toScene } from './astro.js';
import { COL, D2R, DAY, FONT, HOUR, clamp, deg, el, fmtDay, fmtUTC, segColor, segmented } from './util.js';
import { Sky } from './sky.js';
import { FatLine, PAPER_B_EXT, Rays } from './trail.js';
import { lowPolyKit } from './lowpoly.js';
import { buildSpacecraft, dressMaterials, makeEnvironment } from './spacecraft.js';

const U = 1000, FOV = 34, LIVE = 1.5, AZ = -38, SUN_LEN = 2.9, SUB = [...'₀₁₂₃₄₅₆₇₈₉'];
const SOURCE = { tracked: 'Orbit: tracked', tracked_refit: 'Orbit: tracked, refitted arcs', paper_state: 'Orbit: paper state vector', extrapolated: 'Orbit: extrapolated, no tracking' };
const VIEWS = [['cycle', 'Cycle', 'The whole phase cycle'], ['follow', 'Follow', 'Close to the spacecraft, on the side of the Sun'], ['moon', 'Moon', 'The Moon and the spacecraft, in the Earth–Moon rotating frame']];
const LAYERS = [['models', 'Dwell models'], ['sight', 'Lines to the Earth'], ['other', 'Other spacecraft'], ['moontrail', 'Moon track'], ['lagrange', 'Lagrange points'], ['constellations', 'Constellations'], ['labels', 'Labels']];
const smooth = (a, b, x) => { const f = clamp((x - a) / (b - a), 0, 1); return f * f * (3 - 2 * f); }, v3 = a => new THREE.Vector3(a[0], a[1], a[2]);

const BODY_VERT = `varying vec2 vUv; varying vec3 vN; varying vec3 vE; void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vE = cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const EARTH_FRAG = `uniform sampler2D dayMap; uniform sampler2D nightMap; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN; varying vec3 vE;
  void main() { float c = dot(normalize(vN), sunDir); vec3 col = texture2D(dayMap, vUv).rgb * (0.05 + 1.45 * pow(max(c, 0.0), 0.7)) + texture2D(nightMap, vUv).rgb * 1.3 * (1.0 - smoothstep(-0.22, 0.0, c)) + vec3(0.012, 0.035, 0.08) + vec3(0.10, 0.28, 0.55) * (0.12 + smoothstep(-0.1, 0.4, c)) * pow(1.0 - max(dot(normalize(vN), normalize(vE)), 0.0), 2.6);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;
const MOON_FRAG = `uniform sampler2D map; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN;
  void main() { float m = clamp((dot(normalize(vN), sunDir) + 0.04) / 1.04, 0.0, 1.0); gl_FragColor = vec4(texture2D(map, vUv).rgb * (0.07 + 1.6 * pow(m, 0.7)), 1.0);
    #include <colorspace_fragment>
  }`;

export class OrbitStage {
  constructor(host, D, bus) {
    this.host = host; this.D = D; this.bus = bus; this.view = 'cycle'; this.user = false; this.dirty = true; this.key = ''; this.fitKey = ''; this.w = this.h = 0; this.hover = null; this.memo = new Map(); this.D0 = 900;
    this.layers = { models: true, sight: true, other: true, moontrail: true, constellations: false, labels: true, lagrange: { se: false, eci: false, em: true } };
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); r.setClearColor(COL.sky, 1); r.autoClear = false; r.domElement.className = 'st-gl'; host.append(r.domElement);
    this.cv = el('canvas.st-ink'); this.g = this.cv.getContext('2d'); host.append(this.cv);
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 50000); this.camera.position.set(0, 600, 700);
    const c = this.controls = new OrbitControls(this.camera, r.domElement); Object.assign(c, { enableDamping: true, dampingFactor: .14, enablePan: false, rotateSpeed: .6, zoomSpeed: .9, minDistance: 60, maxDistance: 6000, zoomToCursor: true });
    c.addEventListener('change', () => { this.dirty = true; if (this.grab && this.grab.distanceTo(this.camera.position) > 1e-3 * this.grab.length()) { this.user = true; this.tween = null; } }); c.addEventListener('start', () => { this.grab = this.camera.position.clone(); }); c.addEventListener('end', () => { this.grab = null; });      // a click is not a camera move
    r.domElement.addEventListener('webglcontextrestored', () => { this.dirty = true; }); this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.sky = new Sky(D.assets.hip, D.assets.ref); this.sun = new THREE.Vector3(-1, 0, 0);
    this._bodies(D.assets); this._lines(); this._models(); this._hud(); this._pointer();
    this.qf = new THREE.Quaternion(); this.m4 = new THREE.Matrix4(); this.v = new THREE.Vector3(); this.pos = { live: new THREE.Vector3(), moon: new THREE.Vector3(), other: new THREE.Vector3() };
  }

  // ---------------------------------------------------------------- things in the scene
  _bodies(img) {
    const tex = k => { const t = new THREE.Texture(img[k]); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const done = () => { t.needsUpdate = true; this.dirty = true; }; if (img[k].complete && img[k].naturalWidth) done(); else img[k].addEventListener('load', done, { once: true }); return t; };
    const mesh = (R, uniforms, fragmentShader) => { const m = new THREE.Mesh(new THREE.SphereGeometry(R / U, 64, 32), new THREE.ShaderMaterial({ uniforms: { ...uniforms, sunDir: { value: this.sun } }, vertexShader: BODY_VERT, fragmentShader })); this.scene.add(m); return m; };
    this.earth = mesh(RE_KM, { dayMap: { value: tex('earth') }, nightMap: { value: tex('night') } }, EARTH_FRAG); this.moon = mesh(RM_KM, { map: { value: tex('moon') } }, MOON_FRAG);
  }
  _lines() {
    const add = l => { this.scene.add(l.mesh); return l; };
    this.moonTrail = add(new FatLine(800, { width: 1, opacity: .34, order: 1 })); this.context = add(new FatLine(1600, { width: 1.2, opacity: .42, order: 1 }));
    this.trail = add(new FatLine(900, { width: 2.4, hot: 1.6, future: .8, futureAlpha: .95, dash: .3, duty: .6, order: 3 })); this.axis = add(new Rays(4, { width: 1, order: 1 }));
    this.sight = add(new Rays(12, { width: 1.1, order: 4 })); this.rays = add(new Rays(24, { width: 2, order: 5 })); this.fat = [this.moonTrail, this.context, this.trail, this.axis, this.sight, this.rays];
    this.cone = new THREE.ConeGeometry(.5, 1.35, 16).translate(0, -.5, 0); this.heads = []; this.headMat = {};
  }
  _models() { this.kit = { A: lowPolyKit(this.D.geometry, 'A'), B: lowPolyKit(this.D.geometry, 'B') }; this.pool = { A: [], B: [] }; this.live = { A: this.kit.A.make(), B: this.kit.B.make() }; for (const k of ['A', 'B']) this.scene.add(this.live[k].group); this.slots = []; }
  /** Follow view: the detailed model takes the place of the small one.  Built at the first use. */
  _detail(sat) {
    if (!this.env) { const r = this.renderer; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.08; this.env = makeEnvironment(r, { key: 9, fill: 1 }); this.keyLamp = new THREE.DirectionalLight(0xfff4e2, 2.9); this.lamp = new THREE.DirectionalLight(0xbfd0f0, .34); this.scene.environment = this.env; this.scene.environmentIntensity = .9; this.scene.add(this.keyLamp, this.keyLamp.target, this.lamp, this.lamp.target, new THREE.HemisphereLight(0xbfd0f0, 0x30343f, .42)); this.fine = {}; }
    if (!this.fine[sat]) { const sc = this.fine[sat] = buildSpacecraft(this.D.geometry, sat, { envMap: this.env, anisotropy: 4 }); dressMaterials(sc); this.scene.add(sc.group); } return this.fine[sat];
  }
  _head(i, color) { let m = this.heads[i]; if (!m) { m = this.heads[i] = new THREE.Mesh(this.cone, null); m.frustumCulled = false; m.renderOrder = 6; this.scene.add(m); } m.material = this.headMat[color] ||= new THREE.MeshBasicMaterial({ color, toneMapped: false }); return m; }

  // ---------------------------------------------------------------- controls and texts around the picture
  _hud() {
    this.title = el('div.st-title'); this.note = el('div.st-note'); this.hud = el('div.over.tl.halo.st-hud', this.title, this.note);
    this.cView = segmented(VIEWS, 'cycle', v => this.setView(v), 'View'); this.boxes = {};
    const menu = this.menu = el('div.st-menu.hit', { hidden: true, id: 'st-layers' }, LAYERS.map(([k, name]) => { const i = this.boxes[k] = el('input', { type: 'checkbox', onchange: () => this.setLayer(k, i.checked) }); return el('label', i, name); }));
    this.btn = el('button.btn.sm-btn', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'st-layers', title: 'Choose what is drawn', onclick: () => this._menu(menu.hidden) }, 'Layers');
    this.bar = el('div.over.tr.st-tools', this.cView, this.btn, menu);
    const line = (c, w = 2) => el('i', { style: { background: c, height: w + 'px' } }); this.legend = el('div.over.bl.halo.st-key', el('span', line('#fff'), 'panel normal n'), el('span', line(COL.sun), 'to the Sun'), el('span', line(COL.earth), 'antenna to the Earth'), this.around = el('span', { hidden: true }, line(COL.text3), 'before and after'));
    this.scaleText = el('span'); this.scaleBar = el('i'); this.scale = el('div.over.br.halo.st-scale', { title: 'Scale at the centre of the view, for the orbit. The spacecraft, the Earth and the Moon are drawn larger than they are.' }, el('span.st-size', 'bodies enlarged'), this.scaleText, this.scaleBar);
    this.tip = el('div.st-tip', { hidden: true }); this.host.append(this.hud, this.bar, this.legend, this.scale, this.tip);
    addEventListener('pointerdown', e => { if (!menu.hidden && !this.bar.contains(e.target)) this._menu(false); }); addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { const back = this.bar.contains(document.activeElement); this._menu(false); if (back) this.btn.focus(); } });
  }
  /** Texts that fit: the short title when the view buttons are close, and key entries dropped from the right until the scale bar has room. */
  _legend() {
    this.host.classList.toggle('st-low', false); if (this.dates) { this.title.textContent = `${this.kind}, ${this.dates}`; if (this.host.classList.contains('st-tiny') || this.title.scrollWidth + this.bar.offsetWidth + 34 > this.w) this.title.textContent = this.dates; if (this.host.classList.contains('st-tiny')) this.host.classList.toggle('st-low', this.title.scrollWidth + this.bar.offsetWidth + 24 > this.w); }
    const k = [...this.legend.children]; for (const c of k) c.style.display = ''; for (let i = k.length - 1; i > 0 && this.legend.offsetWidth > this.w - 148; i--) k[i].style.display = 'none'; }
  _menu(on) { this.menu.hidden = !on; this.btn.setAttribute('aria-expanded', String(on)); this.btn.setAttribute('aria-pressed', String(on)); if (on) this._boxes(); }
  _on(k) { const v = this.layers[k]; return typeof v === 'object' ? v[this.s?.frame || 'se'] : v; }
  _boxes() { for (const [k] of LAYERS) this.boxes[k].checked = this._on(k); this.boxes.moontrail.disabled = this.s?.frame === 'em'; }
  setLayer(k, on) { if (typeof this.layers[k] === 'object') this.layers[k][this.s.frame] = on; else this.layers[k] = on; this.dirty = true; }
  setView(v) {
    this.view = v; this.cView.set(v); this.user = false; this.controls.zoomToCursor = v === 'cycle'; this.controls.minDistance = v === 'cycle' ? 60 : 25; if (!this.s) return; this.bus.emit('redraw'); const f = this.s.frame;
    if (v === 'moon' && f !== 'em') { this.back = f; this.bus.emit('frame', 'em'); } else if (v !== 'moon' && this.back) { const b = this.back; this.back = null; if (f === 'em') this.bus.emit('frame', b); else this._aim(600); } else this._aim(600);
  }
  _pointer() {
    const c = this.renderer.domElement; let down = null;
    c.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; this._tip(null); });
    c.addEventListener('pointermove', e => { if (e.buttons) return; const b = c.getBoundingClientRect(); this._tip(this._pick(e.clientX - b.left, e.clientY - b.top)); }); c.addEventListener('pointerleave', () => this._tip(null));
    c.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return; const b = c.getBoundingClientRect(), p = this._pick(e.clientX - b.left, e.clientY - b.top); if (p) { this.bus.emit('seek', p.t); this._tip(null); } }); c.addEventListener('dblclick', () => this.setView(this.view));
  }
  /** Nearest dwell model, else nearest point of the ring: { t, x, y } */
  _pick(x, y) {
    if (!this.pts) return null; for (const s of this.slots) if (s.shown > .5 && Math.hypot(s.x - x, s.y - y) < 1.5 * this.hePx) return { t: Math.round(s.t / HOUR) * HOUR, x: s.x, y: s.y, r: 1.5 * this.hePx };
    let best = null, d2 = 100; for (const p of this.pts) { if (!p.on) continue; const q = (p.x - x) ** 2 + (p.y - y) ** 2; if (q < d2) { d2 = q; best = p; } } return best ? { t: Math.round(best.t / HOUR) * HOUR, x: best.x, y: best.y, r: 4 } : null;
  }
  _tip(p) {
    this.renderer.domElement.style.cursor = p ? 'pointer' : ''; if (!p) { if (!this.tip.hidden) this.tip.hidden = true; if (this.hover) { this.hover = null; this.dirty = true; } return; }
    const s = this.s, t = clamp(p.t, s.cy.t0, s.cy.t1 - 1), st = this.D.att.stateAt(s.sat, t); this.hover = { t }; this.dirty = true; this.tip.replaceChildren(el('b', `${st.label}  ${fmtUTC(t)}`), el('span', `Power angle φ ${deg(st.phi)} of ${deg(st.phiMax)}`), el('span', `Antenna angle θ ${deg(st.theta)} of 72°, ${st.antennaName} antenna`), el('em', 'Click to go there')); this.tip.hidden = false;
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight, x = p.x + p.r + 10 + w > this.w - 6 ? p.x - p.r - 10 - w : p.x + p.r + 10; this.tip.style.transform = `translate(${clamp(x, 6, this.w - w - 6)}px,${clamp(p.y - h / 2, 6, this.h - h - 6)}px)`;
  }

  // ---------------------------------------------------------------- contract
  setActive() {}
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return; const dpr = Math.min(3, devicePixelRatio || 1); this.w = w; this.h = h; this.renderer.setSize(w, h, false); this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr); this.dpr = dpr;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); for (const f of this.fat) f.u.resolution.value.set(w, h); this.host.classList.toggle('st-small', w < 520 || h < 240); this.host.classList.toggle('st-tiny', w < 400 || h < 240); this.f = h / 2 / Math.tan(FOV * D2R / 2); this.base = clamp(Math.min(h * .043, w * .026), 7, 27); this.fitKey = ''; this.snap = true; this.memo.clear(); this._legend(); this.dirty = true;
  }
  update(sel) {
    if (!this.w) this.resize(); if (!this.w) return; const { D } = this, E = D.eph, st = sel.st, cy = st.cycle, F = sel.F, key = [sel.sat, sel.frame, cy.t0].join(), was = this.s;
    this.s = { sat: sel.sat, frame: sel.frame, t: sel.t, st, cy, name: st.name, other: sel.other, show: sel.show };
    if (key !== this.key) { this.key = key; this._build(); this._titles(); if (this.view === 'cycle') this.fitKey = ''; }
    if (this.srcShown !== st.orbitSource) this._titles();
    const at = r => toScene(E.toFrame(F, r), 1 / U); this.pos.live.fromArray(at(st.rSat)); this.pos.moon.fromArray(at(st.rMoon)); this.pos.other.fromArray(at(sel.other.r)); this.kF = F.s;
    this.u = { sun: v3(toScene(E.dirToFrame(F, st.toSun))), earth: v3(toScene(E.dirToFrame(F, st.toEarth))), n: v3(toScene(E.dirToFrame(F, qRot(sel.show.q, st.n)))), pay: v3(toScene(E.dirToFrame(F, st.payloadICRF))) };
    // the live spacecraft, the bodies, the stars
    const L = this.live[sel.sat]; this.live[sel.sat === 'A' ? 'B' : 'A'].group.visible = false; L.group.visible = true; L.group.position.copy(this.pos.live); L.group.quaternion.set(...bodyToScene(F, sel.show.q)); L.setWing(sel.show.wing.from, sel.show.wing.to, sel.show.wing.f); L.sun.copy(this.u.sun);
    if (this.view === 'follow') { const d = this._detail(sel.sat), W = sel.show.wing; L.group.visible = false; for (const [k, q] of Object.entries(this.fine)) q.group.visible = k === sel.sat; d.group.position.copy(L.group.position); d.group.quaternion.copy(L.group.quaternion); d.setWingBlend(W.from, W.to, W.f); this.keyLamp.position.copy(this.pos.live).add(this.u.sun); this.keyLamp.target.position.copy(this.pos.live); this.scene.environmentRotation.setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(6, 7, 5).normalize(), this.u.sun)); } else if (this.fine) for (const q of Object.values(this.fine)) q.group.visible = false;
    this.sun.fromArray(toScene(E.dirToFrame(F, st.rSun))).normalize(); this._quat(F.R, this.sky.root.quaternion); this.sky.sun.position.copy(this.sun); this.moon.position.copy(this.pos.moon);
    const Q = earthRotation(st.t), T = [Q[0], Q[3], Q[6], Q[1], Q[4], Q[7], Q[2], Q[5], Q[8]]; this._quat(matMul(F.R, T), this.earth.quaternion); this._quat(matMul(F.R, this._moonAxes(st)), this.moon.quaternion);
    const now = (sel.t - cy.t0) / DAY; this.trail.u.uNow.value = now; this.trail.u.uHot.value.set((st.dwellStart - cy.t0) / DAY, (st.dwellEnd - cy.t0) / DAY);
    // the camera goes with its subject
    const moved = !was || was.sat !== sel.sat || was.frame !== sel.frame, ms = was && !this.snap ? 600 : 0; this.snap = false; if (moved && this.view === 'moon' && sel.frame !== 'em') this.back = null;
    if (this.view === 'follow') { const a = this._side(), da = a - (this.az ?? a); if (moved) this._aim(ms); else { this._shift(this.pos.live); this._turn(da); } this.az = a; }
    else if (this.view === 'moon') { if (moved) this._aim(ms); else { const m = this._moonView(); this._shift(m.T); if (!this.user && !this.tween) { const o = this.camera.position.clone().sub(m.T); this.camera.position.copy(m.T).add(o.setLength(m.d)); } } }
    else if (this.fitKey !== this.key) { this.fitKey = this.key; if (!this.user || moved) { this.user = false; this._aim(ms); } }
    this.dirty = true;
  }
  _titles() {
    const { cy, st } = this.s, last = cy.t1 - 1; this.srcShown = st.orbitSource; this.dates = `${fmtDay(cy.t0, new Date(cy.t0).getUTCFullYear() !== new Date(last).getUTCFullYear())} to ${fmtDay(last, true)}`; this.kind = cy.kind === 'paper' ? 'Paper cycle' : cy.whole ? 'Reconstructed cycle' : 'Part of a cycle'; this.title.title = cy.whole ? '' : 'The orbit data jump here, so this cycle is cut.';
    this.note.textContent = SOURCE[st.orbitSource] || st.orbitSource; this.note.title = st.sourceText || ''; this._legend(); if (!this.menu.hidden) this._boxes();
  }
  _quat(R, q) { this.m4.set(R[0], R[2], -R[1], 0, R[6], R[8], -R[7], 0, -R[3], -R[5], R[4], 0, 0, 0, 0, 1); return q.setFromRotationMatrix(this.m4); }      // M R M^T with M = (x, z, -y)
  /** Moon body axes in ICRF, columns: 0 deg longitude to the Earth, pole near the ecliptic pole. */
  _moonAxes(st) { const m = st.rMoon, z = [0, -.3977772, .9174821], d = m[0] * z[0] + m[1] * z[1] + m[2] * z[2], x = [d * z[0] - m[0], d * z[1] - m[1], d * z[2] - m[2]], n = Math.hypot(...x); for (let i = 0; i < 3; i++) x[i] /= n; const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]; return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]; }

  // ---------------------------------------------------------------- the ring, the dwell models, the Moon's track: rebuilt when cycle, frame or spacecraft change
  _build() {
    const { D, s } = this, E = D.eph, S = D.sat[s.sat], { cy, frame } = s, day = t => (t - cy.t0) / DAY, segs = S.segments.filter(g => g.t1 > cy.t0 + 1000 && g.t0 < cy.t1 - 1000).map(g => ({ g, a: Math.max(g.t0, cy.t0), b: Math.min(g.t1, cy.t1) }));
    const conv = (p, color, alpha) => { const n = p.t.length, xyz = new Float32Array(3 * n), t = new Float32Array(n); for (let i = 0; i < n; i++) { xyz[3 * i] = p.xyz[3 * i] / U; xyz[3 * i + 1] = p.xyz[3 * i + 2] / U; xyz[3 * i + 2] = -p.xyz[3 * i + 1] / U; t[i] = day(p.t[i]); } return { t, xyz, color, alpha, ms: p.t }; };
    this.pieces = segs.flatMap(({ g, a, b }) => E.path(s.sat, frame, a, b, HOUR).map(p => Object.assign(conv(p, segColor(g)), { seg: g }))); this.trail.set(this.pieces);
    this.moonTrail.set(frame === 'em' ? [] : E.path('moon', frame, cy.t0, cy.t1, 6 * HOUR).map(p => conv(p, COL.moon)));
    // Earth-Moon frame: one more cycle on each side, as far as the orbit goes on without a jump, to show the closed figure
    const ctx = []; if (frame === 'em') { const L = cy.t1 - cy.t0 > 24 * DAY ? 10 * DAY : 19 * DAY, arcs = E.arcs(s.sat); let lo = E.t0, hi = E.t1; for (const a of arcs) if (a.t0 > E.t0 && a.jump_km > 5000) { if (a.t0 <= cy.t0) lo = a.t0; else { hi = Math.min(hi, a.t0); } } for (const [a, b] of [[Math.max(lo, cy.t0 - L), cy.t0], [cy.t1, Math.min(hi, cy.t1 + L)]]) if (b - a > HOUR) ctx.push(...E.path(s.sat, frame, a, b, 2 * HOUR).map(p => conv(p, COL.text3)));
      if (s.sat === 'B' && cy.kind === 'paper') for (const part of PAPER_B_EXT.parts) { const q = new Int16Array(Uint8Array.from(atob(part.xyz), c => c.charCodeAt(0)).buffer), n = q.length / 3, p = { t: new Float64Array(n), xyz: new Float32Array(3 * n) }, F = { R: new Float64Array(9), s: 1 }; for (let i = 0; i < n; i++) { p.t[i] = part.t0 + i * PAPER_B_EXT.step; p.xyz.set(E.toFrame(E.frame(frame, p.t[i], F), [0, 1, 2].map(j => q[3 * i + j] * PAPER_B_EXT.km)), 3 * i); } ctx.push(conv(p, COL.text3)); } }
    this.context.set(ctx); this.ctx = ctx; this.around.hidden = !ctx.length; this._legend();
    // dwells: neighbours with the same attitude are one dwell (a payload interval may lie between them)
    const runs = []; for (const x of segs) { const g = x.g, len = x.b - x.a; if (g.mode) { runs.push({ g, a: x.a, b: x.b, len, best: len }); continue; } const prev = runs.findLast(r => !r.g.mode); if (prev && prev.g.dwell === g.dwell && prev.g.panel === g.panel && qDelta(prev.g.q, g.q).angle < 8) { prev.len += len; if (len > prev.best) Object.assign(prev, { a: x.a, b: x.b, best: len }); } else runs.push({ g, a: x.a, b: x.b, len, best: len }); }
    const keep = runs.filter(r => r.g.mode || r.len > 1.2 * DAY && !(r.len < 2.6 * DAY && runs.some(o => o !== r && !o.g.mode && o.g.dwell === r.g.dwell && o.len > r.len)));
    for (const k of ['A', 'B']) for (const m of this.pool[k]) m.group.visible = false; const pool = this.pool[s.sat], kit = this.kit[s.sat];
    this.slots = keep.map((r, i) => {
      const m = pool[i] || (pool[i] = kit.make()); if (!m.group.parent) this.scene.add(m.group); const t = (r.a + r.b) / 2, st = D.att.stateAt(s.sat, t), F = E.frame(frame, t), dir = u => v3(toScene(E.dirToFrame(F, u))), pos = v3(toScene(E.toFrame(F, st.rSat), 1 / U));
      m.group.position.copy(pos); m.group.quaternion.set(...bodyToScene(F, st.q)); m.setWing(st.wing); m.sun.copy(dir(st.toSun)); m.gain.value = .92; return { m, t, pos, seg: r.g, label: st.label, n: dir(st.nICRF), sun: dir(st.toSun), earth: dir(st.toEarth), antenna: st.antenna, shown: 1, x: 0, y: 0 };
    });
    // switches of the cycle, numbered in time
    this.ticks = D.att.switches(s.sat).filter(w => w.t > cy.t0 + HOUR && w.t < cy.t1 - HOUR && w.kind === 'switch').map((w, i) => ({ t: w.t, text: 't' + (SUB[i + 1] ?? '') }));
  }

  // ---------------------------------------------------------------- camera
  /** Subject moved: the camera, and a camera move under way, go with it. */
  _shift(p) { const d = this.v.copy(p).sub(this.tween ? this.tween.t1 : this.controls.target); if (this.tween) { this.tween.t0.add(d); this.tween.t1.add(d); } this.controls.target.add(d); this.camera.position.add(d); }
  _turn(a) { if (Math.abs(a) < 1e-9) return; const Y = new THREE.Vector3(0, 1, 0), T = this.controls.target; if (this.tween) { this.tween.p0.applyAxisAngle(Y, a); this.tween.p1.applyAxisAngle(Y, a); } this.camera.position.sub(T).applyAxisAngle(Y, a).add(T); }
  /** Follow view: azimuth of the camera.  Behind the spacecraft, with the Earth in the picture, as long as the cells are lit from there; otherwise at most 55 deg from the Sun. */
  _side() { const { earth: e, sun: s } = this.u, a = Math.atan2(s.x, s.z), d = Math.atan2(-e.x, -e.z) - a; return a + 55 * D2R * Math.sin(d); }
  /** Moon view: the Moon, or the middle between Moon and spacecraft when that is far away; and the distance that shows both. */
  _moonView() { const { moon, live } = this.pos, s = moon.distanceTo(live); return { T: moon.clone().lerp(live, .5 * smooth(130, 260, s)), d: Math.max(620, 2.25 * s) }; }
  _goto(pos, target, ms) { if (!ms || this.calm.matches) { this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); this.tween = null; } else this.tween = { p0: this.camera.position.clone().sub(this.controls.target), t0: this.controls.target.clone(), p1: pos.clone().sub(target), t1: target.clone(), at: performance.now(), ms }; this.dirty = true; }
  _aim(ms) {
    const dirOf = (az, e) => new THREE.Vector3(Math.sin(az * D2R) * Math.cos(e * D2R), Math.sin(e * D2R), Math.cos(az * D2R) * Math.cos(e * D2R));
    if (this.view === 'follow') { const T = this.pos.live; this.az = this._side(); this._goto(dirOf(this.az / D2R, 13).multiplyScalar(104).add(T), T, ms); return; }
    if (this.view === 'moon') { const m = this._moonView(); this._goto(dirOf(-10, 40).multiplyScalar(m.d).add(m.T), m.T, ms); return; }
    // every point of the ring carries the outline of the live spacecraft in the attitude of its dwell (px): wing tips and the end of the Sun arrow
    const small = this.host.classList.contains('st-small'), pts = [], k = LIVE * this.base, zero = [new THREE.Vector3()], outline = d => [...d.m.wings().flatMap(q => q.slice(1)).map(q => q.applyQuaternion(d.m.group.quaternion)), d.sun.clone().multiplyScalar(SUN_LEN)].map(o => o.multiplyScalar(k)), of = new Map(this.slots.map(d => [d.seg, outline(d)])), any = of.values().next().value || zero;
    for (const p of this.pieces) { const o = of.get(p.seg) || any; for (let i = 0; i < p.t.length; i += 8) pts.push([v3(p.xyz.subarray(3 * i, 3 * i + 3)), o]); }
    if (this.s.frame === 'em') { for (const p of this.ctx) for (let i = 0; i < p.t.length; i += 6) pts.push([v3(p.xyz.subarray(3 * i, 3 * i + 3)), zero]); pts.push([new THREE.Vector3(), zero], [new THREE.Vector3(1.19 * LD_KM / U, 0, 0), zero]); }
    const body = .5 * k, box = { l: (small ? 14 : 34) + body, r: this.w - 6 - body, t: (this.w >= 400 && this.h < 240 ? 16 : 34) + body * .7, b: this.h - (this.host.classList.contains('st-tiny') ? 16 : small ? 4 : 22) - body * .8 }, W = Math.max(60, box.r - box.l), H = Math.max(40, box.b - box.t), cx = (box.l + box.r - this.w) / 2, cy = (box.t + box.b - this.h) / 2, v = this.v, f = this.f;
    const fit = e => {
      const dir = dirOf(this.s.frame === 'se' ? AZ : -6, this.s.frame === 'eci' ? e - 20 : e), right = new THREE.Vector3(0, 1, 0).cross(dir).normalize(), up = dir.clone().cross(right), T = new THREE.Vector3(), flat = new Map(), px = o => { if (!flat.has(o)) flat.set(o, o.map(q => [q.dot(right), -q.dot(up)])); return flat.get(o); }; let d = 1000; for (const p of pts) T.addScaledVector(p[0], 1 / pts.length);
      for (let n = 0; n < 24; n++) { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const [p, o] of pts) { v.copy(p).sub(T); const z = Math.max(20, d - v.dot(dir)), x = v.dot(right) / z * f, y = -v.dot(up) / z * f, m = d / z; for (const [a, b] of px(o)) { x0 = Math.min(x0, x + a * m); x1 = Math.max(x1, x + a * m); y0 = Math.min(y0, y + b * m); y1 = Math.max(y1, y + b * m); } } T.addScaledVector(right, ((x0 + x1) / 2 - cx) * d / f * .8).addScaledVector(up, -((y0 + y1) / 2 - cy) * d / f * .8); d *= Math.max((x1 - x0) / W, (y1 - y0) / H) ** .8; } return { d, T, dir };
    };
    const tries = [26, 30, 34, 38, 42, 46, 50, 54].map(fit), least = Math.min(...tries.map(q => q.d)), { d, T, dir } = tries.findLast(q => q.d < 1.07 * least);      // the steepest view that still lets the ring fill the width
    this.D0 = d; this._goto(dir.multiplyScalar(d).add(T), T, ms);
  }

  // ---------------------------------------------------------------- drawing
  frame(now) {
    if (this.tween) { const w = this.tween, k = clamp((now - w.at) / w.ms, 0, 1), e = k < .5 ? 4 * k * k * k : 1 - (2 - 2 * k) ** 3 / 2, a = w.p0.length(), b = w.p1.length(), o = w.p0.clone().normalize().lerp(this.v.copy(w.p1).normalize(), e).normalize().multiplyScalar(a * (b / a) ** e), T = w.t0.clone().lerp(w.t1, e); this.controls.target.copy(T); this.camera.position.copy(o.add(T)); if (k >= 1) this.tween = null; this.dirty = true; }
    this.controls.update(); if (this.dirty && this.s && this.w) { this.dirty = false; this._render(); }
  }
  /** The ring on the screen, every second hour: picking, label placement.  Returns its middle. */
  _ring() {
    const q = new THREE.Vector3(), m = { x: 0, y: 0 }; this.pts = []; for (const p of this.pieces) for (let i = 0; i < p.t.length; i += 2) { const o = this._xy(q.fromArray(p.xyz, 3 * i)); o.t = p.ms[i]; this.pts.push(o); m.x += o.x; m.y += o.y; }
    m.x /= this.pts.length; m.y /= this.pts.length; return this.mid = m;
  }
  /** Scene point -> { x, y (CSS px), on (in front of the camera and inside the pane), z (distance) } */
  _xy(p, o = {}) { const v = this.v.copy(p).project(this.camera); o.x = (v.x + 1) * this.w / 2; o.y = (1 - v.y) * this.h / 2; o.on = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.08 && Math.abs(v.y) < 1.08; return o; }
  _render() {
    const { s, camera: cam, controls } = this, T = controls.target, dist = cam.position.distanceTo(T), f = this.f, kit = this.kit[s.sat]; cam.near = Math.max(.5, dist * .02); cam.far = Math.max(9000, dist * 20); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    // sizes on the screen
    const hePx = this.hePx = (s.frame === 'em' && this.view === 'cycle' ? .86 : 1) * this.base * clamp((this.D0 / dist) ** .42, .75, 3.2), he = hePx * dist / f, heL = he * LIVE, px = p => cam.position.distanceTo(p) / f; this.heLpx = heL * f / cam.position.distanceTo(this.pos.live);
    const big = (m, R, min) => { const k = Math.max(this.kF, min * px(m.position) / (R / U)); m.scale.setScalar(k); return k * R / U / px(m.position); }; this.rEarth = big(this.earth, RE_KM, clamp(this.h * .024, 5, 13)); this.rMoon = big(this.moon, RM_KM, clamp(this.h * (this.view === 'moon' ? .026 : .0125), 3, 14));
    for (const l of [this.moonTrail, this.context, this.trail, this.axis]) l.u.uPush.value = .9 * heL; const L = this.live[s.sat]; L.group.scale.setScalar(heL); if (this.view === 'follow' && this.fine?.[s.sat]) { this.fine[s.sat].group.scale.setScalar(heL); this.lamp.position.copy(cam.position); this.lamp.target.position.copy(this.pos.live); } const rays = [], sight = [], tips = {}; let nh = 0; const O = new THREE.Vector3(), arrow = (p, u, len, col, w, start = 0) => { const b = p.clone().addScaledVector(u, len), k = 5.2 * w * px(b), h = this._head(nh++, col); rays.push({ a: p.clone().addScaledVector(u, start), b: b.clone().addScaledVector(u, -k * .7), color: col }); h.visible = true; h.position.copy(b); h.scale.setScalar(k); h.quaternion.setFromUnitVectors(this._up ||= new THREE.Vector3(0, 1, 0), u); return b; };
    const live = this._xy(this.pos.live), ant = (g, k, size) => kit.antenna(k).clone().multiplyScalar(size).applyQuaternion(g.quaternion).add(g.position);
    // two dwells at nearly the same place (Earth-Moon frame: the ring is run through twice): move the models apart, with a thin line back to the true place
    const ring = this._ring(), models = this._on('models') && this.view !== 'follow'; for (const d of this.slots) { this._xy(d.pos, d); d.ox = d.oy = 0; }
    if (models) for (let i = 0; i < this.slots.length; i++) for (let j = i + 1; j < this.slots.length; j++) { const a = this.slots[i], b = this.slots[j], gap = Math.hypot(a.x - b.x, a.y - b.y), need = 3 * hePx; if (gap >= need) continue; const mx = (a.x + b.x) / 2 - ring.x, my = (a.y + b.y) / 2 - ring.y, n = Math.hypot(mx, my) || 1, ux = mx / n, uy = my / n, k = (need - gap) / 2, out = (a.x - b.x) * ux + (a.y - b.y) * uy >= 0 ? 1 : -1; a.ox += out * ux * k; a.oy += out * uy * k; b.ox -= out * ux * k; b.oy -= out * uy * k; }
    const cr = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), cu = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    for (const d of this.slots) {
      const at = d.at = d.pos.clone(); if (d.ox || d.oy) { const k = px(d.pos); at.addScaledVector(cr, d.ox * k).addScaledVector(cu, -d.oy * k); d.x += d.ox; d.y += d.oy; } d.m.group.position.copy(at); d.shown = models ? smooth(3 * hePx, 4.4 * hePx, Math.hypot(d.x - live.x, d.y - live.y)) : 0; const g = d.m.group; g.visible = d.shown > .04; if (!g.visible) continue; g.scale.setScalar(he * d.shown);
      if (d.ox || d.oy) rays.push({ a: d.pos, b: at, color: COL.text2, alpha: .55, w: .5 }); g.updateMatrixWorld(true); rays.push({ a: at, b: at.clone().addScaledVector(d.sun, 3.5 * he * d.shown), color: COL.sun, alpha: .75, w: .55 }); d.tip = arrow(at, d.n, 2.6 * he * d.shown, COL.normal, .9 * d.shown); if (this._on('sight')) sight.push({ a: ant(g, d.antenna, he * d.shown), b: O, color: COL.earth, alpha: .42 * d.shown });
    }
    tips.sun = arrow(this.pos.live, this.u.sun, SUN_LEN * heL, COL.sun, 1.1); tips.n = arrow(this.pos.live, this.u.n, 2.15 * heL, COL.normal, 1.15);
    const a0 = ant(L.group, s.st.antenna, heL); rays.push({ a: a0, b: O, color: COL.earth, alpha: .95 }); if (s.st.mode === 'payload' && s.st.target === 'moon') rays.push({ a: this.pos.live, b: this.pos.moon, color: COL.payload, alpha: .95 });
    for (let i = nh; i < this.heads.length; i++) this.heads[i].visible = false; this.rays.set(rays); this.sight.set(sight);
    const E = this.D.eph, em = s.frame === 'em', lagOn = this._on('lagrange'); this.lag = []; if (lagOn) { const q = E.lagrange(s.t), F = E.frame(s.frame, s.t); for (const k of ['L1', 'L2', 'L3', 'L4', 'L5']) this.lag.push({ k, p: v3(toScene(E.toFrame(F, q[k]), 1 / U)) }); }
    this.axis.set(em && lagOn ? [{ a: this.lag[2].p, b: this.lag[1].p, color: COL.text3, alpha: .35 }] : []); this.moonTrail.mesh.visible = this._on('moontrail') && !em; this.sky.lines.visible = this._on('constellations');
    const r = this.renderer; r.clear(); this.sky.render(r, cam); r.clearDepth(); r.render(this.scene, cam); this.draws = (this.draws || 0) + 1; this._ink(tips, live, dist);
  }

  // ---------------------------------------------------------------- ink: ticks, labels, Sun pointer, scale (2D canvas over the picture)
  _ink(tips, live, dist) {
    const { g, w, h, s, dpr, hePx } = this, labels = this._on('labels'), small = this.host.classList.contains('st-small'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.lineJoin = 'round'; g.textBaseline = 'middle';
    // the ring on the screen, for picking, for the ticks and to keep labels off it
    const on = this.pts.filter(p => p.on), mid = [this.mid.x, this.mid.y], at = t => { const F = this.D.eph.frame(s.frame, t); return v3(toScene(this.D.eph.toFrame(F, this.D.eph.sampleSat(s.sat, t).rv), 1 / U)); };
    const boxes = []; for (const e of [this.hud, this.bar, this.legend, this.scale]) if (e.offsetWidth) boxes.push([e.offsetLeft - 4, e.offsetTop - 2, e.offsetWidth + 8, e.offsetHeight + 4]);
    const ask = [], put = (key, text, x, y, r, o = {}) => ask.push({ key, text, x, y, r, pr: 5, size: 11, color: COL.text2, weight: '', dir: Math.atan2(y - mid[1], x - mid[0]), ...o }); this.avoid = []; const marks = [], mark = (x, y, r) => marks.push([x - r, y - r, 2 * r, 2 * r]), disc = (x, y, r) => this.avoid.push([x - r, y - r, 2 * r, 2 * r]), q3 = new THREE.Vector3(), along = (a, b, r) => { const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(4, r))); for (let i = 0; i <= n; i++) disc(a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n, r); };
    const craft = (o, tip, k) => { const at = p => this._xy(q3.copy(p).applyMatrix4(o.group.matrixWorld)), c = at(new THREE.Vector3()); disc(c.x, c.y, .7 * k); for (const [a, b, e] of o.wings()) { const m = at(b); along(at(a), m, .36 * k); along(m, at(e), .36 * k); } along(c, this._xy(tip), 5); };
    for (const d of this.slots) if (d.shown > .5 && d.on) { craft(d.m, d.tip, hePx); if (labels) put('d' + d.t, d.label, d.x, d.y, 1.05 * hePx, { pr: 2, size: small ? 11 : 13, weight: 'bold', color: COL.text }); }
    craft(this.live[s.sat], tips.sun, this.heLpx); along(live, this._xy(tips.n), 6); const e = this._xy(new THREE.Vector3()), m = this._xy(this.pos.moon), o = this._xy(this.pos.other); if (e.on) mark(e.x, e.y, this.rEarth); if (m.on) mark(m.x, m.y, this.rMoon + 2); if (e.on) along(live, e, 3);
    // ticks at the switches
    if (this.view !== 'follow') for (const k of this.ticks) { const a = this._xy(at(k.t - 6 * HOUR)), b = this._xy(at(k.t + 6 * HOUR)), c = this._xy(at(k.t)); if (!c.on || Math.hypot(c.x - live.x, c.y - live.y) < .6 * this.heLpx) continue; let nx = -(b.y - a.y), ny = b.x - a.x; const n = Math.hypot(nx, ny) || 1; nx /= n; ny /= n; const q = small ? 5 : 7; g.lineCap = 'round'; for (const [col, lw] of [[COL.sky, 4.5], [COL.text, 1.7]]) { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(c.x - nx * q, c.y - ny * q); g.lineTo(c.x + nx * q, c.y + ny * q); g.stroke(); } if (labels) put('t' + k.t, k.text, c.x, c.y, q + 3, { pr: 3 }); }
    if (this.hover) { const c = this._xy(at(this.hover.t)); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(c.x, c.y, 5, 0, 7); g.stroke(); }
    // small bodies and points
    const inside = p => p.on && p.x > 4 && p.x < w - 4 && p.y > 4 && p.y < h - 4; if (this._on('other') && inside(o) && !(this.view === 'follow' && Math.hypot(o.x - live.x, o.y - live.y) < .8 * this.heLpx)) { g.fillStyle = COL.sky; g.strokeStyle = COL.text2; g.lineWidth = 1.4; g.beginPath(); g.arc(o.x, o.y, 3, 0, 7); g.fill(); g.stroke(); mark(o.x, o.y, 4); if (labels) { const near = Math.hypot(o.x - live.x, o.y - live.y) < 1.1 * this.heLpx; put('other', s.other.name, o.x, o.y, near ? 2 * this.heLpx : 7, { pr: near ? 1.2 : 6, size: 10.5, lead: near }); } }
    for (const l of this.lag) { const c = this._xy(l.p); if (!inside(c)) continue; g.strokeStyle = COL.text2; g.lineWidth = 1.2; g.beginPath(); g.moveTo(c.x - 3.5, c.y); g.lineTo(c.x + 3.5, c.y); g.moveTo(c.x, c.y - 3.5); g.lineTo(c.x, c.y + 3.5); g.stroke(); if (labels) put(l.k, l.k, c.x, c.y, 6, { pr: 7, size: 10.5 }); }
    if (labels) {
      if (e.on) put('earth', 'Earth', e.x, e.y, this.rEarth + 4, { pr: 1.5, dir: .5 }); if (m.on) put('moon', 'Moon', m.x, m.y, this.rMoon + 4, { pr: 4 });
      const tip = (k, text, p, col, turn) => { const c = this._xy(p); if (c.on) put(k, text, c.x, c.y, 5, { pr: 1, color: col, dir: Math.atan2(c.y - live.y, c.x - live.x) + turn }); }; const sm = this._sunEdge(), ts = this._xy(tips.sun); if (this.view !== 'follow' && Math.hypot(ts.x - sm.x, ts.y - sm.y) > 100) tip('sunv', 'Sun', tips.sun, COL.sun, 0); tip('n', 'n', tips.n, COL.normal, 1.6);
    }
    if (live.on) put('live', `${s.name} ${s.st.label}`, live.x, live.y, 1.05 * this.heLpx, { pr: 0, size: small ? 11 : 13, weight: 'bold', color: COL.text, must: true });
    const placed = this._place(ask.sort((a, b) => a.pr - b.pr), boxes, on, marks, w, h), box = this._edgeMark(placed, this._sunEdge(), 'Sun', COL.sun); if (this.view === 'follow') { const m = this._sunEdge(this.camera.position.clone().multiplyScalar(-1).normalize()); if (!m.in) this._edgeMark(box ? [...placed, box] : placed, m, 'Earth', COL.earth); } this._scale(dist);
  }
  /** Greedy placement: 16 directions round each point, the outward one first; a label that finds no free place is left out. */
  _place(ask, boxes, ring, marks, w, h) {
    const { g } = this, placed = [...boxes], hit = (b, c) => { const x = Math.min(b[0] + b[2], c[0] + c[2]) - Math.max(b[0], c[0]), y = Math.min(b[1] + b[3], c[1] + c[3]) - Math.max(b[1], c[1]); return x > 0 && y > 0 ? x * y : 0; };
    for (const a of ask) {
      g.font = `${a.weight} ${a.size}px ${FONT}`; const W = g.measureText(a.text).width + 4, H = a.size + 4, old = this.memo.get(a.key); let best = null;
      for (let i = 0; i < 16; i++) for (const more of [0, 7, 18]) { const da = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 8, d = a.dir + da, c = Math.cos(d), q = Math.sin(d), R = a.r + more + Math.min(W / 2 / Math.max(1e-6, Math.abs(c)), H / 2 / Math.max(1e-6, Math.abs(q))) * .9, b = [a.x + c * R - W / 2, a.y + q * R - H / 2, W, H]; let cost = Math.abs(da) * 5 + more; if (b[0] < 3 || b[1] < 3 || b[0] + W > w - 3 || b[1] + H > h - 3) cost += 400; for (const p of placed) { const z = hit(b, p); if (z) cost += 120 + z; } for (const p of marks) if (hit(b, p)) cost += 95; for (const p of this.avoid) cost += hit(b, p) * .8; for (const p of ring) if (p.x > b[0] - 1 && p.x < b[0] + W + 1 && p.y > b[1] - 1 && p.y < b[1] + H + 1) cost += 5; if (old != null && Math.abs(old - da) < .01) cost -= 14; if (!best || cost < best.cost) best = { cost, b, da }; }
      if (best.cost > 110 && !a.must) { this.memo.delete(a.key); continue; } this.memo.set(a.key, best.da); placed.push(best.b); const [x, y] = [best.b[0] + 2, best.b[1] + H / 2 + .5];
      if (a.lead) { const px = clamp(a.x, best.b[0], best.b[0] + W), py = clamp(a.y, best.b[1], best.b[1] + H), n = Math.hypot(px - a.x, py - a.y) || 1; g.strokeStyle = COL.text2; g.lineWidth = 1; g.beginPath(); g.moveTo(a.x + (px - a.x) * 4 / n, a.y + (py - a.y) * 4 / n); g.lineTo(px, py); g.stroke(); } g.strokeStyle = 'rgba(4,6,12,.85)'; g.lineWidth = 3.5; g.strokeText(a.text, x, y); g.fillStyle = a.color; g.fillText(a.text, x, y);
    }
    this.marks = marks; return placed;
  }
  /** Where the Sun (or another direction) is on the screen: { x, y, a, c, q, k } on the edge of the pane, or with in: true inside it. */
  _sunEdge(dir = this.sun) {
    const { w, h, camera: cam } = this, d = this.v.copy(dir).applyQuaternion(this.qf.copy(cam.quaternion).invert()), t = Math.tan(FOV * D2R / 2), nx = d.x / (-d.z * t * cam.aspect), ny = d.y / (-d.z * t); if (d.z < 0 && Math.abs(nx) < .98 && Math.abs(ny) < .96) return { in: true, x: (nx + 1) * w / 2, y: (1 - ny) * h / 2 };
    const a = Math.atan2(-d.y, d.x), c = Math.cos(a), q = Math.sin(a), k = Math.min((w / 2 - 14) / Math.max(1e-6, Math.abs(c)), (h / 2 - 16) / Math.max(1e-6, Math.abs(q))); return { x: w / 2 + c * k, y: h / 2 + q * k, a, c, q, k };
  }
  /** The Sun (or the Earth): a name beside the disc when it is in the picture, else an arrow at the edge.  Returns the box of the arrow. */
  _edgeMark(boxes, m, name, color) {
    const { g, w, h } = this; g.font = `bold 11px ${FONT}`; const text = (s, x, y) => { g.strokeStyle = 'rgba(4,6,12,.85)'; g.lineWidth = 3.5; g.strokeText(s, x, y); g.fillStyle = color; g.fillText(s, x, y); }; if (m.in) { text(name, m.x + 16, m.y + 12); return null; }
    // the place nearest to the true direction that is free of texts and spacecraft: a little inward or along the edge; the arrow keeps the true direction
    const { a, c, q, k } = m, W = g.measureText(name).width, solid = [...boxes, ...this.avoid, ...this.marks]; let best = null;
    for (let n = 0; n < 16; n++) for (let e = -12; e <= 12; e++) { const cost = 4 * n + 11 * Math.abs(e); if (best && cost >= best.cost) continue; const x = clamp(w / 2 + c * (k - 4 * n) - q * 9 * e, 12, w - 12), y = clamp(h / 2 + q * (k - 4 * n) + c * 9 * e, 14, h - 14), tx = clamp(x - W / 2 - c * 4, 5, w - W - 5), ty = y + (q < -.4 ? 18 : -16), b = [Math.min(tx, x - 8), Math.min(ty - 8, y - 8), Math.max(tx + W, x + 8), Math.max(ty + 8, y + 8)]; if (!solid.some(p => p[0] < b[2] && p[0] + p[2] > b[0] && p[1] < b[3] && p[1] + p[3] > b[1])) best = { cost, x, y, tx, ty }; }
    if (!best) return null; const { x, y, tx, ty } = best; g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.moveTo(-9, 0); g.lineTo(1, 0); g.stroke(); g.beginPath(); g.moveTo(9, 0); g.lineTo(0, -4.5); g.lineTo(0, 4.5); g.closePath(); g.fill(); g.restore();
    text(name, tx, ty); return [x - 12, y - 12, 24, 24];
  }
  _scale(dist) {
    const pxKm = this.f / dist / U; let km = 1; for (const v of [1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6, 2e6]) if (v * pxKm <= 130) km = v; this.scaleBar.style.width = `${(km * pxKm).toFixed(1)}px`; const text = km >= 1e6 ? `${km / 1e6} million km` : `${km.toLocaleString('en-US')} km`; if (this.scaleText.textContent !== text) this.scaleText.textContent = text;
  }
}
