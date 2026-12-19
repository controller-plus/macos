import type { ClockEstimate } from './index.js';
export class InputClock {
  constructor(options?: { now?: () => number; windowMs?: number; maxSamples?: number });
  sample(at: number, received?: number): number;
  read(): ClockEstimate | null;
  reset(): void;
}
