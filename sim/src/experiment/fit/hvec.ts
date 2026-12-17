// Hermitian CSD as a real vector (docs/plans/experiment.md, section 4.5).
import type { CTensor } from "../../contracts";

/** F * M * M: the length of hvec for an [F, M, M] tensor. */
export function hvecLength(F: number, M: number): number {
  return F * M * M;
}

/**
 * For each frequency: the M real diagonal entries Re S_ii (i ascending), then for each pair i < j
 * (i ascending, then j ascending) sqrt(2) Re S_ij and sqrt(2) Im S_ij. Only the upper triangle is read.
 * For a Hermitian S the squared 2-norm equals the squared Frobenius norm over all entries.
 */
export function hvec(data: CTensor): Float64Array {
  const shape = data.shape;
  if (shape.length !== 3 || shape[1] !== shape[2]) {
    throw new Error(`experiment.hvec: expected shape [F, M, M], got [${shape.join(", ")}]`);
  }
  const F = shape[0];
  const M = shape[1];
  const MM = M * M;
  if (data.re.length !== F * MM || data.im.length !== F * MM) {
    throw new Error(`experiment.hvec: data length ${data.re.length} does not match shape [${shape.join(", ")}]`);
  }
  const out = new Float64Array(hvecLength(F, M));
  let q = 0;
  for (let f = 0; f < F; f++) {
    const base = f * MM;
    for (let i = 0; i < M; i++) out[q++] = data.re[base + i * M + i];
    for (let i = 0; i < M; i++) {
      for (let j = i + 1; j < M; j++) {
        out[q++] = Math.SQRT2 * data.re[base + i * M + j];
        out[q++] = Math.SQRT2 * data.im[base + i * M + j];
      }
    }
  }
  return out;
}
