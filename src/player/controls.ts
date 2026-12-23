// Keyboard and mouse. The mouse is locked while playing; `lost` runs when the lock goes (Esc) or is not given.
/** macOS scrolls naturally by default: a wheel rolled down comes as an upward scroll there. */
const MAC = /Mac/.test(navigator.platform) && navigator.maxTouchPoints <= 1;

export interface Input {
  yaw: number; // the view, rad: 0 looks along +z
  pitch: number; // positive looks up
  readonly keys: ReadonlySet<string>;
  attack: boolean;
  /** Wheel pixels (+ rolled down), first presses and whether the mouse was clicked since the last call. */
  take(): { wheel: number; pressed: ReadonlySet<string>; clicked: boolean };
  lock(): void;
  unlock(): void;
}

export function createInput(target: HTMLElement, lost: () => void): Input {
  const keys = new Set<string>();
  let wheel = 0, clicked = false, pressed = new Set<string>(), spare = new Set<string>();
  let waiting = 0;
  const locked = () => document.pointerLockElement === target;
  const input: Input = {
    yaw: 0, pitch: 0.05, keys, attack: false,
    take() {
      const out = { wheel, pressed, clicked };
      wheel = 0;
      clicked = false;
      [pressed, spare] = [spare, pressed];
      pressed.clear();
      return out;
    },
    lock() {
      // Chrome refuses for about a second after Esc, and some frames never answer
      try { void Promise.resolve(target.requestPointerLock()).catch(lost); } catch { lost(); }
      clearTimeout(waiting);
      waiting = window.setTimeout(() => { if (!locked()) lost(); }, 1500);
    },
    unlock() { if (locked()) document.exitPointerLock(); },
  };
  const release = () => { keys.clear(); pressed.clear(); input.attack = clicked = false; };
  addEventListener('keydown', (e) => {
    if (!locked()) return;
    if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    if (!e.repeat) pressed.add(e.code);
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', release);
  addEventListener('mousemove', (e) => {
    if (!locked()) return;
    input.yaw -= e.movementX * 0.0024;
    input.pitch = Math.min(1.35, Math.max(-1.35, input.pitch - e.movementY * 0.0024));
  });
  addEventListener('mousedown', (e) => { if (locked() && e.button === 0) input.attack = clicked = true; });
  addEventListener('mouseup', (e) => { if (e.button === 0) input.attack = false; });
  target.addEventListener('wheel', (e) => {
    e.preventDefault();
    // Shift, the jet's key, turns the wheel sideways: it then comes as deltaX
    const d = e.shiftKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheel += (MAC ? -d : d) * (e.deltaMode === 1 ? 16 : 1);
  }, { passive: false });
  document.addEventListener('pointerlockchange', () => { if (!locked()) { release(); lost(); } });
  document.addEventListener('pointerlockerror', lost);
  return input;
}
