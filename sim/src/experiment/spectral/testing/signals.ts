// Shared generators for the estimator unit tests. Not exported through index.ts.
import type { CTensor } from "../../../contracts";
import { createRng } from "../../../foundation";

/** M independent white channels of the given variance, from createRng(seed), channel by channel. */
export function whiteNoise(seed: number, M: number, N: number, variance: number): Float64Array[] {
  const rng = createRng(seed);
  const sd = Math.sqrt(variance);
  return Array.from({ length: M }, () => {
    const x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = sd * rng.normal();
    return x;
  });
}

/** The VAR(2) of the acceptance test EST-var2 (spectral radius 0.59). */
export const VAR2 = {
  B1: [0.5, 0.2, -0.1, 0.4],
  B2: [-0.3, 0, 0.1, -0.2],
  Sigma: [1, 0.3, 0.3, 2],
};

/** Simulated 2-channel VAR(2), N samples after `burn` discarded ones. */
export function var2Data(seed: number, N: number, burn = 1000): Float64Array[] {
  const rng = createRng(seed);
  const { B1, B2 } = VAR2;
  const l21 = 0.3;
  const l22 = Math.sqrt(2 - 0.09);
  const x0 = new Float64Array(N + burn);
  const x1 = new Float64Array(N + burn);
  for (let t = 0; t < N + burn; t++) {
    const z0 = rng.normal();
    const z1 = rng.normal();
    const e0 = z0;
    const e1 = l21 * z0 + l22 * z1;
    const a0 = t >= 1 ? x0[t - 1] : 0;
    const a1 = t >= 1 ? x1[t - 1] : 0;
    const b0 = t >= 2 ? x0[t - 2] : 0;
    const b1 = t >= 2 ? x1[t - 2] : 0;
    x0[t] = B1[0] * a0 + B1[1] * a1 + B2[0] * b0 + B2[1] * b1 + e0;
    x1[t] = B1[2] * a0 + B1[3] * a1 + B2[2] * b0 + B2[3] * b1 + e1;
  }
  return [x0.slice(burn), x1.slice(burn)];
}

/** Closed form S(f) = A^-1 Sigma A^-H / fs for a 2-channel VAR(2), one [2, 2] tensor, written independently of mar.ts. */
export function var2Closed(f: number, fs: number): CTensor {
  const { B1, B2, Sigma } = VAR2;
  const w = (2 * Math.PI * f) / fs;
  const z1 = [Math.cos(w), -Math.sin(w)];
  const z2 = [Math.cos(2 * w), -Math.sin(2 * w)];
  const Ar = [0, 0, 0, 0];
  const Ai = [0, 0, 0, 0];
  for (let e = 0; e < 4; e++) {
    Ar[e] = (e === 0 || e === 3 ? 1 : 0) - B1[e] * z1[0] - B2[e] * z2[0];
    Ai[e] = -B1[e] * z1[1] - B2[e] * z2[1];
  }
  const dr = Ar[0] * Ar[3] - Ai[0] * Ai[3] - (Ar[1] * Ar[2] - Ai[1] * Ai[2]);
  const di = Ar[0] * Ai[3] + Ai[0] * Ar[3] - (Ar[1] * Ai[2] + Ai[1] * Ar[2]);
  const dd = dr * dr + di * di;
  const div = (re: number, im: number): [number, number] => [(re * dr + im * di) / dd, (im * dr - re * di) / dd];
  const h = [div(Ar[3], Ai[3]), div(-Ar[1], -Ai[1]), div(-Ar[2], -Ai[2]), div(Ar[0], Ai[0])];
  const re = new Float64Array(4);
  const im = new Float64Array(4);
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      let sr = 0;
      let si = 0;
      for (let a = 0; a < 2; a++)
        for (let b = 0; b < 2; b++) {
          const [hr, hi] = h[i * 2 + a];
          const [gr, gi] = h[j * 2 + b];
          sr += Sigma[a * 2 + b] * (hr * gr + hi * gi);
          si += Sigma[a * 2 + b] * (hi * gr - hr * gi);
        }
      re[i * 2 + j] = sr / fs;
      im[i * 2 + j] = si / fs;
    }
  return { shape: [2, 2], re, im };
}

/** [F, 2, 2] closed form on a grid. */
export function var2ClosedGrid(freqs: ArrayLike<number>, fs: number): CTensor {
  const F = freqs.length;
  const re = new Float64Array(F * 4);
  const im = new Float64Array(F * 4);
  for (let k = 0; k < F; k++) {
    const s = var2Closed(freqs[k], fs);
    re.set(s.re, k * 4);
    im.set(s.im, k * 4);
  }
  return { shape: [F, 2, 2], re, im };
}

export function maxHermitianDefect(t: CTensor): number {
  const [F, M] = t.shape;
  let d = 0;
  for (let k = 0; k < F; k++)
    for (let i = 0; i < M; i++)
      for (let j = 0; j < M; j++) {
        const a = k * M * M + i * M + j;
        const b = k * M * M + j * M + i;
        d = Math.max(d, Math.abs(t.re[a] - t.re[b]), Math.abs(t.im[a] + t.im[b]));
      }
  return d;
}
