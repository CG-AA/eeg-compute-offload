// Thin SVD (ml-matrix, Golub-Kahan), least squares and pseudo-inverse. See docs/plans/foundation.md, 3.2 and 4.8.
import { Matrix, SingularValueDecomposition } from "ml-matrix";
import { checkFinite, checkRMatrix, fail } from "./internal-check";
import type { RMatrix, Svd } from "./types";

const EPS = 2.220446049250313e-16;

function core(fn: string, a: RMatrix): Svd {
  checkRMatrix(fn, a);
  checkFinite(fn, a.data);
  const m = a.rows;
  const n = a.cols;
  const k = Math.min(m, n);
  if (k === 0) {
    return { u: { rows: m, cols: 0, data: new Float64Array(0) }, s: new Float64Array(0), v: { rows: n, cols: 0, data: new Float64Array(0) } };
  }
  const d = new SingularValueDecomposition(Matrix.from1DArray(m, n, a.data), { autoTranspose: true });
  const U = d.leftSingularVectors;
  const V = d.rightSingularVectors;
  const sAll = d.diagonal;
  if (U.rows !== m || U.columns < k || V.rows !== n || V.columns < k || sAll.length < k)
    fail(fn, "internal error: unexpected SVD shapes");
  const u = new Float64Array(m * k);
  for (let i = 0; i < m; i++) for (let j = 0; j < k; j++) u[i * k + j] = U.get(i, j);
  const v = new Float64Array(n * k);
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) v[i * k + j] = V.get(i, j);
  const s = new Float64Array(k);
  for (let j = 0; j < k; j++) s[j] = Math.abs(sAll[j]);
  return { u: { rows: m, cols: k, data: u }, s, v: { rows: n, cols: k, data: v } };
}

/** Thin SVD a = u diag(s) v^T; k = min(rows, cols); s descending. */
export function svd(a: RMatrix): Svd {
  return core("svd", a);
}

/** Singular values, descending. */
export function singularValues(a: RMatrix): Float64Array {
  return core("singularValues", a).s;
}

function checkRcond(fn: string, rcond: number | undefined, a: RMatrix): number {
  if (rcond === undefined) return Math.max(a.rows, a.cols) * EPS;
  if (!Number.isFinite(rcond) || rcond < 0) fail(fn, `rcond must be a finite number >= 0, got ${rcond}`);
  return rcond;
}

/** Reciprocals of the singular values above the cut-off rcond * s[0], 0 below. */
function invertedS(s: Float64Array, rcond: number): Float64Array {
  const out = new Float64Array(s.length);
  if (s.length === 0) return out;
  const cut = rcond * s[0];
  for (let i = 0; i < s.length; i++) out[i] = s[i] > cut ? 1 / s[i] : 0;
  return out;
}

/** Minimum-norm least squares through the SVD, as numpy.linalg.lstsq. b is [rows] or [rows, k]. */
export function lstsq(a: RMatrix, b: Float64Array, rcond?: number): Float64Array;
export function lstsq(a: RMatrix, b: RMatrix, rcond?: number): RMatrix;
export function lstsq(a: RMatrix, b: Float64Array | RMatrix, rcond?: number): Float64Array | RMatrix {
  const r = checkRcond("lstsq", rcond, a);
  const { u, s, v } = core("lstsq", a);
  const m = a.rows;
  const n = a.cols;
  const k = s.length;
  let bd: Float64Array;
  let nb: number;
  if (b instanceof Float64Array) {
    if (b.length !== m) fail("lstsq", `right-hand side has length ${b.length}, expected ${m}`);
    bd = b;
    nb = 1;
  } else {
    checkRMatrix("lstsq", b, "right-hand side");
    if (b.rows !== m) fail("lstsq", `right-hand side has ${b.rows} rows, expected ${m}`);
    bd = b.data;
    nb = b.cols;
  }
  checkFinite("lstsq", bd, "right-hand side");
  const si = invertedS(s, r);
  // c = diag(si) U^T b, [k, nb]
  const c = new Float64Array(k * nb);
  for (let i = 0; i < m; i++)
    for (let q = 0; q < k; q++) {
      const uiq = u.data[i * k + q];
      for (let j = 0; j < nb; j++) c[q * nb + j] += uiq * bd[i * nb + j];
    }
  for (let q = 0; q < k; q++) for (let j = 0; j < nb; j++) c[q * nb + j] *= si[q];
  // x = V c, [n, nb]
  const x = new Float64Array(n * nb);
  for (let i = 0; i < n; i++)
    for (let q = 0; q < k; q++) {
      const viq = v.data[i * k + q];
      for (let j = 0; j < nb; j++) x[i * nb + j] += viq * c[q * nb + j];
    }
  return b instanceof Float64Array ? x : { rows: n, cols: nb, data: x };
}

/** Moore-Penrose pseudo-inverse V diag(1/s or 0) U^T, [cols, rows]. */
export function pinv(a: RMatrix, rcond?: number): RMatrix {
  const r = checkRcond("pinv", rcond, a);
  const { u, s, v } = core("pinv", a);
  const m = a.rows;
  const n = a.cols;
  const k = s.length;
  const si = invertedS(s, r);
  const out = new Float64Array(n * m);
  for (let i = 0; i < n; i++)
    for (let q = 0; q < k; q++) {
      const w = v.data[i * k + q] * si[q];
      if (w === 0) continue;
      for (let j = 0; j < m; j++) out[i * m + j] += w * u.data[j * k + q];
    }
  return { rows: n, cols: m, data: out };
}
