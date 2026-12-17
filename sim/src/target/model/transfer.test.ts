// Transfer routes: elementwise vs direct state-space solve; SPM split route vs SPM's literal eigen route.
import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import type { CTensor } from "../../contracts";
import { contractDelayMatrix, spmDelayMatrix } from "./delayMatrix";
import { linearise } from "./jacobian";
import { spmDelay } from "./spmDelay";
import { defaultTable } from "./table";
import { transferEigRaw, transferElementwise, transferSpm } from "./transfer";
import type { Lin } from "./types";

function rel(a: CTensor, b: CTensor): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    num += (a.re[i] - b.re[i]) ** 2 + (a.im[i] - b.im[i]) ** 2;
    den += b.re[i] ** 2 + b.im[i] ** 2;
  }
  return Math.sqrt(num / den);
}

/** Test-local Gaussian elimination with partial pivoting, complex. */
function csolve(ar0: Float64Array, ai0: Float64Array, n: number, br0: Float64Array, bi0: Float64Array, m: number): { re: Float64Array; im: Float64Array } {
  const ar = ar0.slice();
  const ai = ai0.slice();
  const xr = br0.slice();
  const xi = bi0.slice();
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.hypot(ar[i * n + k], ai[i * n + k]) > Math.hypot(ar[p * n + k], ai[p * n + k])) p = i;
    for (let j = 0; j < n; j++) {
      [ar[k * n + j], ar[p * n + j]] = [ar[p * n + j], ar[k * n + j]];
      [ai[k * n + j], ai[p * n + j]] = [ai[p * n + j], ai[k * n + j]];
    }
    for (let j = 0; j < m; j++) {
      [xr[k * m + j], xr[p * m + j]] = [xr[p * m + j], xr[k * m + j]];
      [xi[k * m + j], xi[p * m + j]] = [xi[p * m + j], xi[k * m + j]];
    }
    const pr = ar[k * n + k];
    const pi = ai[k * n + k];
    const pd = pr * pr + pi * pi;
    for (let i = k + 1; i < n; i++) {
      const fr = (ar[i * n + k] * pr + ai[i * n + k] * pi) / pd;
      const fi = (ai[i * n + k] * pr - ar[i * n + k] * pi) / pd;
      for (let j = k; j < n; j++) {
        ar[i * n + j] -= fr * ar[k * n + j] - fi * ai[k * n + j];
        ai[i * n + j] -= fr * ai[k * n + j] + fi * ar[k * n + j];
      }
      for (let j = 0; j < m; j++) {
        xr[i * m + j] -= fr * xr[k * m + j] - fi * xi[k * m + j];
        xi[i * m + j] -= fr * xi[k * m + j] + fi * xr[k * m + j];
      }
    }
  }
  for (let k = n - 1; k >= 0; k--) {
    const pr = ar[k * n + k];
    const pi = ai[k * n + k];
    const pd = pr * pr + pi * pi;
    for (let j = 0; j < m; j++) {
      let sr = xr[k * m + j];
      let si = xi[k * m + j];
      for (let l = k + 1; l < n; l++) {
        sr -= ar[k * n + l] * xr[l * m + j] - ai[k * n + l] * xi[l * m + j];
        si -= ar[k * n + l] * xi[l * m + j] + ai[k * n + l] * xr[l * m + j];
      }
      xr[k * m + j] = (sr * pr + si * pi) / pd;
      xi[k * m + j] = (si * pr - sr * pi) / pd;
    }
  }
  return { re: xr, im: xi };
}

/** C (sI - A)^-1 B by the test-local solver. */
function direct(lin: Lin, A: Float64Array, B: Float64Array, freqs: readonly number[]): CTensor {
  const { n, inputs: U, outputs: M, C } = lin;
  const F = freqs.length;
  const re = new Float64Array(F * M * U);
  const im = new Float64Array(F * M * U);
  freqs.forEach((f, k) => {
    const Mr = A.map((x) => -x);
    const Mi = new Float64Array(n * n);
    for (let i = 0; i < n; i++) Mi[i * n + i] = 2 * Math.PI * f;
    const X = csolve(Mr, Mi, n, B, new Float64Array(n * U), U);
    for (let m = 0; m < M; m++) {
      for (let u = 0; u < U; u++) {
        for (let q = 0; q < n; q++) {
          re[(k * M + m) * U + u] += C[m * n + q] * X.re[q * U + u];
          im[(k * M + m) * U + u] += C[m * n + q] * X.im[q * U + u];
        }
      }
    }
  });
  return { shape: [F, M, U], re, im };
}

describe("transfer", () => {
  it("elementwise route with kernel none equals C (sI - J0)^-1 B", () => {
    const t = defaultTable({ regions: 3, preset: "chain" });
    const lin = linearise(t);
    const T = transferElementwise(lin, contractDelayMatrix(t), "none", PAPER_FREQS_HZ);
    expect(rel(T, direct(lin, lin.J, lin.B, PAPER_FREQS_HZ))).toBeLessThanOrEqual(1e-12);
  });

  it("lag differs from none by about 0.196 and from pure by about 0.021 on the default table", () => {
    const t = defaultTable();
    const lin = linearise(t);
    const D = contractDelayMatrix(t);
    const none = transferElementwise(lin, D, "none", PAPER_FREQS_HZ);
    const lag = transferElementwise(lin, D, "lag", PAPER_FREQS_HZ);
    const pure = transferElementwise(lin, D, "pure", PAPER_FREQS_HZ);
    expect(Math.abs(rel(lag, none) - 0.19601)).toBeLessThan(1e-4);
    expect(Math.abs(rel(lag, pure) - 0.021014)).toBeLessThan(1e-5);
  });

  it("SPM split route equals SPM's literal eigen route to 1e-7 on the default table, on both conditioning branches", () => {
    const t = defaultTable();
    const lin = linearise(t);
    const { Jd, Bd } = spmDelay(lin, spmDelayMatrix(t, lin.J));
    const a = transferSpm(lin, Jd, Bd, PAPER_FREQS_HZ);
    const b = transferEigRaw(lin, Jd, Bd, PAPER_FREQS_HZ);
    expect(rel(a, b)).toBeLessThanOrEqual(1e-7);
    const low = [0.25, 0.5, 1];
    expect(rel(transferSpm(lin, Jd, Bd, low), transferEigRaw(lin, Jd, Bd, low))).toBeLessThanOrEqual(1e-7);
    // For a stable table the conditioning is invisible: the split route equals the plain direct solve.
    expect(rel(a, direct(lin, Jd, Bd, PAPER_FREQS_HZ))).toBeLessThanOrEqual(1e-12);
  });

  it("SPM conditioning matters for a table unstable under spm (S = 1.6) and the two routes still agree", () => {
    const t = { ...defaultTable(), S: 1.6 };
    const lin = linearise(t);
    const { Jd, Bd, info } = spmDelay(lin, spmDelayMatrix(t, lin.J));
    expect(info.converged).toBe(true);
    const freqs = [4, 7.5, 10, 13, 18, 22, 30, 38.5, 45];
    const a = transferSpm(lin, Jd, Bd, freqs);
    expect(rel(a, transferEigRaw(lin, Jd, Bd, freqs))).toBeLessThanOrEqual(1e-7);
    expect(rel(a, direct(lin, Jd, Bd, freqs))).toBeGreaterThan(1e-3);
  });

  it("rejects frequencies that are not finite and positive", () => {
    const lin = linearise(defaultTable());
    for (const f of [0, -1, Number.NaN, Infinity]) {
      expect(() => transferElementwise(lin, null, "none", [10, f])).toThrow(expect.objectContaining({ name: "TargetError", code: "bad-frequency" }));
    }
  });
});
