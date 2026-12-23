// Everything of the city that is only seen: buildings, ground, streets, trees, sky, light and haze.
import * as THREE from 'three';
import type { CityData, Obstacles } from '../types';
import { mapCity } from './areas';
import { createBuildings, roofSpots } from './facade';
import { createGround } from './ground-view';
import { loadCityTextures, type CityTextures } from './materials';
import { outskirtTrees } from './outskirts';
import { bakeLight, createSky, surfaceUniforms, type CityUniforms } from './sky';
import { createPosts } from './posts';
import { createStreet, streetSpots } from './street';

/** The land past the edge of the map for the shaders; see cityFar in sky.ts. */
function farTexture({ far }: CityData): THREE.DataTexture {
  const half = new Uint16Array(far.y.length * 4), one = THREE.DataUtils.toHalfFloat(1);
  far.y.forEach((y, i) => { half.set([THREE.DataUtils.toHalfFloat(y / 10), far.kind[i] === '1' ? one : 0, far.kind[i] === '2' ? one : 0, one], i * 4); });
  const tex = new THREE.DataTexture(half, far.cols, far.rows, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Builds the parts. On its own, so that the maps they are made from are let go when it returns. */
function build(data: CityData, textures: CityTextures, lite: boolean) {
  const [x0, z0, x1, z1] = data.bounds, { far } = data;
  const map = mapCity(data, lite);
  const field = bakeLight(map.top, map.grid);
  const uniforms: CityUniforms = {
    ...surfaceUniforms(textures),
    uField: { value: field },
    uFieldBox: { value: new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)) },
    uTime: { value: 0 },
    uGrid: { value: new THREE.Vector2(...data.grid.e) },
    uFar: { value: farTexture(data) },
    uFarBox: { value: new THREE.Vector4(far.x0 - far.step / 2, far.z0 - far.step / 2, 1 / (far.cols * far.step), 1 / (far.rows * far.step)) },
    uRoofs: { value: far.roofs },
  };
  const buildings = createBuildings(data, uniforms, lite, (x, z, nx, nz) => {
    if (map.built(x + nx * 1.5, z + nz * 1.5, 0.5)) return false;
    for (let d = 2; d < 11; d += 1.5) if (map.road(x + nx * d, z + nz * d)) return true;
    return false;
  });
  const ground = createGround(data, uniforms, map);
  const spots = streetSpots(data, map, lite);
  const posts = createPosts(spots);
  if (!lite) spots.trees.push(...outskirtTrees(data));
  const street = createStreet(spots, roofSpots(data, map.top, map.grid), buildings, uniforms, textures.leaves, lite);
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
