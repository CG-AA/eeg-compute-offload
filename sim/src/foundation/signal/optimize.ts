// Levenberg-Marquardt least squares with box bounds, written once as a generator core and driven
// synchronously or asynchronously (docs/plans/foundation.md, D5 and 4.12). Damping update after
// Nielsen (Madsen, Nielsen, Tingleff, "Methods for non-linear least squares problems", 2nd ed.,
// IMM DTU 2004, algorithm 3.16), Marquardt's diagonal scaling, projected active set for bounds.

export interface LmIteration {
  readonly iteration: number;
  readonly x: Float64Array;
  readonly cost: number;
  readonly lambda: number;
  readonly accepted: boolean;
}

export interface LmOptions {
  /** Row-major [m * n] Jacobian at x, given r = residual(x). Default: forward differences. */
  jacobian?: (x: Float64Array, r: Float64Array) => Float64Array;
  /** Default 1e-6; the step for x[j] is fdStep * max(1, |x[j]|). */
  fdStep?: number;
  /** Default 100. */
  maxIterations?: number;
  /** Default 1e-10. */
  tolX?: number;
  /** Default 1e-14. */
  tolCost?: number;
  /** Default 1e-10, relative to the first gradient. */
  tolGrad?: number;
  /** Default 1e-3. */
  lambda0?: number;
  /** Default Infinity; cap on the largest component of one step. */
  maxStep?: number;
  lower?: ArrayLike<number>;
  upper?: ArrayLike<number>;
  onIteration?: (it: LmIteration) => void;
}

export interface LmResult {
  readonly x: Float64Array;
  /** r(x). */
  readonly residual: Float64Array;
  /** 0.5 * |r|^2. */
  readonly cost: number;
  /** Row-major [m * n] at x. */
  readonly jacobian: Float64Array;
  /** Trial steps computed. */
  readonly iterations: number;
  /** Residual calls, finite differences included. */
  readonly evaluations: number;
  /** Calls of opts.jacobian. */
  readonly jacobianEvaluations: number;
  readonly converged: boolean;
  readonly reason: "gradient" | "step" | "cost" | "maxIterations" | "stalled";
  readonly trace: readonly LmIteration[];
}

export type LmOptionsAsync = Omit<LmOptions, "jacobian"> & {
  jacobian?: (x: Float64Array, r: Float64Array) => Float64Array | Promise<Float64Array>;
};

type LmRequest = { kind: "residual"; x: Float64Array } | { kind: "jacobian"; x: Float64Array; r: Float64Array };
type FdRequest = { kind: "residual"; x: Float64Array };
type FdOptions = { step?: number; central?: boolean; f0?: Float64Array };

const DEFAULT_FD_STEP = 1e-6;

function toVector(fn: string, what: string, v: ArrayLike<number> | undefined, n: number, fill: number): Float64Array {
  const out = new Float64Array(n).fill(fill);
  if (v === undefined) return out;
  if (v.length !== n) throw new Error(`foundation.${fn}: ${what} must have length ${n}, got ${v.length}`);
  for (let j = 0; j < n; j++) {
    if (Number.isNaN(v[j])) throw new Error(`foundation.${fn}: ${what}[${j}] is NaN`);
    out[j] = v[j];
  }
  return out;
}

function checkAnswer(fn: string, what: string, v: unknown, length: number | undefined): Float64Array {
  if (v === null || typeof v !== "object" || typeof (v as ArrayLike<number>).length !== "number")
    throw new Error(`foundation.${fn}: ${what} must return an array`);
  const a = v as ArrayLike<number>;
  if (length !== undefined && a.length !== length)
    throw new Error(`foundation.${fn}: ${what} returned length ${a.length}, expected ${length}`);
  return Float64Array.from(a);
}

function allFinite(v: Float64Array): boolean {
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return false;
  return true;
}

function halfSquare(r: Float64Array): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i] * r[i];
  return 0.5 * s;
}

/**
 * Finite-difference Jacobian core, row-major [m * n]. Forward: column j is (f(x + h e_j) - f0) / h with
 * h = step * max(1, |x_j|), and -h when x_j + h would pass `upper[j]`. Central: (f(x + h e_j) - f(x - h e_j)) / (2h).
 * f(x) is evaluated only for forward differences without f0.
 */
function* fdCore(fn: string, x: Float64Array, opts: FdOptions, upper?: Float64Array): Generator<FdRequest, Float64Array, Float64Array> {
  const n = x.length;
  const step = opts.step ?? DEFAULT_FD_STEP;
  if (!(step > 0) || !Number.isFinite(step)) throw new Error(`foundation.${fn}: step must be finite and > 0, got ${step}`);
  const central = opts.central ?? false;
  let m: number | undefined;
  let f0: Float64Array | undefined;
  if (!central) {
    f0 = opts.f0 ? Float64Array.from(opts.f0) : checkAnswer(fn, "the function", yield { kind: "residual", x: Float64Array.from(x) }, undefined);
    m = f0.length;
  }
  let jac = new Float64Array(m === undefined ? 0 : m * n);
  for (let j = 0; j < n; j++) {
    let h = step * Math.max(1, Math.abs(x[j]));
    if (!central && upper && x[j] + h > upper[j]) h = -h;
    const xp = Float64Array.from(x);
    xp[j] = x[j] + h;
    const fp = checkAnswer(fn, "the function", yield { kind: "residual", x: xp }, m);
    if (m === undefined) {
      m = fp.length;
      jac = new Float64Array(m * n);
    }
    if (central) {
      const xm = Float64Array.from(x);
      xm[j] = x[j] - h;
      const fm = checkAnswer(fn, "the function", yield { kind: "residual", x: xm }, m);
      const s = 2 * h;
      for (let i = 0; i < m; i++) jac[i * n + j] = (fp[i] - fm[i]) / s;
    } else {
      const base = f0 as Float64Array;
      for (let i = 0; i < m; i++) jac[i * n + j] = (fp[i] - base[i]) / h;
    }
  }
  return jac;
}

/** Solve (A + mu diag(d)) h = -g over the index set `free` by Cholesky. Returns null if not positive definite. */
function dampedSolve(a: Float64Array, n: number, g: Float64Array, d: Float64Array, mu: number, free: number[]): Float64Array | null {
  const p = free.length;
  const l = new Float64Array(p * p);
  for (let i = 0; i < p; i++) {
    const fi = free[i];
    for (let j = 0; j <= i; j++) {
      const fj = free[j];
      let s = a[fi * n + fj];
      if (i === j) s += mu * d[fi];
      for (let k = 0; k < j; k++) s -= l[i * p + k] * l[j * p + k];
      if (i === j) {
        if (!(s > 0) || !Number.isFinite(s)) return null;
        l[i * p + i] = Math.sqrt(s);
      } else {
        l[i * p + j] = s / l[j * p + j];
      }
    }
  }
  const y = new Float64Array(p);
  for (let i = 0; i < p; i++) {
    let s = -g[free[i]];
    for (let k = 0; k < i; k++) s -= l[i * p + k] * y[k];
    y[i] = s / l[i * p + i];
  }
  for (let i = p - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < p; k++) s -= l[k * p + i] * y[k];
    y[i] = s / l[i * p + i];
  }
  const h = new Float64Array(n);
  for (let i = 0; i < p; i++) h[free[i]] = y[i];
  return h;
}

/** A = J^T J and g = J^T r for row-major J [m * n]. */
function normalEquations(jac: Float64Array, r: Float64Array, m: number, n: number): { a: Float64Array; g: Float64Array } {
  const a = new Float64Array(n * n);
  const g = new Float64Array(n);
  for (let i = 0; i < m; i++) {
    const row = i * n;
    const ri = r[i];
    for (let p = 0; p < n; p++) {
      const jp = jac[row + p];
      if (jp === 0) continue;
      g[p] += jp * ri;
      for (let q = p; q < n; q++) a[p * n + q] += jp * jac[row + q];
    }
  }
  for (let p = 0; p < n; p++) for (let q = 0; q < p; q++) a[p * n + q] = a[q * n + p];
  return { a, g };
}

function* lmCore(fn: string, x0: ArrayLike<number>, opts: LmOptionsAsync): Generator<LmRequest, LmResult, Float64Array> {
  const n = x0.length;
  const lower = toVector(fn, "lower", opts.lower, n, -Infinity);
  const upper = toVector(fn, "upper", opts.upper, n, Infinity);
  for (let j = 0; j < n; j++) {
    if (!Number.isFinite(x0[j])) throw new Error(`foundation.${fn}: x0[${j}] is not finite`);
    if (lower[j] > upper[j]) throw new Error(`foundation.${fn}: lower[${j}] > upper[${j}]`);
  }
  const fdStep = opts.fdStep ?? DEFAULT_FD_STEP;
  const maxIterations = opts.maxIterations ?? 100;
  if (!Number.isInteger(maxIterations) || maxIterations < 0)
    throw new Error(`foundation.${fn}: maxIterations must be a non-negative integer, got ${maxIterations}`);
  const tolX = opts.tolX ?? 1e-10;
  const tolCost = opts.tolCost ?? 1e-14;
  const tolGrad = opts.tolGrad ?? 1e-10;
  const lambda0 = opts.lambda0 ?? 1e-3;
  const maxStep = opts.maxStep ?? Infinity;
  if (!(maxStep > 0)) throw new Error(`foundation.${fn}: maxStep must be > 0, got ${maxStep}`);
  const useJacobian = opts.jacobian !== undefined;

  let evaluations = 0;
  let jacobianEvaluations = 0;
  let m = -1; // residual length, known after the first call

  const clip = (v: Float64Array): Float64Array => {
    for (let j = 0; j < n; j++) v[j] = Math.min(upper[j], Math.max(lower[j], v[j]));
    return v;
  };

  // Each sub-generator below yields requests and receives answers through the same channel.
  function* evalResidual(x: Float64Array): Generator<LmRequest, Float64Array, Float64Array> {
    evaluations += 1;
    return checkAnswer(fn, "the residual", yield { kind: "residual", x: Float64Array.from(x) }, m < 0 ? undefined : m);
  }

  function* evalJacobian(x: Float64Array, r: Float64Array): Generator<LmRequest, Float64Array, Float64Array> {
    let jac: Float64Array;
    if (useJacobian) {
      jacobianEvaluations += 1;
      jac = checkAnswer(fn, "the jacobian", yield { kind: "jacobian", x: Float64Array.from(x), r: Float64Array.from(r) }, m * n);
    } else {
      const fd = fdCore(fn, x, { step: fdStep, f0: r }, upper);
      let step = fd.next();
      while (!step.done) {
        evaluations += 1;
        const answer: Float64Array = yield step.value;
        step = fd.next(answer);
      }
      jac = step.value;
    }
    if (!allFinite(jac)) throw new Error(`foundation.${fn}: the Jacobian is not finite at x = [${Array.from(x).join(", ")}]`);
    return jac;
  }

  let x = clip(Float64Array.from(x0));
  let r = yield* evalResidual(x);
  m = r.length;
  if (!allFinite(r)) throw new Error(`foundation.${fn}: the residual at x0 is not finite`);
  let cost = halfSquare(r);
  let jac = yield* evalJacobian(x, r);
  let { a, g } = normalEquations(jac, r, m, n);

  const freeSet = (): number[] => {
    const free: number[] = [];
    for (let j = 0; j < n; j++) if (!((x[j] <= lower[j] && g[j] > 0) || (x[j] >= upper[j] && g[j] < 0))) free.push(j);
    return free;
  };
  const maxFreeGrad = (free: number[]): number => {
    let s = 0;
    for (const j of free) s = Math.max(s, Math.abs(g[j]));
    return s;
  };

  const g0 = maxFreeGrad(freeSet());
  let lambda = lambda0;
  let nu = 2;
  let it = 0;
  let reason: LmResult["reason"] = "maxIterations";
  const trace: LmIteration[] = [];
  const record = (accepted: boolean): void => {
    const rec: LmIteration = { iteration: it, x: Float64Array.from(x), cost, lambda, accepted };
    trace.push(rec);
    opts.onIteration?.(rec);
  };

  while (it < maxIterations) {
    const free = freeSet();
    if (maxFreeGrad(free) <= tolGrad * g0) {
      reason = "gradient";
      break;
    }
    it += 1;
    let maxDiag = 0;
    for (let j = 0; j < n; j++) maxDiag = Math.max(maxDiag, a[j * n + j]);
    const d = new Float64Array(n);
    for (let j = 0; j < n; j++) d[j] = maxDiag === 0 ? 1 : Math.max(a[j * n + j], 1e-12 * maxDiag);
    let h = dampedSolve(a, n, g, d, lambda, free);
    if (h === null) {
      lambda *= nu;
      nu *= 2;
      continue;
    }
    let hmax = 0;
    for (let j = 0; j < n; j++) hmax = Math.max(hmax, Math.abs(h[j]));
    if (hmax > maxStep) {
      const s = maxStep / hmax;
      for (let j = 0; j < n; j++) h[j] *= s;
    }
    const xNew = new Float64Array(n);
    for (let j = 0; j < n; j++) xNew[j] = x[j] + h[j];
    clip(xNew);
    h = new Float64Array(n);
    let hNorm = 0;
    let xNorm = 0;
    for (let j = 0; j < n; j++) {
      h[j] = xNew[j] - x[j];
      hNorm += h[j] * h[j];
      xNorm += x[j] * x[j];
    }
    if (Math.sqrt(hNorm) <= tolX * (Math.sqrt(xNorm) + tolX)) {
      reason = "step";
      break;
    }
    const rNew = yield* evalResidual(xNew);
    const costNew = allFinite(rNew) ? halfSquare(rNew) : Infinity;
    // Predicted reduction of the quadratic model: -(h . g) - 0.5 h^T A h.
    let hg = 0;
    let hah = 0;
    for (let p = 0; p < n; p++) {
      hg += h[p] * g[p];
      let s = 0;
      for (let q = 0; q < n; q++) s += a[p * n + q] * h[q];
      hah += h[p] * s;
    }
    const pred = -hg - 0.5 * hah;
    const rho = pred > 0 ? (cost - costNew) / pred : -1;
    if (rho > 0 && Number.isFinite(costNew)) {
      const dF = cost - costNew;
      x = xNew;
      r = rNew;
      cost = costNew;
      jac = yield* evalJacobian(x, r);
      ({ a, g } = normalEquations(jac, r, m, n));
      lambda *= Math.max(1 / 3, 1 - (2 * rho - 1) ** 3);
      nu = 2;
      record(true);
      if (dF <= tolCost * (cost + dF)) {
        reason = "cost";
        break;
      }
    } else {
      lambda *= nu;
      nu *= 2;
      record(false);
      if (lambda > 1e16) {
        reason = "stalled";
        break;
      }
    }
  }

  return {
    x,
    residual: r,
    cost,
    jacobian: jac,
    iterations: it,
    evaluations,
    jacobianEvaluations,
    converged: reason === "gradient" || reason === "step" || reason === "cost",
    reason,
    trace,
  };
}

/** Minimise 0.5 |residual(x)|^2 from x0 (clipped into [lower, upper]). Algorithm in docs/plans/foundation.md, 4.12. */
export function levenbergMarquardt(residual: (x: Float64Array) => Float64Array, x0: ArrayLike<number>, opts?: LmOptions): LmResult {
  const o = opts ?? {};
  const gen = lmCore("levenbergMarquardt", x0, o);
  let step = gen.next();
  while (!step.done) {
    const req = step.value;
    const answer = req.kind === "residual" ? residual(req.x) : (o.jacobian as NonNullable<LmOptions["jacobian"]>)(req.x, req.r);
    step = gen.next(answer);
  }
  return step.value;
}

/** As levenbergMarquardt, for a residual (and Jacobian) that may return a Promise. Bit-identical results. */
export async function levenbergMarquardtAsync(
  residual: (x: Float64Array) => Float64Array | Promise<Float64Array>,
  x0: ArrayLike<number>,
  opts?: LmOptionsAsync,
): Promise<LmResult> {
  const o = opts ?? {};
  const gen = lmCore("levenbergMarquardtAsync", x0, o);
  let step = gen.next();
  while (!step.done) {
    const req = step.value;
    const answer = req.kind === "residual" ? await residual(req.x) : await (o.jacobian as NonNullable<LmOptionsAsync["jacobian"]>)(req.x, req.r);
    step = gen.next(answer);
  }
  return step.value;
}

/** Finite-difference Jacobian of f at x, row-major [m * n]. Forward differences unless `central`. */
export function fdJacobian(
  f: (x: Float64Array) => Float64Array,
  x: ArrayLike<number>,
  opts?: { step?: number; central?: boolean; f0?: Float64Array },
): Float64Array {
  const gen = fdCore("fdJacobian", toVector("fdJacobian", "x", x, x.length, 0), opts ?? {});
  let step = gen.next();
  while (!step.done) step = gen.next(f(step.value.x));
  return step.value;
}

/** As fdJacobian, for a function that may return a Promise. Identical numbers. */
export async function fdJacobianAsync(
  f: (x: Float64Array) => Float64Array | Promise<Float64Array>,
  x: ArrayLike<number>,
  opts?: { step?: number; central?: boolean; f0?: Float64Array },
): Promise<Float64Array> {
  const gen = fdCore("fdJacobianAsync", toVector("fdJacobianAsync", "x", x, x.length, 0), opts ?? {});
  let step = gen.next();
  while (!step.done) step = gen.next(await f(step.value.x));
  return step.value;
}
