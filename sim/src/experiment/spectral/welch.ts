// Welch's averaged periodogram, evaluated directly at the requested frequencies.
// See docs/plans/experiment.md, section 4.4. Scale: units.ts rule 6 (white noise of variance s^2
// sampled at fs gives s^2 / fs per Hz, two-sided).
import type { Csd } from "../../contracts";
import { getWindow } from "../../foundation";
import { checkFreqs, checkFs, checkSignals, fail } from "./check";
import type { WelchInfo, WelchOptions } from "./types";

export const WELCH_DEFAULTS: Readonly<WelchOptions> = Object.freeze({ segmentSeconds: 2, overlap: 0.5, window: "hann", detrend: true });

function options(fn: string, opts?: Partial<WelchOptions>): WelchOptions {
  const o: WelchOptions = { ...WELCH_DEFAULTS, ...(opts ?? {}) };
  if (!(Number.isFinite(o.segmentSeconds) && o.segmentSeconds > 0)) fail(fn, `segmentSeconds must be positive, got ${o.segmentSeconds}`);
  if (!(Number.isFinite(o.overlap) && o.overlap >= 0 && o.overlap < 1)) fail(fn, `overlap must lie in [0, 1), got ${o.overlap}`);
  if (o.window !== "hann" && o.window !== "rect") fail(fn, `unknown window "${String(o.window)}"`);
  return o;
}

interface Layout {
  L: number;
  step: number;
  segments: number;
}

function layout(N: number, fs: number, o: WelchOptions): Layout {
  const L = Math.max(1, Math.min(N, Math.round(o.segmentSeconds * fs)));
  const step = Math.max(1, Math.round(L * (1 - o.overlap)));
  const segments = Math.floor((N - L) / step) + 1;
  return { L, step, segments };
}

/** Segment layout and equivalent number of averages for a record of `samples` samples. */
export function welchInfo(samples: number, fs: number, opts?: Partial<WelchOptions>): WelchInfo {
  checkFs("welchInfo", fs);
  if (!Number.isInteger(samples) || samples < 2) fail("welchInfo", `fewer than 2 samples (${samples})`);
  const o = options("welchInfo", opts);
  const { L, step, segments } = layout(samples, fs, o);
  const w = getWindow(o.window, L);
  let U = 0;
  for (let j = 0; j < L; j++) U += w[j] * w[j];
  let sum = 0;
  for (let m = 1; m < segments; m++) {
    const lag = m * step;
    if (lag >= L) break;
    let c = 0;
    for (let j = 0; j + lag < L; j++) c += w[j] * w[j + lag];
    const rho = (c / U) ** 2;
    sum += (1 - m / segments) * rho;
  }
  return { segmentSamples: L, step, segments, effectiveAverages: segments / (1 + 2 * sum) };
}

/**
 * Cross-spectral density [F, M, M] by Welch's method:
 *   S[f][i][j] = (1 / (segments * fs * U)) * sum_s X_i(f) conj(X_j(f)),  U = sum w^2,
 *   X_i(f) = sum_j w[j] x_i[j] exp(-i 2 pi f j / fs)   (first index unconjugated, tensor.ts).
 * Every slice is exactly Hermitian (the lower triangle is the conjugate of the upper one).
 */
export function welchCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<WelchOptions>): Csd {
  const fn = "welchCsd";
  checkFs(fn, fs);
  const [M, N] = checkSignals(fn, signals);
  const fr = checkFreqs(fn, freqs, fs);
  const o = options(fn, opts);
  const F = fr.length;
  const { L, step, segments } = layout(N, fs, o);
  const w = getWindow(o.window, L);
  let U = 0;
  for (let j = 0; j < L; j++) U += w[j] * w[j];

  // w[j] cos(2 pi f j / fs) and w[j] sin(...), [F, L].
  const wc = new Float64Array(F * L);
  const wsn = new Float64Array(F * L);
  for (let k = 0; k < F; k++) {
    const om = (2 * Math.PI * fr[k]) / fs;
    const off = k * L;
    for (let j = 0; j < L; j++) {
      const a = om * j;
      wc[off + j] = w[j] * Math.cos(a);
      wsn[off + j] = w[j] * Math.sin(a);
    }
  }

  const MM = M * M;
  const accRe = new Float64Array(F * MM);
  const accIm = new Float64Array(F * MM);
  const seg = new Float64Array(L);
  const Xr = new Float64Array(M * F);
  const Xi = new Float64Array(M * F);
  for (let s = 0; s < segments; s++) {
    const start = s * step;
    for (let i = 0; i < M; i++) {
      const x = signals[i];
      let mean = 0;
      if (o.detrend) {
        for (let j = 0; j < L; j++) mean += x[start + j];
        mean /= L;
      }
      for (let j = 0; j < L; j++) seg[j] = x[start + j] - mean;
      for (let k = 0; k < F; k++) {
        const off = k * L;
        let re = 0;
        let im = 0;
        for (let j = 0; j < L; j++) {
          re += wc[off + j] * seg[j];
          im += wsn[off + j] * seg[j];
        }
        Xr[i * F + k] = re;
        Xi[i * F + k] = -im;
      }
    }
    for (let k = 0; k < F; k++) {
      const base = k * MM;
      for (let i = 0; i < M; i++) {
        const ar = Xr[i * F + k];
        const ai = Xi[i * F + k];
        for (let j = i; j < M; j++) {
          const br = Xr[j * F + k];
          const bi = Xi[j * F + k];
          accRe[base + i * M + j] += ar * br + ai * bi;
          accIm[base + i * M + j] += ai * br - ar * bi;
        }
      }
    }
  }

  const scale = 1 / (segments * fs * U);
  const re = new Float64Array(F * MM);
  const im = new Float64Array(F * MM);
  for (let k = 0; k < F; k++) {
    const base = k * MM;
    for (let i = 0; i < M; i++) {
      re[base + i * M + i] = accRe[base + i * M + i] * scale;
      for (let j = i + 1; j < M; j++) {
        const r = accRe[base + i * M + j] * scale;
        const q = accIm[base + i * M + j] * scale;
        re[base + i * M + j] = r;
        im[base + i * M + j] = q;
        re[base + j * M + i] = r;
        im[base + j * M + i] = -q;
      }
    }
  }
  return { freqs: fr, data: { shape: [F, M, M], re, im } };
}
