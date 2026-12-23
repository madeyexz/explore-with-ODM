// The courier: a human figure of 1.75 m in a teal jacket, with our own kit on it (public/models/courier.glb; whose work
// it is made of is in public/models/CREDITS.md). Clips play the run, the fall and the landing; the poses on a cable, in a
// slide, a vault and a dash are drawn here, and both arms are solved onto the pole. All lengths are metres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { BodyPose } from '../types';
import type { GearAction, GearSlash } from '../gear/gear';
import { createArc, createFlame, createTrail, loadMaterials } from './courier-look';

const STEP_CYCLE = 0.46; // s for two steps at a full run: the time the feet are off the ground is stretched to fill it
const ARC = { at: 1.395, half: 0.066 }; // up the pole from the grip, and half the gap between its horns
const GRIP = { along: 0.082, palm: 0.034 }; // where a fist holds the pole, from the wrist
const LOWER_HAND = -0.31; // the left hand's place on the pole in a cut
const EYES = { up: 0.06, ahead: 0.1, bent: 0.14 }; // m from the head's joint; bent: further ahead as it looks down, past the chest
const BESIDE = 0.27; // how far to the right the pole passes, so that its butt clears the trunk and the reel

type Vec = readonly [x: number, y: number, z: number]; // x to the courier's left, y up, z ahead
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const RAD = Math.PI / 180;

/** Piecewise-linear lookup in [x, y] pairs. */
function curve(keys: readonly (readonly [number, number])[], x: number): number {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i], [x0, y0] = keys[i - 1];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return keys[keys.length - 1][1];
}

// --- the poses --------------------------------------------------------------------------------------------------------

const UPPER = ['spine1', 'spine2', 'chest', 'neck', 'head', 'shoulderL', 'shoulderR', 'upperarmL', 'forearmL', 'handL', 'upperarmR', 'forearmR', 'handR'];
const LOWER = ['hips', 'thighL', 'shinL', 'footL', 'toesL', 'thighR', 'shinR', 'footR', 'toesR'];

/** Directions the bones of a drawn pose point, parents first. The right arm follows the pole (CARRY). */
type Aim = readonly (readonly [bone: string, x: number, y: number, z: number])[];
const POSES = {
  // hanging from the left reel: that hand up on the line, the left knee up, the right leg trailing
  hookLeft: [
    ['spine1', 0.04, 1, 0.02], ['spine2', 0.1, 1, 0.06], ['chest', 0.14, 1, 0.12], ['neck', 0.05, 1, 0.12], ['head', 0, 1, 0.02],
    ['upperarmL', 0.42, 0.72, 0.5], ['forearmL', -0.05, 0.92, 0.42], ['handL', -0.06, 0.95, 0.3],
    ['thighL', 0.13, -0.72, 0.62], ['shinL', 0.06, -0.72, -0.66], ['footL', 0.08, -0.72, 0.42], ['toesL', 0.08, -0.6, 0.6],
    ['thighR', -0.12, -1, -0.14], ['shinR', -0.05, -0.62, -0.76], ['footR', -0.06, -0.95, -0.1], ['toesR', -0.06, -0.9, 0.2],
  ],
  hookRight: [
    ['spine1', -0.04, 1, 0.02], ['spine2', -0.1, 1, 0.06], ['chest', -0.14, 1, 0.12], ['neck', -0.05, 1, 0.12], ['head', 0, 1, 0.02],
    ['upperarmL', 0.82, -0.42, -0.12], ['forearmL', 0.72, -0.2, 0.5], ['handL', 0.7, -0.25, 0.5],
    ['thighL', 0.12, -1, -0.14], ['shinL', 0.05, -0.62, -0.76], ['footL', 0.06, -0.95, -0.1], ['toesL', 0.06, -0.9, 0.2],
    ['thighR', -0.13, -0.72, 0.62], ['shinR', -0.06, -0.72, -0.66], ['footR', -0.08, -0.72, 0.42], ['toesR', -0.08, -0.6, 0.6],
  ],
  // both cables: chest out, the body drawn into a long bow behind it
  hookBoth: [
    ['hips', 0, 1, 0.14], ['spine1', 0, 1, 0.06], ['spine2', 0, 1, -0.02], ['chest', 0, 1, -0.06], ['neck', 0, 1, 0.12], ['head', 0, 1, 0.06],
    ['upperarmL', 0.62, 0.5, 0.52], ['forearmL', 0.12, 0.8, 0.58], ['handL', 0.1, 0.85, 0.5],
    ['thighL', 0.13, -0.95, -0.24], ['shinL', 0.05, -0.76, -0.62], ['footL', 0.06, -0.88, -0.32], ['toesL', 0.06, -0.95, 0],
    ['thighR', -0.13, -0.96, 0.16], ['shinR', -0.05, -0.6, -0.78], ['footR', -0.06, -0.92, -0.2], ['toesR', -0.06, -0.95, 0.1],
  ],
  // a long low slide: the left leg out ahead, the right folded under, the left hand back for balance
  slide: [
    ['hips', 0, 1, 0.02], ['spine1', 0, 1, 0.22], ['spine2', 0, 1, 0.42], ['chest', 0, 1, 0.5], ['neck', 0, 1, 0.32], ['head', 0, 1, 0.12],
    ['upperarmL', 0.72, -0.35, -0.55], ['forearmL', 0.66, -0.55, -0.2], ['handL', 0.7, -0.4, 0.1],
    ['thighL', 0.18, -0.34, 0.92], ['shinL', 0.08, -0.42, 0.9], ['footL', 0.1, 0.42, 0.9], ['toesL', 0.1, 0.5, 0.85],
    ['thighR', -0.58, -0.36, 0.66], ['shinR', 0.4, 0.05, -0.82], ['footR', 0.25, 0, -0.9], ['toesR', 0.2, 0.05, -0.95],
  ],
  // the vault over the parapet: the left hand down on the edge, knees up
  toRoof: [
    ['spine1', 0, 1, 0.2], ['spine2', 0, 1, 0.4], ['chest', 0, 1, 0.5], ['neck', 0, 1, 0.34], ['head', 0, 1, 0.14],
    ['upperarmL', 0.42, -0.72, 0.55], ['forearmL', 0.02, -0.9, 0.42], ['handL', 0, -0.35, 0.9],
    ['thighL', 0.22, -0.05, 1], ['shinL', 0.05, -1, -0.32], ['footL', 0.08, -0.5, 0.85], ['toesL', 0.08, -0.4, 0.9],
    ['thighR', -0.16, -0.82, 0.55], ['shinR', -0.05, -0.66, -0.74], ['footR', -0.06, -0.9, 0.1], ['toesR', -0.06, -0.8, 0.3],
  ],
  // a flat dive, the arms swept back along the body
  dash: [
    ['spine1', 0, 1, -0.02], ['spine2', 0, 1, -0.06], ['chest', 0, 1, -0.1], ['neck', 0, 1, -0.24], ['head', 0, 1, -0.5],
    ['upperarmL', 0.42, -0.88, -0.24], ['forearmL', 0.26, -0.94, -0.06], ['handL', 0.2, -0.98, 0.02],
    ['thighL', 0.09, -1, -0.05], ['shinL', 0.03, -0.97, -0.2], ['footL', 0.05, -0.98, 0.1], ['toesL', 0.05, -0.98, 0.15],
    ['thighR', -0.1, -0.95, 0.24], ['shinR', -0.03, -0.86, -0.48], ['footR', -0.05, -0.98, -0.12], ['toesR', -0.05, -0.98, 0],
  ],
} satisfies Record<string, Aim>;

const HOLD_LOW: Aim = [['upperarmL', 0.6, 0, 0.8], ['forearmL', 0, 0.12, 1], ['handL', 0, 0.2, 1]];

type State = 'idle' | 'run' | 'land' | 'air' | keyof typeof POSES;
const STATES: readonly State[] = ['idle', 'run', 'land', 'air', 'dash', 'hookLeft', 'hookRight', 'hookBoth', 'slide', 'toRoof'];
const CLIPS = ['idle', 'run', 'land', 'air'] as const;
const LANDING = { from: 0.1, rate: 1.5 }; // where the landing clip is joined, and how fast it runs
const SLIDE_PITCH = 16 * RAD; // tuning.ts slideLean

/** How the right hand carries the pole: the grip from that shoulder, which way the tip points, and how far up the pole
 *  the hand has slid. */
const CARRY: Record<State, { at: Vec; tip: Vec; slide: number }> = {
  idle: { at: [-0.13, -0.3, 0.25], tip: [-0.03, 1, 0.02], slide: 0.41 },
  run: { at: [-0.12, -0.4, 0.04], tip: [-0.1, 0.16, 1], slide: 0.12 },
  land: { at: [-0.24, -0.3, 0.16], tip: [-0.35, 0.22, 0.9], slide: 0 },
  air: { at: [-0.36, -0.22, 0.12], tip: [-0.5, 0.3, 0.82], slide: 0 },
  dash: { at: [-0.2, -0.42, 0.1], tip: [-0.12, 0.92, 0.4], slide: 0.1 },
  hookLeft: { at: [-0.34, -0.27, 0.1], tip: [-0.5, -0.05, 0.86], slide: 0 },
  hookRight: { at: [-0.3, 0.02, 0.24], tip: [-0.42, 0.55, 0.72], slide: 0 },
  hookBoth: { at: [-0.36, -0.2, 0.06], tip: [-0.55, 0.12, 0.8], slide: 0 },
  slide: { at: [-0.32, -0.26, 0.2], tip: [-0.42, 0.3, 0.85], slide: 0 },
  toRoof: { at: [-0.34, -0.08, 0.2], tip: [-0.5, 0.42, 0.75], slide: 0 },
};

/** A cut over its progress (tuning.ts CUTTER has when each waits and is live): which way the pole points, in degrees round
 *  the body (+ to the left) or from ahead up over the head, and the trunk's turn (rad, + to the left). */
const CUTS = {
  right: { round: [[0, 55], [0.25, 128], [0.35, 118], [0.55, 8], [0.75, -96], [1, -122]], turn: [[0, 0.1], [0.25, 0.55], [0.35, 0.5], [0.75, -0.5], [1, -0.4]] },
  left: { round: [[0, -60], [0.25, -128], [0.35, -118], [0.55, -8], [0.75, 96], [1, 122]], turn: [[0, -0.1], [0.25, -0.55], [0.35, -0.5], [0.75, 0.5], [1, 0.4]] },
  down: { round: [[0, 60], [0.25, 138], [0.4, 126], [0.6, 35], [0.8, -48], [1, -62]], turn: [[0, 0], [0.25, -0.12], [0.8, 0.14], [1, 0.1]] },
} as const;

/** Bends of a finger's three joints (deg): hanging loose, and closed on the pole. */
const FINGERS = { loose: [16, 24, 14], fist: [66, 82, 44], thumbLoose: [6, 8, 8], thumbFist: [22, 34, 40] } as const;

/** Sorts a skinned mesh's triangles so that those of the head, the neck and the scarf come last. Returns how many indices the
 *  rest has. */
function headLast(m: THREE.SkinnedMesh): number {
  const { index } = m.geometry, joints = m.geometry.getAttribute('skinIndex'), weights = m.geometry.getAttribute('skinWeight');
  const head = new Set(['head', 'neck', 'scarf1', 'scarf2', 'scarf3', 'scarf4', 'scarf5'].map((n) => m.skeleton.bones.findIndex((b) => b.name === n)));
  const ofHead = (v: number) => { let w = 0; for (let k = 0; k < 4; k++) if (head.has(joints.getComponent(v, k))) w += weights.getComponent(v, k); return w > 0.1; };
  const body: number[] = [], top: number[] = [];
  for (let i = 0; i < index!.count; i += 3) {
    const t = [index!.getX(i), index!.getX(i + 1), index!.getX(i + 2)];
    (t.some(ofHead) ? top : body).push(...t);
  }
  m.geometry.setIndex([...body, ...top]);
  return body.length;
}

interface Courier {
  root: THREE.Object3D; launcherL: THREE.Object3D; launcherR: THREE.Object3D;
  /** Where the eyes are now, looking along `look` (unit), and the way the body stands up. */
  eyes(look: THREE.Vector3, at: THREE.Vector3, up: THREE.Vector3): void;
  /** `first`: seen from its own eyes, so without its head and scarf (which still throw their shadow). */
  update(dt: number, pose: BodyPose, action: GearAction, slash: GearSlash | null, gassing: boolean, first: boolean): void;
  dispose(): void;
}

export async function createCourier(scene: THREE.Scene): Promise<Courier> {
  const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/courier.glb`);
  const rig = gltf.scene;
  const named = (name: string): THREE.Object3D => {
    const o = rig.getObjectByName(name);
    if (!o) throw new Error(`courier.glb: no ${name}`);
    return o;
  };
  const meshOf = (name: string) => named(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const old = ['leather', 'fabric', 'hard', 'cutter'].map((n) => meshOf(n).material);
  const look = await loadMaterials(meshOf('suit').material, meshOf('face').material);
  old.forEach((m) => m.dispose());
  let headless = false; // drawn without the head and the scarf
  const parts = [...Object.keys(look), 'cutter'].map((name) => {
    const m = meshOf(name);
    const surface = m.geometry.getAttribute('_surface');
    if (surface) { m.geometry.setAttribute('surface', surface); m.geometry.deleteAttribute('_surface'); }
    m.material = look[name] ?? look.hard;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false; // its bounds would be the rest pose's
    if (m instanceof THREE.SkinnedMesh) {
      const body = headLast(m);
      m.onBeforeRender = () => m.geometry.setDrawRange(0, headless ? body : Infinity);
      m.onBeforeShadow = () => m.geometry.setDrawRange(0, Infinity);
    }
    return m;
  });

  const bone = new Map([...UPPER, ...LOWER, 'foretwistL', 'foretwistR'].map((n) => [n, named(n)]));
  const B = (n: string) => bone.get(n)!;
  rig.updateMatrixWorld(true);
  const place = (n: string) => named(n).getWorldPosition(V());
  const hipY = place('hips').y, ankle = place('footL').y;
  const length = { upper: place('upperarmR').distanceTo(place('forearmR')), fore: place('forearmR').distanceTo(place('handR')) };

  // root: the feet and the yaw; lean: pitch and roll about the hips
  const root = new THREE.Group(), lean = new THREE.Group();
  root.name = 'courier-root';
  lean.rotation.order = 'XZY';
  lean.position.y = hipY;
  rig.position.y = -hipY;
  lean.add(rig);
  root.add(lean);
  scene.add(root);

  const cutter = new THREE.Group(), arc = createArc(ARC.at, ARC.half);
  cutter.add(meshOf('cutter'), arc.group);
  rig.add(cutter);
  const flame = createFlame();
  named('nozzle').add(flame.group);
  const trail = createTrail();
  root.add(trail.mesh);

  // --- turning bones. `turnRig` is a bone's rotation in the rig's frame
  const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), v1 = V(), v2 = V(), v3 = V(), basis = new THREE.Matrix4();
  const UP = V(0, 1, 0);
  function turnRig(o: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
    out.copy(o.quaternion);
    for (let p = o.parent; p && p !== rig; p = p.parent) out.premultiply(p.quaternion);
    return out;
  }
  function placeRig(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    out.copy(o.position);
    for (let p = o.parent; p && p !== rig; p = p.parent) out.applyQuaternion(p.quaternion).add(p.position);
    return out;
  }
  /** Give a bone this rotation in the rig's frame, or part of the way to it. */
  function setRig(o: THREE.Object3D, q: THREE.Quaternion, part = 1): void {
    q3.copy(turnRig(o.parent!, q2).invert().multiply(q));
    if (part >= 1) o.quaternion.copy(q3); else o.quaternion.slerp(q3, part);
  }
  /** Point a bone (they all run along their y) that way, with no more twist than it needs. */
  function turnTo(o: THREE.Object3D, dir: THREE.Vector3): void {
    v1.copy(dir).normalize().applyQuaternion(turnRig(o.parent!, q2).invert());
    o.quaternion.premultiply(q1.setFromUnitVectors(v2.copy(UP).applyQuaternion(o.quaternion), v1));
  }
  const facing = (y: THREE.Vector3, x: THREE.Vector3, out: THREE.Quaternion) => out.setFromRotationMatrix(basis.makeBasis(x, y, v3.crossVectors(x, y)));

  // --- the clips, cut in two at the waist so a cut can take the arms and leave the legs running
  const mixer = new THREE.AnimationMixer(rig);
  interface Layer { upper: THREE.AnimationAction; lower: THREE.AnimationAction; duration: number }
  const layer = (upper: THREE.AnimationClip, lower: THREE.AnimationClip): Layer => {
    const l = { upper: mixer.clipAction(upper), lower: mixer.clipAction(lower), duration: upper.duration };
    for (const a of [l.upper, l.lower]) { a.play(); a.timeScale = 0; a.setEffectiveWeight(0); }
    return l;
  };
  const setTime = (l: Layer, t: number) => { l.upper.time = l.lower.time = t; };
  const setWeight = (l: Layer, w: number) => { l.upper.setEffectiveWeight(w); l.lower.setEffectiveWeight(w); };
  const layers = {} as Record<State, Layer>;
  for (const name of CLIPS) {
    const clip = THREE.AnimationClip.findByName(gltf.animations, name);
    if (!clip) throw new Error(`courier.glb: no clip ${name}`);
    const half = (names: readonly string[]) => new THREE.AnimationClip(name + names.length, clip.duration, clip.tracks.filter((t) => names.includes(t.name.split('.')[0])));
    layers[name] = layer(half(UPPER), half(LOWER));
  }
  // the drawn poses: the falling pose with its bones turned to the directions above
  for (const [name, aims] of Object.entries(POSES) as [keyof typeof POSES, Aim][]) {
    setWeight(layers.air, 1);
    mixer.update(0);
    // the mixer writes a bone only when its own result changes, so what is turned by hand is always put back
    const was = [...bone.values()].map((b) => ({ b, q: b.quaternion.clone(), p: b.position.clone() }));
    for (const [b, x, y, z] of aims) turnTo(B(b), V(x, y, z));
    if (name === 'slide') { // down until the lowest of it is on the ground under the slide's lean
      const back = q1.setFromAxisAngle(V(1, 0, 0), -SLIDE_PITCH).clone(), hips = B('hips');
      const low = Math.min(...([['footL', ankle], ['footR', ankle * 0.7], ['shinR', 0.06], ['hips', 0.13]] as const).map(([b, r]) => {
        const p = placeRig(B(b), V());
        return p.sub(V(0, hipY, 0)).applyQuaternion(back).y + hipY - r;
      }));
      hips.position.y -= low / Math.cos(SLIDE_PITCH);
    }
    const still = (names: readonly string[]) => new THREE.AnimationClip(name + names.length, 1, names.flatMap((n): THREE.KeyframeTrack[] => {
      const turn = new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0], B(n).quaternion.toArray());
      return n === 'hips' ? [turn, new THREE.VectorKeyframeTrack('hips.position', [0], B(n).position.toArray())] : [turn];
    }));
    const upper = still(UPPER), lower = still(LOWER);
    for (const w of was) { w.b.quaternion.copy(w.q); w.b.position.copy(w.p); }
    layers[name] = layer(upper, lower);
  }
  setWeight(layers.air, 0);

  // How fast the run's planted foot goes back at each point of its cycle (m per cycle; 0: neither foot is down), so
  // that the clip can be run at the pace that keeps that foot still on the ground.
  const STEPS = 120;
  const planted = new Float32Array(STEPS);
  let flight = 0, contact = 0; // parts of the cycle in the air, and m gone in the rest
  {
    setWeight(layers.run, 1);
    const feet = [B('toesL'), B('toesR')], ys: number[][] = [[], []], zs: number[][] = [[], []];
    for (let i = 0; i < STEPS; i++) {
      setTime(layers.run, (i / STEPS) * layers.run.duration);
      mixer.update(0);
      feet.forEach((f, k) => { placeRig(f, v1); ys[k].push(v1.y); zs[k].push(v1.z); });
    }
    const low = Math.min(...ys[0], ...ys[1]);
    for (let i = 0; i < STEPS; i++) {
      const a = (i + STEPS - 2) % STEPS, b = (i + 2) % STEPS, k = ys[0][i] < ys[1][i] ? 0 : 1;
      const back = ((zs[k][a] - zs[k][b]) * STEPS) / 4;
      if (ys[k][i] < low + 0.05 && back > 0.4) { planted[i] = back; contact += back / STEPS; } else flight += 1 / STEPS;
    }
    setWeight(layers.run, 0);
  }
  let runPhase = 0, backward = false; // backward: the run is played in reverse
  function stepRun(dt: number, stride: number): void {
    const cycle = contact / Math.max(stride, 0.1);
    const air = flight / Math.max(0.12, STEP_CYCLE * Math.max(1, 1.5 - stride / 18) - cycle); // cycles/s off the ground
    let left = Math.min(dt, 0.1);
    while (left > 1e-6) {
      const h = Math.min(left, 1 / 960), back = planted[Math.floor(runPhase * STEPS) % STEPS];
      const step = h * (back ? stride / back : Math.min(air, stride * 1.2));
      runPhase = (runPhase + (backward ? 1 - step : step)) % 1;
      left -= h;
    }
  }

  // --- the hands
  const fingers = (['L', 'R'] as const).map((s) => ({
    grip: -1, side: s === 'L' ? 1 : -1,
    joints: ['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap((f) => [1, 2, 3].map((j) => { const o = named(`${f}${j}${s}`); return { o, rest: o.quaternion.clone(), thumb: f === 'thumb', j: j - 1 }; })),
  }));
  function closeHand(h: (typeof fingers)[number], grip: number): void {
    if (Math.abs(grip - h.grip) < 0.01) return;
    h.grip = grip;
    for (const { o, rest, thumb, j } of h.joints) {
      const [a, b] = thumb ? [FINGERS.thumbLoose[j], FINGERS.thumbFist[j]] : [FINGERS.loose[j], FINGERS.fist[j]];
      o.quaternion.copy(rest).multiply(q1.setFromAxisAngle(v1.set(0, 0, 1), -h.side * (a + (b - a) * grip) * RAD));
    }
  }

  const shoulder = V(), wrist = V(), reachTo = V(), bendAt = V(), across = V(), handTurn = new THREE.Quaternion(), palm = V();
  /** Solve an arm so that its fist closes on the pole at `at`, the pole running along `tip` on the thumb's side. Returns
   *  the hand's rotation in `handTurn`. */
  function hold(s: 'L' | 'R', at: THREE.Vector3, tip: THREE.Vector3, elbow: Vec, part: number): void {
    const side = s === 'L' ? 1 : -1;
    placeRig(B(`upperarm${s}`), shoulder);
    reachTo.copy(at).sub(shoulder).normalize();
    for (let i = 0; i < 3; i++) {
      // the hand lies across the pole, as near as it can to the way the forearm comes
      v1.copy(reachTo).addScaledVector(tip, -reachTo.dot(tip)).normalize();
      handTurn.setFromRotationMatrix(basis.makeBasis(v2.crossVectors(v1, tip), v1, tip));
      palm.set(side * GRIP.palm, GRIP.along, 0).applyQuaternion(handTurn);
      wrist.copy(at).sub(palm);
      const a = length.upper, b = length.fore, d = Math.min(wrist.distanceTo(shoulder), (a + b) * 0.995);
      v1.copy(wrist).sub(shoulder).normalize();
      const along = (a * a - b * b + d * d) / (2 * d), out = Math.sqrt(Math.max(0, a * a - along * along));
      bendAt.set(...elbow).addScaledVector(v1, -v1.dot(bendAt)).normalize();
      bendAt.multiplyScalar(out).addScaledVector(v1, along).add(shoulder); // the elbow
      wrist.copy(shoulder).addScaledVector(v1, d);
      reachTo.copy(wrist).sub(bendAt).normalize();
    }
    v1.copy(bendAt).sub(shoulder).normalize();
    across.crossVectors(v1, reachTo);
    if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
    across.normalize();
    setRig(B(`upperarm${s}`), facing(v1, across, q1), part);
    setRig(B(`forearm${s}`), facing(v1.copy(reachTo), across, q1), part);
    setRig(B(`hand${s}`), handTurn, part);
  }
  /** The forearm turns half as far as the hand does. */
  function twistForearm(s: 'L' | 'R'): void {
    const h = B(`hand${s}`).quaternion, f = B(`foretwist${s}`);
    const l = Math.hypot(h.y, h.w) || 1, k = h.w < 0 ? -1 : 1;
    f.quaternion.set(0, (h.y / l) * k, 0, (h.w / l) * k).slerp(q1.identity(), 0.5).normalize();
  }

  // --- the scarf's end: five links on a string, blown by the way the body goes
  const LINKS = 5, HANG = 0.1;
  const scarf = Array.from({ length: LINKS }, (_, i) => ({ o: named(`scarf${i + 1}`), p: V(0, -HANG * (i + 1), 0), v: V() }));
  const chestTurn = new THREE.Quaternion(), hipTurn = new THREE.Quaternion(), backs = scarf.map(() => new THREE.Quaternion()), wind = V(), rootTurn = new THREE.Quaternion(), rest = V();
  function blowScarf(dt: number, pose: BodyPose, clock: number): void {
    lean.getWorldQuaternion(rootTurn);
    chestTurn.copy(rootTurn).multiply(turnRig(B('chest'), q1));
    wind.set(-pose.vx, -pose.vy, -pose.vz);
    const speed = wind.length();
    if (speed > 30) wind.multiplyScalar(30 / speed);
    const flap = 0.6 + Math.min(speed, 30) * 0.2;
    // the back each link lies on: the chest's by the neck, the hips' at the waist
    hipTurn.copy(rootTurn).multiply(turnRig(B('hips'), q1));
    backs.forEach((b, i) => b.slerpQuaternions(chestTurn, hipTurn, i / (LINKS - 1)));
    const steps = dt > 0 ? Math.max(1, Math.ceil(dt * 120)) : 0, h = steps ? Math.min(dt, 0.1) / steps : 0;
    for (let n = 0; n < steps; n++) {
      const t = clock - (steps - n - 1) * h;
      scarf.forEach((l, i) => {
        v1.set(Math.sin(t * 9.1 - i * 1.25), 0.6 * Math.sin(t * 7.3 - i * 1.05 + 1), Math.cos(t * 8.3 - i * 1.4)).multiplyScalar(flap * (0.4 + 0.25 * i)).add(wind);
        l.v.addScaledVector(v1.sub(l.v), 1 - Math.exp(-7 * h));
        l.v.y -= 9.8 * h;
        v2.copy(l.p);
        l.p.addScaledVector(l.v, h);
        // each link hangs from the one above, and stays behind the back, clear of the jet
        const from = i ? scarf[i - 1].p : v3.set(0, 0, 0);
        l.p.sub(from).setLength(HANG).add(from).applyQuaternion(q2.copy(backs[i]).invert());
        const down = clamp01(-l.p.y / 0.4);
        l.p.z = Math.min(l.p.z, -0.012 - 0.03 * down);
        if (l.p.z > -0.16) l.p.x = Math.max(l.p.x, 0.012 + 0.02 * down);
        l.p.applyQuaternion(backs[i]);
        l.v.copy(l.p).sub(v2).divideScalar(h).clampLength(0, 45);
      });
    }
    // the links' bones, whose rest is to hang straight down
    q3.copy(rootTurn).invert();
    for (let i = 0; i < LINKS; i++) {
      v1.copy(scarf[i].p);
      if (i) v1.sub(scarf[i - 1].p);
      v1.normalize().applyQuaternion(q3); // in the rig's frame
      const parent = i ? scarf[i - 1].o : B('chest');
      turnRig(parent, q2);
      rest.set(0, -1, 0).applyQuaternion(q2);
      q1.setFromUnitVectors(rest, v1).multiply(q2);
      scarf[i].o.quaternion.copy(q2.invert()).multiply(q1);
    }
  }

  // --- every frame
  const weight = Object.fromEntries(STATES.map((s) => [s, s === 'idle' ? 1 : 0])) as Record<State, number>;
  let clock = 0, stateTime = 0, state: GearAction = 'run', under: GearAction = 'run';
  let cutWeight = 0, kind: GearSlash['kind'] = 'right', progress = 0, flare = 0, burn = 0, dive = 0, legs = 0;
  const turned = ['hips', 'spine1', 'spine2', 'chest', 'head', 'thighL', 'thighR', 'upperarmL', 'forearmL', 'handL', 'upperarmR', 'forearmR', 'handR'].map((n) => ({ b: B(n), q: B(n).quaternion.clone() })); // bones turned past the clips
  const grip = V(...CARRY.idle.at), tip = V(...CARRY.idle.tip).normalize(), at = V(), toward = V(), cutAt = V(), cutTip = V(), other = V(), pivot = V();
  let slid = CARRY.idle.slide;

  function update(dt: number, pose: BodyPose, action: GearAction, slash: GearSlash | null, gassing: boolean, first: boolean): void {
    clock += dt;
    headless = first;
    if (action !== 'slash') under = action;
    else { // the driver only says it is cutting: standing on something leaves no fall speed at all
      const standing = under === 'run' || under === 'slide' || under === 'land';
      if (standing && Math.abs(pose.vy) > 3) under = 'air';
      else if (Math.abs(pose.vy) < 1e-3) under = 'run';
    }
    if (under !== state) { state = under; stateTime = 0; } else stateTime += dt;

    // the body's state, and the weights easing to it
    const running = state === 'wallrun' || state === 'run';
    const pace = running ? smooth(0.3, 2.5, pose.stride) : 0;
    let sum = 0;
    for (const s of STATES) {
      const to = s === 'run' ? pace : s === 'idle' ? (running ? 1 - pace : 0) : s === state ? 1 : 0;
      weight[s] += (to - weight[s]) * ease(s === 'land' || s === 'dash' ? 26 : 14, dt);
      sum += weight[s];
    }
    if (slash) { kind = slash.kind; progress = slash.progress; }
    cutWeight += ((slash ? 1 : 0) - cutWeight) * ease(slash ? 30 : 11, dt);
    if (cutWeight < 0.002) cutWeight = 0;

    // in first person the trunk faces the look, whichever way the run goes: the legs turn to it, or step backwards
    let legsTo = 0;
    if (first && state === 'run' && pose.stride > 0.3) {
      const off = Math.atan2(pose.vx, pose.vz) - pose.yaw, way = Math.atan2(Math.sin(off), Math.cos(off));
      if (backward ? Math.abs(way) < 1.4 : Math.abs(way) > 1.75) backward = !backward;
      legsTo = Math.max(-1.2, Math.min(1.2, backward ? way - Math.sign(way) * Math.PI : way));
    } else backward = false;
    legs += (legsTo - legs) * ease(12, dt);

    stepRun(dt, pose.stride);
    setTime(layers.run, runPhase * layers.run.duration);
    setTime(layers.idle, clock % layers.idle.duration);
    setTime(layers.air, clock % layers.air.duration);
    if (state === 'land') setTime(layers.land, Math.min(LANDING.from + stateTime * LANDING.rate, layers.land.duration - 0.01));
    for (const s of STATES) setWeight(layers[s], weight[s] / sum);
    for (const { b, q } of turned) b.quaternion.copy(q); // as the mixer left them
    mixer.update(0);
    for (const { b, q } of turned) q.copy(b.quaternion);

    if (Math.abs(legs) > 0.01) {
      turnRig(B('spine1'), hipTurn);
      B('hips').quaternion.premultiply(q1.setFromAxisAngle(UP, legs));
      setRig(B('spine1'), hipTurn);
    }
    // the legs sway on a cable
    const hanging = (weight.hookLeft + weight.hookRight + weight.hookBoth + weight.air * 0.6) / sum;
    if (hanging > 0.01) {
      const s = Math.sin(clock * 2.6) * 0.08 * hanging;
      B('thighL').quaternion.multiply(q1.setFromAxisAngle(v1.set(1, 0, 0), s));
      B('thighR').quaternion.multiply(q1.setFromAxisAngle(v1.set(1, 0, 0), -s * 0.8));
    }
    // the hand on the left reel is held out below the eyes in first person: up on the line, the arm would hide the view
    const holding = first ? (weight.hookLeft + weight.hookBoth) / sum : 0;
    if (holding > 0.01) for (const [n, x, y, z] of HOLD_LOW) {
      const q = B(n).quaternion;
      hipTurn.copy(q);
      turnTo(B(n), pivot.set(x, y, z));
      q1.copy(q);
      q.copy(hipTurn).slerp(q1, holding);
    }
    // the trunk turns into a cut, a third at each joint; the head keeps on what is ahead
    const cut = CUTS[kind], twist = curve(cut.turn, progress) * cutWeight, bow = kind === 'down' ? smooth(0.35, 0.85, progress) * 0.5 * cutWeight : 0.12 * cutWeight;
    if (cutWeight) {
      for (const n of ['spine1', 'spine2', 'chest']) B(n).quaternion.premultiply(q1.setFromAxisAngle(v1.set(0, 1, 0), twist / 3)).multiply(q1.setFromAxisAngle(v1.set(1, 0, 0), bow / 3));
      B('head').quaternion.premultiply(q1.setFromAxisAngle(v1.set(0, 1, 0), -twist * 0.7)).multiply(q1.setFromAxisAngle(v1.set(1, 0, 0), -bow * 0.5));
    }

    // pitch + leans back and roll + to the right, as the driver writes them; a dash dives forward by itself
    dive += ((state === 'dash' ? 1.05 : state === 'air' ? Math.min(0.35, pose.wind * 0.4) : 0) - dive) * ease(14, dt);
    root.position.set(pose.x, pose.y, pose.z);
    root.rotation.y = pose.yaw;
    lean.rotation.set(-pose.pitch + dive, running ? 0 : twist * 0.8, pose.roll);

    // the pole: carried in the right hand by state, or swung in both
    at.set(0, 0, 0);
    toward.set(0, 0, 0);
    let slide = 0;
    for (const s of STATES) {
      const c = CARRY[first && s === 'idle' ? 'run' : s], w = weight[s] / sum; // upright, the pole would be out of one's own sight
      at.addScaledVector(v1.set(...c.at), w);
      toward.addScaledVector(v1.set(...c.tip).normalize(), w);
      slide += c.slide * w;
    }
    at.z += Math.sin(runPhase * Math.PI * 2 + 0.5) * 0.07 * (weight.run / sum);
    if (toward.lengthSq() > 1e-4) tip.copy(toward.normalize());
    slid = slide * (1 - cutWeight);
    grip.copy(at).add(placeRig(B('upperarmR'), v1));
    if (cutWeight) {
      placeRig(B('chest'), pivot);
      const a = curve(cut.round, progress) * RAD;
      if (kind === 'down') {
        const g = Math.max(-0.75, Math.min(0.95, a * 0.42));
        cutTip.set(-0.06, Math.sin(a), Math.cos(a)).normalize();
        cutAt.set(-BESIDE, 0.02 + Math.sin(g) * 0.36, Math.cos(g) * 0.4).add(pivot);
      } else {
        const g = a * 0.42, up = 0.16 - 0.32 * smooth(0.3, 0.8, progress) + 0.12 * smooth(0.8, 1, progress);
        cutTip.set(Math.sin(a) * Math.cos(up), Math.sin(up), Math.cos(a) * Math.cos(up)).normalize();
        cutAt.set(Math.sin(g) * 0.36 - BESIDE * Math.max(0, Math.cos(a)), -0.08, Math.cos(g) * 0.38).add(pivot);
      }
      grip.lerp(cutAt, cutWeight);
      tip.lerp(cutTip, cutWeight).normalize();
    }
    hold('R', grip, tip, cutWeight > 0.5 ? [-0.7, -0.7, 0.1] : [-0.45, -0.5, -0.75], 1);
    cutter.quaternion.setFromUnitVectors(UP, tip);
    cutter.position.copy(wrist).add(palm).addScaledVector(tip, -slid);
    if (cutWeight) hold('L', other.copy(wrist).add(palm).addScaledVector(tip, LOWER_HAND), tip, [0.7, -0.7, 0.1], cutWeight);
    twistForearm('L');
    twistForearm('R');
    closeHand(fingers[0], Math.max(cutWeight, (weight.hookLeft + weight.hookBoth) / sum, 0.55 * (weight.run / sum)));
    closeHand(fingers[1], 1);

    // the arc flickers, and stretches while it cuts; the jet burns with the gas, harder in a dash
    const live = slash?.live ?? false;
    flare += ((live ? 1 : slash ? 0.4 : 0) - flare) * ease(30, dt);
    arc.update(clock, flare);
    burn += ((state === 'dash' ? 1.35 : gassing ? 1 : 0) - burn) * ease(gassing || state === 'dash' ? 24 : 12, dt);
    flame.update(clock, burn);
    blowScarf(dt, pose, clock);

    if (dt > 0) {
      let now: { in: THREE.Vector3; out: THREE.Vector3 } | null = null;
      if (live) {
        root.updateMatrixWorld(true);
        now = { in: root.worldToLocal(cutter.localToWorld(V(0, 0.75, 0))), out: root.worldToLocal(cutter.localToWorld(V(0, ARC.at + 0.2, 0))) };
        root.worldToLocal(B('chest').getWorldPosition(pivot));
      }
      trail.update(dt, now, pivot);
    }
  }

  return {
    root, launcherL: named('launcherL'), launcherR: named('launcherR'), update,
    eyes(look, at, up) {
      B('head').getWorldPosition(at);
      up.set(0, 1, 0).applyQuaternion(lean.getWorldQuaternion(rootTurn));
      const flat = Math.hypot(look.x, look.z) || 1, far = (EYES.ahead + EYES.bent * (look.y < 0 ? look.y ** 4 : 0)) / flat;
      at.addScaledVector(up, EYES.up);
      at.x += look.x * far;
      at.z += look.z * far;
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(rig);
      root.removeFromParent();
      for (const m of parts) {
        m.geometry.dispose();
        if (m instanceof THREE.SkinnedMesh) m.skeleton.dispose();
      }
      for (const m of Object.values(look)) {
        for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap]) t?.dispose();
        m.dispose();
      }
      for (const x of [arc, flame, trail]) x.dispose();
    },
  };
}
