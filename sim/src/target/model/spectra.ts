// Spectra and the one CSD builder (plan 4.10; units.ts item 6).
import type { CTensor, Csd, DcmTable, SpectralModel } from "../../contracts";
import { NOISE_OFFSET } from "./constants";
import { TargetError } from "./errors";
import type { SpectralExtras } from "./types";

/**
 * Gu(f, r) = exp(a[r][0]) f^(-exp(a[r][1]))              spm_csd_mtf_gu.m:46
 * Gn(f)    = exp(b[0] - 2) f^(-exp(b[1]))                spm_csd_mtf_gu.m:72
 * Gs(f, m) = exp(c[m][0] - 2) f^(-exp(c[0][1]))          spm_csd_mtf_gu.m:77 (exponent of channel 1 for every channel)
 * With extras (only for SPM's own prediction): structured innovations Mu (spm_csd_mtf_gu.m:54-57, spm_dctmtx.m:122)
 * multiply Gu, and the filter phi (spm_csd_mtf.m:164-167) multiplies Gu, Gn and Gs. Both are 1 at d = 0, f = 0.
 * The table's values are copied: later changes to the table do not affect the model.
 */
export function spectralModel(table: DcmTable, extras?: SpectralExtras): SpectralModel {
  const a = table.a.map((r) => [r[0], r[1]]);
  const b = [table.b[0], table.b[1]];
  const c = table.c.map((r) => [r[0], r[1]]);
  const cExp = Math.exp(c[0][1]);
  const d = extras?.d ?? [];
  const nd = d.length;
  const ff = extras?.f ?? [0, 0];
  const grid = extras?.gridHz ?? [];
  const nf = grid.length;
  const useFilter = ff[0] !== 0 || ff[1] !== 0;
  if ((nd > 0 || useFilter) && nf < 1) throw new TargetError("bad-table", "structured innovations or filter need the frequency grid (gridHz)");
  const step = nf >= 2 ? grid[1] - grid[0] : 1;
  /** Bin position of f on the grid, 0-based. */
  const bin = (f: number): number => (f - grid[0]) / step;
  const mu = (f: number, r: number): number => {
    if (nd === 0) return 1;
    const i = bin(f);
    let s = 0;
    for (let k = 1; k <= nd; k++) s += Math.sqrt(2 / nf) * Math.cos((Math.PI * (2 * i + 1) * k) / (2 * nf)) * d[k - 1][r];
    return Math.exp(s);
  };
  const phi = (f: number): number => (useFilter ? Math.exp(ff[0] + (ff[1] * (bin(f) + 1)) / nf) : 1);
  return {
    innovation(freqHz: number, region: number): number {
      const ar = a[region];
      return Math.exp(ar[0]) * Math.pow(freqHz, -Math.exp(ar[1])) * mu(freqHz, region) * phi(freqHz);
    },
    noiseCommon(freqHz: number): number {
      return Math.exp(b[0] - NOISE_OFFSET) * Math.pow(freqHz, -Math.exp(b[1])) * phi(freqHz);
    },
    noiseSpecific(freqHz: number, mode: number): number {
      return Math.exp(c[mode][0] - NOISE_OFFSET) * Math.pow(freqHz, -cExp) * phi(freqHz);
    },
  };
}

/**
 * S(f)[i][j] = sum_r T[i][r] Gu(f, r) conj(T[j][r]) + Gn(f) + (i == j ? Gs(f, i) : 0)
 * (spm_csd_mtf.m:107, :129, :137). T is [F, M, U]; the result is [F, M, M], Hermitian by construction.
 */
export function csdFromTransfer(transfer: CTensor, freqs: ArrayLike<number>, spectra: SpectralModel): Csd {
  if (transfer.shape.length !== 3) throw new RangeError(`csdFromTransfer: transfer must be [F, M, U], got [${transfer.shape.join(", ")}]`);
  const [F, M, U] = transfer.shape;
  if (freqs.length !== F) throw new RangeError(`csdFromTransfer: ${freqs.length} frequencies for a transfer with ${F}`);
  const Tr = transfer.re;
  const Ti = transfer.im;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  const gu = new Float64Array(U);
  for (let f = 0; f < F; f++) {
    const hz = freqs[f];
    for (let r = 0; r < U; r++) gu[r] = spectra.innovation(hz, r);
    const gn = spectra.noiseCommon(hz);
    const o = f * M * U;
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < U; r++) {
          const ar = Tr[o + i * U + r];
          const ai = Ti[o + i * U + r];
          const br = Tr[o + j * U + r];
          const bi = Ti[o + j * U + r];
          // a Gu conj(b)
          sr += gu[r] * (ar * br + ai * bi);
          si += gu[r] * (ai * br - ar * bi);
        }
        sr += gn;
        if (i === j) sr += spectra.noiseSpecific(hz, i);
        re[(f * M + i) * M + j] = sr;
        im[(f * M + i) * M + j] = si;
      }
    }
  }
  return { freqs: Float64Array.from(freqs), data: { shape: [F, M, M], re, im } };
}
