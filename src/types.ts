// The contracts between the modules. Metres, seconds, radians; x east, y up, z south; yaw 0 faces +z.
import type * as THREE from 'three';

export interface Point3 { x: number; y: number; z: number }

/** One building volume of public/city/*.json (tools/build_city.py, tools/build_osm_city.py). */
export interface BuildingRow {
  r: number[]; // the outline, decimetres: x, z, x, z, ...
  g: number; // ground level under it (y); b and t are above it
  b: number; // underside
  t: number; // top
  w: [number, number, number]; // wall colour, 0..255
  f: [number, number, number]; // roof colour
  s: number; // building style (10: glass tower)
  k: number; // 1: has a rooftop water tank
  q?: number; // 0..1, the same for all slices of one tapering tower, so that their windows match
}
export type GroundClass = 'road' | 'walk' | 'plaza' | 'park' | 'lawn' | 'wood' | 'path' | 'water';
/** Digits, row by row from the north: 0 plain, 1 water, 2 green, 3 street. */
interface KindGrid { x0: number; z0: number; step: number; cols: number; rows: number; kind: string }
export interface CityData {
  bounds: [x0: number, z0: number, x1: number, z1: number];
  attribution: string;
  start: { x: number; z: number; yaw: number };
  /** The street grid: the way along the cross streets (eastwards), and how far apart avenues and streets are, m. */
  grid: { e: [number, number]; block: [number, number] };
  terrain: { step: number; cols: number; rows: number; y: number[] }; // y in centimetres, row by row from the north
  buildings: BuildingRow[];
  areas: { c: GroundClass; l: number; r: number[][]; o?: 1 }[]; // rings in decimetres, the first is the outer one; o: open water, however small
  /** Past the bounds, only to be looked at: the land at the points of a wide grid (y in decimetres), the height most
   *  roofs have there (m), and the blocks next to the map. */
  far: KindGrid & { y: number[]; roofs: number; buildings: BuildingRow[] };
  /** The ground of those blocks, cell by cell. Without it a plain grid of streets goes on. */
  rim?: KindGrid;
  /** One tile of an island (src/world/island.ts): the square it owns, which its ground and street things are drawn on;
   *  `bounds` is wider, so that its own buildings all lie in its rasters. */
  part?: [x0: number, z0: number, x1: number, z1: number];
  /** The neighbours' buildings that reach into `bounds`: they shape the rasters but are drawn by their own tiles. */
  edge?: Pick<BuildingRow, 'r' | 'g' | 'b' | 't'>[];
}

export interface Collider {
  /** Whether an upright cylinder with its feet at `pos` overlaps a building (one it could step onto does not count). */
  blocked(pos: Point3, radius: number, height: number, stepUp?: number): boolean;
  /** The highest floor at or below `feet` (+0.5 m): the street or a roof. Without `feet`, the street. */
  groundHeight(x: number, z: number, feet?: number): number;
  /** Push the cylinder out of buildings; true if it moved. */
  resolve(pos: Point3, radius: number, height: number, stepUp?: number): boolean;
  inside(x: number, z: number): boolean;
  /** Whether the street level there is open water, too deep to stand in. */
  water(x: number, z: number): boolean;
}
/** What stands in the street, too small for the map: trunks, posts and parked cars. */
export interface Obstacles {
  resolveTrees(pos: { x: number; z: number }, r: number, y: number): boolean;
}

/** Where the body is and how it leans, written by the harness every frame. */
export interface BodyPose {
  x: number; y: number; z: number; // feet
  yaw: number; pitch: number; roll: number;
  vx: number; vz: number; vy: number;
  stride: number; // ground speed the legs show
  wind: number; // 0..1
  focus: Point3; // where the camera aims
}

export type SoundKind = 'fire' | 'bite' | 'dash' | 'land' | 'swing' | 'crack' | 'shatter' | 'step' | 'slam' | 'hurt';
export type PlaySound = (kind: SoundKind, at?: Point3, size?: number) => void;

/** What the hollows need to know of the player. */
export interface Target { x: number; y: number; z: number; vx: number; vy: number; vz: number; safe: boolean }

export interface HollowHooks {
  collider: Collider;
  sound: PlaySound;
  /** A blow landed on the player: the velocity it adds, and the damage (0..100). */
  hit(vx: number, vy: number, vz: number, damage: number): void;
  /** A hollow fell: where, and its height in metres. */
  felled(at: THREE.Vector3, height: number): void;
}
