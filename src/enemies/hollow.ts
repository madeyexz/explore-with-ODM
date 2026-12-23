// One hollow: it walks the streets on planted feet, winds up and strikes, loses the use of what its broken cores held,
// and falls apart when the last one goes. Its bones stand side by side in the world frame, each placed anew every frame.
import * as THREE from 'three';
import type { HollowHooks, Target } from '../types';
import { BODY_MID, sight, type Blows } from './blows';
import { spin, type Effects } from './effects';
import { armBone, BODY, HEAD, NECK, thigh, TORSO, type Kind, type Solid } from './kinds';
import type { V3 } from './kit';
import type { Streets } from './nav';
import type { Rng } from './rng';

export interface Herd { hooks: HollowHooks; fx: Effects; blows: Blows; streets: Streets; rng: Rng; time: number; nextStrike: number; all: Hollow[]; sun: THREE.Vector3 | null } // `sun`: the way to it

type Attack = 'none' | 'kick' | 'stamp' | 'swing' | 'slam' | 'heave' | 'burst';
/** s: the wind-up, how much of it still follows the target (then the aim is fixed), the blow, and the way back. */
const BLOW: Record<Attack, { wind: number; aim: number; strike: number; after: number }> = {
  none: { wind: 1, aim: 0, strike: 1, after: 1 },
  kick: { wind: 0.95, aim: 0.35, strike: 0.32, after: 0.55 },
  stamp: { wind: 1.05, aim: 0.4, strike: 0.17, after: 0.65 },
  swing: { wind: 0.95, aim: 0.35, strike: 0.5, after: 0.6 },
  slam: { wind: 1.1, aim: 0.45, strike: 0.2, after: 0.8 },
  heave: { wind: 1.15, aim: 0.5, strike: 0.24, after: 0.9 },
  burst: { wind: 1.5, aim: 1.05, strike: 0.5, after: 0.7 },
};
const GONE = { fade: 3.9, end: 5.2 }; // s after the fall
const SCRAP = { fade: 3, end: 4 }; // s after a piece dropped
export const ASTRAY = 5; // s out of the fight before it is brought back
const DIG = 1.3; // s to go down through the street, or to come up
export const DETOUR = 300; // m: a longer walk than this is out of the fight too
const LOOK = [0.08, 0.28, 0.5, 0.75, 0.97]; // parts of its height looked at, to tell whether it is seen

interface Leg {
  at: THREE.Vector3; from: THREE.Vector3; to: THREE.Vector3; // the sole
  t: number; time: number; // s into a step and how long it takes; planted when t < 0
  held: boolean; // an attack has it
  slack: boolean;
  yaw: number;
}
interface Loose { on: boolean; age: number; v: THREE.Vector3; w: THREE.Vector3; mid: THREE.Vector3; at: THREE.Vector3 } // `mid`: its middle in its own frame; `at`: in the world
interface Hang { v: THREE.Vector3; tip: THREE.Vector3; set: boolean }
export interface Core { alive: boolean; p: THREE.Vector3; r: number }

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const put = (v: THREE.Vector3, p: V3) => v.set(p[0], p[1], p[2]);
const ease = (t: number) => t * t * (3 - 2 * t);
const toward = (v: number, to: number, rate: number, dt: number) => v + (to - v) * (1 - Math.exp(-rate * dt));

// scratch
const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), E = new THREE.Vector3(), H = new THREE.Vector3();
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), R = new THREE.Euler();
const spot = { x: 0, y: 0, z: 0 }, way = { x: 0, z: 0 };

/** The turn that lays -y along `dir` (unit) with +z as near `hint` as it can be. */
function lay(q: THREE.Quaternion, dir: THREE.Vector3, hint: THREE.Vector3): void {
  Y.copy(dir).negate();
  Z.copy(hint).addScaledVector(Y, -hint.dot(Y));
  if (Z.lengthSq() < 1e-8) { Z.set(Y.y, -Y.x, 0); if (Z.lengthSq() < 1e-8) Z.set(0, 0, 1).addScaledVector(Y, -Y.z); }
  Z.normalize();
  X.crossVectors(Y, Z);
  q.setFromRotationMatrix(M.makeBasis(X, Y, Z));
}

export class Hollow {
  readonly mesh: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[] = [];
  private readonly day = new THREE.Bone(); // brings its daylight to the shader
  private readonly sunny = [1, 1, 1]; private sky = 1; // what it found last: the sun at foot, middle and head, and the sky
  private dayAt = 0;
  readonly cores: Core[];
  readonly scale: number;
  readonly height: number;
  /** The solids in the world: ax ay az bx by bz r for each, and a ball round them all. */
  readonly solid: Float64Array;
  readonly middle = new THREE.Vector3();
  around = 0;
  living = true;
  gone = false;
  astray = 0; // s it has been out of the fight: too far off, or getting nowhere
  searched = 0; // places looked at to bring it back to
  left: number;
  x: number; z: number; yaw: number;
  attack: Attack = 'none';
  clock = 0; // s into the attack
  private ground: number;
  private speed = 0;
  private vx = 0; private vz = 0; // m/s it really moves
  private yawRate = 0;
  private bodyY: number;
  private shiftX = 0;
  private shiftZ = 0;
  private pitch = 0;
  private roll = 0;
  private wobble = 0; private wobbleV = 0; private wobble2 = 0; private wobble2V = 0;
  private dip = 0; private dipV = 0; // m the frame hangs below where it rides, and how fast
  private stagger = 0;
  private cooldown: number;
  private stuck = 0;
  private ghost = 0;
  private tried = 0; private triedX = 0; private triedZ = 0; // s it has wanted to walk, and from where
  private jammed = false; // and got nowhere
  private patience = DETOUR; // m of walking it puts up with: more where nothing nearer was to be had
  private under = 0; // 0 on the street .. 1 all the way down under it
  private dig = 0; // -1 going down, 1 coming up
  private sees = false;
  private look = 0;
  private lookYaw: number;
  private lookPitch = 0;
  private open = 0.4; // the lamp's shutters
  private heat = 0;
  private fallen = 0;
  private striking = 0; // 0..1 into the blow last frame
  private landed = false;
  private hitDone = false;
  private leg = 0; // the one that strikes
  private shots = 0;
  private swingR = 0; private swingH = 0; private swingYaw = 0; private twist = 0;
  private readonly aim = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3(0, 0, 1);
  private readonly start = new THREE.Vector3();
  private readonly hand = new THREE.Vector3(); // from the ground under the body, turned with it, at scale 1
  private readonly lampAt = new THREE.Vector3();
  private readonly lampTurn = new THREE.Quaternion();
  private readonly legs: Leg[];
  private readonly loose: Loose[] = [];
  private readonly hangs: Hang[];
  private readonly phase: number;
  private readonly shape: (Solid | undefined)[]; // each bone's first solid
  private readonly lost = { arm: false, neck: false, back: false, hip: false };

  constructor(private readonly herd: Herd, readonly kind: Kind, material: THREE.Material, x: number, z: number, yaw: number) {
    const { rng, hooks } = herd;
    this.scale = kind.scale[0] + (kind.scale[1] - kind.scale[0]) * rng();
    this.height = kind.height * this.scale;
    this.x = x; this.z = z; this.yaw = this.lookYaw = yaw;
    this.ground = hooks.collider.groundHeight(x, z);
    this.bodyY = this.ground + kind.rest * this.scale;
    this.phase = rng() * 20;
    this.cooldown = 1.2 + rng() * 1.5;
    for (let i = 0; i < kind.bones; i++) {
      const b = new THREE.Bone();
      b.scale.setScalar(this.scale);
      b.userData.hollow = this;
      b.userData.index = i;
      this.bones.push(b);
      this.loose.push({ on: false, age: 0, v: new THREE.Vector3(), w: new THREE.Vector3(), mid: new THREE.Vector3(), at: new THREE.Vector3() });
    }
    this.mesh = new THREE.SkinnedMesh(kind.geometry, material);
    this.mesh.name = `hollow-${kind.name}`;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    // only the big pieces throw shadows: the small ones come after them in the geometry
    this.mesh.onBeforeShadow = (_r, _o, _c, _s, geometry) => geometry.setDrawRange(0, geometry.userData.shadow as number);
    this.mesh.onAfterShadow = (_r, _o, _c, _s, geometry) => geometry.setDrawRange(0, Infinity);
    this.day.matrixAutoUpdate = false;
    this.mesh.add(...this.bones, this.day);
    const every = [...this.bones, this.day];
    this.mesh.bind(new THREE.Skeleton(every, every.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), this.height);
    this.shape = this.bones.map((_, i) => kind.solids.find((c) => c.bone === i));
    this.solid = new Float64Array(kind.solids.length * 7);
    this.cores = kind.cores.map((c) => ({ alive: true, p: new THREE.Vector3(), r: c.r * this.scale }));
    this.left = this.cores.length;
    this.hangs = kind.extras.map(() => ({ v: new THREE.Vector3(), tip: new THREE.Vector3(), set: false }));
    this.legs = kind.legs.map((l) => {
      const at = this.turned(l.home, A).clone();
      at.y = hooks.collider.groundHeight(at.x, at.z);
      return { at, from: at.clone(), to: at.clone(), t: -1, time: 1, held: false, slack: false, yaw };
    });
    if (kind.arm) put(this.hand, kind.arm.rest);
    this.pose(0);
    this.place();
    this.daylight(0);
  }

  get feet(): readonly Leg[] { return this.legs; }
  get y(): number { return this.ground; }
  holds(bone: number): boolean { return this.living && !this.loose[bone].on && this.dig === 0; }
  get digging(): boolean { return this.dig !== 0; }
  get buried(): boolean { return this.under >= 1; }

  /** Whether any part of it can be seen from (x, y, z). */
  seenFrom(x: number, y: number, z: number): boolean { return this.shows(this.x, this.ground, this.z, x, y, z); }
  /** The same if it stood at (px, py, pz). */
  shows(px: number, py: number, pz: number, x: number, y: number, z: number): boolean {
    const away = Math.hypot(px - x, pz - z) || 1, wide = (this.kind.tune.radius * 0.9) / away, sx = (pz - z) * wide, sz = (x - px) * wide;
    for (const up of LOOK) for (let side = -1; side <= 1; side++)
      if (sight(this.herd.hooks, x, y, z, px + sx * side, py + this.height * up, pz + sz * side)) return true;
    return false;
  }

  /** Go down through the street in a burst of dust: too far behind to walk back, and in plain view. */
  sink(): void {
    this.dig = -1;
    this.burst();
  }

  /** Stand somewhere else, all its broken cores still broken. `openly`: it is seen there, so it climbs out of the street. */
  moveTo(x: number, z: number, yaw: number, openly: boolean): void {
    const { hooks } = this.herd, dx = x - this.x, dz = z - this.z, was = this.ground;
    this.x = x; this.z = z;
    this.yaw = this.lookYaw = yaw;
    this.ground = hooks.collider.groundHeight(x, z);
    this.bodyY = this.ground + this.kind.rest * this.scale;
    this.dip = this.dipV = 0;
    this.speed = this.vx = this.vz = this.yawRate = this.shiftX = this.shiftZ = 0;
    this.astray = this.tried = this.stuck = this.ghost = 0;
    this.jammed = false;
    this.searched = 0;
    this.patience = Math.max(DETOUR, this.herd.streets.walk(x, z) * 1.25);
    this.cooldown = Math.max(this.cooldown, 1.5);
    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i];
      this.turned(this.kind.legs[i].home, l.at);
      l.at.y = hooks.collider.groundHeight(l.at.x, l.at.z);
      l.from.copy(l.at); l.to.copy(l.at);
      l.t = -1; l.held = false; l.yaw = yaw;
    }
    for (const h of this.hangs) h.set = false;
    for (const l of this.loose) if (l.on) { l.at.x += dx; l.at.y += this.ground - was; l.at.z += dz; l.age = 99; }
    this.under = openly ? 1 : 0;
    this.dig = openly ? 1 : 0;
    if (openly) this.burst();
    this.pose(0);
    this.lower(0);
    this.place();
  }

  private burst(): void {
    const { fx, hooks } = this.herd, r = this.kind.tune.radius;
    hooks.sound('slam', this.middle, this.height / 45);
    fx.puffs(this.x, this.ground, this.z, 34, r * 0.9, 5, 9, 7);
    fx.scrap(A.set(this.x, this.ground + 1, this.z), 10, 11, 0.9, this.ground);
  }

  /** Under the street and up again: every bone that much lower. */
  private lower(dt: number): void {
    if (this.dig === 0) return;
    const was = this.under;
    this.under = clamp(was - (this.dig * dt) / DIG, 0, 1);
    if (dt > 0 && this.herd.rng() < dt * 14) this.herd.fx.puffs(this.x, this.ground, this.z, 5, this.kind.tune.radius, 3.5, 5, 5);
    const down = ease(this.under) * this.height * 1.08;
    for (let i = 0; i < this.bones.length; i++) if (!this.loose[i].on) this.bones[i].position.y -= down;
    if (this.dig === 1 && this.under === 0) this.dig = 0;
  }

  /** A place given at scale 1 from the ground under the body, in the world (its height above `ground`). */
  private turned(p: V3, out: THREE.Vector3): THREE.Vector3 {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), k = this.scale;
    return out.set(this.x + (p[0] * c + p[2] * s) * k, this.ground + p[1] * k, this.z + (p[2] * c - p[0] * s) * k);
  }

  update(dt: number, target: Target): void {
    this.daylight(dt);
    if (!this.living) { this.fall(dt); return; }
    this.cooldown -= dt;
    this.stagger -= dt;
    if (this.dig === 0) {
      this.think(dt, target);
      this.walk(dt, target);
      if (this.attack !== 'none') this.strike(dt, target);
      this.step(dt);
    }
    this.sway(dt);
    this.pose(dt);
    this.lower(dt);
    for (let i = 0; i < this.loose.length; i++) if (this.loose[i].on) this.tumble(i, dt, SCRAP.fade, SCRAP.end);
    this.place();
    this.shine(target, dt);
  }

  /** How much sun and sky reach it past the buildings, for where the shadow map does not: looked up now and then. */
  private daylight(dt: number): void {
    const { hooks: { collider }, sun } = this.herd, m = this.day.matrix.elements;
    this.dayAt -= dt;
    if (this.dayAt <= 0) {
      this.dayAt = 0.4 + this.herd.rng() * 0.1;
      const open = (up: number, dx: number, dy: number, dz: number, far: number) => {
        for (let d = 4; d < far; d += 5) {
          spot.x = this.x + dx * d; spot.y = this.ground + up + dy * d; spot.z = this.z + dz * d;
          if (!collider.inside(spot.x, spot.z)) return 1;
          if (collider.blocked(spot, 0.4, 0.6)) return 0;
        }
        return 1;
      };
      if (sun) for (let i = 0; i < 3; i++) this.sunny[i] = open(1.5 + this.height * 0.47 * i, sun.x, sun.y, sun.z, 420);
      let sky = 0;
      if (sun) for (let i = 0; i < 6; i++) sky += open(4, Math.cos(i * 1.047) * 0.77, 0.64, Math.sin(i * 1.047) * 0.77, 70);
      this.sky = sun ? 0.45 + (0.55 * sky) / 6 : 1;
    }
    const k = dt ? 1 - Math.exp(-3 * dt) : 1;
    for (let i = 0; i < 3; i++) m[i] += (this.sunny[i] - m[i]) * k;
    m[4] = this.ground; m[5] = 1 / this.height;
    m[6] += (this.sky - m[6]) * k;
  }

  // ---- what it wants

  private think(dt: number, t: Target): void {
    this.look -= dt;
    if (this.look <= 0) {
      this.look = 0.25;
      this.sees = Math.hypot(t.x - this.x, t.z - this.z) < 110 && sight(this.herd.hooks, this.lampAt.x, this.lampAt.y, this.lampAt.z, t.x, t.y + BODY_MID, t.z);
    }
    if (this.attack !== 'none' || this.stagger > 0 || this.cooldown > 0 || t.safe || this.herd.time < this.herd.nextStrike) return;
    const a = this.choose(t);
    if (a === 'none') return;
    this.attack = a;
    this.clock = this.striking = 0;
    this.landed = this.hitDone = false;
    this.shots = 0;
    this.herd.nextStrike = this.herd.time + 0.45;
    if (a === 'kick' || a === 'stamp') {
      // the leg nearer the target, unless it hangs slack
      const side = (t.x - this.x) * Math.cos(this.yaw) - (t.z - this.z) * Math.sin(this.yaw);
      this.leg = side < 0 ? 0 : 1;
      if (this.legs[this.leg].slack) this.leg = 1 - this.leg;
      this.hold(this.leg);
    } else if (a === 'heave') { this.hold(0); this.hold(1); }
    this.start.copy(this.legs[this.leg].at);
  }

  private hold(leg: number): void {
    const l = this.legs[leg];
    l.held = true;
    l.t = -1;
    l.from.copy(l.at);
  }

  private choose(t: Target): Attack {
    const s = this.scale, dx = t.x - this.x, dz = t.z - this.z, d = Math.hypot(dx, dz), up = t.y - this.ground;
    const off = Math.abs(wrap(Math.atan2(dx, dz) - this.yaw));
    if (this.kind.name === 'lantern') return this.sees && d < 95 && d > 9 && off < 0.5 ? 'burst' : 'none';
    if (this.kind.name === 'strider') {
      if (up < 3 && d < 9 * s && (d < 4.5 * s || this.herd.rng() < 0.5)) return 'stamp';
      if (off > 0.6 || d < 2 * s) return 'none';
      A.set(t.x, t.y + BODY_MID, t.z);
      return this.inReach(A, B).distanceTo(A) < 1.3 * s ? 'kick' : 'none';
    }
    const low = up < 2.5;
    if (this.lost.arm) return low && d < 21 * s ? 'heave' : 'none';
    const swing = d > 4 * s && d < 14 * s && up < 15 * s && off < 0.7;
    if (low && d < 22 * s && off < 0.8 && (!swing || this.herd.rng() < 0.45)) return 'slam';
    return swing ? 'swing' : 'none';
  }

  /** The nearest point to `p` that the striking foot can get to, from the hips as they stand. */
  private inReach(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const l = this.kind.legs[0], reach = (l.l1 + l.l2) * 0.97 * this.scale;
    out.copy(p);
    out.x -= this.x; out.y -= this.bodyY; out.z -= this.z;
    if (out.lengthSq() > reach * reach) out.setLength(reach);
    out.x += this.x; out.y += this.bodyY; out.z += this.z;
    return out;
  }

  // ---- walking

  private walk(dt: number, t: Target): void {
    const { streets, hooks, all } = this.herd, k = this.kind.tune, s = this.scale;
    const dx = t.x - this.x, dz = t.z - this.z, d = Math.hypot(dx, dz);
    let want = 0, yaw = Math.atan2(dx, dz), turn = k.turn;
    if (this.lost.hip) turn *= 0.6;
    if (this.attack !== 'none') {
      if (this.clock > BLOW[this.attack].aim) turn = 0; else turn *= 1.5;
    } else if (this.stagger > 0) turn = 0;
    else {
      const stop = t.safe ? Math.max(k.stop, 40) : k.stop * (k.stop > 20 ? 1 : s);
      const ranged = this.kind.name === 'lantern';
      if (ranged && this.sees && d < 18) want = -0.55;
      else if (d > stop || (ranged && !this.sees && d > 14)) {
        want = 1;
        if (!streets.clear(this.x, this.z, t.x, t.z)) {
          if (streets.next(this.x, this.z, way)) yaw = Math.atan2(way.x - this.x, way.z - this.z);
          else if (streets.reaches(this.x, this.z)) want = 0; // as near as the street goes
        }
      }
    }
    let slow = 1;
    for (const l of this.legs) if (l.slack) slow *= 0.66;
    if (this.lost.hip) slow *= 0.85;
    if (this.lost.back) slow *= 0.88;
    const off = wrap(yaw - this.yaw), rate = clamp(off * 2.5, -turn, turn);
    this.yawRate = toward(this.yawRate, rate, 6, dt);
    if (turn === 0) this.yawRate = 0;
    this.yaw = wrap(this.yaw + this.yawRate * dt);
    if (want > 0) want *= clamp((Math.cos(off) - 0.35) / 0.55, 0, 1);
    this.speed = toward(this.speed, want * k.speed * s * slow, this.attack !== 'none' || this.stagger > 0 ? 5 : 1.8, dt);

    let mx = Math.sin(this.yaw) * this.speed * dt, mz = Math.cos(this.yaw) * this.speed * dt;
    for (let i = 0; i < all.length; i++) {
      const o = all[i];
      if (o === this || !o.living) continue;
      const ox = this.x - o.x, oz = this.z - o.z, gap = Math.hypot(ox, oz), room = k.radius + o.kind.tune.radius + 2;
      if (gap >= room || gap < 1e-3) continue;
      const push = ((room - gap) / room) * 7 * dt;
      mx += (ox / gap) * push; mz += (oz / gap) * push;
    }
    const wasX = this.x, wasZ = this.z;
    if (this.ghost > 0) {
      // wedged against a corner: straight to the middle of the nearest open cell
      this.ghost -= dt;
      if (!streets.next(this.x, this.z, way)) this.ghost = 0;
      const gx = way.x - this.x, gz = way.z - this.z, g = Math.hypot(gx, gz) || 1, go = Math.min(g, k.speed * 0.5 * dt);
      this.x += (gx / g) * go; this.z += (gz / g) * go;
    } else if (mx || mz) {
      if (this.fits(this.x + mx, this.z + mz)) { this.x += mx; this.z += mz; }
      else if (this.fits(this.x + mx, this.z)) this.x += mx;
      else if (this.fits(this.x, this.z + mz)) this.z += mz;
    }
    const moved = Math.hypot(this.x - wasX, this.z - wasZ);
    this.vx = toward(this.vx, (this.x - wasX) / dt, 9, dt);
    this.vz = toward(this.vz, (this.z - wasZ) / dt, 9, dt);
    this.wander(dt, d, want, t);
    this.stuck = want > 0.5 && this.attack === 'none' && moved < Math.abs(this.speed) * dt * 0.3 ? this.stuck + dt : 0;
    if (this.stuck > 0.8) { this.stuck = 0; this.ghost = 1.6; }
    if (moved < 1e-6 && this.stuck > 0) this.speed = Math.min(this.speed, k.speed * 0.4);
    this.ground = toward(this.ground, hooks.collider.groundHeight(this.x, this.z), 6, dt);
  }

  /** Count how long it has been of no use: too far off, off the map of ways, or walking without getting anywhere. */
  private wander(dt: number, d: number, want: number, t: Target): void {
    const { streets } = this.herd;
    if (this.attack !== 'none' || (this.sees && !t.safe)) { this.astray = this.tried = 0; this.jammed = false; return; }
    if (want > 0) this.tried += dt; else this.tried = 0;
    if (this.tried === dt || this.tried > 5) {
      const got = Math.hypot(this.x - this.triedX, this.z - this.triedZ);
      if (this.tried > 5) this.jammed = got < 5;
      this.tried = 0.001;
      this.triedX = this.x; this.triedZ = this.z;
    }
    const lost = this.jammed || d > 200 || (d > 45 && streets.fresh(t.x, t.z) && streets.walk(this.x, this.z) > this.patience) || (want === 0 && d > 70);
    this.astray = lost ? this.astray + dt : 0;
  }

  private fits(x: number, z: number): boolean {
    const { collider } = this.herd.hooks;
    spot.x = x; spot.y = this.ground; spot.z = z;
    return collider.inside(x, z) && !collider.water(x, z) && !collider.blocked(spot, this.kind.tune.radius, Math.min(this.height, this.herd.streets.height));
  }

  /** Plant the feet: one leg, or a diagonal pair of four, steps at a time, when its foot is left too far from where it belongs. */
  private step(dt: number): void {
    const { hooks, fx } = this.herd, k = this.kind.tune, s = this.scale, four = this.legs.length === 4;
    const pace = Math.hypot(this.vx, this.vz), run = pace / (k.speed * s);
    const time = clamp((k.stride * s * 0.85 * clamp(run, 0.3, 1)) / Math.max(0.1, pace), 0.34, k.swing);
    const half = k.stride * s * 0.5 * clamp(run, 0.3, 1);
    let stepping = -1, held = false;
    for (let i = 0; i < this.legs.length; i++) { if (this.legs[i].t >= 0) stepping = i; if (this.legs[i].held) held = true; }
    let worst = 1, pick = -1;
    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i];
      if (l.held) continue;
      if (l.t < 0) {
        const home = this.turned(this.kind.legs[i].home, A);
        const err = Math.hypot(l.at.x - home.x, l.at.z - home.z) / (run < 0.08 ? half * 0.55 : half);
        // torn too far out of place, it does not wait for the others
        if (err > worst && (err > 1.9 || (stepping < 0 && !(held && !four)))) { worst = err; pick = i; }
        continue;
      }
      l.t += dt;
      const u = Math.min(1, l.t / l.time);
      if (u < 0.7) {
        // where it belongs when it lands, and half a stride on
        const ahead = l.time - l.t, turn = this.yaw;
        this.yaw += this.yawRate * ahead;
        const goal = this.turned(this.kind.legs[i].home, A);
        this.yaw = turn;
        const lead = ahead + (run < 0.08 ? 0 : (half * 0.9) / pace), lx = this.vx * lead, lz = this.vz * lead;
        goal.x += lx; goal.z += lz;
        spot.x = goal.x; spot.z = goal.z; spot.y = this.ground;
        if (hooks.collider.blocked(spot, 0.8 * s, 2)) { goal.x += (this.x + lx - goal.x) * 0.6; goal.z += (this.z + lz - goal.z) * 0.6; }
        const ease2 = 1 - Math.exp(-12 * dt);
        l.to.x += (goal.x - l.to.x) * ease2; l.to.z += (goal.z - l.to.z) * ease2;
        l.to.y = hooks.collider.groundHeight(l.to.x, l.to.z);
      }
      const e = ease(u), lift = Math.sin(Math.PI * Math.pow(u, 0.85)) * k.lift * s * (l.slack ? 0.22 : 1) * (0.5 + 0.5 * clamp(run * 1.5, 0, 1));
      l.at.lerpVectors(l.from, l.to, e);
      l.at.y += lift;
      l.yaw = this.yaw;
      if (u >= 1) {
        l.t = -1;
        l.at.copy(l.to);
        hooks.sound('step', l.at, this.height / 45);
        fx.thump(l.at.x, l.at.y, l.at.z, (four ? 1.5 : 2.4) * s);
        // the weight comes down on it: the frame drops, rocks over to that side and settles
        const side = Math.sign(this.kind.legs[i].hip[0]), force = clamp(run + 0.25, 0, 1.1) * (four ? 0.55 : 1);
        this.dipV -= 2.5 * s * force;
        this.wobble2V -= side * 0.24 * force;
        this.wobbleV += 0.2 * force;
      }
    }
    if (pick < 0) return;
    this.lift(pick, time * (this.legs[pick].slack ? 1.35 : 1));
    const pair = this.legs[3 - pick]; // of four, the leg across goes with it
    if (four && !pair.held && pair.t < 0) this.lift(3 - pick, time * (pair.slack ? 1.35 : 1));
  }

  private lift(i: number, time: number): void {
    const l = this.legs[i];
    l.held = false;
    l.from.copy(l.at);
    l.to.copy(l.at);
    l.to.x = this.turned(this.kind.legs[i].home, A).x;
    l.to.z = A.z;
    l.t = 0;
    l.time = time;
  }

  // ---- striking

  private strike(dt: number, t: Target): void {
    const { fx, hooks, blows } = this.herd, b = BLOW[this.attack], s = this.scale;
    const wind = this.attack === 'burst' && this.lost.neck ? b.wind * 1.25 : b.wind;
    this.clock += dt;
    const w = Math.min(1, this.clock / wind), u = clamp((this.clock - wind) / b.strike, 0, 1), was = this.striking;
    const after = clamp((this.clock - wind - b.strike) / b.after, 0, 1);
    const aiming = this.clock - dt <= b.aim;
    if (aiming) { this.aim.set(t.x, t.y, t.z); this.aimDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
    if (was === 0 && u > 0 && this.attack !== 'burst') hooks.sound('swing', this.middle, this.height / 45);
    this.striking = u;
    const ground = hooks.collider.groundHeight(this.aim.x, this.aim.z);
    const foot = this.legs[this.leg];

    if (this.attack === 'kick') {
      // the leg drawn back and up, then through the target
      B.set(this.x - this.aimDir.x * 7 * s, this.bodyY - 13 * s, this.z - this.aimDir.z * 7 * s);
      if (u === 0) foot.at.lerpVectors(this.start, B, ease(Math.min(1, w * 1.25)));
      else {
        A.copy(this.aim);
        A.y += BODY_MID - 0.4 * s;
        A.addScaledVector(this.aimDir, 1.2 * s);
        this.inReach(A, D);
        D.y = Math.max(D.y, ground + 0.3);
        C.set(this.x + this.aimDir.x * 2 * s, Math.min(D.y, this.ground + 2.5 * s), this.z + this.aimDir.z * 2 * s);
        for (let i = 1; i <= 5; i++) {
          const v = was + ((u - was) * i) / 5, e = v * v * (2 - v), f = 1 - e;
          E.set(0, 0, 0).addScaledVector(B, f * f).addScaledVector(C, 2 * f * e).addScaledVector(D, e * e);
          if (!this.hitDone && !t.safe && u > was && Math.hypot(E.x - t.x, E.y + 0.8 * s - t.y - BODY_MID, E.z - t.z) < 2.9 * s) this.land(t, this.aimDir.x * 30, 15, this.aimDir.z * 30, 26);
        }
        foot.at.copy(E);
        if (was < 0.6 && u >= 0.6) fx.puffs(C.x, this.ground, C.z, 8, 2 * s, 2 * s, 7);
      }
      foot.yaw = this.yaw;
    } else if (this.attack === 'stamp') {
      A.set(this.aim.x - this.x, 0, this.aim.z - this.z);
      if (A.length() > 9.5 * s) A.setLength(9.5 * s);
      A.x += this.x; A.z += this.z; A.y = ground;
      B.copy(A).setY(ground + 11.5 * s);
      if (u === 0) foot.at.lerpVectors(this.start, B, ease(Math.min(1, w * 1.35)));
      else foot.at.lerpVectors(B, A, u * u);
      if (after === 0) fx.ring(A.x, ground, A.z, 4.8 * s * (0.35 + 0.65 * w), 0.4 + 0.6 * w, 0.07 + 0.1 * w, 0.02);
      if (u >= 1 && !this.landed) {
        this.thud(A.x, ground, A.z, 5 * s);
        if (!t.safe && Math.hypot(t.x - A.x, t.z - A.z) < 4.6 * s && t.y - ground < 3.5) this.land(t, (t.x - A.x) * 3 + this.aimDir.x * 6, 12, (t.z - A.z) * 3 + this.aimDir.z * 6, 32);
      }
    } else if (this.attack === 'swing') {
      // the arm goes out to its own side and comes round level, at the height of the target
      const dx = this.aim.x - this.x, dz = this.aim.z - this.z;
      if (aiming) {
        this.swingR = clamp(Math.hypot(dx, dz) / s, 7, 12.5);
        this.swingH = clamp((this.aim.y + BODY_MID - this.ground) / s, 1.6, 17);
        this.swingYaw = clamp(wrap(Math.atan2(dx, dz) - this.yaw), -0.7, 0.7);
      }
      const from = 2.3, to = -1.15, phi = from + (to - from) * ease(u);
      if (u === 0) this.reach(Math.sin(from) * 10, this.swingH + 3 * (1 - w), Math.cos(from) * 10, 7, dt);
      else if (after === 0) { this.hand.set(Math.sin(phi + this.swingYaw) * this.swingR, this.swingH, Math.cos(phi + this.swingYaw) * this.swingR); }
      this.twist = toward(this.twist, u === 0 ? 0.4 * w : after > 0 ? 0 : -0.45, u === 0 ? 5 : 9, dt);
      if (u > was && !this.hitDone && !t.safe) {
        const prev = from + (to - from) * ease(was), tx = t.x - this.x, tz = t.z - this.z;
        const at = wrap(Math.atan2(tx, tz) - this.yaw - this.swingYaw), r = Math.hypot(tx, tz), wide = Math.min(1, (2.2 * s) / Math.max(1, r));
        if (at < prev + wide && at > phi - wide && r > 3 * s && r < (this.swingR + 2.6) * s && Math.abs(t.y + BODY_MID - this.ground - this.swingH * s) < 2.9 * s) {
          const c = Math.cos(this.yaw + at), n = Math.sin(this.yaw + at);
          this.land(t, -c * 26 + n * 12, 13, n * 26 + c * 12, 24);
        }
      }
    } else if (this.attack === 'slam') {
      const dx = this.aim.x - this.x, dz = this.aim.z - this.z, r = clamp(Math.hypot(dx, dz), 8 * s, 11.5 * s), yaw = this.yaw + clamp(wrap(Math.atan2(dx, dz) - this.yaw), -0.8, 0.8);
      const px = this.x + Math.sin(yaw) * r, pz = this.z + Math.cos(yaw) * r, a = yaw - this.yaw;
      if (u === 0) this.reach(2.5, 19.5, 2, 5, dt);
      else if (after === 0) { this.hand.lerpVectors(A.set(2.5, 19.5, 2), B.set((Math.sin(a) * r) / s, 1.3, (Math.cos(a) * r) / s), u * u); }
      if (after === 0) fx.ring(px, ground, pz, 4.5 * s * (0.35 + 0.65 * w), 0.4 + 0.6 * w, 0.07 + 0.1 * w, 0.02);
      if (u >= 1 && !this.landed) { this.thud(px, ground, pz, 5 * s); blows.wave(px, ground, pz, 25 * s, 24, 22); }
    } else if (this.attack === 'heave') {
      // no arm left to swing: it rears on its hind legs and drops its whole front
      const up = u > 0 ? 1 - u * u : ease(w), px = this.x + this.aimDir.x * 5 * s, pz = this.z + this.aimDir.z * 5 * s, py = hooks.collider.groundHeight(px, pz);
      for (let i = 0; i < 2; i++) { const l = this.legs[i]; l.at.copy(l.from); l.at.y += up * 4.6 * s; }
      if (after === 0) fx.ring(px, py, pz, 5 * s * (0.35 + 0.65 * w), 0.4 + 0.6 * w, 0.07 + 0.1 * w, 0.02);
      if (u >= 1 && !this.landed) { this.thud(px, py, pz, 6 * s); blows.wave(px, py, pz, 23 * s, 22, 24); }
    } else if (this.attack === 'burst') {
      const n = this.cores.length - this.left >= 2 ? 2 : 1; // half broken, it fires twice
      if (this.clock < wind) {
        // light runs in toward the lamp
        fx.glow(this.lampAt.x, this.lampAt.y, this.lampAt.z, (4 + 10 * w * w) * s, 1, 0.55, 0.35, 0.3 + 0.7 * w, 0.02 + 0.05 * w);
        if (this.herd.rng() < dt * 40 * w) {
          const g = this.herd.rng() * 6.28, f = (1 - ((this.clock * 1.7) % 1)) * 5 * s;
          B.set(Math.cos(g) * f, Math.sin(g) * f, f * 0.6).applyQuaternion(this.lampTurn).add(this.lampAt);
          fx.sparks(B.x, B.y, B.z, 1, 1, 0.8, 1, 0.6, 0.4);
        }
      }
      while (this.clock >= wind && this.shots < n && (u * b.strike >= this.shots * 0.4 || u >= 1)) {
        A.set(this.aim.x, this.aim.y + BODY_MID, this.aim.z);
        B.copy(A).sub(this.lampAt).normalize();
        if (this.shots > 0) { B.x += Math.cos(this.yaw) * 0.09; B.z -= Math.sin(this.yaw) * 0.09; B.normalize(); }
        blows.bolt(C.copy(this.lampAt).addScaledVector(B, 1.5 * s), B, 1.1 * s);
        this.shots++;
        hooks.sound('fire', this.lampAt, 1.4);
        fx.flash(C.x, C.y, C.z, 12 * s, 0.3, 1, 0.75, 0.55);
        this.wobbleV -= 1.2;
      }
    }
    if (after >= 1) this.rest();
  }

  /** Bring the hand toward a place (body frame, scale 1), quick or slow. */
  private reach(x: number, y: number, z: number, rate: number, dt: number): void {
    const k = 1 - Math.exp(-rate * dt);
    this.hand.x += (x - this.hand.x) * k; this.hand.y += (y - this.hand.y) * k; this.hand.z += (z - this.hand.z) * k;
  }

  private land(t: Target, vx: number, vy: number, vz: number, damage: number): void {
    this.hitDone = true;
    this.herd.hooks.hit(vx, vy, vz, damage);
    this.herd.fx.sparks(t.x, t.y + BODY_MID, t.z, 14, 12, 0.45, 1, 0.8, 0.5);
  }

  private thud(x: number, y: number, z: number, size: number): void {
    this.landed = true;
    this.herd.hooks.sound('slam', A.set(x, y, z), this.height / 45);
    this.herd.fx.puffs(x, y, z, 22, size * 0.5, size * 0.55, 11, 5);
    this.herd.fx.scrap(A.set(x, y + 0.5, z), 6, 9, 0.8, y);
  }

  /** The attack is over, or broken off: let the held feet go home. */
  private rest(): void {
    this.attack = 'none';
    this.twist = 0;
    let slow = 1;
    for (let i = 0; i < this.cores.length - this.left; i++) slow *= 0.86; // the more it has lost, the wilder
    this.cooldown = this.kind.tune.cooldown * slow * (0.8 + this.herd.rng() * 0.5);
    for (let i = 0; i < this.legs.length; i++) if (this.legs[i].held) this.lift(i, 0.5);
  }

  // ---- the body

  private sway(dt: number): void {
    // two loose springs shake the frame after a blow
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.wobbleV += (-46 * this.wobble - 4.2 * this.wobbleV) * h; this.wobble += this.wobbleV * h;
      this.dipV += (-70 * this.dip - 7.5 * this.dipV) * h; this.dip += this.dipV * h;
      this.wobble2V += (-38 * this.wobble2 - 3.8 * this.wobble2V) * h; this.wobble2 += this.wobble2V * h;
    }
    // the weight goes over the feet that stand
    let sx = 0, sz = 0, on = 0;
    for (const l of this.legs) if (!l.held && l.t < 0) { sx += l.at.x; sz += l.at.z; on++; }
    const share = this.legs.length === 2 ? 0.34 : 0.14, far = 2.2 * this.scale;
    this.shiftX = toward(this.shiftX, on ? clamp((sx / on - this.x) * share, -far, far) : 0, 4, dt);
    this.shiftZ = toward(this.shiftZ, on ? clamp((sz / on - this.z) * share, -far, far) : 0, 4, dt);
    let pitch = this.speed * 0.008 / this.scale, roll = 0;
    if (this.lost.back) pitch += this.legs.length === 2 ? 0.05 : 0.09;
    if (this.lost.hip) roll -= 0.08;
    for (let i = 0; i < this.legs.length; i++) if (this.legs[i].slack) roll -= Math.sign(this.kind.legs[i].hip[0]) * (this.legs.length === 2 ? 0.09 : 0.07);
    if (this.attack === 'kick') pitch += this.striking > 0 ? -0.16 : 0.12;
    else if (this.attack === 'slam') pitch += this.striking > 0 ? 0.1 : -0.12;
    else if (this.attack === 'heave') pitch += this.striking > 0 ? 0.05 : -0.46 * Math.min(1, this.clock);
    const rate = this.striking > 0 ? 12 : 4;
    this.pitch = toward(this.pitch, pitch, rate, dt);
    this.roll = toward(this.roll, roll, 4, dt);
  }

  private pose(dt: number): void {
    const { kind, scale: s, bones, herd } = this, time = herd.time + this.phase, armed = kind.arm;
    // how high the hips can ride over the feet
    let floor = 0, on = 0, slack = 0;
    for (const l of this.legs) { if (l.slack) slack++; if (!l.held && l.t < 0) { floor += l.at.y; on++; } }
    const crouch = (slack * 0.05 + (this.lost.back ? 0.03 : 0) + (this.stagger > 0 ? 0.05 : 0) + (this.attack === 'stamp' && this.striking > 0 ? 0.06 : 0)) * kind.rest;
    const bob = Math.sin(time * 1.3) * 0.006 * kind.rest;
    const heave = this.attack === 'heave' ? (this.striking > 0 ? -0.5 : 1.1 * Math.min(1, this.clock)) : 0;
    let y = (on ? floor / on : this.ground) + (kind.rest - crouch + bob + heave) * s;
    y = dt ? toward(this.bodyY, y, this.striking > 0 ? 14 : 5, dt) : y;
    const body = bones[BODY];
    R.set(this.pitch + this.wobble * 0.5, this.yaw + this.twist, this.roll + this.wobble2 * 0.5, 'YXZ');
    body.quaternion.setFromEuler(R);
    body.position.set(this.x + this.shiftX, y + this.dip, this.z + this.shiftZ);
    let over = 0;
    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i], spec = kind.legs[i], reach = (spec.l1 + spec.l2) * 0.985 * s;
      put(A, spec.hip).multiplyScalar(s).applyQuaternion(body.quaternion).add(body.position);
      const flat2 = (A.x - l.at.x) ** 2 + (A.z - l.at.z) ** 2;
      over = Math.max(over, A.y - (l.at.y + spec.ankle * s + Math.sqrt(Math.max(0, reach * reach - flat2))));
    }
    body.position.y -= Math.min(over, kind.rest * 0.45 * s);
    this.bodyY = body.position.y - this.dip;

    const drop = this.lost.back ? (this.legs.length === 2 ? 0.34 : 0.12) : 0;
    this.join(TORSO, BODY, kind.torso, kind.stoop + drop + Math.sin(time * 0.9) * 0.012 + this.wobble * 0.35, 0, Math.sin(time * 0.7) * 0.014 + this.wobble2 * 0.4);
    if (kind.name === 'hauler') this.join(NECK, BODY, kind.neck, 0, 0, 0);
    else this.join(NECK, TORSO, kind.neck, this.lost.neck ? 0.12 : 0, 0, this.wobble2 * 0.3);
    const head = bones[HEAD], neck = bones[NECK];
    put(head.position, kind.head).multiplyScalar(s).applyQuaternion(neck.quaternion).add(neck.position);
    const swing = this.lost.neck ? 1 : 0;
    R.set(this.lookPitch + swing * (0.4 + Math.sin(time * 1.9) * 0.12) + this.wobble * 0.6, this.lookYaw, swing * (0.42 + Math.sin(time * 1.4) * 0.16) + this.wobble2 * 0.6, 'YXZ');
    head.quaternion.setFromEuler(R);

    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i], spec = kind.legs[i], T = thigh(i), top = bones[T], shin = bones[T + 1], foot = bones[T + 2];
      put(top.position, spec.hip).multiplyScalar(s).applyQuaternion(body.quaternion).add(body.position);
      const u = l.t >= 0 ? l.t / l.time : 0;
      R.set(l.t >= 0 ? Math.sin(u * Math.PI * 2) * (l.slack ? 0.12 : 0.4) : l.held ? 0.3 * (this.striking < 1 ? 1 : 0) : 0, l.yaw, 0, 'YXZ');
      foot.quaternion.setFromEuler(R);
      foot.position.copy(l.at);
      foot.position.y += spec.ankle * s;
      put(A, spec.pole);
      if (l.slack) A.x += Math.sign(spec.hip[0]) * 0.7;
      A.applyQuaternion(body.quaternion);
      this.bend(top, shin, foot.position, spec.l1 * s, spec.l2 * s, A);
    }
    if (armed) {
      const U = armBone(this.legs.length), top = bones[U], fore = bones[U + 1];
      if (this.lost.arm) this.reach(armed.shoulder[0] + 1.6 + this.wobble2 * 4, 1.4, 1.2 - this.speed * 0.45 + Math.sin(time * 1.1) * 0.5, 3, dt);
      else if (this.attack !== 'swing' && this.attack !== 'slam') this.reach(armed.rest[0] + Math.sin(time * 0.8) * 0.5, armed.rest[1] + Math.sin(time * 1.1) * 0.6, armed.rest[2], 2.6, dt);
      put(top.position, armed.shoulder).multiplyScalar(s).applyQuaternion(body.quaternion).add(body.position);
      B.copy(this.hand).multiplyScalar(s);
      const n = Math.sin(this.yaw), c = Math.cos(this.yaw);
      B.set(this.x + B.x * c + B.z * n, this.ground + B.y, this.z + B.z * c - B.x * n);
      put(A, armed.pole).applyQuaternion(body.quaternion);
      this.bend(top, fore, B, armed.l1 * s, armed.l2 * s, A);
    }
    const first = kind.bones - kind.extras.length;
    for (let i = 0; i < kind.extras.length; i++) {
      const x = kind.extras[i], bone = bones[first + i], base = bones[x.parent];
      if (this.loose[first + i].on) continue;
      put(bone.position, x.at).multiplyScalar(s).applyQuaternion(base.quaternion).add(base.position);
      if (x.type === 'hang') { this.dangle(this.hangs[i], bone, base, x.turn[1], x.length * s, dt, time + i); continue; }
      R.set(x.turn[0], x.type === 'shutter' ? x.side * this.open * 2.1 : x.turn[1], x.turn[2] + (x.type === 'fixed' ? this.wobble2 * 0.2 : 0), 'YXZ');
      bone.quaternion.copy(base.quaternion).multiply(Q.setFromEuler(R));
    }
  }

  private join(bone: number, base: number, at: V3, pitch: number, yaw: number, roll: number): void {
    const b = this.bones[bone], p = this.bones[base];
    put(b.position, at).multiplyScalar(this.scale).applyQuaternion(p.quaternion).add(p.position);
    b.quaternion.copy(p.quaternion).multiply(Q.setFromEuler(R.set(pitch, yaw, roll, 'YXZ')));
  }

  /** Two-bone reach: from `top`'s joint to `end`, the middle joint out toward `pole`. */
  private bend(top: THREE.Bone, low: THREE.Bone, end: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3): void {
    D.copy(end).sub(top.position);
    const d = clamp(D.length(), Math.abs(l1 - l2) + 0.05, l1 + l2 - 1e-3);
    if (D.lengthSq() < 1e-8) D.set(0, -1, 0);
    D.normalize();
    E.copy(pole).addScaledVector(D, -pole.dot(D));
    if (E.lengthSq() < 1e-6) E.set(D.y, -D.x, 0.01);
    E.normalize();
    const along = (d * d + l1 * l1 - l2 * l2) / (2 * d), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    low.position.copy(top.position).addScaledVector(D, along).addScaledVector(E, out);
    H.copy(low.position).sub(top.position).normalize();
    lay(top.quaternion, H, E);
    H.copy(end).sub(low.position);
    if (H.lengthSq() < 1e-8) H.copy(D);
    lay(low.quaternion, H.normalize(), E);
  }

  /** Scrap on a joint: its end falls, swings and drags. */
  private dangle(h: Hang, bone: THREE.Bone, base: THREE.Bone, turn: number, length: number, dt: number, time: number): void {
    if (!h.set) { h.set = true; h.tip.copy(bone.position); h.tip.y -= length; h.v.set(0, 0, 0); }
    if (dt > 0) {
      B.copy(h.tip);
      h.v.y -= 22 * dt;
      h.v.x += Math.sin(time * 1.7) * 1.4 * dt; h.v.z += Math.cos(time * 1.3) * 1.4 * dt;
      h.v.multiplyScalar(Math.exp(-0.9 * dt));
      h.tip.addScaledVector(h.v, dt);
      D.copy(h.tip).sub(bone.position);
      if (D.lengthSq() < 1e-6) D.set(0, -1, 0);
      D.setLength(length);
      if (D.y > -0.3 * length) { D.y = -0.3 * length; D.setLength(length); }
      h.tip.copy(bone.position).add(D);
      h.v.copy(h.tip).sub(B).divideScalar(dt).clampLength(0, 25);
    }
    D.copy(h.tip).sub(bone.position).normalize();
    E.set(Math.sin(turn), 0, Math.cos(turn)).applyQuaternion(base.quaternion);
    lay(bone.quaternion, D, E);
  }

  /** Bring the solids, the cores and the bounds to where the bones are now. */
  private place(): void {
    const { kind, solid, bones, scale: s } = this;
    this.middle.set(this.x, this.ground + this.height * 0.5, this.z);
    let far = 0;
    for (let i = 0; i < kind.solids.length; i++) {
      const c = kind.solids[i], b = bones[c.bone], o = i * 7;
      put(A, c.a).multiplyScalar(s).applyQuaternion(b.quaternion).add(b.position);
      put(B, c.b).multiplyScalar(s).applyQuaternion(b.quaternion).add(b.position);
      solid[o] = A.x; solid[o + 1] = A.y; solid[o + 2] = A.z; solid[o + 3] = B.x; solid[o + 4] = B.y; solid[o + 5] = B.z;
      solid[o + 6] = this.loose[c.bone].on ? 0 : c.r * s;
      far = Math.max(far, A.distanceTo(this.middle) + c.r * s, B.distanceTo(this.middle) + c.r * s);
    }
    this.around = far;
    this.mesh.boundingSphere!.center.copy(this.middle);
    this.mesh.boundingSphere!.radius = Math.max(far, this.height * 0.6) + 8 * s;
    for (let i = 0; i < this.cores.length; i++) {
      const c = kind.cores[i], b = bones[c.bone];
      put(this.cores[i].p, c.at).multiplyScalar(s).applyQuaternion(b.quaternion).add(b.position);
    }
    const head = bones[HEAD];
    put(this.lampAt, kind.lamp.at).multiplyScalar(s).applyQuaternion(head.quaternion).add(head.position);
    this.lampTurn.copy(head.quaternion);
  }

  /** The searching lamp, and the glow of the cores. */
  private shine(t: Target, dt: number): void {
    const { fx } = this.herd, time = this.herd.time + this.phase, dim = this.lost.neck ? 0.55 + 0.45 * Math.sin(time * 23) * Math.sin(time * 7.1) : 1;
    const locked = this.attack === 'burst' && this.clock > BLOW.burst.aim;
    const ax = locked ? this.aim.x : t.x, ay = locked ? this.aim.y : t.y, az = locked ? this.aim.z : t.z;
    const flat = Math.hypot(ax - this.lampAt.x, az - this.lampAt.z);
    const seen = this.sees && !t.safe;
    const sweep = this.attack !== 'none' ? 0 : seen ? Math.sin(time * 1.1) * 0.22 : Math.sin(time * 0.65) * 0.95;
    const yaw = this.yaw + (seen || this.attack !== 'none' ? clamp(wrap(Math.atan2(ax - this.bones[HEAD].position.x, az - this.bones[HEAD].position.z) - this.yaw), -1.25, 1.25) : 0) + sweep;
    const pitch = seen || this.attack !== 'none' ? clamp(Math.atan2(this.lampAt.y - ay - BODY_MID, Math.max(4, flat)), -0.8, 0.85) : 0.3 + Math.sin(time * 0.43) * 0.12;
    this.lookYaw += wrap(yaw - this.lookYaw) * (1 - Math.exp(-(this.lost.neck ? 1.6 : 4) * dt));
    this.lookPitch = toward(this.lookPitch, pitch, 4, dt);
    const winding = this.attack !== 'none' && this.striking < 1;
    this.heat = toward(this.heat, winding ? 1 : 0, winding ? 7 : 3, dt);
    this.open = toward(this.open, this.attack === 'burst' && this.striking < 1 ? 1 : 0.42, 5, dt);
    const flicker = winding ? 0.8 + 0.2 * Math.sin(this.herd.time * 34) : 1;
    fx.lamp(this.lampAt, this.lampTurn, this.kind.lamp.r * this.scale, dim * flicker, this.heat, this.attack === 'burst' ? 0 : 34 * this.scale);
    if (this.attack === 'burst' && this.striking === 0) {
      A.set(ax, ay + BODY_MID, az).sub(this.lampAt);
      const far = A.length();
      Q.setFromUnitVectors(Z.set(0, 0, 1), A.normalize());
      const k = Math.min(1, this.clock / BLOW.burst.wind);
      fx.line(this.lampAt, Q, 1.9 - 1.5 * k, far * 1.3, 0.5 + 1.6 * k);
    }
    for (let i = 0; i < this.cores.length; i++) {
      const c = this.cores[i];
      if (c.alive) fx.core(c.p, c.r, 0.95 + 0.25 * Math.sin(time * 3 + i * 1.7), i * 1.7 + this.phase);
    }
  }

  // ---- being cut

  /** Break core `i`. True when it was the last. */
  shatter(i: number, speed: number): boolean {
    const { fx, hooks, rng } = this.herd, c = this.cores[i], spec = this.kind.cores[i], power = clamp(speed / 40, 0.3, 1.5);
    c.alive = false;
    this.left--;
    hooks.sound('crack', c.p, clamp(this.height / 30, 0.5, 1.5));
    fx.flash(c.p.x, c.p.y, c.p.z, 9 * c.r, 0.35, 1, 0.62, 0.2);
    fx.sparks(c.p.x, c.p.y, c.p.z, 34, 12 + 12 * power, 0.55);
    fx.scrap(c.p, 9, 8 + 8 * power, 1.5 * c.r, this.ground, true);
    if (this.left === 0) { this.collapse(power); return true; }
    if (spec.leg !== undefined) this.legs[spec.leg].slack = true;
    if (spec.arm) this.lost.arm = true;
    if (spec.neck) this.lost.neck = true;
    if (spec.back) this.lost.back = true;
    if (spec.hip) this.lost.hip = true;
    const first = this.kind.bones - this.kind.extras.length;
    for (const d of spec.drops) this.cast(first + d, c.p, 4 + 3 * power);
    // it reels, and whatever it was about to do is off
    this.wobbleV += (rng() < 0.5 ? -1 : 1) * (1.4 + power);
    this.wobble2V += (rng() < 0.5 ? -1 : 1) * (1.4 + power);
    if (this.attack !== 'none') this.rest();
    this.stagger = 0.9;
    this.cooldown = Math.max(this.cooldown, 1.3);
    return false;
  }

  /** Let a bone go: from now on it only falls. */
  private cast(i: number, from: THREE.Vector3, force: number): void {
    const l = this.loose[i], b = this.bones[i], { rng } = this.herd;
    if (l.on) return;
    l.on = true;
    l.age = 0;
    this.ends(i);
    l.at.copy(A).add(B).multiplyScalar(0.5);
    l.v.copy(l.at).sub(from).setY(0);
    if (l.v.lengthSq() < 0.01) l.v.set(rng() - 0.5, 0, rng() - 0.5);
    l.v.setLength(force * (0.5 + rng() * 0.7));
    l.v.y = force * (rng() * 0.9 - 0.1);
    l.w.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(3.2);
    l.mid.copy(l.at).sub(b.position).applyQuaternion(Q.copy(b.quaternion).invert()).divideScalar(this.scale); // in its own frame
  }

  /** The two ends of a bone in the world, into A and B; returns its thickness. */
  private ends(i: number): number {
    const { kind, bones, scale: s } = this, b = bones[i], first = kind.bones - kind.extras.length;
    const c = this.shape[i];
    if (c) { put(A, c.a); put(B, c.b); } else { A.set(0, 0, 0); B.set(0, i >= first ? -kind.extras[i - first].length : 0, 0); }
    A.multiplyScalar(s).applyQuaternion(b.quaternion).add(b.position);
    B.multiplyScalar(s).applyQuaternion(b.quaternion).add(b.position);
    return (c ? c.r : 0.15) * s;
  }

  private collapse(power: number): void {
    const { hooks, fx } = this.herd;
    this.living = false;
    this.attack = 'none';
    this.fallen = 0;
    C.set(this.x, this.ground + this.height * 0.55, this.z);
    H.copy(C);
    for (let i = 0; i < this.bones.length; i++) this.cast(i, H, 3.5 + 3 * power);
    hooks.sound('shatter', H, this.height / 45);
    fx.scrap(H, 26, 13, 1.7, this.ground);
    fx.sparks(H.x, H.y, H.z, 46, 18, 0.7);
    fx.flash(H.x, H.y, H.z, this.height * 0.6, 0.5, 1, 0.6, 0.22);
    fx.puffs(this.x, this.ground, this.z, 24, this.kind.tune.radius, 4, 7, 6);
    hooks.felled(H.clone(), this.height);
  }

  private fall(dt: number): void {
    const was = this.fallen;
    this.fallen += dt;
    for (let i = 0; i < this.bones.length; i++) this.tumble(i, dt, GONE.fade, GONE.end);
    // dust again when the top comes down
    const lands = Math.sqrt((2 * this.height * 0.8) / 22);
    if (was < lands && this.fallen >= lands) {
      this.herd.hooks.sound('slam', this.middle, this.height / 45);
      this.herd.fx.puffs(this.x, this.ground, this.z, 30, this.kind.tune.radius * 1.5, 5, 9, 5);
    }
    this.mesh.boundingSphere!.radius = this.height * 1.6;
    if (this.fallen >= GONE.end) this.gone = true;
  }

  /** A loose piece: a rod that falls, strikes the ground with either end and rolls to rest, then shrinks away. */
  private tumble(i: number, dt: number, fade: number, end: number): void {
    const l = this.loose[i], b = this.bones[i], s = this.scale;
    l.age += dt;
    const k = clamp((end - l.age) / (end - fade), 0, 1);
    b.scale.setScalar(Math.max(1e-4, s * k));
    if (k <= 0) return;
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    C.copy(l.at);
    const floor = this.herd.hooks.collider.groundHeight(C.x, C.z);
    for (let j = 0; j < n; j++) {
      l.v.y -= 22 * h;
      C.addScaledVector(l.v, h);
      spin(b.quaternion, l.w, h);
      b.position.copy(l.mid).multiplyScalar(-s).applyQuaternion(b.quaternion).add(C);
      const r = this.ends(i), inertia = A.distanceToSquared(B) / 12 + r * r * 0.4;
      for (let e = 0; e < 2; e++) {
        const p = e === 0 ? A : B, deep = floor + r - p.y;
        if (deep <= 0) continue;
        D.copy(p).sub(C);
        D.y -= r;
        C.y += deep * 0.6;
        const down = l.v.y + l.w.z * D.x - l.w.x * D.z;
        if (down < 0) {
          const push = (-1.28 * down) / (1 + (D.x * D.x + D.z * D.z) / inertia);
          l.v.y += push;
          l.w.x -= (D.z * push) / inertia;
          l.w.z += (D.x * push) / inertia;
        }
        const drag = Math.exp(-3.5 * h);
        l.v.x *= drag; l.v.z *= drag;
        l.w.multiplyScalar(drag);
      }
      l.w.clampLength(0, 9);
    }
    l.at.copy(C);
    b.position.copy(l.mid).multiplyScalar(-b.scale.x).applyQuaternion(b.quaternion).add(C);
  }

  dispose(): void {
    this.living = false;
    this.gone = true;
    this.mesh.removeFromParent();
    this.mesh.skeleton.dispose();
  }
}
