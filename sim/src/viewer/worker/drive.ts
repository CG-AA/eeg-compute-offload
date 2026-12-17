// Test drive signals for MachineApi.simulate (docs/plans/viewer.md 4.8, addendum G6).
import { gaussian } from "../state/random";
import type { TraceSpec } from "./protocol";

/** Number of steps of a trace: duration x fs, capped at 4000 (2000 when node motion is recorded). */
export function traceSteps(spec: TraceSpec): number {
  const cap = spec.recordNodes ? 2000 : 4000;
  return Math.max(2, Math.min(Math.round(spec.duration * spec.fs), cap));
}

/**
 * One Float64Array(steps) per region, zero except for spec.region. dt = 1 / fs, a = amplitude.
 * impulse: sample 1 is a / dt (a full triangle of area a under first-order hold); step: every sample a;
 * sine: a sin(2 pi f k dt); noise: a sqrt(fs) g_k (two-sided density a^2 per Hz).
 */
export function makeDrive(spec: TraceSpec, regions: number): Float64Array[] {
  const steps = traceSteps(spec);
  const dt = 1 / spec.fs;
  const a = spec.amplitude;
  const out = Array.from({ length: regions }, () => new Float64Array(steps));
  const r = Math.max(0, Math.min(regions - 1, Math.round(spec.region)));
  const x = out[r];
  switch (spec.signal) {
    case "impulse":
      x[1] = a / dt;
      break;
    case "step":
      x.fill(a);
      break;
    case "sine":
      for (let k = 0; k < steps; k++) x[k] = a * Math.sin(2 * Math.PI * spec.freqHz * k * dt);
      break;
    case "noise": {
      const g = gaussian(spec.seed);
      const s = a * Math.sqrt(spec.fs);
      for (let k = 0; k < steps; k++) x[k] = s * g();
      break;
    }
  }
  return out;
}
