// The light of the city: a warm late afternoon. The sun and sky, the haze, the baked sun and sky visibility, and the one
// patch that puts them all into a Lambert material. Dome, haze, window reflections and scene.environment all come from
// the same photographed sky, so they agree.
import * as THREE from 'three';
import { SURFACE_GLSL, type CityTextures } from './materials';

/** The unit vector to the sun. The photograph's sun is turned to stand here; it is 5 degrees off the cross streets, so
 *  they get long strips of light. */
export const SUN_DIR = (() => {
  const azimuth = THREE.MathUtils.degToRad(294), elevation = THREE.MathUtils.degToRad(24);
  return new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
})();
const SUN = new THREE.Color(1, 0.67, 0.36), SUN_POWER = 9.6; // irradiance, for exposure 1
const WARM = [1.1, 0.98, 0.84]; // the photograph's white balance, moved to later in the day
const SKY_SEEN = 0.78; // the sky as it is seen and mirrored, against the light it gives
/** exp(-(HAZE * distance)^2) of a thing's own colour is left. */
const HAZE = 0.00036;

const linear = new THREE.Color();
/** An sRGB hex colour as a linear GLSL vec3. */
export const glsl = (hex: number) => {
  linear.set(hex);
  return `vec3(${linear.r.toFixed(5)}, ${linear.g.toFixed(5)}, ${linear.b.toFixed(5)})`;
};

const SKY_GLSL = /* glsl */`
uniform sampler2D uSky;
const vec3 SUN_DIR = vec3(${SUN_DIR.toArray().map((v) => v.toFixed(5)).join(', ')});
const vec3 SUN_LIGHT = vec3(${SUN.toArray().map((v) => (v * SUN_POWER / Math.PI).toFixed(4)).join(', ')});
// the sky a direction looks into; lod blurs it
vec3 citySky(vec3 d, float lod) {
  vec2 at = vec2(atan(d.z, d.x) * 0.1591549 + 0.5, 1.0 - asin(clamp(d.y, 0.0, 1.0)) * 0.6366198);
  vec3 e = min(textureLod(uSky, vec2(at.x, min(at.y, 1.0 - exp2(lod - 11.0))), lod).rgb, vec3(0.98));
  e *= e;
  return e / (1.0 - e) * vec3(${WARM.map((v) => (v * SKY_SEEN).toFixed(3)).join(', ')});
}`;

const NOISE_GLSL = /* glsl */`
float cityHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float cityNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cityHash(i), cityHash(i + vec2(1, 0)), f.x), mix(cityHash(i + vec2(0, 1)), cityHash(i + vec2(1, 1)), f.x), f.y);
}
// under one step of an 8-bit screen, so the wide gradients do not show bands
float cityDither() { return (cityHash(gl_FragCoord.xy) - 0.5) / 255.0; }
// how much of a pixel f wide at x falls in the middle w of each unit cell: it turns to the flat average by itself
float cityBars(float x, float f, float w) {
  f = max(f, 0.002);
  vec2 e = vec2(x + 0.5 * f, x - 0.5 * f);
  vec2 i = floor(e) * w + clamp(fract(e) - 0.5 + 0.5 * w, vec2(0.0), vec2(w));
  return clamp((i.x - i.y) / f, 0.0, 1.0);
}
// a line w wide on every whole x
float cityLines(float x, float f, float w) { return cityBars(x + 0.5, f, w); }
// how much of a pixel f wide lies in the box of half size h
float cityBox(vec2 p, vec2 h, vec2 f) { vec2 d = clamp((h - abs(p)) / f + 0.5, 0.0, 1.0); return d.x * d.y; }`;

/** A raster over the city: nx by nz cells, row by row from the north-west corner. */
export interface Grid { x0: number; z0: number; cell: number; nx: number; nz: number }

/**
 * Bakes, for every column of the grid, the height the shadow of the city reaches (r) and the mean height of what stands
 * around (g), with the roofs themselves (b), which the windows reflect. `top` is the absolute height of the roof, or of the ground, in each cell. The sun does not move, so this
 * gives the whole city its shadows, also past the shadow map and in lite mode.
 */
export function bakeLight(top: Float32Array, g: Grid): THREE.DataTexture {
  const { nx, nz, cell } = g, n = nx * nz;
  const shade = new Float32Array(n).fill(-100);
  // digital lines away from the sun; every cell lies on exactly one
  const alongX = Math.abs(SUN_DIR.x) >= Math.abs(SUN_DIR.z);
  const main = alongX ? SUN_DIR.x : SUN_DIR.z, side = alongX ? SUN_DIR.z : SUN_DIR.x;
  const slope = side / main, len = alongX ? nx : nz, width = alongX ? nz : nx;
  const drop = cell * Math.hypot(1, slope) * SUN_DIR.y / Math.hypot(SUN_DIR.x, SUN_DIR.z);
  const reach = Math.ceil(Math.abs(slope) * len) + 1;
  for (let c = -reach; c < width + reach; c++) {
    let h = -100;
    for (let s = 0; s < len; s++) {
      const a = main > 0 ? len - 1 - s : s, b = c + Math.round(slope * a);
      if (b < 0 || b >= width) continue;
      const i = alongX ? b * nx + a : a * nx + b;
      shade[i] = h;
      h = Math.max(h, top[i]) - drop;
    }
  }
  // two box blurs, 28 m wide each
  let from = top, to = new Float32Array(n);
  const blur = (count: number, stride: number, lines: number, lineStride: number) => {
    const R = Math.round(14 / cell);
    for (let l = 0; l < lines; l++) {
      const o = l * lineStride, at = (k: number) => from[o + Math.min(count - 1, Math.max(0, k)) * stride];
      let sum = 0;
      for (let k = -R; k <= R; k++) sum += at(k);
      for (let k = 0; k < count; k++) {
        to[o + k * stride] = sum / (2 * R + 1);
        sum += at(k + R + 1) - at(k - R);
      }
    }
    from = to;
    to = new Float32Array(n);
  };
  for (let pass = 0; pass < 2; pass++) { blur(nx, 1, nz, nx); blur(nz, nx, nx, 1); }

  const half = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) {
    half[i * 4] = THREE.DataUtils.toHalfFloat(shade[i]);
    half[i * 4 + 1] = THREE.DataUtils.toHalfFloat(from[i]);
    half[i * 4 + 2] = THREE.DataUtils.toHalfFloat(top[i]);
  }
  const tex = new THREE.DataTexture(half, nx, nz, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export interface CityUniforms {
  [name: string]: THREE.IUniform;
  uField: THREE.IUniform<THREE.Texture>;
  uFieldBox: THREE.IUniform<THREE.Vector4>; // x0, z0, 1 / width, 1 / depth
  uTime: THREE.IUniform<number>;
  uGrid: THREE.IUniform<THREE.Vector2>;
  uFar: THREE.IUniform<THREE.Texture>;
  uFarBox: THREE.IUniform<THREE.Vector4>; // as uFieldBox
  uRoofs: THREE.IUniform<number>;
}
export const surfaceUniforms = (t: CityTextures) => ({ uAlbedo: { value: t.albedo }, uDetail: { value: t.detail }, uSky: { value: t.sky } });

const FIELD_GLSL = /* glsl */`
uniform highp sampler2D uField;
uniform vec4 uFieldBox;
uniform float uTime;
// the street grid: along the cross streets and along the avenues
uniform vec2 uGrid;
#define CITY_E1 vec3(uGrid.x, 0.0, uGrid.y)
#define CITY_E2 vec3(-uGrid.y, 0.0, uGrid.x)
#define CITY_GRID mat2(uGrid.x, -uGrid.y, uGrid.y, uGrid.x)
uniform highp sampler2D uFar;
uniform vec4 uFarBox;
uniform float uRoofs; // m, how high most roofs past the edge of the city are
// the land past the edge of the city: its height, 0..1 water, 0..1 green
vec3 cityFar(vec3 p) { return textureLod(uFar, (p.xz - uFarBox.xy) * uFarBox.zw, 0.0).rgb; }
varying vec3 vCityP;
varying vec3 vCityN;
vec2 cityUv(vec3 p) { return (p.xz - uFieldBox.xy) * uFieldBox.zw; }
// 1 over the city, 0 over the ground past its edge
float cityInside(vec3 p) {
  vec2 uv = cityUv(p), e = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return e.x * e.y;
}
// x: how much of the sun reaches p, y: how much of the sky, z: how far below the roofs around it is, in m
vec3 cityLight(vec3 p, vec3 n) {
  vec2 uv = cityUv(p + n * 2.6);
  // four taps, for the raster's stairs along a shadow's edge
  vec4 shade, stands;
  vec2 f = textureLod(uField, uv + vec2(0.6, 1.5) * uFieldBox.zw, 0.0).rg; shade.x = f.x; stands.x = f.y;
  f = textureLod(uField, uv + vec2(-1.5, 0.6) * uFieldBox.zw, 0.0).rg; shade.y = f.x; stands.y = f.y;
  f = textureLod(uField, uv + vec2(-0.6, -1.5) * uFieldBox.zw, 0.0).rg; shade.z = f.x; stands.z = f.y;
  f = textureLod(uField, uv + vec2(1.5, -0.6) * uFieldBox.zw, 0.0).rg; shade.w = f.x; stands.w = f.y;
  float in_ = cityInside(p);
  // the blocks past the edge of the map: light on the roofs, shade in the streets
  float up = in_ > 0.5 ? 0.0 : p.y - cityFar(p).r;
  float sun = mix(smoothstep(0.75 * uRoofs, 1.35 * uRoofs, up), dot(smoothstep(vec4(-3.0), vec4(0.4), p.y - shade), vec4(0.25)), in_);
  float under = mix(uRoofs - up, dot(stands, vec4(0.25)) - p.y, in_);
  return vec3(sun, 1.0 - 0.46 * smoothstep(-6.0, 50.0, under), under);
}
vec3 cityHaze(vec3 c, vec3 p) {
  vec3 d = p - cameraPosition;
  float r = length(d);
  float k = r * ${HAZE.toFixed(6)} * mix(1.0, 0.72, smoothstep(80.0, 600.0, 0.5 * (p.y + cameraPosition.y)));
  float f = 1.0 - exp(-k * k - 0.3 * k);
  return mix(c, citySky(normalize(vec3(d.x, r * 0.05, d.z)), 6.0) * 0.86, f);
}`;

export interface CityShader {
  key: string;
  vertexHead?: string;
  /** Runs after the position is known; may set vCityN. */
  vertex?: string;
  /** Runs first, and may move `transformed`. */
  move?: string;
  head?: string;
  /**
   * Sets diffuseColor.rgb and adds to totalEmissiveRadiance; may set cityS (the surface's normal, world), cityAO (share
   * of the sky light), citySunK (share of the sun) and cityRough (1: no shine). In scope: vCityP, vCityN, cityN, cityV
   * (eye to point), cityL (see cityLight).
   */
  colour: string;
}

/** A Lambert material lit by the sky, the city's light field and the shadow map, with a sun glint, and with the city's
 *  haze in place of the fog. */
export function cityMaterial(uniforms: CityUniforms, s: CityShader, params: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ ...params, fog: false });
  const sunLine = 'getDirectionalLightInfo( directionalLight, directLight );';
  m.customProgramCacheKey = () => `city-${s.key}`;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCityP;\nvarying vec3 vCityN;\n${s.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${s.move ?? ''}`)
      .replace('#include <project_vertex>', /* glsl */`#include <project_vertex>
        vec4 cityP = vec4(transformed, 1.0);
        vCityN = objectNormal;
        #ifdef USE_INSTANCING
          cityP = instanceMatrix * cityP;
          vCityN = mat3(instanceMatrix) * vCityN;
        #endif
        vCityP = (modelMatrix * cityP).xyz;
        ${s.vertex ?? ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nprecision highp sampler2DArray;\n${SKY_GLSL}\n${NOISE_GLSL}\n${FIELD_GLSL}\n${SURFACE_GLSL}\nvec3 citySunIn = vec3(0.0);\n${s.head ?? ''}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        vec3 cityN = normalize(vCityN);
        #ifdef DOUBLE_SIDED
          if (!gl_FrontFacing) cityN = -cityN;
        #endif
        vec3 cityV = normalize(vCityP - cameraPosition);
        vec3 cityL = cityLight(vCityP, cityN);
        vec3 cityS = cityN;
        float cityAO = 1.0, citySunK = 1.0, cityRough = 1.0;
        {${s.colour}}`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize((viewMatrix * vec4(cityS, 0.0)).xyz);')
      // the shadow map covers what is near; past its edge the baked shadows take over
      .replace('#include <lights_fragment_begin>', /* glsl */`
        float cityFar = 1.0;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          vec3 cityC = abs(vDirectionalShadowCoord[0].xyz * 2.0 - 1.0);
          cityFar = max(smoothstep(0.85, 0.98, max(cityC.x, cityC.y)), 1.0 - cityInside(vCityP));
        #endif
        #undef RE_Direct
        #define RE_Direct(light, a, b, c, d, e, f) { citySunIn += light.color; RE_Direct_Lambert(light, a, b, c, d, e, f); }
        ${THREE.ShaderChunk.lights_fragment_begin.replace(sunLine, `${sunLine}\n directLight.color *= mix(1.0, cityL.x, cityFar) * citySunK * step(0.0, dot(cityN, SUN_DIR));`)}`)
      .replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
        // what the sky does not light in a street, the walls and the ground around do
        vec3 cityBounce = mix(vec3(0.5, 0.43, 0.35), vec3(0.62, 0.5, 0.36), smoothstep(40.0, -10.0, cityL.z));
        reflectedLight.indirectDiffuse = (reflectedLight.indirectDiffuse * cityL.y + diffuseColor.rgb * cityBounce * (1.0 - cityL.y)) * cityAO;
        if (cityRough < 0.99) {
          vec3 h = normalize(SUN_DIR - cityV);
          float a = max(cityRough * cityRough, 0.004), nh = max(dot(cityS, h), 0.0), nl = max(dot(cityS, SUN_DIR), 0.0), b = nh * nh * (a * a - 1.0) + 1.0;
          float vh = 1.0 - max(dot(-cityV, h), 0.0);
          reflectedLight.directDiffuse += citySunIn * nl * min(a * a / (b * b), 400.0) * (0.04 + 0.96 * pow(vh, 5.0)) * 0.0796 / max(a, 0.12);
        }`)
      .replace('#include <opaque_fragment>', 'outgoingLight = cityHaze(outgoingLight, vCityP);\n#include <opaque_fragment>')
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb += cityDither();');
  };
  return m;
}

/** The sky as three wants it for scene.environment, with the city's own dull light below the horizon. */
function environment(image: CanvasImageSource | null): THREE.DataTexture {
  const w = 512, h = 256, data = new Float32Array(w * h * 4);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h / 2;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(168,178,190)';
  ctx.fillRect(0, 0, w, h / 2);
  if (image) ctx.drawImage(image, 0, 0, w, h / 2);
  const px = ctx.getImageData(0, 0, w, h / 2).data;
  const ground = [0.3, 0.27, 0.235];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const down = j - h / 2, from = (Math.min(j, h / 2 - 2) * w + i) * 4;
    // the first row of a data texture is the bottom of the picture
    const to = ((h - 1 - j) * w + i) * 4, k = down < 0 ? 0 : Math.min(1, 0.45 + down / 24);
    for (let c = 0; c < 3; c++) {
      const e = Math.min(0.98, px[from + c] / 255) ** 2;
      data[to + c] = e / (1 - e) * WARM[c] * (1 - k) + ground[c] * k;
    }
    data[to + 3] = 1;
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export interface SkyView {
  objects: THREE.Object3D[];
  environment: THREE.Texture;
  fog: THREE.FogExp2;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

const SHADOW_HALF = 150, SHADOW_BACK = 850, SHADOW_SIZE = 2048;

/** The dome, and the sun with its shadow map. The sky's own light is scene.environment. */
export function createSky(lite: boolean, textures: CityTextures): SkyView {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uSky: { value: textures.sky } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        #ifdef USE_REVERSED_DEPTH_BUFFER
          gl_Position.z = 0.0;
        #else
          gl_Position.z = gl_Position.w;
        #endif
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      ${SKY_GLSL}
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = citySky(d, 0.0);
        // the haze over the horizon, the same as over the far streets
        c = mix(c, citySky(normalize(vec3(d.x, 0.05, d.z)), 6.0) * 0.86, 0.85 * smoothstep(0.14, -0.01, d.y));
        float g = max(dot(d, SUN_DIR), 0.0);
        c += SUN_LIGHT * (0.12 * pow(g, 40.0) + 0.5 * pow(g, 600.0) + 9.0 * smoothstep(0.99993, 0.99997, g));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += cityDither();
      }`,
  }));
  dome.name = 'city-sky';
  dome.frustumCulled = false;
  dome.renderOrder = 1000; // after everything solid, behind it

  const sun = new THREE.DirectionalLight(SUN, SUN_POWER);
  sun.position.copy(SUN_DIR);
  if (!lite) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.22;
    const c = sun.shadow.camera;
    c.left = c.bottom = -SHADOW_HALF;
    c.right = c.top = SHADOW_HALF;
    c.near = 1;
    c.far = SHADOW_BACK + 500;
  }

  // the shadow map's axes, to move it by whole texels only
  const right = new THREE.Vector3(0, 1, 0).cross(SUN_DIR).normalize(), up = SUN_DIR.clone().cross(right);
  const texel = 2 * SHADOW_HALF / SHADOW_SIZE;
  const eye = new THREE.Vector3(), look = new THREE.Vector3(), centre = new THREE.Vector3();
  const env = environment(textures.skyImage);
  return {
    objects: [dome, sun, sun.target],
    environment: env,
    fog: new THREE.FogExp2(0xd9cdbd, HAZE * 1.15), // the haze as it looks on the screen: three's fog comes after the tone mapping
    update(camera) {
      if (lite) return;
      eye.setFromMatrixPosition(camera.matrixWorld);
      look.setFromMatrixColumn(camera.matrixWorld, 2).negate();
      centre.copy(eye).addScaledVector(look, SHADOW_HALF * 0.6);
      const r = Math.round(centre.dot(right) / texel) * texel, u = Math.round(centre.dot(up) / texel) * texel;
      sun.target.position.copy(right).multiplyScalar(r).addScaledVector(up, u).addScaledVector(SUN_DIR, centre.dot(SUN_DIR));
      sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, SHADOW_BACK);
    },
    dispose() {
      dome.geometry.dispose();
      dome.material.dispose();
      env.dispose();
      sun.dispose();
    },
  };
}
