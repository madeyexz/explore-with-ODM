// The scrap kit: rooftop junk at its true size, gathered into one rigid-skinned geometry (each vertex follows one bone,
// and is written in that bone's own frame), so a whole hollow is a single draw call.
import * as THREE from 'three';
import type { Rng } from './rng';
import { BOLTS, CANVAS, DISC, IRON, PAINT, PLATES, RIBS, RIVETS, RUST, STEEL, SWAP, UPRIGHT, WOOD, ZINC } from './surface';

export type V3 = readonly [number, number, number];
/** A surface, its colour, and how worn it is (0..1). */
export interface Skin { readonly of: number; readonly tint: number; readonly wear: number }
const skin = (of: number, tint: number, wear: number): Skin => ({ of, tint, wear });

export const S = {
  rust: skin(RUST, 0xffffff, 0.6), iron: skin(IRON, 0xe6dcd6, 0.42), tar: skin(IRON, 0x8f8a88, 0.15), steel: skin(STEEL, 0xffffff, 0.3), zinc: skin(ZINC, 0xf2f4f4, 0.35),
  verdigris: skin(PAINT, 0x5f8577, 0.42), pale: skin(PAINT, 0x93ab9d, 0.4), red: skin(PAINT, 0x86402f, 0.46), yellow: skin(PAINT, 0xa38243, 0.47),
  blue: skin(PAINT, 0x43617a, 0.44), cream: skin(PAINT, 0xc4b99d, 0.38), black: skin(PAINT, 0x33322f, 0.4),
  wood: skin(WOOD, 0xffffff, 0.4), oldWood: skin(WOOD, 0xd9cfc4, 0.8), blueTarp: skin(CANVAS, 0x5a6d7a, 0.5), oliveTarp: skin(CANVAS, 0x6f6a50, 0.5), rope: skin(CANVAS, 0x4a4238, 0.3),
} as const;
export const worn = (s: Skin, wear: number): Skin => ({ ...s, wear });

const UP = new THREE.Vector3(0, 1, 0);
const VOXEL = 0.32; // m: how finely the shade in the corners is worked out

/** Growing arrays of one half of the geometry: what throws the shadows, or the small stuff. */
class Heap {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly paint: number[] = []; readonly face: number[] = []; readonly look: number[] = []; readonly bone: number[] = [];
}

export class Kit {
  private readonly big = new Heap();
  private readonly small = new Heap();
  private to = this.big;
  private bone = 0;
  private frame = new THREE.Matrix4();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly tint = new THREE.Color();
  constructor(private readonly rng: Rng) {}

  /** What follows belongs to this bone. */
  on(bone: number): this { this.bone = bone; this.frame.identity(); return this; }

  /** Build inside a moved and turned frame. */
  at(p: V3, r: V3, build: () => void): this {
    const keep = this.frame;
    this.frame = keep.clone().multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(1, 1, 1)));
    build();
    this.frame = keep;
    return this;
  }

  /** Things too small to throw a shadow worth drawing. */
  fine(build: () => void): this {
    const keep = this.to;
    this.to = this.small;
    build();
    this.to = keep;
    return this;
  }

  // ---- the ground floor: one corner, one triangle, one flat face

  private corner(p: THREE.Vector3, n: THREE.Vector3, a: number, b: number, hu: number, hv: number, s: Skin, has: number, own: number): void {
    const h = this.to, c = this.tint;
    h.pos.push(p.x, p.y, p.z);
    h.nor.push(n.x, n.y, n.z);
    h.paint.push(Math.sqrt(c.r), Math.sqrt(c.g), Math.sqrt(c.b), 1);
    h.face.push(a, b, hu, hv);
    h.look.push(s.of, has, own, s.wear * 255);
    h.bone.push(this.bone);
  }

  /** What a face of this surface and half size has on it. */
  private has(s: Skin, hu: number, hv: number, upright: boolean): number {
    let f = upright ? UPRIGHT : 0;
    if (s.of === WOOD) return hv > Math.abs(hu) ? f | SWAP : f;
    if (s.of === CANVAS) return f;
    if (Math.min(Math.abs(hu), hv) > 0.16) f |= RIVETS;
    if (Math.abs(hu) > 0.95 || hv > 1.5) f |= PLATES;
    return f;
  }

  /** A flat face from its middle and its two half edges, seen from the side `out` points to. */
  private flat(mid: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, out: THREE.Vector3, s: Skin, extra: number, but: number): void {
    const M = this.m;
    const c = mid.clone().applyMatrix4(M), n = out.clone().transformDirection(M);
    let a = u.clone().add(mid).applyMatrix4(M).sub(c), b = v.clone().add(mid).applyMatrix4(M).sub(c);
    let la = a.length(), lb = b.length();
    const ya = Math.abs(a.y / la), yb = Math.abs(b.y / lb);
    if (ya > yb + 0.01 ? ya > 0.5 : yb <= 0.5 && la > lb) { [a, b] = [b, a]; [la, lb] = [lb, la]; }
    if (b.y < 0) b.negate();
    const has = (this.has(s, la, lb, b.y / lb > 0.5) | extra) & ~but, own = this.rng() * 255;
    const turn = a.clone().cross(b).dot(n) > 0 ? 1 : -1, p = new THREE.Vector3();
    for (const [i, k] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) this.corner(p.copy(c).addScaledVector(a, i * turn).addScaledVector(b, k), n, i * turn * la, k * lb, la, lb, s, has, own);
  }

  private set(m: THREE.Matrix4): void { this.m.copy(this.frame).multiply(m); }
  private paint(s: Skin): void { this.tint.set(s.tint).multiplyScalar(1 + (this.rng() - 0.5) * 0.16); }

  private block(size: V3, s: Skin, ends: boolean, extra = 0, but = 0): void {
    this.paint(s);
    const h = [size[0] / 2, size[1] / 2, size[2] / 2], axis = (i: number, k: number) => new THREE.Vector3(i === 0 ? k : 0, i === 1 ? k : 0, i === 2 ? k : 0);
    for (let i = 0; i < 3; i++) {
      if (i === 1 && !ends) continue;
      const u = (i + 1) % 3, v = (i + 2) % 3;
      for (const k of [-1, 1]) this.flat(axis(i, h[i] * k), axis(u, h[u]), axis(v, h[v]), axis(i, k), s, extra, but);
    }
  }

  /** A drum or a cone about y: `r0` below, `r1` above. */
  private round(r0: number, r1: number, height: number, sides: number, s: Skin, caps: number, o: { smooth?: boolean; extra?: number } = {}): void {
    this.paint(s);
    const M = this.m, own = this.rng() * 255, mean = (r0 + r1) / 2, lean = (r0 - r1) / height, half = Math.hypot(height, r0 - r1) / 2;
    const upY = new THREE.Vector3(0, 1, 0).transformDirection(M).y, sign = upY < -0.01 ? -1 : 1;
    let has = this.has(s, -Math.PI * mean, half, Math.abs(upY) > 0.5) | (o.extra ?? 0);
    if (s.of === WOOD) has |= SWAP;
    if (mean < 0.35) has &= ~(PLATES | RIVETS);
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    const put = (k: number, up: number, mid: number) => {
      const t = (k / sides) * Math.PI * 2, r = up > 0 ? r1 : r0, f = o.smooth === false ? (mid / sides) * Math.PI * 2 : t;
      p.set(Math.sin(t) * r, (up * height) / 2, Math.cos(t) * r).applyMatrix4(M);
      n.set(Math.sin(f), lean, Math.cos(f)).transformDirection(M);
      this.corner(p, n, (t - Math.PI) * mean, up * sign * half, -Math.PI * mean, half, s, has, own);
    };
    for (let k = 0; k < sides; k++) {
      put(k, -1, k + 0.5); put(k + 1, -1, k + 0.5); if (r1 > 0) put(k + 1, 1, k + 0.5); else put(k + 0.5, 1, k + 0.5);
      if (r1 > 0) { put(k, -1, k + 0.5); put(k + 1, 1, k + 0.5); put(k, 1, k + 0.5); }
    }
    for (const up of [-1, 1]) {
      const r = up > 0 ? r1 : r0;
      if (!(caps & (up > 0 ? 2 : 1)) || r <= 0) continue;
      n.set(0, up, 0).transformDirection(M);
      const id = this.rng() * 255, f = DISC | (caps & 4 ? BOLTS : 0);
      const rimP = (k: number) => { const t = (k / sides) * Math.PI * 2, x = Math.sin(t) * r, z = Math.cos(t) * r; this.corner(p.set(x, (up * height) / 2, z).applyMatrix4(M), n, x, z, r, r, s, f, id); };
      // a fan from the rim, no point in the middle
      for (let k = 1; k < sides - 1; k++) { rimP(0); rimP(up > 0 ? k : k + 1); rimP(up > 0 ? k + 1 : k); }
    }
  }

  private place(p: V3, r: V3): void {
    this.set(new THREE.Matrix4().compose(new THREE.Vector3(...p), this.q.setFromEuler(this.e.set(...r)), new THREE.Vector3(1, 1, 1)));
  }
  private along(a: V3, b: V3): number {
    const d = new THREE.Vector3(...b).sub(new THREE.Vector3(...a)), len = d.length();
    d.divideScalar(len);
    if (d.y < -0.9999) this.q.set(1, 0, 0, 0); else this.q.setFromUnitVectors(UP, d);
    this.set(new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), this.q, new THREE.Vector3(1, 1, 1)));
    return len;
  }

  // ---- plain parts

  box(p: V3, size: V3, s: Skin, r: V3 = [0, 0, 0], extra = 0): this { this.place(p, r); this.block(size, s, true, extra); return this; }
  /** An upright drum, or a cone frustum with `top` as its upper radius. `caps`: 1 below, 2 above, 4 with bolts. */
  drum(p: V3, radius: number, height: number, s: Skin, o: { sides?: number; top?: number; r?: V3; caps?: number; smooth?: boolean; extra?: number } = {}): this {
    this.place(p, o.r ?? [0, 0, 0]);
    this.round(radius, o.top ?? radius, height, o.sides ?? 20, s, o.caps ?? 3, o);
    return this;
  }
  /** A square bar from a to b, open at its ends. */
  bar(a: V3, b: V3, w: number, s: Skin, d = w): this { this.block([w, this.along(a, b), d], s, false, 0, PLATES); return this; }
  /** A round pipe from a to b. */
  pipe(a: V3, b: V3, radius: number, s: Skin, sides = 8, caps = 0): this { this.round(radius, radius, this.along(a, b), sides, s, caps); return this; }

  /** A joint: a stack of bolted plates on a pin lying along x. */
  joint(p: V3, radius: number, width: number, s: Skin): this {
    const r: V3 = [0, 0, Math.PI / 2];
    this.drum(p, radius * 0.86, width, worn(S.iron, 0.3), { r, sides: 16, caps: 0 });
    for (const x of [-1, 1]) this.drum([p[0] + (x * width) / 2, p[1], p[2]], radius, width * 0.16, s, { r, sides: 20, caps: x < 0 ? 6 : 5 }); // its inner side is hidden
    this.fine(() => {
      this.drum(p, radius * 0.4, width + 0.34, S.steel, { r, sides: 12 });
      this.drum(p, radius * 0.24, width + 0.56, S.rust, { r, sides: 6, smooth: false });
    });
    return this;
  }

  /** A riveted flange round a pipe or a duct at `p`, lying across `dir`. */
  flange(p: V3, dir: V3, radius: number, s: Skin, thick = 0.09): this {
    const d = new THREE.Vector3(...dir).normalize().multiplyScalar(thick / 2);
    for (const k of [-1.1, 1.1]) this.pipe([p[0] + d.x * (k - 1), p[1] + d.y * (k - 1), p[2] + d.z * (k - 1)], [p[0] + d.x * (k + 1), p[1] + d.y * (k + 1), p[2] + d.z * (k + 1)], radius, s, 14, 7);
    return this;
  }

  /** An I-beam from a to b: two flanges and a web, and its two ends. */
  beam(a: V3, b: V3, w: number, s: Skin): this {
    const len = this.along(a, b), base = this.m.clone(), t = Math.max(0.05, w * 0.1);
    for (const [x, sx, sz] of [[-w / 2, t, w], [w / 2, t, w], [0, w, t]]) {
      this.m.copy(base).multiply(new THREE.Matrix4().makeTranslation(x, 0, 0));
      this.block([sx, len, sz], s, true, 0, PLATES);
    }
    return this;
  }

  /** A steel angle from a to b, its corner toward (cx, cz). */
  private angle(a: V3, b: V3, w: number, s: Skin, cx: number, cz: number): void {
    const len = this.along(a, b), base = this.m.clone(), t = Math.max(0.03, w * 0.14);
    for (const [x, z, sx, sz] of [[(cx * w) / 2, 0, t, w], [0, (cz * w) / 2, w, t]]) {
      this.m.copy(base).multiply(new THREE.Matrix4().makeTranslation(x, 0, z));
      this.block([sx, len, sz], s, false, 0, PLATES);
    }
  }

  /** A lattice girder down from (0, y0, 0) to (0, y1, 0): four angles, flat braces, and a gusset plate at every node. */
  girder(y0: number, y1: number, w0: number, w1: number, bays: number, s: Skin, brace: Skin = s): this {
    const side = [[-1, -1], [1, -1], [1, 1], [-1, 1]], w = (u: number) => w0 + (w1 - w0) * u, y = (u: number) => y0 + (y1 - y0) * u;
    const corner = (k: number, u: number): V3 => [side[k % 4][0] * w(u) / 2, y(u), side[k % 4][1] * w(u) / 2];
    const t = Math.max(w0, w1) * 0.13, flat = Math.max(0.07, t * 0.5);
    for (let k = 0; k < 4; k++) this.angle(corner(k, 0), corner(k, 1), t, s, side[k][0], side[k][1]);
    for (let i = 0; i < bays; i++) for (let k = 0; k < 4; k++) {
      const u = i / bays, v = (i + 1) / bays, flip = (i + k) % 2, across = k % 2 === 0;
      this.bar(corner(k + flip, u), corner(k + 1 - flip, v), across ? flat : 0.03, brace, across ? 0.03 : flat);
      this.fine(() => {
        if (i) this.bar(corner(k, u), corner(k + 1, u), across ? flat * 0.8 : 0.025, brace, across ? 0.025 : flat * 0.8);
        // gussets: one face each, just outside the lattice
        const [nx, nz] = [[0, -1], [1, 0], [0, 1], [-1, 0]][k], p = corner(k + flip, u), g = t * 1.15, half = g * 0.95;
        const inX = nz ? -Math.sign(p[0]) * g * 0.7 : nx * (t * 0.5 + 0.02), inZ = nx ? -Math.sign(p[2]) * g * 0.7 : nz * (t * 0.5 + 0.02);
        this.place([p[0] + inX, p[1] - Math.sign(y0 - y1) * half * 0.8, p[2] + inZ], [0, 0, 0]);
        this.paint(s);
        this.flat(new THREE.Vector3(), new THREE.Vector3(nz ? g : 0, 0, nx ? g : 0), new THREE.Vector3(0, half * 1.2, 0), new THREE.Vector3(nx, 0, nz), s, 0, 0);
      });
    }
    for (const u of [0, 1]) this.box([0, y(u), 0], [w(u) + t * 1.6, 0.16, w(u) + t * 1.6], s);
    return this;
  }

  // ---- things off a roof

  /** A water tank standing on y = 0: staves or plates, hoops with their tightening lugs, a conical cap and a hatch. */
  tank(radius: number, height: number, body: Skin, hoop: Skin, cap: Skin): this {
    const sides = 32, wood = body.of === WOOD;
    this.drum([0, height / 2, 0], radius, height, body, { sides, caps: 1 });
    const hoops = wood ? Math.max(4, Math.round(height / 0.55)) : 3;
    for (let i = 0; i < hoops; i++) {
      const u = (i + 0.35) / hoops, y = height * (wood ? u * u * 0.35 + u * 0.65 : u * 1.1); // closer together below, where the water presses
      if (wood) this.fine(() => {
        this.drum([0, y, 0], radius * 1.012 + 0.012, 0.07, hoop, { sides, caps: 0 });
        const a = this.rng() * 6.28;
        this.box([Math.sin(a) * (radius + 0.06), y, Math.cos(a) * (radius + 0.06)], [0.34, 0.12, 0.1], S.iron, [0, a, 0]);
      });
      else this.drum([0, y, 0], radius + 0.05, 0.2, hoop, { sides, caps: 3 });
    }
    this.drum([0, height + radius * 0.24, 0], radius * 1.1, radius * 0.5, cap, { sides, top: 0.2, caps: 1 });
    this.fine(() => {
      this.drum([0, height + radius * 0.53, 0], 0.24, 0.34, S.zinc, { sides: 12 });
      this.drum([0, height + 0.02, 0], radius * 1.115, 0.09, S.zinc, { sides, caps: 0 });
      this.at([0, height + radius * 0.26, 0], [0, 0.9, 0], () => this.box([0, 0, radius * 0.62], [0.75, 0.12, 0.75], S.zinc, [0.46, 0, 0]));
    });
    return this;
  }

  /** Sheet-metal duct from a to b with flanged seams. */
  duct(a: V3, b: V3, w: number, seams: number, s: Skin): this {
    this.block([w, this.along(a, b), w], s, true);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), k = 0.045 / len;
    const p = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    this.fine(() => { for (let i = 0; i <= seams; i++) { const u = Math.min(1 - k, Math.max(k, i / seams)); this.block([w + 0.13, this.along(p(u - k), p(u + k)), w + 0.13], S.zinc, true, 0, RIVETS); } });
    return this;
  }

  /** A ladder hanging down from y = 0, rungs a foot apart, 0.5 m wide, with a cage round the climber (+z). */
  ladder(length: number, s: Skin, cage = false): this {
    for (const x of [-0.25, 0.25]) this.bar([x, 0, 0], [x, -length, 0], 0.045, s, 0.08);
    this.fine(() => {
      for (let y = -0.15; y > -length; y -= 0.3) this.pipe([-0.25, y, 0], [0.25, y, 0], 0.018, s, 3);
      if (!cage) return;
      const at = (k: number, y: number): V3 => { const t = -Math.PI / 2 + (k / 6) * Math.PI; return [Math.sin(t) * 0.36, y, Math.cos(t) * 0.66]; };
      for (let y = -0.4; y > -length + 1.6; y -= 1.1) for (let k = 0; k < 6; k++) this.bar(at(k, y), at(k + 1, y), 0.02, s, 0.06);
      for (let k = 1; k < 6; k += 2) this.bar(at(k, -0.4), at(k, -length + 1.8), 0.05, s, 0.02);
    });
    return this;
  }

  /** A fire-escape flight hanging down from y = 0, `w` wide: stringers, steps 0.24 m apart and a railing (+z). */
  stairs(length: number, w: number, s: Skin): this {
    for (const x of [-w / 2, w / 2]) {
      this.bar([x, 0, 0], [x, -length, 0], 0.05, s, 0.26);
      this.bar([x, 0, 0.95], [x, -length, 0.95], 0.05, s);
    }
    this.fine(() => {
      for (const x of [-w / 2, w / 2]) for (let y = 0; y > -length; y -= 0.85) this.bar([x, y, 0], [x, y - 0.12, 0.95], 0.025, s);
      for (let y = -0.12; y > -length; y -= 0.24) this.bar([-w / 2, y, 0.02], [w / 2, y, 0.02], 0.03, S.iron, 0.24);
    });
    return this;
  }

  /** A fire-escape landing: a slatted floor centred on the origin with a railing as high as your hip. */
  landing(w: number, d: number, s: Skin): this {
    this.fine(() => { for (let i = 0; i <= Math.round(d / 0.16); i++) this.bar([-w / 2, 0, -d / 2 + i * 0.16], [w / 2, 0, -d / 2 + i * 0.16], 0.03, s, 0.06); });
    const ring: V3[] = [[-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [-w / 2, 0, d / 2]];
    ring.forEach((p, i) => {
      const n = ring[(i + 1) % 4], len = Math.hypot(n[0] - p[0], n[2] - p[2]), posts = Math.round(len / 0.32);
      this.bar(p, n, 0.08, s);
      this.bar([p[0], 1.05, p[2]], [n[0], 1.05, n[2]], 0.05, s);
      this.fine(() => { for (let k = 0; k < posts; k++) { const x = p[0] + ((n[0] - p[0]) * k) / posts, z = p[2] + ((n[2] - p[2]) * k) / posts; this.bar([x, 0, z], [x, 1.05, z], k ? 0.022 : 0.05, s); } });
    });
    return this;
  }

  /** A railing round a circle: posts, two rails. */
  railing(radius: number, y: number, sides: number, s: Skin): this {
    const p = (k: number, h: number): V3 => { const t = (k / sides) * Math.PI * 2; return [Math.sin(t) * radius, y + h, Math.cos(t) * radius]; };
    for (let k = 0; k < sides; k++) this.bar(p(k, 1.08), p(k + 1, 1.08), 0.05, s);
    this.fine(() => { for (let k = 0; k < sides; k++) { this.bar(p(k, 0), p(k, 1.08), 0.05, s); this.bar(p(k, 0.55), p(k + 1, 0.55), 0.035, s); } });
    return this;
  }

  /** A sheet hanging from y = 0: ribbed or flat, torn along its lower edge and curling out there. */
  sheet(w: number, h: number, s: Skin, o: { ribs?: boolean; tear?: number; curl?: number } = {}): this {
    const cols = Math.max(4, Math.round(w / 0.45)), rows = 3, tear = o.tear ?? 0.3, curl = o.curl ?? 0.3, soft = s.of === CANVAS;
    const p: THREE.Vector3[] = [], has = (o.ribs ? RIBS : 0) | UPRIGHT | (soft ? 0 : RIVETS), own = this.rng() * 255;
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const v = r / rows, low = r === rows ? 1 - tear * this.rng() : v * (1 - tear * 0.4);
      p.push(new THREE.Vector3((c / cols - 0.5) * w + (r === rows ? (this.rng() - 0.5) * 0.2 * (w / cols) : 0), -h * low, curl * v * v * (0.4 + this.rng() * 0.9)));
    }
    this.mesh(p, rows, cols, s, has, own, w, h);
    return this;
  }

  /** A tarpaulin hanging from y = 0 to -h: folded, torn at the hem. */
  tarp(w: number, h: number, s: Skin, folds = 5): this {
    const rows = 7, cols = folds * 4, p: THREE.Vector3[] = [];
    const phase = this.rng() * 6, lean = this.rng() * 2, pull = 0.25 + this.rng() * 0.5; // it hangs from `pull` more than from the rest
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const v = r / rows, u = c / cols, warp = u + 0.05 * Math.sin(u * 9 + lean) + 0.06 * v * Math.sin(u * 5 + phase);
      const wave = (0.35 + 0.9 * Math.abs(Math.sin(u * 2.7 + lean))) * Math.sin(warp * folds * Math.PI * 1.7 + phase + v * 1.1) + 0.7 * Math.sin(warp * folds * 2.3 + phase * 2 - v * 2.6) + (this.rng() - 0.5) * 0.35;
      const notch = r === rows ? 0.74 + 0.3 * this.rng() : 1, slit = r >= rows - 1 && c % 7 === 3 ? 0.86 : 1;
      p.push(new THREE.Vector3(((u - pull) * (1 - 0.24 * Math.sin(v * 2.4)) + pull - 0.5) * w + (this.rng() - 0.5) * 0.14 * v, -h * v * notch * slit - (Math.sin(u * folds * Math.PI) ** 2 * 0.2 + 0.5 * Math.abs(u - pull)) * (1 - v), wave * w * 0.035 * (0.35 + v)));
    }
    this.mesh(p, rows, cols, s, UPRIGHT, this.rng() * 255, w, h);
    this.pipe([-w / 2 - 0.2, 0, 0], [w / 2 + 0.2, 0, 0], 0.05, S.iron, 6);
    return this;
  }

  /** Both sides of a grid of points, smooth. */
  private mesh(p: THREE.Vector3[], rows: number, cols: number, s: Skin, has: number, own: number, w: number, h: number): void {
    this.paint(s);
    this.set(new THREE.Matrix4());
    const n = p.map(() => new THREE.Vector3()), t = new THREE.Vector3(), u = new THREE.Vector3(), q = new THREE.Vector3();
    const tris: number[][] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * (cols + 1) + c, d = a + cols + 1; tris.push([a, d, a + 1], [a + 1, d, d + 1]); }
    for (const [a, b, c] of tris) { t.copy(p[b]).sub(p[a]).cross(u.copy(p[c]).sub(p[a])); n[a].add(t); n[b].add(t); n[c].add(t); }
    n.forEach((v) => v.normalize());
    for (const back of [1, -1]) for (const [a, b, c] of tris) for (const i of back > 0 ? [a, b, c] : [a, c, b])
      this.corner(q.copy(p[i]).addScaledVector(n[i], 0.025 * back).applyMatrix4(this.m), t.copy(n[i]).multiplyScalar(back).transformDirection(this.m), p[i].x, p[i].y + h / 2, w / 2, h / 2, s, has, own);
  }

  /** A blank billboard centred on the origin, facing -z: ribbed sheets on a frame, one torn loose, struts behind. */
  billboard(w: number, h: number, s: Skin): this {
    const across = Math.max(3, Math.round(w / 1.22)), each = w / across, gone = Math.floor(this.rng() * across);
    for (let i = 0; i < across; i++) {
      const x = -w / 2 + each * (i + 0.5);
      if (i !== gone) this.box([x, 0, 0], [each - 0.03, h, 0.05], s, [0, 0, 0], RIVETS);
      else this.at([x, h / 2, 0.06], [-0.12, Math.PI, 0.03], () => this.sheet(each - 0.05, h * 0.62, S.zinc, { ribs: true, tear: 0.45, curl: 0.55 }));
    }
    for (const y of [-h / 2, h / 2]) this.beam([-w / 2 - 0.15, y, 0.12], [w / 2 + 0.15, y, 0.12], 0.16, S.iron);
    for (const x of [-w / 2, -w / 6, w / 6, w / 2]) this.bar([x, h / 2, 0.14], [x, -h / 2, 0.14], 0.1, S.iron);
    this.fine(() => {
      for (const x of [-w / 3, w / 3]) { this.bar([x, h * 0.4, 0.15], [x, -h * 0.2, 1.1], 0.08, S.rust); this.bar([x, -h * 0.4, 0.15], [x, -h * 0.2, 1.1], 0.08, S.rust); }
      // the catwalk for the people who paste the posters, and their lamps
      this.box([0, -h / 2 - 0.1, -0.5], [w, 0.05, 0.6], S.zinc);
      for (const x of [-w / 3, 0, w / 3]) { this.pipe([x, h / 2, 0], [x, h / 2 + 0.4, -0.7], 0.025, S.iron, 4); this.box([x, h / 2 + 0.36, -0.8], [0.4, 0.12, 0.2], S.black, [0.5, 0, 0]); }
    });
    return this;
  }

  /** A rooftop air unit centred on the origin: a louvred box with a fan in its top. */
  airUnit(w: number, h: number, d: number, s: Skin): this {
    this.box([0, 0, 0], [w, h, d], s);
    const r = Math.min(w, d) * 0.4, slats = Math.round((h * 0.72) / 0.13);
    this.fine(() => {
      for (const z of [-1, 1]) {
        this.box([0, 0, z * (d / 2 + 0.012)], [w * 0.88, h * 0.78, 0.03], S.tar);
        for (let i = 0; i < slats; i++) this.bar([-w * 0.43, -h * 0.36 + i * 0.13, z * (d / 2 + 0.05)], [w * 0.43, -h * 0.36 + i * 0.13, z * (d / 2 + 0.05)], 0.02, s, 0.1);
      }
      this.drum([0, h / 2 + 0.1, 0], r, 0.24, S.zinc, { sides: 24, caps: 0 });
      this.drum([0, h / 2 + 0.03, 0], r * 0.98, 0.04, S.tar, { sides: 24, caps: 2 });
      for (let k = 0; k < 5; k++) this.at([0, h / 2 + 0.12, 0], [0, (k * Math.PI * 2) / 5, 0], () => this.box([0, 0, r * 0.5], [r * 0.34, 0.02, r * 0.9], S.steel, [0, 0, 0.35]));
      for (let k = 0; k < 6; k++) { const x = -r + (r * 2 * (k + 0.5)) / 6, z = Math.sqrt(r * r - x * x); this.bar([x, h / 2 + 0.22, -z], [x, h / 2 + 0.22, z], 0.02, S.iron); }
    });
    for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) this.bar([x, -h / 2 - 0.1, z], [x, h / 2 + 0.04, z], 0.1, S.iron);
    return this;
  }

  /** The shed over a stairwell: ribbed walls, a door a person fits through, a lamp over it. Stands on y = 0, door at +z. */
  bulkhead(w: number, h: number, d: number, s: Skin): this {
    this.box([0, h / 2, 0], [w, h, d], s, [0, 0, 0], RIBS);
    this.box([0, h + 0.06, 0.1], [w + 0.4, 0.12, d + 0.5], S.zinc, [0.05, 0, 0]);
    this.fine(() => {
      this.box([w * 0.1, 1.03, d / 2 + 0.03], [0.92, 2.06, 0.06], S.red);
      this.box([w * 0.1, 1.05, d / 2 + 0.015], [1.08, 2.16, 0.05], S.iron);
      this.box([w * 0.1 + 0.34, 1.0, d / 2 + 0.09], [0.05, 0.16, 0.07], S.steel);
      this.box([w * 0.1, 2.3, d / 2 + 0.1], [0.26, 0.14, 0.2], S.zinc);
    });
    return this;
  }

  /** A cable hanging between two points. */
  cable(a: V3, b: V3, sag: number, radius: number, s: Skin = S.tar, parts = 6): this {
    const p = (i: number): V3 => { const u = i / parts; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - sag * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u]; };
    for (let i = 0; i < parts; i++) this.pipe(p(i), p(i + 1), radius, s, 4);
    return this;
  }
  /** Several of them, tied together at both ends. */
  bundle(a: V3, b: V3, sag: number, count: number, radius = 0.045): this {
    this.fine(() => {
      for (let i = 0; i < count; i++) {
        const j = () => (this.rng() - 0.5) * radius * 5;
        this.cable([a[0] + j(), a[1] + j(), a[2] + j()], [b[0] + j(), b[1] + j(), b[2] + j()], sag * (0.55 + this.rng() * 0.8), radius * (0.7 + this.rng() * 0.6), [S.tar, S.tar, S.rope, S.red][i % 4]);
      }
    });
    return this;
  }

  /** A crane chain hanging from y = 0: open links as long as a forearm, and at its end a hook block or nothing. */
  chain(length: number, hook = false): this {
    const l = 0.36, w = 0.2, t = 0.055, n = Math.floor(length / (l - 2 * t));
    this.fine(() => { for (let i = 0; i < n; i++) this.at([0, -i * (l - 2 * t) - l / 2, 0], [0, (i % 2) * (Math.PI / 2) + 0.2, 0], () => {
      const c: V3[] = [[-w / 2, l / 2 - 0.08, 0], [0, l / 2, 0], [w / 2, l / 2 - 0.08, 0], [w / 2, -l / 2 + 0.08, 0], [0, -l / 2, 0], [-w / 2, -l / 2 + 0.08, 0]];
      c.forEach((p, k) => this.pipe(p, c[(k + 1) % 6], t / 2, S.rust, 3));
    }); });
    if (hook) {
      this.box([0, -length, 0], [0.5, 0.62, 0.36], S.yellow);
      this.pipe([0, -length - 0.3, 0], [0, -length - 0.62, 0], 0.07, S.steel, 8);
      const p = (k: number): V3 => { const a = (k / 7) * 4.4 - 0.2; return [Math.sin(a) * 0.27, -length - 0.86 + Math.cos(a) * 0.27, 0]; };
      for (let k = 0; k < 7; k++) this.pipe(p(k), p(k + 1), 0.075, S.steel, 6);
    }
    return this;
  }

  /** The lamp's housing: a deep hood round a disc facing +z at `p`, bolted, with cooling fins behind. */
  bezel(p: V3, radius: number, s: Skin): this {
    this.at(p, [Math.PI / 2, 0, 0], () => {
      const sides = 36, R = radius;
      this.drum([0, -0.28, 0], R * 1.12, 1, s, { sides, top: R * 1.2, caps: 1 });
      this.drum([0, 0.3, 0], R * 1.2, 0.2, s, { sides, top: R * 1.24, caps: 0 });
      // the inside of the hood, and its rolled lip
      for (let k = 0; k < sides; k++) {
        const c = (i: number, r: number, y: number): V3 => { const a = (i / sides) * Math.PI * 2; return [Math.sin(a) * r, y, Math.cos(a) * r]; };
        this.bar(c(k, R * 1.15, 0.24), c(k + 1, R * 1.15, 0.24), R * 0.16, k % 4 ? s : S.iron, 0.36);
      }
      this.fine(() => { for (let k = 0; k < 3; k++) this.drum([0, -0.36 - k * 0.16, 0], R * 1.2, 0.05, S.iron, { sides, caps: 3 }); });
    });
    return this;
  }

  /** What bolts a core on: a flanged dish behind it, claws bent round it, and the cables that feed it. */
  mount(p: V3, out: V3, radius: number): this {
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...out).normalize()));
    this.at(p, [e.x, e.y, e.z], () => {
      const R = radius;
      this.drum([0, -R * 0.72, 0], R * 1.28, R * 0.14, S.zinc, { sides: 24, caps: 7 });
      this.fine(() => {
        this.drum([0, -R * 1.02, 0], R * 0.8, R * 0.5, S.iron, { sides: 16, caps: 1 });
        this.drum([0, -R * 0.56, 0], R * 0.95, R * 0.26, S.tar, { sides: 24, top: R * 1.12, caps: 0 });
      });
      for (let k = 0; k < 5; k++) this.fine(() => {
        const a = (k * Math.PI * 2) / 5 + 0.3, c = (r: number, y: number): V3 => [Math.sin(a) * r * R, y * R, Math.cos(a) * r * R];
        this.bar(c(1.2, -0.7), c(1.22, 0.05), R * 0.13, S.rust, R * 0.13);
        this.bar(c(1.22, 0.05), c(0.98, 0.52), R * 0.11, S.rust, R * 0.11);
        this.drum(c(1.2, -0.62), R * 0.12, R * 0.12, S.steel, { sides: 6, smooth: false });
      });
      this.bundle([R * 0.9, -R * 0.95, 0], [R * 0.2, -R * 1.6, R * 1.1], 0.3, 3, 0.05);
      this.bundle([-R * 0.9, -R * 0.95, 0], [-R * 0.3, -R * 1.7, -R], 0.25, 2, 0.05);
    });
    return this;
  }

  // ---- put together

  /** How open to the sky each corner is: a few short rays through a coarse map of where the bone's scrap is. */
  private shade(): void {
    const full = new Map<number, Set<number>>();
    const key = (x: number, y: number, z: number) => (Math.floor(x / VOXEL) + 512) * 1048576 + (Math.floor(y / VOXEL) + 512) * 1024 + Math.floor(z / VOXEL) + 512;
    for (const h of [this.big, this.small]) for (let i = 0; i < h.bone.length; i += 3) {
      let set = full.get(h.bone[i]);
      if (!set) full.set(h.bone[i], (set = new Set()));
      const p = h.pos, o = i * 3, ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2], vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2];
      const nu = Math.ceil(Math.hypot(ux, uy, uz) / (VOXEL * 0.9)), nv = Math.ceil(Math.hypot(vx, vy, vz) / (VOXEL * 0.9));
      for (let a = 0; a <= nu; a++) for (let b = 0; b <= nv * (1 - a / nu) + 0.01; b++) set.add(key(p[o] + (ux * a) / nu + (vx * b) / nv, p[o + 1] + (uy * a) / nu + (vy * b) / nv, p[o + 2] + (uz * a) / nu + (vz * b) / nv));
    }
    const ways: V3[] = [];
    for (let i = 0; i < 14; i++) { const y = 1 - ((i + 0.5) / 14) * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996; ways.push([Math.cos(a) * r, y, Math.sin(a) * r]); }
    const known = new Map<string, number>();
    for (const h of [this.big, this.small]) for (let i = 0; i < h.bone.length; i++) {
      const set = full.get(h.bone[i])!, o = i * 3, [x, y, z, nx, ny, nz] = [h.pos[o], h.pos[o + 1], h.pos[o + 2], h.nor[o], h.nor[o + 1], h.nor[o + 2]];
      const id = `${h.bone[i]}:${(x * 8) | 0}:${(y * 8) | 0}:${(z * 8) | 0}:${Math.round(nx * 2)}:${Math.round(ny * 2)}:${Math.round(nz * 2)}`;
      let open = known.get(id);
      if (open === undefined) {
        let shut = 0, all = 0;
        for (const [wx, wy, wz] of ways) {
          const dot = wx * nx + wy * ny + wz * nz;
          if (dot < 0.15) continue;
          all += dot;
          for (const d of [0.62, 1.05, 1.7]) if (set.has(key(x + nx * 0.12 + wx * d, y + ny * 0.12 + wy * d, z + nz * 0.12 + wz * d))) { shut += dot * (1 - d * 0.36); break; }
        }
        open = Math.max(0.12, 1 - shut / all);
        known.set(id, open);
      }
      h.paint[i * 4 + 3] = open;
    }
  }

  /** The geometry. Its first `userData.shadow` corners are what throws the shadow; `last` is the bone after the last. */
  build(last = 0): THREE.BufferGeometry {
    this.shade();
    const { big, small } = this, n = big.bone.length + small.bone.length;
    const g = new THREE.BufferGeometry();
    const join = <T extends Float32Array | Int8Array | Uint8Array>(out: T, a: number[], b: number[], k: number): T => {
      for (let i = 0; i < a.length; i++) out[i] = a[i] * k;
      for (let i = 0; i < b.length; i++) out[a.length + i] = b[i] * k;
      return out;
    };
    const nor = new Int8Array(n * 4), index = new Uint8Array(n * 4), weight = new Uint8Array(n * 4);
    [big, small].forEach((h, half) => h.bone.forEach((b, i) => {
      const o = (half ? big.bone.length : 0) + i;
      for (let k = 0; k < 3; k++) nor[o * 4 + k] = Math.round(h.nor[i * 3 + k] * 127);
      index[o * 4] = b;
      index[o * 4 + 1] = last;
      weight[o * 4] = 255;
    }));
    g.setAttribute('position', new THREE.BufferAttribute(join(new Float32Array(n * 3), big.pos, small.pos, 1), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('paint', new THREE.BufferAttribute(join(new Uint8Array(n * 4), big.paint.map((v) => Math.min(1, v)), small.paint.map((v) => Math.min(1, v)), 255), 4, true));
    g.setAttribute('face', new THREE.BufferAttribute(join(new Float32Array(n * 4), big.face, small.face, 1), 4));
    g.setAttribute('look', new THREE.BufferAttribute(join(new Uint8Array(n * 4), big.look, small.look, 1), 4));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4, true));
    g.userData.shadow = big.bone.length;
    return g;
  }
}
