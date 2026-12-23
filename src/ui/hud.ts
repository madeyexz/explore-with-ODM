// What is drawn over the game: the crosshair, the gauges, the core marker, and the title, pause and game-over signs.
import './hud.css';
import { CITIES, addressOf, chosenCity } from '../cities';

type ScreenKind = 'title' | 'pause' | 'over';
interface Hud {
  set(s: { gas: number; health: number; speed: number; height: number; left: boolean; right: boolean; wave: number; hollows: number; score: number; best: number }): void;
  /** The nearest core. While it is off the screen, `angle` (0 to the right, clockwise) is the way to it. */
  core(screen: { x: number; y: number; visible: boolean; distance: number; angle: number } | null): void;
  flash(kind: 'hurt' | 'core' | 'felled'): void;
  message(text: string): void;
  /** A small line of help. Each text shows once in the life of the page. */
  hint(text: string): void;
  screen(kind: ScreenKind | null, info?: { score: number; best: number; wave: number }): void;
  onStart(fn: () => void): void;
  dispose(): void;
}

const CREDITS = [
  'Map: © OpenStreetMap contributors, Overture Maps Foundation (ODbL).',
  'Figure: MakeHuman, Rehman Polanski, MargaretToigo (CC0).',
  'Movement: Quaternius (CC0).',
  'Photo materials: ambientCG, Poly Haven (CC0).',
  'Hills: Terrain Tiles (USGS, NASA SRTM and others).',
];
const CONTROLS: readonly (readonly [keys: string[], action: string])[] = [
  [['W', 'A', 'S', 'D'], 'Move'],
  [['Q', 'E'], 'Left and right cable'],
  [['Space'], 'Both cables'],
  [['Shift'], 'Jump and jet'],
  [['Wheel'], 'Down: reel in, up: let out'],
  [['Left mouse'], 'Cut'],
  [['W', 'A', 'S', 'D'], 'Double tap: dash'],
  [['C'], 'Change view'],
  [['M'], 'Map: go anywhere'],
  [['Esc'], 'Pause'],
];
const WORDS: Record<ScreenKind, { title: string; button: string }> = {
  title: { title: 'Skyline Wardens', button: 'Play' },
  pause: { title: 'Paused', button: 'Resume' },
  over: { title: 'Game over', button: 'Play again' },
};
const MESSAGE_TIME = 2200, HINT_TIME = 4000; // ms
const hinted = new Set<string>();

const keys = CONTROLS.map(([caps, action]) => `<div><dt>${caps.map((c) => `<kbd>${c}</kbd>`).join('')}</dt><dd>${action}</dd></div>`).join('');
const cities = CITIES.map((c) => `<a href="${addressOf(c).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"${c === chosenCity() ? ' aria-current="page"' : ''}>${c.name}</a>`).join('');
// the sign's route line: two swings from tower to tower, ending at a core
const ROUTE = `<svg class="sw-route" viewBox="0 0 400 96" aria-hidden="true">
  <path d="M10 14 C 40 96, 128 96, 158 20 C 192 98, 300 104, 338 40" />
  <circle cx="10" cy="14" r="7" /><circle cx="158" cy="20" r="7" />
  <circle class="end" cx="346" cy="28" r="14" /><circle class="heart" cx="346" cy="28" r="6" /></svg>`;
const MARKUP = `
  <div class="sw-flash" aria-hidden="true"></div>
  <div class="sw-play" hidden>
    <div class="sw-plate sw-wave"><span>Wave</span><span class="sw-bullet" data-t="wave"></span><p><b data-t="hollows"></b><span data-t="hollowsWord"></span></p></div>
    <div class="sw-plate sw-score"><p><span>Score</span><b data-t="score"></b></p><p><span>Best</span><b data-t="best"></b></p></div>
    <div class="sw-plate sw-gauges">
      <div class="sw-gauge" data-e="health"><span>Health</span><i role="meter" aria-label="Health" aria-valuemin="0" aria-valuemax="100"><s></s></i></div>
      <div class="sw-gauge gas" data-e="gas"><span>Gas</span><i role="meter" aria-label="Gas" aria-valuemin="0" aria-valuemax="100"><s></s></i></div>
    </div>
    <div class="sw-plate sw-motion"><p><b data-t="speed"></b><span>km/h</span></p><p><b data-t="height"></b><span>m high</span></p></div>
    <div class="sw-aim" aria-hidden="true">
      <svg viewBox="-60 -30 120 60"><circle class="dot" r="2.4" /><path class="l" d="M-17 -15 A 23 23 0 0 0 -17 15" /><path class="r" d="M17 -15 A 23 23 0 0 1 17 15" /></svg>
      <span class="l">Q</span><span class="r">E</span>
    </div>
    <div class="sw-core" hidden aria-hidden="true"><i></i><svg viewBox="-12 -12 24 24"><path d="M10 0 L-7 -8.5 L-3 0 L-7 8.5 Z" /></svg><span data-t="distance"></span></div>
    <p class="sw-message" role="status"></p>
    <p class="sw-hint" role="status"></p>
  </div>
  <div class="sw-screen" role="dialog" aria-modal="true" aria-labelledby="sw-title" hidden>
    <div class="sw-sign">
      <div class="sw-name">
        <h1 id="sw-title" data-t="title"></h1>
        ${ROUTE}
        <dl class="sw-result"><div><dt>Score</dt><dd data-t="endScore"></dd></div><div><dt>Best</dt><dd data-t="endBest"></dd></div><div><dt>Wave</dt><dd data-t="endWave"></dd></div></dl>
        <nav class="sw-cities" aria-label="City">${cities}</nav>
        <button type="button" data-t="button"></button>
      </div>
      <dl class="sw-keys">${keys}</dl>
    </div>
    <p class="sw-credits">${CREDITS.map((c) => `<span>${c}</span>`).join(' ')}</p>
  </div>`;

export function createHud(root: HTMLElement): Hud {
  const hud = document.createElement('div');
  hud.className = 'sw-hud';
  hud.innerHTML = MARKUP;
  root.append(hud);

  const get = <T extends Element = HTMLElement>(selector: string) => hud.querySelector<T>(selector)!;
  const slots = new Map([...hud.querySelectorAll<HTMLElement>('[data-t]')].map((e) => [e.dataset.t!, e]));
  const play = get('.sw-play'), marker = get('.sw-core'), flashes = get('.sw-flash'), banner = get('.sw-message'), help = get('.sw-hint'), arrow = get<SVGElement>('.sw-core svg');
  const screens = get('.sw-screen'), button = get<HTMLButtonElement>('button');
  const marks = { left: hud.querySelectorAll('.sw-aim .l'), right: hud.querySelectorAll('.sw-aim .r') };

  // everything shown is remembered, and the page is touched only when it differs
  const shown = new Map<string, string | number | boolean>();
  const changed = (key: string, value: string | number | boolean) => shown.get(key) !== value && (shown.set(key, value), true);
  const write = (slot: string, value: string | number) => { if (changed(slot, value)) slots.get(slot)!.textContent = typeof value === 'number' ? value.toLocaleString('en-US') : value; };
  const gauge = (name: 'gas' | 'health', percent: number) => {
    const value = Math.round(Math.min(100, Math.max(0, percent)));
    if (!changed(name, value)) return;
    const box = get(`[data-e="${name}"]`), meter = box.querySelector('i')!;
    meter.setAttribute('aria-valuenow', String(value));
    meter.querySelector('s')!.style.transform = `scaleX(${value / 100})`;
    if (changed(`${name}Low`, value <= 25)) box.classList.toggle('low', value <= 25);
  };
  const cable = (side: 'left' | 'right', on: boolean) => { if (changed(side, on)) marks[side].forEach((e) => e.classList.toggle('on', on)); };

  let start: () => void = () => {};
  let opened = -Infinity;
  // the game-over sign comes up in the middle of a fight: keys and clicks meant for the fight must not close it
  const press = () => { if (performance.now() - opened > 700) start(); };
  const held = (e: KeyboardEvent) => { if (e.repeat) e.preventDefault(); };
  button.addEventListener('click', press);
  button.addEventListener('keydown', held);
  let bannerTimer = 0, hintTimer = 0;

  return {
    set(s) {
      gauge('gas', s.gas * 100);
      gauge('health', s.health);
      cable('left', s.left);
      cable('right', s.right);
      write('speed', Math.round(s.speed * 3.6));
      write('height', Math.max(0, Math.round(s.height)));
      write('wave', s.wave);
      write('hollows', s.hollows);
      write('hollowsWord', s.hollows === 1 ? 'Hollow left' : 'Hollows left');
      write('score', s.score);
      write('best', Math.max(s.best, s.score));
    },
    core(at) {
      if (changed('core', at !== null)) marker.hidden = !at;
      if (!at) return;
      if (changed('coreAway', !at.visible)) marker.classList.toggle('away', !at.visible);
      let { x, y } = at;
      if (!at.visible) { // on the way to it, where that crosses an oval inside the screen's edge, clear of the corner plates
        const w = innerWidth / 2, h = innerHeight / 2, c = Math.cos(at.angle), s = Math.sin(at.angle);
        const far = 1 / Math.hypot(c / (w - h * 0.17), s / (h * (s > 0 ? 0.7 : 0.83)));
        x = w + c * far;
        y = h + s * far;
        const turn = Math.round(at.angle / Math.PI * 180);
        if (changed('coreTurn', turn)) arrow.style.transform = `rotate(${turn}deg)`;
      }
      const place = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      if (changed('corePlace', place)) marker.style.transform = place;
      write('distance', `${Math.round(at.distance)} m`);
    },
    flash(kind) {
      const e = document.createElement('i');
      e.className = kind;
      e.addEventListener('animationend', () => e.remove());
      if (flashes.childElementCount > 4) flashes.firstElementChild!.remove();
      flashes.append(e);
    },
    message(text) {
      banner.textContent = text;
      banner.classList.add('on');
      clearTimeout(bannerTimer);
      bannerTimer = window.setTimeout(() => banner.classList.remove('on'), MESSAGE_TIME);
    },
    hint(text) {
      if (hinted.has(text) || play.hidden) return; // one that nobody could see is kept for later
      hinted.add(text);
      help.textContent = text;
      help.classList.add('on');
      clearTimeout(hintTimer);
      hintTimer = window.setTimeout(() => help.classList.remove('on'), HINT_TIME);
    },
    screen(kind, info) {
      if (kind) {
        screens.dataset.kind = kind;
        if (kind === 'over') opened = performance.now();
        write('title', WORDS[kind].title);
        write('button', WORDS[kind].button);
        if (info) { write('endScore', info.score); write('endBest', info.best); write('endWave', info.wave); }
      }
      screens.hidden = kind === null;
      play.hidden = kind === 'title' || kind === 'over';
      if (kind) button.focus({ preventScroll: true });
      else button.blur();
    },
    onStart(fn) { start = fn; },
    dispose() {
      clearTimeout(bannerTimer);
      clearTimeout(hintTimer);
      button.removeEventListener('click', press);
      hud.remove();
    },
  };
}
