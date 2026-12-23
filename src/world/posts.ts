// What stands in the street and stops a body: trunks, lamp posts, signals and parked cars, as upright round posts.
import type { Obstacles } from '../types';
import type { StreetSpots } from './street';

const CELL = 8; // m, wider than any post and body together

export function createPosts(spots: StreetSpots): Obstacles {
  const posts: number[] = []; // x, z, radius, foot, top
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number) => cx * 65536 + cz;
  const add = (x: number, z: number, r: number, foot: number, height: number) => {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL)), list = cells.get(k);
    if (list) list.push(posts.length); else cells.set(k, [posts.length]);
    posts.push(x, z, r, foot, foot + height);
  };
  for (const s of spots.trees) add(s.x, s.z, 0.25 * (s.sx ?? 1), s.y, 3);
  for (const s of [...spots.lamps, ...spots.signals]) add(s.x, s.z, 0.12, s.y, 6);
  for (const [kind, list] of Object.entries(spots.cars)) for (const s of list) {
    const reach = kind === 'van' ? 1.85 : 1.4;
    for (const along of [-reach, 0, reach]) add(s.x + Math.sin(s.yaw) * along, s.z + Math.cos(s.yaw) * along, 0.95, s.y, kind === 'van' ? 2 : 1.35);
  }
  return {
    resolveTrees(pos, r, y) {
      let moved = false;
      const cx = Math.floor(pos.x / CELL), cz = Math.floor(pos.z / CELL);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
        const list = cells.get(key(i, j));
        if (!list) continue;
        for (const k of list) {
          if (y >= posts[k + 4] || y < posts[k + 3] - 2) continue;
          const dx = pos.x - posts[k], dz = pos.z - posts[k + 1], d = Math.hypot(dx, dz), reach = posts[k + 2] + r;
          if (d >= reach) continue;
          pos.x = posts[k] + (d > 1e-6 ? dx / d : 1) * reach;
          pos.z = posts[k + 1] + (d > 1e-6 ? dz / d : 0) * reach;
          moved = true;
        }
      }
      return moved;
    },
  };
}
