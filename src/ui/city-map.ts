// The map of the city, north up: a click on it, or on a place's name, takes the courier there.
import './hud.css';
import type { City } from '../cities';
import type { CityData, GroundClass, Point3 } from '../types';
import type { Atlas } from './island-map';

interface Spot { x: number; z: number }
export interface CityMapView {
  show(here: Spot & { yaw: number }, hollows: readonly Spot[]): void;
  hide(): void;
}
interface Hooks {
  /** Where someone sent to (x, z) comes down, and how far above the street (0: in it). */
  land(x: number, z: number): { at: Point3; up: number };
  go(at: Point3): void;
  leave(): void;
  /** An island's pictures, which the map is drawn from instead of `data`, and which the wheel enlarges. */
  atlas?: Atlas;
}

const WIDE = 1600; // pixels of the picture, enough for a dense screen
const GROUND: Record<GroundClass, string> = { road: '#fbf5e6', walk: '#e6d9bd', plaza: '#eee2c6', park: '#b3c893', lawn: '#b3c893', path: '#e6d9bd', wood: '#93b07c', water: '#84b9c1' };
const ORDER: GroundClass[] = ['road', 'walk', 'plaza', 'park', 'lawn', 'wood', 'water', 'path'];
const LOW = [207, 187, 154], HIGH = [14, 92, 98], TALL = 220; // a building's colour by its height, m

function paint(canvas: HTMLCanvasElement, data: CityData): void {
  const [x0, z0, x1, z1] = data.bounds, k = WIDE / (x1 - x0), g = canvas.getContext('2d')!;
  canvas.width = WIDE;
  canvas.height = Math.round((z1 - z0) * k);
  g.fillStyle = GROUND.walk;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(k / 10, 0, 0, k / 10, -x0 * k, -z0 * k); // the outlines are in decimetres
  const fill = (rings: number[][], colour: string) => {
    g.beginPath();
    for (const r of rings) {
      g.moveTo(r[0], r[1]);
      for (let i = 2; i < r.length; i += 2) g.lineTo(r[i], r[i + 1]);
      g.closePath();
    }
    g.fillStyle = colour;
    g.fill('evenodd');
  };
  for (const a of [...data.areas].sort((a, b) => a.l - b.l || ORDER.indexOf(a.c) - ORDER.indexOf(b.c))) fill(a.r, GROUND[a.c]);
  for (const b of [...data.buildings].sort((a, b) => a.t - b.t)) {
    const u = Math.min(1, b.t / TALL);
    fill([b.r], `rgb(${LOW.map((v, i) => Math.round(v + (HIGH[i] - v) * u)).join()})`);
  }
}

export function createCityMap(root: HTMLElement, town: City, data: CityData, hooks: Hooks): CityMapView {
  const full = data.bounds;
  let [x0, z0, x1, z1] = full; // the part in view
  const view = document.createElement('section');
  view.className = 'sw-hud sw-map';
  view.hidden = true;
  view.setAttribute('role', 'dialog');
  view.setAttribute('aria-modal', 'true');
  view.setAttribute('aria-labelledby', 'sw-map-title');
  view.innerHTML = `
    <div class="sw-map-side">
      <h2 id="sw-map-title">${town.name}</h2>
      <p>Click a place to go there.</p>
      <ul><li><svg viewBox="-12 -12 24 24"><use href="#sw-map-you" /></svg>You</li><li><i class="sw-map-hollow"></i>Hollow</li></ul>
      <button type="button">Close map</button>
    </div>
    <div class="sw-map-sheet" style="aspect-ratio: ${x1 - x0} / ${z1 - z0}">
      <canvas></canvas>
      <div class="sw-map-hollows"></div>
      <svg class="sw-map-you" viewBox="-12 -12 24 24" aria-hidden="true"><path id="sw-map-you" d="M0 -10 L7.5 8 L0 4 L-7.5 8 Z" /></svg>
      <div class="sw-map-places"></div>
      <p class="sw-map-spot" hidden><span></span></p>
    </div>`;
  root.append(view);

  const get = <T extends Element = HTMLElement>(selector: string) => view.querySelector<T>(selector)!;
  const sheet = get('.sw-map-sheet'), canvas = get<HTMLCanvasElement>('canvas'), you = get<SVGElement>('svg.sw-map-you'), dots = get('.sw-map-hollows'), spot = get('.sw-map-spot'), close = get<HTMLButtonElement>('button');
  const placed = new Map<HTMLElement | SVGElement, [number, number]>(); // where each marker is, to move it when the view does
  const put = (e: HTMLElement | SVGElement, x: number, z: number) => { placed.set(e, [x, z]); e.style.left = `${(x - x0) / (x1 - x0) * 100}%`; e.style.top = `${(z - z0) / (z1 - z0) * 100}%`; };

  /** Shows where a click there would lead. */
  function preview(x: number, z: number): void {
    const { at, up } = hooks.land(x, z);
    put(spot, at.x, at.z);
    spot.firstElementChild!.textContent = up > 0 ? `Roof, ${Math.round(up)} m up` : 'Street';
    spot.classList.toggle('left', at.x > x1 - (x1 - x0) * 0.25);
    spot.hidden = false;
  }
  const point = (e: MouseEvent): [number, number] => {
    const b = sheet.getBoundingClientRect();
    return [x0 + (e.clientX - b.left) / b.width * (x1 - x0), z0 + (e.clientY - b.top) / b.height * (z1 - z0)];
  };
  canvas.addEventListener('mousemove', (e) => preview(...point(e)));
  sheet.addEventListener('mouseleave', () => { spot.hidden = true; });
  canvas.addEventListener('click', (e) => hooks.go(hooks.land(...point(e)).at));
  for (const [name, x, z] of town.places) {
    const place = document.createElement('button');
    place.type = 'button';
    place.textContent = name;
    put(place, x, z);
    place.addEventListener('mouseenter', () => preview(x, z));
    place.addEventListener('focus', () => preview(x, z));
    place.addEventListener('click', () => hooks.go(hooks.land(x, z).at));
    get('.sw-map-places').append(place);
  }
  close.addEventListener('click', hooks.leave);
  /** Draws the part in view, and puts the markers and the places that show at this size on it. */
  const draw = () => {
    if (hooks.atlas) hooks.atlas.paint(canvas, [x0, z0, x1, z1]);
    else paint(canvas, data);
    for (const [e, [x, z]] of placed) if (e.isConnected) put(e, x, z); else placed.delete(e);
    const zoom = (full[2] - full[0]) / (x1 - x0);
    get('.sw-map-places').querySelectorAll<HTMLElement>('button').forEach((b, i) => { b.hidden = (town.places[i][3] ?? 1) > zoom; });
  };
  // the wheel enlarges an island's map round the pointer; what is out of view then stays hidden
  if (hooks.atlas) sheet.style.overflow = 'hidden';
  sheet.addEventListener('wheel', (e) => {
    if (!hooks.atlas) return;
    e.preventDefault();
    const [px, pz] = point(e), wide = full[2] - full[0], deep = full[3] - full[1];
    const k = Math.min(wide, Math.max(wide / hooks.atlas.zoom, (x1 - x0) * Math.exp(e.deltaY * 0.0015))) / (x1 - x0);
    const w = (x1 - x0) * k, h = (z1 - z0) * k;
    x0 = Math.min(full[2] - w, Math.max(full[0], px - (px - x0) * k)); z0 = Math.min(full[3] - h, Math.max(full[1], pz - (pz - z0) * k));
    x1 = x0 + w; z1 = z0 + Math.min(h, deep);
    spot.hidden = true;
    draw();
  }, { passive: false });
  const press = (e: KeyboardEvent) => { if (e.code === 'KeyM' && !e.repeat) hooks.leave(); };
  const release = (e: KeyboardEvent) => { if (e.code === 'Escape') hooks.leave(); }; // while Esc is down the browser takes the mouse back

  let painted = false;
  return {
    show(here, hollows) {
      put(you, here.x, here.z);
      you.style.rotate = `${Math.PI - here.yaw}rad`;
      dots.replaceChildren(...hollows.map((h) => {
        const dot = document.createElement('i');
        dot.className = 'sw-map-hollow';
        put(dot, h.x, h.z);
        return dot;
      }));
      spot.hidden = true;
      view.hidden = false;
      if (!painted || hooks.atlas) { draw(); painted = true; }
      addEventListener('keydown', press);
      addEventListener('keyup', release);
      close.focus({ preventScroll: true });
    },
    hide() {
      view.hidden = true;
      removeEventListener('keydown', press);
      removeEventListener('keyup', release);
      (document.activeElement as HTMLElement | null)?.blur();
    },
  };
}
