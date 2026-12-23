// The solid city: the terrain grid plus every building volume, looked up through a grid of 32 m cells. One map has them
// all from the start; an island's tiles come and go (createIslandCollider).
import type { BuildingRow, CityData, Collider, Point3 } from '../types';
import { fill, heightAt } from './areas';
import type { Grid } from './sky';

const CELL = 32;
const SKIN = 1e-3;

interface Solid { pts: Float32Array; low: number; top: number; x0: number; z0: number; x1: number; z1: number }

function solidOf(b: Pick<BuildingRow, 'r' | 'g' | 'b' | 't'>): Solid {
  const pts = Float32Array.from(b.r, (v) => v / 10);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    z0 = Math.min(z0, pts[i + 1]); z1 = Math.max(z1, pts[i + 1]);
  }
  return { pts, low: b.b === 0 ? -Infinity : b.g + b.b, top: b.g + b.t, x0, z0, x1, z1 };
}

function contains(p: Float32Array, x: number, z: number): boolean {
  let odd = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const zi = p[i + 1], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((p[j] - p[i]) * (z - zi)) / (zj - zi) + p[i]) odd = !odd;
  }
  return odd;
}

const near = { x: 0, z: 0, d2: 0 };
function nearest(p: Float32Array, x: number, z: number): typeof near {
  near.d2 = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = p[j], az = p[j + 1], ex = p[i] - ax, ez = p[i + 1] - az;
    const u = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    const qx = ax + ex * u, qz = az + ez * u, d2 = (x - qx) ** 2 + (z - qz) ** 2;
    if (d2 < near.d2) { near.d2 = d2; near.x = qx; near.z = qz; }
  }
  return near;
}

/** Open water within a map's areas, in cells of 4 m; a garden's pond can be waded, and so can what is not marked deep. */
export function openWater(areas: CityData['areas'], x0: number, z0: number, x1: number, z1: number): Grid & { open: Uint8Array } {
  const wet = { x0, z0, cell: 4, nx: Math.ceil((x1 - x0) / 4), nz: Math.ceil((z1 - z0) / 4) }, open = new Uint8Array(wet.nx * wet.nz);
  for (const a of areas) {
    if (a.c !== 'water') continue;
    const r = a.r[0];
    let area = 0;
    for (let k = 0, q = r.length - 2; k < r.length; q = k, k += 2) area += (r[q] * r[k + 1] - r[k] * r[q + 1]) / 200;
    if (a.o || Math.abs(area) > 2500) fill(a.r, wet, (from, to) => { open.fill(1, from, to + 1); });
  }
  return { ...wet, open };
}

/** The queries, over cells of solids at (cx, cz) counted from (bx0, bz0), and the bounds a body is kept in. */
function queries(cellAt: (cx: number, cz: number) => readonly Solid[], [bx0, bz0, bx1, bz1]: CityData['bounds'], terrain: (x: number, z: number) => number,
  water: (x: number, z: number) => boolean): Collider {
  const inside = (x: number, z: number) => x > bx0 + 8 && x < bx1 - 8 && z > bz0 + 8 && z < bz1 - 8;

  /** The first solid the cylinder overlaps, or null. */
  function hit(pos: Point3, r: number, h: number, stepUp: number): Solid | null {
    const { x, y, z } = pos;
    for (let cz = Math.floor((z - r - bz0) / CELL); cz <= Math.floor((z + r - bz0) / CELL); cz++)
      for (let cx = Math.floor((x - r - bx0) / CELL); cx <= Math.floor((x + r - bx0) / CELL); cx++)
        for (const s of cellAt(cx, cz)) {
          if (s.top <= y + stepUp + SKIN || s.low >= y + h || x < s.x0 - r || x > s.x1 + r || z < s.z0 - r || z > s.z1 + r) continue;
          if (contains(s.pts, x, z) || nearest(s.pts, x, z).d2 < r * r) return s;
        }
    return null;
  }

  return {
    inside,
    water: (x, z) => inside(x, z) && water(x, z),
    blocked: (pos, radius, height, stepUp = 0) => hit(pos, radius, height, stepUp) !== null,
    groundHeight(x, z, feet) {
      let best = terrain(x, z);
      if (feet === undefined) return best;
      for (const s of cellAt(Math.floor((x - bx0) / CELL), Math.floor((z - bz0) / CELL)))
        if (s.top > best && s.top <= feet + 0.5 && x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1 && contains(s.pts, x, z)) best = s.top;
      return best;
    },
    resolve(pos, radius, height, stepUp = 0) {
      let moved = false;
      for (let n = 0; n < 6; n++) {
        const s = hit(pos, radius, height, stepUp);
        if (!s) break;
        const within = contains(s.pts, pos.x, pos.z);
        const e = nearest(s.pts, pos.x, pos.z), d = Math.sqrt(e.d2);
        const out = (within ? -1 : 1) / Math.max(d, 1e-6);
        const nx = d > 1e-6 ? (pos.x - e.x) * out : 1, nz = d > 1e-6 ? (pos.z - e.z) * out : 0;
        pos.x = e.x + nx * (radius + 2 * SKIN);
        pos.z = e.z + nz * (radius + 2 * SKIN);
        moved = true;
      }
      const cx = Math.min(bx1 - 9, Math.max(bx0 + 9, pos.x)), cz = Math.min(bz1 - 9, Math.max(bz0 + 9, pos.z));
      if (cx !== pos.x || cz !== pos.z) { pos.x = cx; pos.z = cz; moved = true; }
      return moved;
    },
  };
}

export function createCollider(data: CityData): Collider {
  const [bx0, bz0, bx1, bz1] = data.bounds;
  const wide = Math.ceil((bx1 - bx0) / CELL), deep = Math.ceil((bz1 - bz0) / CELL);
  const cells: Solid[][] = Array.from({ length: wide * deep }, () => []);
  const none: Solid[] = [];
  const clampX = (v: number) => Math.min(wide - 1, Math.max(0, v)), clampZ = (v: number) => Math.min(deep - 1, Math.max(0, v));

  for (const b of data.buildings) {
    const solid = solidOf(b), { x0, z0, x1, z1 } = solid;
    for (let cz = clampZ(Math.floor((z0 - bz0) / CELL)); cz <= clampZ(Math.floor((z1 - bz0) / CELL)); cz++)
      for (let cx = clampX(Math.floor((x0 - bx0) / CELL)); cx <= clampX(Math.floor((x1 - bx0) / CELL)); cx++) cells[cz * wide + cx].push(solid);
  }

  const wet = openWater(data.areas, bx0, bz0, bx1, bz1);
  return queries((cx, cz) => (cx < 0 || cz < 0 || cx >= wide || cz >= deep ? none : cells[cz * wide + cx]), data.bounds,
    (x, z) => heightAt(data, x, z), (x, z) => wet.open[Math.floor((z - bz0) / wet.cell) * wet.nx + Math.floor((x - bx0) / wet.cell)] === 1);
}

export interface IslandCollider extends Collider {
  /** Puts a tile's buildings in, under its key. */
  add(key: number, buildings: readonly Pick<BuildingRow, 'r' | 'g' | 'b' | 't'>[]): void;
  remove(key: number): void;
}

/** An island's: `terrain` and `water` answer for the whole of it, from the tiles that are loaded and else the overview. */
export function createIslandCollider(bounds: CityData['bounds'], terrain: (x: number, z: number) => number, water: (x: number, z: number) => boolean): IslandCollider {
  const [bx0, bz0, bx1] = bounds, wide = Math.ceil((bx1 - bx0) / CELL);
  const cells = new Map<number, Solid[]>(), none: Solid[] = [], owned = new Map<number, { cells: number[]; solids: Set<Solid> }>();
  const base = queries((cx, cz) => (cx < 0 || cx >= wide ? none : cells.get(cz * wide + cx) ?? none), bounds, terrain, water);
  return {
    ...base,
    add(key, buildings) {
      const mine = { cells: [] as number[], solids: new Set<Solid>() };
      for (const b of buildings) {
        const solid = solidOf(b), { x0, z0, x1, z1 } = solid;
        mine.solids.add(solid);
        for (let cz = Math.floor((z0 - bz0) / CELL); cz <= Math.floor((z1 - bz0) / CELL); cz++)
          for (let cx = Math.max(0, Math.floor((x0 - bx0) / CELL)); cx <= Math.min(wide - 1, Math.floor((x1 - bx0) / CELL)); cx++) {
            const i = cz * wide + cx, list = cells.get(i);
            if (list) list.push(solid); else cells.set(i, [solid]);
            mine.cells.push(i);
          }
      }
      owned.set(key, mine);
    },
    remove(key) {
      const mine = owned.get(key);
      if (!mine) return;
      owned.delete(key);
      for (const i of new Set(mine.cells)) {
        const left = cells.get(i)!.filter((s) => !mine.solids.has(s));
        if (left.length) cells.set(i, left); else cells.delete(i);
      }
    },
  };
}
