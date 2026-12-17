// J0 and B against a finite-difference Jacobian of a direct transcription of spm_fx_cmc.m:46-197.
import { describe, expect, it } from "vitest";
import type { DcmTable } from "../../contracts";
import { linearise, stateIndex } from "./jacobian";
import { defaultTable } from "./table";
import { withKnobs, knobValues } from "./knobs";

/** spm_fx_cmc(x, u, P) with M.u present (endogenous input). x in spm_vec order: x[r + n j], j = 0..7. */
function fxCmc(x: Float64Array, u: Float64Array, P: DcmTable): Float64Array {
  const n = P.regions.length;
  const E = [1, 1 / 2, 1, 1 / 2].map((e) => e * 200); //                       :46
  const G0 = [4, 4, 8, 4, 4, 2, 4, 4, 2, 1].map((g) => g * 200); //            :47
  const T0 = [2, 2, 16, 28]; //                                                :48
  // A{i} = exp(P.A{i}) E(i), entries outside the mask at -32 as SPM keeps them (spm_cmc_priors.m:80)  :68-71
  const A = [0, 1, 2, 3].map((c) => {
    const mask = c < 2 ? P.mask.forward : P.mask.backward;
    return P.A[c].map((row, t) => row.map((v, s) => Math.exp(mask[t][s] ? v : -32) * E[c]));
  });
  for (let i = 0; i < 4; i++) {
    //                                                                         :78-81
    const L = A[i].map((row, t) => row.map((v, s) => (v > Math.exp(-8) && A[i][s][t] > Math.exp(-8) ? 1 : 0)));
    A[i] = A[i].map((row, t) => row.map((v, s) => v / (1 + 4 * L[t][s])));
  }
  const R = (2 / 3) * Math.exp(P.S); //                                         :89-91
  const S = (k: number, r: number): number => 1 / (1 + Math.exp(-R * x[r + n * k])) - 1 / (1 + Math.exp(0)); // :92-93, k 0-based column
  const U = Array.from(u, (v) => v * 512); //                                   :101
  const T = Array.from({ length: n }, () => T0.map((t, i) => (t / 1000) * Math.exp(P.T[i]))); // :113, :147-149
  const jj = [7, 2, 3, 4, 1, 5, 6, 8, 9, 10]; //                               :150
  const G = Array.from({ length: n }, (_, r) => {
    const g = [...G0];
    for (let i = 0; i < 4; i++) g[jj[i] - 1] *= Math.exp(P.G[r][i]);
    return g;
  });
  const f = new Float64Array(8 * n);
  const X = (k: number, r: number): number => x[r + n * k];
  const mv = (M: number[][], k: number, t: number): number => {
    let s = 0;
    for (let q = 0; q < n; q++) s += M[t][q] * S(k, q);
    return s;
  };
  for (let r = 0; r < n; r++) {
    const g = (k: number): number => G[r][k - 1];
    let v = mv(A[0], 2, r) + U[r]; //                                           :170
    v = -g(1) * S(0, r) - g(3) * S(4, r) - g(2) * S(2, r) + v; //               :171
    f[r + n * 1] = (v - 2 * X(1, r) - X(0, r) / T[r][0]) / T[r][0]; //           :172
    v = -mv(A[2], 6, r); //                                                     :176
    v = g(8) * S(0, r) - g(7) * S(2, r) + v; //                                  :177
    f[r + n * 3] = (v - 2 * X(3, r) - X(2, r) / T[r][1]) / T[r][1]; //           :178
    v = -mv(A[3], 6, r); //                                                     :182
    v = g(5) * S(0, r) + g(6) * S(6, r) - g(4) * S(4, r) + v; //                 :183
    f[r + n * 5] = (v - 2 * X(5, r) - X(4, r) / T[r][2]) / T[r][2]; //           :184
    v = mv(A[1], 2, r); //                                                      :188
    v = -g(10) * S(6, r) - g(9) * S(4, r) + v; //                                :189
    f[r + n * 7] = (v - 2 * X(7, r) - X(6, r) / T[r][3]) / T[r][3]; //           :190
    f[r + n * 0] = X(1, r); //                                                  :194-197
    f[r + n * 2] = X(3, r);
    f[r + n * 4] = X(5, r);
    f[r + n * 6] = X(7, r);
  }
  return f;
}

function relFro(a: Float64Array, b: Float64Array): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.length; i++) {
    num += (a[i] - b[i]) ** 2;
    den += b[i] ** 2;
  }
  return Math.sqrt(num / den);
}

function fdJacobian(P: DcmTable, h = 1e-6): { J: Float64Array; B: Float64Array } {
  const n = P.regions.length;
  const N = 8 * n;
  const J = new Float64Array(N * N);
  const B = new Float64Array(N * n);
  const u0 = new Float64Array(n);
  for (let j = 0; j < N; j++) {
    const xp = new Float64Array(N);
    const xm = new Float64Array(N);
    xp[j] = h;
    xm[j] = -h;
    const fp = fxCmc(xp, u0, P);
    const fm = fxCmc(xm, u0, P);
    for (let i = 0; i < N; i++) J[i * N + j] = (fp[i] - fm[i]) / (2 * h);
  }
  for (let r = 0; r < n; r++) {
    const up = new Float64Array(n);
    const um = new Float64Array(n);
    up[r] = h;
    um[r] = -h;
    const fp = fxCmc(new Float64Array(N), up, P);
    const fm = fxCmc(new Float64Array(N), um, P);
    for (let i = 0; i < N; i++) B[i * n + r] = (fp[i] - fm[i]) / (2 * h);
  }
  return { J, B };
}

/** A table away from the prior: every free parameter moved, 3 regions, full mask (lateral reduction on). */
function busyTable(): DcmTable {
  const t = defaultTable({ regions: 3, preset: "full" });
  const v = knobValues(t).map((_, i) => 0.3 * Math.sin(1.7 * i + 0.4));
  const u = withKnobs(t, v);
  u.G.forEach((row, r) => row.forEach((_, i) => (row[i] = 0.2 * Math.cos(r + 2 * i))));
  u.T.forEach((_, i) => (u.T[i] = 0.1 * (i - 1.5)));
  return { ...u, S: 0.15, D: u.D.map((row, i) => row.map((_, j) => 0.1 * (i - j))) };
}

describe("linearise", () => {
  for (const [name, table] of [["default", defaultTable()], ["busy 3-region full", busyTable()]] as const) {
    it(`J0 and B equal a finite-difference Jacobian of spm_fx_cmc (${name})`, () => {
      const lin = linearise(table);
      const fd = fdJacobian(table);
      expect(relFro(lin.J, fd.J)).toBeLessThanOrEqual(1e-6);
      expect(relFro(lin.B, fd.B)).toBeLessThanOrEqual(1e-6);
    });
  }

  it("state index is region + n k and C picks the sp voltage times the lead field", () => {
    expect(stateIndex(4, 2, 3)).toBe(14);
    const t = defaultTable();
    const lin = linearise(t);
    expect(lin.n).toBe(32);
    for (let m = 0; m < 4; m++) {
      for (let q = 0; q < 32; q++) expect(lin.C[m * 32 + q]).toBe(q === stateIndex(4, m, 2) ? 10 : 0);
    }
  });

  it("spm_diff slope is 4.2e-9 relative below the analytic slope", () => {
    const a = linearise(defaultTable());
    const b = linearise(defaultTable(), { slope: "spm_diff" });
    // Entry ss current <- ss voltage: -1/tau^2 - G1 dS/tau; compare the sigmoid part only.
    const i = stateIndex(4, 0, 1) * 32 + stateIndex(4, 0, 0);
    const base = -1 / (0.002 * 0.002);
    const ratio = (b.J[i] - base) / (a.J[i] - base);
    expect(Math.abs(ratio - 1 + 4.2e-9)).toBeLessThan(0.2e-9);
  });
});
