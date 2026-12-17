// F-19 optimiser convergence, F-20 optimiser bookkeeping, F-21 finite-difference Jacobian (plan 6.3, algorithm 4.12).
import { describe, expect, it } from "vitest";
import { fdJacobian, fdJacobianAsync, levenbergMarquardt, levenbergMarquardtAsync } from "../../../src/foundation";
import type { LmIteration, LmOptions, LmResult } from "../../../src/foundation";
import { errorOf, maxAbsDiff, optimizeFixture, relArr } from "./helpers";

// ───────────────────────────── problems ─────────────────────────────

const rosen = (x: Float64Array): Float64Array => Float64Array.of(10 * (x[1] - x[0] * x[0]), 1 - x[0]);
const rosenJ = (x: Float64Array): Float64Array => Float64Array.of(-20 * x[0], 10, -1, 0);

function expProblem(t: ArrayLike<number>, y: ArrayLike<number>) {
  const m = t.length;
  const residual = (p: Float64Array): Float64Array => {
    const r = new Float64Array(m);
    for (let i = 0; i < m; i++) r[i] = p[0] * Math.exp(-p[1] * t[i]) + p[2] - y[i];
    return r;
  };
  const jacobian = (p: Float64Array): Float64Array => {
    const jac = new Float64Array(m * 3);
    for (let i = 0; i < m; i++) {
      const e = Math.exp(-p[1] * t[i]);
      jac[i * 3] = e;
      jac[i * 3 + 1] = -p[0] * t[i] * e;
      jac[i * 3 + 2] = 1;
    }
    return jac;
  };
  return { residual, jacobian };
}

const SQ5 = Math.sqrt(5);
const SQ10 = Math.sqrt(10);
const powell = (x: Float64Array): Float64Array =>
  Float64Array.of(x[0] + 10 * x[1], SQ5 * (x[2] - x[3]), (x[1] - 2 * x[2]) ** 2, SQ10 * (x[0] - x[3]) ** 2);
const powellJ = (x: Float64Array): Float64Array => {
  const u = x[1] - 2 * x[2];
  const v = x[0] - x[3];
  return Float64Array.of(1, 10, 0, 0, 0, 0, SQ5, -SQ5, 0, 2 * u, -4 * u, 0, 2 * SQ10 * v, 0, 0, -2 * SQ10 * v);
};

const halfSq = (r: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i] * r[i];
  return 0.5 * s;
};

/** Counting wrappers (F-20). */
function counted<A extends unknown[], R>(fn: (...args: A) => R): { fn: (...args: A) => R; calls: () => number } {
  let n = 0;
  return {
    fn: (...args: A) => {
      n += 1;
      return fn(...args);
    },
    calls: () => n,
  };
}

/** Accepted records strictly decrease the cost; rejected records repeat the previous cost (F-20). */
function checkCostSequence(label: string, f0: number, trace: readonly LmIteration[]): void {
  let current = f0;
  trace.forEach((rec, i) => {
    if (rec.accepted) {
      expect(rec.cost, `${label}: accepted record ${i} lowers the cost`).toBeLessThan(current);
      current = rec.cost;
    } else if (i === 0) {
      // The first record repeats the start cost, which this test computes on its own.
      expect(Math.abs(rec.cost - current) / Math.max(current, 1e-300), `${label}: rejected record 0`).toBeLessThanOrEqual(1e-14);
    } else {
      expect(rec.cost, `${label}: rejected record ${i} repeats the previous cost`).toBe(current);
    }
  });
}

// ───────────────────────────── F-19 ─────────────────────────────

describe("F-19 optimiser, convergence (protects E2, E3)", () => {
  it("Rosenbrock from (-1.2, 1), analytic Jacobian, default options", () => {
    const res = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ });
    expect(maxAbsDiff(res.x, [1, 1])).toBeLessThanOrEqual(1e-7);
    expect(res.converged).toBe(true);
    expect(res.iterations).toBeLessThanOrEqual(60);
    // residual and cost describe the returned x.
    expect(Array.from(res.residual)).toEqual(Array.from(rosen(res.x)));
    expect(Math.abs(res.cost - halfSq(res.residual))).toBeLessThanOrEqual(1e-15 * Math.max(1, res.cost));
  });

  it("Rosenbrock from (-1.2, 1), finite-difference Jacobian", () => {
    const res = levenbergMarquardt(rosen, [-1.2, 1]);
    expect(maxAbsDiff(res.x, [1, 1])).toBeLessThanOrEqual(1e-7);
    expect(res.converged).toBe(true);
    expect(res.iterations).toBeLessThanOrEqual(60);
  });

  it("expfit (optimize.json) with analytic Jacobian: x to 1e-8, cost to 1e-10 relative", () => {
    const fx = optimizeFixture().expfit;
    const p = expProblem(fx.t, fx.y);
    const res = levenbergMarquardt(p.residual, fx.x0, { jacobian: p.jacobian });
    expect(maxAbsDiff(res.x, fx.x)).toBeLessThanOrEqual(1e-8);
    expect(Math.abs(res.cost - fx.cost) / fx.cost).toBeLessThanOrEqual(1e-10);
  });

  it("expfit with default finite differences: x to 1e-6", () => {
    const fx = optimizeFixture().expfit;
    const p = expProblem(fx.t, fx.y);
    const res = levenbergMarquardt(p.residual, fx.x0);
    expect(maxAbsDiff(res.x, fx.x)).toBeLessThanOrEqual(1e-6);
  });

  it("rosenbrockBounded: x to (0.8, 0.64) within 1e-8, cost 0.02 within 1e-10, inside the bounds exactly", () => {
    const fx = optimizeFixture().rosenbrockBounded;
    expect(fx.upper[0]).toBe(0.8);
    const lower = fx.lower.map((v) => (v === null ? -Infinity : v));
    const upper = fx.upper.map((v) => (v === null ? Infinity : v));
    const res = levenbergMarquardt(rosen, fx.x0, { jacobian: rosenJ, lower, upper });
    expect(maxAbsDiff(res.x, [0.8, 0.64])).toBeLessThanOrEqual(1e-8);
    expect(Math.abs(res.cost - 0.02)).toBeLessThanOrEqual(1e-10);
    for (let j = 0; j < 2; j++) {
      expect(res.x[j], `x[${j}] >= lower`).toBeGreaterThanOrEqual(lower[j]);
      expect(res.x[j], `x[${j}] <= upper`).toBeLessThanOrEqual(upper[j]);
    }
  });

  it("linear (30 x 5) with analytic Jacobian: x to 1e-10, at most 10 iterations", () => {
    const fx = optimizeFixture().linear;
    const { rows, cols, data } = fx.a;
    const residual = (x: Float64Array): Float64Array => {
      const r = new Float64Array(rows);
      for (let i = 0; i < rows; i++) {
        let s = -fx.b[i];
        for (let j = 0; j < cols; j++) s += data[i * cols + j] * x[j];
        r[i] = s;
      }
      return r;
    };
    const res = levenbergMarquardt(residual, new Float64Array(cols), { jacobian: () => Float64Array.from(data) });
    expect(maxAbsDiff(res.x, fx.x)).toBeLessThanOrEqual(1e-10);
    expect(res.iterations).toBeLessThanOrEqual(10);
  });

  it("Powell's singular function from (3, -1, 0, 1), maxIterations 200: final cost <= 1e-10", () => {
    const res = levenbergMarquardt(powell, [3, -1, 0, 1], { jacobian: powellJ, maxIterations: 200 });
    expect(res.cost).toBeLessThanOrEqual(1e-10);
  });
});

// ───────────────────────────── F-20 ─────────────────────────────

describe("F-20 optimiser, bookkeeping (protects E2 'evaluations', rule 5)", () => {
  it("evaluations and jacobianEvaluations equal the wrappers' counts; onIteration mirrors trace; cost sequence", () => {
    const fx = optimizeFixture().expfit;
    const ep = expProblem(fx.t, fx.y);
    const problems: { label: string; r: (x: Float64Array) => Float64Array; j?: (x: Float64Array) => Float64Array; x0: number[] }[] = [
      { label: "rosenbrock analytic", r: rosen, j: rosenJ, x0: [-1.2, 1] },
      { label: "rosenbrock fd", r: rosen, x0: [-1.2, 1] },
      { label: "expfit analytic", r: ep.residual, j: ep.jacobian, x0: fx.x0 },
      { label: "expfit fd", r: ep.residual, x0: fx.x0 },
    ];
    for (const p of problems) {
      const res = counted(p.r);
      const jac = p.j ? counted(p.j) : undefined;
      const seen: LmIteration[] = [];
      const opts: LmOptions = { onIteration: (it) => seen.push(it) };
      if (jac) opts.jacobian = jac.fn;
      const out = levenbergMarquardt(res.fn, p.x0, opts);
      expect(out.evaluations, `${p.label} evaluations`).toBe(res.calls());
      expect(out.jacobianEvaluations, `${p.label} jacobianEvaluations`).toBe(jac ? jac.calls() : 0);
      expect(seen.length, `${p.label} onIteration calls`).toBe(out.trace.length);
      expect(seen, `${p.label} onIteration records`).toEqual(out.trace);
      checkCostSequence(p.label, halfSq(p.r(Float64Array.from(p.x0))), out.trace);
    }
  });

  it("maxIterations: 5 stops with reason maxIterations after 5 iterations", () => {
    const res = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ, maxIterations: 5 });
    expect(res.converged).toBe(false);
    expect(res.reason).toBe("maxIterations");
    expect(res.iterations).toBe(5);
  });

  it("starting at the optimum takes 0 iterations, reason gradient", () => {
    const res = levenbergMarquardt(rosen, [1, 1], { jacobian: rosenJ });
    expect(res.iterations).toBe(0);
    expect(res.reason).toBe("gradient");
    expect(res.converged).toBe(true);
    expect(Array.from(res.x)).toEqual([1, 1]);
  });

  it("a parameter the residual ignores keeps its start value exactly", () => {
    const r3 = (x: Float64Array) => rosen(x);
    const j3 = (x: Float64Array) => Float64Array.of(-20 * x[0], 10, 0, -1, 0, 0);
    const fd = levenbergMarquardt(r3, [-1.2, 1, 0.37]);
    expect(fd.x[2]).toBe(0.37);
    const an = levenbergMarquardt(r3, [-1.2, 1, 0.37], { jacobian: j3 });
    expect(an.x[2]).toBe(0.37);
    expect(maxAbsDiff(an.x.subarray(0, 2), [1, 1])).toBeLessThanOrEqual(1e-7);
  });

  it("a residual that is NaN for x1 < 0 still converges to (4, 1) within 1e-6", () => {
    const r = (x: Float64Array) => Float64Array.of(Math.sqrt(x[0]) - 2, x[1] - 1);
    const j = (x: Float64Array) => Float64Array.of(0.5 / Math.sqrt(x[0]), 0, 0, 1);
    const fd = levenbergMarquardt(r, [0.05, 5]);
    expect(maxAbsDiff(fd.x, [4, 1])).toBeLessThanOrEqual(1e-6);
    expect(fd.converged).toBe(true);
    const an = levenbergMarquardt(r, [0.05, 5], { jacobian: j });
    expect(maxAbsDiff(an.x, [4, 1])).toBeLessThanOrEqual(1e-6);
    expect(an.converged).toBe(true);
  });

  it("a non-finite residual at x0 throws (sync and async)", async () => {
    const r = (x: Float64Array) => Float64Array.of(x[0] === 0 ? NaN : x[0], 1);
    expect(() => levenbergMarquardt(r, [0, 0])).toThrow(errorOf("levenbergMarquardt"));
    const inf = () => Float64Array.of(Infinity, 0);
    expect(() => levenbergMarquardt(inf, [1, 2])).toThrow(errorOf("levenbergMarquardt"));
    // Both drivers share one core (plan D5), so the async driver may report either driver's name.
    await expect(levenbergMarquardtAsync(async (x) => r(x), [0, 0])).rejects.toThrow(/^foundation\.levenbergMarquardt(Async)?: /);
  });

  it("maxStep: 0.1 never moves any component more than 0.1 + 1e-12 between consecutive trace records", () => {
    const x0 = Float64Array.of(-1.2, 1);
    const res = levenbergMarquardt(rosen, x0, { jacobian: rosenJ, maxStep: 0.1 });
    expect(res.trace.length).toBeGreaterThan(0);
    let prev: ArrayLike<number> = x0;
    for (const rec of res.trace) {
      expect(maxAbsDiff(rec.x, prev), `iteration ${rec.iteration}`).toBeLessThanOrEqual(0.1 + 1e-12);
      prev = rec.x;
    }
  });

  it("the async driver returns x, cost, iterations, evaluations identical to the sync driver", async () => {
    const fx = optimizeFixture().expfit;
    const ep = expProblem(fx.t, fx.y);
    const cases: { label: string; sync: () => LmResult; async: () => Promise<LmResult> }[] = [
      {
        label: "rosenbrock fd",
        sync: () => levenbergMarquardt(rosen, [-1.2, 1]),
        async: () =>
          levenbergMarquardtAsync(async (x) => {
            await Promise.resolve();
            return rosen(x);
          }, [-1.2, 1]),
      },
      {
        label: "rosenbrock analytic",
        sync: () => levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ }),
        async: () =>
          levenbergMarquardtAsync(
            async (x) => {
              await Promise.resolve();
              return rosen(x);
            },
            [-1.2, 1],
            {
              jacobian: async (x) => {
                await Promise.resolve();
                return rosenJ(x);
              },
            },
          ),
      },
      {
        label: "expfit analytic",
        sync: () => levenbergMarquardt(ep.residual, fx.x0, { jacobian: ep.jacobian }),
        async: () =>
          levenbergMarquardtAsync(
            async (x) => {
              await Promise.resolve();
              return ep.residual(x);
            },
            fx.x0,
            { jacobian: ep.jacobian },
          ),
      },
    ];
    for (const c of cases) {
      const s = c.sync();
      const a = await c.async();
      expect(Array.from(a.x), `${c.label} x`).toEqual(Array.from(s.x));
      expect(a.cost, `${c.label} cost`).toBe(s.cost);
      expect(a.iterations, `${c.label} iterations`).toBe(s.iterations);
      expect(a.evaluations, `${c.label} evaluations`).toBe(s.evaluations);
    }
  });

  it("result.jacobian equals the analytic Jacobian at result.x to 1e-12", () => {
    const fx = optimizeFixture().expfit;
    const ep = expProblem(fx.t, fx.y);
    const res = levenbergMarquardt(ep.residual, fx.x0, { jacobian: ep.jacobian });
    expect(res.jacobian.length).toBe(fx.t.length * 3);
    expect(relArr(res.jacobian, ep.jacobian(res.x))).toBeLessThanOrEqual(1e-12);
    const ro = levenbergMarquardt(rosen, [-1.2, 1], { jacobian: rosenJ });
    expect(relArr(ro.jacobian, rosenJ(ro.x))).toBeLessThanOrEqual(1e-12);
  });
});

// ───────────────────────────── F-21 ─────────────────────────────

describe("F-21 finite-difference Jacobian (protects E-fit)", () => {
  const t = Array.from({ length: 40 }, (_, i) => (4 * i) / 39);
  const model = expProblem(t, new Float64Array(40));
  const p = Float64Array.of(2.5, 1.3, 0.5);
  const analytic = model.jacobian(p);

  it("forward differences to 1e-5, central to 1e-8, row-major [m * n]", () => {
    const fwd = fdJacobian(model.residual, p);
    expect(fwd).toBeInstanceOf(Float64Array);
    expect(fwd.length).toBe(40 * 3);
    expect(maxAbsDiff(fwd, analytic)).toBeLessThanOrEqual(1e-5);
    const fwdFalse = fdJacobian(model.residual, p, { central: false });
    expect(Array.from(fwdFalse)).toEqual(Array.from(fwd));
    const cen = fdJacobian(model.residual, p, { central: true });
    expect(cen.length).toBe(40 * 3);
    expect(maxAbsDiff(cen, analytic)).toBeLessThanOrEqual(1e-8);
    // Entry (i, j) sits at i * n + j: column 2 (the offset) is all ones.
    for (let i = 0; i < 40; i++) expect(Math.abs(cen[i * 3 + 2] - 1), `entry (${i}, 2)`).toBeLessThanOrEqual(1e-8);
    expect(Array.from(p)).toEqual([2.5, 1.3, 0.5]);
  });

  it("passing f0 saves exactly one call", () => {
    const a = counted(model.residual);
    const j1 = fdJacobian(a.fn, p);
    const without = a.calls();
    const f0 = model.residual(p);
    const b = counted(model.residual);
    const j2 = fdJacobian(b.fn, p, { f0 });
    const withF0 = b.calls();
    expect(without - withF0).toBe(1);
    expect(withF0).toBe(3);
    expect(Array.from(j2)).toEqual(Array.from(j1));
  });

  it("fdJacobianAsync gives identical numbers", async () => {
    const af = async (x: Float64Array) => {
      await Promise.resolve();
      return model.residual(x);
    };
    expect(Array.from(await fdJacobianAsync(af, p))).toEqual(Array.from(fdJacobian(model.residual, p)));
    expect(Array.from(await fdJacobianAsync(af, p, { central: true }))).toEqual(
      Array.from(fdJacobian(model.residual, p, { central: true })),
    );
    const f0 = model.residual(p);
    expect(Array.from(await fdJacobianAsync(af, p, { f0 }))).toEqual(Array.from(fdJacobian(model.residual, p, { f0 })));
  });
});
