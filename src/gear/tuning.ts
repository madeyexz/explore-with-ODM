// The tether harness and the arc-cutter, tuned for Midtown's 60 to 400 m towers. Metres, seconds, m/s and m/s^2.
export const GEAR = {
  substep: 1 / 120,
  tick: 0.02, // s: what the per-tick factors below (landKeep, slideKeep) are for
  radius: 0.4,
  height: 1.7,
  gravity: 22,
  gravityHookedAbove: 12, // while a set cable is above you
  hook: {
    speed: 190,
    flight: 0.9, // s before a cable that met nothing comes home: a reach of about 170 m
    hold: 0.2, // s a cable stays after its key is let go
    retract: 0.35,
    pull: 24, // each, with both cables set
    pullSingle: 42,
    awayBrake: 1.6,
    biteToward: 2,
    biteUp: 2,
    biteUpPerMetre: 0.25,
    spreadNear: 0.06,
    spreadFar: 0.2,
    spreadAt: 60,
    aimRange: 420,
  },
  spin: { angle: 1.5, gain: 7, reelClamp: 0.8, wheelHold: 0.22 }, // the jet's orbit round a set cable, and the reel
  gasAccel: 24,
  gas: { max: 1000, use: 3, hook: 0.4, dash: 7, regen: 450 },
  dash: { speed: 34, time: 0.45, bleed: 1.5, tap: 0.25, cooldown: 0.6, clip: 0.5, clipFrom: 0.1 },
  ground: {
    near: 0.2, run: 9, maxChange: 90,
    landKeep: 0.93, landTime: 0.45,
    slideAbove: 14, slideKeep: 0.985, slideUntil: 10,
    jump: 13, jumpDelay: 0.05, jumpTime: 0.4,
  },
  wall: {
    friction: 0.3, within: 50, front: 1, frontUp: 1, upFront: 1.2, upFrontUp: 3,
    run: 12, runTime: 1.6, kick: 14, kickLock: 0.4,
    roofTime: 0.55, roofHold: 0.15, roofUp: 13, roofForward: 6,
  },
  ceiling: 500,
  maxSpeed: 110,
  poseTime: 1 / 7,
  leanBack: 0.2, leanBackMax: 22, slideLean: 16, wallLean: 60, leanMax: 65, // degrees
} as const;

/** The arc-cutter: one long tool, swung across or down. `live` is the part of the swing that cuts. */
export const CUTTER = {
  time: 0.42,
  live: [0.35, 0.75],
  holdAt: 0.25, // the swing waits here while the button is held
  down: { time: 0.46, live: [0.4, 0.8], within: 8, above: 1.5, below: 7 },
  lunge: 9,
  reach: 3.4, // m, a ball this big,
  ahead: 1.4, // this far ahead of the chest
  up: 1.1,
} as const;
