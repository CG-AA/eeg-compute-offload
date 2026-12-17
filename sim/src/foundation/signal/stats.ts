// Small statistics. See docs/plans/foundation.md, sections 3.2 and 4.13.

function nonEmpty(fn: string, x: ArrayLike<number>): number {
  const n = x.length;
  if (n === 0) throw new Error(`foundation.${fn}: input is empty`);
  return n;
}

export function mean(x: ArrayLike<number>): number {
  const n = nonEmpty("mean", x);
  let s = 0;
  for (let i = 0; i < n; i++) s += x[i];
  return s / n;
}

/** Sum of squared deviations over (n - ddof); ddof defaults to 1. Throws if n - ddof <= 0. */
export function variance(x: ArrayLike<number>, ddof = 1): number {
  const n = nonEmpty("variance", x);
  if (n - ddof <= 0) throw new Error(`foundation.variance: n - ddof must be > 0, got n = ${n}, ddof = ${ddof}`);
  const m = mean(x);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - m;
    s += d * d;
  }
  return s / (n - ddof);
}

export function std(x: ArrayLike<number>, ddof = 1): number {
  nonEmpty("std", x);
  return Math.sqrt(variance(x, ddof));
}

export function rms(x: ArrayLike<number>): number {
  const n = nonEmpty("rms", x);
  let s = 0;
  for (let i = 0; i < n; i++) s += x[i] * x[i];
  return Math.sqrt(s / n);
}

/** Quantile with linear interpolation between order statistics (numpy's default), 0 <= q <= 1. */
export function quantile(x: ArrayLike<number>, q: number): number {
  const n = nonEmpty("quantile", x);
  if (!(q >= 0 && q <= 1)) throw new Error(`foundation.quantile: q must be in [0, 1], got ${q}`);
  const s = Float64Array.from(x).sort();
  const h = (n - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, n - 1);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}

export function median(x: ArrayLike<number>): number {
  nonEmpty("median", x);
  return quantile(x, 0.5);
}

/**
 * Least-squares line y = slope x + intercept. Needs at least 2 points and non-constant x.
 * slopeStdErr is NaN for fewer than 3 points; r2 is 1 when y is constant (fitted exactly).
 */
export function linearFit(x: ArrayLike<number>, y: ArrayLike<number>): { slope: number; intercept: number; r2: number; slopeStdErr: number } {
  const n = x.length;
  if (y.length !== n) throw new Error(`foundation.linearFit: x and y must have equal length, got ${n} and ${y.length}`);
  if (n < 2) throw new Error(`foundation.linearFit: needs at least 2 points, got ${n}`);
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (!(sxx > 0)) throw new Error("foundation.linearFit: x is constant");
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  let slopeStdErr = NaN;
  if (n >= 3) {
    let ss = 0;
    for (let i = 0; i < n; i++) {
      const e = y[i] - (intercept + slope * x[i]);
      ss += e * e;
    }
    slopeStdErr = Math.sqrt(ss / (n - 2) / sxx);
  }
  return { slope, intercept, r2, slopeStdErr };
}

/** n points from start to stop, both included; the last value is exactly `stop`. n = 1 gives [start]. */
export function linspace(start: number, stop: number, n: number): Float64Array {
  if (!Number.isInteger(n) || n < 0) throw new Error(`foundation.linspace: n must be a non-negative integer, got ${n}`);
  const out = new Float64Array(n);
  if (n === 0) return out;
  if (n === 1) {
    out[0] = start;
    return out;
  }
  const span = stop - start;
  for (let k = 0; k < n - 1; k++) out[k] = start + (span * k) / (n - 1);
  out[n - 1] = stop;
  return out;
}
