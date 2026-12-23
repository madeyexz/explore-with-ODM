// The ground: the terrain mesh with streets, pavements and lawns drawn by distance to their edges, raised kerbs, and the
// paint on the roads.
import * as THREE from 'three';
import type { CityData } from '../types';
import { DISTANCE, heightAt, type CityMap } from './areas';
import { layerOf } from './materials';
import { farHeight } from './outskirts';
import type { SharedUniforms } from './city-view';
import { cityMaterial, type CityUniforms } from './sky';

const PER_CHUNK = 64; // terrain quads along a chunk's side
const KERB = 0.14; // m
/** Kinds of road paint, as the shader knows them. */
const ZEBRA = 1, DASHES = 2, SOLID = 3, YELLOW = 4;

const HEAD = /* glsl */`
uniform sampler2D uEdges;
uniform sampler2D uMore;
uniform sampler2D uRim; // the ground of the blocks past the edge: street, water, green
uniform vec4 uRimBox;
uniform vec2 uBlock;
varying vec3 vMark; // paint: its kind, metres along it, metres across
float cityCrack(vec2 p) {
  float a = cityNoise(p) + 0.5 * cityNoise(p * 2.3 + 5.0) + 0.25 * cityNoise(p * 5.1 + 11.0);
  return abs(a - 0.875);
}`;
const COLOUR = /* glsl */`
  vec2 uv = cityUv(vCityP), m = CITY_GRID * vCityP.xz, mx = dFdx(m), my = dFdy(m);
  float px = max(length(mx), length(my)), fine = 1.0 - smoothstep(0.02, 0.09, px), in_ = cityInside(vCityP);
  vec4 e = (texture2D(uEdges, uv) - 0.5) * ${(DISTANCE * 2).toFixed(1)};
  vec4 e2 = (texture2D(uMore, uv) - 0.5) * ${(DISTANCE * 2).toFixed(1)};
  // past the edge of the map: what the rim knows, and further off the same grid of streets, the hills and the water
  vec2 atRim = (vCityP.xz - uRimBox.xy) * uRimBox.zw;
  vec3 rim = (texture2D(uRim, atRim).rgb - 0.5) * 16.0;
  if (in_ < 0.5) {
    vec2 g = abs(fract(m / uBlock + vec2(0.18, 0.4)) - 0.5) * uBlock;
    vec3 land = cityFar(vCityP);
    land = vec3(max(12.0 - g.x, 6.0 - g.y), (land.gb - 0.5) * 64.0);
    land.x = min(land.x, -max(land.y, land.z));
    if (min(atRim.x, atRim.y) > 0.0 && max(atRim.x, atRim.y) < 1.0) land = rim;
    float sure = max(5.0, px); // wider than a pixel, or gravel and pavement show through on a far slope
    land = clamp(land, -sure, sure);
    e = vec4(land.x, 5.0, land.z, -sure);
    e2 = vec4(-sure, land.y, -5.0, 5.0);
    float open = smoothstep(0.0, 5.0, max(land.y, land.z)); // no walls stand there
    cityL = mix(cityL, vec3(1.0, 1.0, 0.0), open);
  }
  float soft = max(px, 0.01);
  #define CITY_IN(d) clamp((d) / soft + 0.5, 0.0, 1.0)

  float big = cityNoise(m * 0.045), mid = cityNoise(m * 0.31 + 3.0), small = cityNoise(m * 2.7);
  vec3 c, relief, ratio, ratio2, relief2;
  float bump = 1.0;
  float onRoad = CITY_IN(e.x);
  if (e.x > -soft) {
    // ---- asphalt: two scales of the photograph, trenches cut and mended, cracks, oil, a dirty gutter
    cityTile(${layerOf('asphalt')}, m, mx, my, ratio, relief);
    cityTile(${layerOf('asphalt')}, m.yx * 0.23 + 7.3, mx.yx * 0.23, my.yx * 0.23, ratio2, relief2);
    float tone = cityLuma(ratio) * mix(1.0, cityLuma(ratio2), 0.7);
    vec3 road = vec3(0.102, 0.097, 0.091) * tone * (0.74 + 0.5 * big) * (0.88 + 0.24 * mid);
    vec2 slab = vec2(floor(m.x / 21.0), floor(m.y / 17.0));
    float laid = cityHash(slab);
    road *= 0.86 + 0.3 * laid;
    vec2 trench = m / vec2(8.3, 5.9) + 0.37;
    vec2 id = floor(trench), at = fract(trench) - 0.5;
    float r = cityHash(id + 31.0);
    vec2 half_ = vec2(0.1 + 0.36 * cityHash(id + 3.0), 0.06 + 0.2 * cityHash(id + 9.0));
    vec2 ft = fwidth(trench) + 0.004;
    float mend = step(0.72, r) * cityBox(at, half_, ft), rim = step(0.72, r) * cityBox(at, half_ + vec2(0.008, 0.011), ft) - mend;
    road = mix(road, road * mix(0.58, 1.35, cityHash(id + 17.0)), mend * 0.85);
    road *= 1.0 - 0.5 * rim;
    float crack = cityCrack(m * 0.42 + 40.0 * laid);
    road *= 1.0 - 0.55 * fine * smoothstep(0.012, 0.003, crack) * smoothstep(0.45, 0.6, mid) * (1.0 - mend);
    road *= 1.0 - 0.35 * smoothstep(0.62, 0.8, cityNoise(m * 0.9 + 60.0)) * smoothstep(5.0, 2.0, e.x);
    road *= mix(0.62, 1.0, smoothstep(0.05, 0.55, e.x + 0.12 * small));
    // manhole covers
    vec2 hole = m / vec2(23.0, 19.0) + 0.21;
    vec2 hid = floor(hole), hp = (fract(hole) - 0.5 - (vec2(cityHash(hid), cityHash(hid + 5.0)) - 0.5) * 0.6) * vec2(23.0, 19.0);
    float hd = length(hp), lidded = step(0.45, cityHash(hid + 13.0)) * step(1.4, e.x) * fine;
    float lid = lidded * smoothstep(0.34 + soft, 0.34, hd), ring = lidded * smoothstep(0.42 + soft, 0.42, hd) - lid;
    float studs = cityBars(hp.x / 0.07, px / 0.07, 0.6) * cityBars(hp.y / 0.07, px / 0.07, 0.6);
    road = mix(road, vec3(0.06, 0.055, 0.05) * (0.7 + 0.6 * studs), lid) * (1.0 - 0.5 * ring);
    c = road;
    cityRough = mix(0.62, 0.38, lid);
    bump = 0.7;
    if (vMark.x > 0.5) {
      // ---- paint, worn down to the stones by the wheels
      float white = 0.0;
      vec2 fw = fwidth(vMark.yz) + 1e-4;
      if (vMark.x < 1.5) white = cityBars(vMark.y / 1.2, fw.x / 1.2, 0.5);
      else if (vMark.x < 2.5) white = cityBars(vMark.y / 12.0, fw.x / 12.0, 0.25);
      else white = 1.0;
      float worn = cityNoise(m * 1.3) * 0.5 + cityNoise(m * 6.0) * 0.3 + 0.35 * tone - 0.25;
      white *= mix(0.62, smoothstep(0.62, 0.3, worn), fine) * 0.88;
      c = mix(c, (vMark.x > 3.5 ? vec3(0.52, 0.32, 0.045) : vec3(0.56, 0.55, 0.51)) * (0.75 + 0.25 * tone), white);
    }
  }
  if (e.x < soft) {
    // ---- pavement: cast slabs five feet wide, each a shade of its own
    float plaza = CITY_IN(e2.x);
    vec2 size = plaza > 0.5 ? vec2(1.2, 0.6) : vec2(1.52, 1.52);
    vec2 s = m / size;
    if (plaza > 0.5) s.x += 0.5 * mod(floor(s.y), 2.0);
    vec2 id = floor(s), fs = vec2(px) / size;
    float h = cityHash(id), h2 = cityHash(id + 71.0);
    cityTile(${layerOf('concrete')}, m + id * vec2(0.77, 1.31), mx, my, ratio, relief);
    vec3 base = plaza > 0.5 ? mix(vec3(0.27, 0.245, 0.21), vec3(0.235, 0.215, 0.19), step(0.7, h2)) : vec3(0.29, 0.268, 0.235);
    vec3 walk = base * mix(1.0, cityLuma(ratio), 1.0) * (0.9 + 0.2 * mix(0.5, h, 0.3 + 0.7 * fine)) * (0.78 + 0.34 * big) * (0.88 + 0.24 * mid);
    walk = mix(walk, walk * vec3(0.72, 0.72, 0.75), step(0.93, h2) * fine);
    float joint = max(cityLines(s.x, fs.x, 0.014 / size.x), cityLines(s.y, fs.y, 0.014 / size.y));
    walk *= 1.0 - 0.6 * joint;
    // trodden gum, spills, and cracks across a slab here and there
    vec2 gum = m * 1.9, gid = floor(gum);
    float spot = length(fract(gum) - 0.5 - 0.6 * (vec2(cityHash(gid), cityHash(gid + 4.0)) - 0.5));
    walk *= 1.0 - 0.45 * fine * step(0.55, cityHash(gid + 9.0)) * smoothstep(0.05, 0.035, spot);
    walk *= 1.0 - 0.3 * smoothstep(0.66, 0.82, cityNoise(m * 0.7 + 21.0));
    walk *= 1.0 - 0.5 * fine * step(0.8, h) * smoothstep(0.012, 0.004, cityCrack(m * 0.6 + h * 9.0));
    cityRough = 0.8;
    bump = 0.8;
    // ---- lawns, gravel paths, water
    float green = CITY_IN(e.z + 0.25 * (small - 0.5) * fine), gravel = CITY_IN(e.w), wet = CITY_IN(e2.y);
    if (green > 0.0) {
      vec3 r2, l2;
      cityTile(${layerOf('grass')}, m, mx, my, r2, l2);
      cityTile(${layerOf('grass')}, m.yx * 0.37 + 3.1, mx.yx * 0.37, my.yx * 0.37, ratio2, relief2);
      vec3 grass = mix(vec3(0.075, 0.088, 0.024), vec3(0.105, 0.125, 0.032), smoothstep(0.0, 2.0, e2.z)) * mix(vec3(1.0), r2, 0.85) * mix(1.0, cityLuma(ratio2), 0.6);
      grass = mix(grass, vec3(0.13, 0.1, 0.055) * cityLuma(r2), 0.6 * smoothstep(0.64, 0.86, 0.55 * mid + 0.45 * big + 0.12 * small) + 0.4 * smoothstep(0.5, 0.0, e.z) * mid);
      grass = mix(grass, vec3(0.05, 0.052, 0.022) * (0.5 + mid) * (0.7 + 0.6 * small), 0.8 * smoothstep(-2.0, 2.0, e2.w)); // the floor of a wood
      walk = mix(walk, grass * (0.8 + 0.4 * big), green);
      relief = mix(relief, l2, green);
      bump = mix(bump, 1.3, green);
      cityRough = mix(cityRough, 1.0, green);
    }
    if (gravel > 0.0) {
      vec3 r2, l2;
      cityTile(${layerOf('gravel')}, m, mx, my, r2, l2);
      walk = mix(walk, vec3(0.27, 0.23, 0.17) * mix(vec3(1.0), r2, 0.7) * (0.8 + 0.4 * mid), gravel);
      relief = mix(relief, l2, gravel);
      cityRough = mix(cityRough, 1.0, gravel);
    }
    if (wet > 0.0) {
      vec2 q = vCityP.xz * 1.6 + uTime * vec2(0.5, 0.3);
      vec3 n = normalize(vec3(cityNoise(q) - 0.5, 14.0, cityNoise(q + 19.0) - 0.5)), r = reflect(cityV, n);
      float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(-cityV, n), 0.0), 5.0);
      walk = mix(walk, vec3(0.03, 0.045, 0.04), wet);
      totalEmissiveRadiance += wet * citySky(vec3(r.x, abs(r.y), r.z), 1.0) * fresnel * cityL.y;
      relief.xy *= 1.0 - wet;
    }
    // ---- the kerbstone
    float stone = CITY_IN(e.x + 0.17) * in_;
    vec3 granite = vec3(0.24, 0.235, 0.225) * (0.7 + 0.45 * cityLuma(ratio)) * (0.85 + 0.3 * mid);
    granite *= 1.0 - 0.6 * max(cityLines(m.x / 1.8, fs.x, 0.01), 0.0);
    walk = mix(walk, granite, stone);
    // where walls stand there is less sky, and more dirt
    float by = smoothstep(0.0, 0.7, e.y + 0.3 * small);
    walk *= mix(0.62, 1.0, by);
    if (e.x > -soft) { c = mix(walk, c, onRoad); }
    else c = walk;
  }
  if (cityN.y < 0.5) c = vec3(0.17, 0.165, 0.158) * (0.8 + 0.4 * small); // the kerb's face
  diffuseColor.rgb = c;
  if (cityN.y > 0.7) cityS = normalize(cityN + (CITY_E1 * relief.x + CITY_E2 * relief.y) * bump);
  cityAO = mix(0.6, 1.0, smoothstep(0.0, 3.5, e.y));`;

export interface GroundView {
  objects: THREE.Object3D[];
  update(eye: THREE.Vector3): void;
  dispose(): void;
}

/** The rim as a texture: streets in red, water in green, what is green in blue. */
function kindTexture(k: CityData['rim']): THREE.DataTexture {
  const n = k ? k.cols * k.rows : 1, px = new Uint8Array(n * 4);
  if (k) for (let i = 0; i < n; i++) { const c = +k.kind[i]; px.set([c === 3 ? 255 : 0, c === 1 ? 255 : 0, c === 2 ? 255 : 0, 255], i * 4); }
  const tex = new THREE.DataTexture(px, k?.cols ?? 1, k?.rows ?? 1);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

const KERB_CELL = 256, KERB_SEEN = 450; // m

export function createGround(data: CityData, uniforms: CityUniforms, map: CityMap): GroundView {
  const { step, cols, rows, y } = data.terrain, [x0, z0, x1, z1] = data.bounds, { e, block } = data.grid;
  const shader = { key: 'ground', head: HEAD, colour: COLOUR, vertexHead: 'attribute vec3 aMark;\nvarying vec3 vMark;', vertex: 'vMark = aMark;' };
  const rim = kindTexture(data.rim), { rim: k } = data;
  const all: CityUniforms = {
    ...uniforms, uEdges: { value: map.edges }, uMore: { value: map.more }, uRim: { value: rim }, uBlock: { value: new THREE.Vector2(...data.grid.block) },
    uRimBox: { value: k ? new THREE.Vector4(k.x0, k.z0, 1 / (k.cols * k.step), 1 / (k.rows * k.step)) : new THREE.Vector4(0, 0, 0, 0) },
  };
  const material = cityMaterial(all, shader);
  const paint = cityMaterial(all, shader, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const objects: THREE.Object3D[] = [];
  const at = (i: number, j: number) => y[Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))] / 100;

  /** Pieces of ground, gathered per 512 m so that those out of view are not drawn. */
  const chunk = () => ({ pos: [] as number[], nor: [] as number[], mark: [] as number[], index: [] as number[] });
  type Chunk = ReturnType<typeof chunk>;
  const add = ({ pos, nor, mark, index }: Chunk, mat: THREE.Material, name: string) => {
    if (!index.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('aMark', new THREE.Float32BufferAttribute(mark.length ? mark : new Array(pos.length).fill(0), 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    objects.push(mesh);
    return mesh;
  };
  const wide = Math.ceil((cols - 1) / PER_CHUNK), deep = Math.ceil((rows - 1) / PER_CHUNK), span = PER_CHUNK * step;
  const chunks = Array.from({ length: wide * deep }, chunk), paints = Array.from({ length: wide * deep }, chunk);
  const chunkOf = (x: number, z: number) => Math.min(deep - 1, Math.max(0, Math.floor((z - z0) / span))) * wide + Math.min(wide - 1, Math.max(0, Math.floor((x - x0) / span)));
  // an island's tile draws its own square only: the posts of the terrain from c0, r0 to c1, r1
  const { part } = data, mine = (x: number, z: number) => !part || (x >= part[0] && x < part[2] && z >= part[1] && z < part[3]);
  const [c0, r0, c1, r1] = part ? [(part[0] - x0) / step, (part[1] - z0) / step, (part[2] - x0) / step, (part[3] - z0) / step] : [0, 0, cols - 1, rows - 1];

  for (let cj = r0; cj < r1; cj += PER_CHUNK) for (let ci = c0; ci < c1; ci += PER_CHUNK) {
    const nx = Math.min(PER_CHUNK, c1 - ci), nz = Math.min(PER_CHUNK, r1 - cj);
    const { pos, nor, index } = chunks[((cj - r0) / PER_CHUNK) * wide + (ci - c0) / PER_CHUNK];
    for (let j = cj; j <= cj + nz; j++) for (let i = ci; i <= ci + nx; i++) {
      pos.push(x0 + i * step, at(i, j), z0 + j * step);
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), gz = (at(i, j + 1) - at(i, j - 1)) / (2 * step), l = Math.hypot(gx, 1, gz);
      nor.push(-gx / l, 1 / l, -gz / l);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const o = j * (nx + 1) + i, s = o + nx + 1;
      index.push(o, s, o + 1, o + 1, s, s + 1);
    }
  }

  // ---- kerbs: a stone face up from the road, and the pavement falling from its top back to the level of the ground
  const kerbs = new Map<number, Chunk>(), edges: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  for (const k of map.kerbs) {
    if (!mine((k.ax + k.bx) / 2, (k.az + k.bz) / 2)) continue;
    const key = Math.floor((k.ax - x0) / KERB_CELL) * 100 + Math.floor((k.az - z0) / KERB_CELL);
    if (!kerbs.has(key)) kerbs.set(key, chunk());
    const to = kerbs.get(key)!, ya = heightAt(data, k.ax, k.az), yb = heightAt(data, k.bx, k.bz);
    // points of the profile: m behind the edge, m up
    const profile = [0, -0.05, 0, KERB, 0.17, KERB + 0.005, 1.9, 0.012];
    for (let q = 0; q + 3 < profile.length; q += 2) {
      const [ina, ha, inb, hb] = profile.slice(q, q + 4), o = to.pos.length / 3, up = q > 0;
      const p = (x: number, z: number, base: number, d: number, h: number) => { to.pos.push(x - k.nx * d, base + h, z - k.nz * d); to.nor.push(up ? 0 : k.nx, up ? 1 : 0, up ? 0 : k.nz); };
      p(k.ax, k.az, ya, ina, ha); p(k.bx, k.bz, yb, ina, ha); p(k.bx, k.bz, yb, inb, hb); p(k.ax, k.az, ya, inb, hb);
      to.index.push(o, o + 2, o + 1, o, o + 3, o + 2);
    }
  }

  for (const [key, c] of kerbs) {
    const mesh = add(c, material, 'city-kerbs');
    if (mesh) edges.push({ mesh, x: x0 + (Math.floor(key / 100) + 0.5) * KERB_CELL, z: z0 + (key % 100 + 0.5) * KERB_CELL });
  }

  // ---- paint
  /** A strip along (dx, dz) from (x, z), `len` long, `wide` across, its middle on the line. */
  const strip = (kind: number, x: number, z: number, dx: number, dz: number, len: number, across: number, from = 0) => {
    if (!mine(x, z)) return;
    const to = paints[chunkOf(x, z)], parts = Math.max(1, Math.ceil(len / 4)), h = across / 2, o = to.pos.length / 3;
    for (let q = 0; q <= parts; q++) for (const s of [-1, 1]) {
      const t = len * q / parts, px = x + dx * t - dz * h * s, pz = z + dz * t + dx * h * s;
      to.pos.push(px, heightAt(data, px, pz) + 0.012, pz);
      to.nor.push(0, 1, 0);
      to.mark.push(kind, from + t, h * s);
    }
    for (let q = 0; q < parts; q++) { const a = o + q * 2; to.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  };
  const crossed = new Set<string>(), laned = new Set<string>(), around = (set: Set<string>, x: number, z: number, cell: number) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (set.has(`${Math.round(x / cell) + i},${Math.round(z / cell) + j}`)) return true;
    set.add(`${Math.round(x / cell)},${Math.round(z / cell)}`);
    return false;
  };
  for (const s of map.sides) {
    const w = s.width;
    for (const [corner, x, z, sign] of [[s.cornerA, s.ax, s.az, 1], [s.cornerB, s.bx, s.bz, -1]] as const) {
      if (!corner) continue;
      const mx = x + s.dx * sign * 1.9, mz = z + s.dz * sign * 1.9;
      if (around(crossed, mx + s.nx * w / 2, mz + s.nz * w / 2, 4)) continue;
      strip(ZEBRA, mx + s.nx * 0.5, mz + s.nz * 0.5, s.nx, s.nz, w - 1, 3.2);
      // traffic comes one way, by turns from street to street; it stops here if this is the end it reaches
      const turn = Math.round(s.avenue ? (x * e[0] + z * e[1]) / block[0] : (-x * e[1] + z * e[0]) / block[1]) & 1;
      const ahead = (s.avenue ? s.dz : s.dx) * -sign > 0;
      if (ahead === (turn === 0)) strip(SOLID, mx + s.dx * sign * 3.1 + s.nx * 0.5, mz + s.dz * sign * 3.1 + s.nz * 0.5, s.nx, s.nz, w - 1, 0.42);
    }
    if (w < 13) continue;
    const parking = 2.6, lanes = Math.max(2, Math.round((w - parking * 2) / 3.2)), lane = (w - parking * 2) / lanes;
    const from = s.cornerA ? 8 : 0, to = s.len - (s.cornerB ? 8 : 0);
    for (let t = from; t < to - 1; t += 12) {
      const len = Math.min(12, to - t), x = s.ax + s.dx * t, z = s.az + s.dz * t;
      if (around(laned, x + s.nx * w / 2 + s.dx * len / 2, z + s.nz * w / 2 + s.dz * len / 2, 7)) continue;
      for (let q = 0; q <= lanes; q++) {
        const off = parking + q * lane, line = (kind: number, o: number, wide: number) => strip(kind, x + s.nx * o, z + s.nz * o, s.dx, s.dz, len, wide, t - from);
        if (q === 0 || q === lanes) line(SOLID, off, 0.1);
        else if (!s.avenue && lanes % 2 === 0 && q === lanes / 2) { line(YELLOW, off - 0.13, 0.11); line(YELLOW, off + 0.13, 0.11); }
        else line(DASHES, off, 0.12);
      }
    }
  }
  if (part) {
    // a skirt down from each edge, over the gap to the plainer land beside a tile that is not loaded
    const skirt = chunk();
    for (const [a, b, c, d] of [[c0, r0, c1, r0], [c1, r0, c1, r1], [c1, r1, c0, r1], [c0, r1, c0, r0]]) {
      const n = Math.max(Math.abs(c - a), Math.abs(d - b)), o = skirt.pos.length / 3, nx = Math.sign(d - b), nz = -Math.sign(c - a);
      for (let q = 0; q <= n; q++) {
        const i = a + Math.sign(c - a) * q, j = b + Math.sign(d - b) * q, x = x0 + i * step, z = z0 + j * step;
        skirt.pos.push(x, at(i, j), z, x, at(i, j) - 3, z);
        skirt.nor.push(nx, 0, nz, nx, 0, nz);
      }
      for (let q = 0; q < n; q++) { const v = o + q * 2; skirt.index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3); }
    }
    add(skirt, material, 'city-ground');
  }
  for (const c of chunks) add({ ...c, mark: [] }, material, 'city-ground');
  for (const c of paints) add(c, paint, 'city-paint');
  if (part) return groundView(objects, edges, material, paint, map, rim);

  // the land around, as far as the haze. Next to the map its squares are cut to the posts of the city's own ground
  const { far } = data, land = chunk(), cells = far.step, fine = cells / step;
  const inCity = (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
  const put = (x: number, z: number) => {
    land.pos.push(x, inCity(x, z) ? heightAt(data, x, z) : farHeight(data, x, z), z);
    const gx = (farHeight(data, x + cells, z) - farHeight(data, x - cells, z)) / (2 * cells), gz = (farHeight(data, x, z + cells) - farHeight(data, x, z - cells)) / (2 * cells), l = Math.hypot(gx, 1, gz);
    land.nor.push(-gx / l, 1 / l, -gz / l);
  };
  for (let j = 0; j + 1 < far.rows; j++) for (let i = 0; i + 1 < far.cols; i++) {
    const x = far.x0 + i * cells, z = far.z0 + j * cells, level = z >= z0 && z < z1, upright = x >= x0 && x < x1;
    if (level && upright) continue;
    const nx = upright && (z + cells === z0 || z === z1) ? fine : 1, nz = level && (x + cells === x0 || x === x1) ? fine : 1, o = land.pos.length / 3;
    for (let q = 0; q <= nz; q++) for (let p = 0; p <= nx; p++) put(x + cells * p / nx, z + cells * q / nz);
    for (let q = 0; q < nz; q++) for (let p = 0; p < nx; p++) {
      const a = o + q * (nx + 1) + p, s = a + nx + 1;
      land.index.push(a, s, a + 1, a + 1, s, s + 1);
    }
  }
  add(land, material, 'city-ground');

  return groundView(objects, edges, material, paint, map, rim);
}

function groundView(objects: THREE.Object3D[], edges: { mesh: THREE.Mesh; x: number; z: number }[], material: THREE.Material, paint: THREE.Material, map: CityMap, rim: THREE.Texture): GroundView {
  return {
    objects,
    update(eye) { for (const e of edges) e.mesh.visible = (e.x - eye.x) ** 2 + (e.z - eye.z) ** 2 < KERB_SEEN * KERB_SEEN; },
    dispose() {
      for (const o of objects) (o as THREE.Mesh).geometry.dispose();
      material.dispose();
      paint.dispose();
      map.edges.dispose();
      map.more.dispose();
      rim.dispose();
    },
  };
}

export interface LandView {
  objects: THREE.Object3D[];
  /** Builds again the chunks over that box, without the squares `covered` says a tile now draws. */
  refresh(x0: number, z0: number, x1: number, z1: number): void;
  update(eye: THREE.Vector3): void;
  dispose(): void;
}

const LAND_CHUNK = 32, LAND_SEEN = 5200; // cells of the far grid, m

/** An island's land where no tile is loaded, from its overview grid (heights in m at its points), drawn as the land past
 *  a city's edge is. `covered(x, z)`: whether a loaded tile draws the square around that point. */
export function createLand(far: { x0: number; z0: number; step: number; cols: number; rows: number }, height: (i: number, j: number) => number,
  shared: SharedUniforms, block: [number, number], covered: (x: number, z: number) => boolean): LandView {
  const none = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  none.needsUpdate = true;
  const field = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  field.needsUpdate = true;
  const all = {
    ...shared, uField: { value: field }, uFieldBox: { value: new THREE.Vector4(1e8, 1e8, 1, 1) }, // nowhere: all of it is past the edge
    uEdges: { value: none }, uMore: { value: none }, uRim: { value: none }, uRimBox: { value: new THREE.Vector4(0, 0, 0, 0) }, uBlock: { value: new THREE.Vector2(...block) },
  };
  const material = cityMaterial(all, { key: 'ground', head: HEAD, colour: COLOUR, vertexHead: 'attribute vec3 aMark;\nvarying vec3 vMark;', vertex: 'vMark = aMark;' });
  const { x0, z0, step, cols, rows } = far, at = (i: number, j: number) => height(Math.min(cols - 1, Math.max(0, i)), Math.min(rows - 1, Math.max(0, j)));
  const chunks: { mesh: THREE.Mesh; i: number; j: number; n: number; m: number; x: number; z: number }[] = [];
  for (let j = 0; j + 1 < rows; j += LAND_CHUNK) for (let i = 0; i + 1 < cols; i += LAND_CHUNK) {
    const n = Math.min(LAND_CHUNK, cols - 1 - i), m = Math.min(LAND_CHUNK, rows - 1 - j), pos: number[] = [], nor: number[] = [];
    for (let q = 0; q <= m; q++) for (let p = 0; p <= n; p++) {
      pos.push(x0 + (i + p) * step, at(i + p, j + q), z0 + (j + q) * step);
      const gx = (at(i + p + 1, j + q) - at(i + p - 1, j + q)) / (2 * step), gz = (at(i + p, j + q + 1) - at(i + p, j + q - 1)) / (2 * step), l = Math.hypot(gx, 1, gz);
      nor.push(-gx / l, 1 / l, -gz / l);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('aMark', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'city-land';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    chunks.push({ mesh, i, j, n, m, x: x0 + (i + n / 2) * step, z: z0 + (j + m / 2) * step });
  }
  const index = (c: (typeof chunks)[number]) => {
    const list: number[] = [];
    for (let q = 0; q < c.m; q++) for (let p = 0; p < c.n; p++) {
      if (covered(x0 + (c.i + p + 0.5) * step, z0 + (c.j + q + 0.5) * step)) continue;
      const a = q * (c.n + 1) + p, s = a + c.n + 1;
      list.push(a, s, a + 1, a + 1, s, s + 1);
    }
    c.mesh.geometry.setIndex(list);
    c.mesh.visible = list.length > 0;
  };
  for (const c of chunks) index(c);
  const span = LAND_CHUNK * step;
  let eye = new THREE.Vector3();
  return {
    objects: chunks.map((c) => c.mesh),
    refresh(ax, az, bx, bz) {
      for (const c of chunks) if (Math.abs(c.x - (ax + bx) / 2) < (span + bx - ax) / 2 && Math.abs(c.z - (az + bz) / 2) < (span + bz - az) / 2) index(c);
      this.update(eye);
    },
    update(at) {
      eye = at;
      for (const c of chunks) c.mesh.visible = !!c.mesh.geometry.index?.count && (c.x - at.x) ** 2 + (c.z - at.z) ** 2 < LAND_SEEN * LAND_SEEN;
    },
    dispose() {
      for (const c of chunks) c.mesh.geometry.dispose();
      material.dispose();
      none.dispose();
      field.dispose();
    },
  };
}
