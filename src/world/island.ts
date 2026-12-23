// An island too big to load at once (tools/build_island.py): tiles of 512 m round the player, each a CityData of its own
// that is fetched as the player nears it, put into the collider at once and drawn a step a frame; past them the plainer
// buildings of each 2 km block, and the land of the overview. The collider and the street posts answer for whatever is
// loaded, and from the overview elsewhere.
import * as THREE from 'three';
import type { BuildingRow, CityData, Collider, Obstacles } from '../types';
import { heightAt } from './areas';
import { buildSteps, sharedUniforms } from './city-view';
import { createIslandCollider, openWater } from './collider';
import { createBuildings } from './facade';
import { createLand } from './ground-view';
import { loadCityTextures } from './materials';
import { createSky } from './sky';

const NEAR = 650, KEEP = 950; // m from the eye, or from where it is going, to a tile's square: loaded within, dropped past
const FAR = 3400, FAR_KEEP = 4200; // the same for a block of plain buildings
const AHEAD = 2.5, MOST_AHEAD = 280; // s and m that the eye's way is looked ahead
const BUDGET = 6; // ms of building in a frame, after its first step
const FETCHES = 4; // at once
const RETRY = 2000; // ms until what did not load is asked for again
const READY = 380; // m round a place that is loaded in full before anyone stands there

/** public/city/<name>/index.json */
export interface IslandIndex {
  bounds: CityData['bounds']; tile: number; block: number; attribution: string; start: CityData['start']; grid: CityData['grid']; roofs: number;
  far: { x0: number; z0: number; step: number; cols: number; rows: number };
  tiles: Record<string, number>; // "i,j": bytes
  low: string[]; // "bi_bj" of the blocks of plain buildings
}
/** The land at the points of the overview: height (m), and kind: 0 plain, 1 water, 2 green, + 4 in the country. */
export interface Overview { y: Float32Array; kind: Uint8Array }

type Built = ReturnType<typeof buildSteps> extends Generator<unknown, infer R> ? R : never;
interface Tile {
  i: number; j: number; part: [number, number, number, number];
  state: 'fetch' | 'build' | 'live';
  data?: CityData; wet?: ReturnType<typeof openWater>;
  steps?: ReturnType<typeof buildSteps>;
  view?: Built & { objects: THREE.Object3D[] };
  loaded?: Promise<void>;
  gone?: boolean;
}
interface Low { tiles: Map<number, THREE.Object3D[]>; dispose: (() => void)[]; gone?: boolean; waiting: [number, Omit<BuildingRow, 'q'>[]][] }

export interface IslandView {
  index: IslandIndex;
  overview: Overview;
  /** A CityData without buildings or areas: the bounds, the start and the street grid. */
  data: CityData;
  collider: Collider;
  posts: Obstacles;
  /** That place, or for one in the sea or past the border the nearest land of the overview, however far. */
  ashore(x: number, z: number): { x: number; z: number };
  /** Loads and builds everything round (x, z) that a body standing there needs. */
  ready(x: number, z: number): Promise<void>;
  update(dt: number, camera: THREE.Camera): void;
  /** For the checks: what is loaded now. */
  stats(): { tiles: number; live: number; blocks: number; fetching: number; building: number };
  /** For the checks: how far the tile at (x, z) is: none, fetch, build, live, or sea where there is none. */
  stateAt(x: number, z: number): string;
  dispose(): void;
}

async function overviewOf(url: string, cols: number, rows: number): Promise<Overview> {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(cols, rows), g = canvas.getContext('2d')!;
  g.drawImage(bitmap, 0, 0);
  const px = g.getImageData(0, 0, cols, rows).data, y = new Float32Array(cols * rows), kind = new Uint8Array(cols * rows);
  for (let i = 0; i < y.length; i++) { y[i] = (px[i * 4] * 256 + px[i * 4 + 1]) / 10; kind[i] = px[i * 4 + 2]; }
  return { y, kind };
}

export async function createIsland(base: string, scene: THREE.Scene, opts: { lite: boolean }): Promise<IslandView> {
  const index = (await (await fetch(`${base}index.json`)).json()) as IslandIndex;
  const { far: grid, tile: T, block: B } = index, [bx0, bz0] = index.bounds;
  const [overview, textures] = await Promise.all([overviewOf(`${base}far.png`, grid.cols, grid.rows), loadCityTextures(opts.lite)]);
  const { y: farY, kind: farKind } = overview;

  // ---- the land of the overview, for the shaders and wherever no tile is loaded
  const half = new Uint16Array(farY.length * 4), one = THREE.DataUtils.toHalfFloat(1);
  for (let i = 0; i < farY.length; i++) half.set([THREE.DataUtils.toHalfFloat(farY[i]), (farKind[i] & 3) === 1 ? one : 0, (farKind[i] & 3) === 2 ? one : 0, one], i * 4);
  const farTex = new THREE.DataTexture(half, grid.cols, grid.rows, THREE.RGBAFormat, THREE.HalfFloatType);
  farTex.minFilter = farTex.magFilter = THREE.LinearFilter;
  farTex.needsUpdate = true;
  const far = { ...grid, y: [] as number[], kind: '', roofs: index.roofs, buildings: [] as BuildingRow[] };
  const shared = sharedUniforms({ far, grid: index.grid }, textures, farTex);
  const farHeight = (x: number, z: number) => {
    const u = Math.min(grid.cols - 1.001, Math.max(0, (x - grid.x0) / grid.step)), v = Math.min(grid.rows - 1.001, Math.max(0, (z - grid.z0) / grid.step));
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * grid.cols + i;
    return (farY[o] * (1 - a) + farY[o + 1] * a) * (1 - b) + (farY[o + grid.cols] * (1 - a) + farY[o + grid.cols + 1] * a) * b;
  };
  const farKindAt = (x: number, z: number) => farKind[Math.min(grid.rows - 1, Math.max(0, Math.round((z - grid.z0) / grid.step))) * grid.cols + Math.min(grid.cols - 1, Math.max(0, Math.round((x - grid.x0) / grid.step)))];

  // ---- tiles
  const tiles = new Map<number, Tile>(), lows = new Map<string, Low>(), shapes = new Map<string, unknown>();
  const keyOf = (i: number, j: number) => j * 4096 + i;
  const tileAt = (x: number, z: number) => tiles.get(keyOf(Math.floor((x - bx0) / T), Math.floor((z - bz0) / T)));
  const has = (i: number, j: number) => index.tiles[`${i},${j}`] !== undefined;

  const collider = createIslandCollider(index.bounds,
    (x, z) => { const t = tileAt(x, z); return t?.data ? heightAt(t.data, x, z) : farHeight(x, z); },
    (x, z) => {
      const t = tileAt(x, z);
      if (!t?.wet) { const k = farKindAt(x, z); return (k & 3) === 1 || (k & 4) === 0; } // past the country's border is out of bounds too
      const w = t.wet, c = Math.floor((x - w.x0) / w.cell), r = Math.floor((z - w.z0) / w.cell);
      return c >= 0 && r >= 0 && c < w.nx && r < w.nz && w.open[r * w.nx + c] === 1;
    });
  const posts: Obstacles = {
    resolveTrees(pos, r, y) {
      let moved = false;
      const seen = new Set<Tile>();
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const t = tileAt(pos.x + u * (r + 1), pos.z + v * (r + 1));
        if (t?.view && !seen.has(t)) { seen.add(t); if (t.view.posts.resolveTrees(pos, r, y)) moved = true; }
      }
      return moved;
    },
  };

  const sky = createSky(opts.lite, textures);
  const before = { fog: scene.fog, environment: scene.environment };
  scene.add(...sky.objects);
  scene.fog = sky.fog;
  scene.environment = sky.environment;
  const land = createLand(grid, (i, j) => farY[j * grid.cols + i], shared, index.grid.block, (x, z) => tileAt(x, z)?.state === 'live');
  scene.add(...land.objects);
  const lowUniforms = { ...shared, uField: { value: new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType) }, uFieldBox: { value: new THREE.Vector4(1e8, 1e8, 1, 1) } };
  lowUniforms.uField.value.needsUpdate = true;

  const lowOf = (t: Tile) => lows.get(`${Math.floor(t.i * T / B)}_${Math.floor(t.j * T / B)}`)?.tiles.get(keyOf(t.i, t.j));

  function fetchTile(i: number, j: number): Tile {
    const t: Tile = { i, j, part: [bx0 + i * T, bz0 + j * T, bx0 + (i + 1) * T, bz0 + (j + 1) * T], state: 'fetch' };
    tiles.set(keyOf(i, j), t);
    t.loaded = fetch(`${base}t/${i}_${j}.json`).then((r) => {
      if (!r.ok) throw new Error(`tile ${i},${j} did not load (${r.status})`);
      return r.json();
    }).then((json: Omit<CityData, 'attribution' | 'start' | 'far'>) => {
      if (t.gone) return;
      const data: CityData = { ...json, attribution: index.attribution, start: index.start, far };
      t.data = data;
      t.wet = openWater(data.areas, ...data.bounds);
      collider.add(keyOf(i, j), data.buildings);
      t.steps = buildSteps(data, textures, opts.lite, shared, shapes);
      t.state = 'build';
    }, (e: unknown) => { console.error(e); setTimeout(() => { if (tiles.get(keyOf(i, j)) === t) tiles.delete(keyOf(i, j)); }, RETRY); });
    return t;
  }

  /** One step of a tile's building; true when it is done. */
  function step(t: Tile): boolean {
    const r = t.steps!.next();
    if (!r.done) return false;
    const v = r.value, objects = [...v.buildings.objects, ...v.ground.objects, ...v.street.objects];
    t.view = { ...v, objects };
    t.steps = undefined;
    t.state = 'live';
    scene.add(...objects);
    lowOf(t)?.forEach((o) => { o.visible = false; });
    land.refresh(...t.part);
    return true;
  }

  function drop(key: number, t: Tile): void {
    t.gone = true;
    tiles.delete(key);
    collider.remove(key);
    if (!t.view) return;
    scene.remove(...t.view.objects);
    t.view.buildings.dispose();
    t.view.ground.dispose();
    t.view.street.dispose();
    t.view.field.dispose();
    lowOf(t)?.forEach((o) => { o.visible = true; });
    land.refresh(...t.part);
  }

  function fetchLow(key: string): void {
    const low: Low = { tiles: new Map(), dispose: [], waiting: [] };
    lows.set(key, low);
    fetch(`${base}far/${key}.json`).then((r) => r.json()).then((rows: Record<string, Omit<BuildingRow, 'q'>[]>) => {
      if (!low.gone) for (const [at, list] of Object.entries(rows)) { const [i, j] = at.split(',').map(Number); low.waiting.push([keyOf(i, j), list]); }
    }, (e: unknown) => { console.error(e); setTimeout(() => { if (lows.get(key) === low) lows.delete(key); }, RETRY); });
  }

  /** Draws one tile's plain buildings of a block; false when none was waiting. */
  function stepLow(low: Low): boolean {
    const next = low.waiting.pop();
    if (!next) return false;
    const [key, rows] = next, data = { buildings: [], far: { buildings: rows } } as unknown as CityData;
    const view = createBuildings(data, lowUniforms, opts.lite, () => false);
    for (const o of view.objects) o.visible = tiles.get(key)?.state !== 'live';
    scene.add(...view.objects);
    low.tiles.set(key, view.objects);
    low.dispose.push(() => { scene.remove(...view.objects); view.dispose(); });
    return true;
  }

  /** How far (x, z) is from the square [x0, x1] x [z0, z1]. */
  const away = (x: number, z: number, x0: number, z0: number, x1: number, z1: number) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));

  const eye = new THREE.Vector3(), last = new THREE.Vector3(Infinity, 0, 0), way = new THREE.Vector3();
  const held = { x: 0, z: 0, until: 0 }; // what ready() loaded stays a while, though the eye is still elsewhere for a frame

  /** Asks for what is near (x, z) or (ax, az), and lets go of what is far from both. */
  function plan(x: number, z: number, ax: number, az: number): void {
    const hold = performance.now() < held.until;
    const near = (x0: number, z0: number, x1: number, z1: number) => Math.min(away(x, z, x0, z0, x1, z1), away(ax, az, x0, z0, x1, z1), hold ? away(held.x, held.z, x0, z0, x1, z1) : Infinity);
    for (const [key, t] of tiles) if (near(...t.part) > KEEP) drop(key, t);
    for (const [key, low] of lows) {
      const [i, j] = key.split('_').map(Number);
      if (near(bx0 + i * B, bz0 + j * B, bx0 + (i + 1) * B, bz0 + (j + 1) * B) <= FAR_KEEP) continue;
      low.gone = true;
      low.dispose.forEach((f) => f());
      lows.delete(key);
    }
    const wanted: [number, number, number][] = [];
    const reach = Math.ceil((NEAR + MOST_AHEAD) / T) + 1, ci = Math.floor((x - bx0) / T), cj = Math.floor((z - bz0) / T);
    for (let j = cj - reach; j <= cj + reach; j++) for (let i = ci - reach; i <= ci + reach; i++) {
      if (!has(i, j) || tiles.has(keyOf(i, j))) continue;
      const d = near(bx0 + i * T, bz0 + j * T, bx0 + (i + 1) * T, bz0 + (j + 1) * T);
      if (d < NEAR) wanted.push([d, i, j]);
    }
    let busy = [...tiles.values()].filter((t) => t.state === 'fetch').length;
    for (const [, i, j] of wanted.sort((a, b) => a[0] - b[0])) { if (busy++ >= FETCHES) break; fetchTile(i, j); }
    for (const key of index.low) {
      if (lows.has(key)) continue;
      const [i, j] = key.split('_').map(Number);
      if (near(bx0 + i * B, bz0 + j * B, bx0 + (i + 1) * B, bz0 + (j + 1) * B) < FAR) fetchLow(key);
    }
  }

  /** Builds for at most BUDGET ms (and always one step), the nearest tile to (x, z) first, then the plain blocks. */
  function work(x: number, z: number): void {
    const start = performance.now();
    do {
      let best: Tile | undefined, d = Infinity;
      for (const t of tiles.values()) if (t.state === 'build') { const e = away(x, z, ...t.part); if (e < d) { d = e; best = t; } }
      if (best) { step(best); continue; }
      let any = false;
      for (const low of lows.values()) if (stepLow(low)) { any = true; break; }
      if (!any) return;
    } while (performance.now() - start < BUDGET);
  }

  function ashore(x: number, z: number): { x: number; z: number } {
    if (collider.inside(x, z) && !collider.water(x, z)) return { x, z };
    let best = Infinity, at = { x, z };
    for (let j = 0, o = 0; j < grid.rows; j++) for (let i = 0; i < grid.cols; i++, o++) {
      if ((farKind[o] & 4) === 0 || (farKind[o] & 3) === 1) continue;
      const px = grid.x0 + i * grid.step, pz = grid.z0 + j * grid.step, d = (px - x) ** 2 + (pz - z) ** 2;
      if (d < best && collider.inside(px, pz)) { best = d; at = { x: px, z: pz }; }
    }
    return at;
  }

  async function ready(x: number, z: number): Promise<void> {
    last.set(x, 0, z);
    way.set(0, 0, 0);
    Object.assign(held, { x, z, until: performance.now() + 3000 });
    const near = [...tiles.values()].filter((t) => away(x, z, ...t.part) < READY);
    for (let i = Math.floor((x - READY - bx0) / T); i <= Math.floor((x + READY - bx0) / T); i++)
      for (let j = Math.floor((z - READY - bz0) / T); j <= Math.floor((z + READY - bz0) / T); j++) {
        if (!has(i, j) || tiles.has(keyOf(i, j)) || away(x, z, bx0 + i * T, bz0 + j * T, bx0 + (i + 1) * T, bz0 + (j + 1) * T) >= READY) continue;
        near.push(fetchTile(i, j));
      }
    await Promise.all(near.map((t) => t.loaded));
    for (const t of near) if (t.state === 'build' && !t.gone) while (!step(t));
    plan(x, z, x, z); // the rest after, so that it does not hold these up on a slow line
  }

  await ready(index.start.x, index.start.z);
  const data: CityData = { bounds: index.bounds, attribution: index.attribution, start: index.start, grid: index.grid, terrain: { step: 1, cols: 0, rows: 0, y: [] }, buildings: [], areas: [], far };

  return {
    index, overview, data, collider, posts, ashore, ready,
    update(dt, camera) {
      shared.uTime.value += dt;
      sky.update(camera);
      eye.setFromMatrixPosition(camera.matrixWorld);
      // where the eye is going: its speed, smoothed, as long as it did not jump
      if (dt > 0 && last.x !== Infinity && eye.distanceTo(last) < 200) way.lerp(eye.clone().sub(last).divideScalar(dt).setY(0), Math.min(1, dt * 4));
      else way.set(0, 0, 0);
      last.copy(eye);
      const ahead = way.clone().multiplyScalar(AHEAD).clampLength(0, MOST_AHEAD);
      plan(eye.x, eye.z, eye.x + ahead.x, eye.z + ahead.z);
      work(eye.x, eye.z);
      for (const t of tiles.values()) if (t.view) { t.view.ground.update(eye); t.view.street.update(eye); }
      land.update(eye);
    },
    stats() {
      const all = [...tiles.values()];
      return { tiles: all.length, live: all.filter((t) => t.state === 'live').length, blocks: lows.size, fetching: all.filter((t) => t.state === 'fetch').length, building: all.filter((t) => t.state === 'build').length };
    },
    stateAt: (x, z) => tileAt(x, z)?.state ?? (has(Math.floor((x - bx0) / T), Math.floor((z - bz0) / T)) ? 'none' : 'sea'),
    dispose() {
      for (const [key, t] of tiles) drop(key, t);
      for (const low of lows.values()) low.dispose.forEach((f) => f());
      lows.clear();
      scene.remove(...sky.objects, ...land.objects);
      if (scene.fog === sky.fog) scene.fog = before.fog;
      if (scene.environment === sky.environment) scene.environment = before.environment;
      for (const v of shapes.values()) for (const g of 'dispose' in (v as object) ? [v] : Object.values(v as object)) (g as THREE.BufferGeometry).dispose();
      land.dispose();
      sky.dispose();
      farTex.dispose();
      lowUniforms.uField.value.dispose();
      textures.dispose();
    },
  };
}
