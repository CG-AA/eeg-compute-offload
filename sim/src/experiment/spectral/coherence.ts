// Magnitude-squared coherence. See docs/plans/experiment.md, section 3.2 and scenario E5.
import type { Csd } from "../../contracts";
import { fail } from "./check";

function dims(fn: string, csd: Csd): [number, number] {
  const s = csd?.data?.shape;
  if (!s || s.length !== 3 || s[1] !== s[2]) fail(fn, `csd must have shape [F, M, M], got [${s ? s.join(", ") : ""}]`);
  return [s[0], s[1]];
}

/** [F * M * M] row-major, |S_ij|^2 / (S_ii S_jj); diagonal 1; 0 where an auto-spectrum is not positive. */
export function coherence(csd: Csd): Float64Array {
  const [F, M] = dims("coherence", csd);
  const { re, im } = csd.data;
  const MM = M * M;
  const out = new Float64Array(F * MM);
  for (let k = 0; k < F; k++) {
    const b = k * MM;
    for (let i = 0; i < M; i++)
      for (let j = 0; j < M; j++) {
        if (i === j) {
          out[b + i * M + j] = 1;
          continue;
        }
        const den = re[b + i * M + i] * re[b + j * M + j];
        const r = re[b + i * M + j];
        const q = im[b + i * M + j];
        out[b + i * M + j] = den > 0 ? (r * r + q * q) / den : 0;
      }
  }
  return out;
}

/** Largest off-diagonal coherence over all frequencies and pairs; 0 for one channel. */
export function maxOffDiagonalCoherence(csd: Csd): number {
  const [F, M] = dims("maxOffDiagonalCoherence", csd);
  const c = coherence(csd);
  let best = 0;
  for (let k = 0; k < F; k++) for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) if (i !== j) best = Math.max(best, c[k * M * M + i * M + j]);
  return best;
}
