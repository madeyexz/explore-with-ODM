/** Critically damped spring (the SmoothDamp form): reaches the target in about `smoothTime` seconds with no overshoot, stable at any dt. */
export class Spring {
  vel = 0;
  /** Target of the last `follow` call (NaN: none yet). */
  private last = NaN;
  constructor(public value = 0) {}

  step(target: number, smoothTime: number, dt: number): number {
    const w = 2 / Math.max(smoothTime, 1e-4);
    const x = w * dt;
    const k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const d = this.value - target;
    const t = (this.vel + w * d) * dt;
    this.vel = (this.vel - w * t) * k;
    this.value = target + (d + t) * k;
    this.last = NaN;
    return this.value;
  }

  /**
   * Follow a moving target: the same spring, solved exactly for a target that moved in a straight line since the last
   * call. `step` holds the target still through the frame, so a steadily moving target is chased with a lag that wobbles
   * with the frame time (the camera trailing a 45 km/h scooter shook by +-5 % of its speed at uneven frame rates).
   * Here a target moving at constant speed is trailed by exactly speed * smoothTime whatever the frame times.
   */
  follow(target: number, smoothTime: number, dt: number): number {
    if (Number.isNaN(this.last) || dt <= 0) {
      this.step(target, smoothTime, dt);
      this.last = target;
      return this.value;
    }
    const w = 2 / Math.max(smoothTime, 1e-4);
    const s = (target - this.last) / dt; // target speed over the frame
    // e = value - target(t) obeys e'' + 2w e' + w^2 e = -2 w s; u = e + 2 s / w is the free, critically damped part
    const u0 = this.value - this.last + (2 * s) / w;
    const du0 = this.vel - s;
    const c = du0 + w * u0;
    const ex = Math.exp(-w * dt);
    const u = (u0 + c * dt) * ex;
    this.value = target + u - (2 * s) / w;
    this.vel = s + (du0 - w * dt * c) * ex;
    this.last = target;
    return this.value;
  }

  /** `follow` for an angle in radians: the target is unwrapped next to the last one, so it can circle without a jump. */
  followAngle(target: number, smoothTime: number, dt: number): number {
    const ref = Number.isNaN(this.last) ? this.value : this.last;
    const d = target - ref;
    return this.follow(ref + Math.atan2(Math.sin(d), Math.cos(d)), smoothTime, dt);
  }

  /** Same as `step`, but takes the shortest way round for angles in radians. */
  stepAngle(target: number, smoothTime: number, dt: number): number {
    const d = target - this.value;
    return this.step(this.value + Math.atan2(Math.sin(d), Math.cos(d)), smoothTime, dt);
  }

  set(value: number): void {
    this.value = value;
    this.vel = 0;
    this.last = NaN;
  }
}
