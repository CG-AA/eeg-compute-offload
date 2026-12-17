// What an order-p MAR model gives with infinite data: block Yule-Walker on the autocovariances of a
// given spectrum. See docs/plans/experiment.md, section 4.8 (last paragraph).
import type { CTensor, Csd } from "../../contracts";
import { rmat, solve } from "../../foundation";
import type { RMatrix } from "../../foundation";
import { checkFs, fail } from "./check";
import { marSpectrum } from "./mar";
import type { MarModel } from "./types";

/**
 * `spectrum(f)` is the two-sided density per Hz, an [M, M] Hermitian tensor (units.ts rule 6).
 * Autocovariances R(k) = E[x_t x_{t-k}^T] = 2 (fs / (2 grid)) sum_g Re[S(f_g) exp(i 2 pi f_g k / fs)],
 * f_g = (g + 0.5) fs / (2 grid) (midpoint rule on (0, fs / 2)). Then the block Yule-Walker equations
 * G W = g with G[a, b] = R(b - a) (b >= a) or R(a - b)^T, g[a] = R(a)^T; noiseCov = R(0) - g^T W.
 */
export function marProjection(spectrum: (freqHz: number) => CTensor, fs: number, order: number, freqs: ArrayLike<number>, opts?: { grid?: number }): Csd {
  const fn = "marProjection";
  checkFs(fn, fs);
  if (!Number.isInteger(order) || order < 1) fail(fn, `order must be a positive integer, got ${order}`);
  const grid = opts?.grid ?? 4000;
  if (!Number.isInteger(grid) || grid < 1) fail(fn, `grid must be a positive integer, got ${grid}`);
  const fr = Float64Array.from(freqs);
  for (const f of fr) if (!Number.isFinite(f) || f <= 0 || f >= fs / 2) fail(fn, `frequency ${f} Hz is outside (0, fs / 2)`);
  const p = order;
  const df = fs / (2 * grid);
  let M = -1;
  // R[k] is M*M row-major, k = 0..p
  let R: Float64Array[] = [];
  for (let g = 0; g < grid; g++) {
    const f = (g + 0.5) * df;
    const S = spectrum(f);
    if (M < 0) {
      if (S.shape.length !== 2 || S.shape[0] !== S.shape[1]) fail(fn, `spectrum must return an [M, M] tensor, got [${S.shape.join(", ")}]`);
      M = S.shape[0];
      R = Array.from({ length: p + 1 }, () => new Float64Array(M * M));
    } else if (S.shape[0] !== M || S.shape[1] !== M) fail(fn, "spectrum changed its size");
    for (let k = 0; k <= p; k++) {
      const ang = (2 * Math.PI * f * k) / fs;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const Rk = R[k];
      for (let e = 0; e < M * M; e++) Rk[e] += 2 * df * (S.re[e] * c - S.im[e] * s);
    }
  }
  const D = M * p;
  const G = rmat(D, D);
  const g = rmat(D, M);
  const at = (k: number, i: number, j: number): number => R[k][i * M + j];
  for (let a = 0; a < p; a++)
    for (let b = 0; b < p; b++)
      for (let i = 0; i < M; i++)
        for (let j = 0; j < M; j++) G.data[(a * M + i) * D + (b * M + j)] = b >= a ? at(b - a, i, j) : at(a - b, j, i);
  for (let a = 0; a < p; a++) for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) g.data[(a * M + i) * M + j] = at(a + 1, j, i);
  const W = solve(G, g) as RMatrix;
  const noiseCov = new Float64Array(M * M);
  for (let i = 0; i < M; i++)
    for (let j = 0; j < M; j++) {
      let s = 0;
      for (let r = 0; r < D; r++) s += g.data[r * M + i] * W.data[r * M + j];
      noiseCov[i * M + j] = R[0][i * M + j] - s;
    }
  // symmetrise the noise covariance (rounding only)
  for (let i = 0; i < M; i++)
    for (let j = i + 1; j < M; j++) {
      const v = 0.5 * (noiseCov[i * M + j] + noiseCov[j * M + i]);
      noiseCov[i * M + j] = v;
      noiseCov[j * M + i] = v;
    }
  const B: Float64Array[] = [];
  for (let k = 0; k < p; k++) {
    const b = new Float64Array(M * M);
    for (let r = 0; r < M; r++) for (let c = 0; c < M; c++) b[c * M + r] = W.data[(k * M + r) * M + c];
    B.push(b);
  }
  const model: MarModel = { order: p, channels: M, B, noiseCov, rows: Infinity };
  return { freqs: fr, data: marSpectrum(model, fs, fr) };
}
