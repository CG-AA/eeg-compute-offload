// The analytic CSD of the fake machine, for the rig's unit tests:
// S = L T diag(Gu) T^H L^T + Gn * ones + diag(Gs), or the region part T diag(Gu) T^H alone.
import type { CTensor, SpectralModel } from "../../../contracts";

export function analyticCsd(
  T: CTensor,
  freqs: ArrayLike<number>,
  spectra: SpectralModel,
  opts: { leadfield?: readonly (readonly number[])[]; modelNoise?: boolean; innovation?: (f: number, r: number) => number } = {},
): CTensor {
  const [F, Q, R] = T.shape;
  const gu = opts.innovation ?? ((f: number, r: number) => spectra.innovation(f, r));
  const L = opts.leadfield ?? Array.from({ length: Q }, (_, i) => Array.from({ length: Q }, (_, j) => (i === j ? 1 : 0)));
  const M = L.length;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  for (let f = 0; f < F; f++) {
    // A = L T  [M, R]
    const ar = new Float64Array(M * R);
    const ai = new Float64Array(M * R);
    for (let m = 0; m < M; m++)
      for (let q = 0; q < Q; q++)
        for (let r = 0; r < R; r++) {
          ar[m * R + r] += L[m][q] * T.re[f * Q * R + q * R + r];
          ai[m * R + r] += L[m][q] * T.im[f * Q * R + q * R + r];
        }
    for (let i = 0; i < M; i++)
      for (let j = 0; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < R; r++) {
          const g = gu(freqs[f], r);
          sr += g * (ar[i * R + r] * ar[j * R + r] + ai[i * R + r] * ai[j * R + r]);
          si += g * (ai[i * R + r] * ar[j * R + r] - ar[i * R + r] * ai[j * R + r]);
        }
        if (opts.modelNoise) {
          sr += spectra.noiseCommon(freqs[f]);
          if (i === j) sr += spectra.noiseSpecific(freqs[f], i);
        }
        re[f * M * M + i * M + j] = sr;
        im[f * M * M + i * M + j] = si;
      }
  }
  return { shape: [F, M, M], re, im };
}
