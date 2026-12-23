// Many copies of small things: the full shape near the eye, a plain one further off, nothing in the far distance.
import * as THREE from 'three';

/** Where one copy stands. yaw 0 faces +z; tint colours the shape's white parts; pitch lifts its front (+z). */
export interface Spot { x: number; y: number; z: number; yaw: number; pitch?: number; sx?: number; sy?: number; sz?: number; tint?: number }

export interface Range {
  near: number; // m the full shape is drawn to
  far: number; // m the plain shape is drawn to
}

const STEP = 8; // m the eye moves before the copies are dealt out again
/** For the material of the plain copies: those the full shape stands for are folded away. */
export const FAR_VERTEX = /* glsl */`uniform vec4 uNearEye;`;
export const FAR_MOVE = /* glsl */`
  #ifdef USE_INSTANCING
    if (distance(instanceMatrix[3].xyz, uNearEye.xyz) < uNearEye.w) transformed = vec3(0.0);
  #endif`;

export class Scatter {
  readonly objects: THREE.InstancedMesh[] = [];
  readonly count: number;
  private readonly near: THREE.InstancedMesh;
  private readonly cells: { mesh: THREE.InstancedMesh; x: number; z: number }[] = [];
  private readonly at: Float32Array; // x, y, z of each copy
  private readonly matrices: Float32Array;
  private readonly tints: Float32Array;
  private readonly eye = new THREE.Vector3(Infinity, 0, 0);

  /** `nearEye` is the uniform the plain copies' material folds by; each scatter needs its own. */
  constructor(name: string, spots: Spot[], shape: THREE.BufferGeometry, material: THREE.Material, private readonly range: Range, most: number,
    plain?: { shape: THREE.BufferGeometry; material: THREE.Material; nearEye: THREE.Vector4 }, shadows = true) {
    const n = this.count = spots.length;
    this.at = new Float32Array(n * 3);
    this.matrices = new Float32Array(n * 16);
    this.tints = new Float32Array(n * 3);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), turn = new THREE.Euler(0, 0, 0, 'YXZ'), c = new THREE.Color();
    spots.forEach((o, i) => {
      this.at.set([o.x, o.y, o.z], i * 3);
      m.compose(p.set(o.x, o.y, o.z), q.setFromEuler(turn.set(-(o.pitch ?? 0), o.yaw, 0)), s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1)).toArray(this.matrices, i * 16);
      c.set(o.tint ?? 0xffffff).toArray(this.tints, i * 3);
    });
    this.near = new THREE.InstancedMesh(shape, material, Math.min(most, Math.max(1, n)));
    this.near.setColorAt(0, c);
    this.near.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.near.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.near.count = 0;
    this.near.frustumCulled = false; // its copies are all round the eye
    this.near.castShadow = shadows;
    this.near.receiveShadow = true;
    this.near.name = name;
    this.objects.push(this.near);
    this.nearEye = plain?.nearEye;
    if (!plain) return;
    const CELL = this.cell; // one mesh of plain copies each
    const lists = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const key = Math.floor(spots[i].x / CELL) * 1000 + Math.floor(spots[i].z / CELL), list = lists.get(key);
      if (list) list.push(i);
      else lists.set(key, [i]);
    }
    for (const list of lists.values()) {
      const mesh = new THREE.InstancedMesh(plain.shape, plain.material, list.length);
      list.forEach((i, k) => {
        mesh.setMatrixAt(k, m.fromArray(this.matrices, i * 16));
        mesh.setColorAt(k, c.fromArray(this.tints, i * 3));
      });
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.name = `${name}-far`;
      this.objects.push(mesh);
      const a = spots[list[0]];
      this.cells.push({ mesh, x: (Math.floor(a.x / CELL) + 0.5) * CELL, z: (Math.floor(a.z / CELL) + 0.5) * CELL });
    }
  }
  private readonly nearEye?: THREE.Vector4;
  private get cell(): number { return this.range.far > 600 ? 512 : 256; } // m

  update(eye: THREE.Vector3): void {
    if (this.eye.distanceToSquared(eye) < STEP * STEP) return;
    this.eye.copy(eye);
    const { at, near, matrices, tints } = this, m = near.instanceMatrix.array as Float32Array, t = near.instanceColor!.array as Float32Array;
    const most = near.instanceMatrix.count, reach = this.range.near;
    let k = 0;
    for (let i = 0, j = 0; i < this.count && k < most; i++, j += 3) {
      const dx = at[j] - eye.x, dy = at[j + 1] - eye.y, dz = at[j + 2] - eye.z;
      if (dx * dx + dy * dy + dz * dz >= reach * reach) continue;
      for (let e = 0, a = i * 16, b = k * 16; e < 16; e++) m[b + e] = matrices[a + e];
      t[k * 3] = tints[j]; t[k * 3 + 1] = tints[j + 1]; t[k * 3 + 2] = tints[j + 2];
      k++;
    }
    near.count = k;
    near.visible = k > 0;
    near.instanceMatrix.needsUpdate = near.instanceColor!.needsUpdate = true;
    this.nearEye?.set(eye.x, eye.y, eye.z, reach);
    const far = this.range.far + this.cell * 0.71;
    for (const c of this.cells) c.mesh.visible = (c.x - eye.x) ** 2 + (c.z - eye.z) ** 2 < far * far;
  }

  dispose(): void { for (const o of this.objects) o.dispose(); }
}
