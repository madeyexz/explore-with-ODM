// What a hollow lets go of: shockwaves that run along the ground and slow bursts of light. They live on without it.
import * as THREE from 'three';
import type { HollowHooks, Target } from '../types';
import type { Effects } from './effects';

export const BODY_MID = 0.9; // m above the player's feet
const BOLT = { speed: 27, touch: 2.3, blast: 4.6, life: 5 };

const probe = { x: 0, y: 0, z: 0 };
/** Whether nothing built stands between two points. */
export function sight(hooks: HollowHooks, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const n = Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / 3);
  for (let i = 1; i < n; i++) {
    const u = i / n;
    probe.x = ax + (bx - ax) * u; probe.y = ay + (by - ay) * u - 0.3; probe.z = az + (bz - az) * u;
    if (hooks.collider.blocked(probe, 0.3, 0.6)) return false;
  }
  return true;
}

export class Blows {
  private readonly waves = Array.from({ length: 12 }, () => ({ on: false, x: 0, y: 0, z: 0, r: 0, max: 0, speed: 0, damage: 0, done: false, puff: 0 }));
  private readonly bolts = Array.from({ length: 24 }, () => ({ on: false, p: new THREE.Vector3(), d: new THREE.Vector3(), age: 0, trail: 0, size: 1 }));
  constructor(private readonly hooks: HollowHooks, private readonly fx: Effects) {}

  /** A ring of force from (x, y, z), good for `max` metres. It passes under anyone more than 2 m up. */
  wave(x: number, y: number, z: number, max: number, speed: number, damage: number): void {
    const w = this.waves.find((v) => !v.on) ?? this.waves[0];
    Object.assign(w, { on: true, x, y, z, r: 0, max, speed, damage, done: false, puff: 0 });
  }

  bolt(p: THREE.Vector3, d: THREE.Vector3, size: number): void {
    const b = this.bolts.find((v) => !v.on) ?? this.bolts[0];
    b.on = true;
    b.p.copy(p);
    b.d.copy(d);
    b.age = b.trail = 0;
    b.size = size;
  }

  update(dt: number, target: Target): void {
    const { hooks, fx } = this, ground = hooks.collider.groundHeight(target.x, target.z, target.y);
    for (const w of this.waves) {
      if (!w.on) continue;
      const was = w.r;
      w.r += w.speed * dt;
      const k = 1 - w.r / w.max;
      if (k <= 0) { w.on = false; continue; }
      const dx = target.x - w.x, dz = target.z - w.z, d = Math.hypot(dx, dz);
      if (!w.done && d < w.r + 0.6 && d >= was - 0.9 && target.y - ground < 2 && Math.abs(ground - w.y) < 4) {
        w.done = true;
        if (!target.safe && sight(hooks, w.x, w.y + 1, w.z, target.x, target.y + 1, target.z)) hooks.hit((dx / (d || 1)) * 15, 13, (dz / (d || 1)) * 15, w.damage * (0.6 + 0.4 * k));
      }
      fx.ring(w.x, w.y, w.z, w.r, 1.5 * k + 0.2, 0.75 * k + 0.1, 0.3 * k);
      w.puff -= dt;
      if (w.puff <= 0) { w.puff = 0.06; fx.puffs(w.x, w.y, w.z, 7, w.r, 1.6 + 2 * k, w.speed * 0.25, 5 * k); }
    }
    const tx = target.x, ty = target.y + BODY_MID, tz = target.z;
    for (const b of this.bolts) {
      if (!b.on) continue;
      b.age += dt;
      const step = BOLT.speed * dt;
      // the nearest it comes to the player on this frame's way
      const u = Math.min(step, Math.max(0, (tx - b.p.x) * b.d.x + (ty - b.p.y) * b.d.y + (tz - b.p.z) * b.d.z));
      const near = Math.hypot(b.p.x + b.d.x * u - tx, b.p.y + b.d.y * u - ty, b.p.z + b.d.z * u - tz);
      const touch = !target.safe && near < BOLT.touch;
      b.p.addScaledVector(b.d, touch ? u : step);
      probe.x = b.p.x; probe.y = b.p.y - 0.4; probe.z = b.p.z;
      const floor = hooks.collider.groundHeight(b.p.x, b.p.z, b.p.y);
      if (touch || b.age > BOLT.life || b.p.y < floor + 0.4 || !hooks.collider.inside(b.p.x, b.p.z) || hooks.collider.blocked(probe, 0.4, 0.8)) {
        b.on = false;
        const dx = tx - b.p.x, dy = ty - b.p.y, dz = tz - b.p.z, d = Math.hypot(dx, dy, dz);
        if (!target.safe && d < BOLT.blast) hooks.hit(b.d.x * 12 + (dx / (d || 1)) * 6, 9, b.d.z * 12 + (dz / (d || 1)) * 6, 20 * (1 - 0.4 * (d / BOLT.blast)));
        hooks.sound('slam', b.p, 0.6);
        fx.flash(b.p.x, b.p.y, b.p.z, 11, 0.45, 1, 0.8, 0.6);
        fx.sparks(b.p.x, b.p.y, b.p.z, 26, 15, 0.7, 1, 0.7, 0.42);
        if (b.p.y < floor + 3) fx.puffs(b.p.x, floor, b.p.z, 8, 1.5, 2.4, 6);
        continue;
      }
      fx.ball(b.p, b.size * (0.85 + 0.15 * Math.sin(b.age * 30)));
      b.trail -= dt;
      if (b.trail <= 0) { b.trail = 0.05; fx.sparks(b.p.x, b.p.y, b.p.z, 1, 2.5, 1.1, 1, 0.62, 0.36); }
    }
  }

  clear(): void {
    for (const w of this.waves) w.on = false;
    for (const b of this.bolts) b.on = false;
  }
}
