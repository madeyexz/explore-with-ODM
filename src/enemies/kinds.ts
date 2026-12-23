// The three kinds of hollow: their bones, the scrap on each, what is solid, where the cores are bolted and how they move.
// Everything is written at scale 1 with +z ahead. A limb bone starts at its joint and runs down its own -y; +z is the
// side its joint bends to.
import * as THREE from 'three';
import { Kit, S, worn, type Skin, type V3 } from './kit';
import { seeded } from './rng';

export type KindName = 'strider' | 'hauler' | 'lantern';

export interface Solid { bone: number; a: V3; b: V3; r: number } // a capsule (a = b: a ball)
export interface CoreSpec {
  bone: number; at: V3; out: V3; r: number;
  /** What goes when it breaks. */
  leg?: number; arm?: true; neck?: true; back?: true; hip?: true;
  drops: number[]; // extras
}
export interface LegSpec { hip: V3; home: V3; pole: V3; l1: number; l2: number; ankle: number }
/** Scrap hung on a bone: bolted on, dangling on a joint, or one of the lamp's shutters. */
export interface ExtraSpec { parent: number; at: V3; turn: V3; type: 'fixed' | 'hang' | 'shutter'; length: number; side: number }
export interface Tuning {
  speed: number; turn: number; radius: number; stride: number; lift: number; swing: number; // m/s, rad/s, m, m, m, s
  stop: number; // m from the target it halts at
  cooldown: number; // s between attacks
}
export interface Kind {
  name: KindName;
  height: number; // m at scale 1
  scale: [number, number];
  rest: number; // m the body rides above the feet
  tune: Tuning;
  legs: LegSpec[];
  arm: { shoulder: V3; l1: number; l2: number; rest: V3; pole: V3 } | null; // `rest`: the hand, from the ground under the body
  torso: V3; neck: V3; head: V3; // each joint in the bone below it
  stoop: number; // rad the torso leans on
  lamp: { at: V3; r: number };
  extras: ExtraSpec[];
  solids: Solid[];
  cores: CoreSpec[];
  bones: number;
  geometry: THREE.BufferGeometry;
}

// bones: 0 body, 1 torso, 2 neck, 3 head, three for each leg, two for the arm, then the extras
export const BODY = 0, TORSO = 1, NECK = 2, HEAD = 3;
export const thigh = (leg: number) => 4 + leg * 3;
export const armBone = (legs: number) => 4 + legs * 3;

const same = (bone: number, p: V3, r: number): Solid => ({ bone, a: p, b: p, r });
const limb = (bone: number, a: V3, b: V3, r: number): Solid => ({ bone, a, b, r });

function toes(k: Kit, foot: number, ankle: number, size: number, skin: Skin): void {
  k.on(foot).joint([0, 0, 0], size * 0.34, size * 0.6, S.zinc);
  k.pipe([0, 0, 0], [0, -ankle * 0.8, 0], size * 0.17, S.steel, 12);
  k.drum([0, -ankle * 0.45, 0], size * 0.36, 0.12, S.iron, { sides: 18, caps: 7 });
  for (const [x, z] of [[-0.75, 1], [0.75, 1], [0, -1.05]]) {
    k.beam([0, -ankle * 0.35, 0], [x * size, -ankle + size * 0.13, z * size], size * 0.2, skin);
    k.box([x * size, -ankle + size * 0.08, z * size], [size * 0.62, size * 0.16, size * 0.72], worn(S.iron, 0.6), [0, Math.atan2(x, z), 0]);
    k.fine(() => {
      k.bar([0, -ankle * 0.1, 0], [x * size * 0.62, -ankle * 0.62, z * size * 0.62], size * 0.07, S.steel);
      k.box([x * size, -ankle + size * 0.18, z * size], [size * 0.3, size * 0.06, size * 0.3], S.zinc, [0, Math.atan2(x, z), 0]);
    });
  }
}

/** The ram that works a limb: a painted cylinder and its bright rod, from a to b. */
function ram(k: Kit, a: V3, b: V3, r: number, skin: Skin): void {
  const p = (u: number): V3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u], d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  k.pipe(a, p(0.58), r, skin, 14, 3).pipe(p(0.55), b, r * 0.55, S.steel, 10);
  k.fine(() => { k.flange(p(0.58), d, r * 1.35, S.zinc, 0.07); k.pipe([a[0] + r * 1.3, a[1], a[2]], [p(0.5)[0] + r * 1.3, p(0.5)[1], p(0.5)[2]], 0.03, S.steel, 5); });
}

/** Tall and thin: stilts of girder and fire escape whose knees bend back, a crooked duct for a spine, a sail of blank billboard. */
function strider(): Kind {
  const k = new Kit(seeded(11));
  const L1 = 13.5, L2 = 14, ankle = 1.4;
  const E = armBone(2), SAIL = E, LADDER = E + 1, TARP = E + 2, HIP_TANK = E + 3, CHAIN = E + 4;

  k.on(BODY);
  for (const z of [-0.42, 0.42]) k.beam([-3.4, 0, z], [3.4, 0, z], 0.5, S.iron);
  for (const x of [-1.9, 0, 1.9]) k.box([x, 0, 0], [0.12, 0.8, 1.5], S.rust);
  k.airUnit(2.5, 1.9, 2.4, S.cream);
  for (const x of [-2.6, 2.6]) k.joint([x, 0, 0], 1.15, 1.1, S.zinc);
  k.duct([-1.6, 0.4, 1.45], [1.7, -0.7, 1.45], 0.55, 3, S.verdigris);
  k.at([-0.2, 1.05, -2.1], [0, 0, 0], () => k.landing(3.2, 1.2, S.black));
  for (const x of [-1.6, 1.2]) k.bar([x, 1.05, -2.5], [x * 0.8, -0.3, -0.5], 0.09, S.black);
  k.bundle([-2.4, 0.9, -0.7], [2.2, 0.8, -0.8], 0.9, 5).bundle([2.6, 0.9, 0.5], [0.6, 1.3, 1.1], 0.4, 4);
  k.mount([3.9, -0.1, 0.35], [1, 0, 0.25], 1.05);

  k.on(TORSO);
  k.duct([0, 0, 0], [0.55, 4.1, -0.45], 1.6, 3, S.zinc);
  k.duct([0.55, 4.1, -0.45], [-0.4, 8.3, 0.25], 1.3, 4, S.pale);
  k.at([-0.75, 0, -1.05], [0.02, 0.3, 0.05], () => k.girder(0, 8.4, 0.95, 0.8, 9, S.red, S.iron));
  k.beam([-3.6, 7.2, -0.2], [3.4, 8.1, -0.2], 0.5, S.rust);
  for (const [a, b] of [[[-3.3, 7.2, -0.2], [0.3, 3.4, -0.4]], [[3.1, 8, -0.2], [0.6, 4.4, -0.4]]] as [V3, V3][]) k.pipe(a, b, 0.09, S.iron, 8);
  k.pipe([1.1, 0.2, 0.8], [1.2, 7.7, 0.4], 0.16, S.verdigris, 10);
  k.fine(() => { for (const y of [1.6, 3.4, 5.2, 6.9]) k.flange([1.1 + y * 0.013, y, 0.8 - y * 0.053], [0.013, 1, -0.053], 0.27, S.rust); });
  k.at([0.35, 8, 0.62], [-0.02, 0, 0.02], () => k.ladder(7.4, S.black, true));
  k.at([-0.62, 5.7, 0.5], [0, -0.5, 0], () => k.sheet(1.1, 2.1, S.zinc, { ribs: true, tear: 0.4, curl: 0.5 }));
  k.bundle([-0.9, 7.9, -0.9], [-0.7, 0.3, -0.5], -0.35, 5).bundle([2.9, 8, -0.3], [0.5, 6.3, -0.9], 0.8, 4);
  k.mount([-1.3, 4.7, -2.2], [-0.2, 0, -1], 1.05);

  k.on(NECK).joint([0, 0, 0], 0.72, 1.3, S.zinc);
  k.duct([0, 0, 0], [0.5, 1.5, 0.7], 0.85, 3, S.zinc);
  k.duct([0.5, 1.5, 0.7], [0.8, 1.9, 1.9], 0.78, 2, S.zinc);
  k.bundle([-0.5, 0.2, -0.3], [0.4, 2, 1.7], 0.45, 5);

  k.on(HEAD).at([0, -1.5, 0], [0.16, 0, 0.3], () => {
    k.tank(1.75, 3.1, S.wood, S.rust, S.zinc);
    k.at([-1.82, 3, -0.1], [0, -Math.PI / 2, 0], () => k.ladder(2.8, S.black));
  });
  k.bezel([-0.1, 0.1, 1.75], 1.05, S.red);
  k.mount([0.5, -2.35, 0.35], [0.25, -1, 0.15], 0.95);

  for (let leg = 0; leg < 2; leg++) {
    const T = thigh(leg);
    k.on(T).joint([0, 0, 0], 0.95, 1.5, S.rust);
    k.girder(-0.6, -L1 + 0.5, 1.45, 1.05, 12, leg ? S.zinc : S.red, S.iron);
    if (leg) k.duct([0, -2.4, 0], [0, -8.2, 0], 0.95, 4, S.cream);
    else k.at([0.95, -1.6, -0.3], [0, Math.PI / 2, 0], () => k.stairs(9.6, 0.9, S.black));
    ram(k, [0, -4.6, -1.05], [0, -L1 + 0.3, -0.95], 0.2, S.yellow);
    k.bundle([-0.5, -0.4, 0.7], [-0.4, -L1 + 0.4, 0.6], -0.15, 4);
    k.on(T + 1).joint([0, 0, 0], 1.0, 1.7, S.zinc);
    k.girder(-0.7, -8.6, 1.05, 0.85, 9, leg ? S.red : S.zinc, S.iron);
    k.pipe([0, -7.8, 0], [0, -L2, 0], 0.32, S.steel, 16);
    k.pipe([0, -0.6, -0.75], [0, -10.4, -0.45], 0.1, S.verdigris, 8);
    k.box([0, -8.9, 0], [1.2, 0.5, 1.2], S.rust);
    k.fine(() => { k.flange([0, -10.6, 0], [0, 1, 0], 0.5, S.zinc); k.flange([0, -12.6, 0], [0, 1, 0], 0.42, S.rust); });
    k.at([0, -3.2, 0.58], [0, 0, 0], () => k.sheet(0.95, 2.4, leg ? S.cream : S.verdigris, { ribs: !leg, tear: 0.35, curl: 0.35 }));
    toes(k, T + 2, ankle, 2.2, S.rust);
  }
  k.on(thigh(0) + 1).mount([0, 0.1, 1.55], [0, 0, 1], 1.1);

  k.on(SAIL).billboard(7, 4.6, S.cream);
  k.on(LADDER).stairs(10.5, 0.9, S.black).at([0, -5.2, 0.55], [0, 0, 0], () => k.landing(1.7, 1.1, S.black));
  k.on(TARP).tarp(3.4, 6.6, S.blueTarp);
  k.on(HIP_TANK).at([0, -1, 0], [0, 0, 0], () => k.tank(0.95, 1.9, S.blue, S.rust, S.rust));
  k.on(CHAIN).chain(3.1).on(CHAIN + 1).chain(2.6, true).on(CHAIN + 2).chain(3.4);

  const solids: Solid[] = [
    limb(BODY, [-3, 0, 0], [3, 0, 0], 1.3),
    limb(TORSO, [0, 0.5, 0], [0.55, 4.1, -0.5], 1.15), limb(TORSO, [0.55, 4.1, -0.5], [-0.4, 8.3, 0.2], 1), limb(TORSO, [-3.5, 7.2, -0.2], [3.3, 8.1, -0.2], 0.45),
    limb(NECK, [0, 0, 0], [0.8, 1.9, 1.7], 0.6), limb(HEAD, [0.2, -0.7, 0], [-0.4, 1.4, 0.2], 1.85),
    limb(SAIL, [-2.4, 0, 0.1], [2.4, 0, 0.1], 1.9), limb(LADDER, [0, 0, 0.3], [0, -10.4, 0.3], 0.7), same(HIP_TANK, [0, 0, 0], 1.15),
  ];
  for (let leg = 0; leg < 2; leg++) {
    const T = thigh(leg);
    solids.push(limb(T, [0, 0, 0], [0, -L1, 0], 0.85), limb(T + 1, [0, 0, 0], [0, -L2, 0], 0.7), limb(T + 2, [0, -0.7, -1.4], [0, -0.8, 1.6], 0.8));
  }
  return {
    name: 'strider', height: 40, scale: [0.92, 1.1], rest: 25.6,
    tune: { speed: 9, turn: 0.95, radius: 4.5, stride: 12.5, lift: 3.4, swing: 0.85, stop: 7.5, cooldown: 2.4 },
    legs: [-1, 1].map((x) => ({ hip: [x * 2.6, 0, 0], home: [x * 3, 0, 0], pole: [x * 0.12, 0, -1], l1: L1, l2: L2, ankle })),
    arm: null,
    torso: [0, 0.9, 0], neck: [-0.4, 8.3, 0.25], head: [0.8, 2.2, 2.2], stoop: 0.07,
    lamp: { at: [-0.1, 0.1, 2.28], r: 1.0 },
    extras: [
      { parent: TORSO, at: [2.9, 5.4, -1.35], turn: [0.05, 0.2, -0.09], type: 'fixed', length: 5, side: 0 },
      { parent: TORSO, at: [-3.5, 7.1, -0.2], turn: [0, 0, 0], type: 'hang', length: 10.5, side: 0 },
      { parent: TORSO, at: [1.9, 7.8, 0.3], turn: [0, 0, 0], type: 'hang', length: 6.6, side: 0 },
      { parent: BODY, at: [3.7, 2, -0.7], turn: [0, 0, 0.12], type: 'fixed', length: 2, side: 0 },
      { parent: BODY, at: [-1.1, -0.6, -1], turn: [0, 0, 0], type: 'hang', length: 3, side: 0 },
      { parent: CHAIN, at: [0, -3, 0], turn: [0, 0.6, 0], type: 'hang', length: 3.4, side: 0 },
      { parent: TORSO, at: [-1.7, 7.35, -0.2], turn: [0, 0, 0], type: 'hang', length: 3.3, side: 0 },
    ],
    solids,
    cores: [
      { bone: thigh(0) + 1, at: [0, 0.1, 1.55], out: [0, 0, 1], r: 1.1, leg: 0, drops: [] },
      { bone: BODY, at: [3.9, -0.1, 0.35], out: [1, 0, 0.25], r: 1.05, hip: true, drops: [3] },
      { bone: TORSO, at: [-1.3, 4.7, -2.2], out: [-0.2, 0, -1], r: 1.05, back: true, drops: [0] },
      { bone: HEAD, at: [0.5, -2.35, 0.35], out: [0.25, -1, 0.15], r: 0.95, neck: true, drops: [2] },
    ],
    bones: E + 7, geometry: k.build(E + 7),
  };
}

/** Low and wide: a slab of roof on four bowed legs, tanks lying on its back, and one crane arm with an air unit for a fist. */
function hauler(): Kind {
  const k = new Kit(seeded(23));
  const L1 = 4.3, L2 = 4.5, ankle = 1, U = armBone(4), F = U + 1, E = U + 2, BOARD = E, STAIR = E + 1, TARP = E + 2, VENT = E + 3, CHAIN = E + 4;
  const A1 = 6.6, A2 = 7.6;

  k.on(BODY);
  // a piece of roof, torn off with its joists: tar on top, a parapet with zinc coping, the ceiling's sheets still hanging
  k.box([0, 0.35, 0], [8.4, 0.9, 8.6], S.tar);
  k.box([0, -0.4, 0], [7.4, 0.7, 7.6], S.rust);
  for (const x of [-4.15, 4.15]) { k.box([x, 1.05, 0], [0.3, 0.8, 8.9], S.cream); k.box([x, 1.49, 0], [0.46, 0.08, 9.05], S.zinc); }
  for (const z of [-4.3, 4.3]) { k.box([0, 1.05, z], [8.0, 0.8, 0.3], S.cream); k.box([0, 1.49, z], [8.6, 0.08, 0.46], S.zinc); }
  for (const x of [-2.8, -1.4, 0, 1.4, 2.8]) k.beam([x, -1, -4], [x, -1, 4], 0.5, S.iron);
  for (const [x, z, r] of [[-2, 4.3, 0], [1.6, 4.3, 0.1], [4.2, -1.4, Math.PI / 2], [-4.2, 1.7, -Math.PI / 2], [0.8, -4.3, Math.PI]]) k.at([x, 0.02, z], [0, r, 0], () => k.sheet(1.9, 1.5, z === 4.3 ? S.zinc : S.pale, { ribs: true, tear: 0.6, curl: 0.35 }));
  for (const x of [-3.9, 3.9]) for (const z of [-3.1, 3.1]) k.joint([x, -0.5, z], 1.05, 1.5, S.zinc);
  k.duct([-3.6, 0.2, 4.75], [3.6, 0.2, 4.75], 0.8, 5, S.zinc);
  k.at([3.15, 0.8, -1.7], [0, Math.PI / 2, 0], () => k.bulkhead(1.9, 2.45, 1.6, S.verdigris));
  k.drum([3.3, 1.9, 1.5], 1.35, 2.2, S.yellow, { sides: 28 });
  k.drum([3.3, 3.1, 1.5], 1.6, 0.35, S.rust, { sides: 28, caps: 7 });
  k.bundle([1.9, 0.9, 1.4], [-1, 0.95, 4], -0.1, 5).bundle([-3.4, -0.9, 2.6], [3.2, -0.9, 2.2], 1.1, 6).bundle([-3.2, -0.9, -2], [2.6, -0.9, -2.6], 0.8, 4);
  k.mount([3.9, 0.3, -5.2], [0.4, 0, -1], 1);

  k.on(TORSO);
  k.at([-3.7, 1.95, -1], [0, 0, -Math.PI / 2], () => k.tank(1.95, 5.6, S.red, S.rust, S.yellow));
  for (const x of [-2.4, 0.6]) for (const z of [-1, 1]) { k.bar([x, -0.05, -1 + z * 1.6], [x, 1.3, -1 + z * 1.25], 0.2, S.iron); k.beam([x, 0.1, -2.6], [x, 0.1, 0.6], 0.24, S.iron); }
  k.at([-2.3, 0, 2.6], [0.05, 0, 0.08], () => k.tank(1.3, 2.7, S.wood, S.rust, S.zinc));
  k.at([0.5, 0.95, 2.5], [0, 0.1, 0], () => k.airUnit(2.3, 1.7, 2.2, S.cream));
  k.duct([0.6, 1, -3.4], [3.1, 1, -3.4], 0.9, 3, S.zinc);
  k.duct([3.1, 0.6, -3.4], [3.1, 3.2, -3.2], 0.8, 3, S.zinc);
  k.pipe([-3.4, 3.7, 0.2], [1.6, 3.7, 0.2], 0.09, S.verdigris, 8).pipe([1.6, 3.7, 0.2], [2, 0.2, 1], 0.09, S.verdigris, 8);
  k.bundle([-1.2, 3.6, -2], [1.8, 1.2, -3], 0.5, 4).bundle([-1.4, 2.6, 2.4], [0, 1.9, 2.4], 0.35, 3);
  k.mount([-1, 4.35, -1.4], [0, 1, -0.45], 1.05);

  k.on(NECK).joint([0, 0, 0], 0.95, 1.7, S.zinc);
  k.duct([0, 0, 0], [0, 0.3, 1.9], 1.2, 4, S.zinc);
  k.bundle([-0.7, 0.6, -0.4], [-0.5, 0.9, 2.4], 0.3, 4);
  k.on(HEAD).at([0.35, -1.5, 0], [-0.1, 0, 0.36], () => k.tank(1.6, 2.7, S.verdigris, S.rust, S.yellow));
  k.bezel([0, 0, 1.65], 1.1, S.yellow);
  k.mount([0.3, -2.4, 0.3], [0.1, -1, 0.35], 0.85);

  for (let leg = 0; leg < 4; leg++) {
    const T = thigh(leg);
    k.on(T).joint([0, 0, 0], 0.85, 1.5, S.rust);
    k.box([0, -L1 / 2, 0.1], [0.95, L1 - 0.9, 1.05], leg % 3 ? S.yellow : S.red);
    ram(k, [0, -0.5, -0.85], [0, -L1 + 0.2, -0.7], 0.2, S.black);
    k.bundle([0.55, -0.5, 0.3], [0.55, -L1 + 0.3, 0.3], -0.12, 3);
    k.on(T + 1).joint([0, 0, 0], 0.9, 1.6, S.zinc);
    k.beam([0, -0.3, 0], [0, -L2, 0], 0.85, S.rust);
    for (let y = -1; y > -L2 + 0.6; y -= 0.7) k.fine(() => { k.box([0, y, 0], [0.7, 0.05, 0.8], S.iron); });
    k.box([0, -1.6, 0.52], [1.3, 1.9, 0.1], leg % 2 ? S.cream : S.yellow);
    toes(k, T + 2, ankle, 1.45, S.iron);
  }
  k.on(thigh(0) + 1).mount([0, 0.1, 1.35], [0, 0.2, 1], 0.95);

  k.on(U).joint([0, 0, 0], 1.05, 1.7, S.zinc);
  k.girder(-0.7, -A1 + 0.5, 1.45, 1.15, 6, S.yellow, S.iron);
  ram(k, [0, -0.8, 1], [0, -A1 + 0.4, 0.9], 0.21, S.black);
  k.bundle([0.6, -0.6, -0.7], [0.5, -A1 + 0.4, -0.6], -0.2, 5);
  k.on(F).joint([0, 0, 0], 0.98, 1.7, S.zinc);
  k.girder(-0.6, -A2 + 1.4, 1.2, 1, 6, S.yellow, S.iron);
  k.bundle([0.5, -0.4, -0.6], [0.3, -A2 + 1.4, -0.5], -0.2, 4);
  k.at([0, -A2 + 0.2, 0], [0, 0, 0], () => { k.airUnit(3, 2.4, 2.8, S.red); for (const z of [-0.8, 0.8]) k.beam([-1.8, -0.6, z], [1.8, -0.6, z], 0.42, S.iron); });
  k.mount([0, 0.1, 1.45], [0, 0.15, 1], 1);

  k.on(BOARD).billboard(6.4, 2.8, S.pale);
  k.on(STAIR).stairs(4.4, 0.9, S.black);
  k.on(TARP).tarp(4.6, 3.4, S.oliveTarp);
  k.on(VENT).drum([0, 0, 0], 0.42, 1.7, S.zinc, { sides: 16 }).drum([0, 1.1, 0], 0.8, 0.4, S.zinc, { sides: 16, top: 0.1, caps: 1 });
  k.on(CHAIN).chain(2.4, true).on(CHAIN + 1).chain(2);

  const solids: Solid[] = [
    limb(BODY, [-2.9, 0.2, 2.6], [2.9, 0.2, 2.6], 1.8), limb(BODY, [-2.9, 0.2, -2.6], [2.9, 0.2, -2.6], 1.8), limb(BODY, [-2.8, 0.2, 0], [2.8, 0.2, 0], 1.6), limb(BODY, [3.3, 1.6, 1.5], [3.3, 2.7, 1.5], 1.4),
    limb(TORSO, [-2, 1.95, -1], [1.7, 1.95, -1], 2), limb(TORSO, [-2.4, 1, 2.6], [-2.4, 2.4, 2.6], 1.35), same(TORSO, [0.5, 1, 2.5], 1.4), limb(TORSO, [3.1, 1, -3.4], [3.1, 3, -3.2], 0.6),
    limb(NECK, [0, 0, 0], [0, 0.3, 1.9], 0.8), limb(HEAD, [0.2, -0.8, 0], [-0.3, 1.1, -0.1], 1.65),
    limb(U, [0, 0, 0], [0, -A1, 0], 0.95), limb(F, [0, 0, 0], [0, -A2 + 1.2, 0], 0.85), same(F, [0, -A2 + 0.2, 0], 1.8),
    limb(BOARD, [-2.4, 0, 0], [2.4, 0, 0], 1.1), limb(STAIR, [0, 0, 0.4], [0, -4.2, 0.4], 0.7), limb(VENT, [0, -0.6, 0], [0, 1, 0], 0.6),
    limb(BODY, [3.15, 1.5, -1.7], [3.15, 2.5, -1.7], 0.95),
  ];
  for (let leg = 0; leg < 4; leg++) {
    const T = thigh(leg);
    solids.push(limb(T, [0, 0, 0], [0, -L1, 0], 0.85), limb(T + 1, [0, 0, 0], [0, -L2, 0], 0.7), same(T + 2, [0, -0.5, 0.1], 1));
  }
  return {
    name: 'hauler', height: 16, scale: [0.95, 1.18], rest: 6.7,
    tune: { speed: 5.2, turn: 0.8, radius: 5.5, stride: 4.4, lift: 1.3, swing: 0.5, stop: 9, cooldown: 2.1 },
    legs: [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, z]) => ({ hip: [x * 3.9, -0.5, z * 3.1], home: [x * 5.1, 0, z * 4.2], pole: [x, 0.75, z * 0.45], l1: L1, l2: L2, ankle })),
    arm: { shoulder: [3.3, 3.9, 1.5], l1: A1, l2: A2, rest: [4.6, 5.2, 8.6], pole: [0.5, 1, -0.5] },
    torso: [0, 0.85, 0], neck: [-1.9, 0.5, 4.5], head: [0, 0.6, 3], stoop: 0,
    lamp: { at: [0, 0, 2.18], r: 1.05 },
    extras: [
      { parent: BODY, at: [-4.5, 2.6, -1], turn: [0, Math.PI / 2, 0], type: 'fixed', length: 4, side: 0 },
      { parent: BODY, at: [-0.8, 1.2, -4.6], turn: [0, Math.PI, 0], type: 'hang', length: 4.4, side: 0 },
      { parent: TORSO, at: [-3.9, 3.3, -1], turn: [0, Math.PI / 2, 0], type: 'hang', length: 3.4, side: 0 },
      { parent: TORSO, at: [1, 4.3, -0.4], turn: [0, 0, -0.1], type: 'fixed', length: 2, side: 0 },
      { parent: U, at: [0, -5.6, -0.8], turn: [0, 0, 0], type: 'hang', length: 3.1, side: 0 },
      { parent: BODY, at: [-3.4, -0.9, 4.1], turn: [0, 0, 0], type: 'hang', length: 2, side: 0 },
    ],
    solids,
    cores: [
      { bone: thigh(0) + 1, at: [0, 0.1, 1.35], out: [0, 0.2, 1], r: 0.95, leg: 0, drops: [] },
      { bone: F, at: [0, 0.1, 1.45], out: [0, 0.15, 1], r: 1, arm: true, drops: [] },
      { bone: TORSO, at: [-1, 4.35, -1.4], out: [0, 1, -0.45], r: 1.05, back: true, drops: [2, 3] },
      { bone: BODY, at: [3.9, 0.3, -5.2], out: [0.4, 0, -1], r: 1, hip: true, drops: [1] },
      { bone: HEAD, at: [0.3, -2.4, 0.3], out: [0.1, -1, 0.35], r: 0.85, neck: true, drops: [0] },
    ],
    bones: E + 6, geometry: k.build(E + 6),
  };
}

/** A water tower that walks on its own stand, with a crook of girder over it and a great shuttered lamp hung from the end. */
function lantern(): Kind {
  const k = new Kit(seeded(37));
  const L1 = 6.4, L2 = 6.7, ankle = 0.9, E = armBone(4), LEFT = E, RIGHT = E + 1, SKIRT = E + 2, SKIRT2 = E + 3, VANE = E + 4, CHAIN = E + 5;

  k.on(BODY);
  k.drum([0, 0.42, 0], 3.75, 0.14, S.oldWood, { sides: 32 });
  for (const x of [-2.4, -0.8, 0.8, 2.4]) k.beam([x, 0.15, -Math.sqrt(12.9 - x * x)], [x, 0.15, Math.sqrt(12.9 - x * x)], 0.36, S.iron);
  for (const z of [-2.2, 2.2]) k.beam([-2.8, -0.22, z], [2.8, -0.22, z], 0.4, S.rust);
  k.railing(3.6, 0.5, 20, S.black);
  for (const x of [-2.2, 2.2]) for (const z of [-2.2, 2.2]) k.joint([x, -0.4, z], 0.75, 1.1, S.zinc);
  k.pipe([0, 0, 0], [0, -4.2, 0], 0.32, S.verdigris, 16);
  k.fine(() => { for (const y of [-0.7, -2.4, -4.2]) k.flange([0, y, 0], [0, 1, 0], 0.55, S.rust); });
  k.pipe([0, -2.2, 0], [1.1, -2.2, 0.3], 0.12, S.verdigris, 10).drum([1.2, -2.2, 0.33], 0.3, 0.06, S.red, { r: [0, 0.3, Math.PI / 2], sides: 14 });
  k.bundle([-2.4, -0.3, -1.6], [2.2, -0.3, 1.4], 1.3, 5).bundle([-1.8, -0.3, 2], [0.2, -3.6, 0.2], 0.5, 3);
  k.mount([-4, 0.2, 0], [-1, 0, 0], 1);

  k.on(TORSO).tank(2.75, 5, S.verdigris, S.rust, S.pale);
  k.duct([2.5, 0.6, 1.2], [2.5, 3.8, 1.2], 0.6, 3, S.zinc);
  k.at([-2.62, 5.2, 1.36], [0, -1.09, 0], () => k.ladder(5, S.black, true));
  k.pipe([1.6, 0.1, 2.45], [1.6, 4.6, 2.45], 0.07, S.steel, 8).pipe([-1.2, 0.2, 2.6], [-1.2, 5.1, 2.6], 0.05, S.rust, 6);
  k.at([0.35, 3.2, 2.86], [0, 0.12, 0], () => k.sheet(1.6, 1.7, S.zinc, { ribs: true, tear: 0.5, curl: 0.35 }));

  k.on(NECK);
  k.girder(-3.6, 5.8, 1.35, 1, 9, S.blue, S.iron);
  k.at([0, 5.8, 0], [0.75, 0, 0], () => k.girder(0, 3.4, 1, 0.85, 4, S.blue, S.iron));
  k.at([0, 8.25, 2.3], [1.5, 0, 0], () => k.girder(0, 4.7, 0.85, 0.7, 6, S.blue, S.iron));
  k.pipe([0, 5, 0.4], [0, 8.2, 5], 0.07, S.steel, 8);
  k.joint([0, 8.5, 6.6], 0.5, 1, S.zinc);
  k.pipe([0, 8.55, 6.6], [0, 7.6, 6.6], 0.14, S.steel, 10);
  k.bundle([0.5, -2, -0.8], [0.4, 6.2, 0.2], -0.35, 5).bundle([0.4, 6.4, 0.6], [0.3, 8.1, 6.2], 0.9, 5);
  k.mount([0, 2.6, -1.55], [0, 0.1, -1], 1.05);

  // the lamp's tank lies tipped forward, wide mouth ahead
  k.on(HEAD).at([0, -2.05, -1.3], [0.95, 0, 0.12], () => k.tank(1.85, 2.9, S.wood, S.rust, S.blue));
  k.pipe([0, 0, 0], [0, -1.2, 0], 0.16, S.steel, 10);
  k.bezel([0, -1.7, 1.55], 1.75, S.blue);
  k.bundle([0.3, -0.2, 0], [1.2, -0.9, 0.9], 0.5, 4);
  k.mount([0, -4, -0.1], [0, -1, 0], 0.95);

  for (let leg = 0; leg < 4; leg++) {
    const T = thigh(leg);
    k.on(T).joint([0, 0, 0], 0.62, 1.1, S.rust);
    k.girder(-0.4, -L1 + 0.4, 0.85, 0.65, 7, leg % 2 ? S.zinc : S.blue, S.iron);
    k.bundle([0.3, -0.3, 0.45], [0.25, -L1 + 0.3, 0.35], -0.12, 3);
    k.on(T + 1).joint([0, 0, 0], 0.62, 1.1, S.zinc);
    k.beam([0, -0.2, 0], [0, -L2, 0], 0.5, leg % 2 ? S.rust : S.iron);
    ram(k, [0, -0.5, 0.42], [0, -L2 + 1, 0.36], 0.12, S.yellow);
    toes(k, T + 2, ankle, 1.15, S.iron);
  }

  for (const [bone, side] of [[LEFT, -1], [RIGHT, 1]]) {
    k.on(bone);
    for (let i = 0; i < 7; i++) k.box([-side * (0.16 + i * 0.27), 0, 0.05 + (i % 2) * 0.03], [0.25, 3.5 - i * i * 0.045, 0.05], i % 3 === 1 ? S.oldWood : S.red);
    for (const y of [-1, 1]) k.box([-side * 0.95, y, 0.12], [1.85, 0.14, 0.05], S.iron, [0, 0, 0], 1);
    k.pipe([0, -1.4, 0], [0, 1.4, 0], 0.07, S.steel, 8);
  }
  k.on(SKIRT).tarp(4.8, 5.4, S.blueTarp, 6);
  k.on(SKIRT2).tarp(4.6, 4.6, S.oliveTarp, 6);
  k.on(VANE).billboard(3.8, 2.2, S.red);
  k.on(CHAIN).chain(2.6).on(CHAIN + 1).chain(2, true);

  const solids: Solid[] = [
    limb(BODY, [-2, 0, 0], [2, 0, 0], 1.7), limb(BODY, [0, 0, -2], [0, 0, 2], 1.7), limb(BODY, [0, 0, 0], [0, -4.2, 0], 0.55),
    limb(TORSO, [0, 2.4, 0], [0, 3, 0], 2.8), same(TORSO, [0, 5, 0], 1.9),
    limb(NECK, [0, -3.4, 0], [0, 5.8, 0], 0.8), limb(NECK, [0, 5.8, 0], [0, 8.3, 2.3], 0.7), limb(NECK, [0, 8.3, 2.3], [0, 8.6, 6.8], 0.6),
    limb(HEAD, [0, -2, -0.9], [0, -1.7, 0.9], 1.95),
    limb(VANE, [-1.2, 0, 0], [1.2, 0, 0], 0.95),
  ];
  for (let leg = 0; leg < 4; leg++) {
    const T = thigh(leg);
    solids.push(limb(T, [0, 0, 0], [0, -L1, 0], 0.6), limb(T + 1, [0, 0, 0], [0, -L2, 0], 0.5), same(T + 2, [0, -0.4, 0.1], 0.8));
  }
  return {
    name: 'lantern', height: 26, scale: [0.9, 1.14], rest: 11.2,
    tune: { speed: 6, turn: 1, radius: 4.8, stride: 6.2, lift: 1.8, swing: 0.55, stop: 46, cooldown: 2.6 },
    legs: [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, z]) => ({ hip: [x * 2.2, -0.4, z * 2.2], home: [x * 4.1, 0, z * 4.1], pole: [x, 0.55, z], l1: L1, l2: L2, ankle })),
    arm: null,
    torso: [0, 0.6, 0], neck: [0, 4.6, -3.1], head: [0, 7.6, 6.6], stoop: 0,
    lamp: { at: [0, -1.7, 2.1], r: 1.68 },
    extras: [
      { parent: HEAD, at: [-1.95, -1.7, 2.35], turn: [0, 0, 0], type: 'shutter', length: 2, side: -1 },
      { parent: HEAD, at: [1.95, -1.7, 2.35], turn: [0, 0, 0], type: 'shutter', length: 2, side: 1 },
      { parent: BODY, at: [0, 0.1, 3.5], turn: [0, 0, 0], type: 'hang', length: 5.4, side: 0 },
      { parent: BODY, at: [0, 0.1, -3.5], turn: [0, 0, 0], type: 'hang', length: 4.6, side: 0 },
      { parent: NECK, at: [0, 7.4, -1], turn: [0.1, 0.12, 0], type: 'fixed', length: 3, side: 0 },
      { parent: NECK, at: [0, 8.1, 3.4], turn: [0, 0, 0], type: 'hang', length: 2.5, side: 0 },
      { parent: CHAIN, at: [0, -2.5, 0], turn: [0, 0.5, 0], type: 'hang', length: 2.8, side: 0 },
    ],
    solids,
    cores: [
      { bone: NECK, at: [0, 2.6, -1.55], out: [0, 0.1, -1], r: 1.05, back: true, drops: [4] },
      { bone: BODY, at: [-4, 0.2, 0], out: [-1, 0, 0], r: 1, hip: true, leg: 0, drops: [2, 3] },
      { bone: HEAD, at: [0, -4, -0.1], out: [0, -1, 0], r: 0.95, neck: true, drops: [0] },
    ],
    bones: E + 7, geometry: k.build(E + 7),
  };
}

export const KINDS = (): Kind[] => [strider(), hauler(), lantern()];
