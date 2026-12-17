// Real LU with partial pivoting and what is built on it. See docs/plans/foundation.md, 3.2 and 4.1.
import { checkFinite, checkRMatrix, checkSquare, fail } from "./internal-check";
import type { LU, RMatrix } from "./types";

/** Doolittle LU with partial pivoting of a square matrix. Never throws on a singular matrix. */
export function lu(a: RMatrix): LU {
  checkSquare("lu", a);
  checkFinite("lu", a.data);
  return factor(a.data, a.rows);
}

function factor(src: Float64Array, n: number): LU {
  const m = Float64Array.from(src);
  const piv = new Int32Array(n);
  let sign: 1 | -1 = 1;
  let singular = false;
  for (let k = 0; k < n; k++) {
    let p = k;
    let best = Math.abs(m[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(m[i * n + k]);
      if (v > best) {
        best = v;
        p = i;
      }
    }
    piv[k] = p;
    if (p !== k) {
      const rk = k * n;
      const rp = p * n;
      for (let j = 0; j < n; j++) {
        const t = m[rk + j];
        m[rk + j] = m[rp + j];
        m[rp + j] = t;
      }
      sign = sign === 1 ? -1 : 1;
    }
    const kr = k * n;
    const pivot = m[kr + k];
    if (pivot === 0) {
      singular = true;
      continue;
    }
    const inv = 1 / pivot;
    for (let i = k + 1; i < n; i++) {
      const row = i * n;
      const l = m[row + k] * inv;
      m[row + k] = l;
      if (l === 0) continue;
      for (let j = k + 1; j < n; j++) m[row + j] -= l * m[kr + j];
    }
  }
  let pivotRatio = 0;
  if (!singular && n > 0) {
    let lo = Infinity;
    let hi = 0;
    for (let k = 0; k < n; k++) {
      const v = Math.abs(m[k * n + k]);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    pivotRatio = lo / hi;
  } else if (n === 0) {
    pivotRatio = 1;
  }
  return { n, lu: m, piv, sign, singular, pivotRatio };
}

/** Solve in place on a row-major [n, k] block x (already a copy of the right-hand side). */
function solveInPlace(f: LU, x: Float64Array, k: number): void {
  const { n, lu: m, piv } = f;
  // Row swaps, in the order they were made.
  for (let i = 0; i < n; i++) {
    const p = piv[i];
    if (p !== i) {
      const ri = i * k;
      const rp = p * k;
      for (let j = 0; j < k; j++) {
        const t = x[ri + j];
        x[ri + j] = x[rp + j];
        x[rp + j] = t;
      }
    }
  }
  // Forward substitution with the unit lower triangle.
  for (let i = 1; i < n; i++) {
    const ri = i * k;
    const mi = i * n;
    for (let q = 0; q < i; q++) {
      const l = m[mi + q];
      if (l === 0) continue;
      const rq = q * k;
      for (let j = 0; j < k; j++) x[ri + j] -= l * x[rq + j];
    }
  }
  // Back substitution with the upper triangle.
  for (let i = n - 1; i >= 0; i--) {
    const ri = i * k;
    const mi = i * n;
    for (let q = i + 1; q < n; q++) {
      const u = m[mi + q];
      if (u === 0) continue;
      const rq = q * k;
      for (let j = 0; j < k; j++) x[ri + j] -= u * x[rq + j];
    }
    // Divide (not multiply by a reciprocal) so that a diagonal system is solved exactly.
    const d = m[mi + i];
    for (let j = 0; j < k; j++) x[ri + j] /= d;
  }
}

function checkFactor(fn: string, f: LU): void {
  if (f === null || typeof f !== "object" || !(f.lu instanceof Float64Array) || f.lu.length !== f.n * f.n)
    fail(fn, "argument is not an LU factorisation");
}

/** Shared by luSolve, solve, inv. `fn` names the public function for error messages. */
function solveWith(fn: string, f: LU, b: Float64Array | RMatrix): Float64Array | RMatrix {
  if (f.singular) fail(fn, "matrix is singular");
  const n = f.n;
  if (b instanceof Float64Array) {
    if (b.length !== n) fail(fn, `right-hand side has length ${b.length}, expected ${n}`);
    checkFinite(fn, b, "right-hand side");
    const x = Float64Array.from(b);
    solveInPlace(f, x, 1);
    return x;
  }
  checkRMatrix(fn, b, "right-hand side");
  if (b.rows !== n) fail(fn, `right-hand side has ${b.rows} rows, expected ${n}`);
  checkFinite(fn, b.data, "right-hand side");
  const x = Float64Array.from(b.data);
  solveInPlace(f, x, b.cols);
  return { rows: n, cols: b.cols, data: x };
}

/** Solve with a factorisation from `lu`. Throws if it is singular. */
export function luSolve(f: LU, b: Float64Array): Float64Array;
export function luSolve(f: LU, b: RMatrix): RMatrix;
export function luSolve(f: LU, b: Float64Array | RMatrix): Float64Array | RMatrix {
  checkFactor("luSolve", f);
  return solveWith("luSolve", f, b);
}

/** a x = b (vector) or a X = B (B is [n, k]). */
export function solve(a: RMatrix, b: Float64Array): Float64Array;
export function solve(a: RMatrix, b: RMatrix): RMatrix;
export function solve(a: RMatrix, b: Float64Array | RMatrix): Float64Array | RMatrix {
  checkSquare("solve", a);
  checkFinite("solve", a.data);
  return solveWith("solve", factor(a.data, a.rows), b);
}

export function inv(a: RMatrix): RMatrix {
  checkSquare("inv", a);
  checkFinite("inv", a.data);
  const n = a.rows;
  const f = factor(a.data, n);
  if (f.singular) fail("inv", "matrix is singular");
  const x = new Float64Array(n * n);
  for (let i = 0; i < n; i++) x[i * n + i] = 1;
  solveInPlace(f, x, n);
  return { rows: n, cols: n, data: x };
}

/** Determinant; 0 if singular. May overflow to +-Infinity: use slogdet then. */
export function det(a: RMatrix): number {
  checkSquare("det", a);
  checkFinite("det", a.data);
  const f = factor(a.data, a.rows);
  if (f.singular) return 0;
  let d: number = f.sign;
  for (let k = 0; k < f.n; k++) d *= f.lu[k * f.n + k];
  return d;
}

/** Sign and log of the absolute determinant, as numpy.linalg.slogdet. */
export function slogdet(a: RMatrix): { sign: number; logabsdet: number } {
  checkSquare("slogdet", a);
  checkFinite("slogdet", a.data);
  const f = factor(a.data, a.rows);
  if (f.singular) return { sign: 0, logabsdet: -Infinity };
  let sign: number = f.sign;
  let logabsdet = 0;
  for (let k = 0; k < f.n; k++) {
    const u = f.lu[k * f.n + k];
    if (u < 0) sign = -sign;
    logabsdet += Math.log(Math.abs(u));
  }
  return { sign, logabsdet };
}
