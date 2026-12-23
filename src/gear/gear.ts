// The tether harness: two cables fired at what is under the crosshair, a gas jet, wall runs and the cutter's swing.
// Adapted from PKU Simulator's src/gear/gear.ts. The player hands it the controls every frame and draws the pose it writes.
import * as THREE from 'three';
import type { Collider, Obstacles } from '../types';
import type { BodyPose } from '../types';
import { Spring } from '../player/spring';
import { GEAR as G } from './tuning';
import { CUTTER as BLADE } from './tuning';

/** Per-frame controls the player feeds in. */
export interface GearControls {
  /** Camera eye and forward (unit): the hooks fire at what is under the crosshair. */
  aimOrigin: THREE.Vector3;
  aimDir: THREE.Vector3;
  heading: number; // camera yaw (rad): what the direction keys are relative to
  firstPerson: boolean; // seen from the body's own eyes: it then faces where they look
  /** W/A/S/D as a world direction on the ground plane, length <= 1. */
  air: { x: number; z: number };
  left: boolean; // Q held: the left hook
  right: boolean; // E held: the right hook
  both: boolean; // Space held: both hooks
  gas: boolean; // Shift held: jump on the ground, gas in the air
  /** Direction keys pressed this frame (a double tap in the air dashes). */
  tap: { forward: boolean; back: boolean; left: boolean; right: boolean };
  /** Wheel pixels since last frame (- up = reel out, + down = reel in). */
  reelWheel: number;
  /** The attack button held: a cut with the blades. */
  attack: boolean;
}

/** A cut with the blades: which swing, how far through it is (0..1), whether it waits drawn back for the button to be
 *  let go, and whether the blades cut now. */
export interface GearSlash {
  readonly kind: 'left' | 'right' | 'down';
  readonly progress: number;
  readonly waiting: boolean;
  readonly live: boolean;
}

/** Moving bodies a hook can bite (the hollows): the first one a ray meets, as the part it hit and the point on it. */
export interface GearBodies {
  ray(origin: THREE.Vector3, dir: THREE.Vector3, from: number, max: number, hit: { bone: THREE.Object3D | null; local: THREE.Vector3 }): number;
  /** Keep a ball out of the bodies: moves `p` out and takes off `v` the speed driven in. True when it touched one. */
  block(p: THREE.Vector3, r: number, v: THREE.Vector3): boolean;
  /** Whether the body that part belongs to is still there. */
  alive(bone: THREE.Object3D): boolean;
}

/** What the body is doing, for the avatar's pose (src/gear/index.ts). */
export type GearAction = 'run' | 'slide' | 'land' | 'air' | 'hookLeft' | 'hookRight' | 'hookBoth' | 'dash' | 'wallrun' | 'toRoof' | 'slash';

type HookPhase = 'idle' | 'flying' | 'set' | 'retract';

interface Hook {
  phase: HookPhase;
  readonly start: THREE.Vector3; // where it left the body
  readonly dir: THREE.Vector3; // the way it flies (unit)
  speed: number; // m/s along dir
  flown: number; // m flown so far
  hitAt: number; // m along dir where it bites (Infinity: it meets nothing in reach)
  reach: number; // m it flies before it gives up
  readonly anchor: THREE.Vector3; // where it bites
  readonly tip: THREE.Vector3; // where the hook is now
  /** The rope is live from the bite until 0.3 s after its key is let go. */
  launched: boolean;
  elapsed: number; // s since the bite
  held: boolean; // its key (or Space) is down
  t: number; // s into the retract
  /** Bitten into a moving body: the part and the point on it (in the part's frame), so the hook goes with it. */
  bone: THREE.Object3D | null;
  readonly local: THREE.Vector3;
}

export interface GearHook {
  readonly active: boolean; // out, set or coming back (draw a rope)
  readonly set: boolean; // stuck to the world
  /** Where the far end of the rope is now (world). */
  readonly tip: THREE.Vector3;
}

export interface GearWorld {
  collider: Collider;
  trees: Obstacles;
  /** Whether a point is in the playable world. Its edge is an unseen wall of any height: a hook does not bite it. */
  inside?(x: number, z: number): boolean;
  bodies?: GearBodies;
}

export interface GearDriver {
  /** True once stopped: the gear is left by picking another travel mode (src/travel.ts). */
  readonly done: boolean;
  readonly steering: boolean;
  readonly freeLook?: boolean;
  readonly left: GearHook;
  readonly right: GearHook;
  /** 0..1 gas left, the current speed (m/s) and whether gas is burning now, for the camera FOV and the audio. */
  readonly gas: number;
  readonly speed: number;
  readonly gassing: boolean;
  /** How many dashes so far (a change is a dash this frame, for its puff of gas), and the same for hooks fired, hooks
   *  that bit, and touchdowns, for their sounds. */
  readonly dashes: number;
  readonly fires: number;
  readonly bites: number;
  readonly landings: number;
  readonly action: GearAction;
  /** On the ground: running, sliding after a fast touchdown, or stopping after a landing. */
  readonly ground: 'run' | 'slide' | 'land';
  readonly grounded: boolean;
  /** The cut in hand (null: none), and how many times the blades have gone live, for their sound. */
  readonly slash: GearSlash | null;
  readonly slashes: number;
  /** The core the next cut is chosen for: just ahead and below, the cut goes down. */
  target: THREE.Vector3 | null;
  /** Add to the body's velocity (a hollow's blow). */
  push(vx: number, vy: number, vz: number): void;
  step(dt: number, c: GearControls, out: BodyPose): void;
  /** Leave the gear: `done` turns true so the player takes the body back with the pose's velocity. */
  stop(): void;
  abandon(): void;
}

const V = () => new THREE.Vector3();
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const DEG = Math.PI / 180;
const HIP = 1; // m above the feet the ropes leave the body

const SKY = 520; // m: nothing stands higher, so a ray going up stops looking there
const EDGE = 0.3; // m: a wall this close to the edge of the world is taken for the edge
// the ray's sample: an unseen wall by the water, where a city has one, stops feet and not hooks
const rayAt: { x: number; y: number; z: number; ignoreWaterBarrier: true } = { x: 0, y: 0, z: 0, ignoreWaterBarrier: true };

/**
 * March a ray from `from` m along it for the first solid it meets within `max`: a wall, the ground or a roof. Returns
 * how far from `origin` that is. A hook goes
 * through every tree, leaves and trunk (hooks bit parts of trees that players could not see), the shore's unseen wall
 * and the edge of the world are not there, and open water is a miss.
 * `aim`: the ray is the crosshair's, which only picks the point to fire at, so past 60 m its steps grow (the hook's own
 * flight is always marched in 0.5 m steps).
 */
function findAnchor(world: GearWorld, origin: THREE.Vector3, dir: THREE.Vector3, from: number, max: number, out: THREE.Vector3, aim = false): number {
  const p = rayAt;
  for (let d = from; d <= max; d += aim && d >= 60 ? (d >= 160 ? 2 : 1) : 0.5) {
    p.x = origin.x + dir.x * d;
    p.y = origin.y + dir.y * d;
    p.z = origin.z + dir.z * d;
    if (p.y > SKY && dir.y > 0) return Infinity;
    if (world.inside && !world.inside(p.x, p.z)) return Infinity; // past the edge of the world: nothing to bite
    const groundY = world.collider.groundHeight(p.x, p.z, p.y);
    if (p.y <= groundY + 0.1 && world.collider.water(p.x, p.z) && groundY === world.collider.groundHeight(p.x, p.z)) return Infinity; // into open water
    if (p.y <= groundY + 0.1) { out.set(p.x, Math.max(p.y, groundY), p.z); return d; } // ground or a roof
    if (world.collider.blocked?.(p, 0.08, 0.16)) {
      // the edge of the world is a wall on its inner side too, as wide as the sample: not there for a hook
      if (world.inside && !(world.inside(p.x + EDGE, p.z) && world.inside(p.x - EDGE, p.z) && world.inside(p.x, p.z + EDGE) && world.inside(p.x, p.z - EDGE))) return Infinity;
      out.set(p.x, p.y, p.z); // a wall
      return d;
    }
  }
  return Infinity;
}

/** Unity's Vector3.RotateTowards(from, to, max), as a unit vector: `to`'s direction, at most `max` rad away from `from`. */
function limitAngle(from: THREE.Vector3, to: THREE.Vector3, max: number, out: THREE.Vector3, axis: THREE.Vector3): THREE.Vector3 {
  const fl = from.length(), tl = to.length();
  if (fl < 1e-6 || tl < 1e-6) return out.copy(to).normalize();
  const angle = Math.acos(Math.min(1, Math.max(-1, from.dot(to) / (fl * tl))));
  if (angle <= max) return out.copy(to).multiplyScalar(1 / tl);
  axis.crossVectors(from, to);
  if (axis.lengthSq() < 1e-10) {
    // straight back from the rope: turn about any axis across it
    axis.set(from.z, 0, -from.x);
    if (axis.lengthSq() < 1e-10) axis.set(1, 0, 0);
  }
  return out.copy(from).multiplyScalar(1 / fl).applyAxisAngle(axis.normalize(), max);
}

export function createGear(world: GearWorld, start: { x: number; y: number; z: number; vx: number; vz: number; vy: number }): GearDriver {
  const p = V().set(start.x, start.y, start.z);
  const v = V().set(start.vx, start.vy, start.vz);
  let gas: number = G.gas.max;
  // put on while standing: already on the ground, so it is not a touchdown (no landing, and Shift jumps at once)
  let grounded = start.y <= world.collider.groundHeight(start.x, start.z, start.y) + G.ground.near;
  let stopped = false;
  let gassing = false;

  const mk = (): Hook => ({
    phase: 'idle', start: V(), dir: V(), speed: 0, flown: 0, hitAt: Infinity, reach: 0, anchor: V(), tip: V(),
    launched: false, elapsed: 0, held: false, t: 0, bone: null, local: V(),
  });
  const left = mk(), right = mk();
  let aimWait = 0; // s until the next aim ray, after one found nothing (holding a hook key at the sky)

  let reelAxis = 0, reelLeft = 0; // the wheel: -1 in, +1 out, held for wheelHold seconds
  let ground: 'run' | 'slide' | 'land' = 'run';
  let landT = 0; // s into a landing
  let thrustLock = 0; // s left of the `dash` clip: no thrust from the gas
  let jumpT = -1; // s into a jump (-1: none)
  let prevGas = false;
  const taps = { forward: -1, back: -1, left: -1, right: -1 }; // s since a direction key's first tap (-1: none)
  let dashT = 0, dashCool = 0, dashFrom = 0, dashCount = 0;
  let fireCount = 0, biteCount = 0, landCount = 0;
  let wall: 'none' | 'run' | 'roof' = 'none';
  let wallT = 0; // s into the wall run or the climb
  let roofUp = false; // the climb's hop is done
  let kickLock = 0; // s after a kick off the wall with no new wall run
  let cut: GearSlash['kind'] | null = null;
  let cutT = 0, cutLen: number = BLADE.time;
  let cutFree = false; // the swing goes through when the button is let go
  let cutLive = false, cutWaiting = false, slashCount = 0, prevAttack = false;
  let target: THREE.Vector3 | null = null;
  const bodyHit = { bone: null as THREE.Object3D | null, local: V() };
  const slashView: GearSlash = {
    get kind() { return cut ?? 'right'; },
    get progress() { return cutT / cutLen; },
    get waiting() { return cutWaiting; },
    get live() { return cutLive; },
  };
  const ahead = { front: false, upFront: false, known: false }; // the walls ahead, looked up at most once a frame
  const probe = { x: 0, y: 0, z: 0 };

  let face = Math.atan2(start.vx, start.vz) || 0;
  const facing = new Spring(face);
  const pitch = new Spring();
  const roll = new Spring();

  const acc = V(), to = V(), mid = V(), aim = V(), tmpA = V(), tmpB = V(), launcher = V();

  const isSet = (h: Hook) => h.launched && h.phase === 'set';

  /** Fire a hook from the hip toward `target`. It bites the first solid on that line within its 0.8 s of flight. */
  function fire(hook: Hook, target: THREE.Vector3): void {
    if (gas <= 0) return;
    gas = Math.max(0, gas - G.gas.hook);
    fireCount++;
    wall = 'none';
    launcher.set(p.x, p.y + HIP, p.z);
    hook.start.copy(launcher);
    hook.dir.subVectors(target, launcher).normalize();
    const speed = G.hook.speed;
    hook.speed = Math.max(20, speed + v.dot(hook.dir)); // your own speed along the line carries it
    hook.reach = hook.speed * G.hook.flight;
    hook.hitAt = findAnchor(world, launcher, hook.dir, 1, hook.reach, hook.anchor);
    hook.bone = null;
    if (world.bodies) {
      const d = world.bodies.ray(launcher, hook.dir, 1, Math.min(hook.hitAt, hook.reach), bodyHit);
      if (d < hook.hitAt) { hook.hitAt = d; hook.bone = bodyHit.bone; hook.local.copy(bodyHit.local); hook.anchor.copy(launcher).addScaledVector(hook.dir, d); }
    }
    hook.flown = 0;
    hook.tip.copy(launcher);
    hook.phase = 'flying';
    hook.launched = false;
  }

  function retract(hook: Hook): void {
    hook.launched = false;
    hook.phase = 'retract';
    hook.t = 0;
  }

  /** What the crosshair is on: its distance (Infinity: nothing), and the point in `aim`. */
  function aimAt(c: GearControls): number {
    // the crosshair's ray counts from the body on: what stands between the camera and the body is not aimed at
    const near = (p.x - c.aimOrigin.x) * c.aimDir.x + (p.y + HIP - c.aimOrigin.y) * c.aimDir.y + (p.z - c.aimOrigin.z) * c.aimDir.z;
    const d = findAnchor(world, c.aimOrigin, c.aimDir, Math.max(1, near), G.hook.aimRange, aim, true);
    const body = world.bodies ? world.bodies.ray(c.aimOrigin, c.aimDir, Math.max(1, near), Math.min(d, G.hook.aimRange), bodyHit) : Infinity;
    if (body >= d) return d;
    aim.copy(c.aimOrigin).addScaledVector(c.aimDir, body);
    return body;
  }

  /** The hook keys: a held key fires its hook when it is home, at what the crosshair is on (nothing there: no shot).
   */
  function hooks(dt: number, c: GearControls): void {
    aimWait -= dt;
    const wantL = c.left && left.phase === 'idle';
    const wantR = c.right && right.phase === 'idle';
    const wantBoth = c.both && left.phase === 'idle' && right.phase === 'idle';
    if ((wantL || wantR || wantBoth) && aimWait <= 0) {
      const d = aimAt(c);
      if (d === Infinity) aimWait = 0.1;
      else {
        if (wantL) fire(left, aim);
        if (wantR) fire(right, aim);
        if (wantBoth && left.phase === 'idle' && right.phase === 'idle') {
          // Space: the two hooks land apart, to the body's left and right of the aim point
          const spread = d * (d <= G.hook.spreadAt ? G.hook.spreadNear : G.hook.spreadFar);
          const rx = -Math.cos(facing.value), rz = Math.sin(facing.value); // the body's right
          fire(left, tmpA.set(aim.x - rx * spread, aim.y, aim.z - rz * spread));
          fire(right, tmpA.set(aim.x + rx * spread, aim.y, aim.z + rz * spread));
        }
      }
    }
    left.held = (c.both || (c.left && left.phase !== 'idle'));
    right.held = (c.both || (c.right && right.phase !== 'idle'));
  }

  /** The hook bit at `hook.anchor`. The rope goes live and kicks the body up and a little toward it. */
  function bite(hook: Hook): void {
    hook.phase = 'set';
    if (hook.bone) hook.bone.localToWorld(hook.anchor.copy(hook.local));
    hook.tip.copy(hook.anchor);
    hook.launched = true;
    hook.elapsed = 0;
    biteCount++;
    wall = 'none';
    to.subVectors(hook.anchor, p).normalize();
    face = Math.atan2(to.x, to.z);
    v.x += to.x * G.hook.biteToward;
    v.z += to.z * G.hook.biteToward;
    v.y += G.hook.biteUp + Math.max(0, hook.anchor.y - p.y) * G.hook.biteUpPerMetre;
    dashT = 0;
    if (hook === left ? isSet(right) : isSet(left)) thrustLock = G.dash.clip; // the second hook plays `dash`
  }

  function flyHook(hook: Hook, h: number): void {
    if (hook.phase === 'flying') {
      hook.flown += hook.speed * h;
      if (hook.flown >= hook.hitAt) bite(hook);
      else if (hook.flown >= hook.reach) retract(hook);
      else hook.tip.copy(hook.start).addScaledVector(hook.dir, hook.flown);
    } else if (hook.phase === 'retract') {
      hook.t += h;
      launcher.set(p.x, p.y + HIP, p.z);
      hook.tip.lerp(launcher, Math.min(1, h / Math.max(h, G.hook.retract - hook.t + h))); // home as the time runs out
      if (hook.t >= G.hook.retract) hook.phase = 'idle';
    }
  }

  /** One rope's part of a step. Returns true when it is in the gas orbit. */
  function rope(hook: Hook, other: Hook, h: number, gasHeld: boolean): boolean {
    if (!hook.launched) return false;
    let spin = false;
    if (hook.phase === 'set') {
      to.subVectors(hook.anchor, p).normalize();
      const away = v.dot(to) < 0; // Vector3.Angle(velocity, toHook) > 90
      if (away && gasHeld) spin = true;
      else if (reelAxis <= 0) { // reeling out (ours, without gas) the rope pays out: no pull and no brake
        acc.addScaledVector(to, other.launched ? G.hook.pull : G.hook.pullSingle);
        if (away && reelAxis === 0) acc.addScaledVector(v, -G.hook.awayBrake);
      }
    }
    hook.elapsed += h;
    if (hook.held && gas > 0) gas = Math.max(0, gas - G.gas.use * h);
    else if (hook.elapsed > G.hook.hold) retract(hook);
    return spin;
  }

  /** IsFrontGrounded / IsUpFrontGrounded: is there a wall within `reach` ahead of the body, `up` above the feet? A tree
   *  is not one: nobody runs up a trunk. */
  function wallAhead(up: number, reach: number): boolean {
    const fx = Math.sin(facing.value), fz = Math.cos(facing.value);
    probe.y = p.y + up;
    for (let d = 0.25; d <= reach + 1e-6; d += 0.25) {
      probe.x = p.x + fx * d;
      probe.z = p.z + fz * d;
      if (world.collider.blocked?.(probe, 0.05, 0.1)) return true;
    }
    return false;
  }
  function lookAhead(): typeof ahead {
    if (!ahead.known) {
      ahead.front = wallAhead(G.wall.frontUp, G.wall.front);
      ahead.upFront = ahead.front && wallAhead(G.wall.upFrontUp, G.wall.upFront);
      ahead.known = true;
    }
    return ahead;
  }

  function substep(h: number, c: GearControls): void {
    const speed0 = v.length(); // read at the top of the step
    const floor0 = world.collider.groundHeight(p.x, p.z, p.y);
    const was = grounded;
    grounded = p.y <= floor0 + G.ground.near;
    const gasHeld = c.gas;
    const inLen = Math.hypot(c.air.x, c.air.z);
    const inMag = inLen > 0.95 ? 1 : inLen >= 0.25 ? inLen : 0; // the stick dead zone
    acc.set(0, 0, 0);
    gassing = false;

    const spinL = rope(left, right, h, gasHeld);
    const spinR = rope(right, left, h, gasHeld);
    if (spinL || spinR) gassing = true;

    let lift = false;
    if (jumpT >= 0) {
      lift = jumpT <= G.ground.jumpDelay && jumpT + h > G.ground.jumpDelay;
      jumpT += h;
      if (jumpT > G.ground.jumpTime) jumpT = -1;
    }
    thrustLock = Math.max(0, thrustLock - h);
    kickLock = Math.max(0, kickLock - h);

    if (grounded) {
      wall = 'none';
      if (!was) {
        landCount++;
        // justGrounded: a landing, a slide, or straight into the run
        if (inMag === 0 && left.phase === 'idle' && right.phase === 'idle') (ground = 'land', landT = 0);
        else ground = v.x * v.x + v.z * v.z > G.ground.slideAbove * G.ground.slideAbove ? 'slide' : 'run';
      }
      if (ground === 'land') {
        const keep = Math.pow(G.ground.landKeep, h / G.tick);
        v.x *= keep; v.z *= keep;
        landT += h;
        if (landT >= G.ground.landTime) ground = 'run';
      } else if (ground === 'slide') {
        const keep = Math.pow(G.ground.slideKeep, h / G.tick);
        v.x *= keep; v.z *= keep;
        if (speed0 < G.ground.slideUntil) ground = 'run';
      } else {
        // the run: straight to the direction keys' speed (or a stop)
        const max = G.ground.maxChange * h;
        // a cut held back still runs; once let go the direction keys do nothing: the side cuts step forward, the cut
        // down stands
        const swing = cut && cutFree;
        const lunge = swing && cut !== 'down' ? BLADE.lunge : 0;
        const tx = swing ? Math.sin(facing.value) * lunge : inMag > 0 ? (c.air.x / inLen) * inMag * G.ground.run : 0;
        const tz = swing ? Math.cos(facing.value) * lunge : inMag > 0 ? (c.air.z / inLen) * inMag * G.ground.run : 0;
        v.x += Math.min(max, Math.max(-max, tx - v.x));
        v.z += Math.min(max, Math.max(-max, tz - v.z));
      }
      if (lift) v.y += G.ground.jump;
    } else if (wall === 'roof') {
      // onto the roof: hang still, then one hop up and a push forward until the clip ends
      wallT += h;
      if (wallT < G.wall.roofHold * G.wall.roofTime) { v.set(0, 0, 0); acc.set(0, G.gravity, 0); }
      else {
        if (!roofUp) { roofUp = true; v.y += G.wall.roofUp; }
        acc.x += Math.sin(facing.value) * G.wall.roofForward;
        acc.z += Math.cos(facing.value) * G.wall.roofForward;
      }
      if (wallT >= G.wall.roofTime) wall = 'none';
    } else if (wall === 'run') {
      // up the wall at the run speed, whatever the ropes say
      acc.set(0, 0, 0);
      v.set(0, G.wall.run, 0);
      wallT += h;
      if (wallT > G.wall.runTime || inMag === 0) {
        v.x -= Math.sin(facing.value) * G.wall.kick;
        v.z -= Math.cos(facing.value) * G.wall.kick;
        wall = 'none';
        kickLock = G.wall.kickLock;
      } else if (!lookAhead().upFront) { wall = 'roof'; wallT = 0; roofUp = false; }
      else if (!lookAhead().front) wall = 'none';
    } else if (inMag > 0 && !cut && !gasHeld && !c.left && !c.right && !c.both && dashT <= 0 && thrustLock <= 0 && jumpT < 0 && kickLock <= 0
      && Math.abs(wrap(Math.atan2(c.air.x, c.air.z) - facing.value)) < G.wall.within * DEG && lookAhead().front) {
      wall = 'run';
      wallT = 0;
    } else if (!spinL && !spinR && gasHeld && gas > 0 && dashT <= 0 && thrustLock <= 0 && jumpT < 0) {
      // gas in the air: along the direction keys only
      if (inMag > 0) acc.x += (c.air.x / inLen) * inMag * G.gasAccel, acc.z += (c.air.z / inLen) * inMag * G.gasAccel;
      gassing = true;
    }

    // the gas orbit: no pull; the velocity is turned to within the reel's angle of the rope and gains speed
    if (spinL || spinR) {
      if (spinL && spinR) to.addVectors(left.anchor, right.anchor).multiplyScalar(0.5).sub(p);
      else to.subVectors((spinL ? left : right).anchor, p);
      const reel = Math.min(G.spin.reelClamp, Math.max(-G.spin.reelClamp, reelAxis));
      limitAngle(to, v, G.spin.angle * (1 + reel), tmpA, tmpB);
      v.copy(tmpA).multiplyScalar(speed0 + G.spin.gain * h);
    } else if (reelAxis < 0 && (isSet(left) || isSet(right))) {
      // ours: reeling in without gas turns the velocity onto the rope as the gas orbit's reel does, and the pull goes on
      if (isSet(left) && isSet(right)) to.addVectors(left.anchor, right.anchor).multiplyScalar(0.5).sub(p);
      else to.subVectors((isSet(left) ? left : right).anchor, p);
      limitAngle(to, v, G.spin.angle * (1 - G.spin.reelClamp), tmpA, tmpB);
      v.copy(tmpA).multiplyScalar(speed0);
    }

    const above = (isSet(left) && left.anchor.y > p.y) || (isSet(right) && right.anchor.y > p.y);
    acc.y -= above ? G.gravityHookedAbove : G.gravity;
    if (gassing) gas = Math.max(0, gas - G.gas.use * h);

    v.addScaledVector(acc, h);
    const speed = v.length();
    if (speed > G.maxSpeed) v.multiplyScalar(G.maxSpeed / speed);
    const y0 = p.y;
    p.addScaledVector(v, h);
    if (p.y > G.ceiling) { p.y = G.ceiling; if (v.y > 0) v.y = 0; }

    // land on the ground or a roof
    // looked for from where the step began, or a fast fall would pass through a roof
    const floor = world.collider.groundHeight(p.x, p.z, Math.max(p.y, y0));
    if (p.y < floor) { p.y = floor; if (v.y < 0) v.y = 0; }
    // out of walls, and of tree trunks under their crowns as on foot, losing the speed driven into them (a rope pulls
    // you onto its wall). Up among the leaves nothing stops the body.
    // rising into an overhang stops the rise; pushed out sideways the body would jump to its edge
    if (v.y > 0 && world.collider.blocked(p, G.radius, G.height, 0.3)) {
      const y1 = p.y;
      p.y = y0;
      if (world.collider.blocked(p, G.radius, G.height, 0.3)) p.y = y1;
      else v.y = 0;
    }
    const wx = p.x, wz = p.z;
    world.collider.resolve(p, G.radius, G.height, 0.3);
    world.trees.resolveTrees(p, G.radius, p.y);
    const dx = p.x - wx, dz = p.z - wz, dl = Math.hypot(dx, dz);
    if (dl > 1e-4) {
      const into = (v.x * dx + v.z * dz) / dl;
      if (into < 0) {
        v.x -= (dx / dl) * into;
        v.z -= (dz / dl) * into;
        // friction: the blow into the wall takes that much, times the friction, off the speed along it
        const along = v.length();
        if (along > 1e-6) v.multiplyScalar(Math.max(0, 1 - (G.wall.friction * -into) / along));
      }
    }
    // and out of a hollow: its limbs are as solid as a wall. The body is a ball about its middle for this.
    if (world.bodies) {
      tmpA.set(p.x, p.y + G.height / 2, p.z);
      if (world.bodies.block(tmpA, G.height / 2, v)) p.set(tmpA.x, Math.max(tmpA.y - G.height / 2, world.collider.groundHeight(tmpA.x, tmpA.z, p.y)), tmpA.z);
    }
  }

  /** The cutter. A press starts a cut, and only where there are hollows to cut (world.bodies). Which
   *  one: toward a held left or right key; else by the nearest core, down at one just ahead
   *  and below, and otherwise to its side. */
  function slashStep(dt: number, c: GearControls): void {
    if (world.bodies && c.attack && !prevAttack && !cut && wall === 'none' && !(grounded && ground === 'land')) {
      const rx = -Math.cos(facing.value), rz = Math.sin(facing.value); // the body's right
      const across = c.air.x * rx + c.air.z * rz;
      if (across < -0.3) cut = 'left';
      else if (across > 0.3) cut = 'right';
      else if (target) {
        to.subVectors(target, p);
        const off = wrap(Math.atan2(to.x, to.z) - facing.value); // the core, to the left of the facing
        const d = BLADE.down;
        if (Math.abs(off) < Math.PI / 2 && to.length() < d.within && target.y <= p.y + d.above && target.y >= p.y - d.below) cut = 'down';
        else cut = off > 0 ? 'left' : 'right';
      } else cut = 'right';
      cutT = 0;
      cutLen = cut === 'down' ? BLADE.down.time : BLADE.time;
      cutFree = false; // held, on the ground as in the air, the cut waits drawn back
      cutLive = cutWaiting = false;
    }
    prevAttack = c.attack;
    if (!cut) return;
    if (!c.attack) cutFree = true;
    const holdAt = BLADE.holdAt * cutLen;
    if (cutFree) cutT += dt;
    else cutT = Math.min(holdAt, cutT + dt); // drawn back, the cut waits for the button to be let go
    cutWaiting = !cutFree && cutT >= holdAt;
    const n = cutT / cutLen;
    const live = cut === 'down' ? BLADE.down.live : BLADE.live;
    const on = n >= live[0] && n <= live[1];
    if (on && !cutLive) slashCount++;
    cutLive = on;
    if (n >= 1) { cut = null; cutLive = cutWaiting = false; }
  }

  /** The dash, on a double tap of a direction key in the air. */
  function dashes(dt: number, c: GearControls): void {
    dashCool = Math.max(0, dashCool - dt);
    if (dashT > 0) {
      dashT -= dt;
      if (v.length() > dashFrom) v.multiplyScalar(Math.max(0, 1 - dt * G.dash.bleed));
      return;
    }
    if (grounded) {
      taps.forward = taps.back = taps.left = taps.right = -1;
      return;
    }
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
    let dx = 0, dz = 0, go = false;
    for (const key of ['forward', 'back', 'left', 'right'] as const) {
      if (taps[key] >= 0) { taps[key] += dt; if (taps[key] > G.dash.tap) taps[key] = -1; }
      if (!c.tap[key]) continue;
      if (taps[key] === -1) taps[key] = 0;
      else if (taps[key] !== 0 && !go) {
        go = true;
        if (key === 'forward') (dx = fx, dz = fz);
        else if (key === 'back') (dx = -fx, dz = -fz);
        else if (key === 'right') (dx = -fz, dz = fx);
        else (dx = fz, dz = -fx);
      }
    }
    if (!go || gas <= 0 || dashCool > 0) return;
    gas = Math.max(0, gas - G.gas.dash);
    dashFrom = v.length();
    dashT = G.dash.time;
    dashCool = G.dash.cooldown;
    thrustLock = G.dash.clip - G.dash.clipFrom;
    dashCount++;
    face = Math.atan2(dx, dz);
    v.x += dx * G.dash.speed;
    v.z += dz * G.dash.speed;
  }

  /** The bank toward a hook, as our roll (rad; positive tilts the head to the right). */
  function lean(anchor: THREE.Vector3, leftSide: boolean, speed: number): number {
    const dist = Math.max(1e-3, anchor.distanceTo(p));
    let a = (Math.acos(Math.min(1, Math.max(-1, (anchor.y - p.y) / dist))) / DEG) * 0.1 * (1 + Math.pow(speed, 0.2));
    // how far the velocity points to the right of the hook, in degrees (our yaw grows to the left)
    const turn = -wrap(Math.atan2(v.x, v.z) - Math.atan2(anchor.x - p.x, anchor.z - p.z)) / DEG;
    a = Math.min(a + Math.abs(turn) * 0.5, G.leanMax);
    const k = (leftSide && turn < 0) || (!leftSide && turn > 0) ? 0.1 : 0.5;
    return -(turn >= 0 ? a * k : -a * k) * DEG; // the head banks toward the hook's side
  }

  /** Where the body faces and how it leans. */
  function pose(dt: number, c: GearControls, out: BodyPose): void {
    const speed = v.length();
    const l = isSet(left), r = isSet(right);
    let pitchTo = 0, rollTo = 0;
    if (wall !== 'none') pitchTo = wall === 'run' ? G.wallLean * DEG : 0; // feet to the wall; the facing stays
    else if (l || r) {
      let single = true;
      if (l && r) {
        mid.addVectors(left.anchor, right.anchor).multiplyScalar(0.5);
        const cone = tmpA.subVectors(p, mid).angleTo(tmpB.subVectors(p, left.anchor)) < 30 * DEG
          && tmpA.angleTo(tmpB.subVectors(p, right.anchor)) < 30 * DEG;
        single = left.anchor.distanceToSquared(right.anchor) < 4 || cone;
        face = Math.atan2(mid.x - p.x, mid.z - p.z);
        if (single) rollTo = lean(right.anchor, true, speed);
      } else {
        const hook = l ? left : right;
        const yawHook = Math.atan2(hook.anchor.x - p.x, hook.anchor.z - p.z);
        const off = wrap(Math.atan2(v.x, v.z) - yawHook); // the velocity, to the left of the hook
        face = yawHook + off * ((l && off > 0) || (r && off < 0) ? -0.1 : 0.1);
        rollTo = lean(hook.anchor, l, speed);
      }
      if (single) pitchTo = Math.min(speed * G.leanBack, G.leanBackMax) * DEG;
    } else if (dashT <= 0) {
      if (grounded && ground === 'slide') { if (speed > 1) face = Math.atan2(v.x, v.z); pitchTo = G.slideLean * DEG; }
      else if (grounded && ground === 'land') { /* a landing keeps its facing */ }
      else if (Math.hypot(c.air.x, c.air.z) >= 0.25 && !(cut && grounded)) face = Math.atan2(c.air.x, c.air.z);
    }
    // through its own eyes the body goes with the look where no cable, wall, slide or dash turns it, and always into a cut
    if (c.firstPerson && (cut || !(l || r || wall !== 'none' || dashT > 0 || (grounded && ground === 'slide')))) face = c.heading;
    facing.stepAngle(face, G.poseTime, dt);
    pitch.step(pitchTo, G.poseTime, dt);
    roll.step(rollTo, G.poseTime, dt);

    out.x = p.x; out.y = p.y; out.z = p.z;
    out.yaw = facing.value;
    out.pitch = pitch.value;
    out.roll = roll.value;
    out.vx = v.x; out.vz = v.z; out.vy = v.y;
    // the legs run only in the run, and up a wall
    out.stride = wall === 'run' ? G.wall.run : grounded && ground === 'run' ? Math.hypot(v.x, v.z) : 0;
    out.wind = Math.min(1, speed / 30);
    out.focus.x = p.x; out.focus.y = p.y + 1; out.focus.z = p.z;
  }

  const view = (hook: Hook): GearHook => ({
    get active() { return hook.phase !== 'idle'; },
    get set() { return hook.phase === 'set'; },
    get tip() { return hook.tip; },
  });

  const api: GearDriver = {
    get done() { return stopped; },
    get steering() { return true; },
    get grounded() { return grounded; },
    freeLook: true, // the mouse aims the hooks; A / D strafe instead of turning the chase camera
    stop() { stopped = true; },
    left: view(left),
    right: view(right),
    get gas() { return gas / G.gas.max; },
    get speed() { return v.length(); },
    get gassing() { return gassing && gas > 0; },
    get dashes() { return dashCount; },
    get ground() { return ground; },
    get fires() { return fireCount; },
    get bites() { return biteCount; },
    get landings() { return landCount; },
    get slash() { return cut ? slashView : null; },
    get slashes() { return slashCount; },
    get target() { return target; },
    set target(at) { target = at; },
    push(vx, vy, vz) {
      v.x += vx; v.y += vy; v.z += vz;
      wall = 'none';
      if (v.y > 0 && grounded) { p.y += G.ground.near + 0.05; grounded = false; } // off the ground, so the run does not eat it
    },
    get action(): GearAction {
      if (cut) return 'slash';
      if (grounded) return ground;
      if (wall !== 'none') return wall === 'run' ? 'wallrun' : 'toRoof';
      if (dashT > 0) return 'dash';
      const l = isSet(left), r = isSet(right);
      return l && r ? 'hookBoth' : l ? 'hookLeft' : r ? 'hookRight' : 'air';
    },
    step(dt, c, out) {
      // a hook in a moving body goes with it, and comes home when the body is gone
      for (const hook of [left, right]) {
        if (!hook.bone || hook.phase !== 'set') continue;
        if (world.bodies && !world.bodies.alive(hook.bone)) { hook.bone = null; retract(hook); continue; }
        hook.bone.localToWorld(hook.anchor.copy(hook.local));
        hook.tip.copy(hook.anchor);
      }
      slashStep(dt, c);
      hooks(dt, c);
      // the wheel: one notch reels for wheelHold seconds
      if (c.reelWheel < -1) { reelAxis = 1; reelLeft = G.spin.wheelHold; } // up: reel out (ReelOut = WheelUp)
      else if (c.reelWheel > 1) { reelAxis = -1; reelLeft = G.spin.wheelHold; } // down: reel in (ReelIn = WheelDown)
      reelLeft -= dt;
      if (reelLeft <= 0) reelAxis = 0;
      // Shift on the ground: jump
      if (c.gas && !prevGas && grounded && ground !== 'land' && jumpT < 0) { jumpT = 0; ground = 'run'; } // not in a landing
      prevGas = c.gas;
      dashes(dt, c);
      if (grounded) gas = Math.min(G.gas.max, gas + G.gas.regen * dt);
      ahead.known = false;
      let rest = Math.min(dt, 0.1);
      while (rest > 1e-5) {
        const h = Math.min(G.substep, rest);
        flyHook(left, h);
        flyHook(right, h);
        substep(h, c);
        rest -= h;
      }
      pose(dt, c, out);
    },
    abandon() {
      left.phase = right.phase = 'idle';
      left.launched = right.launched = false;
      left.bone = right.bone = null;
    },
  };
  return api;
}
