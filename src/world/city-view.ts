// Everything of the city that is only seen: buildings, ground, streets, trees, sky, light and haze.
import * as THREE from 'three';
import type { BuildingRow, CityData, Obstacles } from '../types';
import { mapCitySteps } from './areas';
import { createBuildingsSteps, roofSpots } from './facade';
import { createGround } from './ground-view';
import { loadCityTextures, type CityTextures } from './materials';
import { outskirtTrees } from './outskirts';
import { bakeLight, createSky, surfaceUniforms, type CityUniforms } from './sky';
import { createPosts } from './posts';
import { createStreet, streetSpots } from './street';

/** The land past the edge of the map for the shaders; see cityFar in sky.ts. */
export function farTexture({ far }: Pick<CityData, 'far'>): THREE.DataTexture {
  const half = new Uint16Array(far.y.length * 4), one = THREE.DataUtils.toHalfFloat(1);
  far.y.forEach((y, i) => { half.set([THREE.DataUtils.toHalfFloat(y / 10), far.kind[i] === '1' ? one : 0, far.kind[i] === '2' ? one : 0, one], i * 4); });
  const tex = new THREE.DataTexture(half, far.cols, far.rows, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** What all the parts of one city share: its photographs, the clock, the street grid and the land past the edge. */
export type SharedUniforms = Pick<CityUniforms, 'uTime' | 'uGrid' | 'uFar' | 'uFarBox' | 'uRoofs'> & Record<string, THREE.IUniform>;
export function sharedUniforms(data: Pick<CityData, 'far' | 'grid'>, textures: CityTextures, farTex = farTexture(data)): SharedUniforms {
  const { far } = data;
  return {
    ...surfaceUniforms(textures),
    uTime: { value: 0 },
    uGrid: { value: new THREE.Vector2(...data.grid.e) },
    uFar: { value: farTex },
    uFarBox: { value: new THREE.Vector4(far.x0 - far.step / 2, far.z0 - far.step / 2, 1 / (far.cols * far.step), 1 / (far.rows * far.step)) },
    uRoofs: { value: far.roofs },
  };
}

/** Builds the parts. On its own, so that the maps they are made from are let go when it returns. An island's tile
 *  (data.part) draws its ground and street things on its own square only, and nothing past its edge. */
export function build(data: CityData, textures: CityTextures, lite: boolean, shared = sharedUniforms(data, textures)) {
  const steps = buildSteps(data, textures, lite, shared);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

/** build, a part at a time: each `yield` is a place to wait for the next frame. */
export function* buildSteps(data: CityData, textures: CityTextures, lite: boolean, shared: SharedUniforms, shapes?: Map<string, unknown>) {
  const [x0, z0, x1, z1] = data.bounds, part = data.part;
  const map = yield* mapCitySteps(data.edge ? { ...data, buildings: [...data.buildings, ...data.edge as BuildingRow[]] } : data, lite);
  yield;
  const field = bakeLight(map.top, map.grid);
  const uniforms: CityUniforms = { ...shared, uField: { value: field }, uFieldBox: { value: new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)) } };
  const buildings = yield* createBuildingsSteps(data, uniforms, lite, (x, z, nx, nz) => {
    if (map.built(x + nx * 1.5, z + nz * 1.5, 0.5)) return false;
    for (let d = 2; d < 11; d += 1.5) if (map.road(x + nx * d, z + nz * d)) return true;
    return false;
  });
  yield;
  const ground = createGround(data, uniforms, map);
  yield;
  const spots = streetSpots(data, map, lite);
  if (part) {
    const own = (s: { x: number; z: number }) => s.x >= part[0] && s.x < part[2] && s.z >= part[1] && s.z < part[3];
    for (const k of ['lamps', 'signals', 'hydrants', 'bins', 'trees'] as const) spots[k] = spots[k].filter(own);
    for (const k of ['saloon', 'estate', 'van'] as const) spots.cars[k] = spots.cars[k].filter(own);
  }
  const posts = createPosts(spots);
  if (!lite && !part) spots.trees.push(...outskirtTrees(data));
  yield;
  const roofs = roofSpots(data, map.top, map.grid);
  yield;
  const street = createStreet(spots, roofs, buildings, uniforms, textures.leaves, lite, shapes);
  return { field, uniforms, buildings, ground, street, posts };
}

/**
 * Builds the city into `scene`, with its sun, scene.environment and fog, once its photographs are loaded. Meant for ACES
 * tone mapping at exposure 1. The near shadows need `renderer.shadowMap.enabled`; without it, and in lite mode, the baked
 * ones stand in everywhere.
 */
export async function createCityView(data: CityData, scene: THREE.Scene, opts: { lite: boolean }): Promise<{ posts: Obstacles; update(dt: number, camera: THREE.Camera): void; dispose(): void }> {
  const textures = await loadCityTextures(opts.lite);
  const sky = createSky(opts.lite, textures);
  const { field, uniforms, buildings, ground, street, posts } = build(data, textures, opts.lite);
  const objects = [...buildings.objects, ...ground.objects, ...street.objects, ...sky.objects];
  scene.add(...objects);
  const before = { fog: scene.fog, environment: scene.environment };
  scene.fog = sky.fog; // for everyone else's materials; the city's own have the haze built in
  scene.environment = sky.environment;

  const eye = new THREE.Vector3();
  return {
    posts,
    update(dt, camera) {
      uniforms.uTime.value += dt;
      sky.update(camera);
      eye.setFromMatrixPosition(camera.matrixWorld);
      ground.update(eye);
      street.update(eye);
    },
    dispose() {
      scene.remove(...objects);
      if (scene.fog === sky.fog) scene.fog = before.fog;
      if (scene.environment === sky.environment) scene.environment = before.environment;
      buildings.dispose();
      ground.dispose();
      street.dispose();
      sky.dispose();
      field.dispose();
      uniforms.uFar.value.dispose();
      textures.dispose();
    },
  };
}
