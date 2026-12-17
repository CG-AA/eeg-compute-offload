import { describe, expect, it } from "vitest";
import { fdJacobian, fdJacobianAsync, levenbergMarquardt, levenbergMarquardtAsync } from "./optimize";
import type { LmIteration } from "./optimize";

const rosen = (x: Float64Array): Float64Array => Float64Array.of(10 * (x[1] - x[0] * x[0]), 1 - x[0]);
const rosenJ = (x: Float64Array): Float64Array => Float64Array.of(-20 * x[0], 10, -1, 0);
const maxAbs = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

describe("levenbergMarquardt", () => {
  it("Rosenbrock with analytic and finite-difference Jacobians", () => {
    const an = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ });
    expect(an.converged).toBe(true);
    expect(maxAbs(an.x, [1, 1])).toBeLessThanOrEqual(1e-7);
    expect(an.iterations).toBeLessThanOrEqual(60);
    expect(an.jacobianEvaluations).toBeGreaterThan(0);
    const fd = levenbergMarquardt(rosen, [-1.2, 1]);
    expect(fd.converged).toBe(true);
    expect(maxAbs(fd.x, [1, 1])).toBeLessThanOrEqual(1e-7);
    expect(fd.iterations).toBeLessThanOrEqual(60);
    expect(fd.jacobianEvaluations).toBe(0);
  });

  it("linear problem: converges in a few iterations to the normal-equation solution", () => {
    // r = A x - b with A = [[1,0],[0,2],[1,1]], b = [1, 2, 3]; A^T A = [[2,1],[1,5]], A^T b = [4, 7]
    const r = (x: Float64Array) => Float64Array.of(x[0] - 1, 2 * x[1] - 2, x[0] + x[1] - 3);
    const j = () => Float64Array.of(1, 0, 0, 2, 1, 1);
    const res = levenbergMarquardt(r, [0, 0], { jacobian: j });
    const want = [(4 * 5 - 7) / 9, (2 * 7 - 4) / 9];
    // The default stopping rules (gradient 1e-10 of the first, step 1e-10 relative) leave about 3e-11 here.
    expect(maxAbs(res.x, want)).toBeLessThanOrEqual(1e-10);
    expect(res.iterations).toBeLessThanOrEqual(10);
    expect(res.converged).toBe(true);
    const tight = levenbergMarquardt(r, [0, 0], { jacobian: j, tolGrad: 1e-15, tolCost: 0, tolX: 1e-15 });
    expect(maxAbs(tight.x, want)).toBeLessThanOrEqual(1e-13);
  });

  it("upper bound is respected and active at the solution", () => {
    const res = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ, upper: [0.8, Infinity] });
    expect(maxAbs(res.x, [0.8, 0.64])).toBeLessThanOrEqual(1e-8);
    expect(res.x[0]).toBe(0.8);
    expect(Math.abs(res.cost - 0.02)).toBeLessThanOrEqual(1e-10);
    for (const rec of res.trace) expect(rec.x[0]).toBeLessThanOrEqual(0.8);
    // x0 outside the box is clipped first
    const clipped = levenbergMarquardt(rosen, [5, 1], { jacobian: rosenJ, upper: [0.8, Infinity] });
    expect(clipped.x[0]).toBe(0.8);
  });

  it("finite differences step inward at an upper bound", () => {
    const seen: number[] = [];
    const r = (x: Float64Array) => {
      seen.push(x[0]);
      return Float64Array.of(x[0] - 2);
    };
    levenbergMarquardt(r, [1], { upper: [1] });
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
  });

  it("maxIterations: 5 stops early", () => {
    const res = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ, maxIterations: 5 });
    expect(res.iterations).toBe(5);
    expect(res.reason).toBe("maxIterations");
    expect(res.converged).toBe(false);
  });

  it("bookkeeping: evaluations, trace, onIteration", () => {
    let calls = 0;
    const r = (x: Float64Array) => {
      calls += 1;
      return rosen(x);
    };
    const seen: LmIteration[] = [];
    const res = levenbergMarquardt(r, [-1.2, 1], { onIteration: (it) => seen.push(it) });
    expect(res.evaluations).toBe(calls);
    expect(seen).toEqual(res.trace);
    let prev = 0.5 * (4.4 ** 2 + 2.2 ** 2);
    for (const rec of res.trace) {
      if (rec.accepted) {
        expect(rec.cost).toBeLessThan(prev);
        prev = rec.cost;
      } else expect(Math.abs(rec.cost - prev)).toBeLessThanOrEqual(1e-14 * prev);
    }
    expect(res.trace.filter((t) => !t.accepted).length).toBeGreaterThanOrEqual(0);
  });

  it("starting at the optimum stops at once; non-finite x0 residual throws", () => {
    const res = levenbergMarquardt(rosen, [1, 1], { jacobian: rosenJ });
    expect(res.iterations).toBe(0);
    expect(res.reason).toBe("gradient");
    expect(() => levenbergMarquardt(() => Float64Array.of(NaN), [0])).toThrow(/^foundation\.levenbergMarquardt: /);
    expect(() => levenbergMarquardt(rosen, [0, 0], { lower: [1, 1], upper: [0, 0] })).toThrow(/^foundation\.levenbergMarquardt: /);
    expect(() => levenbergMarquardt(rosen, [0, 0], { lower: [1] })).toThrow(/^foundation\.levenbergMarquardt: /);
  });

  it("a rejected step with a NaN residual is recovered from", () => {
    const r = (x: Float64Array) => Float64Array.of(Math.sqrt(x[0]) - 2, x[1] - 1);
    const res = levenbergMarquardt(r, [0.05, 5]);
    expect(maxAbs(res.x, [4, 1])).toBeLessThanOrEqual(1e-6);
    expect(res.converged).toBe(true);
  });

  it("maxStep caps every step", () => {
    const res = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ, maxStep: 0.05 });
    let prev: ArrayLike<number> = [-1.2, 1];
    for (const rec of res.trace) {
      expect(maxAbs(rec.x, prev)).toBeLessThanOrEqual(0.05 + 1e-12);
      prev = rec.x;
    }
  });

  it("the user cannot corrupt the optimiser by writing into the vectors it is handed", () => {
    const clean = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ });
    const dirty = levenbergMarquardt(
      (x) => {
        const out = rosen(x);
        x.fill(99);
        return out;
      },
      [-1.2, 1],
      {
        jacobian: (x, r) => {
          const out = rosenJ(x);
          x.fill(-7);
          r.fill(3);
          return out;
        },
      },
    );
    expect(Array.from(dirty.x)).toEqual(Array.from(clean.x));
  });

  it("sync and async drivers give identical results", async () => {
    const s = levenbergMarquardt(rosen, [-1.2, 1]);
    const a = await levenbergMarquardtAsync(async (x) => {
      await Promise.resolve();
      return rosen(x);
    }, [-1.2, 1]);
    expect(Array.from(a.x)).toEqual(Array.from(s.x));
    expect(a.cost).toBe(s.cost);
    expect(a.iterations).toBe(s.iterations);
    expect(a.evaluations).toBe(s.evaluations);
    expect(a.trace).toEqual(s.trace);
    await expect(levenbergMarquardtAsync(async () => Float64Array.of(Infinity), [1])).rejects.toThrow(/^foundation\.levenbergMarquardtAsync: /);
  });
});

describe("fdJacobian", () => {
  const f = (x: Float64Array) => Float64Array.of(x[0] * x[1], Math.sin(x[0]), x[1] ** 3);
  const exact = (x: Float64Array) => Float64Array.of(x[1], x[0], Math.cos(x[0]), 0, 0, 3 * x[1] ** 2);
  const x = Float64Array.of(0.7, -1.3);

  it("forward and central differences, layout and call counts", async () => {
    let calls = 0;
    const g = (v: Float64Array) => {
      calls += 1;
      return f(v);
    };
    const fwd = fdJacobian(g, x);
    expect(calls).toBe(3);
    expect(maxAbs(fwd, exact(x))).toBeLessThanOrEqual(1e-5);
    calls = 0;
    const cen = fdJacobian(g, x, { central: true });
    expect(calls).toBe(4);
    expect(maxAbs(cen, exact(x))).toBeLessThanOrEqual(1e-8);
    calls = 0;
    const withF0 = fdJacobian(g, x, { f0: f(x) });
    expect(calls).toBe(2);
    expect(Array.from(withF0)).toEqual(Array.from(fwd));
    expect(Array.from(await fdJacobianAsync(async (v) => f(v), x, { central: true }))).toEqual(Array.from(cen));
    expect(() => fdJacobian(f, x, { step: 0 })).toThrow(/^foundation\.fdJacobian: /);
  });
});
