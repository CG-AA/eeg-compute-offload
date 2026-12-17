// Cholesky factorisation a = L L^T and solves with it. See docs/plans/foundation.md, 4.2.
import { checkFinite, checkRMatrix, checkSquare, fail } from "./internal-check";
import type { RMatrix } from "./types";

/** Lower triangular L with a = L L^T. Reads the lower triangle of a only. Throws if not positive definite. */
export function cholesky(a: RMatrix): RMatrix {
  checkSquare("cholesky", a);
  const n = a.rows;
  const src = a.data;
  const l = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    const rj = j * n;
    let s = src[rj + j];
    for (let k = 0; k < j; k++) s -= l[rj + k] * l[rj + k];
    if (!(s > 0) || !Number.isFinite(s)) fail("cholesky", `matrix is not positive definite (pivot ${j})`);
    const d = Math.sqrt(s);
    l[rj + j] = d;
    for (let i = j + 1; i < n; i++) {
      const ri = i * n;
      let t = src[ri + j];
      for (let k = 0; k < j; k++) t -= l[ri + k] * l[rj + k];
      l[ri + j] = t / d;
    }
  }
  return { rows: n, cols: n, data: l };
}

/** Solve (L L^T) x = b given the lower factor L from `cholesky`. */
export function choleskySolve(l: RMatrix, b: Float64Array): Float64Array;
export function choleskySolve(l: RMatrix, b: RMatrix): RMatrix;
export function choleskySolve(l: RMatrix, b: Float64Array | RMatrix): Float64Array | RMatrix {
  checkSquare("choleskySolve", l, "l");
  const n = l.rows;
  let x: Float64Array;
  let k: number;
  if (b instanceof Float64Array) {
    if (b.length !== n) fail("choleskySolve", `right-hand side has length ${b.length}, expected ${n}`);
    x = Float64Array.from(b);
    k = 1;
  } else {
    checkRMatrix("choleskySolve", b, "right-hand side");
    if (b.rows !== n) fail("choleskySolve", `right-hand side has ${b.rows} rows, expected ${n}`);
    x = Float64Array.from(b.data);
    k = b.cols;
  }
  checkFinite("choleskySolve", x, "right-hand side");
  const m = l.data;
  for (let i = 0; i < n; i++) {
    if (!(m[i * n + i] !== 0)) fail("choleskySolve", `factor has a zero diagonal at ${i}`);
  }
  // Forward: L y = b.
  for (let i = 0; i < n; i++) {
    const ri = i * k;
    const mi = i * n;
    for (let q = 0; q < i; q++) {
      const v = m[mi + q];
      if (v === 0) continue;
      const rq = q * k;
      for (let j = 0; j < k; j++) x[ri + j] -= v * x[rq + j];
    }
    const d = 1 / m[mi + i];
    for (let j = 0; j < k; j++) x[ri + j] *= d;
  }
  // Backward: L^T x = y.
  for (let i = n - 1; i >= 0; i--) {
    const ri = i * k;
    for (let q = i + 1; q < n; q++) {
      const v = m[q * n + i];
      if (v === 0) continue;
      const rq = q * k;
      for (let j = 0; j < k; j++) x[ri + j] -= v * x[rq + j];
    }
    const d = 1 / m[i * n + i];
    for (let j = 0; j < k; j++) x[ri + j] *= d;
  }
  return b instanceof Float64Array ? x : { rows: n, cols: k, data: x };
}
