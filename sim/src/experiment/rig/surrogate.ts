// Surrogate rig: a K-average, leakage-free estimate with a frozen drive record (docs/plans/experiment.md, section 4.7).
import type { CTensor, Csd, Plant, SpectralModel } from "../../contracts";
import { createRng } from "../../foundation";
import { STREAM } from "./streams";

/**
 * S = T G^(1/2) W G^(1/2) T^H + Gn + diag(Gs), with W = Z^H Z / averages and Z an [averages, R] matrix of complex
 * standard normals drawn from createRng(seed).fork(SURROGATE).fork(i) for the frequency at position i of the call
 * (row by row, real then imaginary part, each normal() / sqrt(2)). W does not depend on the knobs: the same drive
 * record is used at every evaluation. `base.transfer` must exist; it gives [F, M, R] with the lead field included.
 */
export function sampledDrivePlant(base: Plant, spectra: SpectralModel, opts: { averages: number; seed: number }): Plant {
  const fn = "experiment.sampledDrivePlant";
  if (typeof base.transfer !== "function") throw new Error(`${fn}: the base plant '${base.name}' has no transfer`);
  const { averages, seed } = opts;
  if (!(Number.isInteger(averages) && averages >= 1)) throw new Error(`${fn}: averages must be an integer >= 1, got ${averages}`);
  if (!(Number.isInteger(seed) && seed >= 0)) throw new Error(`${fn}: seed must be an integer >= 0, got ${seed}`);
  const root = createRng(seed).fork(STREAM.SURROGATE);
  const transfer = base.transfer.bind(base);
  /** W per frequency position, [R * R] re and im, computed once per position and region count. */
  const wCache: { R: number; re: Float64Array; im: Float64Array }[] = [];

  const weights = (i: number, R: number): { re: Float64Array; im: Float64Array } => {
    const hit = wCache[i];
    if (hit && hit.R === R) return hit;
    const rng = root.fork(i);
    const K = averages;
    const zr = new Float64Array(K * R);
    const zi = new Float64Array(K * R);
    for (let a = 0; a < K; a++)
      for (let r = 0; r < R; r++) {
        zr[a * R + r] = rng.normal() / Math.SQRT2;
        zi[a * R + r] = rng.normal() / Math.SQRT2;
      }
    // W[p][q] = sum_a conj(Z[a][p]) Z[a][q] / K
    const re = new Float64Array(R * R);
    const im = new Float64Array(R * R);
    for (let a = 0; a < K; a++)
      for (let p = 0; p < R; p++) {
        const pr = zr[a * R + p];
        const pi = zi[a * R + p];
        for (let q = 0; q < R; q++) {
          const qr = zr[a * R + q];
          const qi = zi[a * R + q];
          re[p * R + q] += pr * qr + pi * qi;
          im[p * R + q] += pr * qi - pi * qr;
        }
      }
    for (let k = 0; k < R * R; k++) {
      re[k] /= K;
      im[k] /= K;
    }
    const w = { R, re, im };
    wCache[i] = w;
    return w;
  };

  return {
    name: `surrogate(${base.name}, K=${averages})`,
    knobs: base.knobs,
    outputs: base.outputs,
    getKnobs: () => base.getKnobs(),
    setKnobs: (values: ArrayLike<number>) => base.setKnobs(values),
    async csd(freqs: ArrayLike<number>): Promise<Csd> {
      const fq = Float64Array.from(freqs);
      const T: CTensor = transfer(fq);
      const [F, M, R] = T.shape;
      if (T.shape.length !== 3 || F !== fq.length) throw new Error(`${fn}: base transfer has shape [${T.shape.join(", ")}], expected [${fq.length}, M, R]`);
      const re = new Float64Array(F * M * M);
      const im = new Float64Array(F * M * M);
      const ar = new Float64Array(M * R);
      const ai = new Float64Array(M * R);
      const br = new Float64Array(M * R);
      const bi = new Float64Array(M * R);
      for (let f = 0; f < F; f++) {
        const W = weights(f, R);
        // A = T diag(sqrt(Gu))
        for (let r = 0; r < R; r++) {
          const g = Math.sqrt(spectra.innovation(fq[f], r));
          for (let m = 0; m < M; m++) {
            ar[m * R + r] = T.re[f * M * R + m * R + r] * g;
            ai[m * R + r] = T.im[f * M * R + m * R + r] * g;
          }
        }
        // B = A W   [M, R]
        br.fill(0);
        bi.fill(0);
        for (let m = 0; m < M; m++)
          for (let p = 0; p < R; p++) {
            const xr = ar[m * R + p];
            const xi = ai[m * R + p];
            for (let q = 0; q < R; q++) {
              const wr = W.re[p * R + q];
              const wi = W.im[p * R + q];
              br[m * R + q] += xr * wr - xi * wi;
              bi[m * R + q] += xr * wi + xi * wr;
            }
          }
        // S = B A^H + Gn + diag(Gs)
        const gn = spectra.noiseCommon(fq[f]);
        for (let m = 0; m < M; m++)
          for (let n = 0; n < M; n++) {
            let sr = 0;
            let si = 0;
            for (let q = 0; q < R; q++) {
              const xr = br[m * R + q];
              const xi = bi[m * R + q];
              const yr = ar[n * R + q];
              const yi = -ai[n * R + q];
              sr += xr * yr - xi * yi;
              si += xr * yi + xi * yr;
            }
            const o = f * M * M + m * M + n;
            re[o] = sr + gn + (m === n ? spectra.noiseSpecific(fq[f], m) : 0);
            im[o] = si;
          }
      }
      return { freqs: fq, data: { shape: [F, M, M], re, im } };
    },
  };
}
