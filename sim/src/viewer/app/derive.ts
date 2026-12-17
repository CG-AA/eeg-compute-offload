// Derived spectra on the page side (docs/plans/viewer.md 4.2). Entry (i, j) at frequency f of a [F, R, C]
// array sits at flat index (f * R + i) * C + j.
import type { CArr } from "../worker/protocol";

export function entrySeries(a: CArr, i: number, j: number): { mag: Float64Array; phaseDeg: Float64Array } {
  const [F, R, C] = a.shape;
  const mag = new Float64Array(F);
  const phaseDeg = new Float64Array(F);
  if (i < 0 || j < 0 || i >= R || j >= C) {
    mag.fill(NaN);
    phaseDeg.fill(NaN);
    return { mag, phaseDeg };
  }
  for (let f = 0; f < F; f++) {
    const k = (f * R + i) * C + j;
    const re = a.re[k];
    const im = a.im[k];
    mag[f] = Math.hypot(re, im);
    let p = (Math.atan2(im, re) * 180) / Math.PI;
    if (p <= -180) p += 360; // wrapped to (-180, 180]
    phaseDeg[f] = p;
  }
  return { mag, phaseDeg };
}

/** |S_ij|^2 / (S_ii S_jj) with the real parts of the diagonal; NaN where the denominator is <= 0. */
export function coherence(csd: CArr, i: number, j: number): Float64Array {
  const [F, M] = csd.shape;
  const out = new Float64Array(F);
  for (let f = 0; f < F; f++) {
    const kij = (f * M + i) * M + j;
    const sii = csd.re[(f * M + i) * M + i];
    const sjj = csd.re[(f * M + j) * M + j];
    const den = sii * sjj;
    out[f] = den > 0 ? (csd.re[kij] ** 2 + csd.im[kij] ** 2) / den : NaN;
  }
  return out;
}
