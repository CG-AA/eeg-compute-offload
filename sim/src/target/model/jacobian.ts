// Linearisation J0, B, C of spm_fx_cmc at x = 0, first-order form, SPM state order (plan 4.2, 4.4).
// Ported row by row from spm_fx_cmc.m:170-197.
import type { DcmTable } from "../../contracts";
import { DP, ENDOGENOUS_INPUT_SCALE, II, SP, SS } from "./constants";
import { rates } from "./rates";
import type { SlopeMode } from "./rates";
import type { Lin, Rates } from "./types";

/** Global SPM state index of state k = 0..7 of a region: region + n*k (spm_vec of an n x 8 array). */
export function stateIndex(n: number, region: number, k: number): number {
  return region + n * k;
}

/** Voltage and current state of population (region, kind). */
export const vIdx = (n: number, r: number, kind: number): number => r + n * (2 * kind);
export const iIdx = (n: number, r: number, kind: number): number => r + n * (2 * kind + 1);

/** J0, B, C from precomputed rates. */
export function lineariseRates(table: DcmTable, R: Rates): Lin {
  const n = R.n;
  const N = 8 * n;
  const J = new Float64Array(N * N);
  const B = new Float64Array(N * n);
  const M = table.L.length;
  const C = new Float64Array(M * N);
  const { tau, dS } = R;
  const add = (row: number, col: number, x: number): void => {
    J[row * N + col] += x;
  };
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 4; k++) {
      const v = vIdx(n, t, k);
      const i = iIdx(n, t, k);
      add(v, i, 1); //                                    spm_fx_cmc.m:194-197
      add(i, i, -2 / tau[k]); //                          :172, :178, :184, :190
      add(i, v, -1 / (tau[k] * tau[k]));
    }
    const g = (j: number): number => R.G[t * 10 + j - 1]; // G1..G10, 1-based
    // ss: u = -G1 S(ss) - G3 S(ii) - G2 S(sp) + A{1} S(sp) + U      spm_fx_cmc.m:170-172
    add(iIdx(n, t, SS), vIdx(n, t, SS), (-g(1) * dS) / tau[SS]);
    add(iIdx(n, t, SS), vIdx(n, t, II), (-g(3) * dS) / tau[SS]);
    add(iIdx(n, t, SS), vIdx(n, t, SP), (-g(2) * dS) / tau[SS]);
    // sp: u = G8 S(ss) - G7 S(sp) - A{3} S(dp)                       :176-178
    add(iIdx(n, t, SP), vIdx(n, t, SS), (g(8) * dS) / tau[SP]);
    add(iIdx(n, t, SP), vIdx(n, t, SP), (-g(7) * dS) / tau[SP]);
    // ii: u = G5 S(ss) + G6 S(dp) - G4 S(ii) - A{4} S(dp)            :182-184
    add(iIdx(n, t, II), vIdx(n, t, SS), (g(5) * dS) / tau[II]);
    add(iIdx(n, t, II), vIdx(n, t, DP), (g(6) * dS) / tau[II]);
    add(iIdx(n, t, II), vIdx(n, t, II), (-g(4) * dS) / tau[II]);
    // dp: u = -G10 S(dp) - G9 S(ii) + A{2} S(sp)                     :188-190
    add(iIdx(n, t, DP), vIdx(n, t, DP), (-g(10) * dS) / tau[DP]);
    add(iIdx(n, t, DP), vIdx(n, t, II), (-g(9) * dS) / tau[DP]);
  }
  // Extrinsic terms.
  for (let t = 0; t < n; t++) {
    for (let s = 0; s < n; s++) {
      const e = t * n + s;
      if (R.Aeff[0][e] !== 0) add(iIdx(n, t, SS), vIdx(n, s, SP), (R.Aeff[0][e] * dS) / tau[SS]); //  :170 A{1} sp -> ss
      if (R.Aeff[1][e] !== 0) add(iIdx(n, t, DP), vIdx(n, s, SP), (R.Aeff[1][e] * dS) / tau[DP]); //  :188 A{2} sp -> dp
      if (R.Aeff[2][e] !== 0) add(iIdx(n, t, SP), vIdx(n, s, DP), (-R.Aeff[2][e] * dS) / tau[SP]); // :176 A{3} dp -> sp
      if (R.Aeff[3][e] !== 0) add(iIdx(n, t, II), vIdx(n, s, DP), (-R.Aeff[3][e] * dS) / tau[II]); // :182 A{4} dp -> ii
    }
  }
  // Input: U = 512 u enters the ss current equation divided by tau_ss.  spm_fx_cmc.m:101, :170-172
  for (let t = 0; t < n; t++) B[iIdx(n, t, SS) * n + t] = ENDOGENOUS_INPUT_SCALE / tau[SS];
  // Output: C = kron(J, L), C[m][r + n j] = L[m][r] J[r][j].  spm_lx_erp.m:33, spm_gx_erp.m:28
  for (let m = 0; m < M; m++) {
    for (let r = 0; r < n; r++) {
      const l = table.L[m][r];
      for (let j = 0; j < 8; j++) C[m * N + stateIndex(n, r, j)] = l * table.J[r][j];
    }
  }
  return { n: N, inputs: n, outputs: M, J, B, C };
}

export function linearise(table: DcmTable, opts?: { slope?: SlopeMode }): Lin {
  return lineariseRates(table, rates(table, opts));
}
