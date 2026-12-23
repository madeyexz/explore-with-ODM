// The shapes of everything that stands about: cars, lamps, signals, hydrants, bins, awnings, fire escapes, roof machines
// and trees. All built here from plain solids; no makes, names or signs. Metres; +z is the side to the road (for a car,
// its nose), y 0 the ground.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from './facade';
import { layerOf, type SurfaceName } from './materials';

/** What a part is made of. Only pure white parts take the copy's tint: a dark car keeps its pale lamps. */
interface Look { hex: number; surface?: SurfaceName; gloss?: number }

/** Collects solids into one geometry with colour and aSurf: the photograph's number + 1 (0: none) and the gloss. */
class Shape {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(g: THREE.BufferGeometry, look: Look, x = 0, y = 0, z = 0): this {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.translate(x, y, z);
    const n = flat.getAttribute('position').count, c = new THREE.Color(look.hex), col = new Float32Array(n * 3), surf = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      c.toArray(col, i * 3);
      surf[i * 2] = look.surface ? layerOf(look.surface) + 1 : 0;
      surf[i * 2 + 1] = look.gloss ?? 0;
    }
    flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
    flat.setAttribute('aSurf', new THREE.BufferAttribute(surf, 2));
    flat.deleteAttribute('uv');
    this.parts.push(flat);
    return this;
  }
  box(w: number, h: number, d: number, look: Look, x = 0, y = 0, z = 0): this { return this.add(new THREE.BoxGeometry(w, h, d), look, x, y, z); }
  /** An upright round bar. */
  rod(r0: number, r1: number, h: number, sides: number, look: Look, x = 0, y = 0, z = 0): this {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, sides), look, x, y + h / 2, z);
  }
  /** A bar from a to b. */
  bar(a: number[], b: number[], r0: number, r1: number, sides: number, look: Look): this {
    const from = new THREE.Vector3().fromArray(a), d = new THREE.Vector3().fromArray(b).sub(from), len = d.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, true).translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    return this.add(g, look, from.x, from.y, from.z);
  }
  /** Flat faces of four corners each, counter-clockwise from outside. */
  faces(quads: number[][], look: Look, both = false): this {
    const pos: number[] = [];
    for (const q of quads) {
      const v = (i: number) => q.slice(i * 3, i * 3 + 3);
      pos.push(...v(0), ...v(1), ...v(2), ...v(0), ...v(2), ...v(3));
      if (both) pos.push(...v(0), ...v(2), ...v(1), ...v(0), ...v(3), ...v(2));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return this.add(g, look);
  }
  done(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts);
    for (const p of this.parts) p.dispose();
    return g;
  }
}

// ---- cars

export type CarKind = 'saloon' | 'estate' | 'van';
type Curve = [z: number, value: number][];
interface CarBody {
  low: Curve; belt: Curve; wide: Curve; // the underside, the foot of the windows, half the width, from tail to nose
  roof: Curve; // the cabin's height where it stands above the belt
  top: number; // half the roof's width
  glass: [number, number][]; // the side windows, along z
  rear: boolean; // whether there is a rear window
  wheel: number; axles: [number, number];
}
const BODIES: Record<CarKind, CarBody> = {
  saloon: {
    low: [[-2.34, 0.42], [-2.2, 0.25], [-1, 0.19], [1.7, 0.19], [2.15, 0.21], [2.34, 0.33]],
    belt: [[-2.34, 0.8], [-2.2, 0.96], [-1.7, 1.0], [-0.3, 0.97], [1.05, 0.93], [1.7, 0.84], [2.15, 0.71], [2.34, 0.55]],
    wide: [[-2.34, 0.7], [-2.2, 0.82], [-1.6, 0.9], [0, 0.915], [1.4, 0.905], [2, 0.86], [2.22, 0.77], [2.34, 0.62]],
    roof: [[-1.95, 1.0], [-1.1, 1.35], [-0.6, 1.43], [-0.1, 1.45], [0.3, 1.4], [1.12, 0.95]],
    top: 0.58, glass: [[-1.35, -0.42], [-0.34, 0.86]], rear: true, wheel: 0.33, axles: [-1.4, 1.42],
  },
  estate: {
    low: [[-2.36, 0.48], [-2.22, 0.32], [-1, 0.26], [1.7, 0.26], [2.2, 0.29], [2.38, 0.42]],
    belt: [[-2.36, 0.92], [-2.25, 1.06], [-1.6, 1.1], [0, 1.08], [1.1, 1.04], [1.8, 0.97], [2.22, 0.85], [2.38, 0.66]],
    wide: [[-2.36, 0.8], [-2.2, 0.89], [-1.6, 0.94], [0, 0.955], [1.5, 0.945], [2.1, 0.9], [2.28, 0.82], [2.38, 0.7]],
    roof: [[-2.3, 1.08], [-2.0, 1.6], [-1.6, 1.7], [-0.4, 1.74], [0.25, 1.68], [1.16, 1.06]],
    top: 0.68, glass: [[-1.98, -1.42], [-1.33, -0.38], [-0.3, 0.88]], rear: true, wheel: 0.37, axles: [-1.42, 1.45],
  },
  van: {
    low: [[-2.88, 0.46], [-2.75, 0.34], [-1, 0.3], [2.1, 0.3], [2.6, 0.33], [2.8, 0.46]],
    belt: [[-2.88, 1.16], [-2.8, 1.2], [0, 1.2], [1.6, 1.18], [2.15, 1.08], [2.6, 0.92], [2.8, 0.7]],
    wide: [[-2.88, 0.94], [-2.75, 0.99], [0, 1.0], [2, 0.99], [2.55, 0.94], [2.7, 0.86], [2.8, 0.74]],
    roof: [[-2.86, 1.2], [-2.8, 2.1], [-2.5, 2.24], [0.6, 2.26], [1.05, 2.18], [1.98, 1.12]],
    top: 0.84, glass: [[0.42, 1.62]], rear: false, wheel: 0.36, axles: [-1.85, 1.9],
  },
};
const TYRE: Look = { hex: 0x1b1b1d }, HUB: Look = { hex: 0x85888b, gloss: 0.4 }, GLASS: Look = { hex: 0x0a0d0f, gloss: 1 }, DARK: Look = { hex: 0x0f0f10 };
const along = (c: Curve, z: number): number => {
  if (z <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (z <= c[i][0]) return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * (z - c[i - 1][0]) / (c[i][0] - c[i - 1][0]);
  return c[c.length - 1][1];
};

/** A parked car. Its paint is white, for the copy's tint. `plain`: the few-sided one for a distance. */
export function carShape(kind: CarKind, plain = false): THREE.BufferGeometry {
  const b = BODIES[kind], paint: Look = { hex: 0xffffff, gloss: 0.7 }, s = new Shape();
  const foot = b.roof[0][0], front = b.roof[b.roof.length - 1][0], head = b.roof[1][0], brow = b.roof[b.roof.length - 2][0];
  const ends = [b.low[0][0], b.low[b.low.length - 1][0]];
  const stations = plain ? [ends[0], ends[0] + 0.14, foot, head, brow, front, ends[1] - 0.16, ends[1]]
    : [...new Set([...b.low, ...b.belt, ...b.wide, ...b.roof].map(([z]) => z).concat(b.glass.flat()))].sort((x, y) => x - y).filter((z, i, l) => !i || z - l[i - 1] > 0.035);
  /** Half a section, from the underside round to the middle of the roof or bonnet. */
  const section = (z: number): number[][] => {
    const low = along(b.low, z), belt = along(b.belt, z), w = along(b.wide, z), roof = z < foot || z > front ? 0 : along(b.roof, z) - belt;
    const up = Math.max(0, roof), k = Math.min(1, up / (0.35 * (kind === 'van' ? 2 : 1))), mix = (x: number, y: number) => x + (y - x) * k, glassTop = mix(w * 0.87, w * 0.9 + (b.top - w * 0.9) * 0.86);
    const rows = [
      [w * 0.92, low], [w, low + 0.13], [w * 1.012, low + (belt - low) * 0.55], [w * 0.985, belt - 0.09], [w * 0.93, belt],
      [w * 0.9, belt + 0.022], [glassTop, belt + Math.max(0.028, up * 0.86)], [mix(w * 0.84, b.top), belt + Math.max(0.032, up - 0.012)],
      [mix(w * 0.79, b.top * 0.9), belt + Math.max(0.034, up + 0.006)], [0, belt + Math.max(0.04, up + 0.03)],
    ];
    return (plain ? [0, 2, 4, 6, 9] : rows.map((_, i) => i)).map((i) => [rows[i][0], rows[i][1], z]);
  };
  const rows = stations.map(section), half = rows[0].length, painted: number[] = [], glazed: number[] = [], posts: number[] = [];
  const sideRow = plain ? 2 : 5, topRow = plain ? 3 : 8;
  const put = (into: number[], q: number[][]) => {
    into.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    const m = q.map(([x, y, z]) => [-x, y, z]);
    into.push(...m[0], ...m[2], ...m[1], ...m[0], ...m[3], ...m[2]);
  };
  for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < half; j++) {
    const mid = (stations[i] + stations[i + 1]) / 2, side = j === sideRow && mid > foot && mid < front;
    const window = side ? b.glass.some(([z0, z1]) => mid > z0 && mid < z1) || (plain && kind !== 'van' && mid > head - 0.4 && mid < brow + 0.6)
      : j === topRow && ((mid > brow && mid < front) || (b.rear && mid > foot && mid < head));
    const between = side && !window && mid > b.glass[0][0] && mid < b.glass[b.glass.length - 1][1];
    put(window ? glazed : between ? posts : painted, [rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]]);
  }
  const cap = (r: number[][], turn: boolean) => {
    for (let j = 0; j + 1 < half; j++) {
      const q = [r[j], r[j + 1], [0, r[j + 1][1], r[j + 1][2]], [0, r[j][1], r[j][2]]];
      put(painted, turn ? [q[3], q[2], q[1], q[0]] : q);
    }
  };
  cap(rows[0], true); cap(rows[rows.length - 1], false);
  for (const [pos, look] of [[painted, paint], [glazed, GLASS], [posts, DARK]] as const) {
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    s.add(plain ? (g.computeVertexNormals(), g) : toCreasedNormals(g, 0.55), look);
  }

  // underneath it is dark, down to the road
  const w = along(b.wide, 0), r = b.wheel;
  s.box(w * 1.66, 0.24, ends[1] - ends[0] - 1.1, DARK, 0, 0.15);
  if (plain) {
    for (const z of b.axles) s.box(w * 2 + 0.02, r * 1.8, r * 1.7, TYRE, 0, r * 0.9, z);
    return s.done();
  }
  const turned = (rad: number, wide: number, n: number) => new THREE.CylinderGeometry(rad, rad, wide, n).rotateZ(Math.PI / 2);
  for (const z of b.axles) for (const x of [1, -1]) {
    const at = along(b.wide, z) * 1.012;
    s.add(turned(r + 0.055, 0.04, 18), DARK, x * (at - 0.012), r + 0.02, z); // the arch
    s.add(turned(r, 0.2, 18), TYRE, x * (at - 0.085), r, z);
    s.add(turned(r * 0.66, 0.02, 14), HUB, x * (at + 0.01), r, z);
    for (let i = 0; i < 5; i++) s.add(new THREE.BoxGeometry(0.012, r * 0.2, r * 0.3).translate(0, r * 0.42, 0).rotateX(i * Math.PI * 0.4), DARK, x * (at + 0.018), r, z);
  }
  /** Lamps let into a corner of the car: across the end from `x0` outwards and round onto the side, between two shares of
   *  the height there. */
  const corner = (z: number, turn: number, x0: number, low: number, high: number, look: Look) => {
    // back to where the body's side bends, so that the lamp lies on it
    const back = b.wide[turn > 0 ? b.wide.length - 2 : 1][0], at = (zz: number, k: number) => along(b.low, zz) + (along(b.belt, zz) - along(b.low, zz)) * k;
    const w0 = along(b.wide, z), w1 = along(b.wide, back);
    for (const x of [1, -1]) {
      const p = (px: number, k: number, zz: number, out: number) => [x * px, at(zz, k), zz + turn * out];
      const flat = [p(x0, low, z, 0.008), p(w0 * 0.99, low, z, 0.008), p(w0 * 0.97, high, z, 0.008), p(x0, high, z, 0.008)];
      const side = [p(w0 * 0.99, low, z, 0.008), p(w1 * 1.02, low, back, 0), p(w1 * 1.015, high, back, 0), p(w0 * 0.97, high, z, 0.008)];
      for (const q of [flat, side]) s.faces([(x * turn > 0 ? q : [q[3], q[2], q[1], q[0]]).flat()], look);
    }
  };
  const nose = ends[1], tail = ends[0];
  corner(nose, 1, 0.34, 0.62, 0.95, { hex: 0xa9b0b3, gloss: 1 });
  corner(tail, -1, 0.42, 0.55, 0.88, { hex: 0x6a0f0d, gloss: 0.8 });
  for (const [z, turn] of [[nose, 1], [tail, -1]] as const) {
    const l = along(b.low, z), h = along(b.belt, z) - l, wide = along(b.wide, z);
    s.box(wide * 1.85, 0.09, 0.03, DARK, 0, l + h * 0.1, z); // the bumper's foot
    s.box(0.36, 0.13, 0.02, { hex: turn > 0 ? 0x0f0f10 : 0x9b9a94 }, 0, l + h * 0.42, z + turn * 0.006); // a blank plate, or the intake
    if (turn > 0) s.box(0.62, h * 0.26, 0.02, DARK, 0, l + h * 0.76, z + 0.004); // the grille
    else s.box(wide * 1.5, 0.012, 0.012, DARK, 0, l + h * 0.93, z - 0.004); // the edge of the boot
  }
  for (const x of [1, -1]) {
    s.box(0.17, 0.11, 0.09, paint, x * (w + 0.06), along(b.belt, front) + 0.09, front - 0.5);
    for (const [z0, z1] of b.glass.slice(0, 2)) s.box(0.02, 0.022, 0.16, HUB, x * along(b.wide, z0) * 0.99, along(b.belt, z1) - 0.14, z0 + 0.2);
    for (const z of [b.glass[b.glass.length - 1][0] - 0.04, b.glass[b.glass.length - 1][1] + 0.05]) s.box(0.012, along(b.belt, z) - along(b.low, z) - 0.24, 0.012, DARK, x * along(b.wide, z) * 1.004, (along(b.belt, z) + along(b.low, z)) / 2, z); // door gaps
  }
  return s.done();
}

// ---- street furniture

const IRON: Look = { hex: 0x3b3f40, gloss: 0.25 }, STEEL: Look = { hex: 0x707473, surface: 'metal', gloss: 0.3 };

/** A street lamp, its arm out over the road. */
export function lampShape(): THREE.BufferGeometry {
  const s = new Shape();
  s.rod(0.17, 0.15, 0.9, 8, STEEL).rod(0.1, 0.065, 8.2, 8, STEEL, 0, 0.5);
  s.bar([0, 8.3, 0], [0, 8.95, 0.7], 0.05, 0.045, 6, STEEL).bar([0, 8.95, 0.7], [0, 9.15, 2.1], 0.045, 0.04, 6, STEEL);
  s.box(0.24, 0.11, 0.66, STEEL, 0, 9.13, 2.35).box(0.18, 0.03, 0.4, { hex: 0xe9e4d2, gloss: 0.5 }, 0, 9.065, 2.4);
  return s.done();
}

/** Traffic lights on an arm over the road, one head to each way along it, and one on the post. */
export function signalShape(): THREE.BufferGeometry {
  const s = new Shape(), housing: Look = { hex: 0x2c2f2e, gloss: 0.2 };
  s.rod(0.19, 0.17, 0.7, 8, STEEL).rod(0.11, 0.09, 6.1, 8, STEEL, 0, 0.4).bar([0, 6.2, 0], [0, 6.5, 5.2], 0.08, 0.05, 6, STEEL).bar([0, 5, 0], [0, 6.32, 2.2], 0.03, 0.03, 4, STEEL);
  const head = (x: number, y: number, z: number, face: number) => {
    s.box(0.24, 1.02, 0.34, housing, x, y, z);
    [0x5d100c, 0x5a3d08, 0x3df08a].forEach((hex, i) => {
      s.add(new THREE.CylinderGeometry(0.105, 0.105, 0.02, 10).rotateZ(Math.PI / 2), { hex, gloss: 0.6 }, x + face * 0.125, y + 0.32 - i * 0.32, z);
      s.box(0.17, 0.02, 0.25, housing, x + face * 0.2, y + 0.45 - i * 0.32, z);
    });
  };
  head(0.16, 5.85, 4.9, 1); head(-0.16, 5.85, 3.2, -1); head(0.24, 3.3, 0, 1);
  s.box(0.3, 0.34, 0.24, housing, -0.05, 2.6, 0.24);
  return s.done();
}

export function hydrantShape(): THREE.BufferGeometry {
  const s = new Shape(), body: Look = { hex: 0x2b2c2d, gloss: 0.3 }, cap: Look = { hex: 0x9a9c98, gloss: 0.35 };
  s.rod(0.17, 0.17, 0.05, 10, body).rod(0.12, 0.11, 0.55, 10, body, 0, 0.05).rod(0.14, 0.14, 0.04, 10, body, 0, 0.56).add(new THREE.SphereGeometry(0.12, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), cap, 0, 0.6).rod(0.03, 0.03, 0.06, 5, cap, 0, 0.7);
  for (const x of [1, -1]) s.add(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 8).rotateZ(Math.PI / 2), cap, x * 0.15, 0.42, 0);
  s.add(new THREE.CylinderGeometry(0.075, 0.075, 0.12, 8).rotateX(Math.PI / 2), cap, 0, 0.36, 0.15);
  return s.done();
}

export function binShape(): THREE.BufferGeometry {
  const s = new Shape(), wire: Look = { hex: 0x2f3b34, gloss: 0.15 };
  s.rod(0.24, 0.31, 0.86, 14, wire, 0, 0.04).rod(0.33, 0.33, 0.05, 14, IRON, 0, 0.87).rod(0.27, 0.27, 0.012, 12, { hex: 0x101010 }, 0, 0.92);
  return s.done();
}

/** One metre wide; its foot stands 1.2 m out from the wall. */
export function awningShape(): THREE.BufferGeometry {
  const s = new Shape(), cloth: Look = { hex: 0xffffff }, h = 0.5;
  s.faces([[-h, 0, 1.2, h, 0, 1.2, h, 0.72, 0.02, -h, 0.72, 0.02], [-h, -0.2, 1.21, h, -0.2, 1.21, h, 0, 1.2, -h, 0, 1.2]], cloth, true);
  s.faces([[h, 0, 1.2, h, 0, 0.02, h, 0.72, 0.02, h, 0.72, 0.02], [-h, 0, 0.02, -h, 0, 1.2, -h, 0.72, 0.02, -h, 0.72, 0.02]], cloth, true);
  return s.done();
}

/** One storey of a fire escape, one metre wide and high before it is scaled. */
export function escapeShape(): THREE.BufferGeometry {
  const s = new Shape(), iron: Look = { hex: 0x211f1e, gloss: 0.12 }, d = 1.05, rail = 0.29;
  for (let i = 0; i < 7; i++) s.box(1, 0.008, 0.07, iron, 0, 0, 0.12 + i * 0.145); // the grating
  s.box(1, 0.018, 0.03, iron, 0, 0, d).box(1, 0.012, 0.03, iron, 0, rail, d).box(1, 0.008, 0.02, iron, 0, rail * 0.55, d);
  for (const x of [-0.5, 0.5]) s.box(0.012, 0.018, d, iron, x, 0, d / 2).box(0.008, 0.012, d, iron, x, rail, d / 2).box(0.008, 0.008, d, iron, x, rail * 0.55, d / 2);
  for (let i = 0; i <= 10; i++) s.box(0.006, rail, 0.02, iron, -0.5 + i / 10, rail / 2, d);
  // the flight to the next storey
  for (const z of [0.42, 0.86]) s.bar([-0.34, 0, z], [0.26, 1, z], 0.02, 0.02, 4, iron);
  for (let i = 1; i < 10; i++) s.box(0.055, 0.006, 0.44, iron, -0.34 + 0.06 * i, i / 10, 0.64);
  return s.done();
}

// ---- roofs

export function tankShape(plain = false): THREE.BufferGeometry {
  const s = new Shape(), wood: Look = { hex: 0x6e543c, surface: 'precast' }, n = plain ? 8 : 18;
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    s.rod(0.1, 0.09, 2.6, 4, IRON, x * 1.2, 0, z * 1.2);
    if (!plain) s.bar([x * 1.2, 0.3, z * 1.2], [-z * 1.2, 2.4, x * 1.2], 0.03, 0.03, 4, IRON);
  }
  s.rod(2.05, 2.05, 0.2, n, { hex: 0x3d3a36 }, 0, 2.55).rod(1.9, 1.8, 3.7, n, wood, 0, 2.75);
  if (!plain) for (let i = 0; i < 7; i++) s.rod(1.915 - i * 0.0142, 1.91 - i * 0.0142, 0.045, n, { hex: 0x2c2a29 }, 0, 2.95 + i * 0.52);
  s.add(new THREE.ConeGeometry(2.05, 1.25, n), { hex: 0x54504a, surface: 'tar' }, 0, 7.07);
  if (!plain) s.rod(0.06, 0.06, 2.7, 5, IRON, 0, 0);
  return s.done();
}

/** An air handler with its fan and duct. */
export function unitShape(plain = false): THREE.BufferGeometry {
  const s = new Shape(), skin: Look = { hex: 0xffffff, surface: 'metal', gloss: 0.12 };
  s.box(2.3, 1.35, 1.7, skin, 0, 0.95);
  if (plain) return s.done();
  s.box(2.1, 0.28, 1.5, DARK, 0, 0.14).box(2.36, 0.06, 1.76, skin, 0, 1.64);
  for (const x of [-0.55, 0.55]) s.rod(0.45, 0.45, 0.16, 14, skin, x, 1.66).rod(0.38, 0.38, 0.012, 14, DARK, x, 1.82).box(0.72, 0.02, 0.05, skin, x, 1.835);
  for (let i = 0; i < 7; i++) s.box(1.7, 0.05, 0.03, { hex: 0x55585a }, 0, 0.55 + i * 0.13, 0.86); // louvres
  s.box(0.55, 0.5, 1.5, skin, 1.35, 0.75, 0.3).rod(0.07, 0.07, 1.1, 6, STEEL, -1.4, 0, -0.5).rod(0.07, 0.07, 0.7, 6, STEEL, -1.4, 0, 0.1);
  return s.done();
}

/** The head of the stairs: a small house with a door. */
export function hutShape(plain = false): THREE.BufferGeometry {
  const s = new Shape(), door: Look = { hex: 0x4a4d4c, gloss: 0.15 };
  s.box(2.7, 2.6, 3.6, { hex: 0xffffff, surface: 'brick' }, 0, 1.3);
  if (plain) return s.done();
  s.box(2.95, 0.14, 3.85, { hex: 0x6d6a65, surface: 'concrete' }, 0, 2.67);
  s.box(0.95, 2.05, 0.05, door, 0.3, 1.05, 1.81).box(1.15, 0.12, 0.1, { hex: 0x6d6a65 }, 0.3, 0.03, 1.85);
  return s.done();
}

// ---- trees

export interface TreeShape { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry }

/** A young street tree, about 9 m: a trunk that forks twice, and cards of photographed twigs about the ends. `far` is one
 *  geometry of a few big cards, to be drawn with the leaves' material. */
export function treeShape(salt: number, far = false): TreeShape {
  let n = salt * 100;
  const rnd = (a = 0, b = 1) => a + (b - a) * hash2(n++ * 1.37, salt * 7.3);
  const wood = new Shape(), bark: Look = { hex: 0x6f6355, surface: 'bark' }, V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const tips: THREE.Vector3[] = [], up = V(0, 1, 0);
  const limb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number) => {
    // bent a little halfway
    const mid = from.clone().lerp(to, 0.5).add(V(rnd(-0.12, 0.12), rnd(0, 0.16), rnd(-0.12, 0.12)).multiplyScalar(from.distanceTo(to) * 0.6));
    wood.bar(from.toArray(), mid.toArray(), r0, (r0 + r1) / 2, sides, bark).bar(mid.toArray(), to.toArray(), (r0 + r1) / 2, r1, sides, bark);
  };
  const fork = V(rnd(-0.15, 0.15), 2.7, rnd(-0.15, 0.15));
  limb(V(0, -0.3, 0), fork, 0.2, 0.135, 8);
  const crown = V(0, 5.6, 0), arms = 6;
  for (let i = 0; i < arms; i++) {
    const a = (i + rnd(-0.3, 0.3)) / arms * Math.PI * 2, out = i === 0 ? 0.3 : rnd(1.3, 2.0), from = fork.clone().addScaledVector(up, i === 0 ? 0 : rnd(-0.3, 0.9));
    const end = V(Math.cos(a) * out, i === 0 ? 6.9 : rnd(4.8, 6.3), Math.sin(a) * out);
    limb(i === 0 ? fork : from, end, 0.085, 0.045, 6);
    for (let q = 0; q < 3; q++) {
      const b = a + rnd(-1, 1), o = out + rnd(0.5, 1.1), tip = V(Math.cos(b) * o, end.y + rnd(-0.5, 1.5), Math.sin(b) * o);
      limb(end.clone().lerp(from, rnd(0, 0.45)), tip, 0.04, 0.012, 4);
      tips.push(tip);
    }
  }
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], col: number[] = [], index: number[] = [];
  /** A twig card, folded along its middle so that it never vanishes edge on. */
  const card = (at: THREE.Vector3, size: number) => {
    const out = at.clone().sub(crown).divide(V(2.6, 2.4, 2.6));
    const face = out.clone().multiplyScalar(0.8).add(V(rnd(-0.7, 0.7), rnd(-0.1, 1.1), rnd(-0.7, 0.7))).normalize();
    const u = V(rnd(-1, 1), rnd(-0.4, 0.4), rnd(-1, 1)).cross(face).normalize(), v = face.clone().cross(u), o = pos.length / 3, half = rnd() < 0.5 ? 0 : 0.5;
    const flip = rnd() < 0.5, depth = Math.min(1, out.length());
    for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]]) {
      const p = at.clone().addScaledVector(u, x * size / 2).addScaledVector(v, y * size / 2).addScaledVector(face, x ? -size * 0.16 : size * 0.08);
      pos.push(...p.toArray());
      uv.push(half + (flip ? 1 - (x + 1) / 2 : (x + 1) / 2) * 0.5, (y + 1) / 2);
      nor.push(...p.clone().sub(crown).divide(V(2.6, 2.4, 2.6)).add(V(0, 0.25, 0)).normalize().toArray());
      const shade = 0.5 + 0.5 * depth * THREE.MathUtils.smoothstep(p.y, 3.2, 7.2); // darker within and below
      col.push(shade, shade, shade);
    }
    index.push(o, o + 1, o + 4, o, o + 4, o + 3, o + 1, o + 2, o + 5, o + 1, o + 5, o + 4);
  };
  const about = (r: number) => { // a point in the crown, more of them towards its skin
    const d = V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(Math.cbrt(rnd(0.25, 1)) * r);
    return crown.clone().add(d.multiply(V(2.5, 2.35, 2.5)));
  };
  if (far) {
    for (let i = 0; i < 20; i++) card(about(0.82), rnd(2.3, 3.1));
    // the trunk: u above 1 tells the leaves' material that this is bark
    for (const a of [0, Math.PI / 2]) {
      const o = pos.length / 3, x = Math.cos(a) * 0.17, z = Math.sin(a) * 0.17;
      for (const [k, y] of [[-1, 0], [1, 0], [1, 5], [-1, 5]]) { pos.push(k * x, y, k * z); uv.push(2, 0.5); nor.push(0, 0.3, 1); col.push(1, 1, 1); }
      index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
  } else {
    for (const t of tips) for (let i = 0; i < 3; i++) card(t.clone().add(V(rnd(-0.4, 0.4), rnd(-0.3, 0.4), rnd(-0.4, 0.4))), rnd(1.35, 1.9));
    for (let i = 0; i < 62; i++) card(about(0.95), rnd(1.35, 1.95));
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  leaves.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  leaves.setIndex(index);
  return { wood: wood.done(), leaves };
}
