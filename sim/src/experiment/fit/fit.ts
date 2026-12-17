// Fit-back: finite-difference Gauss-Newton with Gaussian priors on foundation's Levenberg-Marquardt,
// Laplace covariance and log evidence (docs/plans/experiment.md, D7, D8, D10 and section 4.6).
//
// Deviations from SPM's variational Laplace, on purpose (plan D7): one isotropic noise level instead of
// the frequency-coupled precision of spm_dcm_csd_Q.m; no data rescaling; no hyperprior; noise "estimate"
// uses the evidence-framework update instead of SPM's hyperparameter ascent. The same fit is used for the
// digital reference and for the machine, which is what parity needs.
import type { Csd, FitOptions, Plant } from "../../contracts";
import { levenbergMarquardtAsync } from "../../foundation";
import type { LmResult } from "../../foundation";
import { hvec } from "./hvec";
import { laplace, updateNoise } from "./laplace";
import type { FitExtras, FitResultEx } from "./types";

type TraceEntry = { iteration: number; knobs: Float64Array; cost: number };

const DEFAULTS = {
  maxIterations: 40,
  fdStep: 1e-3,
  noise: 0.003,
  jacobianRefresh: 1,
  tolCost: 1e-10,
  maxStep: 1.0,
  noiseFloor: 1e-6,
} as const;

/** Starting relative noise level and round limits of noise "estimate" (plan 4.6). */
const ESTIMATE_START = 0.1;
const ESTIMATE_ITERATIONS_PER_ROUND = 3;
const ESTIMATE_MAX_ROUNDS = 12;
const ESTIMATE_TOL_LOG = 0.02;

const BOUND_TOL = 1e-9;

function fail(msg: string): never {
  throw new Error(`experiment.fit: ${msg}`);
}

/** Exact key of a knob vector: the bytes of its float64 values. */
function keyOf(x: Float64Array): string {
  const u = new Uint32Array(x.buffer, x.byteOffset, x.length * 2);
  let s = "";
  for (let i = 0; i < u.length; i++) s += u[i].toString(36) + ",";
  return s;
}

function allFinite(v: Float64Array): boolean {
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return false;
  return true;
}

/**
 * Turn the plant's knobs until hvec(plant.csd) matches hvec(target). Leaves the plant at the solution.
 * The start point is `opts.start` or the prior means; the plant's current knobs are never read (plan D10).
 */
export async function fit(plant: Plant, target: Csd, opts: Partial<FitOptions> & Partial<FitExtras> = {}): Promise<FitResultEx> {
  // ── options ──
  const maxIterations = opts.maxIterations ?? DEFAULTS.maxIterations;
  if (!Number.isInteger(maxIterations) || maxIterations < 0) fail(`maxIterations must be an integer >= 0, got ${maxIterations}`);
  const fdStep = opts.fdStep ?? DEFAULTS.fdStep;
  if (!(fdStep > 0) || !Number.isFinite(fdStep)) fail(`fdStep must be finite and > 0, got ${fdStep}`);
  const noise = opts.noise ?? DEFAULTS.noise;
  if (noise !== "estimate" && (!(noise > 0) || !Number.isFinite(noise))) fail(`noise must be "estimate" or a finite number > 0, got ${noise}`);
  const jacobianRefresh = opts.jacobianRefresh ?? DEFAULTS.jacobianRefresh;
  if (!(jacobianRefresh >= 1)) fail(`jacobianRefresh must be >= 1 (or Infinity), got ${jacobianRefresh}`);
  const tolCost = opts.tolCost ?? DEFAULTS.tolCost;
  const maxStep = opts.maxStep ?? DEFAULTS.maxStep;
  const noiseFloor = opts.noiseFloor ?? DEFAULTS.noiseFloor;
  if (!(noiseFloor > 0)) fail(`noiseFloor must be > 0, got ${noiseFloor}`);

  // ── target ──
  const shape = target.data.shape;
  if (shape.length !== 3 || shape[1] !== shape[2]) fail(`target must have shape [F, M, M], got [${shape.join(", ")}]`);
  const F = shape[0];
  const M = shape[1];
  if (M !== plant.outputs) fail(`target has ${M} modes but the plant has ${plant.outputs} outputs`);
  if (target.freqs.length !== F) fail(`target has ${target.freqs.length} frequencies but ${F} slices`);
  const freqs = Float64Array.from(target.freqs);
  const y = hvec(target.data);
  const n = y.length;
  let ny2 = 0;
  for (let i = 0; i < n; i++) ny2 += y[i] * y[i];
  const ny = Math.sqrt(ny2);
  if (!(ny > 0) || !Number.isFinite(ny)) fail(`target norm must be finite and > 0, got ${ny}`);

  // ── knobs and priors ──
  const K = plant.knobs.length;
  if (K === 0) fail("the plant has no knobs");
  const mu = Float64Array.from(plant.knobs, (k) => k.priorMean);
  const v = Float64Array.from(plant.knobs, (k) => k.priorVar);
  const lo = Float64Array.from(plant.knobs, (k) => k.min);
  const hi = Float64Array.from(plant.knobs, (k) => k.max);
  const sqrtV = Float64Array.from(v, (x) => Math.sqrt(x));
  for (let k = 0; k < K; k++) {
    if (!(v[k] > 0) || !Number.isFinite(v[k])) fail(`knob ${plant.knobs[k].id} has priorVar ${v[k]}`);
    if (!(lo[k] <= hi[k])) fail(`knob ${plant.knobs[k].id} has min ${lo[k]} > max ${hi[k]}`);
  }
  let theta0: Float64Array;
  if (opts.start !== undefined) {
    if (opts.start.length !== K) fail(`start has length ${opts.start.length}, expected ${K}`);
    theta0 = Float64Array.from(opts.start);
    for (let k = 0; k < K; k++) if (!Number.isFinite(theta0[k])) fail(`start[${k}] is not finite`);
  } else {
    theta0 = Float64Array.from(mu);
  }
  for (let k = 0; k < K; k++) theta0[k] = Math.min(hi[k], Math.max(lo[k], theta0[k]));

  // ── raw residual hvec(csd(theta)) - y, memoised on the bytes of theta ──
  let evaluations = 0;
  let failedEvaluations = 0;
  const memo = new Map<string, Float64Array>();
  const memoLimit = 4 * K + 8;
  const nanVector = (): Float64Array => new Float64Array(n).fill(NaN);
  let lastFailure = "";

  async function raw(theta: Float64Array): Promise<Float64Array> {
    const key = keyOf(theta);
    const hit = memo.get(key);
    if (hit) {
      memo.delete(key);
      memo.set(key, hit);
      return hit;
    }
    let out: Float64Array;
    evaluations += 1;
    try {
      plant.setKnobs(theta);
      const g = await plant.csd(freqs);
      const gs = g.data.shape;
      if (gs.length !== 3 || gs[0] !== F || gs[1] !== M || gs[2] !== M) {
        throw new Error(`the plant returned shape [${gs.join(", ")}], expected [${F}, ${M}, ${M}]`);
      }
      const h = hvec(g.data);
      if (!allFinite(h)) throw new Error("the plant returned a non-finite CSD");
      out = h;
      for (let i = 0; i < n; i++) out[i] -= y[i];
    } catch (e) {
      failedEvaluations += 1;
      lastFailure = e instanceof Error ? e.message : String(e);
      out = nanVector();
    }
    memo.set(key, out);
    if (memo.size > memoLimit) memo.delete(memo.keys().next().value as string);
    return out;
  }

  // ── raw Jacobian by forward differences through Plant.csd only (never Plant.transfer) ──
  async function freshJacobian(theta: Float64Array): Promise<Float64Array> {
    const r0 = await raw(theta);
    const jac = new Float64Array(n * K);
    for (let k = 0; k < K; k++) {
      const first = theta[k] + fdStep > hi[k] ? -fdStep : fdStep;
      for (const h of [first, -first]) {
        const tp = Float64Array.from(theta);
        tp[k] = theta[k] + h;
        if (tp[k] < lo[k] || tp[k] > hi[k]) continue;
        const hEff = tp[k] - theta[k];
        const rp = await raw(tp);
        if (!allFinite(rp)) continue;
        for (let i = 0; i < n; i++) jac[i * K + k] = (rp[i] - r0[i]) / hEff;
        break;
      }
      // Neither side could be evaluated: the column stays zero and the prior alone holds this knob for this step.
    }
    return jac;
  }

  let stored: Float64Array | null = null;
  let storedKey = "";
  let lastRequestKey = "";
  let acceptedSinceFresh = 0;
  let startJacobian: Float64Array | null = null;
  if (opts.startJacobian !== undefined && opts.startJacobian.length !== n * K) {
    fail(`startJacobian has length ${opts.startJacobian.length}, expected ${n * K}`);
  }

  async function jRaw(theta: Float64Array): Promise<Float64Array> {
    const key = keyOf(theta);
    if (stored !== null && key === lastRequestKey) return stored;
    if (stored === null) {
      if (opts.startJacobian !== undefined) {
        stored = Float64Array.from(opts.startJacobian);
      } else {
        stored = await freshJacobian(theta);
      }
      storedKey = key;
      startJacobian = Float64Array.from(stored);
      acceptedSinceFresh = 0;
    } else {
      // The optimiser asks for a Jacobian only at its start point and after an accepted step.
      acceptedSinceFresh += 1;
      if (acceptedSinceFresh >= jacobianRefresh) {
        stored = await freshJacobian(theta);
        storedKey = key;
        acceptedSinceFresh = 0;
      }
    }
    lastRequestKey = key;
    return stored;
  }

  // ── scaled residual and Jacobian of the objective 0.5 |residual|^2 ──
  let sRel = noise === "estimate" ? ESTIMATE_START : noise;
  const sigmaOf = (s: number): number => (s * ny) / Math.sqrt(n);
  let sigma = sigmaOf(sRel);

  async function residual(theta: Float64Array): Promise<Float64Array> {
    const r = await raw(theta);
    const out = new Float64Array(n + K);
    for (let i = 0; i < n; i++) out[i] = r[i] / sigma;
    for (let k = 0; k < K; k++) out[n + k] = (theta[k] - mu[k]) / sqrtV[k];
    return out;
  }

  async function jacobian(theta: Float64Array): Promise<Float64Array> {
    const j = await jRaw(theta);
    const out = new Float64Array((n + K) * K);
    for (let i = 0; i < n * K; i++) out[i] = j[i] / sigma;
    for (let k = 0; k < K; k++) out[(n + k) * K + k] = 1 / sqrtV[k];
    return out;
  }

  const costAt = (r: Float64Array, theta: Float64Array): number => {
    let s = 0;
    for (let i = 0; i < n; i++) s += r[i] * r[i];
    let p = 0;
    for (let k = 0; k < K; k++) p += ((theta[k] - mu[k]) * (theta[k] - mu[k])) / v[k];
    return (0.5 * s) / (sigma * sigma) + 0.5 * p;
  };

  // ── start point: a failure here is fatal ──
  const r0 = await raw(theta0);
  if (!allFinite(r0)) fail(`the plant failed at the start point [${Array.from(theta0).join(", ")}]: ${lastFailure}`);
  const trace: TraceEntry[] = [{ iteration: 0, knobs: Float64Array.from(theta0), cost: costAt(r0, theta0) }];
  let lastAcceptedStep = 0;

  const lmOptions = (iterations: number) => ({
    jacobian,
    lower: lo,
    upper: hi,
    maxStep,
    lambda0: 1e-2,
    maxIterations: iterations,
    tolCost,
    tolX: 1e-12,
    tolGrad: 1e-10,
    onIteration: (it: { x: Float64Array; cost: number; accepted: boolean }) => {
      if (!it.accepted) return;
      const prev = trace[trace.length - 1].knobs;
      let step = 0;
      for (let k = 0; k < K; k++) step = Math.max(step, Math.abs(it.x[k] - prev[k]));
      lastAcceptedStep = step;
      const entry: TraceEntry = { iteration: trace.length, knobs: Float64Array.from(it.x), cost: it.cost };
      trace.push(entry);
      opts.onIteration?.({ iteration: entry.iteration, knobs: Float64Array.from(entry.knobs), cost: entry.cost });
    },
  });

  let x = Float64Array.from(theta0);
  let iterations = 0;
  let last: LmResult;

  if (noise !== "estimate") {
    last = await levenbergMarquardtAsync(residual, x, lmOptions(maxIterations));
    iterations = last.iterations;
    x = Float64Array.from(last.x);
  } else {
    let rounds = 0;
    for (;;) {
      const budget = Math.min(ESTIMATE_ITERATIONS_PER_ROUND, maxIterations - iterations);
      last = await levenbergMarquardtAsync(residual, x, lmOptions(budget));
      iterations += last.iterations;
      rounds += 1;
      x = Float64Array.from(last.x);
      const r = await raw(x);
      const j = await jRaw(x);
      const { gamma } = laplace(j, n, K, r, sigma, x, mu, v);
      let r2 = 0;
      for (let i = 0; i < n; i++) r2 += r[i] * r[i];
      const sNew = updateNoise(r2, n, gamma, ny, noiseFloor);
      const change = Math.abs(Math.log(sNew / sRel));
      sRel = sNew;
      sigma = sigmaOf(sRel);
      if ((change < ESTIMATE_TOL_LOG && last.converged) || rounds >= ESTIMATE_MAX_ROUNDS || iterations >= maxIterations) break;
    }
  }

  // ── Laplace terms at the solution ──
  const thetaStar = x;
  const rStar = await raw(thetaStar);
  let jStar = await jRaw(thetaStar);
  if (jacobianRefresh === 1 && storedKey !== keyOf(thetaStar) && lastAcceptedStep > 0.01) {
    jStar = await freshJacobian(thetaStar);
    stored = jStar;
    storedKey = keyOf(thetaStar);
  }
  const { covariance, logEvidence } = laplace(jStar, n, K, rStar, sigma, thetaStar, mu, v);
  let rn2 = 0;
  for (let i = 0; i < n; i++) rn2 += rStar[i] * rStar[i];

  const atBound: number[] = [];
  for (let k = 0; k < K; k++) {
    if (Math.abs(thetaStar[k] - lo[k]) <= BOUND_TOL || Math.abs(thetaStar[k] - hi[k]) <= BOUND_TOL) atBound.push(k);
  }

  plant.setKnobs(thetaStar);

  return {
    knobs: Float64Array.from(thetaStar),
    covariance,
    iterations,
    converged: last.converged,
    residual: Math.sqrt(rn2) / ny,
    logEvidence,
    evaluations,
    trace,
    noiseLevel: sRel,
    termination: last.reason,
    failedEvaluations,
    atBound,
    startJacobian: Float64Array.from(startJacobian ?? jStar),
    jacobian: Float64Array.from(jStar),
  };
}
