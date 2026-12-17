// A direct averaged periodogram for the rig's unit tests, so they need no file of exp-spectral.
// 2 s periodic Hann segments, 50% overlap, segment mean removed, evaluated directly at each frequency,
// scaled 1 / (segments fs sum w^2): white noise of variance s^2 gives s^2 / fs (units.ts rule 6).
import type { Csd, ExperimentApi } from "../../../contracts";

export const testEstimate: ExperimentApi["estimateCsd"] = (signals, fs, freqs): Csd => {
  const M = signals.length;
  const N = signals[0].length;
  const L = Math.min(N, Math.round(2 * fs));
  const step = Math.max(1, Math.round(L / 2));
  const segments = Math.floor((N - L) / step) + 1;
  const F = freqs.length;
  const w = Float64Array.from({ length: L }, (_, j) => 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / L));
  let U = 0;
  for (const v of w) U += v * v;
  const cr = new Float64Array(F * L);
  const ci = new Float64Array(F * L);
  for (let f = 0; f < F; f++)
    for (let j = 0; j < L; j++) {
      const a = (2 * Math.PI * freqs[f] * j) / fs;
      cr[f * L + j] = w[j] * Math.cos(a);
      ci[f * L + j] = -w[j] * Math.sin(a);
    }
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  const xr = new Float64Array(M * F);
  const xi = new Float64Array(M * F);
  for (let s = 0; s < segments; s++) {
    const o = s * step;
    for (let m = 0; m < M; m++) {
      const x = signals[m];
      let mean = 0;
      for (let j = 0; j < L; j++) mean += x[o + j];
      mean /= L;
      for (let f = 0; f < F; f++) {
        let sr = 0;
        let si = 0;
        for (let j = 0; j < L; j++) {
          const v = x[o + j] - mean;
          sr += v * cr[f * L + j];
          si += v * ci[f * L + j];
        }
        xr[m * F + f] = sr;
        xi[m * F + f] = si;
      }
    }
    for (let f = 0; f < F; f++)
      for (let i = 0; i < M; i++)
        for (let j = 0; j < M; j++) {
          const ar = xr[i * F + f];
          const ai = xi[i * F + f];
          const br = xr[j * F + f];
          const bi = xi[j * F + f];
          re[f * M * M + i * M + j] += ar * br + ai * bi;
          im[f * M * M + i * M + j] += ai * br - ar * bi;
        }
  }
  const k = 1 / (segments * fs * U);
  for (let q = 0; q < re.length; q++) {
    re[q] *= k;
    im[q] *= k;
  }
  return { freqs: Float64Array.from(freqs), data: { shape: [F, M, M], re, im } };
};
