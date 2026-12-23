// Every sound of the game, made with Web Audio as it plays: no files. Until resume() has a context (a browser gives one
// only after a click), and where there is none, every call here does nothing.
import type { PlaySound, Point3, SoundKind } from '../types';

const LEVEL = 0.8;
const VOICES = 26; // one-shots at once; past that, new quiet ones are dropped
const FAR = 480; // m past which nothing is heard

const clamp = (x: number, a: number, b: number) => (Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : a);
const fade = (a: number, b: number, x: number) => clamp((x - a) / (b - a), 0, 1);
const vary = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;

/** m within which each kind is at full strength (for something of size 1). */
const NEAR: Record<SoundKind, number> = { fire: 10, bite: 14, dash: 12, land: 10, swing: 10, crack: 22, shatter: 34, step: 24, slam: 38, hurt: 14 };

// --- the music: a pulse in sixteenths at 92 a minute over four bars of sixteen. Each part comes in at its own intensity.
const STEP = 60 / 92 / 4; // s
const MUSIC_LEVEL = 0.42;
const ROOTS = [38, 38, 34, 41]; // the bass note of each bar (MIDI)
const BASS = [1, 0, 0, 0.55, 0, 0, 0.8, 0, 0, 0.5, 0, 0, 0.75, 0, 0, 0];
const BELLS = [[0, 14, 7, 12], [7, 12, 3, 14], [12, 7, 16, 11], [0, 9, 14, 7]]; // semitones over the root, one bar a row
const BELL_AT = [2, 5, 8, 11, 13]; // the steps they fall on: five over the bar's four
const pitch = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

interface Rig {
  ctx: BaseAudioContext;
  master: GainNode;
  effects: GainNode;
  music: GainNode;
  noise: AudioBuffer;
  wind: { gain: GainNode; tone: BiquadFilterNode; whistle: GainNode };
  gas: GainNode;
}

function build(ctx: BaseAudioContext): Rig {
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  // out: everything -> level -> compressor -> a soft ceiling, so a wave of slams cannot clip
  const ceiling = ctx.createWaveShaper();
  const shape = new Float32Array(2049);
  for (let i = 0; i < shape.length; i++) { const x = (i / 1024 - 1) * 1.5; shape[i] = Math.tanh(x) * 0.97; }
  ceiling.curve = shape;
  ceiling.connect(ctx.destination);
  const press = ctx.createDynamicsCompressor();
  press.threshold.value = -16; press.ratio.value = 5; press.attack.value = 0.004; press.release.value = 0.18;
  const trim = ctx.createGain();
  trim.gain.value = 0.62; // the compressor's own make-up gain, and the ceiling's slope, taken back off
  press.connect(trim).connect(ceiling);
  const bus = (level: number, to: AudioNode) => { const g = ctx.createGain(); g.gain.value = level; g.connect(to); return g; };
  const master = bus(0, press), effects = bus(1.7, master), music = bus(0, master);

  const hiss = (type: BiquadFilterType, frequency: number, q: number, to: AudioNode) => {
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
    src.buffer = noise; src.loop = true;
    filter.type = type; filter.frequency.value = frequency; filter.Q.value = q;
    src.connect(filter).connect(to);
    src.start(0, Math.random() * 2);
    return filter;
  };
  // wind: a low roar that opens up with speed, and a thin whistle over it near the top
  const windGain = bus(0, master), whistle = bus(0, master);
  const tone = hiss('lowpass', 250, 0.6, windGain);
  hiss('bandpass', 1750, 9, whistle);
  // the jet: a breathy hiss over a soft rumble
  const gas = bus(0, master);
  hiss('bandpass', 3100, 0.7, bus(0.5, gas));
  hiss('lowpass', 170, 1, bus(1.1, gas));
  return { ctx, master, effects, music, noise, wind: { gain: windGain, tone, whistle }, gas };
}

export function createSound(): { play: PlaySound; listener(x: number, y: number, z: number, yaw: number): void; wind(level: number): void; gas(on: boolean): void; music(intensity: number): void; resume(): void; mute(on: boolean): void } {
  let live: AudioContext | null = null;
  let rig: Rig | null = null;
  let muted = false;
  const ear = { x: 0, y: 0, z: 0, yaw: 0 };
  let ends: number[] = []; // when each one-shot now playing is over
  let windNow = 0, gasNow = false, thick = 0, pulsing = false, step = 0, nextStep = 0;

  /** Move a level smoothly to `value`. */
  const glide = (p: AudioParam, value: number, time: number) => p.setTargetAtTime(value, rig!.ctx.currentTime, time);

  // --- the two building blocks: each starts at `t`, rises in `attack` and dies away by `t + length`
  interface Shape { level: number; attack?: number; from: number; to?: number }
  function envelope(t: number, length: number, s: Shape, out: AudioNode): GainNode {
    const g = rig!.ctx.createGain(), attack = Math.min(s.attack ?? 0.003, length * 0.8);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(s.level, t + attack);
    g.gain.exponentialRampToValueAtTime(Math.max(1e-5, s.level * 0.001), t + length);
    g.connect(out);
    return g;
  }
  function tone(out: AudioNode, t: number, length: number, type: OscillatorType, s: Shape): void {
    const o = rig!.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(s.from, t);
    if (s.to) o.frequency.exponentialRampToValueAtTime(s.to, t + length);
    o.connect(envelope(t, length, s, out));
    o.start(t);
    o.stop(t + length + 0.02);
  }
  function rush(out: AudioNode, t: number, length: number, type: BiquadFilterType, q: number, s: Shape & { peak?: number }): void {
    const src = rig!.ctx.createBufferSource(), f = rig!.ctx.createBiquadFilter();
    src.buffer = rig!.noise;
    src.loop = true;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(s.from, t);
    if (s.peak) f.frequency.exponentialRampToValueAtTime(s.peak, t + length * 0.4);
    if (s.to) f.frequency.exponentialRampToValueAtTime(s.to, t + length);
    src.connect(f).connect(envelope(t, length, s, out));
    src.start(t, Math.random() * 1.9);
    src.stop(t + length + 0.02);
  }

  /** What each kind is made of. `k` is how big its maker is: bigger is lower and longer. Returns its length (s). */
  const MAKE: Record<SoundKind, (o: AudioNode, t: number, k: number) => number> = {
    // the reel lets go: a thump of air and the drum spinning up
    fire(o, t) {
      const v = vary(0.06);
      rush(o, t, 0.14, 'bandpass', 1.2, { level: 0.75, from: 3200 * v, to: 700 });
      tone(o, t, 0.09, 'triangle', { level: 0.5, from: 240 * v, to: 85 });
      tone(o, t + 0.02, 0.24, 'sawtooth', { level: 0.06, attack: 0.05, from: 420 * v, to: 1500 * v });
      return 0.28;
    },
    // the hook takes: steel on stone, with a short ring
    bite(o, t) {
      const v = vary(0.08);
      rush(o, t, 0.05, 'highpass', 0.7, { level: 0.5, from: 2400 });
      tone(o, t, 0.12, 'sine', { level: 0.6, from: 170, to: 70 });
      for (const [f, l, d] of [[1130, 0.2, 0.2], [1717, 0.13, 0.26], [2690, 0.08, 0.16]]) tone(o, t, d, 'triangle', { level: l, from: f * v, to: f * v * 0.985 });
      return 0.28;
    },
    dash(o, t) {
      rush(o, t, 0.55, 'bandpass', 0.8, { level: 1, attack: 0.03, from: 500, peak: 2600, to: 420 });
      rush(o, t, 0.3, 'lowpass', 1, { level: 0.8, from: 420, to: 90 });
      tone(o, t, 0.3, 'sine', { level: 0.5, from: 130, to: 44 });
      return 0.57;
    },
    land(o, t) {
      tone(o, t, 0.2, 'sine', { level: 0.85, from: 125 * vary(0.08), to: 42 });
      rush(o, t, 0.13, 'lowpass', 0.8, { level: 0.6, from: 900, to: 200 });
      rush(o, t + 0.03, 0.16, 'bandpass', 1, { level: 0.14, from: 2600, to: 1400 });
      return 0.22;
    },
    // the pole through the air, with the arc buzzing on it
    swing(o, t) {
      const v = vary(0.08);
      rush(o, t, 0.26, 'bandpass', 1.6, { level: 0.95, attack: 0.07, from: 600 * v, peak: 2500 * v, to: 700 });
      const f = rig!.ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = 2300; f.Q.value = 1.5;
      f.connect(o);
      tone(f, t, 0.24, 'sawtooth', { level: 0.34, attack: 0.05, from: 118 * v, to: 176 * v });
      tone(f, t, 0.24, 'square', { level: 0.16, attack: 0.05, from: 121 * v, to: 171 * v });
      return 0.28;
    },
    // a core splits: a few dry snaps and a bright chip
    crack(o, t, k) {
      for (const d of [0, 0.028 * vary(0.3), 0.07 * vary(0.3)]) rush(o, t + d, 0.05, 'highpass', 0.8, { level: 0.75 - d * 5, from: 1500 });
      const v = vary(0.08) / Math.sqrt(k);
      tone(o, t, 0.1, 'triangle', { level: 0.6, from: 620 * v, to: 190 * v });
      tone(o, t + 0.02, 0.32, 'sine', { level: 0.22, from: 2093 * v, to: 1990 * v });
      tone(o, t + 0.05, 0.26, 'sine', { level: 0.14, from: 3311 * v, to: 3150 * v });
      return 0.36;
    },
    // a whole Hollow comes apart: a boom, a wash of rubble and a fall of glass
    shatter(o, t, k) {
      const l = 1.1 * Math.sqrt(k);
      tone(o, t, 0.5 * Math.sqrt(k), 'sine', { level: 0.95, from: 120 / Math.sqrt(k), to: 30 });
      rush(o, t, l, 'lowpass', 0.7, { level: 0.8, from: 5200, to: 240 });
      rush(o, t, 0.1, 'highpass', 0.7, { level: 0.7, from: 1300 });
      for (let i = 0; i < 12; i++) {
        const f = 1300 + Math.random() * 3000;
        tone(o, t + 0.05 + (i / 12) ** 1.4 * l * 0.7, 0.16 + Math.random() * 0.2, i % 3 ? 'sine' : 'triangle', { level: 0.15 * (1 - i / 16), from: f, to: f * 0.96 });
      }
      return l + 0.3;
    },
    // a foot of scrap iron: a deep thud and a groan of metal
    step(o, t, k) {
      const l = 0.42 * Math.sqrt(k), v = vary(0.07) / Math.sqrt(k);
      tone(o, t, l, 'sine', { level: 0.95, attack: 0.008, from: 84 * v, to: 31 });
      tone(o, t, l * 0.5, 'triangle', { level: 0.35, from: 168 * v, to: 60 });
      rush(o, t, l * 0.7, 'lowpass', 0.8, { level: 0.6, from: 460, to: 110 });
      tone(o, t + 0.03, l * 0.8, 'triangle', { level: 0.07, attack: 0.06, from: 340 * v, to: 285 * v });
      tone(o, t + 0.03, l * 0.8, 'triangle', { level: 0.05, attack: 0.08, from: 517 * v, to: 451 * v });
      return l + 0.05;
    },
    slam(o, t, k) {
      const l = 0.85 * Math.sqrt(k), v = vary(0.06) / Math.sqrt(k);
      tone(o, t, l, 'sine', { level: 1, attack: 0.005, from: 105 * v, to: 26 });
      tone(o, t, l * 0.3, 'square', { level: 0.2, from: 150 * v, to: 48 });
      rush(o, t, l, 'lowpass', 0.8, { level: 0.95, from: 2300, to: 100 });
      for (let i = 0; i < 6; i++) rush(o, t + 0.12 + Math.random() * l * 0.6, 0.06, 'bandpass', 3, { level: 0.22, from: 700 + Math.random() * 1700 });
      return l + 0.1;
    },
    hurt(o, t) {
      rush(o, t, 0.12, 'lowpass', 0.8, { level: 0.9, from: 1500, to: 250 });
      tone(o, t, 0.2, 'sine', { level: 0.8, from: 180, to: 52 });
      const f = rig!.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 1100;
      f.connect(o);
      tone(f, t + 0.01, 0.34, 'sawtooth', { level: 0.3, from: 311, to: 147 });
      tone(f, t + 0.01, 0.34, 'sawtooth', { level: 0.22, from: 330, to: 139 });
      return 0.37;
    },
  };

  /** Where a sound is heard from: its loudness, side and dullness. Null when it is too far off. */
  function place(kind: SoundKind, at: Point3 | undefined, k: number): AudioNode | null {
    const { ctx, effects } = rig!;
    if (!at) return effects;
    const dx = at.x - ear.x, dy = at.y - ear.y, dz = at.z - ear.z, d = Math.hypot(dx, dy, dz);
    if (!(d < FAR)) return null;
    const near = NEAR[kind] * k, level = (near / (near + Math.max(0, d - near) * 1.3)) * (1 - fade(FAR * 0.7, FAR, d));
    if (level < 0.012 || (ends.length >= VOICES * 0.75 && level < 0.15)) return null;
    const g = ctx.createGain(), air = ctx.createBiquadFilter(), pan = ctx.createStereoPanner();
    g.gain.value = level;
    air.type = 'lowpass';
    air.frequency.value = clamp(19000 / (1 + Math.max(0, d - near) / 45), 700, 19000);
    // the camera's right is (-cos, sin) of its yaw; close by, a sound is not all on one side
    pan.pan.value = clamp(((-Math.cos(ear.yaw) * dx + Math.sin(ear.yaw) * dz) / Math.max(d, 6)) * 0.85, -1, 1);
    air.connect(g).connect(pan).connect(effects);
    return air;
  }

  /** One sixteenth of the music, at `t`. */
  function beat(n: number, t: number): void {
    const out = rig!.music, i = n % 16, bar = Math.floor(n / 16) % 4, root = ROOTS[bar];
    if (BASS[i]) {
      const l = BASS[i] * (0.5 + 0.25 * thick);
      tone(out, t, 0.34, 'triangle', { level: l, attack: 0.012, from: pitch(root) });
      tone(out, t, 0.2, 'sine', { level: l * 0.45, attack: 0.012, from: pitch(root + 12) });
    }
    const bells = fade(0.12, 0.45, thick), at = BELL_AT.indexOf(i);
    if (bells && at >= 0) {
      const f = pitch(root + 24 + BELLS[bar][(at + Math.floor(n / 64)) % 4]);
      tone(out, t, 0.5, 'sine', { level: 0.2 * bells, from: f });
      tone(out, t, 0.14, 'sine', { level: 0.05 * bells, from: f * 3.01 });
    }
    const ticks = fade(0.35, 0.65, thick);
    if (ticks && i % 2 === 0) rush(out, t, 0.045, 'highpass', 0.8, { level: (i % 8 === 4 ? 0.2 : 0.09) * ticks, from: 6500 });
    const drum = fade(0.55, 0.85, thick);
    if (drum && (i === 0 || i === 6 || i === 10)) tone(out, t, 0.24, 'sine', { level: 0.75 * drum, from: 118, to: 40 });
    if (drum && i % 4 === 3) rush(out, t, 0.09, 'bandpass', 1.2, { level: 0.16 * drum, from: 900 });
    const pad = fade(0.7, 1, thick);
    if (pad && i === 0) for (const s of [12, 19, 26]) for (const off of [0.997, 1.003]) tone(out, t, STEP * 17, 'triangle', { level: 0.07 * pad, attack: STEP * 6, from: pitch(root + s) * off });
  }

  return {
    play(kind, at, size = 1) {
      if (!rig || muted) return;
      const t = rig.ctx.currentTime, k = clamp(size, 0.4, 3);
      ends = ends.filter((e) => e > t);
      if (ends.length >= VOICES) return;
      const out = place(kind, at, k);
      if (out) ends.push(t + MAKE[kind](out, t + 0.002, k));
    },
    listener(x, y, z, yaw) { ear.x = x; ear.y = y; ear.z = z; ear.yaw = yaw; },
    wind(level) {
      const w = clamp(level, 0, 1);
      if (!rig || Math.abs(w - windNow) < 0.015 && !(w === 0 && windNow > 0)) return;
      windNow = w;
      glide(rig.wind.gain.gain, w ** 1.4 * 0.42, 0.12);
      glide(rig.wind.tone.frequency, 250 + 1500 * w * w, 0.15);
      glide(rig.wind.whistle.gain, fade(0.5, 1, w) * 0.22, 0.25);
    },
    gas(on) {
      if (!rig || on === gasNow) return;
      gasNow = on;
      glide(rig.gas.gain, on ? 0.42 : 0, on ? 0.03 : 0.09);
    },
    /** Called every frame: it also keeps the next fifth of a second of notes laid out. At 0 there is no music at all. */
    music(intensity) {
      if (!rig) return;
      thick = clamp(intensity, 0, 1);
      if (pulsing !== thick > 0) {
        pulsing = thick > 0;
        glide(rig.music.gain, pulsing ? MUSIC_LEVEL : 0, pulsing ? 0.015 : 0.12);
        step = nextStep = 0; // it comes back at the start of a bar
      }
      if (!pulsing) return;
      const now = rig.ctx.currentTime;
      if (nextStep < now) nextStep = now + 0.04;
      while (nextStep < now + 0.2) { beat(step++, nextStep); nextStep += STEP; }
    },
    resume() {
      if (!live) {
        const Context = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
        if (!Context) return;
        try {
          live = new Context();
          rig = build(live);
          rig.master.gain.setValueAtTime(muted ? 0 : LEVEL, 0);
        } catch { live = rig = null; return; } // no sound device: the game goes on without
      }
      live.resume().catch(() => {});
    },
    mute(on) {
      muted = on;
      if (rig) glide(rig.master.gain, on ? 0 : LEVEL, 0.03);
    },
  };
}
