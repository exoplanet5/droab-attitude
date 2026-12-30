// The one clock of the page.  t in UTC ms; rate in simulated hours per wall second.
import { HOUR, clamp } from './util.js';
export const SPEEDS = [[1, '1 h/s'], [3, '3 h/s'], [6, '6 h/s'], [12, '12 h/s'], [24, '1 d/s'], [48, '2 d/s'], [120, '5 d/s'], [240, '10 d/s']];

export class Clock {
  constructor(t0, t1, t) { this.t0 = t0; this.t1 = t1; this.t = clamp(t, t0, t1); this.rate = 24; this.playing = false; this._last = 0; this.onplay = () => {}; }
  seek(t) { this.t = clamp(t, this.t0, this.t1); }
  play(on = !this.playing) { if (on && this.t >= this.t1) this.t = this.t0; if (on !== this.playing) { this.playing = on; this._last = 0; this.onplay(on); } }
  /** Advance to wall time now (ms); true when t moved.  A hidden tab does not jump: one step is at most 0.1 s of wall time. */
  tick(now) {
    if (!this.playing) return false; const dt = this._last ? Math.min(100, now - this._last) : 0; this._last = now; if (!dt) return false;
    this.t = Math.min(this.t1, this.t + dt / 1000 * this.rate * HOUR); if (this.t >= this.t1) this.play(false); return true;
  }
}
