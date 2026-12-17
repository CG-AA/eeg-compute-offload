// Real dense matrices, row-major. See docs/plans/foundation.md, sections 0 and 3.2.
import { checkDim, checkRMatrix, fail } from "./internal-check";
import type { RMatrix } from "./types";

/** rows x cols matrix of zeros, or a copy of `data` (length rows * cols). */
export function rmat(rows: number, cols: number, data?: ArrayLike<number>): RMatrix {
  checkDim("rmat", rows, "rows");
  checkDim("rmat", cols, "cols");
  const out = new Float64Array(rows * cols);
  if (data !== undefined) {
    if (data === null || typeof data.length !== "number") fail("rmat", "data must be array-like");
    if (data.length !== rows * cols) fail("rmat", `data has length ${data.length}, expected ${rows} x ${cols} = ${rows * cols}`);
    for (let i = 0; i < out.length; i++) out[i] = data[i];
  }
  return { rows, cols, data: out };
}

/** number[][] (rows) -> RMatrix. Ragged input throws; [] is 0 x 0. */
export function rmatFromRows(rows: ArrayLike<ArrayLike<number>>): RMatrix {
  const m = rows.length;
  if (m === 0) return { rows: 0, cols: 0, data: new Float64Array(0) };
  const n = rows[0].length;
  const out = new Float64Array(m * n);
  for (let i = 0; i < m; i++) {
    const r = rows[i];
    if (r.length !== n) fail("rmatFromRows", `row ${i} has length ${r.length}, expected ${n}`);
    for (let j = 0; j < n; j++) out[i * n + j] = r[j];
  }
  return { rows: m, cols: n, data: out };
}

/** RMatrix -> number[][] (rows). */
export function rmatToRows(a: RMatrix): number[][] {
  checkRMatrix("rmatToRows", a);
  const out: number[][] = [];
  for (let i = 0; i < a.rows; i++) out.push(Array.from(a.data.subarray(i * a.cols, (i + 1) * a.cols)));
  return out;
}

/** n x n identity. */
export function eye(n: number): RMatrix {
  checkDim("eye", n, "n");
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) out[i * n + i] = 1;
  return { rows: n, cols: n, data: out };
}

/** Square diagonal matrix with diagonal `v`. */
export function diag(v: ArrayLike<number>): RMatrix {
  const n = v.length;
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) out[i * n + i] = v[i];
  return { rows: n, cols: n, data: out };
}

export function transpose(a: RMatrix): RMatrix {
  checkRMatrix("transpose", a);
  const { rows: m, cols: n, data } = a;
  const out = new Float64Array(m * n);
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) out[j * m + i] = data[i * n + j];
  return { rows: n, cols: m, data: out };
}

/** Matrix product a [m, k] times b [k, n]. */
export function matmul(a: RMatrix, b: RMatrix): RMatrix {
  checkRMatrix("matmul", a, "a");
  checkRMatrix("matmul", b, "b");
  if (a.cols !== b.rows) fail("matmul", `inner dimensions differ: ${a.rows} x ${a.cols} times ${b.rows} x ${b.cols}`);
  const m = a.rows;
  const k = a.cols;
  const n = b.cols;
  const ad = a.data;
  const bd = b.data;
  const c = new Float64Array(m * n);
  for (let i = 0; i < m; i++) {
    const ci = i * n;
    for (let q = 0; q < k; q++) {
      const aiq = ad[i * k + q];
      const bq = q * n;
      for (let j = 0; j < n; j++) c[ci + j] += aiq * bd[bq + j];
    }
  }
  return { rows: m, cols: n, data: c };
}

/** Matrix times vector. */
export function matvec(a: RMatrix, x: ArrayLike<number>): Float64Array {
  checkRMatrix("matvec", a);
  if (x.length !== a.cols) fail("matvec", `vector has length ${x.length}, expected ${a.cols}`);
  const m = a.rows;
  const n = a.cols;
  const d = a.data;
  const out = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    let s = 0;
    const r = i * n;
    for (let j = 0; j < n; j++) s += d[r + j] * x[j];
    out[i] = s;
  }
  return out;
}

function elementwise(fn: string, a: RMatrix, b: RMatrix, sign: 1 | -1): RMatrix {
  checkRMatrix(fn, a, "a");
  checkRMatrix(fn, b, "b");
  if (a.rows !== b.rows || a.cols !== b.cols) fail(fn, `shapes differ: ${a.rows} x ${a.cols} and ${b.rows} x ${b.cols}`);
  const out = new Float64Array(a.data.length);
  for (let i = 0; i < out.length; i++) out[i] = a.data[i] + sign * b.data[i];
  return { rows: a.rows, cols: a.cols, data: out };
}

export function add(a: RMatrix, b: RMatrix): RMatrix {
  return elementwise("add", a, b, 1);
}

export function sub(a: RMatrix, b: RMatrix): RMatrix {
  return elementwise("sub", a, b, -1);
}

export function scale(a: RMatrix, s: number): RMatrix {
  checkRMatrix("scale", a);
  const out = new Float64Array(a.data.length);
  for (let i = 0; i < out.length; i++) out[i] = a.data[i] * s;
  return { rows: a.rows, cols: a.cols, data: out };
}

export function dot(x: ArrayLike<number>, y: ArrayLike<number>): number {
  if (x.length !== y.length) fail("dot", `lengths differ: ${x.length} and ${y.length}`);
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * y[i];
  return s;
}

/** Euclidean norm of a vector. */
export function norm2(x: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s);
}

/** Frobenius norm of a matrix. */
export function normFro(a: RMatrix): number {
  checkRMatrix("normFro", a);
  return norm2(a.data);
}
