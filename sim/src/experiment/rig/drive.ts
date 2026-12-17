// Drive synthesis of the virtual rig (docs/plans/experiment.md, sections 4.2 and 4.3, D5).
import { irfft, nextPow2 } from "../../foundation";
import type { Rng } from "../../foundation";

/** Weight of the drive band at freqHz: 0 below b0, raised cosine on (b0, b1), 1 on [b1, b2], raised cosine on (b2, b3), 0 above b3. */
export function bandWeight(freqHz: number, band: readonly [number, number, number, number]): number {
  const [b0, b1, b2, b3] = band;
  const f = freqHz;
  if (!(f > b0) || !(f < b3)) return 0;
  if (f < b1) return 0.5 - 0.5 * Math.cos((Math.PI * (f - b0)) / (b1 - b0));
  if (f <= b2) return 1;
  return 0.5 + 0.5 * Math.cos((Math.PI * (f - b2)) / (b3 - b2));
}

/**
 * Gain of the hold on a sampled sinusoid. x = pi f dt. "foh" (straight lines between samples): (sin x / x)^2.
 * "zoh" (steps): sin x / x (and a delay of half a step, which the caller accounts for). 1 at f = 0.
 */
export function holdGain(freqHz: number, dt: number, hold: "foh" | "zoh"): number {
  const x = Math.PI * freqHz * dt;
  const s = x === 0 ? 1 : Math.sin(x) / x;
  return hold === "foh" ? s * s : s;
}

/**
 * A stationary Gaussian sequence of `steps` samples at step dt with two-sided spectral density `spectrum(f)` per Hz.
 * Nf = nextPow2(steps); bins k = 1 .. Nf/2 - 1 with S_k = spectrum(k / (Nf dt)) > 0 get
 * X[k] = sqrt(S_k Nf / (2 dt)) (g1 + i g2), drawn in ascending k (g1 then g2); every other bin is zero.
 * x = irfft(X, Nf), first `steps` values. E|X[k]|^2 = S_k Nf / dt, so the periodogram |X|^2 dt / Nf equals S_k.
 */
export function synthNoiseDrive(spectrum: (freqHz: number) => number, steps: number, dt: number, rng: Rng): Float64Array {
  if (!Number.isInteger(steps) || steps < 1) throw new Error(`experiment.synthNoiseDrive: steps must be an integer >= 1, got ${steps}`);
  if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`experiment.synthNoiseDrive: dt must be finite and > 0, got ${dt}`);
  const Nf = Math.max(2, nextPow2(steps));
  const h = Nf / 2 + 1;
  const re = new Float64Array(h);
  const im = new Float64Array(h);
  const scale = Nf / (2 * dt);
  for (let k = 1; k < Nf / 2; k++) {
    const S = spectrum(k / (Nf * dt));
    if (!(S > 0)) continue;
    if (!Number.isFinite(S)) throw new Error(`experiment.synthNoiseDrive: spectrum is not finite at ${k / (Nf * dt)} Hz`);
    const a = Math.sqrt(S * scale);
    re[k] = a * rng.normal();
    im[k] = a * rng.normal();
  }
  const x = irfft({ shape: [h], re, im }, Nf);
  return x.slice(0, steps);
}

/** u[j] = sum_k amplitude_k cos(2 pi f_k j dt + phase_k), j = 0 .. steps - 1. */
export function synthMultisine(lines: readonly { freqHz: number; amplitude: number; phase: number }[], steps: number, dt: number): Float64Array {
  if (!Number.isInteger(steps) || steps < 0) throw new Error(`experiment.synthMultisine: steps must be an integer >= 0, got ${steps}`);
  const u = new Float64Array(steps);
  const twoPi = 2 * Math.PI;
  for (const line of lines) {
    const { freqHz: f, amplitude: a, phase } = line;
    if (a === 0) continue;
    for (let j = 0; j < steps; j++) {
      // Reduce the number of cycles before the cosine, so the angle stays accurate on long records.
      const cyc = f * j * dt;
      u[j] += a * Math.cos(twoPi * (cyc - Math.floor(cyc)) + phase);
    }
  }
  return u;
}
