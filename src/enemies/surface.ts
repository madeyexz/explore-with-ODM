// What the scrap is made of: one physically based material for all of it. Seven surfaces lie in two texture
// arrays; each face says which it is, how big it is and how worn, and the shader works out from that, in true metres, the
// chipped paint, rivets, plate seams, bare edges, grime and the streaks that run down from them.
import * as THREE from 'three';

/** The surfaces, in the order they are packed (public/materials/hollows/CREDITS.md). */
export const RUST = 0, PAINT = 1, ZINC = 2, WOOD = 3, CANVAS = 4, IRON = 5, STEEL = 6;
const LAYERS = 7;
/** What a face may have, added up. */
export const RIVETS = 1, SWAP = 2, PLATES = 4, RIBS = 8, UPRIGHT = 16, BOLTS = 32, DISC = 128;

// what each surface looks like on average (sRGB; then height, normal, roughness, metalness): seen until the maps arrive
const MEAN: readonly (readonly number[])[] = [
  [125, 78, 55, 128, 128, 200, 0], [230, 229, 228, 0, 128, 87, 0], [155, 145, 139, 128, 128, 128, 190], [85, 69, 54, 128, 128, 186, 0],
  [203, 203, 203, 128, 128, 186, 0], [81, 56, 49, 128, 128, 230, 5], [124, 122, 121, 128, 128, 117, 240],
];

function layers(size: number, data: Uint8Array<ArrayBuffer>, srgb: boolean): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(data, size, size, LAYERS);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export interface Surfaces { colour: THREE.IUniform<THREE.DataArrayTexture>; relief: THREE.IUniform<THREE.DataArrayTexture>; dispose(): void }

/** The surfaces, plain at once and whole when the pictures are here. If they do not come, plain it stays. */
export function loadSurfaces(): Surfaces {
  const a = new Uint8Array(LAYERS * 4), b = new Uint8Array(LAYERS * 4);
  MEAN.forEach((m, i) => { a.set([m[0], m[1], m[2], m[3]], i * 4); b.set([m[4], 128, m[5], m[6]], i * 4); });
  const surfaces: Surfaces = {
    colour: { value: layers(1, a, true) }, relief: { value: layers(1, b, false) },
    dispose() { gone = true; surfaces.colour.value.dispose(); surfaces.relief.value.dispose(); },
  };
  let gone = false;
  if (typeof document === 'undefined') return surfaces;
  const base = `${(import.meta.env as { BASE_URL?: string } | undefined)?.BASE_URL ?? '/'}materials/hollows/`;
  const picture = async (name: string) => {
    const r = await fetch(base + name);
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  };
  void (async () => {
    const [colour, relief, mask] = await Promise.all([picture('colour.jpg'), picture('relief.jpg'), picture('mask.jpg')]);
    const size = colour.width, n = size * size * 4, first = new Uint8Array(n * LAYERS), second = new Uint8Array(n * LAYERS);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const pen = canvas.getContext('2d', { willReadFrequently: true })!;
    const read = (from: ImageBitmap, i: number) => {
      pen.drawImage(from, 0, i * from.width, from.width, from.width, 0, 0, size, size);
      return pen.getImageData(0, 0, size, size).data;
    };
    for (let i = 0; i < LAYERS; i++) {
      const c = read(colour, i), r = read(relief, i), m = read(mask, i);
      for (let k = 0; k < n; k += 4) { c[k + 3] = m[k + 1]; r[k + 3] = m[k]; }
      first.set(c, i * n);
      second.set(r, i * n);
      await new Promise((go) => setTimeout(go)); // one surface at a time: no long frame
    }
    for (const p of [colour, relief, mask]) p.close();
    if (gone) return;
    surfaces.colour.value.dispose();
    surfaces.relief.value.dispose();
    surfaces.colour.value = layers(size, first, true);
    surfaces.relief.value = layers(size, second, false);
  })().catch((e: unknown) => console.warn('The hollows keep their plain surfaces:', e));
  return surfaces;
}

const VERTEX_HEAD = /* glsl */`#include <common>
attribute vec4 paint; // the square root of the colour, and how open to the sky it is
attribute vec4 face; // m from the middle of the face, and half its size (x below 0: it goes all the way round)
attribute vec4 look; // surface, what it has, a number of its own, wear
varying vec4 vPaint;
varying vec4 vFace;
varying vec4 vSpot; // where on its part, and how level it lies
flat varying vec4 vLook;
varying vec2 vDay;`;

const HEAD = /* glsl */`#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uColour;
uniform sampler2DArray uRelief;
varying vec4 vPaint;
varying vec4 vFace;
varying vec4 vSpot;
flat varying vec4 vLook;
varying vec2 vDay; // how much of the sun and of the sky get here past the buildings
float scrapHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float scrapNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(scrapHash(i), scrapHash(i + vec2(1, 0)), f.x), mix(scrapHash(i + vec2(0, 1)), scrapHash(i + vec2(1, 1)), f.x), f.y);
}
mat3 scrapFrame(vec3 at, vec3 n, vec2 uv) {
  vec3 q0 = dFdx(at), q1 = dFdy(at), a = cross(q1, n), b = cross(n, q0);
  vec2 s0 = dFdx(uv), s1 = dFdy(uv);
  vec3 t = a * s0.x + b * s1.x, u = a * s0.y + b * s1.y;
  float d = max(dot(t, t), dot(u, u)), k = d == 0.0 ? 0.0 : inversesqrt(d);
  return mat3(t * k, u * k, n);
}`;

const SURFACE = /* glsl */`
int layer = int(vLook.x + 0.5), has = int(vLook.y + 0.5);
float own = vLook.z / 255.0, wear = vLook.w / 255.0, open = vPaint.a;
vec3 tint = vPaint.rgb * vPaint.rgb;
#ifdef USE_INSTANCING_COLOR
  tint *= vColor.rgb;
#endif
vec2 at = vFace.xy, dx = dFdx(at), dy = dFdy(at), whole = abs(vFace.zw), plate = vec2(own * 91.0, own * 37.0);
float px = max(length(dx), length(dy)); // m a pixel covers
// a big face is put together from plates of a size two people can carry
vec2 c = at, h = whole;
bool plates = (has & ${PLATES}) != 0;
if (plates) {
  vec2 n = max(vec2(1.0), floor(2.0 * whole / vec2(1.22, 1.9) + 0.5)), s = 2.0 * whole / n, k = clamp(floor((at + whole) / s), vec2(0.0), n - 1.0);
  c = at + whole - (k + 0.5) * s;
  h = s * 0.5;
  plate += k;
}
vec2 rim = h - abs(c), along = c, toward = -sign(c); // m in from the edges, m along them, which way in is
if ((has & ${DISC}) != 0) { float r = length(at); rim = vec2(1e3, whole.x - r); along = vec2(atan(at.y, at.x) * (whole.x - 0.1), 0.0); }
else if (vFace.z < 0.0 && !plates) rim.x = 1e3;
float edge = min(rim.x, rim.y), chance = scrapHash(plate);

const float SIZE[${LAYERS}] = float[](1.7, 1.7, 2.3, 1.4, 0.5, 1.5, 1.6); // m each picture covers
bool swap = (has & ${SWAP}) != 0;
vec2 lie = plate * vec2(0.37, 0.61) + (swap ? vec2(at.y, -at.x) : vec2(at.x, -at.y));
vec2 gx = swap ? vec2(dx.y, -dx.x) : vec2(dx.x, -dx.y), gy = swap ? vec2(dy.y, -dy.x) : vec2(dy.x, -dy.y);
float size = SIZE[layer];
vec4 photo = textureGrad(uColour, vec3(lie / size, float(layer)), gx / size, gy / size);
vec4 relief = textureGrad(uRelief, vec3(lie / size, float(layer)), gx / size, gy / size);
vec4 rustPhoto = textureGrad(uColour, vec3(lie / 1.9 + 0.37, 0.0), gx / 1.9, gy / 1.9);
vec4 rustRelief = textureGrad(uRelief, vec3(lie / 1.9 + 0.37, 0.0), gx / 1.9, gy / 1.9);
float cloud = scrapNoise(vSpot.xy * 0.55 + vSpot.z * 0.7 + own * 40.0), ragged = rustPhoto.a - 0.5;

// rivets and bolts along the edges
vec2 slope = vec2(0.0);
float head = 0.0, ring = 0.0;
bool bolts = (has & ${BOLTS}) != 0;
float R = bolts ? 0.042 : 0.02, pitch = bolts ? 0.34 : 0.13, inset = bolts ? 0.11 : 0.05;
if ((has & ${RIVETS + BOLTS}) != 0) {
  float fade = 1.0 - smoothstep(R * 0.45, R * 1.5, px);
  vec2 q = vec2((fract(along.x / pitch) - 0.5) * pitch, rim.y - inset), p = vec2(rim.x - inset, (fract(along.y / pitch) - 0.5) * pitch);
  bool side = dot(p, p) < dot(q, q);
  vec2 o = side ? p : q;
  float r = length(o);
  head = smoothstep(R + px, R - px, r) * fade;
vec2 off = side ? vec2(o.x * toward.x, o.y) : vec2(o.x, o.y * toward.y);
  if ((has & ${DISC}) != 0) { vec2 e = normalize(at + vec2(1e-5)); off = vec2(-e.y, e.x) * o.x - e * o.y; }
  slope -= off * (1.1 / R) * head;
  ring = exp(-max(0.0, r - R) / (R * 0.9)) * fade;
}
if ((has & ${RIBS}) != 0) {
  float w = 6.2832 / 0.076, fade = 1.0 - smoothstep(0.012, 0.045, px);
  slope.x += 0.72 * cos(at.x * w) * fade;
  open *= 1.0 - 0.3 * fade * (0.5 - 0.5 * sin(at.x * w));
}

// streaks: rain runs down from the top of each plate and from its rivets
float streak = 0.0;
if ((has & ${UPRIGHT}) != 0) {
  float below = h.y - c.y, run = scrapNoise(vec2(c.x * 11.0 + plate.x * 7.0, c.y * 0.6 + plate.y * 3.0));
  streak = smoothstep(0.42, 0.85, run) * exp(-below * 0.75);
  if ((has & ${RIVETS}) != 0) {
    float o = (fract(c.x / pitch) - 0.5) * pitch, luck = scrapHash(vec2(floor(c.x / pitch), plate.x + plate.y * 3.1));
    streak = max(streak, exp(-o * o / 0.0006) * luck * exp(-max(0.0, below - inset) * (2.0 + 5.0 * chance)) * step(inset, below) * (1.0 - smoothstep(0.03, 0.09, px)));
  }
}
float grime = 1.0 - open;
float eaten = wear + 0.35 * grime + 0.3 * streak + 0.62 * (cloud - 0.5) + 0.3 * (chance - 0.5) + 0.34 * exp(-edge * 26.0) + 0.3 * ring;

vec3 skin = photo.rgb;
float rough = relief.z, metal = relief.w, rusty = 0.0;
vec2 bump = (relief.xy * 2.0 - 1.0) * (layer == ${CANVAS} ? 0.6 : 1.0);
if (swap) bump = bump.yx;
if (layer == ${PAINT}) {
  // the picture's chips, grown or shrunk by how worn it is here
  float chip = photo.a + (eaten - 0.65) * 1.05 + ragged * 0.12, soft = 0.025 + px * 0.6;
  rusty = smoothstep(0.5 - soft, 0.5 + soft, chip);
  float faded = 0.25 + 0.35 * cloud;
  vec3 coat = mix(tint, vec3(dot(tint, vec3(0.3, 0.55, 0.15))), faded * 0.45) * (0.85 + 0.3 * chance);
  skin = mix(photo.rgb, vec3(0.76), smoothstep(0.42, 0.5, photo.a)) * 1.12 * coat; // whole again where no chip is wanted
  float film = scrapNoise(vec2(at.x * 3.1, at.y * 0.9) + own * 23.0) * 0.6 + scrapNoise(at * 9.0 + own * 5.0) * 0.4;
  skin *= mix(vec3(1.0), vec3(0.5, 0.46, 0.4), smoothstep(0.35, 0.85, film) * (0.35 + wear)); // years of soot
  skin = mix(skin, skin * vec3(0.62, 0.5, 0.42), smoothstep(0.34, 0.5, chip) * 0.7); // stained before it lets go
  rough = clamp(rough + 0.12 + 0.25 * cloud, 0.0, 1.0);
  metal = 0.0;
} else if (layer == ${ZINC} || layer == ${STEEL}) {
  rusty = smoothstep(0.72, 1.0, eaten + ragged * 0.5);
  skin *= mix(vec3(1.0), tint, 0.6) * (0.85 + 0.25 * chance);
  rough = clamp(rough + 0.14 + (cloud - 0.5) * 0.2, 0.24, 1.0);
} else if (layer == ${WOOD}) {
  skin *= tint * (0.7 + 0.6 * cloud);
  skin = mix(skin, vec3(0.16, 0.15, 0.14) * (0.6 + photo.a), 0.35 * wear); // silvered by the weather
} else if (layer == ${CANVAS}) {
  // sun-bleached on top of the folds, dark where the rain soaked in, and holes worn through to the dark
  float mark = smoothstep(0.45, 0.8, scrapNoise(at * vec2(1.4, 0.8) + own * 9.0) * 0.75 + scrapNoise(at * vec2(9.0, 2.0)) * 0.3);
  skin *= mix(tint, vec3(dot(tint, vec3(0.34))), 0.35 * cloud) * (0.5 + 0.75 * cloud) * (1.0 - 0.35 * mark);
  if (scrapNoise(at * 2.6 + own * 31.0) + 0.1 * scrapNoise(at * 15.0) > 1.0 - 0.09 * smoothstep(0.2, -1.0, at.y / h.y)) discard;
  rough = 0.92;
} else {
  rusty = layer == ${IRON} ? smoothstep(0.5, 0.95, eaten + ragged * 0.7) * 0.85 : 0.0;
  skin *= tint * (0.72 + 0.5 * cloud);
}
vec3 rust = rustPhoto.rgb * (0.55 + 0.75 * cloud);
skin = mix(skin, rust, rusty);
rough = mix(rough, max(0.62, rustRelief.z), rusty);
metal *= 1.0 - rusty;
bump = mix(bump, rustRelief.xy * 2.0 - 1.0, rusty * 0.7);
// what the rain carried down lies on top
float stain = streak * (0.35 + 0.5 * wear);
skin = mix(skin, vec3(0.115, 0.05, 0.026), stain * (layer == ${RUST} || layer == ${IRON} ? 0.4 : 0.75));
metal *= 1.0 - 0.7 * stain;
rough = mix(rough, 0.85, stain);
// soot and oil where the air does not get to
skin *= mix(vec3(1.0), vec3(0.34, 0.31, 0.28), smoothstep(0.25, 0.9, grime));
// edges and rivet heads rubbed bare
if (layer != ${WOOD} && layer != ${CANVAS}) {
  float bare = max(smoothstep(0.02, 0.004, edge), head * 0.6) * smoothstep(0.45, 0.75, scrapNoise(at * 7.0 + own * 60.0)) * (1.0 - smoothstep(0.004, 0.03, px));
  skin = mix(skin, vec3(0.36, 0.34, 0.32), bare * 0.7);
  metal = mix(metal, 0.9, bare * 0.7);
  rough = mix(rough, 0.38, bare * 0.7);
}
// dust and droppings on what lies level
float dust = smoothstep(0.6, 0.98, vSpot.w) * (0.25 + 0.5 * cloud) * open;
skin = mix(skin, vec3(0.2, 0.18, 0.15), dust * 0.6);
rough = mix(rough, 0.95, dust);
metal *= 1.0 - dust * 0.8;
if (plates) {
  float seam = smoothstep(0.011 + px, 0.0, edge) * min(1.0, 0.011 / px);
  skin *= 1.0 - 0.75 * seam;
  open *= 1.0 - 0.6 * seam;
}
skin *= 1.0 - 0.4 * ring * (1.0 - head);
diffuseColor.rgb = skin;
#ifdef USE_INSTANCING_COLOR
  if (vColor.r > 1.0) { diffuseColor.rgb = vColor.rgb * 0.2; totalEmissiveRadiance += vColor.rgb; rough = 0.15; }
#endif`;

const swap = (from: string, pairs: [string, string][]) => pairs.reduce((s, [a, b]) => {
  if (!s.includes(a)) throw new Error(`three's shader has no ${a}`);
  return s.replace(a, b);
}, from);

const SUN = 'getDirectionalLightInfo( directionalLight, directLight );';

/** The one material of all scrap, still or flying. */
export function scrapMaterial(surfaces: Surfaces): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uColour = surfaces.colour;
    s.uniforms.uRelief = surfaces.relief;
    s.vertexShader = swap(s.vertexShader, [
      ['#include <common>', VERTEX_HEAD],
      ['#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint;\nvFace = face;\nvLook = look;\nvSpot = vec4(position, normal.y);\nvDay = vec2(1.0);'],
      // the last bone moves nothing: it brings what Hollow.daylight() found out (the second index of every corner is its number)
      ['#include <skinning_vertex>', `#include <skinning_vertex>
#ifdef USE_SKINNING
  mat4 day = getBoneMatrix(skinIndex.y);
  float up = clamp((skinned.y - day[1].x) * day[1].y, 0.0, 1.0) * 2.0;
  vDay = vec2(up < 1.0 ? mix(day[0].x, day[0].y, up) : mix(day[0].y, day[0].z, up - 1.0), mix(day[1].z, 1.0, up * 0.4));
#endif`],
    ]);
    s.fragmentShader = swap(s.fragmentShader, [
      ['#include <common>', HEAD],
      ['#include <color_fragment>', SURFACE],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = rough;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = metal;'],
      ['#include <normal_fragment_maps>', /* glsl */`
vec2 tilt = bump / max(0.4, sqrt(max(0.0, 1.0 - dot(bump, bump)))) - slope;
normal = normalize(scrapFrame(-vViewPosition, normal, vFace.xy) * vec3(tilt, 1.0));`],
      ['#include <lights_fragment_begin>', `float farOff = 1.0;
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  vec3 shadowEdge = abs(vDirectionalShadowCoord[0].xyz * 2.0 - 1.0);
  farOff = smoothstep(0.85, 0.98, max(shadowEdge.x, shadowEdge.y)); // near by, the shadow map knows better
#endif
${swap(THREE.ShaderChunk.lights_fragment_begin, [[SUN, `${SUN}\n directLight.color *= mix(1.0, vDay.x, farOff);`]])}`],
      ['#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= open * vDay.y;\nreflectedLight.indirectSpecular *= open * open * vDay.y;'],
    ]);
  };
  m.customProgramCacheKey = () => 'hollow-scrap';
  return m;
}
