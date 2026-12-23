// What stands in the streets, parks and on the roofs: where it goes, and drawing it.
import * as THREE from 'three';
import type { CityData } from '../types';
import { heightAt, type CityMap, type Side } from './areas';
import { hash2, type BuildingsView, type RoofSpots } from './facade';
import { FAR_MOVE, FAR_VERTEX, Scatter, type Range, type Spot } from './scatter';
import { awningShape, binShape, carShape, escapeShape, hutShape, hydrantShape, lampShape, signalShape, tankShape, treeShape, unitShape, type CarKind } from './shapes';
import { cityMaterial, glsl, type CityUniforms } from './sky';

export interface StreetSpots {
  cars: Record<CarKind, Spot[]>; // yaw is the way the nose points; about 4.7 x 1.9 m, vans 5.7 x 2
  lamps: Spot[]; signals: Spot[]; hydrants: Spot[]; bins: Spot[]; trees: Spot[];
}
const PAINTS = [0xb9bab6, 0xb9bab6, 0x16171a, 0x16171a, 0x2a2c30, 0x7d8285, 0x9da1a3, 0x5a5f64, 0x1b2a44, 0x5c1518, 0x3b4436, 0xc99a1c, 0x6d6353];

/** Places everything by the kerbs. The same map always gives the same places. */
export function streetSpots(data: CityData, map: CityMap, lite: boolean): StreetSpots {
  const { e, block } = data.grid;
  const out: StreetSpots = { cars: { saloon: [], estate: [], van: [] }, lamps: [], signals: [], hydrants: [], bins: [], trees: [] };
  /** The point `t` m along a side and `d` m out onto the road (negative: onto the pavement), turned to face the road. */
  const spot = (s: Side, t: number, d: number): Spot => {
    const x = s.ax + s.dx * t + s.nx * d, z = s.az + s.dz * t + s.nz * d;
    // the pavement stands a little over the ground by the kerb
    return { x, y: heightAt(data, x, z) + (d < 0 ? 0.14 * Math.max(0, 1 + d / 1.9) : 0), z, yaw: Math.atan2(s.nx, s.nz) };
  };
  for (const s of map.sides) {
    const salt = hash2(s.ax, s.az), from = s.cornerA ? 10 : 3, to = s.len - (s.cornerB ? 10 : 3);
    const hydrant = from + 6 + salt * 30;
    // ---- lamps, a signal at each corner that traffic comes to, a bin near it, a hydrant
    for (let t = s.cornerA ? 13 : 17; t < s.len - 6; t += 34) if (!map.built(spot(s, t, -0.6).x, spot(s, t, -0.6).z, 0.4)) out.lamps.push(spot(s, t, -0.6));
    for (const [corner, t, inner] of [[s.cornerA, 0.2, 2.6], [s.cornerB, s.len - 0.2, s.len - 2.6]] as const) {
      if (!corner) continue;
      const p = spot(s, t, -0.7);
      if (hash2(p.x, p.z) < 0.5 && s.width > 8 && !out.signals.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 7)) out.signals.push(p);
      if (hash2(p.z, p.x) < 0.35) out.bins.push(spot(s, inner, -0.8));
    }
    if (hydrant < to) out.hydrants.push(spot(s, hydrant, -0.55));
    // ---- parked cars, nose to tail; the same way on a side, as the street is one-way
    const chance = s.width < 14.5 ? 0.74 : 0.42, kinds: CarKind[] = ['saloon', 'saloon', 'estate', 'estate', 'van'];
    if (s.width >= 8.4) for (let t = from + 2.8 + salt * 2; t < to - 2.8;) {
      const h = hash2(s.ax + t * 1.3, s.az), kind = kinds[Math.floor(hash2(s.az, s.ax + t) * (s.width > 12 ? 5 : 4.35))], half = kind === 'van' ? 2.9 : 2.4;
      if (h < chance && Math.abs(t - hydrant) > half + 2) {
        const p = spot(s, t + (h - 0.4) * 0.5, 1.12 + (kind === 'van' ? 0.08 : 0) + 0.12 * h);
        if (map.road(p.x + s.nx, p.z + s.nz) && map.road(p.x, p.z)) {
          const turn = (Math.round(s.avenue ? (p.x * e[0] + p.z * e[1]) / block[0] : (-p.x * e[1] + p.z * e[0]) / block[1]) & 1) === 0;
          const way = turn ? 1 : -1, sign = (s.avenue ? s.dz : s.dx) > 0 ? way : -way;
          const up = (heightAt(data, p.x + s.dx * 1.5, p.z + s.dz * 1.5) - heightAt(data, p.x - s.dx * 1.5, p.z - s.dz * 1.5)) * sign;
          out.cars[kind].push({ ...p, pitch: Math.atan2(up, 3), yaw: Math.atan2(s.dx * sign, s.dz * sign) + (h - 0.4) * 0.03, tint: kind === 'van' && h < 0.5 ? 0xb9bab6 : PAINTS[Math.floor(hash2(p.x, p.z) * PAINTS.length)] });
        }
      }
      t += half * 2 + 0.9;
    }
    // ---- street trees, in pits behind the kerb, clear of the lamps
    for (let t = from + 4; t < to - 2; t += 8.5) {
      if (hash2(s.ax + t, s.az * 1.7) > 0.36 || Math.abs((t - (s.cornerA ? 13 : 17) + 17) % 34 - 17) < 2.5 || Math.abs(t - hydrant) < 2) continue;
      const p = spot(s, t, -1), k = 0.72 + 0.3 * hash2(p.x, p.z);
      if (map.built(p.x - s.nx * 0.6, p.z - s.nz * 0.6, 1.9) || map.road(p.x, p.z)) continue;
      out.trees.push({ ...p, yaw: 6.28 * hash2(p.z, p.x), sx: k, sy: k * 1.06, sz: k });
    }
  }
  // ---- trees in the parks, thinner on the open lawns
  const gap = 8.5, [x0, z0, x1, z1] = data.bounds, parks: { s: Spot; order: number }[] = [], woods: typeof parks = [];
  for (let z = z0 + 4; z < z1 - 4; z += gap) for (let x = x0 + 4; x < x1 - 4; x += gap) {
    const px = x + gap * 0.8 * hash2(x, z), pz = z + gap * 0.8 * hash2(z + 0.5, x);
    if (![[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]].every(([u, v]) => map.green(px + u, pz + v)) || map.built(px, pz, 2.2)) continue;
    // the middle of a wide lawn stays open, but not a wood
    const wild = map.wood(px, pz);
    if (!wild && [[11, 0], [-11, 0], [0, 11], [0, -11], [8, 8], [-8, -8], [8, -8], [-8, 8]].every(([u, v]) => map.green(px + u, pz + v)) && hash2(px * 3, pz) < 0.86) continue;
    const k = 0.95 + 0.45 * hash2(px, pz + 7);
    (wild ? woods : parks).push({ s: { x: px, y: heightAt(data, px, pz), z: pz, yaw: 6.28 * hash2(pz, px), sx: k, sy: k * (0.95 + 0.2 * hash2(px + 1, pz)), sz: k }, order: hash2(px, pz) });
  }
  const most = lite ? 300 : 3000, street = out.trees.map((s) => ({ s, order: hash2(s.x, s.z + 3) }));
  const some = (list: typeof parks, n: number) => list.sort((a, b) => a.order - b.order).slice(0, n);
  out.trees = [...some([...parks, ...street], most), ...some(woods, lite ? 100 : 2200)].map(({ s }) => ({ ...s, tint: new THREE.Color(1, 1, 1).lerp(new THREE.Color(1.35, 0.95, 0.5), hash2(s.x, s.z) ** 3 * 0.7).multiplyScalar(0.72).getHex() }));
  return out;
}

const PROP_HEAD = /* glsl */`
varying vec2 vSurf; // photograph + 1, gloss
varying vec3 vLocal;
varying vec3 vLocalN;`;
const PROP_COLOUR = /* glsl */`
  int layer = int(vSurf.x + 0.5) - 1;
  vec3 a = abs(vLocalN);
  vec2 at = a.y > a.x && a.y > a.z ? vLocal.xz : a.x > a.z ? vLocal.zy : vLocal.xy;
  vec2 ax = dFdx(at), ay = dFdy(at);
  if (layer >= 0) {
    vec3 ratio, relief;
    cityTile(layer, at, ax, ay, ratio, relief);
    diffuseColor.rgb *= mix(vec3(cityLuma(ratio)), ratio, 0.3);
    cityS = normalize(cityN + 0.5 * vec3(relief.x, relief.y, -relief.x) * (1.0 - vSurf.y));
  }
  float gloss = vSurf.y;
  diffuseColor.rgb *= 0.9 + 0.2 * cityNoise(at * 1.7);
  cityAO = 0.55 + 0.45 * clamp(cityN.y * 0.5 + 0.7, 0.0, 1.0);
  if (gloss > 0.01) {
    // paint and glass show the strip of sky over the street
    vec3 r = reflect(cityV, cityN);
    float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(-cityV, cityN), 0.0), 5.0);
    vec3 seen = mix(vec3(0.12), citySky(vec3(r.x, abs(r.y), r.z), 3.0), smoothstep(0.0, 0.35, r.y - clamp(cityL.z / 120.0, 0.0, 0.5)));
    totalEmissiveRadiance += seen * fresnel * gloss;
    cityRough = 1.0 - 0.8 * gloss;
  }`;

/** The far trees' trunks (see treeShape) stay about a pixel wide, or they would break up into dots. */
const TRUNK_MOVE = /* glsl */`
  if (uv.x > 1.5) transformed.xz *= max(1.0, distance(instanceMatrix[3].xyz, cameraPosition) * 0.0045);`;
const LEAF_COLOUR = /* glsl */`
  cityN = cityS = normalize(vCityN);
  cityAO = 0.85;
  if (vMapUv.x > 1.5) diffuseColor = vec4(0.13, 0.105, 0.08, 1.0);
  else {
    // the outline fades as the picture shrinks; keep as much of it as there was
    vec2 texel = fwidth(vMapUv) * vec2(1024.0, 512.0);
    diffuseColor.a *= 1.0 + 0.28 * max(0.0, log2(max(max(texel.x, texel.y), 1e-4)));
    diffuseColor.rgb = mix(vec3(cityLuma(diffuseColor.rgb)), diffuseColor.rgb, 0.72) * vec3(0.8, 0.74, 0.72) * (0.8 + 0.35 * cityNoise(vCityP.xz * 1.3 + vCityP.y));
    float through = pow(max(dot(cityV, SUN_DIR), 0.0), 2.0);
    totalEmissiveRadiance += diffuseColor.rgb * ${glsl(0xfff08a)} * SUN_LIGHT * (0.06 + 0.5 * through) * cityL.x;
  }`;

export interface StreetView {
  objects: THREE.Object3D[];
  update(eye: THREE.Vector3): void;
  dispose(): void;
}

/** `shapes`: where the shapes are kept for the next call, which an island's tiles share; they are then not disposed. */
export function createStreet(spots: StreetSpots, roofs: RoofSpots, walls: BuildingsView, uniforms: CityUniforms, leafMap: THREE.Texture, lite: boolean, shapes?: Map<string, unknown>): StreetView {
  const scatters: Scatter[] = [], trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(o: T): T => { trash.push(o); return o; };
  const made = <T extends object>(key: string, make: () => T): T => {
    if (!shapes) return make();
    if (!shapes.has(key)) shapes.set(key, make());
    return shapes.get(key) as T;
  };
  const vertexHead = 'attribute vec2 aSurf;\nvarying vec2 vSurf;\nvarying vec3 vLocal;\nvarying vec3 vLocalN;\n', vertex = '#ifdef USE_INSTANCING_COLOR\nif (min(color.r, min(color.g, color.b)) < 0.995) vColor.rgb = color.rgb;\n#endif\nvSurf = aSurf; vLocalN = normal; vLocal = position; vLocal *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));';
  const solid = keep(cityMaterial(uniforms, { key: 'prop', vertexHead, vertex, head: PROP_HEAD, colour: PROP_COLOUR }, { vertexColors: true }));
  const leafy = { vertexColors: true, map: leafMap, alphaTest: 0.45, side: THREE.DoubleSide, alphaToCoverage: !lite,
    // coverage comes from the alpha, but the canvas has to stay opaque, or the page shows through the rims
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;
  const leaf = keep(cityMaterial(uniforms, { key: 'leaf', colour: LEAF_COLOUR }, leafy));
  /** The material of the plain copies, which fold away where the full ones stand. */
  const folded = (leaves: boolean) => {
    const nearEye = new THREE.Vector4(0, 0, 0, 0), all: CityUniforms = { ...uniforms, uNearEye: { value: nearEye } };
    const material = keep(leaves
      ? cityMaterial(all, { key: 'leaf-far', vertexHead: FAR_VERTEX, move: TRUNK_MOVE + FAR_MOVE, colour: LEAF_COLOUR }, leafy)
      : cityMaterial(all, { key: 'prop-far', vertexHead: vertexHead + FAR_VERTEX, move: FAR_MOVE, vertex, head: PROP_HEAD, colour: PROP_COLOUR }, { vertexColors: true }));
    return { material, nearEye };
  };
  const k = lite ? 0.55 : 1;
  const put = (name: string, list: Spot[], shape: THREE.BufferGeometry, range: Range, most: number, plain?: THREE.BufferGeometry, shadows = true) => {
    if (!shapes) { keep(shape); if (plain) keep(plain); }
    if (!list.length) return;
    scatters.push(new Scatter(`city-${name}`, list, shape, solid, { near: range.near * k, far: range.far * k }, most, plain && { shape: plain, ...folded(false) }, shadows));
  };
  for (const kind of ['saloon', 'estate', 'van'] as const) put(kind, spots.cars[kind], made(`carShape-${kind}`, () => carShape(kind)), { near: 70, far: 300 }, 130, made(`carShape-${kind}-true`, () => carShape(kind, true)));
  put('lamps', spots.lamps, made(`lampShape-`, () => lampShape()), { near: 330, far: 0 }, 420);
  put('signals', spots.signals, made(`signalShape-`, () => signalShape()), { near: 260, far: 0 }, 160);
  put('hydrants', spots.hydrants, made(`hydrantShape-`, () => hydrantShape()), { near: 90, far: 0 }, 60);
  put('bins', spots.bins, made(`binShape-`, () => binShape()), { near: 130, far: 0 }, 60);
  put('awnings', walls.awnings, made(`awningShape-`, () => awningShape()), { near: 330, far: 0 }, 900);
  put('escapes', walls.escapes, made(`escapeShape-`, () => escapeShape()), { near: 170, far: 0 }, 260);
  put('tanks', roofs.tanks, made(`tankShape-`, () => tankShape()), { near: 200, far: 1500 }, 120, made(`tankShape-true`, () => tankShape(true)));
  put('units', roofs.units, made(`unitShape-`, () => unitShape()), { near: 150, far: 1100 }, 420, made(`unitShape-true`, () => unitShape(true)));
  put('huts', roofs.huts, made(`hutShape-`, () => hutShape()), { near: 150, far: 1100 }, 300, made(`hutShape-true`, () => hutShape(true)));

  // two shapes of tree, each a full one near by and a few big cards further off
  const plainWood = folded(true), halves = [0, 1].map((h) => spots.trees.filter((_, i) => i % 2 === h));
  const range = { near: 70 * k, far: 1500 * k };
  halves.forEach((list, h) => {
    if (!list.length) return;
    const full = made(`tree-${h}`, () => treeShape(h + 1)), far = made(`tree-far-${h}`, () => { const t = treeShape(h + 3, true); t.wood.dispose(); return t; });
    if (!shapes) { keep(full.wood); keep(full.leaves); keep(far.leaves); }
    scatters.push(new Scatter('city-trunks', list, full.wood, solid, range, 220));
    scatters.push(new Scatter('city-trees', list, full.leaves, leaf, range, 220, { shape: far.leaves, ...plainWood }));
  });
  return {
    objects: scatters.flatMap((s) => s.objects),
    update(eye) { for (const s of scatters) s.update(eye); },
    dispose() {
      for (const s of scatters) s.dispose();
      for (const t of trash) t.dispose();
    },
  };
}
