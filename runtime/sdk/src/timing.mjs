import { validateInputAt } from "./protocol.mjs";

const WRAP = 0x100000000, HALF = WRAP / 2;
/** A one-way estimate, in the receiving game's performance.now() clock. The minimum includes
 * the fastest observed network delay; calibration must remove that remaining bias. */
export class InputClock {
  constructor({ now = () => performance.now(), windowMs = 10000, maxSamples = 128 } = {}) {
    this.now = now;
    this.windowMs = windowMs;
    this.maxSamples = maxSamples;
    this.reset();
  }
  reset() {
    this.points = [];
    this.raw = this.source = this.arrival = null;
  }
  sample(at, received = this.now()) {
    validateInputAt(at);
    const raw = at % WRAP;
    let source = at;
    if (this.raw !== null) {
      let delta = raw - this.raw;
      if (delta < -HALF) delta += WRAP;
      else if (delta > HALF) delta -= WRAP;
      source = this.source + delta;
      // A restarted clock, or a discontinuity of more than a second. Ordinary jitter and
      // uint32 wrap do not restart the estimate. Resume calls reset() explicitly.
      if (delta < 0 || received < this.arrival || Math.abs((received - this.arrival) - delta) > 1000) {
        this.reset();
        source = at;
      }
    }
    this.raw = raw; this.source = source; this.arrival = received;
    this.points = this.points.filter(p => received - p.received <= this.windowMs);
    this.points.push({ received, offset: received - source });
    if (this.points.length > this.maxSamples) this.points.shift();
    return Math.min(received, source + this.read().offsetMs);
  }
  read() {
    if (!this.points.length) return null;
    const offsets = this.points.map(p => p.offset).sort((a, b) => a - b);
    return { offsetMs: offsets[0], jitterMs: offsets[Math.ceil((offsets.length - 1) * .9)] - offsets[0], samples: offsets.length };
  }
}
