// Port of spm_dcm_delay: first-order operator, iteration counts, divergence, cache.
import { describe, expect, it } from "vitest";
import { spmDelayMatrix } from "./delayMatrix";
import { linearise } from "./jacobian";
import { knobValues, withKnobs } from "./knobs";
import { spmDelay, spmDelayCached } from "./spmDelay";
import { defaultTable } from "./table";

describe("spmDelay", () => {
  it("order 0 is the first-order operator (I + D o J)^-1 applied to J and B", () => {
    const t = defaultTable({ regions: 3, preset: "hub" });
    const lin = linearise(t);
    const D = spmDelayMatrix(t, lin.J);
    const { Jd, Bd } = spmDelay(lin, D, 0);
    const n = lin.n;
    const U = lin.inputs;
    // (I + D o J) Jd = J and (I + D o J) Bd = B.
    let errJ = 0;
    let errB = 0;
    let normJ = 0;
    let normB = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        let s = Jd[i * n + j];
        for (let k = 0; k < n; k++) s += D[i * n + k] * lin.J[i * n + k] * Jd[k * n + j];
        errJ += (s - lin.J[i * n + j]) ** 2;
        normJ += lin.J[i * n + j] ** 2;
      }
      for (let u = 0; u < U; u++) {
        let s = Bd[i * U + u];
        for (let k = 0; k < n; k++) s += D[i * n + k] * lin.J[i * n + k] * Bd[k * U + u];
        errB += (s - lin.B[i * U + u]) ** 2;
        normB += lin.B[i * U + u] ** 2;
      }
    }
    expect(Math.sqrt(errJ / normJ)).toBeLessThanOrEqual(1e-12);
    expect(Math.sqrt(errB / normB)).toBeLessThanOrEqual(1e-12);
  });

  it("default table: 60 outer iterations, at most 22 series terms, converged (plan section 1)", () => {
    const t = defaultTable();
    const lin = linearise(t);
    const { info } = spmDelay(lin, spmDelayMatrix(t, lin.J));
    expect(info.outerIterations).toBe(60);
    expect(info.innerMax).toBe(22);
    expect(info.converged).toBe(true);
    expect(info.finite).toBe(true);
    expect(info.tol).toBeGreaterThan(0);
  });

  it("all knobs at +1.5 does not converge (plan D12)", () => {
    const t0 = defaultTable();
    const t = withKnobs(t0, knobValues(t0).map(() => 1.5));
    const lin = linearise(t);
    const { info } = spmDelay(lin, spmDelayMatrix(t, lin.J));
    expect(info.converged).toBe(false);
    expect(info.outerIterations).toBe(256);
  });

  it("the delay matrix keeps zeros where J0 is 1 and on each state's own entry", () => {
    const t = defaultTable();
    const lin = linearise(t);
    const D = spmDelayMatrix(t, lin.J);
    const n = lin.n;
    for (let i = 0; i < n; i++) {
      expect(D[i * n + i]).toBe(0);
      for (let j = 0; j < n; j++) if (lin.J[i * n + j] === 1) expect(D[i * n + j]).toBe(0);
    }
    // Same region, different state: 1 ms; different regions: 8 ms.
    expect(D[1 * n + 1 + 4 * 2]).toBeCloseTo(0.001, 15);
    expect(D[1 * n + 0]).toBeCloseTo(0.008, 15);
  });

  it("the cache returns the same result for equal inputs and a new one for different inputs", () => {
    const t = defaultTable();
    const lin = linearise(t);
    const D = spmDelayMatrix(t, lin.J);
    const a = spmDelayCached(lin, D);
    const b = spmDelayCached(linearise(t), spmDelayMatrix(t, lin.J));
    expect(b).toBe(a);
    const t2 = withKnobs(t, knobValues(t).map((_, i) => (i === 5 ? 0.338 : 0)));
    const lin2 = linearise(t2);
    expect(spmDelayCached(lin2, spmDelayMatrix(t2, lin2.J))).not.toBe(a);
  });
});
