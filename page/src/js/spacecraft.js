// DRO-A / DRO-B spacecraft model from data/geometry.json.  Body axes = the paper's X, Y, Z; unit H_e.
//   const sc = buildSpacecraft(geometry, 'A', { envMap, anisotropy });   scene.add(sc.group)
//   sc.setWingState(i)        tabulated state i of geometry.dro_a.states (see its kind: table | table5 | photo | fig15)
//   sc.setWingBlend(i, j, f)  0..1 between two states; parts listed in a state's absent_parts are hidden while that state is the nearer one
//   sc.setHighlight('z1' | 'z2' | 'payload' | 'wings' | 'pY' | 'mY' | part name | null)
//   sc.setArrows(true)        equivalent panel normal (yellow), wing normals (pale), antenna axes (blue), payload axis (orange);  sc.normal = current equivalent normal (body frame)
//   sc.dispose()
// All textures are drawn on canvases at build time.  makeEnvironment(renderer) gives a studio-in-space map for the metals.
import * as THREE from 'three';

// ---------------------------------------------------------------- small helpers
const V = a => new THREE.Vector3(a[0], a[1], a[2]);
const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// ---------------------------------------------------------------- textures
/** Crumpled foil: a tiling triangle mesh with random heights at three scales; every triangle is a flat facet, so creases
 *  are sharp and the reflections jump from facet to facet.  Returns {normal, color, rough} canvases. */
function foil(seed, base, n = 512) {
  const R = rng(seed), gx = new Float32Array(n * n), gy = new Float32Array(n * n), sh = new Float32Array(n * n), wrap = v => ((v % n) + n) % n;
  for (const [k, amp, tone] of [[7, .40, .42], [18, .40, .36], [46, .30, .26]]) {
    const P = Array.from({ length: k * k }, () => [R(), R(), R()]), at = (i, j) => { const q = P[((j + k) % k) * k + (i + k) % k]; return [(i + .12 + .76 * q[0]) * n / k, (j + .12 + .76 * q[1]) * n / k, (q[2] - .5) * amp * n / k]; };
    const tri = (A, B, C) => {
      const d = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]); if (Math.abs(d) < 1e-6) return; const zx = ((B[2] - A[2]) * (C[1] - A[1]) - (C[2] - A[2]) * (B[1] - A[1])) / d, zy = ((C[2] - A[2]) * (B[0] - A[0]) - (B[2] - A[2]) * (C[0] - A[0])) / d, t = (R() - .5) * tone;
      const x0 = Math.floor(Math.min(A[0], B[0], C[0])), x1 = Math.ceil(Math.max(A[0], B[0], C[0])), y0 = Math.floor(Math.min(A[1], B[1], C[1])), y1 = Math.ceil(Math.max(A[1], B[1], C[1]));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const u = ((x - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (y - A[1])) / d, v = ((B[0] - A[0]) * (y - A[1]) - (x - A[0]) * (B[1] - A[1])) / d; if (u < 0 || v < 0 || u + v >= 1) continue; const i = wrap(y) * n + wrap(x); gx[i] += zx; gy[i] += zy; sh[i] += t; }
    };
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1); if (P[j * k + i][2] > .5) { tri(a, b, c); tri(a, c, d); } else { tri(a, b, d); tri(b, c, d); } }
  }
  const soft = f => { const o = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) s += f[wrap(y + j) * n + wrap(x + i)] * (i || j ? 1 : 3); o[y * n + x] = s / 11; } return o; }, X = soft(gx), Y = soft(gy), S = soft(sh);
  const N = canvas(n, n), C = canvas(n, n), Q = canvas(n, n), [gn, gc, gq] = [N, C, Q].map(c => c.getContext('2d')), [dn, dc, dq] = [gn, gc, gq].map(g => g.createImageData(n, n));
  for (let i = 0; i < n * n; i++) {
    const o = i * 4, l = Math.hypot(X[i], Y[i], 1), t = 1 + S[i] * .22 + (X[i] - Y[i]) * .10; dn.data[o] = 127.5 - 127.5 * X[i] / l; dn.data[o + 1] = 127.5 + 127.5 * Y[i] / l; dn.data[o + 2] = 127.5 + 127.5 / l;
    for (let k = 0; k < 3; k++) dc.data[o + k] = clamp(base[k] * t, 0, 255); const r = clamp(165 + S[i] * 110, 90, 240); dq.data[o] = dq.data[o + 1] = dq.data[o + 2] = r; dn.data[o + 3] = dc.data[o + 3] = dq.data[o + 3] = 255;
  }
  gn.putImageData(dn, 0, 0); gc.putImageData(dc, 0, 0); gq.putImageData(dq, 0, 0); return { normal: N, color: C, rough: Q };
}
/** Solar cells: rows across the hinge, cropped corners, silver interconnects and bus bars. */
function cells(seed, aspect, { nx = 12, ny = 7, px = 1024, damaged = false } = {}) {
  const W = px, H = Math.round(px / aspect), c = canvas(W, H), g = c.getContext('2d'), R = rng(seed), m = W * .018, cw = (W - 2 * m) / nx, ch = (H - 2 * m) / ny;
  g.fillStyle = '#10131a'; g.fillRect(0, 0, W, H);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = m + i * cw, y = m + j * ch, p = W * .0022, k = Math.min(cw, ch) * .13, t = R(), gr = g.createLinearGradient(x, y, x + cw, y + ch), lum = 1 + (t - .5) * .22;
    if (damaged && R() < .3) { g.fillStyle = `rgb(${88 + 30 * t | 0},${84 + 28 * t | 0},${78 + 26 * t | 0})`; g.fillRect(x + p, y + p, cw - 2 * p, ch - 2 * p); continue; }
    const col = (r, q, b) => `rgb(${r * lum | 0},${q * lum | 0},${b * lum | 0})`; gr.addColorStop(0, col(22, 40, 108)); gr.addColorStop(.55, col(12, 25, 78)); gr.addColorStop(1, col(30, 46, 120));
    g.fillStyle = gr; g.beginPath(); g.moveTo(x + p + k, y + p); g.lineTo(x + cw - p, y + p); g.lineTo(x + cw - p, y + ch - p - k); g.lineTo(x + cw - p - k, y + ch - p); g.lineTo(x + p, y + ch - p); g.lineTo(x + p, y + p + k); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(150,170,220,.13)'; g.lineWidth = 1; for (let q = 1; q < 16; q++) { const yy = y + p + (ch - 2 * p) * q / 16; g.beginPath(); g.moveTo(x + p, yy); g.lineTo(x + cw - p, yy); g.stroke(); }      // grid fingers
    g.fillStyle = 'rgba(206,214,226,.72)'; for (const f of [.2, .8]) g.fillRect(x + cw * f - 1, y + p, 2, ch - 2 * p);                                                                                                        // bus bars
    g.fillStyle = 'rgba(224,228,234,.9)'; for (const f of [.2, .5, .8]) g.fillRect(x + cw * f - cw * .035, y - ch * .018, cw * .07, ch * .036);                                                                              // interconnect tabs
  }
  if (damaged) for (let k = 0; k < 26; k++) { let x = R() * W, y = R() * H, a = R() * 7; g.strokeStyle = `rgba(235,240,250,${.35 + .45 * R()})`; g.lineWidth = .8 + 1.6 * R(); g.beginPath(); g.moveTo(x, y); for (let q = 0; q < 6 + 9 * R(); q++) { a += (R() - .5) * 1.5; x += Math.cos(a) * W * .03; y += Math.sin(a) * W * .03; g.lineTo(x, y); } g.stroke(); }
  g.strokeStyle = 'rgba(210,214,220,.5)'; g.lineWidth = W * .004; g.strokeRect(m * .5, m * .5, W - m, H - m); return c;
}
/** Rear side, after the 2024 stills: carbon sheet, pale harness, connector stacks, inserts.  Canvas left = outboard, top = +h. */
function harness(seed, aspect, panel, sat, px = 1024) {
  const W = px, H = Math.round(px / aspect), c = canvas(W, H), g = c.getContext('2d'), R = rng(seed), X = x => (panel === 'P1' ? x : 1 - x) * W, Y = y => y * H;
  g.fillStyle = '#3d414b'; g.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 2) { const l = 56 + R() * 24 | 0; g.fillStyle = `rgba(${l},${l + 3},${l + 12},.55)`; g.fillRect(0, y, W, 1); }
  for (let i = 0; i < 26; i++) { const x = R() * W, y = R() * H, r = W * (.05 + .13 * R()), q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(190,196,208,${.05 + .08 * R()})`); q.addColorStop(1, 'rgba(190,196,208,0)'); g.fillStyle = q; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
  const wire = (pts, w = 1) => { const P = []; for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]], n = Math.max(2, Math.hypot(b[0] - a[0], b[1] - a[1]) * 14 | 0); for (let k = 0; k < n; k++) { const f = k / n, j = k ? .0045 : 0; P.push([X(a[0] + (b[0] - a[0]) * f + (R() - .5) * 2 * j), Y(a[1] + (b[1] - a[1]) * f + (R() - .5) * 2 * j)]); } } P.push([X(pts.at(-1)[0]), Y(pts.at(-1)[1])]);
    for (const [col, lw, o] of [['rgba(20,20,24,.55)', 9, 3], ['#cfc9b6', 6, 0], ['#f4f0e2', 2.6, -1]]) { g.strokeStyle = col; g.lineWidth = lw * w * W / 1024; g.lineJoin = g.lineCap = 'round'; g.beginPath(); P.forEach((p, i) => { const q = P[Math.min(i + 1, P.length - 1)]; i ? g.quadraticCurveTo(p[0], p[1] + o, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + o) : g.moveTo(p[0], p[1] + o); }); g.stroke(); } };
  const stack = (x, y, w, h, n) => { g.fillStyle = 'rgba(12,12,16,.5)'; g.fillRect(X(x) - w * W / 2 + 4, Y(y) - h * H / 2 + 5, w * W, h * H); for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? '#d8d4c6' : '#f3efe3'; g.fillRect(X(x) - w * W / 2 + i * w * W / n, Y(y) - h * H / 2, w * W / n - 2, h * H); } g.fillStyle = '#8f6a35'; g.fillRect(X(x) - w * W * .5, Y(y) - h * H * .08, w * W, h * H * .16); };
  const bars = (x, y, n) => { for (let i = 0; i < n; i++) { g.fillStyle = '#efeadb'; g.fillRect(X(x) - .055 * W, Y(y + i * .062) - .010 * H, .11 * W, .020 * H); g.fillStyle = '#b58a4a'; for (const f of [-.03, 0, .03]) g.fillRect(X(x) + f * W - 3, Y(y + i * .062) - .013 * H, 6, .026 * H); } };
  const insert = (x, y, r = .021, open = false) => { g.fillStyle = '#26282e'; g.beginPath(); g.arc(X(x), Y(y), r * W * 1.35, 0, 7); g.fill(); g.fillStyle = open ? '#08090c' : '#b9bcc4'; g.beginPath(); g.arc(X(x), Y(y), r * W, 0, 7); g.fill(); if (!open) { g.fillStyle = '#4b4e57'; g.beginPath(); g.arc(X(x), Y(y), r * W * .42, 0, 7); g.fill(); } };
  const wedge = (x, y, s) => { g.fillStyle = '#f2eee0'; g.beginPath(); g.moveTo(X(x), Y(y - .035)); g.lineTo(X(x + s * .055), Y(y)); g.lineTo(X(x), Y(y + .035)); g.closePath(); g.fill(); };
  if (panel === 'P1') {
    wire([[.03, .155], [.33, .155], [.54, .17], [1, .15]], 1.5); wire([[.33, .16], [.33, .95]]); wire([[.54, .17], [.54, .95]]); wire([[.62, .26], [.62, .65]], 1.2); wire([[.62, .26], [.99, .24]]); wire([[.08, .65], [.62, .65], [1, .66]]); wire([[.33, .95], [.54, .93], [.92, .92]]);
    wire([[.66, .155], [.68, .045], [1, .05]]); wire([[.68, .115], [1, .115]]); wire([[.81, .27], [.80, .64]]); wire([[.05, .16], [.05, .40]], 1.5); wire([[.05, .41], [.17, .41], [.17, .93]]); wire([[.07, .06], [.16, .07], [.17, .16]]); wire([[.33, .39], [.43, .39]]); wire([[.33, .54], [.43, .54]]);
    stack(.43, .39, .12, .085, 6); stack(.43, .54, .12, .10, 7); stack(.725, .455, .11, .11, 5); bars(.43, .72, 3); bars(.80, .085, 1); bars(.76, .20, 1);
    if (sat === 'A') { insert(.905, .39); insert(.905, .50, .021, true); insert(.905, .61); insert(.27, .21); insert(.27, .77); } else { for (const x of [.24, .77]) for (const d of [-.05, 0, .05]) insert(x, .5 + d, .013, d === 0); }
    wedge(.945, .195, 1); wedge(.055, .40, -1);
  } else {
    wire([[.07, .02], [.09, .13], [.32, .11], [.57, .135], [.93, .13], [.94, .04]]); wire([[.09, .13], [.08, .36]]); wire([[.57, .135], [.57, .66]], 1.3); wire([[.12, .385], [.36, .385], [.57, .38]]); wire([[.36, .385], [.36, .56], [.45, .56]]); wire([[.07, .66], [.4, .645], [.57, .66], [.93, .65]]); wire([[.16, .42], [.16, .65]]);
    wire([[.57, .47], [.66, .485], [.71, .40], [.68, .37]]); wire([[.93, .65], [.94, .42], [.98, .40]]); wire([[.93, .65], [.95, .80], [.95, .95]]); wire([[.07, .66], [.07, .97]]);
    stack(.465, .515, .12, .12, 5); if (sat === 'A') { insert(.19, .225); insert(.19, .775); insert(.855, .385); insert(.855, .5, .018, true); insert(.855, .615); } else { for (const x of [.24, .77]) for (const d of [-.05, 0, .05]) insert(x, .5 + d, .013, d === 0); }
    wedge(.11, .385, -1);
  }
  g.strokeStyle = '#8c8f97'; g.lineWidth = W * .008; g.strokeRect(0, 0, W, H); return c;
}
/** Studio-like sky for reflections: dark, one hard key, a wide cool fill, warm low rim.  Needs a WebGLRenderer. */
export function makeEnvironment(renderer, { key = 14, fill = 1.1 } = {}) {
  const s = new THREE.Scene(), add = (p, w, h, col, I) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(I), side: THREE.DoubleSide })); m.position.set(...p); m.lookAt(0, 0, 0); s.add(m); };
  s.background = new THREE.Color(0x07090e); add([6, 7, 5], 3.2, 3.2, 0xfff3df, key); add([-8, 2, 5], 8, 9, 0x9fb9e8, fill); add([8, 0, 2], 7, 10, 0xe8e2d6, .8 * fill); add([0, -8, 1], 12, 8, 0x5a6b8c, .9 * fill); add([3, 1, -9], 9, 7, 0xffe2bd, 1.3 * fill); add([-3, 9, -3], 5, 3, 0xffffff, 2.4 * fill);
  const g = new THREE.PMREMGenerator(renderer), t = g.fromScene(s, .035); g.dispose(); s.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); return t.texture;
}

// ---------------------------------------------------------------- materials
function makeMaterials(sat, panel, opt) {
  const metal = opt.envMap ? 1 : .38, tex = (c, srgb, rep) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (rep) t.repeat.set(rep, rep); t.anisotropy = opt.anisotropy || 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const f = foil(sat === 'A' ? 11 : 23, { A: [232, 150, 48], B: [240, 190, 40] }[sat]), env = opt.envMap ? { envMap: opt.envMap, envMapIntensity: opt.envMapIntensity ?? 1 } : {};
  const std = o => new THREE.MeshStandardMaterial({ ...env, ...o }), mli = (rep, tint, ns, r) => std({ map: tex(f.color, true, rep), normalMap: tex(f.normal, false, rep), roughnessMap: tex(f.rough, false, rep), normalScale: new THREE.Vector2(ns, ns), color: tint, metalness: .72 * metal, roughness: r });
  const cellMat = (p, damaged) => new THREE.MeshPhysicalMaterial({ ...env, map: tex(cells(p === 'P1' ? 5 : 7, panel.across / panel.along_hinge, { damaged }), true), emissive: 0x050a1c, metalness: .25, roughness: .34, clearcoat: 1, clearcoatRoughness: .08 });
  const M = {
    mli: mli(1.3, 0xffffff, 1, .62), foil: mli(2.6, 0xffffff, .9, .6), silver: mli(1.6, 0xffffff, .8, .5),
    white: std({ color: 0xe8e8ea, metalness: .05, roughness: .55 }), pale: std({ color: 0xcfd0a4, metalness: .12, roughness: .5 }), aluminium: std({ color: 0xb9bdca, metalness: .8 * metal, roughness: .36 }), dish: std({ color: 0xd9dbea, metalness: .25 * metal, roughness: .42, side: THREE.DoubleSide }), paleDish: std({ color: 0xd3d4a8, metalness: .1, roughness: .5, side: THREE.DoubleSide }),
    black: std({ color: 0x23252c, metalness: .35 * metal, roughness: .5 }), gold: std({ color: 0xc58a2e, metalness: .85 * metal, roughness: .35 }), trim: std({ color: sat === 'A' ? 0xb06d1c : 0xc89a16, metalness: .8 * metal, roughness: .45 }), yoke: std({ color: 0x2a2f45, metalness: .3 * metal, roughness: .45 }), frame: std({ color: 0x8f939d, metalness: .75 * metal, roughness: .4 }), green: std({ color: 0x3f9a4a, metalness: .1, roughness: .5 }), cable: std({ color: 0xe4dfcf, metalness: .05, roughness: .7 }), glass: std({ color: 0x0a0c14, metalness: .1, roughness: .08 }),
    cellsP1: cellMat('P1'), cellsP2: cellMat('P2'), backP1: std({ map: tex(harness(3, panel.across / panel.along_hinge, 'P1', sat), true), metalness: .1, roughness: .62 }), backP2: std({ map: tex(harness(4, panel.across / panel.along_hinge, 'P2', sat), true), metalness: .1, roughness: .62 }),
  };
  M.silver.map = null; M.silver.color.set(0xc9ccd6); if (sat === 'B') M.deadP2 = cellMat('P2', true); return M;
}
/** Solar cells that can be read against the sky: a soft fill that belongs to the camera, light lines between the cells, and a cap on the mirror image of the Sun.  The Sun stays the key light. */
const readable = (m, dead) => {
  m.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      float cellLine(float x, float n, float w) { float f = abs(fract(x * n - .5) - .5) / n, p = fwidth(x); return (1. - smoothstep(w, w + 1.3 * p, f)) * clamp(1.7 - 3.2 * p * n, 0., 1.); }`).replace('#include <opaque_fragment>', `{
      float face = abs(dot(normalize(vNormal), normalize(vViewPosition))), grid = max(cellLine(vMapUv.x, 12., .0014), cellLine(vMapUv.y, 7., .0022)); vec3 shine = max(outgoingLight - totalDiffuse, vec3(0.)); shine /= 1. + shine / .13;
      vec3 fill = ${dead ? 'diffuseColor.rgb * 1.1 + vec3(.012, .013, .016)' : 'diffuseColor.rgb * vec3(1.4, 1.8, 1.1) + vec3(.009, .030, .090)'}; outgoingLight = totalDiffuse + shine + fill * (.55 + .45 * face) + ${dead ? 'vec3(.06, .065, .08)' : 'vec3(.060, .120, .26)'} * grid; }
      #include <opaque_fragment>`);
  }; m.customProgramCacheKey = () => dead ? 'dead cells' : 'cells'; return m;
};
/** For a scene with one Sun and scene.environment: cells that stay readable, foil that does not outshine them.  Call once, before the first picture. */
export function dressMaterials(sc) { for (const [k, m] of Object.entries(sc.materials)) if (/^(cells|dead)/.test(k)) readable(Object.assign(m, { envMapIntensity: .28, specularIntensity: .45, roughness: .42 }), k[0] === 'd'); else { m.envMap = null; if (k === 'mli' || k === 'foil') m.color.multiplyScalar(.8); } }
const MAT = { mli_orange: 'mli', mli_yellow: 'foil', aluminium: 'aluminium', white: 'white', pale: 'pale', black: 'black', gold: 'gold', dish: 'dish', green: 'green' };

// ---------------------------------------------------------------- part shapes: local frame x = up, y = axis, base at y = 0
// lathe profiles must run so that the outside is on the left: up the outer wall, then inwards (outer to inner), or the faces are culled
const cyl = (r, h, n = 28, r2 = r, open = false) => new THREE.CylinderGeometry(r2, r, h, n, 1, open).translate(0, h / 2, 0);
const box = (a, h, b) => new THREE.BoxGeometry(a, h, b).translate(0, h / 2, 0);
const lathe = (pts, n = 48) => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), n);
const rod = (a, b, r, n = 8) => { const A = V(a), d = V(b).sub(A), g = cyl(r, d.length(), n); return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate(A.x, A.y, A.z); };
function shape(p, M) {
  const g = new THREE.Group(), m = M[MAT[p.material]] || M.aluminium, add = (geo, mat = m) => { const o = new THREE.Mesh(geo, mat); g.add(o); return o; }, s = p.style;
  if (p.shape === 'ring') {                                                       // round port: ring, bolts, foil-covered well
    add(lathe([[p.r, 0], [p.r, p.h * .7], [p.r * .93, p.h * 1.25], [p.r_in * 1.08, p.h * 1.25], [p.r_in, p.h], [p.r_in, 0]]), M.aluminium); add(new THREE.CircleGeometry(p.r_in, 40).rotateX(-Math.PI / 2).translate(0, p.h * .35, 0), M.silver);
    for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; add(cyl(.0035, .004, 8).translate(Math.cos(a) * (p.r + p.r_in) / 2, p.h * 1.25, Math.sin(a) * (p.r + p.r_in) / 2), M.black); }
  } else if (p.shape === 'dome') {
    add(new THREE.SphereGeometry(p.r, 56, 28, 0, 2 * Math.PI, 0, Math.PI / 2)); add(new THREE.TorusGeometry(p.r, .006, 8, 64).rotateX(Math.PI / 2).translate(0, .004, 0), M.aluminium); add(cyl(.03, .012, 24).translate(0, p.r - .006, 0), M.aluminium); add(cyl(.012, .022, 16).translate(0, p.r, 0), M.black);
  } else if (p.shape === 'dish') {
    const d = p.depth, y0 = p.h - d, R = p.r, face = p.material === 'pale' ? M.paleDish : M.dish, big = s === 'tripod', pr = []; for (let i = 0; i <= 18; i++) { const t = i / 18; pr.push([Math.max(t * R, 1e-4), y0 + d * t * t]); }
    add(lathe(pr, 72), face); add(lathe(pr.map(([r, y]) => [r + (r > .001 ? .003 : 0), y - .006]), 72), big ? M.foil : face); add(new THREE.TorusGeometry(R, big ? .006 : .0035, 8, 80).rotateX(Math.PI / 2).translate(0, p.h, 0), face); if (y0 > .004) add(cyl(R * (big ? .55 : .3), y0, 36, R * (big ? .42 : .22)), big ? M.foil : M.black);
    add(cyl(R * .13, d * .22, 24).translate(0, y0, 0), M.aluminium); const fy = p.h + (p.feed || .04), fr = R * (big ? .2 : .13); add(new THREE.TorusGeometry(fr, big ? .005 : .003, 8, 32).rotateX(Math.PI / 2).translate(0, fy, 0), M.aluminium); add(cyl(fr * .3, big ? .03 : .018, 16).translate(0, fy - (big ? .03 : .018), 0), M.black);
    if (big) { add(cyl(R * .16, .012, 24).translate(0, y0 + .004, 0), M.gold); for (let i = 0; i < 2; i++) { const a = i * Math.PI / 2 + Math.PI / 4; add(rod([Math.cos(a) * fr, fy, Math.sin(a) * fr], [-Math.cos(a) * fr, fy, -Math.sin(a) * fr], .0025), M.aluminium); } }
    else add(rod([0, y0, 0], [0, fy, 0], R * .045, 10), M.black);
    for (let i = 0; i < p.legs; i++) { const a = (i + .5) * 2 * Math.PI / p.legs, q = big ? .72 : .93; add(rod([Math.cos(a) * R * q, y0 + d * q * q, Math.sin(a) * R * q], [Math.cos(a) * fr, fy, Math.sin(a) * fr], big ? .0028 : .0017), M.aluminium); if (big) add(cyl(.012, .012, 10).translate(Math.cos(a) * R * q, y0 + d * q * q, Math.sin(a) * R * q), M.black); }
  } else if (p.shape === 'patchgrid') {
    const [a, b, h] = p.size, { rows: nr, cols: nc } = p, ca = a / nr, cb = b / nc;
    if (s === 'array') { add(box(a, h, b), M.black); for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const x = (i + .5) * ca - a / 2, z = (j + .5) * cb - b / 2; for (const [k, y, mt] of [[.9, .004, M.aluminium], [.66, .008, M.black], [.6, .011, M.aluminium], [.12, .014, M.black]]) add(box(ca * k, y, cb * k).translate(x, h - .001, z), mt); } }
    else { const e = .004; add(box(a - e, h - e, b - e), M.black); const nl = p.layers, ch = h / nl, t = (x, y, z, sx, sy, sz) => add(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), M.aluminium);
      for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) t((i + .5) * ca - a / 2, h - .003, (j + .5) * cb - b / 2, ca * .86, .008, cb * .86);
      for (let k = 0; k < nl; k++) { for (let i = 0; i < nr; i++) for (const q of [-1, 1]) t((i + .5) * ca - a / 2, (k + .5) * ch, q * (b / 2 - .002), ca * .86, ch * .86, .006); for (let j = 0; j < nc; j++) for (const q of [-1, 1]) t(q * (a / 2 - .002), (k + .5) * ch, (j + .5) * cb - b / 2, .006, ch * .86, cb * .86); } }
  } else if (p.shape === 'cone') {
    if (s === 'cup') {                                                           // stub, petal crown, pale cup
      const h = p.h; add(cyl(.036, h * .22, 24), M.pale); add(lathe([[.03, h * .22], [.054, h * .27], [.057, h * .36], [.042, h * .52], [.022, h * .56]], 40), M.black); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, o = add(new THREE.BoxGeometry(.016, h * .20, .006), M.white); o.position.set(Math.cos(a) * .053, h * .40, Math.sin(a) * .053); o.rotation.set(0, -a + Math.PI / 2, 0); o.rotateX(-.55); }
      add(cyl(.022, h * .2, 20).translate(0, h * .5, 0), M.pale); add(lathe([[.02, h * .66], [.048, h * .80], [.056, h * .92], [.054, h], [.046, h], [.040, h * .86], [.001, h * .80]], 40), M.pale); add(cyl(.013, .012, 14).translate(0, h * .84, 0), M.black);
    } else if (s === 'foot') {
      const f4 = (a, b, y0, y1) => add(new THREE.CylinderGeometry(b * Math.SQRT2, a * Math.SQRT2, y1 - y0, 4, 1).rotateY(Math.PI / 4).translate(0, (y0 + y1) / 2, 0), M.pale);   // square frustum, half widths a (bus side) and b
      add(cyl(.032, p.h * .4 + .03, 20).translate(0, -.03, 0), M.pale); f4(p.r_in, p.r * .86, p.h * .08, p.h * .86); f4(p.r * .97, p.r, p.h * .84, p.h);
      for (const x of [-1, 1]) for (const z of [-1, 1]) { add(cyl(.006, .006, 10).translate(x * p.r * .78, p.h, z * p.r * .78), M.black); }
    } else if (s === 'dumbbell') { add(cyl(p.r, .014, 24), M.aluminium); add(cyl(.011, p.h, 14), M.aluminium); add(lathe([[.011, p.h * .72], [p.r * .95, p.h], [p.r * .8, p.h], [.004, p.h * .8]], 28), M.dish); add(cyl(.010, .008, 14).translate(0, .013, 0), M.black); }
    else if (s === 'frame') { for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) add(rod([x * p.r, 0, z * p.r], [x * p.r_in, p.h, z * p.r_in], .006), M.black); add(box(p.r * 2.4, .008, p.r * 2.4), M.black); }
    else add(cyl(p.r, p.h, 28, p.r_in || .001));
  } else if (p.shape === 'wire') {                                                // thin line through body-frame points, standoffs at p.knots
    const q = frameQuat(p.axis, p.up).invert(), L = p.path.map(a => V(a).sub(V(p.pos)).applyQuaternion(q)); add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(L, false, 'catmullrom', .15), 80, p.r, 6), M.cable); for (const k of p.knots || []) add(box(.016, .014, .016).translate(L[k].x, L[k].y - .012, L[k].z), M.black);
  } else if (p.shape === 'cylinder') {
    if (p.plate) { add(box(p.plate, .010, p.plate), p.material === 'pale' ? M.pale : M.black); for (const x of [-1, 1]) for (const z of [-1, 1]) add(cyl(.005, .006, 8).translate(x * p.plate * .38, .010, z * p.plate * .38), M.black); }
    if (s === 'open') { const t = p.r * .13; add(lathe([[p.r, 0], [p.r, p.h], [p.r - t, p.h], [p.r - t, p.h * .45], [.0005, p.h * .4]], 36), m); add(new THREE.TorusGeometry(p.r, p.r * .06, 6, 36).rotateX(Math.PI / 2).translate(0, p.h, 0), m); add(cyl(p.r * .8, .003, 28).translate(0, p.h * .46, 0), p.payload || p.r > .03 ? M.glass : M.black); if (p.r > .034) add(new THREE.TorusGeometry(p.r * 1.03, p.r * .09, 6, 36).rotateX(Math.PI / 2).translate(0, p.h * .35, 0), M.black); }
    else if (s === 'thruster') { const h = p.h; add(box(.046, h * .16, .036), M.black); add(box(.034, h * .52, .028).translate(0, h * .1, 0), M.black); add(cyl(p.r * .85, h * .16, 14).translate(0, h * .5, 0), M.aluminium); add(cyl(.0065, h * .5, 12, .005).translate(0, h * .5, 0), M.aluminium); add(box(.05, .012, .010).translate(0, h * .34, .012), M.black); }
    else if (s === 'drive') { add(cyl(p.r, p.h * .5, 40), M.aluminium); add(lathe([[p.r * .9, p.h * .5], [p.r * .82, p.h * .85], [p.r * .5, p.h], [p.r * .3, p.h * 1.05], [.001, p.h * 1.05]], 40), M.aluminium); for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; add(new THREE.BoxGeometry(p.r * .26, .006, p.r * .12).rotateY(-a).translate(Math.cos(a) * p.r * .74, p.h * .86, Math.sin(a) * p.r * .74), M.black); } }
    else if (s === 'joint') { add(cyl(p.r, p.h, 24)); for (const f of [.02, .3, .62, .9]) add(cyl(p.r * 1.18, p.h * .08, 24).translate(0, p.h * f, 0), f === .3 ? M.pale : M.black); }
    else { add(cyl(p.r, p.h, 24)); if (p.plate) add(cyl(p.r * .7, .004, 18).translate(0, p.h, 0), M.black); }
  } else {                                                                        // box family: size = [along up, across, height]
    const [a, b, h] = p.size;
    if (s === 'frame') { const t = a * .13; for (const q of [-1, 1]) { add(box(t, h, b).translate(q * (a - t) / 2, 0, 0), M.gold); add(box(a, h, t).translate(0, 0, q * (b - t) / 2), M.gold); } add(box(a - t, h * .25, b - t), M.trim); }
    else if (s === 'racetrack') { const P = [], w = Math.min(a, b) / 2, L = Math.max(a, b) / 2 - w, alongX = a > b; for (let i = 0; i < 64; i++) { const t = i / 64 * 2 * Math.PI, c = Math.cos(t), k = Math.sin(t), q = [w * k, 0, w * c + (c >= 0 ? L : -L)]; P.push(alongX ? new THREE.Vector3(q[2], 0, q[0]) : new THREE.Vector3(...q)); } add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(P, true, 'catmullrom', .1), 160, .006, 6, true), M.trim); }
    else if (s === 'deck') { const o = box(a, h, b), uv = o.attributes.uv, dims = [[b, h], [b, h], [a, b], [a, b], [a, h], [a, h]]; for (let i = 0; i < 24; i++) uv.setXY(i, uv.getX(i) * dims[i >> 2][0], uv.getY(i) * dims[i >> 2][1]); add(o); }      // foil at the scale of the bus
    else if (s === 'plate') { add(box(a, h * .35, b), M.pale); add(box(a * .9, .008, b * .9).rotateZ(.35).translate(0, h, 0), M.pale); for (let i = 0; i < 9; i++) add(cyl(.006, .01, 8).rotateZ(.35).translate((i % 3 - 1) * a * .27, h + .002 + (i % 3 - 1) * a * .1, ((i / 3 | 0) - 1) * b * .27), M.black); }
    else if (s === 'nozzles') { add(box(a, h * .3, b), M.trim); add(box(a * .7, h, b * .6), M.pale); for (const q of [-1, 1]) { const x = q * a * .19; add(lathe([[p.nozzle_r * .7, h], [p.nozzle_r, h + p.nozzle_h], [p.nozzle_r * .82, h + p.nozzle_h], [p.nozzle_r * .45, h + p.nozzle_h * .3], [.001, h + p.nozzle_h * .28]], 24).translate(x, 0, 0), M.pale); add(new THREE.TorusGeometry(p.nozzle_r, .0025, 6, 24).rotateX(Math.PI / 2).translate(x, h + p.nozzle_h, 0), M.black); } }
    else if (s === 'bracket') { add(box(a, h, b), M.trim); for (const x of [-1, 1]) for (const z of [-1, 1]) add(cyl(.006, .006, 8).translate(x * a * .32, h, z * b * .32), M.black); }
    else add(box(a, h, b));
  }
  return g;
}
/** One mesh per material instead of one per primitive: a spacecraft costs about a third of the draw calls. */
function merged(g) {
  const by = new Map(), out = new THREE.Group(), keep = []; g.updateMatrixWorld(true);
  g.traverse(o => { if (!o.isMesh) return; if (o.isInstancedMesh || Array.isArray(o.material)) { keep.push(o); return; } if (!by.has(o.material)) by.set(o.material, []); by.get(o.material).push(o); });
  for (const [mat, list] of by) {
    const P = [], N = [], T = [], I = []; for (const o of list) { const q = o.geometry.clone().applyMatrix4(o.matrixWorld), b = P.length / 3, ix = q.index ? q.index.array : Array.from({ length: q.attributes.position.count }, (_, i) => i); for (const v of q.attributes.position.array) P.push(v); for (const v of q.attributes.normal.array) N.push(v); for (const v of q.attributes.uv.array) T.push(v); for (const i of ix) I.push(i + b); q.dispose(); o.geometry.dispose(); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); geo.setIndex(I); const m = new THREE.Mesh(geo, mat); m.userData.part = list[0].userData.part; out.add(m);
  }
  for (const o of keep) { o.applyMatrix4(new THREE.Matrix4()); o.matrixWorld.decompose(o.position, o.quaternion, o.scale); out.add(o); } return out;
}
const frameQuat = (axis, up) => { const y = V(axis).normalize(); let x = up ? V(up) : Math.abs(y.x) < .9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1); x.addScaledVector(y, -x.dot(y)); if (x.lengthSq() < 1e-6) x.set(0, 1, 0).addScaledVector(y, -y.y); x.normalize(); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y))); };

// ---------------------------------------------------------------- bus and wings
function bus(size, M, sat) {
  const g = new THREE.Group(), [X, Y, Z] = size, b = new THREE.Mesh(new THREE.BoxGeometry(X, Y, Z), M.mli), uv = b.geometry.attributes.uv, dims = [[Z, Y], [Z, Y], [X, Z], [X, Z], [X, Y], [X, Y]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = f * 4 + i; uv.setXY(k, uv.getX(k) * dims[f][0] + f * .37, uv.getY(k) * dims[f][1] + f * .21); } g.add(b);
  const t = .016, e = .003, S = [X, Y, Z];                                          // edge trims and rivet rows
  for (let a = 0; a < 3; a++) { const o = [0, 1, 2].filter(i => i !== a); for (const s of [-1, 1]) for (const q of [-1, 1]) { const d = [t, t, t], c = [0, 0, 0]; d[a] = S[a] + 2 * e; c[o[0]] = s * (S[o[0]] / 2 - t / 2 + e); c[o[1]] = q * (S[o[1]] / 2 - t / 2 + e); const m = new THREE.Mesh(new THREE.BoxGeometry(...d), M.trim); m.position.set(...c); g.add(m); } }
  const P = [], N = 15; for (let a = 0; a < 3; a++) for (const s of [-1, 1]) { const [u, v] = [0, 1, 2].filter(i => i !== a); for (const [i, j] of [[u, v], [v, u]]) for (const q of [-1, 1]) for (let k = 0; k < N; k++) { const c = [0, 0, 0]; c[a] = s * (S[a] / 2 + .001); c[i] = ((k + .5) / N - .5) * (S[i] - .08); c[j] = q * (S[j] / 2 - .034); P.push([c, a]); } }
  const r = new THREE.InstancedMesh(new THREE.CylinderGeometry(.0048, .0048, .005, 8), M.black, P.length), m4 = new THREE.Matrix4(), Q = [new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Quaternion(), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0))];
  P.forEach(([c, a], i) => r.setMatrixAt(i, m4.compose(V(c), Q[a], new THREE.Vector3(1, 1, 1)))); g.add(r); return g;
}
function wing(w, size, M, key, sat) {
  const g = new THREE.Group(), O = V(w.root), T = size.thickness ?? .018, put = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.userData.part = name; g.add(m); return m; }, rel = p => V(p).sub(O), rr = (a, b, r, mat) => put(rod(rel(a).toArray(), rel(b).toArray(), r, 12), mat, key);
  for (const p of w.panels) {
    const c = p.corners.map(rel), s = c[1].clone().sub(c[0]), h = c[3].clone().sub(c[0]), n = V(p.n_cell), W = s.length(), H = h.length(), P1 = p.name === 'P1', geo = new THREE.BoxGeometry(W, H, T), front = p.live ? M['cells' + p.name] : M.deadP2 || M.cellsP2;
    const m = new THREE.Mesh(geo, [M.frame, M.frame, M.frame, M.frame, front, M['back' + p.name]]); s.normalize(); h.normalize(); m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(s, h, n)); m.position.copy(c[0]).add(c[2]).multiplyScalar(.5); m.userData.part = `${key} ${p.name}`; m.name = `${key}_${p.name}`; g.add(m);
    for (const e of [-1, 1]) { const b = new THREE.Mesh(new THREE.BoxGeometry(.035, .05, T * 1.7), M.yoke); b.quaternion.copy(m.quaternion); b.position.copy(m.position).addScaledVector(s, (P1 ? 1 : -1) * W / 2).addScaledVector(h, e * (H / 2 - .035)); b.userData.part = key; g.add(b); }
  }
  const y = w.yoke; rr(...y.arm, y.r * 1.35, M.yoke); rr(...y.bar, y.r * 1.25, M.yoke); y.links.forEach(l => rr(...l, y.r, M.yoke)); rr(...y.brace, y.r * 1.1, M.yoke);
  const mid = y.brace[0].map((v, i) => (v + y.brace[1][i]) / 2); rr(mid, y.arm[1], y.r * 1.7, M.yoke);
  const [a, b] = [rel(w.panels[0].corners[1]).add(rel(w.panels[0].corners[2])).multiplyScalar(.5), rel(w.panels[1].corners[0]).add(rel(w.panels[1].corners[3])).multiplyScalar(.5)], hh = V(w.hinge).multiplyScalar(size.along_hinge * .5); for (const f of [-.86, .86]) put(rod(a.clone().addScaledVector(hh, f).toArray(), b.clone().addScaledVector(hh, f).toArray(), .009, 8), M.yoke, key);
  g.position.copy(O); g.name = 'wing_' + key; return g;
}

// ---------------------------------------------------------------- public
export function buildSpacecraft(geometry, sat = 'A', options = {}) {
  const id = /b$/i.test(sat) ? 'B' : 'A', d = geometry['dro_' + id.toLowerCase()] || geometry, M = makeMaterials(id, d.panel_size, options), group = new THREE.Group(); group.name = d.name;
  const body = merged(bus(d.bus.size, M, id)); body.name = 'bus'; body.traverse(o => { o.userData.part = 'bus'; }); group.add(body);
  for (const p of d.parts) { const g = merged(shape(p, M)); g.position.set(...p.pos); g.quaternion.copy(frameQuat(p.axis, p.up)); g.name = p.name; g.traverse(o => { o.userData.part = p.name; o.userData.antenna = p.antenna; o.userData.payload = p.payload; }); group.add(g); }
  const hideable = [...new Set(d.states.flatMap(s => s.absent_parts || []))].map(n => group.getObjectByName(n)).filter(Boolean);
  const wingMerged = k => { const w = wing(d.wings[k], d.panel_size, M, k, id), at = w.position.clone(); w.position.set(0, 0, 0); const g = merged(w); g.position.copy(at); g.name = 'wing_' + k; g.traverse(o => { if (o.isMesh && !o.userData.part) o.userData.part = k; }); return g; };
  const wings = { pY: wingMerged('pY'), mY: wingMerged('mY') }, root = { pY: V(d.wings.pY.root), mY: V(d.wings.mY.root) }; group.add(wings.pY, wings.mY);
  const tether = { pY: new THREE.Mesh(new THREE.BufferGeometry(), M.cable), mY: new THREE.Mesh(new THREE.BufferGeometry(), M.cable) }; for (const k in tether) { tether[k].visible = false; tether[k].userData.part = k; group.add(tether[k]); }
  // axes
  const arrows = new THREE.Group(); arrows.visible = false; group.add(arrows); const arrow = (dir, col, len = 1.25) => { const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .95 }); g.add(new THREE.Mesh(cyl(.0085, len - .09, 12), m), new THREE.Mesh(cyl(.028, .09, 20, .0005).translate(0, len - .09, 0), m)); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()); arrows.add(g); return g; };
  const nA = arrow(new THREE.Vector3(0, 0, 1), 0xffd54f, 1.5); arrow(new THREE.Vector3(0, 0, 1), 0x4fc3f7); arrow(new THREE.Vector3(0, 0, -1), 0x4fc3f7); if (d.axes.payload) arrow(V(d.axes.payload), 0xff8a65);
  const wingArrows = []; for (const k of ['pY', 'mY']) { const live = d.wings[k].panels.filter(p => p.live), c = new THREE.Vector3(); live.forEach(p => p.corners.forEach(q => c.add(V(q)))); c.multiplyScalar(1 / (4 * live.length)).sub(root[k]); const a = arrow(V(live[0].n_cell), 0xffecb3, .55); arrows.remove(a); a.position.copy(c); a.scale.set(.7, 1, .7); a.visible = false; wings[k].add(a); wingArrows.push(a); }
  const st = d.states, qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), va = new THREE.Vector3(), normal = new THREE.Vector3();
  const api = { group, wings, states: st, materials: M, normal, spec: d, arrows,
    setWingBlend(i, j, f) {
      const a = st[clamp(i, 0, st.length - 1)], b = st[clamp(j, 0, st.length - 1)]; f = clamp(f, 0, 1); normal.set(0, 0, 0); const gone = (f < .5 ? a : b).absent_parts || []; for (const o of hideable) o.visible = !gone.includes(o.name);
      for (const k of ['pY', 'mY']) {
        const w = wings[k]; qa.fromArray(a.wing_quat[k]); qb.fromArray(b.wing_quat[k]); w.quaternion.slerpQuaternions(qa.normalize(), qb.normalize(), f); va.fromArray(a.wing_offset[k]).lerp(V(b.wing_offset[k]), f); w.position.copy(root[k]).add(va);
        for (const p of d.wings[k].panels) if (p.live) normal.add(V(p.n_cell).applyQuaternion(w.quaternion));
        const t = tether[k]; t.visible = va.length() > .06; if (t.visible) { t.geometry.dispose(); const A = V(d.wings[k].root), B = w.position.clone(), m = A.clone().lerp(B, .5).add(new THREE.Vector3(-.05, 0, .06)); t.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([A, m, B]), 32, .008, 8); }
      }
      normal.normalize(); nA.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal); return api;
    },
    setWingState(i) { return api.setWingBlend(i, i, 0); },
    setArrows(on) { arrows.visible = !!on; wingArrows.forEach(a => { a.visible = !!on; }); return api; },
    setHighlight(what, color = 0x4fc3f7, intensity = .55) {
      group.traverse(o => { if (o.userData.keep) { o.material = o.userData.keep; delete o.userData.keep; } }); lit.forEach(m => m.dispose()); lit.length = 0; if (!what) return api;
      const hit = u => what === u.part || (what === 'z1' || what === 'z2') && u.antenna === what || what === 'payload' && u.payload || what === 'wings' && /^(pY|mY)/.test(u.part || '') || (what === 'pY' || what === 'mY') && (u.part || '').startsWith(what), map = new Map();
      const glow = m => { if (!map.has(m)) { const c = m.clone(); if (c.emissive) { c.emissive.set(color); c.emissiveIntensity = intensity; } map.set(m, c); lit.push(c); } return map.get(m); };
      group.traverse(o => { if (o.isMesh && o.userData.part && hit(o.userData)) { o.userData.keep = o.material; o.material = Array.isArray(o.material) ? o.material.map(glow) : glow(o.material); } }); return api;
    },
    dispose() { api.setHighlight(null); group.traverse(o => { if (o.isMesh) { o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); } }); [arrows, ...wingArrows].forEach(g => g.traverse(o => o.material?.dispose())); for (const m of Object.values(M)) { for (const k of ['map', 'normalMap', 'roughnessMap']) m[k]?.dispose(); m.dispose(); } group.removeFromParent(); } };
  const lit = []; const start = options.state ?? Math.max(0, st.findIndex(s => s.kind === 'fig15')); return api.setWingState(start);
}
