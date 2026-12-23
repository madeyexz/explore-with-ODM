// The Hollows: giants that put themselves together from rooftop scrap. Break every amber core on one and it falls apart.
import * as THREE from 'three';
import type { GearBodies } from '../gear/gear';
import type { HollowHooks, Point3, Target } from '../types';
import { Blows } from './blows';
import { Effects, MOST } from './effects';
import { ASTRAY, DETOUR, Hollow, type Herd } from './hollow';
import { KINDS } from './kinds';
import { CELL, Streets } from './nav';
import { seeded } from './rng';
import { loadSurfaces, scrapMaterial } from './surface';

const NEAR = 90, FAR = 220; // m: where a wave comes up
const BACK = 185; // m: one brought back into the fight stands no further off than this
const CLOSE = 55; // m: and no nearer than this, where 90 m off there is no way to the player
const EYE = 1.6; // m: the player's
const SEARCH = 700; // street cells looked at each frame for the way to the target
const TIMES = 0.1; // s: a longer frame is played as this much

export function createHollows(scene: THREE.Scene, hooks: HollowHooks): {
  bodies: GearBodies;
  update(dt: number, target: Target): void;
  /** Puts `n` hollows on the open street round a place; returns how many found room. */
  spawnWave(n: number, around: Point3): number;
  cut(centre: THREE.Vector3, radius: number, speed: number): { cores: number; felled: number };
  /** The vector is the module's own and changes with the next call. */
  nearestCore(from: THREE.Vector3, max: number): THREE.Vector3 | null;
  /** The array and its entries are the module's own and change with the next call. */
  list(): { x: number; y: number; z: number; height: number; kind: string; cores: number; coresMax: number }[];
  clear(): void;
  dispose(): void;
} {
  const rng = seeded(0x5ca1ab1e);
  const kinds = KINDS();
  const surfaces = loadSurfaces(), material = scrapMaterial(surfaces);
  const fx = new Effects(scene, rng, scrapMaterial(surfaces));
  const blows = new Blows(hooks, fx);
  const streets = new Streets(hooks.collider, Math.max(...kinds.map((k) => k.tune.radius)), 20);
  const all: Hollow[] = [];
  const herd: Herd = { hooks, fx, blows, streets, rng, time: 0, nextStrike: 0, all, sun: null };
  const sun = new THREE.Vector3();
  let sunAt = 0;
  /** The scene's sun, if it has one: its light may come or go while the game loads. */
  function findSun(): void {
    const light = scene.children.find((c): c is THREE.DirectionalLight => (c as THREE.DirectionalLight).isDirectionalLight && c.visible);
    herd.sun = light ? sun.copy(light.position).sub(light.target.position).normalize() : null;
  }
  let turn = 0; // which kind comes next

  const o = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), near = new THREE.Vector3(), way = new THREE.Vector3(), out = new THREE.Vector3();

  /** How far along the ray it enters a ball, or Infinity: never when it starts inside. */
  function ball(cx: number, cy: number, cz: number, r: number, dir: THREE.Vector3): number {
    const x = o.x - cx, y = o.y - cy, z = o.z - cz, k = x * dir.x + y * dir.y + z * dir.z, c = x * x + y * y + z * z - r * r;
    if (c < 0 || k > 0) return Infinity;
    const h = k * k - c;
    return h < 0 ? Infinity : -k - Math.sqrt(h);
  }
  /** The same for a capsule from `a` to `b`. */
  function capsule(r: number, dir: THREE.Vector3): number {
    n.copy(b).sub(a);
    const len2 = n.lengthSq();
    if (len2 < 1e-9) return ball(a.x, a.y, a.z, r, dir);
    const ox = o.x - a.x, oy = o.y - a.y, oz = o.z - a.z;
    const nd = n.dot(dir), no = n.x * ox + n.y * oy + n.z * oz, od = ox * dir.x + oy * dir.y + oz * dir.z, oo = ox * ox + oy * oy + oz * oz;
    const u = Math.min(1, Math.max(0, no / len2)), dx = ox - n.x * u, dy = oy - n.y * u, dz = oz - n.z * u;
    if (dx * dx + dy * dy + dz * dz < r * r) return Infinity; // inside
    const A = len2 - nd * nd, B = len2 * od - no * nd, C = len2 * oo - no * no - r * r * len2, h = B * B - A * C;
    if (A > 1e-9 && h >= 0) {
      const t = (-B - Math.sqrt(h)) / A, y = no + t * nd;
      if (t >= 0 && y > 0 && y < len2) return t;
    }
    return Math.min(ball(a.x, a.y, a.z, r, dir), ball(b.x, b.y, b.z, r, dir));
  }

  /** Push a ball out of all limbs, one after the other, or with no `v` only measure: how deep it was in the worst. */
  function push(p: THREE.Vector3, r: number, v: THREE.Vector3 | null): number {
    let deep = 0;
    for (let i = 0; i < all.length; i++) {
      const h = all[i], s = h.solid;
      if (!h.living || p.distanceTo(h.middle) > h.around + r) continue;
      for (let k = 0; k < s.length; k += 7) {
        if (s[k + 6] <= 0) continue;
        a.set(s[k], s[k + 1], s[k + 2]);
        b.set(s[k + 3], s[k + 4], s[k + 5]).sub(a);
        const len2 = b.lengthSq(), u = len2 < 1e-9 ? 0 : Math.min(1, Math.max(0, n.copy(p).sub(a).dot(b) / len2));
        n.copy(p).sub(a).addScaledVector(b, -u);
        const room = r + s[k + 6], d = n.length();
        if (d >= room) continue;
        deep = Math.max(deep, room - d);
        if (!v) continue;
        if (d < 1e-6) n.set(0, 1, 0); else n.divideScalar(d);
        p.addScaledVector(n, room - d);
        v.addScaledVector(n, Math.max(0, -v.dot(n)));
      }
    }
    return deep;
  }

  const bodies: GearBodies = {
    ray(origin, dir, from, max, hit) {
      let best = Infinity, bone: THREE.Object3D | null = null;
      o.copy(origin).addScaledVector(dir, from);
      const reach = max - from;
      for (let i = 0; i < all.length; i++) {
        const h = all[i];
        if (!h.living || h.digging) continue;
        const x = h.middle.x - o.x, y = h.middle.y - o.y, z = h.middle.z - o.z, along = x * dir.x + y * dir.y + z * dir.z;
        if (along < -h.around || along - h.around > Math.min(best, reach) || x * x + y * y + z * z - along * along > h.around * h.around) continue;
        const s = h.solid;
        for (let k = 0; k < s.length; k += 7) {
          if (s[k + 6] <= 0) continue;
          a.set(s[k], s[k + 1], s[k + 2]);
          b.set(s[k + 3], s[k + 4], s[k + 5]);
          const t = capsule(s[k + 6], dir);
          if (t < best && t <= reach) { best = t; bone = h.bones[h.kind.solids[k / 7].bone]; }
        }
      }
      if (!bone) return Infinity;
      hit.bone = bone;
      bone.worldToLocal(hit.local.copy(o).addScaledVector(dir, best));
      return from + best;
    },
    block(p, r, v) {
      let deep = push(p, r, v);
      if (!deep) return false;
      for (let k = 0; k < 3 && deep > 0.01; k++) deep = push(p, r, v);
      if (deep <= 0.01) return true;
      // wedged between limbs that push it into one another: the shortest way out, level or straight up
      let best = Infinity;
      for (let i = 0; i < 9; i++) {
        if (i < 8) way.set(Math.sin(i * Math.PI / 4), 0, Math.cos(i * Math.PI / 4)); else way.set(0, 1, 0);
        o.copy(p);
        let far = 0;
        for (let k = 0; k < 60 && far < best && (deep = push(o, r, null)) > 0; k++) { o.addScaledVector(way, deep + 0.01); far += deep + 0.01; }
        if (deep > 0 || far >= best) continue;
        best = far;
        out.copy(way);
      }
      if (best === Infinity) return true;
      p.addScaledVector(out, best);
      v.addScaledVector(out, Math.max(0, -v.dot(out)));
      return true;
    },
    alive(bone) {
      const h = bone.userData.hollow as Hollow | undefined;
      return !!h && h.holds(bone.userData.index as number);
    },
  };

  // where the last search ended, and the way to go from there
  const spot = { x: 0, z: 0, yaw: 0 }, go = { x: 0, z: 0 };
  /** Try one street cell `from` to `far` metres from a place: true when it is open, can be walked from, and has room. */
  function look(x0: number, z0: number, from: number, far: number, space: number, but: Hollow | null): boolean {
    const angle = rng() * Math.PI * 2, d = from + 4 + (far - from - 8) * rng();
    const cx = Math.floor((x0 + Math.sin(angle) * d) / CELL), cz = Math.floor((z0 + Math.cos(angle) * d) / CELL);
    spot.x = (cx + 0.5) * CELL;
    spot.z = (cz + 0.5) * CELL;
    if (!streets.free(cx, cz) || !streets.reaches(spot.x, spot.z)) return false;
    for (let i = 0; i < all.length; i++) if (all[i] !== but && Math.hypot(all[i].x - spot.x, all[i].z - spot.z) < space) return false;
    // facing the way it will go
    spot.yaw = streets.next(spot.x, spot.z, go) ? Math.atan2(go.x - spot.x, go.z - spot.z) : angle + Math.PI;
    return true;
  }

  /** Bring back whoever was left behind, one look at a time: unseen at both ends if that can be, else down through the
   *  street and up again. */
  let looked = 0, next = 0;
  function gather(t: Target): void {
    if (herd.time < looked || !all.length || !streets.fresh(t.x, t.z)) return;
    looked = herd.time + 0.05;
    let h: Hollow | null = null;
    for (let i = 0; i < all.length && !h; i++) {
      const c = all[++next % all.length];
      if (c.living && (c.buried || (c.astray >= ASTRAY && !c.digging))) h = c;
    }
    if (!h) return;
    const y = t.y + EYE;
    if (!h.buried && Math.hypot(h.x - t.x, h.z - t.z) < 900 && h.seenFrom(t.x, y, t.z)) {
      if (h.astray > ASTRAY + 3) h.sink(); // in plain view it gets a little longer to walk
      return;
    }
    for (let tries = 0; tries < 12; tries++) {
      // where the streets are cut up there may be none with a short walk: then nearer by, and then with a long one
      if (!look(t.x, t.z, h.searched < 60 ? NEAR : CLOSE, BACK, 22, h)) { h.searched += 0.2; continue; }
      if (streets.walk(spot.x, spot.z) > DETOUR * 0.8 && ++h.searched < 120) continue;
      const seen = h.shows(spot.x, hooks.collider.groundHeight(spot.x, spot.z), spot.z, t.x, y, t.z);
      if (seen && (h.searched += 5) < 60) return; // one long look a time
      h.moveTo(spot.x, spot.z, spot.yaw, seen);
      return;
    }
  }

  const listed: ReturnType<ReturnType<typeof createHollows>['list']> = [], rows: typeof listed = [];

  function remove(i: number): void {
    all[i].dispose();
    all.splice(i, 1);
  }

  return {
    bodies,
    update(dt, target) {
      if (!(dt > 0)) return;
      dt = Math.min(dt, TIMES);
      herd.time += dt;
      if (herd.time >= sunAt) { sunAt = herd.time + 1; findSun(); }
      if (all.length) streets.update(target.x, target.z, SEARCH);
      for (let i = all.length - 1; i >= 0; i--) {
        all[i].update(dt, target);
        if (all[i].gone) remove(i);
      }
      gather(target);
      blows.update(dt, target);
      fx.update(dt);
    },
    spawnWave(count, around) {
      streets.solve(around.x, around.z);
      findSun();
      let placed = 0;
      for (let tries = 0; tries < 900 && placed < count && all.length < MOST; tries++) {
        if (!look(around.x, around.z, NEAR, FAR, tries < 500 ? 26 : 15, null)) continue;
        const h = new Hollow(herd, kinds[turn % kinds.length], material, spot.x, spot.z, spot.yaw);
        scene.add(h.mesh);
        all.push(h);
        turn++;
        placed++;
      }
      return placed;
    },
    cut(centre, radius, speed) {
      // a core breaks at the first touch, so no swing can count one twice
      const got = { cores: 0, felled: 0 };
      for (let i = 0; i < all.length; i++) {
        const h = all[i];
        if (!h.living || centre.distanceTo(h.middle) > h.around + radius + 3) continue;
        for (let k = 0; k < h.cores.length && h.living; k++) {
          const c = h.cores[k];
          if (!c.alive || c.p.distanceTo(centre) > radius + c.r) continue;
          got.cores++;
          if (h.shatter(k, speed)) got.felled++;
        }
      }
      return got;
    },
    nearestCore(from, max) {
      let best = max, found = false;
      for (let i = 0; i < all.length; i++) {
        if (!all[i].living) continue;
        for (let k = 0; k < all[i].cores.length; k++) {
          const c = all[i].cores[k], d = c.alive ? c.p.distanceTo(from) : Infinity;
          if (d <= best) { best = d; near.copy(c.p); found = true; }
        }
      }
      return found ? near : null;
    },
    list() {
      let k = 0;
      for (let i = 0; i < all.length; i++) {
        const h = all[i];
        if (!h.living) continue;
        const row = rows[k] ??= { x: 0, y: 0, z: 0, height: 0, kind: '', cores: 0, coresMax: 0 };
        row.x = h.x; row.y = h.y; row.z = h.z; row.height = h.height; row.kind = h.kind.name; row.cores = h.left; row.coresMax = h.cores.length;
        listed[k++] = row;
      }
      listed.length = k;
      return listed;
    },
    clear() {
      while (all.length) remove(all.length - 1);
      blows.clear();
      fx.clear();
    },
    dispose() {
      while (all.length) remove(all.length - 1);
      fx.dispose();
      material.dispose();
      surfaces.dispose();
      for (const k of kinds) k.geometry.dispose();
    },
  };
}
