// What the ground is where: rasters of the ground classes and roofs, distances to the edges of the roads and lawns for the
// ground's shader, and the kerbs with the streets between them, from which markings, lamps, cars and trees are placed.
import * as THREE from 'three';
import type { CityData, GroundClass } from '../types';
import type { Grid } from './sky';

type Area = CityData['areas'][number];
const ORDER: GroundClass[] = ['road', 'walk', 'plaza', 'park', 'lawn', 'wood', 'water', 'path']; // also the order within one layer
const [ROAD, WALK, PLAZA, PARK, LAWN, WOOD, WATER, PATH] = ORDER.keys();
/** m either side of an edge that the distance textures know. */
export const DISTANCE = 5;

/** Calls `span` with the first and last index of every row's cells whose centres are inside the rings (even-odd). */
export function fill(rings: number[][], g: Grid, span: (from: number, to: number) => void): void {
  let z0 = Infinity, z1 = -Infinity;
  for (const r of rings) for (let i = 1; i < r.length; i += 2) { z0 = Math.min(z0, r[i] / 10); z1 = Math.max(z1, r[i] / 10); }
  const from = Math.max(0, Math.ceil((z0 - g.z0) / g.cell - 0.5)), to = Math.min(g.nz - 1, Math.floor((z1 - g.z0) / g.cell - 0.5));
  const xs: number[] = [];
  for (let j = from; j <= to; j++) {
    const z = g.z0 + (j + 0.5) * g.cell;
    xs.length = 0;
    for (const r of rings) for (let i = 0, k = r.length - 2; i < r.length; k = i, i += 2) {
      const az = r[k + 1] / 10, bz = r[i + 1] / 10;
      if (az > z !== bz > z) xs.push((r[k] + (r[i] - r[k]) * (z - az) / (bz - az)) / 10);
    }
    xs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < xs.length; q += 2) {
      const a = Math.max(0, Math.ceil((xs[q] - g.x0) / g.cell - 0.5)), b = Math.min(g.nx - 1, Math.floor((xs[q + 1] - g.x0) / g.cell - 0.5));
      if (a <= b) span(j * g.nx + a, j * g.nx + b);
    }
  }
}

/** The street's height at a point, on the triangles that the ground is drawn with. */
export function heightAt(data: CityData, x: number, z: number): number {
  const { step, cols, rows, y } = data.terrain;
  const u = Math.min(cols - 1.001, Math.max(0, (x - data.bounds[0]) / step)), v = Math.min(rows - 1.001, Math.max(0, (z - data.bounds[1]) / step));
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * cols + i;
  if (a + b <= 1) return (y[o] + (y[o + 1] - y[o]) * a + (y[o + cols] - y[o]) * b) / 100;
  const far = y[o + cols + 1];
  return (far + (y[o + cols] - far) * (1 - a) + (y[o + 1] - far) * (1 - b)) / 100;
}

/** A piece of kerb; the road lies on the left of a to b seen from above with z down, along (nx, nz). */
export interface Kerb { ax: number; az: number; bx: number; bz: number; nx: number; nz: number }
/** One side of a street between two corners: a straight kerb, `width` m from the one across. */
export interface Side extends Kerb { len: number; dx: number; dz: number; width: number; avenue: boolean; cornerA: boolean; cornerB: boolean }

export interface CityMap {
  grid: Grid;
  top: Float32Array; // the highest roof, or the ground, of each cell (y)
  /** Distances in m, 0..1 for -DISTANCE..DISTANCE: to the road's edge (+ on the road), to a building (+), into a lawn,
   *  into a gravel path; and in `more`, into a plaza, into water, 1 on a lawn, 1 under a wood. */
  edges: THREE.DataTexture;
  more: THREE.DataTexture;
  kerbs: Kerb[];
  sides: Side[];
  class(x: number, z: number): number;
  green(x: number, z: number): boolean;
  wood(x: number, z: number): boolean;
  road(x: number, z: number): boolean;
  /** Whether a building stands within the cell, or less than `room` m (at most DISTANCE) away. */
  built(x: number, z: number, room: number): boolean;
}

export function mapCity(data: CityData, lite: boolean): CityMap {
  const steps = mapCitySteps(data, lite);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

/** mapCity, in small pieces: each `yield` is a place where it may wait for the next frame. */
export function* mapCitySteps(data: CityData, lite: boolean): Generator<void, CityMap> {
  const [x0, z0, x1, z1] = data.bounds;
  const areas = data.areas.filter((a): a is Area => a.r.length > 0 && a.r[0].length >= 6 && ORDER.includes(a.c))
    .sort((a, b) => a.l - b.l || ORDER.indexOf(a.c) - ORDER.indexOf(b.c));
  const gridOf = (cell: number): Grid => ({ x0, z0, cell, nx: Math.ceil((x1 - x0) / cell), nz: Math.ceil((z1 - z0) / cell) });

  // ---- heights for the light and the reflections
  const grid = gridOf(2), top = new Float32Array(grid.nx * grid.nz);
  for (let j = 0, i = 0; j < grid.nz; j++) for (let c = 0; c < grid.nx; c++, i++) top[i] = heightAt(data, x0 + (c + 0.5) * grid.cell, z0 + (j + 0.5) * grid.cell);
  yield;
  for (const [n, b] of data.buildings.entries()) {
    const y = b.g + b.t;
    fill([b.r], grid, (from, to) => { for (let i = from; i <= to; i++) if (y > top[i]) top[i] = y; });
    if (n % 64 === 63) yield;
  }

  // ---- classes, and distances to where they change
  const fine = gridOf(lite ? 1.28 : 0.8), { nx, nz, cell } = fine, n = nx * nz;
  const kind = new Uint8Array(n).fill(WALK), solid = new Uint8Array(n); // yards and whatever the map leaves open count as pavement
  yield;
  for (const a of areas) { const c = ORDER.indexOf(a.c); fill(a.r, fine, (from, to) => { kind.fill(c, from, to + 1); }); yield; }
  for (const [n, b] of data.buildings.entries()) {
    if (b.b < 3) fill([b.r], fine, (from, to) => { solid.fill(1, from, to + 1); });
    if (n % 64 === 63) yield;
  }
  const index = (x: number, z: number) => {
    const c = Math.floor((x - x0) / cell), r = Math.floor((z - z0) / cell);
    return c < 0 || r < 0 || c >= nx || r >= nz ? -1 : r * nx + c;
  };
  const classAt = (x: number, z: number) => { const i = index(x, z); return i < 0 ? WALK : kind[i]; };

  const far = 255;
  const near = [0, 1, 2, 3, 4, 5].map(() => new Uint8Array(n).fill(far)); // distance, 255 for DISTANCE
  /** Lowers the distances around a piece of an edge. */
  const stamp = (into: Uint8Array, ax: number, az: number, bx: number, bz: number, reach: number) => {
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - x0) / cell)), c1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx) + reach - x0) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - z0) / cell)), r1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz) + reach - z0) / cell));
    const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const px = x0 + (c + 0.5) * cell - ax, pz = z0 + (r + 0.5) * cell - az, t = Math.min(1, Math.max(0, (px * ex + pz * ez) / l2));
      const d = Math.sqrt((px - t * ex) ** 2 + (pz - t * ez) ** 2) * (far / DISTANCE);
      if (d < into[r * nx + c]) into[r * nx + c] = d;
    }
  };
  /** The ring in metres without the corners that lie within 8 cm of the line past them. */
  const simple = (r: number[]) => {
    const out: number[] = [];
    let px = r[0] / 10, pz = r[1] / 10, from = 0;
    out.push(px, pz);
    for (let i = 2; i < r.length; i += 2) {
      const qx = r[(i + 2) % r.length] / 10, qz = r[(i + 3) % r.length] / 10, l = Math.hypot(qx - px, qz - pz) || 1;
      let bend = l > 40 ? 1 : 0;
      for (let k = from + 2; k <= i && bend < 0.08; k += 2) bend = Math.abs((r[k] / 10 - px) * (qz - pz) - (r[k + 1] / 10 - pz) * (qx - px)) / l;
      if (bend < 0.08) continue;
      px = r[i] / 10; pz = r[i + 1] / 10; from = i;
      out.push(px, pz);
    }
    return out;
  };
  const isRoad = (k: number) => k === ROAD, isGreen = (k: number) => k === PARK || k === LAWN || k === WOOD;
  const tests: [Uint8Array, (k: number) => boolean][] = [[near[0], isRoad], [near[2], isGreen], [near[3], (k) => k === PATH], [near[4], (k) => k === PLAZA], [near[5], (k) => k === WATER]];
  const kerbs: Kerb[] = [], seen = new Set<number>();
  const aside = cell * 1.1;
  for (const a of areas) for (const ring of a.r) for (let r = simple(ring), i = 0, k = r.length - 2; i < r.length; k = i, i += 2) {
    if (i % 32 === 0) yield;
    const ax = r[k], az = r[k + 1], bx = r[i], bz = r[i + 1], len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    const ox = (bz - az) / len, oz = -(bx - ax) / len, parts = Math.ceil(len / 6);
    for (let q = 0; q < parts; q++) {
      const px = ax + (bx - ax) * q / parts, pz = az + (bz - az) * q / parts, qx = ax + (bx - ax) * (q + 1) / parts, qz = az + (bz - az) * (q + 1) / parts;
      const mx = (px + qx) / 2, mz = (pz + qz) / 2;
      const left = classAt(mx + ox * aside, mz + oz * aside), right = classAt(mx - ox * aside, mz - oz * aside);
      if (left === right) continue;
      for (const [into, is] of tests) if (is(left) !== is(right)) stamp(into, px, pz, qx, qz, DISTANCE);
      if (isRoad(left) === isRoad(right)) continue;
      const key = Math.round(mx * 1.5) * 100000 + Math.round(mz * 1.5);
      if (seen.has(key)) continue;
      seen.add(key);
      if (isRoad(left)) kerbs.push({ ax: px, az: pz, bx: qx, bz: qz, nx: ox, nz: oz });
      else kerbs.push({ ax: qx, az: qz, bx: px, bz: pz, nx: -ox, nz: -oz });
    }
  }
  for (const [n, b] of data.buildings.entries()) {
    if (b.b >= 3) continue;
    for (let i = 0, k = b.r.length - 2; i < b.r.length; k = i, i += 2) stamp(near[1], b.r[k] / 10, b.r[k + 1] / 10, b.r[i] / 10, b.r[i + 1] / 10, 3.5);
    if (n % 16 === 15) yield;
  }
  const signed = (d: number, inside: boolean) => Math.round(127.5 + (inside ? d : -d) / 2);
  const pack = function* (half: number, value: (i: number, c: number) => number) {
    const w = Math.ceil(nx / half), h = Math.ceil(nz / half), px = new Uint8Array(w * h * 4);
    for (let r = 0, o = 0; r < h; r++) {
      for (let q = 0; q < w; q++, o += 4) {
        const i = Math.min(nz - 1, r * half) * nx + Math.min(nx - 1, q * half);
        for (let c = 0; c < 4; c++) px[o + c] = value(i, c);
      }
      if (r % 48 === 47) yield;
    }
    const tex = new THREE.DataTexture(px, w, h);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = lite ? 2 : 8;
    tex.needsUpdate = true;
    return tex;
  };
  const edges = yield* pack(1, (i, c) => c === 0 ? signed(near[0][i], kind[i] === ROAD) : c === 1 ? signed(near[1][i], !solid[i]) : c === 2 ? signed(near[2][i], isGreen(kind[i])) : signed(near[3][i], kind[i] === PATH));
  const more = yield* pack(2, (i, c) => c === 0 ? signed(near[4][i], kind[i] === PLAZA) : c === 1 ? signed(near[5][i], kind[i] === WATER) : kind[i] === (c === 2 ? LAWN : WOOD) ? 255 : 0);

  const walls = near[1];
  near.length = tests.length = 0; // 9 MB each
  yield;
  return {
    grid, top, edges, more, kerbs, sides: streetSides(kerbs, classAt),
    class: classAt,
    road: (x, z) => classAt(x, z) === ROAD,
    green: (x, z) => isGreen(classAt(x, z)),
    wood: (x, z) => classAt(x, z) === WOOD,
    built(x, z, room) { const i = index(x, z); return i >= 0 && (solid[i] === 1 || walls[i] < room * far / DISTANCE); },
  };
}

/** Joins kerb pieces into straight sides and measures the street in front of them. Only what is clearly a street comes back. */
function streetSides(kerbs: Kerb[], classAt: (x: number, z: number) => number): Side[] {
  const starts = new Map<number, number[]>(), cellOf = (x: number, z: number) => Math.floor(x / 3) * 10000 + Math.floor(z / 3);
  kerbs.forEach((k, i) => { const c = cellOf(k.ax, k.az), l = starts.get(c); if (l) l.push(i); else starts.set(c, [i]); });
  const next = new Int32Array(kerbs.length).fill(-1), before = new Int32Array(kerbs.length).fill(-1);
  const dir = kerbs.map((k) => Math.atan2(k.bz - k.az, k.bx - k.ax));
  kerbs.forEach((k, i) => {
    let best = 2.2, to = -1;
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const j of starts.get(cellOf(k.bx + u * 3, k.bz + v * 3)) ?? []) {
      if (j === i || before[j] >= 0 || Math.abs(Math.atan2(Math.sin(dir[j] - dir[i]), Math.cos(dir[j] - dir[i]))) > 0.03) continue;
      const ex = kerbs[j].ax - k.bx, ez = kerbs[j].az - k.bz, off = Math.abs(ex * k.nx + ez * k.nz), d = Math.hypot(ex, ez);
      if (off < 0.3 && d < best) { best = d; to = j; }
    }
    if (to >= 0) { next[i] = to; before[to] = i; }
  });
  const sides: Side[] = [], road = (x: number, z: number) => classAt(x, z) === ROAD;
  for (let i = 0; i < kerbs.length; i++) {
    if (before[i] >= 0) continue;
    let e = i;
    while (next[e] >= 0 && next[e] !== i) e = next[e];
    const { ax, az } = kerbs[i], { bx, bz } = kerbs[e], len = Math.hypot(bx - ax, bz - az);
    if (len < 24) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len, nx = dz, nz = -dx;
    const widths: number[] = [];
    for (let t = 5; t < len - 4; t += 6) {
      let w = 1.5;
      while (w < 46 && road(ax + dx * t + nx * w, az + dz * t + nz * w)) w += 0.25;
      widths.push(w);
    }
    widths.sort((a, b) => a - b);
    const width = widths[widths.length >> 1];
    if (width < 6.5 || width > 38 || widths.filter((w) => Math.abs(w - width) < 0.9).length < widths.length * 0.75) continue;
    // a corner: the road goes on to where the block's side was
    const corner = (x: number, z: number, s: number) => road(x + dx * s * 9 - nx * 4, z + dz * s * 9 - nz * 4);
    sides.push({ ax, az, bx, bz, nx, nz, len, dx, dz, width, avenue: Math.abs(dz) > Math.abs(dx), cornerA: corner(ax, az, -1), cornerB: corner(bx, bz, 1) });
  }
  return sides;
}
