// Unit tests of the fit package (docs/plans/experiment.md, WP exp-fit, "Unit tests to write").
import { describe, expect, it } from "vitest";
import type { CTensor, Csd, Plant } from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { createRng, inv, rmat, singularValues, slogdet, solve } from "../../foundation";
import { fit, hvec, hvecLength, posteriorSd, referencePointCalibration, sensitivity } from "./index";
import { curvedToy, failingToy, linearToy, randomHermitian } from "./testing/toyPlant";
import type { ToyPlant } from "./testing/toyPlant";

function norm(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return Math.sqrt(s);
}

function frobDiff(a: CTensor, b: CTensor): number {
  let s = 0;
  for (let i = 0; i < a.re.length; i++) s += (a.re[i] - b.re[i]) ** 2 + (a.im[i] - b.im[i]) ** 2;
  return Math.sqrt(s);
}

function bitsEqual(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  const ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return ua.every((x, i) => x === ub[i]);
}

/** Closed-form MAP, covariance and exact log marginal of the linear toy (plan section 6, FIT-linear). */
function closedForm(p: ToyPlant, tgt: Csd, noise: number) {
  const y = hvec(tgt.data);
  const n = y.length;
  const K = p.D.length;
  const s0 = hvec(p.S0);
  const cols = p.D.map((d) => hvec(d));
  const A = new Float64Array(n * K);
  for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) A[i * K + k] = cols[k][i];
  const sigma = (noise * norm(y)) / Math.sqrt(n);
  const H = new Float64Array(K * K);
  const g = new Float64Array(K);
  for (let p1 = 0; p1 < K; p1++) {
    for (let q = 0; q < K; q++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += A[i * K + p1] * A[i * K + q];
      H[p1 * K + q] = s / sigma ** 2 + (p1 === q ? 16 : 0);
    }
    let s = 0;
    for (let i = 0; i < n; i++) s += A[i * K + p1] * (y[i] - s0[i]);
    g[p1] = s / sigma ** 2;
  }
  const cov = inv(rmat(K, K, H)).data;
  const map = solve(rmat(K, K, H), g);
  const S = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < K; k++) s += (A[i * K + k] * A[j * K + k]) / 16;
      S[i * n + j] = s + (i === j ? sigma ** 2 : 0);
    }
  const r = Float64Array.from(y, (x, i) => x - s0[i]);
  const Sr = solve(rmat(n, n, S), r);
  let quad = 0;
  for (let i = 0; i < n; i++) quad += r[i] * Sr[i];
  const logEvidence = -0.5 * (n * Math.log(2 * Math.PI) + slogdet(rmat(n, n, S)).logabsdet + quad);
  return { A, y, map, cov, logEvidence, sigma };
}

/** Adds independent normal noise of relative level `level` to hvec(csd), keeping it Hermitian. */
function addNoise(csd: Csd, level: number, seed: number): Csd {
  const rng = createRng(seed);
  const [F, M] = csd.data.shape;
  const sigma = (level * norm(hvec(csd.data))) / Math.sqrt(F * M * M);
  const re = Float64Array.from(csd.data.re);
  const im = Float64Array.from(csd.data.im);
  for (let f = 0; f < F; f++) {
    const b = f * M * M;
    for (let i = 0; i < M; i++) re[b + i * M + i] += sigma * rng.normal();
    for (let i = 0; i < M; i++)
      for (let j = i + 1; j < M; j++) {
        const dr = (sigma / Math.SQRT2) * rng.normal();
        const di = (sigma / Math.SQRT2) * rng.normal();
        re[b + i * M + j] += dr;
        im[b + i * M + j] += di;
        re[b + j * M + i] += dr;
        im[b + j * M + i] -= di;
      }
  }
  return { freqs: Float64Array.from(csd.freqs), data: { shape: [...csd.data.shape], re, im } };
}

const TRUTH = [0.2, -0.1, 0.3];

describe("hvec", () => {
  it("has length F M^2 and its distance equals the Frobenius distance of Hermitian inputs", () => {
    const rng = createRng(5);
    const a = randomHermitian(rng, 4, 3);
    const b = randomHermitian(rng, 4, 3);
    const ha = hvec(a);
    expect(ha.length).toBe(hvecLength(4, 3));
    expect(ha.length).toBe(36);
    const d = Float64Array.from(ha, (x, i) => x - hvec(b)[i]);
    expect(Math.abs(norm(d) - frobDiff(a, b))).toBeLessThanOrEqual(1e-12 * frobDiff(a, b));
    expect(Math.abs(norm(ha) - frobDiff(a, { shape: a.shape, re: new Float64Array(36), im: new Float64Array(36) }))).toBeLessThanOrEqual(1e-12);
  });

  it("rejects a tensor that is not [F, M, M]", () => {
    expect(() => hvec({ shape: [2, 2, 3], re: new Float64Array(12), im: new Float64Array(12) })).toThrow(/experiment.hvec/);
  });
});

describe("fit on the linear toy", () => {
  it("gives the closed-form MAP, covariance and exact log evidence; counts evaluations; leaves the plant at the solution", async () => {
    const p = linearToy(7);
    const tgt = p.csdAt(TRUTH);
    p.reset();
    const res = await fit(p, tgt, { noise: 0.01 });
    const cf = closedForm(p, tgt, 0.01);
    for (let k = 0; k < 3; k++) expect(Math.abs(res.knobs[k] - cf.map[k])).toBeLessThanOrEqual(1e-6);
    let d2 = 0;
    let n2 = 0;
    for (let q = 0; q < 9; q++) {
      d2 += (res.covariance[q] - cf.cov[q]) ** 2;
      n2 += cf.cov[q] ** 2;
    }
    expect(Math.sqrt(d2 / n2)).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(res.logEvidence - cf.logEvidence)).toBeLessThanOrEqual(1e-6);
    expect(res.evaluations).toBe(p.calls);
    expect(Array.from(p.getKnobs())).toEqual(Array.from(res.knobs));
    expect(res.converged).toBe(true);
    expect(res.noiseLevel).toBe(0.01);
    expect(res.failedEvaluations).toBe(0);
    expect(res.atBound).toEqual([]);
    expect(Array.from(res.trace[0].knobs)).toEqual([0, 0, 0]);
    const at = p.csdAt(res.knobs);
    expect(Math.abs(res.residual - frobDiff(at.data, tgt.data) / norm(hvec(tgt.data)))).toBeLessThanOrEqual(1e-12);
    // The raw Jacobian of a linear plant is A itself.
    for (let q = 0; q < cf.A.length; q++) expect(Math.abs(res.jacobian[q] - cf.A[q])).toBeLessThanOrEqual(1e-9);
  });

  it("never calls transfer", async () => {
    const inner = linearToy(7);
    const tgt = inner.csdAt(TRUTH);
    const wrapper: Plant = {
      name: "w",
      knobs: inner.knobs,
      outputs: inner.outputs,
      getKnobs: () => inner.getKnobs(),
      setKnobs: (v) => inner.setKnobs(v),
      csd: (f) => inner.csd(f),
      transfer: () => {
        throw new Error("transfer called");
      },
    };
    const res = await fit(wrapper, tgt);
    expect(res.converged).toBe(true);
  });

  it("starts at the prior means whatever the plant's knobs are; fits from two preset states are bit-identical", async () => {
    const p1 = linearToy(7);
    const p2 = linearToy(7);
    const tgt = p1.csdAt(TRUTH);
    p1.setKnobs(TRUTH);
    p2.setKnobs([1, -1, 1]);
    p1.reset();
    p2.reset();
    const r1 = await fit(p1, tgt);
    const r2 = await fit(p2, tgt);
    expect(Array.from(p1.evaluatedAt[0])).toEqual([0, 0, 0]);
    expect(Array.from(p2.evaluatedAt[0])).toEqual([0, 0, 0]);
    expect(bitsEqual(r1.knobs, r2.knobs)).toBe(true);
    expect(bitsEqual(r1.covariance, r2.covariance)).toBe(true);
    expect(r1.evaluations).toBe(r2.evaluations);
    const p3 = linearToy(7);
    p3.reset();
    await fit(p3, tgt, { start: [0.5, 0, 0] });
    expect(Array.from(p3.evaluatedAt[0])).toEqual([0.5, 0, 0]);
  });

  it("ends on the bound for an optimum outside the box; every evaluated point is inside the box", async () => {
    const p = linearToy(7);
    const tgt = p.csdAt([3, 0, -0.1]);
    p.reset();
    const res = await fit(p, tgt, { noise: 1e-4 });
    expect(Math.abs(res.knobs[0] - 2)).toBeLessThanOrEqual(1e-9);
    for (const v of [...p.evaluatedAt, ...p.setCalls]) for (const x of v) expect(Math.abs(x)).toBeLessThanOrEqual(2);
    expect(res.atBound).toEqual([0]);
  });

  it("onIteration is called once per trace entry after the first; iteration counts up; costs never increase", async () => {
    const p = linearToy(7);
    const tgt = p.csdAt(TRUTH);
    const seen: { iteration: number; cost: number }[] = [];
    const res = await fit(p, tgt, { noise: 0.01, maxIterations: 10, onIteration: (it) => seen.push({ iteration: it.iteration, cost: it.cost }) });
    expect(seen.length).toBe(res.trace.length - 1);
    expect(seen.length).toBeGreaterThan(0);
    seen.forEach((s, i) => {
      expect(s.iteration).toBe(i + 1);
      expect(s.cost).toBe(res.trace[i + 1].cost);
    });
    for (let i = 1; i < res.trace.length; i++) expect(res.trace[i].cost).toBeLessThanOrEqual(res.trace[i - 1].cost);
    expect(res.iterations).toBeLessThanOrEqual(10);
  });

  it("rejects a target whose modes differ from the plant's outputs, and a zero target", async () => {
    const p = linearToy(7);
    const bad: Csd = { freqs: Float64Array.from([4, 5, 6]), data: { shape: [3, 3, 3], re: new Float64Array(27), im: new Float64Array(27) } };
    await expect(fit(p, bad)).rejects.toThrow(/experiment.fit/);
    const zero: Csd = { freqs: Float64Array.from([4, 5, 6]), data: { shape: [3, 2, 2], re: new Float64Array(12), im: new Float64Array(12) } };
    await expect(fit(p, zero)).rejects.toThrow(/norm/);
  });
});

describe("fit on the curved toy", () => {
  const rng = createRng(21);
  const truth = Array.from({ length: 3 }, () => 0.25 * rng.normal());

  it("recovers a truth of sd 0.25 to 1e-3 at noise 1e-4", async () => {
    const p = curvedToy(11);
    const a = await fit(p, p.csdAt(truth), { noise: 1e-4 });
    for (let k = 0; k < 3; k++) expect(Math.abs(a.knobs[k] - truth[k])).toBeLessThanOrEqual(1e-3);
  });

  // A frozen Jacobian converges linearly, so it saves plant runs only when a fresh one is expensive, that is
  // for many knobs. Measured on curved toys: K = 3: 24 (fresh) against 27 to 35 (frozen); K = 12: 78 to 91
  // against 40 to 53. So this runs at the real problem's K = 12 (the plan's own measurement was 53 against 34).
  it("with K = 12, jacobianRefresh Infinity reaches the same answer within 5e-3 with fewer evaluations", async () => {
    const size = { F: 10, M: 3, K: 12 };
    const r12 = createRng(21);
    const truth12 = Array.from({ length: 12 }, () => 0.25 * r12.normal());
    const tgt = curvedToy(11, size).csdAt(truth12);
    const a = await fit(curvedToy(11, size), tgt, { noise: 1e-4 });
    for (let k = 0; k < 12; k++) expect(Math.abs(a.knobs[k] - truth12[k])).toBeLessThanOrEqual(1e-3);
    const b = await fit(curvedToy(11, size), tgt, { noise: 1e-4, jacobianRefresh: Infinity });
    for (let k = 0; k < 12; k++) expect(Math.abs(b.knobs[k] - a.knobs[k])).toBeLessThanOrEqual(5e-3);
    expect(b.evaluations).toBeLessThan(a.evaluations);
  });

  it("a startJacobian from a first fit saves exactly K evaluations in a second", async () => {
    const p = curvedToy(11);
    const tgt = p.csdAt(truth);
    const a = await fit(p, tgt, { noise: 1e-3 });
    const q = curvedToy(11);
    const b = await fit(q, tgt, { noise: 1e-3, startJacobian: a.startJacobian });
    expect(b.evaluations).toBe(a.evaluations - 3);
    expect(bitsEqual(b.knobs, a.knobs)).toBe(true);
    expect(bitsEqual(b.startJacobian, a.startJacobian)).toBe(true);
  });
});

describe("fit with failing evaluations", () => {
  it("still returns when the plant fails beyond knob 1, and counts the failures", async () => {
    const p = failingToy(7);
    const tgt = p.csdAt([1.5, 0, 0]);
    const res = await fit(p, tgt, { noise: 0.01 });
    expect(res.failedEvaluations).toBeGreaterThan(0);
    expect(res.knobs[0]).toBeLessThanOrEqual(1);
    expect(res.knobs[0]).toBeGreaterThan(0.9);
    expect(Number.isFinite(res.logEvidence)).toBe(true);
  });

  it("throws when the plant fails at the start point", async () => {
    const p = failingToy(7);
    const tgt = p.csdAt([0, 0, 0]);
    await expect(fit(p, tgt, { start: [1.5, 0, 0] })).rejects.toThrow(/start point/);
  });
});

describe('fit with noise "estimate"', () => {
  const size = { F: 42, M: 4, K: 3 };

  it("estimates a relative noise level of 0.02 within 20%", async () => {
    const p = linearToy(7, size);
    expect(Array.from(p.freqs)).toEqual([...PAPER_FREQS_HZ]);
    const noisy = addNoise(p.csdAt(TRUTH), 0.02, 3);
    const res = await fit(p, noisy, { noise: "estimate" });
    expect(Math.abs(res.noiseLevel - 0.02)).toBeLessThanOrEqual(0.2 * 0.02);
  });

  it("goes to the floor on a noise-free target and recovers the truth to 1e-6", async () => {
    const p = linearToy(7, size);
    const res = await fit(p, p.csdAt(TRUTH), { noise: "estimate" });
    expect(res.noiseLevel).toBe(1e-6);
    for (let k = 0; k < 3; k++) expect(Math.abs(res.knobs[k] - TRUTH[k])).toBeLessThanOrEqual(1e-6);
  });
});

describe("sensitivity", () => {
  it("on the linear toy equals the singular values of A / |y0| and restores the knobs", async () => {
    const p = linearToy(7);
    p.setKnobs([0.4, -0.3, 0.2]);
    const s = await sensitivity(p, p.freqs);
    expect(Array.from(p.getKnobs())).toEqual([0.4, -0.3, 0.2]);
    expect(s.evaluations).toBe(7);
    const y0 = hvec(p.csdAt([0, 0, 0]).data);
    const n = y0.length;
    const A = new Float64Array(n * 3);
    const cols = p.D.map((d) => hvec(d));
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) A[i * 3 + k] = cols[k][i] / norm(y0);
    const sv = singularValues(rmat(n, 3, A));
    for (let k = 0; k < 3; k++) expect(Math.abs(s.singularValues[k] - sv[k])).toBeLessThanOrEqual(1e-6 * sv[0]);
    expect(s.conditionNumber).toBeCloseTo(s.singularValues[0] / s.singularValues[2], 12);
    // Rows of rightVectors are unit knob directions.
    for (let i = 0; i < 3; i++) expect(norm(s.rightVectors.subarray(i * 3, i * 3 + 3))).toBeCloseTo(1, 12);
    const fwd = await sensitivity(p, p.freqs, { central: false, at: [0.1, 0, 0] });
    expect(fwd.evaluations).toBe(4);
  });

  it("posteriorSd matches the Laplace covariance of a fit on the linear toy", async () => {
    const p = linearToy(7);
    const tgt = p.csdAt([0, 0, 0]);
    const res = await fit(p, tgt, { noise: 0.01 });
    const s = await sensitivity(p, p.freqs);
    const sd = posteriorSd(s, 0.01, [1 / 16, 1 / 16, 1 / 16]);
    for (let k = 0; k < 3; k++) expect(Math.abs(sd[k] - Math.sqrt(res.covariance[k * 3 + k]))).toBeLessThanOrEqual(1e-6 * sd[k]);
  });
});

describe("reference-point calibration", () => {
  it("equals the reference at the calibration point and inner + offset elsewhere; restores the inner knobs", async () => {
    const inner = linearToy(7);
    const offset = randomHermitian(createRng(99), 3, 2);
    const base = inner.csdAt([0, 0, 0]);
    const ref: Csd = {
      freqs: Float64Array.from(base.freqs),
      data: { shape: [3, 2, 2], re: base.data.re.map((x, q) => x + 0.5 * offset.re[q]), im: base.data.im.map((x, q) => x + 0.5 * offset.im[q]) },
    };
    inner.setKnobs([0.1, -0.2, 0.05]);
    const cal = await referencePointCalibration(inner, ref);
    expect(Array.from(inner.getKnobs())).toEqual([0.1, -0.2, 0.05]);
    expect(cal.name).toBe("linear-toy+refcal");
    expect(cal.transfer).toBeUndefined();
    expect(cal.inner).toBe(inner);
    expect(Array.from(cal.at)).toEqual([0, 0, 0]);
    expect(cal.correctionNorm).toBeCloseTo(0.5 * Math.sqrt(offset.re.reduce((s, x) => s + x * x, 0) + offset.im.reduce((s, x) => s + x * x, 0)) / norm(hvec(ref.data)), 12);

    cal.setKnobs([0, 0, 0]);
    const c0 = await cal.csd(ref.freqs);
    expect(frobDiff(c0.data, ref.data) / norm(hvec(ref.data))).toBeLessThanOrEqual(1e-13);

    cal.setKnobs([0.3, 0, 0]);
    expect(Array.from(inner.getKnobs())).toEqual([0.3, 0, 0]);
    const moved = inner.csdAt([0.3, 0, 0]).data;
    const c1 = await cal.csd(ref.freqs);
    const expected = { shape: [3, 2, 2], re: moved.re.map((x, q) => x + 0.5 * offset.re[q]), im: moved.im.map((x, q) => x + 0.5 * offset.im[q]) };
    expect(frobDiff(c1.data, expected) / norm(hvec(expected))).toBeLessThanOrEqual(1e-13);

    await expect(cal.csd([4, 5])).rejects.toThrow(/experiment.calibrate/);
    await expect(cal.csd([4, 6, 5])).rejects.toThrow(/experiment.calibrate/);
  });

  it("takes the calibration point from opts.at", async () => {
    const inner = linearToy(7);
    const ref = inner.csdAt([0.2, 0.2, 0.2]);
    const cal = await referencePointCalibration(inner, ref, { at: [0.2, 0.2, 0.2] });
    expect(cal.correctionNorm).toBe(0);
    expect(Array.from(inner.getKnobs())).toEqual([0, 0, 0]);
    expect(inner.evaluatedAt.map((v) => Array.from(v))).toEqual([[0.2, 0.2, 0.2]]);
  });
});
