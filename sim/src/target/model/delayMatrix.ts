// Delay matrices on the entries of J0, size 8n x 8n, seconds (plan D1, 4.6).
import type { DcmTable } from "../../contracts";
import { DELAY_EXTRINSIC, DELAY_INTRINSIC } from "./constants";
import { iIdx, vIdx } from "./jacobian";

/**
 * Contract delay matrix (delay models "lag" and "pure"): non-zero only on entries
 * (current row of population p in region t, voltage column of population q in region s) with (t, p) != (s, q):
 *   t != s: 0.008 exp(D[t][s]) (extrinsic);  t == s, p != q: 0.001 exp(D[t][t]) (intrinsic).
 * A population's own restoring term and self-inhibition, the damping and the voltage-current entries are instant.
 */
export function contractDelayMatrix(table: DcmTable): Float64Array {
  const n = table.regions.length;
  const N = 8 * n;
  const D = new Float64Array(N * N);
  for (let t = 0; t < n; t++) {
    for (let s = 0; s < n; s++) {
      const d = t === s ? DELAY_INTRINSIC * Math.exp(table.D[t][t]) : DELAY_EXTRINSIC * Math.exp(table.D[t][s]);
      for (let p = 0; p < 4; p++) {
        const row = iIdx(n, t, p) * N;
        for (let q = 0; q < 4; q++) {
          if (t === s && p === q) continue;
          D[row + vIdx(n, s, q)] = d;
        }
      }
    }
  }
  return D;
}

/**
 * SPM's delay matrix (spm_dcm_delay.m:68-81, :112-117), global indices a = (t, j), b = (s, j'):
 *   t != s: 0.008 exp(D[t][s])   (kron(ones(8,8), De), De with a zero diagonal)
 *   t == s, j != j': 0.001 exp(D[t][t])   (kron(ones(8,8) - eye(8), Di))
 *   t == s, j == j': 0
 * then 0 wherever J0 == 1 (M.nodelay = 1, spm_dcm_delay.m:115).
 */
export function spmDelayMatrix(table: DcmTable, J0: Float64Array): Float64Array {
  const n = table.regions.length;
  const N = 8 * n;
  const D = new Float64Array(N * N);
  const de = new Float64Array(n * n);
  for (let t = 0; t < n; t++) {
    for (let s = 0; s < n; s++) de[t * n + s] = t === s ? DELAY_INTRINSIC * Math.exp(table.D[t][t]) : DELAY_EXTRINSIC * Math.exp(table.D[t][s]);
  }
  for (let a = 0; a < N; a++) {
    const t = a % n;
    const j = Math.floor(a / n);
    for (let b = 0; b < N; b++) {
      const s = b % n;
      const jp = Math.floor(b / n);
      if (t === s && j === jp) continue;
      if (J0[a * N + b] === 1) continue;
      D[a * N + b] = de[t * n + s];
    }
  }
  return D;
}
