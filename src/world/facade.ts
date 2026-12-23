// The buildings: outlines pulled up into walls and roofs, one mesh per 256 m cell, with the windows drawn by the shader
// from the bay and floor numbers each wall carries, their depth and the rooms behind them included. Parapets and cornices
// are real. And the places on the roofs and walls where tanks, machines, awnings and fire escapes go.
import * as THREE from 'three';
import type { BuildingRow, CityData } from '../types';
import { layerOf } from './materials';
import { cityMaterial, glsl, type CityUniforms, type Grid } from './sky';
import type { Spot } from './scatter';

const CELL = 256; // m
const SKIRT = 4; // m the walls go on below the ground, for slopes
const STREET_FLOOR = 4.6; // m, the storefront under the first row of windows
const RUN_BREAK = Math.cos(THREE.MathUtils.degToRad(28)); // corners flatter than this carry the bays on round a curve

/** A number in 0..1 that is always the same for the same place. */
export const hash2 = (x: number, y: number) => {
  let h = Math.imul(Math.round(x * 10) | 0, 374761393) ^ Math.imul(Math.round(y * 10) | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** What a wall's windows look like close up; the shader knows them by number. */
const SASH = 0, PAIR = 1, RIBBON = 2, PIER = 3, CURTAIN = 4, LOFT = 5;
interface Facade { bay: number; floor: number; w: number; h: number; glass: number; type: number; layer: number; cornice: boolean }
const BRICK = layerOf('brick'), STONE = layerOf('stone'), PRECAST = layerOf('precast'), METAL = layerOf('metal');

/** How a building's walls are made and its windows laid out: bay and floor in metres, the window as a share of both. */
function facadeOf(b: BuildingRow, seed: number): Facade {
  if (b.s === 21) return { bay: 3, floor: 4, w: 0, h: 0, glass: 0, type: RIBBON, layer: METAL, cornice: false }; // a spire or a dome: no windows
  const tall = b.t > 70, [red, , blue] = b.w, more = hash2(seed * 977, 3);
  if (b.s === 10) return { bay: 1.5 + 0.35 * Math.round(seed * 4), floor: 3.9, w: 0.95, h: seed > 0.6 ? 0.82 : 0.7, glass: 1, type: CURTAIN, layer: METAL, cornice: false };
  if (Math.max(...b.w) < 80) return { bay: 1.8, floor: 3.8, w: 0.72, h: 0.68, glass: 0.6, type: PIER, layer: METAL, cornice: false };
  const ruddy = red - blue > red * 0.32;
  // brick and brownstone rows: narrow windows, well apart
  if (b.s === 3 || b.s === 4 || b.s === 5 || b.s === 13 || b.s === 16) return { bay: 2.3 + seed * 0.6, floor: 3.4, w: 0.43, h: 0.56, glass: 0.1, type: SASH, layer: BRICK, cornice: b.t < 45 };
  // lofts and garages: wide openings
  if (b.s === 2 || b.s === 11 || b.s === 12) return { bay: 3.4 + seed, floor: 4.1, w: 0.74, h: 0.64, glass: 0.2, type: LOFT, layer: ruddy || more < 0.35 ? BRICK : STONE, cornice: b.t < 60 };
  // tiled flats, plain to the roof
  if (b.s === 20) return { bay: 2.7 + seed * 0.8, floor: 3.2, w: 0.5 + seed * 0.18, h: 0.5, glass: 0.15, type: PAIR, layer: PRECAST, cornice: false };
  // offices and flats: bands, piers or plain punched windows
  if (b.s === 9 || seed > 0.8) return { bay: 3.2, floor: 3.7, w: 0.96, h: 0.48, glass: 0.5, type: RIBBON, layer: ruddy ? BRICK : PRECAST, cornice: false };
  if (tall && seed < 0.35) return { bay: 2.1, floor: 3.7, w: 0.54, h: 0.62, glass: 0.3, type: PIER, layer: ruddy ? BRICK : STONE, cornice: false };
  return { bay: 2.6 + seed, floor: 3.5 + seed * 0.3, w: 0.44 + seed * 0.14, h: 0.55, glass: 0.15, type: more < 0.5 ? SASH : PAIR, layer: ruddy || (b.s === 6 && more < 0.6) ? BRICK : more < 0.75 ? STONE : PRECAST, cornice: b.t < 75 && more < 0.7 };
}

/** The outline in metres, wound so that (-tz, tx) of an edge (tx, tz) points outwards; null when it encloses nothing. */
function outlineOf(r: number[]): number[] | null {
  const p: number[] = [];
  for (let i = 0; i + 1 < r.length; i += 2) {
    const x = r[i] / 10, z = r[i + 1] / 10, n = p.length;
    if (Number.isFinite(x) && Number.isFinite(z) && !(n && p[n - 2] === x && p[n - 1] === z)) p.push(x, z);
  }
  while (p.length > 2 && p[0] === p[p.length - 2] && p[1] === p[p.length - 1]) p.length -= 2;
  if (p.length < 6) return null;
  let area = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) area += p[j] * p[i + 1] - p[i] * p[j + 1];
  if (Math.abs(area) < 0.2) return null;
  if (area > 0) {
    const q: number[] = [];
    for (let i = p.length - 2; i >= 0; i -= 2) q.push(p[i], p[i + 1]);
    return q;
  }
  return p;
}

interface Volume { b: BuildingRow; p: number[]; roof: number[] }

/** Triangles of the outline, each wound to face up; empty when it cannot be cut into any. */
function triangulate(p: number[]): number[] {
  const out: number[] = [];
  try {
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < p.length; i += 2) contour.push(new THREE.Vector2(p[i], p[i + 1]));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const cross = (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[a * 2 + 1]) - (p[b * 2 + 1] - p[a * 2 + 1]) * (p[c * 2] - p[a * 2]);
      if (cross < 0) out.push(a, b, c);
      else out.push(a, c, b);
    }
  } catch { return []; }
  return out;
}

const VERTEX_HEAD = /* glsl */`
attribute vec4 aFacade;
attribute vec4 aTint;
attribute vec4 aWindow;
attribute vec4 aKind;
varying vec4 vFacade;
flat varying vec4 vTint;
flat varying vec4 vWindow;
flat varying vec4 vKind;`;

const HEAD = /* glsl */`
varying vec4 vFacade; // the bay number along the wall, the floor number, the bay's width and the floor's height in m
flat varying vec4 vTint; // colour, seed
flat varying vec4 vWindow; // the window's share of the bay and of the floor, glassiness, floors / 255
float cityUnder = 0.0; // m the roofs around stand above the pixel
flat varying vec4 vKind; // photograph, window type, part (0 wall, 1 roof, 2 trim), 1 for old stone details

// What a pane reflects: the sky, or the towers over the road, found by walking over the raster of the roofs.
vec3 cityMirror(vec3 p, vec3 r, float lod) {
  float flat_ = max(length(r.xz), 0.02), rise = r.y / flat_, under = cityUnder;
  vec2 d = r.xz / flat_;
  vec3 sky = citySky(r, lod);
  #ifdef CITY_MIRROR
    float s = 5.0;
    for (int i = 0; i < 15; i++) {
      vec2 q = p.xz + d * s;
      float y = p.y + rise * s;
      vec3 f = textureLod(uField, (q - uFieldBox.xy) * uFieldBox.zw, 0.0).rgb;
      if (y < f.b) {
        float id = cityHash(floor(q / 26.0));
        float lit = smoothstep(-3.0, 3.0, y - f.r) * max(dot(-d, normalize(SUN_DIR.xz)), 0.0);
        vec3 wall = mix(${glsl(0x8d8478)}, mix(${glsl(0x7d5548)}, ${glsl(0xb9ac98)}, id), 0.7);
        // rows of windows over there
        vec2 g = CITY_GRID * q;
        float bays = (abs(dot(d, CITY_E1.xz)) > 0.7 ? g.y : g.x) / 2.9;
        float fade = 1.0 - smoothstep(30.0, 90.0, s);
        wall *= 1.0 - 0.55 * mix(0.3, step(0.45, fract(y / 3.6)) * step(0.5, fract(bays)), fade);
        return wall * (SUN_LIGHT * lit + mix(vec3(0.3, 0.31, 0.33), vec3(0.62, 0.7, 0.8), smoothstep(-40.0, 10.0, y - f.g)));
      }
      s *= 1.27;
    }
    return r.y < 0.0 ? vec3(0.1, 0.1, 0.1) : sky;
  #else
    float line = clamp(under / 45.0, -0.2, 2.0) + 0.5 * (cityHash(floor(d * 9.0)) - 0.5);
    return mix(vec3(0.16, 0.155, 0.15), sky, smoothstep(line - 0.06, line + 0.06, rise));
  #endif
}

// The room behind a pane: a box, looked into along rd from ro on the glass (z goes in). day: light from outside.
vec3 cityRoom(vec3 ro, vec3 rd, vec3 size, float id, float lit, vec3 day, float shop) {
  vec3 wall = (sign(rd) * size * vec3(0.5, 0.5, 1.0) - ro * vec3(1.0, 1.0, 0.0)) / (abs(rd) + 1e-4) * sign(rd);
  float tx = abs(wall.x), ty = abs(wall.y), tz = size.z / max(rd.z, 1e-3), t = min(min(tx, ty), tz);
  bool level = ty < tx && ty < tz, back = !level && tz < tx;
  vec3 h = ro + rd * t;
  float r1 = fract(id * 17.31), r2 = fract(id * 53.7);
  vec3 paint = mix(vec3(0.56, 0.5, 0.42), mix(vec3(0.42, 0.45, 0.46), vec3(0.6, 0.55, 0.47), r2), r1);
  vec3 c;
  float lamp = 0.0;
  if (level) {
    if (rd.y > 0.0) {
      c = vec3(0.62);
      lamp = step(abs(fract(h.x / 1.5) - 0.5), 0.13) * step(abs(fract(h.z / 2.2) - 0.5), 0.36);
    } else c = mix(vec3(0.16, 0.13, 0.1), vec3(0.3, 0.29, 0.27), r2);
  } else if (back) {
    c = paint * 0.85;
    // a door, a shelf, a picture: whatever stands at the back
    vec2 q = vec2(h.x + size.x * (r1 - 0.5) * 0.6, h.y + size.y * 0.5);
    c = mix(c, vec3(0.2, 0.15, 0.11), step(abs(q.x), 0.45) * step(q.y, 2.1) * step(0.35, r2));
    float shelf = shop * step(q.y, 2.3);
    vec3 goods = mix(vec3(0.42, 0.33, 0.24), vec3(0.24, 0.27, 0.27), cityHash(floor(vec2(h.x * 5.0, h.y * 3.0)) + id * 91.0));
    c = mix(c, goods * step(0.12, fract(h.y * 2.2)), shelf);
  } else c = paint * 0.9;
  // what stands near the window: goods on show, or the edge of a desk
  float tn = (shop > 0.5 ? 0.75 : 1.3) / max(rd.z, 1e-3);
  if (tn < t) {
    vec3 q = ro + rd * tn;
    float item = floor(q.x / 0.62), k = cityHash(vec2(item, id * 73.0)), up = q.y + size.y * 0.5;
    float high = shop > 0.5 ? 0.45 + 1.15 * k * step(0.3, k) : 0.78 + 0.35 * step(0.7, k);
    float wide = shop > 0.5 ? 0.2 + 0.1 * fract(k * 9.0) : up < 0.78 ? 0.5 : 0.24;
    if (up < high && abs(fract(q.x / 0.62) - 0.5) < wide / 0.62 && (shop > 0.5 || r2 > 0.4)) {
      h = q;
      c = shop > 0.5 ? vec3(0.2, 0.16, 0.125) * (0.35 + 1.3 * cityHash(vec2(item, id))) : vec3(0.16, 0.14, 0.12);
      lamp = 0.0;
    }
  }
  float in_ = exp(-h.z * 0.42);
  vec3 lamps = mix(vec3(1.0, 0.74, 0.46), vec3(1.0, 0.9, 0.76), step(0.45, r1));
  return c * (day * (0.12 + 0.88 * in_) + lit * lamps * mix(0.42, 0.26, shop) * (0.6 + 0.4 * smoothstep(-0.5, 0.5, h.y / size.y))) + lamp * lit * lamps * 1.6;
}`;

const ROOF = /* glsl */`
    vec2 m = CITY_GRID * vCityP.xz, mx = dFdx(m), my = dFdy(m);
    bool stones = seed < 0.42;
    vec2 off = floor(vec2(seed * 91.0, seed * 37.0));
    cityTile(stones ? ${layerOf('gravel')} : ${layerOf('tar')}, m + off, mx, my, ratio, relief);
    vec3 again, unused;
    cityTile(stones ? ${layerOf('gravel')} : ${layerOf('tar')}, m.yx * 0.31 + off, mx.yx * 0.31, my.yx * 0.31, again, unused);
    float lum = cityLuma(base);
    vec3 c = mix(vec3(lum), base, 0.4);
    c *= clamp(lum, 0.075, 0.42) / max(lum, 0.01);
    c = mix(c, vec3(0.2, 0.18, 0.15), stones ? 0.6 : 0.15) * vec3(1.05, 1.0, 0.92);
    c *= mix(vec3(cityLuma(ratio)), ratio, 0.6) * mix(1.0, cityLuma(again), 0.6);
    vec2 fm = fwidth(m);
    if (!stones) {
      // sheets rolled out side by side, and mended squares
      float row = floor(m.x / 1.05);
      c *= 0.94 + 0.12 * cityHash(vec2(row, seed * 77.0));
      float seam = cityLines(m.x / 1.05, fm.x / 1.05, 0.045) + cityLines((m.y + row * 3.7) / 9.0, fm.y / 9.0, 0.006);
      c *= 1.0 - 0.38 * min(seam, 1.0);
      vec2 g = m / vec2(3.4, 2.7) + seed * 30.0;
      float mend = step(0.88, cityHash(floor(g))) * cityBox(fract(g) - 0.5, vec2(0.32, 0.36), fwidth(g) + 0.004);
      c = mix(c, c * mix(0.6, 1.5, cityHash(floor(g) + 7.0)), mend * 0.8);
    }
    // rain leaves tide marks and dark hollows
    float pond = cityNoise(m * 0.17 + seed * 60.0) * 0.7 + cityNoise(m * 0.71) * 0.3;
    c *= mix(1.0, 0.74, smoothstep(0.52, 0.6, pond)) * (1.0 + 0.2 * smoothstep(0.045, 0.0, abs(pond - 0.53)));
    c *= 0.82 + 0.36 * cityNoise(m * 0.055 + 9.0);
    diffuseColor.rgb = c;
    cityS = normalize(cityN + cityN.y * (CITY_E1 * relief.x + CITY_E2 * relief.y) * (stones ? 0.8 : 0.5));
    cityRough = 0.92;`;

const COLOUR = /* glsl */`
  cityUnder = cityL.z;
  float u = vFacade.x, v = vFacade.y, B = vFacade.z, F = vFacade.w, seed = vTint.a, floors = floor(vWindow.w * 255.0 + 0.5);
  int layer = int(vKind.x + 0.5), type = int(vKind.y + 0.5);
  float old = vKind.w;
  vec3 base = vTint.rgb, ratio, relief;
  base = mix(vec3(cityLuma(base)), base, vec3(0.62)) * vec3(0.8, 0.765, 0.71); // the map's colours are stronger than walls are
  vec3 T = vec3(cityN.z, 0.0, -cityN.x); // the way u goes
  vec2 f = vec2(fwidth(u), fwidth(v));
  float metres = v * F + ${STREET_FLOOR.toFixed(1)}; // above the pavement
  vec2 at = vec2(u * B + seed * 71.0, metres), ax = dFdx(at), ay = dFdy(at);
  float dist = distance(vCityP, cameraPosition), near = 1.0 - smoothstep(60.0, 260.0, dist);
  if (vKind.z > 0.5 && vKind.z < 1.5) {
    ${ROOF}
  } else {
    float glass = vWindow.z, W = vWindow.x, H = vWindow.y;
    bool curtain = type == ${CURTAIN};
    vec2 fm = f * vec2(B, F); // a pixel, in m
    float street = (1.0 - step(0.0, v)) * step(0.02, W) * step(vKind.z, 0.5);
    float upper = step(0.0, v) * step(v, floors) * step(0.02, W) * step(vKind.z, 0.5);

    // ---- the wall: photograph, joints, tone from block to block, dirt
    bool trim = vKind.z > 1.5;
    if (street > 0.5 && layer == ${BRICK} && fract(seed * 7.7) < 0.55) layer = ${STONE}; // a stone base under the brick
    vec2 block = vec2(0.0), grid = vec2(0.0);
    float joint = 0.0, tone = 1.0;
    if (layer == ${STONE}) {
      grid = vec2(1.1, 0.62);
      float row = floor(at.y / grid.y);
      block = vec2(floor(at.x / grid.x + 0.5 * mod(row, 2.0)), row);
      joint = max(cityLines(at.x / grid.x + 0.5 * mod(row, 2.0), fm.x / grid.x, 0.012 / grid.x), cityLines(at.y / grid.y, fm.y / grid.y, 0.012 / grid.y));
    } else if (layer != ${BRICK} && !curtain) {
      block = vec2(floor(u), floor(v)); // cast panels, one to a window
      joint = max(cityLines(u, f.x, 0.022 / B), cityLines(v, f.y, 0.022 / F)) * step(0.0, v);
    }
    float h1 = cityHash(block + seed * 311.0);
    tone = layer == ${BRICK} ? 1.0 : 0.9 + 0.2 * mix(0.5, h1, 0.35 + 0.65 * near);
    cityTile(layer, at + block * vec2(1.37, 2.11), ax, ay, ratio, relief);
    vec3 wall;
    if (layer == ${BRICK}) {
      // the photograph's mortar is what is not red
      vec3 raw = ratio * CITY_MEAN[${BRICK}];
      float mortar = smoothstep(0.16, 0.42, raw.b);
      vec3 clay = mix(vec3(cityLuma(base)), base, 0.8) * mix(vec3(cityLuma(ratio)), ratio, 0.35) * 1.3;
      wall = mix(clay, mix(vec3(0.36, 0.33, 0.29), base * 1.15, 0.45), mortar * 0.85);
    } else wall = base * mix(vec3(cityLuma(ratio)), ratio, 0.45) * tone;
    wall *= 1.0 - 0.5 * joint;
    float cloud = cityNoise(at * vec2(0.09, 0.05) + seed * 19.0);
    wall *= 0.84 + 0.32 * cloud;
    float runs = cityNoise(vec2(at.x * 2.6, at.y * 0.16 + seed * 30.0)); // rain
    float roofline = (floors - v) * F + 1.2;
    float dirt = 0.4 * smoothstep(5.0, 0.0, roofline) * runs + 0.55 * smoothstep(1.6, 0.0, metres + 0.6 * runs) * step(vKind.z, 0.5);
    dirt += 0.22 * smoothstep(0.5, 0.85, runs) * near;
    wall *= 1.0 - (curtain ? 0.35 : 0.8) * clamp(dirt, 0.0, 0.8);

    // ---- where the pixel is in its window: p from the middle of the window, half its size in hw
    vec2 cell = floor(vec2(u, v)), size = vec2(B, F), hw = 0.5 * vec2(W * B, H * F);
    vec2 p = (vec2(fract(u), fract(v)) - 0.5) * size;
    bool shop = street > 0.5;
    if (shop) {
      cell = vec2(floor(u * 0.5), -7.0);
      size = vec2(2.0 * B, ${STREET_FLOOR.toFixed(1)});
      hw = curtain ? vec2(B * 0.97, 2.05) : vec2(B * 0.87, 1.5);
      p = vec2((fract(u * 0.5) - 0.5) * size.x, metres - (curtain ? 2.15 : 2.0));
    }
    float r1 = cityHash(cell + seed * 911.0), r2 = cityHash(cell.yx + seed * 577.0 + 3.7), r3 = cityHash(vec2(cell.y, seed * 313.0));
    float blurred = smoothstep(0.3, 0.8, max(f.x, f.y));
    float exact = cityBox(p, hw, max(fm, vec2(0.003)));
    float open = shop ? exact : upper * mix(exact, cityBars(u, f.x, W) * cityBars(v, f.y, H), blurred);

    // ---- old walls have sills, lintels and bands of paler stone
    vec3 pale = mix(base, vec3(0.5, 0.46, 0.39), layer == ${BRICK} ? 0.75 : 0.35) * (0.8 + 0.3 * cloud) * (0.9 + 0.2 * runs);
    float seen = 1.0 - smoothstep(0.05, 0.22, fm.y);
    float sill = 0.0, shadow = 0.0;
    if (!curtain && upper > 0.5 && type != ${PIER}) {
      float under = -hw.y - p.y; // how far below the opening
      float wide = smoothstep(hw.x + 0.1 + fm.x, hw.x + 0.1, abs(p.x));
      sill = wide * smoothstep(0.0, fm.y + 0.004, under) * smoothstep(0.13 + fm.y, 0.13, under);
      shadow = wide * smoothstep(0.12, 0.14, under) * smoothstep(0.34, 0.14, under);
      // water runs off the ends of the sill
      wall *= 1.0 - 0.4 * seen * smoothstep(0.13, 0.3, under) * smoothstep(1.5, 0.2, under) * smoothstep(0.3, 0.75, runs) * smoothstep(hw.x + 0.25, hw.x - 0.1, abs(p.x));
      if (old > 0.5) {
        float above = p.y - hw.y;
        sill = max(sill, wide * smoothstep(0.0, fm.y + 0.004, above) * smoothstep(0.24 + fm.y, 0.24, above));
      }
    }
    float band = 0.0;
    if (old > 0.5 && !trim) {
      band = cityBox(vec2(0.0, metres - ${(STREET_FLOOR - 0.35).toFixed(2)}), vec2(1.0, 0.3), max(fm, vec2(0.01)));
      if (floors > 5.0) band = max(band, cityBox(vec2(0.0, (v - floors + 1.0) * F), vec2(1.0, 0.16), max(fm, vec2(0.01))));
      shadow = max(shadow, smoothstep(0.24, 0.0, ${(STREET_FLOOR - 0.65).toFixed(2)} - metres) * step(metres, ${(STREET_FLOOR - 0.65).toFixed(2)}) * step(0.0, metres));
    }
    if (trim) wall = pale;
    wall = mix(wall, pale, max(sill * seen, band));
    float bump = (layer == ${BRICK} ? 1.1 : 0.7) * (1.0 - max(sill, band) * 0.95);
    vec3 S = cityN + (T * relief.x + vec3(0.0, 1.0, 0.0) * relief.y) * bump;
    float ao = 1.0 - 0.45 * shadow * seen, sunK = 1.0 - 0.75 * shadow * seen;
    ao *= mix(1.0, 0.6, smoothstep(2.5, 0.0, metres) * step(vKind.z, 0.5)); // the ground is dark
    cityRough = curtain || layer == ${METAL} ? 0.42 : 0.9;

    float solid = 1.0; // what is left for the diffuse light
    vec3 shine = vec3(0.0);
    vec3 look = vec3(dot(cityV, T), cityV.y, max(-dot(cityV, cityN), 0.02)); // the eye's way into the wall
    vec3 sun = vec3(dot(SUN_DIR, T), SUN_DIR.y, dot(SUN_DIR, cityN));
    float facing = look.z;
    vec3 day = mix(vec3(0.1, 0.1, 0.1), vec3(0.24, 0.27, 0.31), cityL.y);

    if (curtain && upper + street > 0.5) {
      // the panel between two floors is glass too, over something dark
      wall = mix(base * 0.3, vec3(0.05, 0.06, 0.07), 0.45) * (0.9 + 0.2 * r3);
    }
    if (open > 0.001) {
      // ---- set back into the wall: the ray meets the side of the opening or goes on to the glass
      float deep = shop ? 0.22 : curtain ? 0.05 : type == ${RIBBON} ? 0.16 : type == ${LOFT} ? 0.3 : 0.24;
      vec2 q = p + look.xy / max(look.z, 0.1) * deep * (1.0 - blurred);
      float pane = open * mix(cityBox(q, hw, max(fm, vec2(0.004))), 1.0, blurred);
      vec2 past = (hw * sign(look.xy) - p) / (abs(look.xy) + 1e-4) * sign(look.xy);
      bool flank = abs(past.x) < abs(past.y);
      vec3 inward = flank ? -T * sign(look.x) : vec3(0.0, -sign(look.y), 0.0);
      float dim = flank ? 0.62 : look.y < 0.0 ? 0.85 : 0.35;

      // the sun comes in at a slant, so lintel and jamb throw their shadow on the glass
      vec2 lean = sun.xy / max(sun.z, 0.06) * deep;
      float struck = sun.z > 0.0 ? cityBox(q + lean, hw, vec2(0.03) + fm) : 0.0;

      // ---- frame, mullions
      float rim = curtain ? 0.035 : 0.065;
      float frame = 1.0 - cityBox(q, hw - rim, max(fm, vec2(0.004)));
      vec2 parts = type == ${SASH} ? vec2(hw.x > 0.8 ? 2.0 : 1.0, 2.0) : type == ${PAIR} ? vec2(2.0, 1.0) : type == ${RIBBON} ? vec2(2.0, 1.0)
        : type == ${LOFT} ? vec2(4.0, 4.0) : type == ${PIER} ? vec2(1.0, 2.0) : vec2(1.0);
      if (shop) parts = vec2(curtain ? 2.0 : 3.0, 1.0);
      float bar = type == ${LOFT} && !shop ? 0.04 : 0.055;
      vec2 g = (q / hw * 0.5 + 0.5) * parts, gw = 2.0 * hw / parts;
      if (parts.x > 1.5) frame = max(frame, cityLines(g.x, fm.x / gw.x, bar / gw.x));
      if (parts.y > 1.5) frame = max(frame, cityLines(g.y, fm.y / gw.y, bar / gw.y));
      if (shop) frame = max(frame, cityBox(vec2(0.0, q.y - (hw.y - 0.62)), vec2(1.0, 0.035), max(fm, vec2(0.004))));
      frame = mix(frame, curtain ? 0.05 : 0.16, blurred);
      vec3 paint = seed < 0.35 ? vec3(0.055, 0.05, 0.045) : seed < 0.55 ? vec3(0.42, 0.41, 0.38) : seed < 0.75 ? vec3(0.05, 0.075, 0.06) : vec3(0.13, 0.1, 0.075);
      if (curtain) paint = seed < 0.5 ? vec3(0.2, 0.2, 0.2) : vec3(0.045);
      if (shop) paint = mix(paint, mix(vec3(0.035, 0.05, 0.045), mix(vec3(0.09, 0.03, 0.025), vec3(0.03, 0.045, 0.075), step(0.5, cityHash(cell + 5.0))), step(0.5, cityHash(cell + 3.0))), 0.7);

      // ---- blinds and curtains behind the glass
      float drop = r2 < 0.42 || shop ? -1.0 : fract(r2 * 7.0) * 0.75 + 0.1; // how far a blind is down
      float cloth = drop < 0.0 ? 0.0 : smoothstep(-0.01, 0.01, q.y / hw.y * 0.5 + 0.5 - (1.0 - drop));
      if (type == ${SASH} && r2 > 0.8) cloth = smoothstep(0.52, 0.56, abs(q.x) / hw.x + 0.03 * sin(q.y * 3.0)); // drawn aside
      cloth = mix(cloth, 0.24, blurred) * (curtain ? 0.55 : 1.0);
      vec3 clothes = mix(vec3(0.6, 0.55, 0.46), vec3(0.66, 0.65, 0.62), r1) * (0.88 + 0.12 * cityBars(q.y / 0.06, fm.y / 0.06, 0.6));

      // ---- the room
      float share = shop ? 0.6 : curtain ? 0.16 * smoothstep(0.35, 0.6, r3) : 0.075;
      float lit = mix(step(r1, share), shop ? 0.5 : 0.06, blurred) * (0.5 + 0.7 * r2);
      vec3 room = vec3(0.17, 0.16, 0.145) * day + lit * vec3(0.17, 0.125, 0.075);
      #ifdef CITY_ROOMS
        float show = 1.0 - smoothstep(0.12, 0.4, max(fm.x, fm.y));
        if (show > 0.0) {
          vec3 inside = cityRoom(vec3(q, 0.0) + vec3(0.0, shop ? -0.15 : 0.1, 0.0), look, vec3(size.x, size.y - 0.35, shop ? 6.5 : 3.6 + 3.0 * r3), r1 * 0.83 + seed * 0.17, lit, day, shop ? 1.0 : 0.0);
          room = mix(room, inside, show);
        }
      #endif
      room = mix(room, clothes * (day * 1.1 + SUN_LIGHT * 0.5 * struck * max(sun.z, 0.0) * cityL.x), cloth);
      vec3 tint = curtain ? mix(vec3(1.0), base / max(cityLuma(base), 0.02), 0.35) * vec3(0.5, 0.56, 0.56) : vec3(0.85, 0.88, 0.86);
      room *= tint;

      // ---- the glass: no pane is quite flat, nor quite in line with the next
      vec2 wave = vec2(cityNoise(at * 0.8 + r1 * 40.0), cityNoise(at.yx * 0.7 + r2 * 40.0)) - 0.5;
      vec2 tilt = (vec2(r1, r2) - 0.5) * (curtain ? 0.02 : 0.035) + wave * (curtain ? 0.007 : 0.012);
      vec3 n = normalize(cityN + (T * tilt.x + vec3(0.0, tilt.y, 0.0)) * (1.0 - 0.7 * blurred));
      vec3 r = reflect(cityV, n);
      if (dot(r, cityN) < 0.0) r = reflect(cityV, cityN);
      vec3 seenIn = dist < 900.0 ? cityMirror(vCityP + cityN * 0.5, r, 1.0 + 4.0 * blurred) : mix(vec3(0.17), citySky(vec3(r.x, abs(r.y), r.z), 4.0), smoothstep(30.0, -10.0, cityL.z));
      float f0 = curtain ? 0.2 + 0.14 * fract(seed * 13.0) : 0.085;
      float fresnel = f0 + (1.0 - f0) * pow(1.0 - facing, 5.0);
      vec3 flash = SUN_LIGHT * 60.0 * pow(max(dot(r, SUN_DIR), 0.0), 1800.0) * cityL.x;
      vec3 through = room * (1.0 - fresnel) + (seenIn * mix(vec3(1.0), tint * 1.7, curtain ? 0.4 : 0.0) + min(flash, vec3(24.0))) * fresnel;
      // dust along the bottom of the pane
      float dust = curtain ? 0.0 : 0.12 * smoothstep(-0.4, -1.0, q.y / hw.y) * cityNoise(at * 3.0);

      float clear = pane * (1.0 - frame);
      vec3 cheek = mix(wall, pale, old * 0.5) * dim;
      wall = mix(wall, cheek, open - pane);
      wall = mix(wall, paint, pane * frame);
      wall = mix(wall, vec3(0.4, 0.37, 0.32) * dust, clear);
      S = mix(S, mix(inward, cityN, 0.4), open - pane);
      S = mix(S, cityN, pane);
      ao = mix(ao, 0.8, open);
      sunK = mix(sunK, struck, pane);
      shine += through * clear;
      solid = 1.0 - clear;
    }
    if (curtain && street + upper > 0.5) {
      // spandrel glass and the joints of the panels
      float lines = max(cityLines(u, f.x, 0.05 / B), 0.0);
      vec3 r = reflect(cityV, normalize(cityN + (vec3(r1, r2, r3) - 0.5) * 0.02));
      float fresnel = 0.09 + 0.8 * pow(1.0 - facing, 5.0);
      shine += (1.0 - open) * (1.0 - lines) * fresnel * mix(vec3(0.17), citySky(vec3(r.x, abs(r.y), r.z), 3.0), smoothstep(-0.05, 0.25, r.y - clamp(cityL.z / 90.0, -0.1, 0.8)));
      wall = mix(wall, seed < 0.5 ? vec3(0.24) : vec3(0.05), lines * (1.0 - open));
    }
    diffuseColor.rgb = wall;
    totalEmissiveRadiance += shine;
    cityS = normalize(S);
    cityAO = ao;
    citySunK = sunK;
  }`;

export interface BuildingsView {
  objects: THREE.Object3D[];
  awnings: Spot[]; // sx is the width in metres
  escapes: Spot[]; // one flight of a fire escape each, sx: width, sy: height of the floor, both in metres
  dispose(): void;
}

/** Vertices and triangles that grow as they come. */
class Mesher {
  private room = 4096;
  v = 0;
  readonly index: number[] = [];
  private pos = new Float32Array(this.room * 3);
  private nor = new Int8Array(this.room * 4);
  private fac = new Float32Array(this.room * 4);
  private bytes = new Uint8Array(this.room * 12); // tint, window, kind
  readonly look = new Uint8Array(12);

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, floor: number, bay: number, fh: number): void {
    if (this.v === this.room) {
      this.room *= 2;
      const grow = <T extends Float32Array | Int8Array | Uint8Array>(a: T, size: number): T => { const b = new (a.constructor as new (n: number) => T)(this.room * size); b.set(a); return b; };
      this.pos = grow(this.pos, 3); this.nor = grow(this.nor, 4); this.fac = grow(this.fac, 4); this.bytes = grow(this.bytes, 12);
    }
    const { pos, nor, fac } = this, a = this.v * 3, b = this.v * 4;
    pos[a] = x; pos[a + 1] = y; pos[a + 2] = z;
    nor[b] = nx * 127; nor[b + 1] = ny * 127; nor[b + 2] = nz * 127;
    fac[b] = u; fac[b + 1] = floor; fac[b + 2] = bay; fac[b + 3] = fh;
    this.bytes.set(this.look, this.v * 12);
    this.v++;
  }
  /** The last four vertices, given counter-clockwise from outside. */
  quad(): void { const o = this.v - 4; this.index.push(o, o + 1, o + 2, o, o + 2, o + 3); }

  geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry(), n = this.v;
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 4), 4, true));
    geo.setAttribute('aFacade', new THREE.BufferAttribute(this.fac.slice(0, n * 4), 4));
    const bytes = this.bytes.slice(0, n * 12), shared = new THREE.InterleavedBuffer(bytes, 12);
    geo.setAttribute('aTint', new THREE.InterleavedBufferAttribute(shared, 4, 0, true));
    geo.setAttribute('aWindow', new THREE.InterleavedBufferAttribute(shared, 4, 4, true));
    geo.setAttribute('aKind', new THREE.InterleavedBufferAttribute(shared, 4, 8, false));
    geo.setIndex(this.index);
    geo.computeBoundingSphere();
    return geo;
  }
}

/** The outline moved out by d metres, corners kept sharp up to a point. */
function outset(p: number[], d: number): number[] {
  const n = p.length, out: number[] = [];
  for (let i = 0; i < n; i += 2) {
    const h = (i + n - 2) % n, j = (i + 2) % n;
    const ax = p[i] - p[h], az = p[i + 1] - p[h + 1], bx = p[j] - p[i], bz = p[j + 1] - p[i + 1], la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    const mx = -az / la - bz / lb, mz = ax / la + bx / lb, k = 2 / Math.max(0.8, mx * mx + mz * mz);
    out.push(p[i] + mx * d * k, p[i + 1] + mz * d * k);
  }
  return out;
}

/** `street(x, z, nx, nz)`: whether the wall there, facing (nx, nz), stands on a pavement. */
export function createBuildings(data: CityData, uniforms: CityUniforms, lite: boolean, street: (x: number, z: number, nx: number, nz: number) => boolean): BuildingsView {
  const steps = createBuildingsSteps(data, uniforms, lite, street);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

/** createBuildings, in small pieces: each `yield` is a place where it may wait for the next frame. */
export function* createBuildingsSteps(data: CityData, uniforms: CityUniforms, lite: boolean, street: (x: number, z: number, nx: number, nz: number) => boolean): Generator<void, BuildingsView> {
  const cells = new Map<number, Volume[]>();
  // walls that stand in the same plane as a taller part of the same building, which would flicker against each other
  const spans = new Map<string, number[]>();
  const edge = (p: number[], i: number) => { const j = (i + 2) % p.length; return `${p[i]},${p[i + 1]},${p[j]},${p[j + 1]}`; };
  const bottom = (b: BuildingRow) => b.b > 0 ? b.g + b.b : b.g - SKIRT;
  const beyond = data.far.buildings, plain = new Set(beyond);
  let done = 0;
  for (const b of [...data.buildings, ...beyond]) {
    if (++done % 64 === 0) yield;
    const p = outlineOf(b.r);
    if (!p || !(b.t > b.b)) continue;
    let x = 0, z = 0;
    for (let i = 0; i < p.length; i += 2) {
      x += p[i] / (p.length / 2);
      z += p[i + 1] / (p.length / 2);
      const key = edge(p, i), list = spans.get(key);
      if (list) list.push(bottom(b), b.g + b.t);
      else spans.set(key, [bottom(b), b.g + b.t]);
    }
    const cell = plain.has(b) ? CELL * 4 : CELL, key = (Math.floor(x / cell) * 1000 + Math.floor(z / cell)) * 2 + (cell === CELL ? 0 : 1);
    const v = { b, p, roof: triangulate(p) };
    const list = cells.get(key);
    if (list) list.push(v);
    else cells.set(key, [v]);
  }

  const material = cityMaterial(uniforms, {
    key: `facade-${lite}`, vertexHead: VERTEX_HEAD, head: (lite ? '' : '#define CITY_MIRROR\n#define CITY_ROOMS\n') + HEAD, colour: COLOUR,
    vertex: 'vFacade = aFacade; vTint = vec4(pow(aTint.rgb, vec3(2.2)), aTint.a); vWindow = aWindow; vKind = aKind;',
  });
  const objects: THREE.Object3D[] = [], awnings: Spot[] = [], escapes: Spot[] = [];
  for (const volumes of cells.values()) {
    const mesh = new Mesher(), look = mesh.look;
    for (const { b, p, roof } of volumes) {
      if (++done % 12 === 0) yield;
      const n = p.length, y0 = bottom(b), y1 = b.g + b.t, seed = b.q ?? hash2(p[0], p[1]);
      const f = facadeOf(b, seed), size = b.t - b.b;
      const shops = b.b > 0 ? 0 : STREET_FLOOR, rim = plain.has(b) ? 0 : size > 9 ? (f.type === CURTAIN ? 0.7 : 1) : size > 4.5 ? 0.5 : 0;
      const rise = size - shops - (size > 9 ? 1.2 : 0.5);
      const floors = rise < 2.4 ? 0 : Math.min(255, Math.max(1, Math.round(rise / f.floor)));
      const fh = floors ? rise / floors : f.floor;
      const floorAt = (y: number) => (y - (b.g + b.b) - shops) / fh;

      // walls: near-black ones lifted a little, and each building a shade off its neighbours
      const shade = 0.93 + 0.14 * seed;
      const paint = (c: readonly number[], low: number, part: number) => {
        // the palest walls keep their hue but no longer burn out in the sun
        const most = Math.max(...c), ease = most > 165 ? (165 + (most - 165) * 0.4) / most : 1;
        for (let i = 0; i < 3; i++) look[i] = Math.min(255, Math.max(low, c[i] * ease) * shade);
        look[3] = Math.floor(seed * 255);
        look[8] = f.layer; look[9] = f.type; look[10] = part; look[11] = f.cornice ? 1 : 0;
      };
      const glaze = (w: number, h: number) => { look[4] = w * 255; look[5] = h * 255; look[6] = f.glass * 255; look[7] = floors; };
      const lengths: number[] = [], corner: boolean[] = [], free: boolean[] = [];
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n, h = (i + n - 2) % n;
        const ax = p[i] - p[h], az = p[i + 1] - p[h + 1], bx = p[j] - p[i], bz = p[j + 1] - p[i + 1];
        const len = Math.hypot(bx, bz);
        lengths.push(len);
        corner.push(ax * bx + az * bz < RUN_BREAK * Math.hypot(ax, az) * len);
      }
      const m = n / 2, first = Math.max(0, corner.indexOf(true));
      let widest = 0, front = -1;
      paint(b.w, 58, 0);
      for (let s = 0; s < m;) {
        // a run of edges without a corner shares one row of bays, a whole number of them
        let e = s + 1, total = lengths[(first + s) % m];
        while (e < m && !corner[(first + e) % m]) total += lengths[(first + e++) % m];
        const bays = total < 1.7 ? 0 : Math.max(1, Math.round(total / f.bay));
        const bay = bays ? total / bays : 1;
        glaze(bays ? f.w : 0, f.h);
        let along = 0;
        for (; s < e; s++) {
          const i = (first + s) % m, a = i * 2, d = ((i + 1) % m) * 2, len = lengths[i], from = along;
          along += len;
          const list = spans.get(edge(p, a))!;
          let hidden = false;
          free[i] = rim > 0;
          for (let q = 0; q < list.length; q += 2) {
            if (list[q] <= y0 && list[q + 1] >= y1 && (list[q] < y0 || list[q + 1] > y1)) hidden = true;
            if (list[q] < y1 + 0.1 && list[q + 1] > y1 + 0.1) free[i] = false;
          }
          if (hidden) continue;
          const nx = -(p[d + 1] - p[a + 1]) / len, nz = (p[d] - p[a]) / len, top = y1 + (free[i] ? rim : 0);
          mesh.vert(p[a], y0, p[a + 1], nx, 0, nz, from / bay, floorAt(y0), bay, fh);
          mesh.vert(p[d], y0, p[d + 1], nx, 0, nz, along / bay, floorAt(y0), bay, fh);
          mesh.vert(p[d], top, p[d + 1], nx, 0, nz, along / bay, floorAt(top), bay, fh);
          mesh.vert(p[a], top, p[a + 1], nx, 0, nz, from / bay, floorAt(top), bay, fh);
          mesh.quad();
          if (b.b > 0 || len < 4 || size < 6 || f.type === CURTAIN || lite) continue;
          if (!street((p[a] + p[d]) / 2, (p[a + 1] + p[d + 1]) / 2, nx, nz)) continue;
          if (len > widest) { widest = len; front = i; }
          const place = (at: number): Spot => ({ x: p[a] + (p[d] - p[a]) * at / len, y: b.g, z: p[a + 1] + (p[d + 1] - p[a + 1]) * at / len, yaw: Math.atan2(nx, nz) });
          for (let j = Math.ceil((from / bay - 1) / 2); (2 * j + 2) * bay <= along + 0.1; j++) {
            if (2 * j * bay < from - 0.1 || hash2(p[a] + j * 3, p[a + 1]) > 0.3) continue;
            const colours = [0x23392e, 0x4f1f22, 0x1f2b3d, 0x8d8268, 0x25252a, 0x6b3a20];
            awnings.push({ ...place((2 * j + 1) * bay - from), y: b.g + 3.42, sx: bay * 1.8, tint: colours[Math.floor(hash2(p[a], j * 7) * colours.length)] });
          }
          if (f.type === SASH && f.layer === BRICK && b.t < 27 && front === i && len > 2 * bay + 1 && seed > 0.35) {
            const at = (Math.floor(bays / 2)) * bay - from;
            if (at > bay && at < len - bay) for (let q = 0; q < floors; q++) escapes.push({ ...place(at), y: b.g + shops + q * fh, sx: bay * 1.9, sy: fh });
          }
        }
      }

      // ---- the roof, its parapet, and a cornice on the older ones
      paint(b.f, 50, 1);
      glaze(0, 0);
      let o = mesh.v;
      if (roof.length) {
        for (let i = 0; i < n; i += 2) mesh.vert(p[i], y1, p[i + 1], 0, 1, 0, 0, 0, 1, 1);
        for (const t of roof) mesh.index.push(o + t);
      }
      paint(b.w, 58, 2);
      if (roof.length && b.b > 0) { // seen from below where it hangs over the street
        o = mesh.v;
        for (let i = 0; i < n; i += 2) mesh.vert(p[i], y0, p[i + 1], 0, -1, 0, 0, 0, 1, 1);
        for (let t = 0; t < roof.length; t += 3) mesh.index.push(o + roof[t], o + roof[t + 2], o + roof[t + 1]);
      }
      if (!rim || !roof.length) continue;
      const yt = y1 + rim, out = f.cornice && !lite ? 0.5 : f.type === CURTAIN ? 0.03 : 0.07;
      // from below the lip, out, up and over, and down behind the parapet: height and distance from the wall
      const profile = f.cornice && !lite ? [yt - 1.05, 0, yt - 0.6, 0.12, yt - 0.42, 0.46, yt - 0.1, out, yt, out, yt, -0.32, y1, -0.32]
        : lite ? [yt, 0.02, yt, -0.32, y1, -0.32] : [yt - 0.14, 0, yt - 0.14, out, yt, out, yt, -0.32, y1, -0.32];
      const rings: number[][] = [];
      for (let q = 1; q < profile.length; q += 2) rings.push(profile[q] === 0 ? p : outset(p, profile[q]));
      for (let i = 0; i < m; i++) {
        if (!free[i] || lengths[i] < 0.05) continue;
        const a = i * 2, d = ((i + 1) % m) * 2, len = lengths[i], nx = -(p[d + 1] - p[a + 1]) / len, nz = (p[d] - p[a]) / len;
        for (let q = 0; q + 1 < rings.length; q++) {
          const ya = profile[q * 2], yb = profile[q * 2 + 2], dy = yb - ya, dout = profile[q * 2 + 3] - profile[q * 2 + 1], l = Math.hypot(dy, dout);
          const no = dy / l, ny = -dout / l, A = rings[q], C = rings[q + 1];
          mesh.vert(A[a], ya, A[a + 1], nx * no, ny, nz * no, 0, floorAt(ya), 1, fh);
          mesh.vert(A[d], ya, A[d + 1], nx * no, ny, nz * no, len, floorAt(ya), 1, fh);
          mesh.vert(C[d], yb, C[d + 1], nx * no, ny, nz * no, len, floorAt(yb), 1, fh);
          mesh.vert(C[a], yb, C[a + 1], nx * no, ny, nz * no, 0, floorAt(yb), 1, fh);
          mesh.quad();
        }
      }
    }
    const drawn = new THREE.Mesh(mesh.geometry(), material);
    drawn.name = 'city-buildings';
    drawn.receiveShadow = true;
    drawn.castShadow = !plain.has(volumes[0].b);
    drawn.matrixAutoUpdate = false;
    objects.push(drawn);
  }
  return {
    objects, awnings, escapes,
    dispose() {
      for (const o of objects) (o as THREE.Mesh).geometry.dispose();
      material.dispose();
    },
  };
}

/** How far a point is inside the outline; negative outside. */
function depthIn(p: number[], x: number, z: number): number {
  let inside = false, best = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = p[j], az = p[j + 1], bx = p[i] - ax, bz = p[i + 1] - az;
    if (az > z !== p[i + 1] > z && x < ax + (z - az) / bz * bx) inside = !inside;
    const t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz)));
    best = Math.min(best, Math.hypot(x - ax - t * bx, z - az - t * bz));
  }
  return inside ? best : -best;
}

/** The wall's colour, half greyed. */
const hutTint = (w: number[]) => { const m = (w[0] + w[1] + w[2]) / 3; return w.reduce((h, c) => h * 256 + Math.round(c * 0.5 + m * 0.45), 0); };

export interface RoofSpots { tanks: Spot[]; units: Spot[]; huts: Spot[] }

/** Room for tanks, air handlers and stair heads. `top` is the height of what stands in each cell, so that nothing goes
 *  inside a taller part. */
export function roofSpots(data: CityData, top: Float32Array, grid: Grid): RoofSpots {
  const out: RoofSpots = { tanks: [], units: [], huts: [] };
  for (const b of data.buildings) {
    if (b.t - b.b < 7) continue;
    const p = outlineOf(b.r);
    if (!p) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, area = 0, long = 0, yaw = 0;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length, len = Math.hypot(p[j] - p[i], p[j + 1] - p[i + 1]);
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
      z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]);
      area += (p[j] * p[i + 1] - p[i] * p[j + 1]) / 2;
      if (len > long) { long = len; yaw = Math.atan2(-(p[j + 1] - p[i + 1]), p[j] - p[i]); }
    }
    const taken: { x: number; z: number; r: number }[] = [];
    /** The roomiest of some fixed random points, or null when none has `need` metres around it. */
    const place = (need: number, tries: number, salt: number): Spot | null => {
      let best = need, bx = 0, bz = 0;
      for (let i = 0; i < tries; i++) {
        const x = x0 + (x1 - x0) * hash2(x0 + i * 1.7 + salt, z0), z = z0 + (z1 - z0) * hash2(z0, x0 + i * 2.3 + salt);
        let room = Math.min(depthIn(p, x, z), need * 1.6);
        for (const t of taken) room = Math.min(room, Math.hypot(t.x - x, t.z - z) - t.r);
        if (room <= best) continue;
        const c = Math.floor((x - grid.x0) / grid.cell), r = Math.floor((z - grid.z0) / grid.cell);
        if (c < 0 || r < 0 || c >= grid.nx || r >= grid.nz || top[r * grid.nx + c] > b.g + b.t + 0.5) continue;
        best = room; bx = x; bz = z;
      }
      if (best === need) return null;
      taken.push({ x: bx, z: bz, r: need });
      return { x: bx, y: b.g + b.t, z: bz, yaw };
    };
    const seed = hash2(p[0], p[1]);
    if (b.k === 1) {
      const s = place(2.4, 40, 0) ?? place(1.5, 40, 0);
      if (s) { const k = 0.85 + 0.25 * seed; out.tanks.push({ ...s, sx: k, sy: k, sz: k }); }
    }
    if (area > 90) {
      const s = place(2.4, 14, 5);
      if (s) out.huts.push({ ...s, sx: 0.8 + 0.5 * seed, sz: 0.9 + 0.5 * hash2(z0, x0), tint: hutTint(b.w) });
    }
    for (let i = Math.min(6, Math.floor(area / 260 + seed)); i > 0; i--) {
      const s = place(1.9, 10, 11 + i * 3);
      if (s) { const k = 0.8 + 0.5 * hash2(s.x, s.z); out.units.push({ ...s, sx: k, sy: 0.85 + 0.4 * hash2(s.z, s.x), sz: k, tint: hash2(s.x, i) < 0.3 ? 0x737065 : 0x9ea19d }); }
    }
  }
  return out;
}
