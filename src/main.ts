// Skyline Wardens: puts the city, the courier, the harness and the hollows together and runs the waves.
import * as THREE from 'three';
import { createSound } from './audio/sound';
import { CITIES, chosenCity, type City } from './cities';
import { createHollows } from './enemies';
import { createGear, type GearControls, type GearDriver } from './gear/gear';
import { CUTTER, GEAR } from './gear/tuning';
import { createInput } from './player/controls';
import { createCourier } from './player/courier';
import type { BodyPose, CityData, Point3 } from './types';
import { showCityChoice } from './ui/city-choice';
import { createCityMap } from './ui/city-map';
import { createAtlas } from './ui/island-map';
import { createHud } from './ui/hud';
import { createCityView } from './world/city-view';
import { createCollider } from './world/collider';
import { createIsland } from './world/island';

const SCORE = { core: 100, felled: 250, wave: 200 };
const HEAL = 40; // health back for a cleared wave
const REST = 5; // s between waves
const REACH = 6.5; // m the camera stands behind the courier
const SHOULDERS = [0, 0.5, -0.5, 1, -1, 1.5, -1.5]; // rad it may swing round them to clear a wall
const TILT = 0.7; // rad: the most the view tilts with the body in first person
const SAFE = 1.5; // s without harm after a blow
const SOAKED = 10; // health a fall into open water costs
const SHORE = 2; // m: a soaked courier is put back at least this far from open water, or the next step takes them in again

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const loading = document.querySelector<HTMLElement>('#loading')!;

async function begin(town: City): Promise<void> {
  loading.textContent = `Loading ${town.name}`;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
  const drawnBy = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  const lite = new URLSearchParams(location.search).has('lite') || /swiftshader|llvmpipe/i.test(drawnBy);
  renderer.setPixelRatio(lite ? 1 : Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = !lite;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(68, 1, 0.2, 4000);

  // an island loads in tiles round the courier; any other city at once
  const island = town.island ? await createIsland(`${import.meta.env.BASE_URL}city/${town.map}/`, scene, { lite }) : null;
  const data = island?.data ?? await (async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}city/${town.map}.json`);
    if (!response.ok) throw new Error(`the map did not load (${response.status})`);
    return (await response.json()) as CityData;
  })();
  const collider = island?.collider ?? createCollider(data);
  const city = island ?? await createCityView(data, scene, { lite });
  const courier = await createCourier(scene);
  const sound = createSound();
  const hud = createHud(document.querySelector<HTMLElement>('#ui')!);

  let gear: GearDriver;
  const pose: BodyPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, vx: 0, vz: 0, vy: 0, stride: 0, wind: 0, focus: { x: 0, y: 0, z: 0 } };
  let state: 'title' | 'play' | 'pause' | 'over' = 'title';
  let health = 100, safe = 0, wave = 0, rest = 0, score = 0, paid = true; // paid: the last wave's bonus is in
  let fires = 0, bites = 0, dashes = 0, landings = 0, slashes = 0;
  let best = 0;
  const BEST = `skyline-wardens.best${town === CITIES[0] ? '' : `.${town.id}`}`; // each city has its own
  try { best = Number(localStorage.getItem(BEST)) || 0; } catch { /* storage is off */ }

  const hollows = createHollows(scene, {
    collider, sound: sound.play,
    hit(vx, vy, vz, damage) {
      if (safe > 0 || state !== 'play') return;
      safe = SAFE;
      health = Math.max(0, health - damage);
      gear.push(vx, vy, vz);
      hud.flash('hurt');
      sound.play('hurt');
      if (health === 0) finish();
    },
    felled() {
      score += SCORE.felled;
      hud.flash('felled');
    },
  });

  /** The nearest spot to (x, z) with room to stand: in the street, or with `roofs` on whatever is topmost there. */
  function open(x: number, z: number, roofs = false): Point3 {
    if (island) ({ x, z } = island.ashore(x, z));
    const p = { x, y: 0, z };
    for (let r = 0; r < 3000; r += 2) for (let a = 0; a < Math.PI * 2; a += 0.4) {
      p.x = x + Math.cos(a) * r; p.z = z + Math.sin(a) * r;
      if (!collider.inside(p.x, p.z)) continue;
      const street = collider.groundHeight(p.x, p.z);
      p.y = roofs ? collider.groundHeight(p.x, p.z, GEAR.ceiling - 10) : street;
      if (p.y < street + 0.5 && (collider.water(p.x, p.z) || shore(p.x, p.z))) continue;
      if (!(roofs ? collider.blocked(p, 0.6, 2, 0.5) : collider.blocked(p, 1.5, 3))) return p;
    }
    throw new Error('no open spot on the map');
  }

  const dry: Point3 = { x: 0, y: 0, z: 0 }; // where the courier last stood on a roof or on land away from the water

  /** Whether open water is less than SHORE m away. */
  function shore(x: number, z: number): boolean {
    for (let k = 0; k < 8; k++) if (collider.water(x + Math.sin(k * Math.PI / 4) * SHORE, z + Math.cos(k * Math.PI / 4) * SHORE)) return true;
    return false;
  }

  /** Puts the courier at a place, standing still. */
  function stand(at: Point3): void {
    Object.assign(dry, at);
    gear = createGear(
      { collider, trees: city.posts, inside: collider.inside, bodies: hollows.bodies },
      { ...at, vx: 0, vy: 0, vz: 0 },
    );
    Object.assign(pose, at, { yaw: 0, pitch: 0, roll: 0, vx: 0, vy: 0, vz: 0, stride: 0, wind: 0 });
    fires = bites = dashes = landings = slashes = 0;
  }

  function reset(): void {
    hollows.clear();
    stand(open(data.start.x, data.start.z));
    input.yaw = data.start.yaw;
    health = 100; safe = 0; wave = 0; rest = 2; score = 0; paid = true;
  }

  /** Open water: back to the last dry ground, for a price (none again while the last harm is fresh). */
  function soak(): void {
    // on an island the last dry ground may be far behind, where the tiles are let go: the nearest land instead
    stand(island && Math.hypot(dry.x - pose.x, dry.z - pose.z) > 400 ? open(pose.x, pose.z) : { ...dry });
    if (safe <= 0) { health = Math.max(0, health - SOAKED); safe = SAFE; }
    hud.flash('hurt');
    hud.hint('Keep out of the water');
    sound.play('hurt');
    if (health === 0) finish();
  }

  function finish(): void {
    state = 'over';
    best = Math.max(best, score);
    try { localStorage.setItem(BEST, String(best)); } catch { /* storage is off: the score lasts until the page closes */ }
    sound.gas(false);
    input.unlock();
    hud.screen('over', { score, best, wave });
  }

  const input = createInput(canvas, () => {
    if (state !== 'play') return;
    state = 'pause';
    sound.gas(false);
    sound.wind(0); // a hidden tab draws no more frames to do it
    hud.screen('pause');
  });
  hud.onStart(() => {
    if (state === 'title' || state === 'over') reset();
    state = 'play';
    hud.screen(null);
    sound.resume();
    input.lock();
  });

  let going = false; // an island's place is loading
  const map = createCityMap(document.querySelector<HTMLElement>('#ui')!, town, data, {
    land(x, z) {
      const at = open(x, z, true), up = at.y - collider.groundHeight(at.x, at.z);
      return { at, up: up > 0.5 ? up : 0 };
    },
    async go(at) {
      if (island) { // far off, the roofs are not loaded yet: load them, then look for a spot again
        if (going) return;
        going = true;
        await island.ready(at.x, at.z).finally(() => { going = false; });
        at = open(at.x, at.z, true);
      }
      stand(at);
      safe = Math.max(safe, SAFE);
      resume();
    },
    leave: resume,
    atlas: island ? createAtlas(`${import.meta.env.BASE_URL}city/${town.map}/`, island.index) : undefined,
  });

  /** Stops the game and shows the map. */
  function unfold(): void {
    state = 'pause'; // before the mouse goes, or that would bring up the pause sign
    sound.gas(false);
    input.unlock();
    map.show({ x: pose.x, z: pose.z, yaw: input.yaw }, hollows.list());
  }

  function resume(): void {
    map.hide();
    state = 'play';
    input.lock();
  }

  const cables = (['launcherL', 'launcherR'] as const).map((from) => {
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: '#5be3e0' }));
    line.frustumCulled = false;
    line.visible = false;
    scene.add(line);
    return { line, from };
  });

  const controls: GearControls = {
    aimOrigin: camera.position, aimDir: new THREE.Vector3(), heading: 0, firstPerson: false, air: { x: 0, z: 0 }, left: false, right: false, both: false,
    gas: false, tap: { forward: false, back: false, left: false, right: false }, reelWheel: 0, attack: false,
  };
  const chest = new THREE.Vector3(), swing = new THREE.Vector3(), mark = new THREE.Vector3(), eye = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3();
  const target = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, safe: true };
  const probe = { x: 0, y: 0, z: 0 };

  /** Reads the keys and the mouse; true when the map is asked for. */
  function steer(): boolean {
    const { wheel, pressed, clicked } = input.take();
    const k = input.keys, on = (key: string) => k.has(key) || pressed.has(key); // a tap shorter than a frame counts too
    const ahead = +k.has('KeyW') - +k.has('KeyS'), side = +k.has('KeyD') - +k.has('KeyA');
    const n = Math.hypot(ahead, side) || 1, s = Math.sin(input.yaw), c = Math.cos(input.yaw);
    controls.heading = input.yaw;
    controls.air.x = (s * ahead - c * side) / n;
    controls.air.z = (c * ahead + s * side) / n;
    controls.left = on('KeyQ'); controls.right = on('KeyE'); controls.both = on('Space');
    controls.gas = on('ShiftLeft') || on('ShiftRight');
    controls.tap.forward = pressed.has('KeyW'); controls.tap.back = pressed.has('KeyS');
    controls.tap.left = pressed.has('KeyA'); controls.tap.right = pressed.has('KeyD');
    controls.reelWheel = wheel;
    controls.attack = input.attack || clicked;
    if (pressed.has('KeyC')) controls.firstPerson = !controls.firstPerson;
    return pressed.has('KeyM');
  }

  function play(dt: number): void {
    if (steer()) return unfold();
    gear.target = hollows.nearestCore(chest.set(pose.x, pose.y + 1, pose.z), 30);
    gear.step(dt, controls, pose);
    if (gear.fires !== fires) sound.play('fire', pose);
    if (gear.bites !== bites) sound.play('bite', gear.left.set ? gear.left.tip : gear.right.tip);
    if (gear.dashes !== dashes) sound.play('dash', pose);
    if (gear.landings !== landings) sound.play('land', pose);
    if (gear.slashes !== slashes) sound.play('swing', pose);
    ({ fires, bites, dashes, landings, slashes } = gear);
    sound.gas(gear.gassing);
    if (gear.grounded) {
      if (collider.water(pose.x, pose.z) && pose.y < collider.groundHeight(pose.x, pose.z) + 0.5) return soak();
      // a roof, or the street off the shore
      if (pose.y > collider.groundHeight(pose.x, pose.z) + 0.5 || !shore(pose.x, pose.z)) { dry.x = pose.x; dry.y = pose.y; dry.z = pose.z; }
    }

    if (gear.slash?.live) {
      swing.set(pose.x + Math.sin(pose.yaw) * CUTTER.ahead, pose.y + CUTTER.up, pose.z + Math.cos(pose.yaw) * CUTTER.ahead);
      const { cores } = hollows.cut(swing, CUTTER.reach, gear.speed);
      if (cores > 0) {
        score += cores * SCORE.core + Math.round(gear.speed) * cores;
        hud.flash('core');
      }
    }

    safe = Math.max(0, safe - dt);
    const alive = hollows.list().length;
    if (alive === 0) {
      if (!paid) {
        paid = true;
        score += SCORE.wave * wave;
        health = Math.min(100, health + HEAL);
      }
      if (rest <= 0) rest = REST;
      rest -= dt;
      if (rest <= 0) {
        if (hollows.spawnWave(Math.min(8, wave + 2), pose) > 0) {
          paid = false;
          hud.message(`Wave ${++wave}`);
          if (wave === 1) hud.hint('Jump over a slam\'s shockwave');
        } else rest = 1; // no open street in range: look again shortly
      }
    }
  }

  let back = 0, swingBy = 0;
  const behind = (turn: number, d: number, out: Point3) => {
    const c = Math.cos(turn), s = Math.sin(turn);
    out.x = eye.x - (look.x * c + look.z * s) * d;
    out.y = eye.y - look.y * d + Math.abs(turn) * 0.12 * d;
    out.z = eye.z - (look.z * c - look.x * s) * d;
  };
  /** How far the camera can stand off from the courier, turned that much round them. */
  function room(turn: number): number {
    let d = 0;
    for (; d < REACH; d += 0.25) {
      behind(turn, d + 0.25, probe);
      if (probe.y < collider.groundHeight(probe.x, probe.z, probe.y + 0.5) + 0.3 || collider.blocked(probe, 0.3, 0.1)) break;
    }
    return d;
  }

  /** The chase camera: behind and above the courier, pulled in where a building is in the way. */
  function chase(dt: number): void {
    eye.set(pose.focus.x || pose.x, (pose.focus.y || pose.y + 1) + 1.1, pose.focus.z || pose.z);
    // straight behind if there is room, else over the shoulder with the most of it
    let most = -1, swingTo = 0;
    for (const turn of SHOULDERS) {
      const free = room(turn);
      if (free > most + 0.75) { most = free; swingTo = turn; }
      if (free >= REACH) break;
    }
    swingBy += (swingTo - swingBy) * Math.min(1, dt * 6);
    const free = Math.min(room(swingBy), REACH);
    // in at once, so that no wall comes between; out again slowly
    back = free < back ? free : back + (free - back) * Math.min(1, dt * 4);
    behind(swingBy, back, camera.position);
    camera.lookAt(mark.copy(camera.position).add(look));
  }

  /** The courier's own eyes: they go where the lean takes the head, and the horizon tilts with the body. The mouse alone
   *  says where they look, so that the crosshair holds still. */
  function see(): void {
    courier.eyes(look, eye, up);
    // a dive puts the head past the room the body has: from its middle out, as far as no wall is in the way
    const x = pose.x, y = Math.min(eye.y, pose.y + 1.4), z = pose.z;
    camera.position.set(x, y, z);
    for (let i = 1; i <= 16; i++) {
      mark.set(x, y, z).lerp(eye, i / 16);
      probe.x = mark.x; probe.y = mark.y - 0.2; probe.z = mark.z;
      if (collider.blocked(probe, 0.2, 0.4)) break;
      camera.position.copy(mark);
    }
    camera.position.y = Math.max(camera.position.y, collider.groundHeight(camera.position.x, camera.position.z, camera.position.y) + 0.25);
    camera.lookAt(mark.copy(camera.position).add(look));
    const tilt = Math.asin(Math.max(-1, Math.min(1, up.z * Math.sin(input.yaw) - up.x * Math.cos(input.yaw)))); // to the right
    camera.rotateZ(-TILT * Math.tanh(tilt / TILT));
  }

  function film(dt: number): void {
    const cp = Math.cos(input.pitch), sp = Math.sin(input.pitch);
    look.set(Math.sin(input.yaw) * cp, sp, Math.cos(input.yaw) * cp);
    controls.aimDir.copy(look);
    if (controls.firstPerson) see(); else chase(dt);
    camera.near = controls.firstPerson ? 0.08 : 0.2; // the own arms are close
    const fov = 68 + Math.min(20, gear.speed * 0.25);
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 5);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function draw(dt: number): void {
    const playing = state === 'play';
    if (playing) play(dt);
    Object.assign(target, { x: pose.x, y: pose.y, z: pose.z, vx: pose.vx, vy: pose.vy, vz: pose.vz, safe: safe > 0 || state !== 'play' });
    if (state !== 'pause') hollows.update(dt, target);
    courier.update(state === 'pause' ? 0 : dt, pose, gear.action, gear.slash, state === 'play' && gear.gassing, controls.firstPerson);
    film(dt);
    cables.forEach(({ line, from }, i) => {
      const hook = i ? gear.right : gear.left;
      line.visible = hook.active;
      if (!hook.active) return;
      const at = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      courier[from].getWorldPosition(mark);
      at.setXYZ(0, mark.x, mark.y, mark.z);
      at.setXYZ(1, hook.tip.x, hook.tip.y, hook.tip.z);
      at.needsUpdate = true;
    });
    sound.listener(camera.position.x, camera.position.y, camera.position.z, input.yaw);
    sound.wind(playing ? pose.wind : 0);
    const list = hollows.list();
    sound.music(playing ? Math.min(1, list.length / 6) : 0);
    hud.set({ gas: gear.gas, health, speed: gear.speed, height: pose.y - collider.groundHeight(pose.x, pose.z), left: gear.left.set, right: gear.right.set, wave, hollows: list.length, score, best });
    const core = playing ? hollows.nearestCore(chest.set(pose.x, pose.y + 1, pose.z), Infinity) : null;
    if (core) {
      const distance = core.distanceTo(chest);
      mark.copy(core).applyMatrix4(camera.matrixWorldInverse);
      const angle = Math.atan2(-mark.y, mark.x); // which way to turn, also for a core behind
      mark.copy(core).project(camera);
      hud.core({ x: (mark.x * 0.5 + 0.5) * innerWidth, y: (0.5 - mark.y * 0.5) * innerHeight, visible: mark.z < 1 && Math.abs(mark.x) < 1 && Math.abs(mark.y) < 1, distance, angle });
    } else hud.core(null);
    city.update(dt, camera);
    renderer.render(scene, camera);
  }

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  reset();
  hud.screen('title');
  loading.remove();

  const tick = (dt: number) => draw(Math.min(0.1, dt));
  if (import.meta.env.DEV) {
    // for the checks in a browser without a GPU: they step the clock themselves
    Object.assign(window, { __game: { tick, input, hollows, renderer, pose, island, collider, get gear() { return gear; }, get state() { return state; }, get stats() { return { health, wave, score, best, rest }; }, play() { reset(); state = 'play'; hud.screen(null); }, hold: false } });
  }
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = (now - last) / 1000;
    last = now;
    if (!(window as { __game?: { hold: boolean } }).__game?.hold) tick(dt);
  });
}

const chosen = chosenCity();
if (chosen) {
  begin(chosen).catch((e: unknown) => {
    console.error(e);
    loading.textContent = 'The game could not load. Reload the page to try again.';
  });
} else {
  loading.remove();
  showCityChoice(document.querySelector<HTMLElement>('#ui')!);
}
