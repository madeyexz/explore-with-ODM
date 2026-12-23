// Everything about the hollows that glows, smokes or flies: cores, lamps, beams, light bursts, sparks, dust, rings on the
// ground and loose scrap. Each sort is one instanced draw, filled anew every frame from fixed arrays.
import * as THREE from 'three';
import { Kit, S } from './kit';
import type { Rng } from './rng';

export const MOST = 24; // hollows at once
const CORES = MOST * 5 + 24, SPARKS = 420, PUFFS = 420, CHUNKS = 130, RINGS = 40, STILL = MOST * 8 + 32;

const BILLBOARD = /* glsl */ `
attribute vec4 place; // xyz, size
attribute vec4 tint;
attribute float least; // the smallest it may look: size per metre of distance
varying vec4 vTint;
varying vec2 vUv;
varying float vFog;
void main() {
  vUv = position.xy * 2.0;
  vTint = tint;
  vec4 mv = viewMatrix * vec4(place.xyz, 1.0);
  float size = max(place.w, -mv.z * least);
  mv.z += min(size * FORWARD, -mv.z * 0.5);
  mv.xy += position.xy * size;
  vFog = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const FOG = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    uniform float fogDensity;
    float clearAir(float d) { return exp(-fogDensity * fogDensity * d * d); }
  #else
    uniform float fogNear;
    uniform float fogFar;
    float clearAir(float d) { return 1.0 - smoothstep(fogNear, fogFar, d); }
  #endif
#else
  float clearAir(float d) { return 1.0; }
#endif`;
const OUT = '#include <tonemapping_fragment>\n#include <colorspace_fragment>';

const NOISE = /* glsl */`
float puffHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float puffNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(puffHash(i), puffHash(i + vec2(1, 0)), f.x), mix(puffHash(i + vec2(0, 1)), puffHash(i + vec2(1, 1)), f.x), f.y);
}`;
/** What each sort of square shows, from vUv (-1..1), r and vTint: sets c. */
const LOOKS = {
  light: 'float a = pow(1.0 - r, 2.4) + 0.5 * smoothstep(0.26, 0.0, r);\n  vec4 c = vec4(vTint.rgb, vTint.a * a);',
  // a cloud that frays as it thins, lit from above
  dust: `vec2 q = vUv * 1.7 + vTint.rg * 97.0;
  float n = 0.55 * puffNoise(q) + 0.3 * puffNoise(q * 2.3) + 0.15 * puffNoise(q * 5.1);
  float a = smoothstep(0.0, 0.55, (1.0 - r) * 1.15 - (1.0 - n) * (0.85 - vTint.a));
  a *= smoothstep(-0.6, 0.1, vUv.y) * smoothstep(1.0, 9.0, vFog); // out before it meets the ground or the eye, where it would show an edge
  vec4 c = vec4(vTint.rgb * (0.72 + 0.32 * vUv.y + 0.5 * (n - 0.5)), min(1.0, vTint.a * 1.5) * a);`,
  // a ball of thick amber glass with a fire in it: the square carries the picture of a sphere
  glass: `vec3 n = vec3(vUv, sqrt(1.0 - r * r));
  vec2 q = n.xy * (1.5 - 0.5 * n.z) * 2.2;
  float fire = puffNoise(q + vec2(vTint.g * 3.0, -vTint.g * 5.0)) * 0.6 + puffNoise(q * 2.7 - vTint.g * 4.0) * 0.4;
  float deep = pow(n.z, 1.6), heat = deep * (0.62 + 0.7 * fire);
  vec3 g = mix(vec3(0.3, 0.035, 0.0), vec3(1.5, 0.36, 0.006), smoothstep(0.05, 0.7, heat));
  g = mix(g, vec3(2.6, 0.95, 0.06), smoothstep(0.66, 1.25, heat)) * vTint.r;
  float up = n.y * 0.5 + 0.5, fresnel = 0.03 + 0.4 * pow(1.0 - n.z, 5.0);
  g += fresnel * mix(vec3(0.12, 0.11, 0.1), vec3(0.75, 0.9, 1.1), smoothstep(0.35, 0.75, up));
  g += 0.9 * smoothstep(0.988, 0.999, dot(n, normalize(vec3(0.42, 0.62, 0.66))));
  g = mix(g, vec3(1.75, 0.33, 0.0) * vTint.r, smoothstep(0.07, 0.18, fwidth(r))); // far off, one plain amber: no window has it
  vec4 c = vec4(g, 1.0 - smoothstep(1.0 - 1.5 * fwidth(r), 1.0, r));`,
} as const;

/** A pool of camera-facing squares. */
class Billboards {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly place: THREE.InstancedBufferAttribute;
  private readonly tint: THREE.InstancedBufferAttribute;
  private readonly least: THREE.InstancedBufferAttribute;
  private n = 0;
  constructor(private readonly room: number, look: keyof typeof LOOKS) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0].map((v) => v / 2), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.place = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4);
    this.least = new THREE.InstancedBufferAttribute(new Float32Array(room), 1);
    for (const [k, a] of [['place', this.place], ['tint', this.tint], ['least', this.least]] as const) g.setAttribute(k, a.setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      defines: { FORWARD: look === 'glass' ? '0.0' : '0.5' },
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fog: true, transparent: true, depthWrite: look === 'glass',
      blending: look === 'light' ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: BILLBOARD,
      fragmentShader: `varying vec4 vTint;\nvarying vec2 vUv;\nvarying float vFog;\n${FOG}\n${NOISE}\nvoid main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  ${LOOKS[look]}
  gl_FragColor = vec4(c.rgb, c.a * ${look === 'glass' ? 'mix(0.75, 1.0, clearAir(vFog))' : 'clearAir(vFog)'});
  ${OUT}
}`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = { glass: 8, dust: 11, light: 12 }[look];
  }
  add(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, least = 0): void {
    if (this.n >= this.room) return;
    const i = this.n++, p = this.place.array, t = this.tint.array;
    p[i * 4] = x; p[i * 4 + 1] = y; p[i * 4 + 2] = z; p[i * 4 + 3] = size;
    t[i * 4] = r; t[i * 4 + 1] = g; t[i * 4 + 2] = b; t[i * 4 + 3] = a;
    this.least.array[i] = least;
  }
  flush(): void {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) this.place.needsUpdate = this.tint.needsUpdate = this.least.needsUpdate = true;
    this.n = 0;
  }
}

/** Instances of one solid shape, filled anew every frame. */
class Copies {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private readonly m = new THREE.Matrix4();
  private readonly c = new THREE.Color();
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, private readonly room: number) {
    this.mesh = new THREE.InstancedMesh(geometry, material, room);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
  }
  add(p: THREE.Vector3, q: THREE.Quaternion, s: THREE.Vector3, r: number, g: number, b: number): void {
    if (this.n >= this.room) return;
    this.mesh.setMatrixAt(this.n, this.m.compose(p, q, s));
    this.mesh.setColorAt(this.n++, this.c.setRGB(r, g, b));
  }
  flush(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; }
    this.n = 0;
  }
}

export class Effects {
  private readonly cores = new Billboards(CORES, 'glass');
  private readonly lamps: Copies;
  private readonly beams: Copies;
  private readonly rings: Copies;
  private readonly chunks: Copies;
  private readonly light = new Billboards(SPARKS + STILL, 'light');
  private readonly dust = new Billboards(PUFFS, 'dust');
  private readonly root = new THREE.Group();
  // sparks and puffs: x y z vx vy vz | age life size grow | r g b a; the oldest is overwritten
  private readonly spark = new Float32Array(SPARKS * 14);
  private readonly puff = new Float32Array(PUFFS * 14);
  private sparkAt = 0;
  private puffAt = 0;
  private time = 0;
  private readonly chunk: { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: THREE.Vector3; age: number; life: number; floor: number; r: number; g: number; b: number }[] = [];
  private chunkAt = 0;
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  constructor(private readonly scene: THREE.Scene, private readonly rng: Rng, scrap: THREE.Material) {
    const disc = new THREE.SphereGeometry(1, 20, 5, 0, Math.PI * 2, 0, 0.62).rotateX(Math.PI / 2).translate(0, 0, -Math.cos(0.62));
    disc.scale(1 / Math.sin(0.62), 1 / Math.sin(0.62), 0.7);
    // a stepped lens as in a lighthouse: dazzling along its own axis, glass and glow from the side
    this.lamps = new Copies(disc, new THREE.ShaderMaterial({
      vertexShader: `varying vec3 vCol; varying vec3 vAt; varying vec3 vN; varying vec3 vAxis; varying vec3 vEye;
void main() {
  vAt = position; vCol = instanceColor;
  mat3 turn = mat3(viewMatrix) * mat3(instanceMatrix);
  vN = normalize(turn * normal); vAxis = normalize(turn * vec3(0.0, 0.0, 1.0));
  vec4 mv = viewMatrix * instanceMatrix * vec4(position, 1.0);
  vEye = -normalize(mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `varying vec3 vCol; varying vec3 vAt; varying vec3 vN; varying vec3 vAxis; varying vec3 vEye;
void main() {
  float r = length(vAt.xy), step_ = r < 0.3 ? 0.0 : fract((r - 0.3) * 9.0), w = fwidth(r) * 9.0, near = 1.0 - smoothstep(0.25, 0.7, w);
  float groove = r < 0.3 ? 1.0 : mix(0.8, 0.55 + 0.45 * smoothstep(0.0, 0.35, step_), near);
  float along = max(0.0, dot(normalize(vEye), normalize(vAxis))), core = exp(-r * r * 5.0);
  vec3 c = vCol * groove * (0.3 + 0.5 * core + (0.5 + 1.6 * core) * along * along * along);
  vec3 n = normalize(vN);
  c += (0.05 + 0.5 * pow(1.0 - max(0.0, dot(n, normalize(vEye))), 3.0)) * mix(vec3(0.1), vec3(0.6, 0.75, 0.95), n.y * 0.5 + 0.5);
  gl_FragColor = vec4(c * (1.0 - 0.7 * smoothstep(0.93, 1.0, r)), 1.0);
  ${OUT}
}`,
    }), MOST);
    const cone = new THREE.CylinderGeometry(1, 0.13, 1, 28, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    this.beams = new Copies(cone, new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vCol; varying float vAlong; varying float vEdge; varying float vFog;
void main() {
  vAlong = position.z;
  vCol = instanceColor;
  vec4 mv = viewMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(viewMatrix) * mat3(instanceMatrix) * vec3(position.xy, 0.0));
  vEdge = abs(dot(n, normalize(mv.xyz)));
  vFog = -mv.z;
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `varying vec3 vCol; varying float vAlong; varying float vEdge; varying float vFog;\n${FOG}
void main() {
  float a = pow(1.0 - vAlong, 1.7) * vEdge * vEdge * 0.5;
  gl_FragColor = vec4(vCol, a * clearAir(vFog));
  ${OUT}
}`,
    }), MOST);
    this.beams.mesh.renderOrder = 10;
    // a flat ring: a bright edge and spokes; how strong the colour is, is how solid it is
    this.rings = new Copies(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: 'varying vec2 vUv; varying vec3 vCol; void main() { vUv = position.xy; vCol = instanceColor; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vUv; varying vec3 vCol;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float edge = smoothstep(0.8, 0.95, r) * smoothstep(1.0, 0.97, r), bars = step(0.5, fract(atan(vUv.y, vUv.x) * 3.8197)) * smoothstep(0.55, 0.8, r) * 0.35;
  float power = max(vCol.r, max(vCol.g, vCol.b)); // painted on, not added, or it washes out by day
  gl_FragColor = vec4(vCol / max(power, 1e-3), min(1.0, power) * min(1.0, edge + bars + 0.12 * r));
  ${OUT}
}`,
    }), RINGS);
    this.rings.mesh.renderOrder = 9;
    this.chunks = new Copies(new Kit(rng).box([0, 0, 0], [1, 1, 1], S.rust).build(), scrap, CHUNKS);
    this.chunks.mesh.castShadow = true;
    for (let i = 0; i < CHUNKS; i++) this.chunk.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: new THREE.Vector3(), age: 1, life: 0, floor: 0, r: 0, g: 0, b: 0 });
    this.root.name = 'hollow-effects';
    this.root.add(this.cores.mesh, this.lamps.mesh, this.beams.mesh, this.rings.mesh, this.chunks.mesh, this.light.mesh, this.dust.mesh);
    scene.add(this.root);
  }

  // ---- drawn this frame only

  core(p: THREE.Vector3, radius: number, glow: number, seed: number): void {
    this.cores.add(p.x, p.y, p.z, radius * 2, glow, this.time * 0.13 + seed, 0, 1, 0.013);
    this.light.add(p.x, p.y, p.z, radius * 4.6, 1, 0.3, 0.01, 0.36 * glow, 0.042);
  }
  /** The lamp: `heat` 0 (pale, looking) to 1 (about to strike). */
  lamp(p: THREE.Vector3, q: THREE.Quaternion, radius: number, power: number, heat: number, beam: number): void {
    const r = (0.95 + 0.75 * heat) * power, g = (0.98 - 0.84 * heat) * power, b = (0.86 - 0.8 * heat) * power, disc = 1.5 - 0.4 * heat;
    this.lamps.add(p, q, this.s.setScalar(radius), r * disc, g * disc, b * disc);
    this.light.add(p.x, p.y, p.z, radius * (3.4 + 3 * heat), r, g, b, 0.45 * power, 0.012 * heat);
    if (beam > 0) this.beams.add(p, q, this.s.set(beam * 0.16, beam * 0.16, beam), r * 0.11, g * 0.11, b * 0.11);
  }
  /** A thin line of light: where the burst will go. */
  line(p: THREE.Vector3, q: THREE.Quaternion, width: number, length: number, k: number): void {
    this.beams.add(p, q, this.s.set(width, width, length), 1.3 * k, 0.2 * k, 0.07 * k);
  }
  glow(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, least = 0): void { this.light.add(x, y, z, size, r, g, b, a, least); }
  ball(p: THREE.Vector3, radius: number): void {
    this.cores.add(p.x, p.y, p.z, radius * 2, 2.2, this.time * 0.9, 0, 1);
    this.light.add(p.x, p.y, p.z, radius * 9, 1, 0.72, 0.5, 0.75, 0.03);
  }
  ring(x: number, y: number, z: number, radius: number, r: number, g: number, b: number): void {
    this.rings.add(this.p.set(x, y + 0.12, z), this.flat, this.s.set(radius, radius, 1), r, g, b);
  }

  // ---- let go, and left to fly

  sparks(x: number, y: number, z: number, n: number, speed: number, size: number, r = 1, g = 0.55, b = 0.12): void {
    for (let i = 0; i < n; i++) {
      const o = this.sparkAt * 14, a = this.spark, u = this.rng() * Math.PI * 2, h = this.rng() * 2 - 1, k = Math.sqrt(1 - h * h), v = speed * (0.25 + this.rng() * 0.9);
      this.sparkAt = (this.sparkAt + 1) % SPARKS;
      a[o] = x; a[o + 1] = y; a[o + 2] = z;
      a[o + 3] = Math.cos(u) * k * v; a[o + 4] = h * v + speed * 0.3; a[o + 5] = Math.sin(u) * k * v;
      a[o + 6] = 0; a[o + 7] = 0.45 + this.rng() * 0.9; a[o + 8] = size * (0.5 + this.rng()); a[o + 9] = -0.6;
      a[o + 10] = r; a[o + 11] = g; a[o + 12] = b; a[o + 13] = 1;
    }
  }
  flash(x: number, y: number, z: number, size: number, life: number, r: number, g: number, b: number): void {
    const o = this.sparkAt * 14, a = this.spark;
    this.sparkAt = (this.sparkAt + 1) % SPARKS;
    a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = 0; a[o + 4] = Infinity; a[o + 5] = 0; // Infinity: it hangs still
    a[o + 6] = 0; a[o + 7] = life; a[o + 8] = size; a[o + 9] = 0.6; a[o + 10] = r; a[o + 11] = g; a[o + 12] = b; a[o + 13] = 1;
  }
  /** Dust thrown out along the ground (`out` m/s) from a circle of `radius`. */
  puffs(x: number, y: number, z: number, n: number, radius: number, size: number, out: number, up = 1.6): void {
    for (let i = 0; i < n; i++) {
      const o = this.puffAt * 14, a = this.puff, u = this.rng() * Math.PI * 2, k = 0.6 + this.rng() * 0.6, c = 0.3 + this.rng() * 0.1;
      this.puffAt = (this.puffAt + 1) % PUFFS;
      a[o] = x + Math.cos(u) * radius * k; a[o + 1] = y + size * 0.3; a[o + 2] = z + Math.sin(u) * radius * k;
      a[o + 3] = Math.cos(u) * out * k; a[o + 4] = up * this.rng(); a[o + 5] = Math.sin(u) * out * k;
      a[o + 6] = 0; a[o + 7] = 0.8 + this.rng() * 1.1; a[o + 8] = size * k; a[o + 9] = 1.5;
      a[o + 10] = c; a[o + 11] = c * 0.92; a[o + 12] = c * 0.82; a[o + 13] = 0.5;
    }
  }
  /** A foot comes down: a skirt of dust thrown out low, and grit that jumps. */
  thump(x: number, y: number, z: number, size: number): void {
    this.puffs(x, y - size * 0.12, z, 7, size * 0.9, size * 0.75, size * 3.2, 0.5);
    this.puffs(x, y, z, 2, size * 0.3, size * 1.1, size, 1.4);
    this.scrap(this.p.set(x, y + 0.1, z), 3, 2.6 + size, 0.22, y, false, 0.9);
  }
  scrap(p: THREE.Vector3, n: number, speed: number, size: number, floor: number, amber = false, life = 1.8): void {
    for (let i = 0; i < n; i++) {
      const c = this.chunk[this.chunkAt], R = this.rng;
      this.chunkAt = (this.chunkAt + 1) % CHUNKS;
      c.p.copy(p);
      c.v.set((R() - 0.5) * 2 * speed, R() * speed, (R() - 0.5) * 2 * speed);
      c.w.set((R() - 0.5) * 16, (R() - 0.5) * 16, (R() - 0.5) * 16);
      c.q.set(R() - 0.5, R() - 0.5, R() - 0.5, R() + 0.01).normalize();
      if (amber) c.s.set(0.2 + R() * 0.55, 0.03 + R() * 0.04, 0.08 + R() * 0.3).multiplyScalar(size);
      else c.s.set(0.25 + R() * R() * 1.7, 0.014 + R() * 0.02, 0.1 + R() * R() * 0.9).multiplyScalar(size); // strips and torn plates
      c.age = 0;
      c.life = life * (1 + R());
      c.floor = floor;
      if (amber) { c.r = 2.2; c.g = 0.62; c.b = 0.03; } else { const k = 0.35 + R() * 0.6; c.r = k; c.g = k * (0.86 + R() * 0.12); c.b = k * 0.85; }
    }
  }

  private drift(a: Float32Array, n: number, dt: number, fall: number, drag: number, to: Billboards, lift = 0): void {
    const keep = Math.exp(-drag * dt);
    for (let o = 0; o < n * 14; o += 14) {
      if (a[o + 6] >= a[o + 7]) continue;
      a[o + 6] += dt;
      const u = Math.min(1, a[o + 6] / a[o + 7]);
      if (a[o + 4] !== Infinity) {
        a[o + 3] *= keep; a[o + 4] = a[o + 4] * keep - fall * dt; a[o + 5] *= keep;
        a[o] += a[o + 3] * dt; a[o + 1] += a[o + 4] * dt; a[o + 2] += a[o + 5] * dt;
      }
      to.add(a[o], a[o + 1] + a[o + 8] * a[o + 9] * u * lift, a[o + 2], a[o + 8] * (1 + a[o + 9] * u), a[o + 10], a[o + 11], a[o + 12], a[o + 13] * (1 - u) * (1 - u * 0.3));
    }
  }

  update(dt: number): void {
    this.time = (this.time + dt) % 1000;
    this.drift(this.spark, SPARKS, dt, 16, 0.9, this.light);
    this.drift(this.puff, PUFFS, dt, 0, 1.6, this.dust, 0.3); // a puff grows upward, off the ground
    for (let i = 0; i < CHUNKS; i++) {
      const c = this.chunk[i];
      if (c.age >= c.life) continue;
      c.age += dt;
      c.v.y -= 22 * dt;
      c.p.addScaledVector(c.v, dt);
      const low = c.floor + c.s.y * 0.5;
      if (c.p.y < low) { c.p.y = low; c.v.y = Math.abs(c.v.y) * 0.3; c.v.x *= 0.6; c.v.z *= 0.6; c.w.multiplyScalar(0.5); }
      spin(c.q, c.w, dt);
      const k = Math.min(1, Math.max(0, (c.life - c.age) * 3));
      this.chunks.add(c.p, c.q, this.s.copy(c.s).multiplyScalar(k), c.r, c.g, c.b);
    }
    for (const x of [this.cores, this.lamps, this.beams, this.rings, this.chunks, this.light, this.dust]) x.flush();
  }

  clear(): void {
    this.spark.fill(0);
    this.puff.fill(0);
    for (const c of this.chunk) c.age = c.life;
    this.update(0);
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const x of [this.lamps, this.beams, this.rings, this.chunks]) { x.mesh.geometry.dispose(); (x.mesh.material as THREE.Material).dispose(); x.mesh.dispose(); }
    for (const x of [this.cores, this.light, this.dust]) { x.mesh.geometry.dispose(); x.mesh.material.dispose(); }
  }
}

const dq = new THREE.Quaternion();
/** Turn `q` by the world spin `w` (rad/s) for `dt`. */
export function spin(q: THREE.Quaternion, w: THREE.Vector3, dt: number): void {
  dq.set(w.x * dt * 0.5, w.y * dt * 0.5, w.z * dt * 0.5, 0).multiply(q);
  q.set(q.x + dq.x, q.y + dq.y, q.z + dq.z, q.w + dq.w).normalize();
}
