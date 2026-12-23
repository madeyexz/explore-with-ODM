// The way through the streets: one distance field spreading from the target, shared by every hollow. It is worked out a
// little each frame into a spare buffer and swapped in when done, so nobody waits for it.
import type { Collider } from '../types';

export const CELL = 5; // m
const N = 96; // cells across: 480 m, the target in the middle
const FAR = 0x3fffffff;
const ENOUGH = 700; // cells: a pocket smaller than this is a courtyard, so the search goes on from further out
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

interface Field { x0: number; z0: number; ready: boolean; dist: Int32Array }

export class Streets {
  // whether a cell is open, remembered while the window stays near: cell (x, z) lives at (x mod N, z mod N)
  private readonly seenX = new Int32Array(N * N).fill(FAR);
  private readonly seenZ = new Int32Array(N * N).fill(FAR);
  private readonly open = new Uint8Array(N * N);
  private front: Field = { x0: 0, z0: 0, ready: false, dist: new Int32Array(N * N) };
  private back: Field = { x0: 0, z0: 0, ready: false, dist: new Int32Array(N * N) };
  private readonly queue = new Int32Array(N * N);
  private readonly queued = new Uint8Array(N * N);
  private head = 0;
  private count = 0;
  private ring = 0;
  private found = 0;
  private busy = false;
  private readonly at = { x: 0, y: 0, z: 0 };

  constructor(private readonly collider: Collider, readonly radius: number, readonly height: number) {}

  free(cx: number, cz: number): boolean {
    const i = (((cz % N) + N) % N) * N + (((cx % N) + N) % N);
    if (this.seenX[i] !== cx || this.seenZ[i] !== cz) {
      this.seenX[i] = cx;
      this.seenZ[i] = cz;
      const p = this.at;
      p.x = (cx + 0.5) * CELL;
      p.z = (cz + 0.5) * CELL;
      p.y = this.collider.groundHeight(p.x, p.z);
      this.open[i] = this.collider.inside(p.x, p.z) && !this.collider.water(p.x, p.z) && !this.collider.blocked(p, this.radius, this.height) ? 1 : 0;
    }
    return this.open[i] === 1;
  }

  /** Whether the straight way between two places is open. */
  clear(x0: number, z0: number, x1: number, z1: number): boolean {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / (CELL * 0.6));
    for (let i = 1; i <= n; i++) if (!this.free(Math.floor((x0 + ((x1 - x0) * i) / n) / CELL), Math.floor((z0 + ((z1 - z0) * i) / n) / CELL))) return false;
    return true;
  }

  /** Work on the field toward (x, z), at most `budget` cells; starts over when the last one is done. */
  update(x: number, z: number, budget: number): void {
    if (!this.busy) this.start(x, z);
    if (this.spread(budget)) {
      const done = this.back;
      this.back = this.front;
      this.front = done;
      done.ready = true;
      this.busy = false;
    }
  }

  /** The whole field at once (a wave is about to be placed). */
  solve(x: number, z: number): void {
    this.busy = false;
    this.update(x, z, Infinity);
  }

  private start(x: number, z: number): void {
    const f = this.back;
    f.x0 = Math.floor(x / CELL) - N / 2;
    f.z0 = Math.floor(z / CELL) - N / 2;
    f.dist.fill(FAR);
    this.queued.fill(0);
    this.head = this.count = this.ring = this.found = 0;
    this.busy = true;
  }

  private push(i: number, d: number): void {
    const f = this.back;
    if (f.dist[i] === FAR) this.found++;
    f.dist[i] = d;
    if (this.queued[i]) return;
    this.queued[i] = 1;
    this.queue[(this.head + this.count++) % (N * N)] = i;
  }

  /** Seed the open cells on the square ring `r` cells from the middle. */
  private seed(r: number): void {
    const f = this.back, m = N / 2;
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b += Math.abs(a) === r || r === 0 ? 1 : 2 * r) {
      const x = m + a, z = m + b, i = z * N + x;
      if (x < 0 || z < 0 || x >= N || z >= N || f.dist[i] !== FAR || !this.free(f.x0 + x, f.z0 + z)) continue;
      this.push(i, r * 10);
    }
  }

  private spread(budget: number): boolean {
    const f = this.back, dist = f.dist;
    while (budget > 0) {
      if (this.count === 0) {
        if (this.found >= ENOUGH || this.ring >= N / 2) return true;
        this.seed(this.ring++);
        budget--;
        continue;
      }
      budget--;
      const i = this.queue[this.head];
      this.head = (this.head + 1) % (N * N);
      this.count--;
      this.queued[i] = 0;
      const x = i % N, z = (i - x) / N, cx = f.x0 + x, cz = f.z0 + z;
      const e = this.free(cx + 1, cz), w = this.free(cx - 1, cz), s = this.free(cx, cz + 1), n = this.free(cx, cz - 1);
      const base = dist[i] + (e && w && s && n ? 0 : 9); // keep off the walls where there is room
      for (let k = 0; k < 8; k++) {
        const u = x + DX[k], v = z + DZ[k];
        if (u < 0 || v < 0 || u >= N || v >= N) continue;
        const j = v * N + u, d = base + (k < 4 ? 10 : 14);
        if (d >= dist[j]) continue;
        if (k >= 4 && !((DX[k] > 0 ? e : w) && (DZ[k] > 0 ? s : n))) continue; // no cutting corners
        if (!this.free(f.x0 + u, f.z0 + v)) continue;
        this.push(j, d);
      }
    }
    return false;
  }

  private distAt(cx: number, cz: number): number {
    const f = this.front, x = cx - f.x0, z = cz - f.z0;
    return !f.ready || x < 0 || z < 0 || x >= N || z >= N ? FAR : f.dist[z * N + x];
  }

  /** Whether the field in use was spread from somewhere near (x, z). */
  fresh(x: number, z: number): boolean {
    const f = this.front;
    return f.ready && Math.hypot((f.x0 + N / 2) * CELL - x, (f.z0 + N / 2) * CELL - z) < 40;
  }

  /** Whether the target can be walked to from here. */
  reaches(x: number, z: number): boolean {
    return this.distAt(Math.floor(x / CELL), Math.floor(z / CELL)) < FAR;
  }

  /** How far the walk to the target is from here, about (m); past a million when there is no way. */
  walk(x: number, z: number): number { return this.distAt(Math.floor(x / CELL), Math.floor(z / CELL)) * (CELL / 10); }

  /** The next place to walk to from (x, z), two cells on; false when there is no way or this is the end of it. */
  next(x: number, z: number, out: { x: number; z: number }): boolean {
    let cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), moved = false;
    for (let hop = 0; hop < 2; hop++) {
      const here = this.distAt(cx, cz);
      let best = here, bx = cx, bz = cz;
      for (let k = 0; k < 8; k++) {
        const u = cx + DX[k], v = cz + DZ[k], d = this.distAt(u, v);
        if (d >= best) continue;
        if (k >= 4 && here < FAR && (this.distAt(u, cz) >= FAR || this.distAt(cx, v) >= FAR)) continue;
        best = d;
        bx = u;
        bz = v;
      }
      if (bx === cx && bz === cz) break;
      cx = bx;
      cz = bz;
      moved = true;
    }
    out.x = (cx + 0.5) * CELL;
    out.z = (cz + 0.5) * CELL;
    return moved;
  }
}
