// The photographs the city is made of (public/materials/city, see CREDITS.md): wall and ground surfaces as the layers of
// two array textures, the leaves, and the sky. A file that does not load leaves its layer in the photograph's mean colour.
import * as THREE from 'three';

interface Surface { name: string; mean: [number, number, number]; metres: number }
/** The layers, with the mean colour (linear) and the size in metres of one tile. */
const SURFACES = [
  { name: 'brick', mean: [0.361, 0.202, 0.131], metres: 1.2 },
  { name: 'stone', mean: [0.741, 0.601, 0.414], metres: 2.6 },
  { name: 'precast', mean: [0.362, 0.315, 0.244], metres: 2.4 },
  { name: 'concrete', mean: [0.482, 0.482, 0.482], metres: 2.8 },
  { name: 'asphalt', mean: [0.195, 0.195, 0.195], metres: 2.2 },
  { name: 'gravel', mean: [0.226, 0.214, 0.173], metres: 1.5 },
  { name: 'grass', mean: [0.127, 0.161, 0.034], metres: 1.7 },
  { name: 'metal', mean: [0.205, 0.248, 0.294], metres: 2 },
  { name: 'bark', mean: [0.261, 0.2, 0.087], metres: 1.1 },
  { name: 'tar', mean: [0.12, 0.11, 0.101], metres: 3.6 },
] as const satisfies readonly Surface[];
export type SurfaceName = (typeof SURFACES)[number]['name'];
export const layerOf = (name: SurfaceName) => SURFACES.findIndex((s) => s.name === name);

export interface CityTextures {
  albedo: THREE.DataArrayTexture; // sRGB colour
  detail: THREE.DataArrayTexture; // normal x, normal y, roughness
  leaves: THREE.Texture; // two twigs side by side, with their outline in alpha
  sky: THREE.Texture; // the upper half of the sky; see skyAt in SURFACE_GLSL's neighbour, sky.ts
  skyImage: CanvasImageSource | null;
  dispose(): void;
}

const vec = (v: readonly number[]) => `vec3(${v.map((n) => n.toFixed(4)).join(', ')})`;
/** cityTile: the photograph as a ratio to its mean colour (so a wall keeps the colour the map gives it), and its relief. */
export const SURFACE_GLSL = /* glsl */`
uniform sampler2DArray uAlbedo;
uniform sampler2DArray uDetail;
const vec3 CITY_MEAN[${SURFACES.length}] = vec3[${SURFACES.length}](${SURFACES.map((s) => vec(s.mean)).join(', ')});
const float CITY_SIZE[${SURFACES.length}] = float[${SURFACES.length}](${SURFACES.map((s) => s.metres.toFixed(2)).join(', ')});
void cityTile(int layer, vec2 metres, vec2 dx, vec2 dy, out vec3 ratio, out vec3 relief) {
  float k = 1.0 / CITY_SIZE[layer];
  vec3 at = vec3(metres * k * vec2(1.0, -1.0), float(layer));
  vec2 gx = dx * k * vec2(1.0, -1.0), gy = dy * k * vec2(1.0, -1.0);
  ratio = textureGrad(uAlbedo, at, gx, gy).rgb / CITY_MEAN[layer];
  relief = textureGrad(uDetail, at, gx, gy).rgb;
  relief.xy = relief.xy * 2.0 - 1.0;
}
float cityLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }`;

async function image(url: string): Promise<ImageBitmap | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(String(response.status));
    return await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch (error) {
    console.warn(`city: ${url} did not load, a flat colour stands in for it`, error);
    return null;
  }
}

/** An array texture of the images, each scaled to `size`; `flat` is the colour (0..255) of a layer without one. */
function layers(images: (ImageBitmap | null)[], size: number, flat: (i: number) => number[]): THREE.DataArrayTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(size * size * 4 * images.length);
  images.forEach((img, i) => {
    if (img) ctx.drawImage(img, 0, 0, size, size);
    else {
      ctx.fillStyle = `rgb(${flat(i).map(Math.round).join(',')})`;
      ctx.fillRect(0, 0, size, size);
    }
    data.set(ctx.getImageData(0, 0, size, size).data, size * size * 4 * i);
    img?.close();
  });
  const tex = new THREE.DataArrayTexture(data, size, size, images.length);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export async function loadCityTextures(lite: boolean): Promise<CityTextures> {
  const base = `${import.meta.env.BASE_URL}materials/city/`;
  const [colours, reliefs, leafImage, skyImage] = await Promise.all([
    Promise.all(SURFACES.map((s) => image(`${base}${s.name}.webp`))),
    Promise.all(SURFACES.map((s) => image(`${base}${s.name}-detail.webp`))),
    image(`${base}leaves.webp`), image(`${base}sky.webp`),
  ]);
  const c = new THREE.Color();
  const albedo = layers(colours, lite ? 512 : 1024, (i) => c.fromArray(SURFACES[i].mean).convertLinearToSRGB().toArray().map((v) => v * 255));
  albedo.colorSpace = THREE.SRGBColorSpace;
  const detail = layers(reliefs, lite ? 256 : 512, () => [128, 128, 200]);
  albedo.anisotropy = lite ? 2 : 8;
  detail.anisotropy = lite ? 1 : 4;

  const plain = (rgba: number[]) => new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
  const leaves: THREE.Texture = leafImage ? new THREE.Texture(leafImage) : plain([92, 108, 44, 255]);
  leaves.colorSpace = THREE.SRGBColorSpace;
  leaves.flipY = false;
  leaves.anisotropy = 4;
  leaves.generateMipmaps = true;
  leaves.minFilter = THREE.LinearMipmapLinearFilter;
  const sky: THREE.Texture = skyImage ? new THREE.Texture(skyImage) : plain([168, 178, 190, 255]);
  sky.flipY = false;
  sky.wrapS = THREE.RepeatWrapping;
  sky.generateMipmaps = true;
  sky.minFilter = THREE.LinearMipmapLinearFilter;
  sky.magFilter = THREE.LinearFilter;
  leaves.needsUpdate = sky.needsUpdate = true;
  return {
    albedo, detail, leaves, sky, skyImage,
    dispose() {
      for (const t of [albedo, detail, leaves, sky]) t.dispose();
      leafImage?.close();
      skyImage?.close();
    },
  };
}
