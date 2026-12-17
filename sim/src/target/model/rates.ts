// Effective parameters of a table, after all log-scalings (plan 4.3).
import type { DcmTable } from "../../contracts";
import {
  DELAY_EXTRINSIC,
  DELAY_INTRINSIC,
  E_EXTRINSIC,
  G_FREE_COLUMNS,
  G_INTRINSIC,
  LATERAL_THRESHOLD,
  SIGMOID_R0,
  SPM_DIFF_DX,
  TAU0,
} from "./constants";
import { classMask } from "./knobs";
import type { Rates } from "./types";

export type SlopeMode = "analytic" | "spm_diff";

/** Slope of the sigmoid S(x) = 1/(1 + exp(-R x)) - 1/2 at x = 0, R = 2/3 exp(P.S) (spm_fx_cmc.m:89-93). */
export function sigmoidSlope(S: number, mode: SlopeMode = "analytic"): number {
  const R = SIGMOID_R0 * Math.exp(S);
  if (mode === "analytic") return R / 4;
  // spm_diff: forward difference with step exp(-8) (spm_diff.m:39, :171).
  const dx = SPM_DIFF_DX;
  return (1 / (1 + Math.exp(-R * dx)) - 0.5) / dx;
}

export function rates(table: DcmTable, opts?: { slope?: SlopeMode }): Rates {
  const n = table.regions.length;
  // tau[k] = tau0[k] exp(T[k])                                spm_fx_cmc.m:147-149
  const tau = new Float64Array(4);
  for (let k = 0; k < 4; k++) tau[k] = TAU0[k] * Math.exp(table.T[k]);
  // G[r][j] = G0[j]; G[r][col[i]] *= exp(P.G[r][i]), col = [G7 G2 G3 G4]   spm_fx_cmc.m:150-153
  const G = new Float64Array(n * 10);
  for (let r = 0; r < n; r++) {
    for (let j = 0; j < 10; j++) G[r * 10 + j] = G_INTRINSIC[j];
    for (let i = 0; i < 4; i++) G[r * 10 + G_FREE_COLUMNS[i]] *= Math.exp(table.G[r][i]);
  }
  // a_c = exp(A_c) E_c in the mask, 0 outside (plan D9)    spm_fx_cmc.m:68-71
  const raw: Float64Array[] = [];
  for (let c = 0; c < 4; c++) {
    const mask = classMask(table, c);
    const a = new Float64Array(n * n);
    for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) if (mask[t][s]) a[t * n + s] = Math.exp(table.A[c][t][s]) * E_EXTRINSIC[c];
    raw.push(a);
  }
  // lateral reduction: both directions above exp(-8) are divided by 1 + 4   spm_fx_cmc.m:78-81
  const Aeff: Float64Array[] = [];
  const lateral: Float64Array[] = [];
  for (let c = 0; c < 4; c++) {
    const a = raw[c];
    const out = new Float64Array(n * n);
    const lat = new Float64Array(n * n);
    for (let t = 0; t < n; t++) {
      for (let s = 0; s < n; s++) {
        const L = a[t * n + s] > LATERAL_THRESHOLD && a[s * n + t] > LATERAL_THRESHOLD ? 1 : 0;
        lat[t * n + s] = 1 + 4 * L;
        out[t * n + s] = a[t * n + s] / (1 + 4 * L);
      }
    }
    Aeff.push(out);
    lateral.push(lat);
  }
  // delays: 1 ms exp(D[r][r]) intrinsic, 8 ms exp(D[t][s]) extrinsic   spm_dcm_delay.m:68-72
  const delayIntrinsic = new Float64Array(n);
  const delayExtrinsic = new Float64Array(n * n);
  for (let t = 0; t < n; t++) {
    delayIntrinsic[t] = DELAY_INTRINSIC * Math.exp(table.D[t][t]);
    for (let s = 0; s < n; s++) if (s !== t) delayExtrinsic[t * n + s] = DELAY_EXTRINSIC * Math.exp(table.D[t][s]);
  }
  return { n, tau, G, Aeff, lateral, dS: sigmoidSlope(table.S, opts?.slope), delayIntrinsic, delayExtrinsic };
}
