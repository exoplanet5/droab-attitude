// Star background, constellation lines and the Sun, drawn before the scene with a camera that only turns.
// Stars and lines are in ICRF; root.quaternion carries them into the display frame.  After change6 c3d/js/scene.js.
import * as THREE from 'three';
import { D2R } from './util.js';

const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer;
/** Unit vector of (ra, dec) in scene axes (x, z, -y). */
const dirOf = (ra, dec) => { const a = ra * D2R, d = dec * D2R; return [Math.cos(d) * Math.cos(a), Math.sin(d), -Math.cos(d) * Math.sin(a)]; };

function sunTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), r = 128, q = g.createRadialGradient(r, r, 0, r, r, r);
  for (const [p, col] of [[0, 'rgba(255,255,250,1)'], [.085, 'rgba(255,250,225,1)'], [.12, 'rgba(255,226,150,.66)'], [.28, 'rgba(255,205,110,.20)'], [.6, 'rgba(255,190,100,.05)'], [1, 'rgba(255,190,100,0)']]) q.addColorStop(p, col);
  g.fillStyle = q; g.fillRect(0, 0, 256, 256); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Sky {
  /** hip = { stars: { n, ra, dec, mag, units } } packed, ref = { lines: [[ra, dec], ...][] } */
  constructor(hip, ref) {
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(38, 1, .01, 10); this.root = new THREE.Group(); this.scene.add(this.root);
    const S = hip.stars, ra = new Uint16Array(bytes(S.ra)), dec = new Int16Array(bytes(S.dec)), mag = new Int16Array(bytes(S.mag)), pos = new Float32Array(S.n * 3), look = new Float32Array(S.n * 2);
    for (let i = 0; i < S.n; i++) { const m = mag[i] * S.units.mag; pos.set(dirOf(ra[i] * S.units.deg, dec[i] * S.units.deg), 3 * i); look[2 * i] = Math.max(.8, .58 * (6.2 - m)); look[2 * i + 1] = Math.max(.14, Math.min(.75, .14 + .12 * (6.2 - m))); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('look', new THREE.BufferAttribute(look, 2));
    this.material = new THREE.ShaderMaterial({ uniforms: { pixelRatio: { value: 1 } }, transparent: true, depthWrite: false, depthTest: false,
      vertexShader: `attribute vec2 look; uniform float pixelRatio; varying vec2 vLook; varying float vSize;
        void main() { vLook = look; gl_PointSize = max(1.0, (look.x + 2.0) * pixelRatio); vSize = gl_PointSize / pixelRatio; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vLook; varying float vSize;
        void main() { float r = length(gl_PointCoord - vec2(0.5)) * vSize, a = (1.0 - smoothstep(max(0.0, vLook.x * 0.5 - 0.6), vLook.x * 0.5 + 0.6, r)) * vLook.y;
          if (a < 0.004) discard; gl_FragColor = vec4(vec3(0.86, 0.91, 1.0), a); }` });
    this.stars = new THREE.Points(g, this.material); this.stars.frustumCulled = false; this.root.add(this.stars);
    const seg = []; for (const l of ref.lines) for (let i = 1; i < l.length; i++) seg.push(...dirOf(...l[i - 1]), ...dirOf(...l[i]));
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x4a6396, transparent: true, opacity: .38, depthWrite: false, depthTest: false })); this.lines.frustumCulled = false; this.root.add(this.lines);
    this.sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTexture(), sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.sun.scale.setScalar(.17); this.sun.frustumCulled = false; this.scene.add(this.sun);
  }
  render(renderer, camera) {
    this.material.uniforms.pixelRatio.value = renderer.getPixelRatio(); this.camera.fov = camera.fov; this.camera.aspect = camera.aspect; this.camera.quaternion.copy(camera.quaternion);
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld(true); renderer.render(this.scene, this.camera);
  }
}
