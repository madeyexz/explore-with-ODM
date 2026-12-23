// What the courier is made of: the cloth, leather and painted metal of public/models/courier.glb, and the light of its
// arc, its jet and the cut's trail. The photographs are ambientCG's (public/models/CREDITS.md).
import * as THREE from 'three';

const DIR = `${import.meta.env.BASE_URL}materials/courier/`;
const loader = new THREE.TextureLoader();

async function tile(name: string, repeat: number): Promise<THREE.Texture> {
  const t = await loader.loadAsync(`${DIR}${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.setScalar(repeat);
  t.anisotropy = 4;
  return t;
}

/** Fine weave over the suit's own folds. */
function weave(m: THREE.MeshStandardMaterial, cloth: THREE.Texture): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (s) => {
    s.uniforms.uWeave = { value: cloth };
    s.fragmentShader = `uniform sampler2D uWeave;\n${s.fragmentShader}`.replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(
      'mapN.xy *= normalScale;', 'mapN.xy = mapN.xy * normalScale + (texture2D(uWeave, vNormalMapUv * 9.0).xy * 2.0 - 1.0) * 0.55;'));
  };
  return m;
}

/**
 * One of the kit's materials. Its verts carry the colour, and `surface`: roughness / 2, metalness, how scuffed, and how
 * open to the sky (baked). `wear` holds the paint's chips (r), its roughness (g) and the leather's (b).
 */
function kit(of: 'leather' | 'webbing' | 'paint', normal: THREE.Texture, wear: THREE.Texture, depth: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, normalMap: normal, normalScale: new THREE.Vector2(depth, depth), side: of === 'paint' ? THREE.FrontSide : THREE.DoubleSide });
  m.customProgramCacheKey = () => `courier-${of}`;
  m.onBeforeCompile = (s) => {
    s.uniforms.uWear = { value: wear };
    s.vertexShader = `attribute vec4 surface;\nvarying vec4 vSurface;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface;');
    s.fragmentShader = `uniform sampler2D uWear;\nvarying vec4 vSurface;\n${s.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wearHere = texture2D(uWear, vNormalMapUv).rgb, wearWide = texture2D(uWear, vNormalMapUv * 0.37 + 0.31).rgb;
        ${of === 'paint' ? `float chip = smoothstep(0.35, 0.75, wearHere.r) * smoothstep(0.3, 0.7, wearWide.r + 0.35 * vSurface.z) * step(0.01, vSurface.z);
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.5 * (wearWide.g - 0.15)), vec3(0.42, 0.43, 0.44), chip);`
        : `float chip = 0.0;
        diffuseColor.rgb *= 0.82 + ${of === 'leather' ? '1.3 * smoothstep(0.2, 1.0, wearWide.r) + 0.18 * smoothstep(0.1, 0.35, wearWide.g)' : '0.36 * wearWide.g / 0.3'};`}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = vSurface.x * 2.0;
        ${of === 'paint' ? 'roughnessFactor = mix(roughnessFactor + (wearHere.g - 0.15) * 0.9 * step(0.12, roughnessFactor), 0.42, chip);' : of === 'leather' ? 'roughnessFactor *= 0.42 + 0.35 * wearHere.b + 0.3 * wearWide.r;' : ''}`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = max(vSurface.y, chip);')
      .replace('#include <aomap_fragment>', `float open = vSurface.w;
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= open * open;
        reflectedLight.directDiffuse *= 0.6 + 0.4 * open;`);
  };
  return m;
}

export async function loadMaterials(suit: THREE.MeshStandardMaterial, face: THREE.MeshStandardMaterial): Promise<Record<string, THREE.MeshStandardMaterial>> {
  const [cloth, webbing, leather, paint, wear] = await Promise.all([tile('cloth-normal', 1), tile('webbing-normal', 9), tile('leather-normal', 7), tile('paint-normal', 5), tile('wear', 1)]);
  for (const t of [suit.map, suit.normalMap, suit.roughnessMap, face.map]) if (t) t.anisotropy = 4;
  suit.normalScale.set(1.1, 1.1);
  suit.aoMapIntensity = 1;
  suit.metalness = 0;
  suit.metalnessMap = null;
  face.vertexColors = true;
  return { suit: weave(suit, cloth), face, leather: kit('leather', leather, wear, 0.8), fabric: kit('webbing', webbing, wear, 0.7), hard: kit('paint', paint, wear, 0.5) };
}

/** A soft light: brightest where the surface faces the eye, gone at its edge. `fade` runs it out along the uv's v. */
function glow(color: string, o: { alpha: number; soft: number; white: number; fade?: boolean; wave?: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, side: o.fade ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: { color: { value: new THREE.Color(color) }, alpha: { value: o.alpha }, time: { value: 0 } },
    vertexShader: `uniform float time; varying vec3 vN, vE; varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        ${o.wave ? `float mid = 4.0 * uv.x * (1.0 - uv.x);
        p.xy += mid * ${o.wave.toFixed(4)} * vec2(sin(uv.x * 23.0 + time * 71.0) + 0.6 * sin(uv.x * 51.0 - time * 113.0), sin(uv.x * 31.0 - time * 87.0));
        p.z += mid * ${o.wave.toFixed(4)} * (sin(uv.x * 27.0 + time * 97.0) + 0.6 * sin(uv.x * 47.0 + time * 59.0));` : ''}
        vec4 e = modelViewMatrix * vec4(p, 1.0);
        vN = normalMatrix * normal; vE = -e.xyz;
        gl_Position = projectionMatrix * e;
      }`,
    fragmentShader: `uniform vec3 color; uniform float alpha, time; varying vec3 vN, vE; varying vec2 vUv;
      void main() {
        float f = pow(abs(dot(normalize(vN), normalize(vE))), ${o.soft.toFixed(2)});
        ${o.fade ? 'float along = vUv.y; f *= along * along * (0.8 + 0.2 * sin(along * 38.0 - time * 60.0));' : ''}
        gl_FragColor = vec4(mix(color, vec3(1.0), ${o.white.toFixed(2)} * f), alpha * f);
        #include <colorspace_fragment>
      }`,
  });
}

const CYAN = '#4fe9ff';

/** The arc between the cutter's horns, in the cutter's frame: `at` up the pole, `half` the gap between the tips. */
export function createArc(at: number, half: number) {
  const pts = Array.from({ length: 11 }, (_, i) => { const a = (i / 10) * Math.PI; return new THREE.Vector3(Math.cos(a) * half, Math.sin(a) * 0.13, 0); });
  const path = new THREE.CatmullRomCurve3(pts);
  const mats = [glow('#c9fbff', { alpha: 1, soft: 0.2, white: 1, wave: 0.0035 }), glow(CYAN, { alpha: 0.75, soft: 1.6, white: 0.35, wave: 0.0035 }), glow(CYAN, { alpha: 0.22, soft: 3.2, white: 0 })];
  const geos = [new THREE.TubeGeometry(path, 36, 0.0055, 6), new THREE.TubeGeometry(path, 36, 0.021, 10), new THREE.SphereGeometry(0.17, 24, 16)];
  const group = new THREE.Group();
  group.position.y = at;
  geos.forEach((g, i) => { const m = new THREE.Mesh(g, mats[i]); m.renderOrder = 2 + i; if (i === 2) m.position.y = 0.05; group.add(m); });
  return {
    group,
    /** flare: 0 at rest .. 1 cutting */
    update(time: number, flare: number) {
      const flick = Math.sin(time * 61) * 0.5 + Math.sin(time * 97) * 0.5;
      group.scale.set(1, 1 + flare * 0.8 + flick * 0.07, 1);
      mats.forEach((m) => { m.uniforms.time.value = time % 1000; });
      mats[1].uniforms.alpha.value = 0.75 + flare * 0.25;
      mats[2].uniforms.alpha.value = 0.2 + flare * 0.3 + flick * 0.03;
    },
    dispose() { geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); },
  };
}

/** The jet's flame, blowing along -y from the nozzle's mouth. */
export function createFlame() {
  const plume = (r: number, l: number) => {
    const p = Array.from({ length: 13 }, (_, i) => { const t = i / 12; return new THREE.Vector2(r * (0.82 + 0.75 * t - 1.52 * t * t) + 0.0005, -l * t); });
    const g = new THREE.LatheGeometry(p, 18);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    return g;
  };
  const geos = [plume(0.034, 0.62), plume(0.02, 0.27)];
  const mats = [glow(CYAN, { alpha: 0.7, soft: 1.5, white: 0.25, fade: true }), glow('#e9feff', { alpha: 1, soft: 0.8, white: 1, fade: true })];
  const group = new THREE.Group();
  geos.forEach((g, i) => { const m = new THREE.Mesh(g, mats[i]); m.frustumCulled = false; m.renderOrder = 2 + i; group.add(m); });
  group.visible = false;
  return {
    group,
    /** power: 0 out .. 1 burning, over 1 for a dash */
    update(time: number, power: number) {
      group.visible = power > 0.03;
      const flick = Math.sin(time * 73) * 0.5 + Math.sin(time * 41 + 1) * 0.5;
      group.scale.set(0.75 + 0.3 * power, power * (1 + flick * 0.12), 0.75 + 0.3 * power);
      for (const m of mats) m.uniforms.time.value = time % 1000;
    },
    dispose() { geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); },
  };
}

const TRAIL = { points: 72, life: 0.22, between: 6 };

/** The cut's trail: a ribbon in the root's frame, so that it keeps with the body at any speed. */
export function createTrail() {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(TRAIL.points * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const col = new THREE.BufferAttribute(new Float32Array(TRAIL.points * 8), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pos);
  geo.setAttribute('color', col);
  geo.setIndex(Array.from({ length: TRAIL.points - 1 }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3]).flat());
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  interface Cut { in: THREE.Vector3; out: THREE.Vector3; age: number }
  let ribbon: Cut[] = [], last: Cut | null = null;
  const cyan = new THREE.Color(CYAN), q = new THREE.Quaternion(), turn = new THREE.Quaternion();
  /** Between two points on a swing: turned about the pivot, not cut across. */
  const swing = (a: THREE.Vector3, b: THREE.Vector3, pivot: THREE.Vector3, t: number): THREE.Vector3 => {
    const p = a.clone().sub(pivot), r = b.clone().sub(pivot), la = p.length(), lb = r.length();
    turn.setFromUnitVectors(p.normalize(), r.normalize());
    return p.applyQuaternion(q.identity().slerp(turn, t)).multiplyScalar(la + (lb - la) * t).add(pivot);
  };
  return {
    mesh,
    /** `now`: the pole's near and far ends of the cut while it is live, else null. */
    update(dt: number, now: { in: THREE.Vector3; out: THREE.Vector3 } | null, pivot: THREE.Vector3) {
      for (const c of ribbon) c.age += dt;
      ribbon = ribbon.filter((c) => c.age < TRAIL.life);
      if (now) {
        const cut: Cut = { ...now, age: 0 };
        if (last) for (let i = 1; i < TRAIL.between; i++) {
          const t = i / TRAIL.between;
          ribbon.push({ in: swing(last.in, cut.in, pivot, t), out: swing(last.out, cut.out, pivot, t), age: dt * (1 - t) });
        }
        ribbon.push(cut);
        last = cut;
      } else last = null;
      ribbon = ribbon.slice(-TRAIL.points);
      mesh.visible = ribbon.length > 1;
      if (!mesh.visible) return;
      ribbon.forEach((c, i) => {
        pos.setXYZ(i * 2, c.in.x, c.in.y, c.in.z);
        pos.setXYZ(i * 2 + 1, c.out.x, c.out.y, c.out.z);
        col.setXYZW(i * 2, cyan.r, cyan.g, cyan.b, 0); // it fades out toward the hands
        col.setXYZW(i * 2 + 1, cyan.r, cyan.g, cyan.b, 0.85 * (1 - c.age / TRAIL.life) ** 1.5);
      });
      pos.needsUpdate = col.needsUpdate = true;
      geo.setDrawRange(0, (ribbon.length - 1) * 6);
    },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}
