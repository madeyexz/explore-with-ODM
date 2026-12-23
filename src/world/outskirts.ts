// The trees past the edge of the map, only to be looked at: on whatever is green there, as far as they still count.
import type { CityData } from '../types';
import { hash2 } from './facade';
import type { Spot } from './scatter';

const GAP = 15, REACH = 420, MOST = 2600; // m, m, trees

/** The height of the land at a point of the far grid's squares. */
export function farHeight(data: CityData, x: number, z: number): number {
  const { x0, z0, step, cols, rows, y } = data.far;
  const u = Math.min(cols - 1.001, Math.max(0, (x - x0) / step)), v = Math.min(rows - 1.001, Math.max(0, (z - z0) / step));
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * cols + i;
  return ((y[o] * (1 - a) + y[o + 1] * a) * (1 - b) + (y[o + cols] * (1 - a) + y[o + cols + 1] * a) * b) / 10;
}

export function outskirtTrees(data: CityData): Spot[] {
  const spots: { s: Spot; order: number }[] = [], [x0, z0, x1, z1] = data.bounds;
  const green = (x: number, z: number) => [data.rim, data.far].some((g) => {
    if (!g) return false;
    const mid = g === data.far ? 0.5 : 0, i = Math.floor((x - g.x0) / g.step + mid), j = Math.floor((z - g.z0) / g.step + mid);
    return i >= 0 && j >= 0 && i < g.cols && j < g.rows && g.kind[j * g.cols + i] === '2';
  });
  for (let x = x0 - REACH; x < x1 + REACH; x += GAP) for (let z = z0 - REACH; z < z1 + REACH; z += GAP) {
    const p = x + 11 * hash2(x, z), q = z + 11 * hash2(z, x), k = 1.1 + 0.5 * hash2(p, q);
    if (Math.max(x0 - p, p - x1, z0 - q, q - z1) < 6 || hash2(q, p) > 0.8 || !green(p, q)) continue;
    spots.push({ s: { x: p, y: farHeight(data, p, q), z: q, yaw: 6.28 * hash2(p * 3, q), sx: k, sy: k, sz: k }, order: hash2(p, q * 3) });
  }
  return spots.sort((a, b) => a.order - b.order).slice(0, MOST).map(({ s }) => s);
}
