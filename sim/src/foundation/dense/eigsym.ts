// Symmetric and generalised symmetric eigenproblems. See docs/plans/foundation.md, 3.2 and 4.8.
import { EigenvalueDecomposition, Matrix } from "ml-matrix";
import { cholesky } from "./cholesky";
import { checkFinite, checkSquare, fail } from "./internal-check";
import type { EigSym, RMatrix } from "./types";

function symmetrised(a: Float64Array, n: number): Float64Array {
  const s = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    s[i * n + i] = a[i * n + i];
    for (let j = i + 1; j < n; j++) {
      const v = 0.5 * (a[i * n + j] + a[j * n + i]);
      s[i * n + j] = v;
      s[j * n + i] = v;
    }
  }
  return s;
}

/** In each column the largest-magnitude component (first on ties) is made positive. */
function signRule(x: Float64Array, n: number, k: number): void {
  for (let j = 0; j < k; j++) {
    let best = -1;
    let at = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.abs(x[i * k + j]);
      if (v > best) {
        best = v;
        at = i;
      }
    }
    if (x[at * k + j] < 0) for (let i = 0; i < n; i++) x[i * k + j] = -x[i * k + j];
  }
}

/** Eigen-decomposition of an already symmetric row-major matrix. Values ascending, vectors as columns. */
function symmetricCore(s: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  if (n === 0) return { values: new Float64Array(0), vectors: new Float64Array(0) };
  if (n === 1) return { values: Float64Array.of(s[0]), vectors: Float64Array.of(1) };
  const e = new EigenvalueDecomposition(Matrix.from1DArray(n, n, s), { assumeSymmetric: true });
  const raw = e.realEigenvalues;
  const V = e.eigenvectorMatrix;
  // tql2 returns ascending values; sort anyway (stable) so the contract never depends on it.
  const idx = Array.from({ length: n }, (_, i) => i).sort((p, q) => raw[p] - raw[q] || p - q);
  const values = new Float64Array(n);
  const vectors = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    values[j] = raw[idx[j]];
    for (let i = 0; i < n; i++) vectors[i * n + j] = V.get(i, idx[j]);
  }
  signRule(vectors, n, n);
  return { values, vectors };
}

/** Symmetric eigenproblem on (a + a^T) / 2. Values ascending; columns orthonormal; largest component of each positive. */
export function eigSym(a: RMatrix): EigSym {
  checkSquare("eigSym", a);
  checkFinite("eigSym", a.data);
  const n = a.rows;
  const { values, vectors } = symmetricCore(symmetrised(a.data, n), n);
  return { values, vectors: { rows: n, cols: n, data: vectors } };
}

/**
 * K x = lambda M x with M positive definite (both symmetrised first). Values ascending; X^T M X = I;
 * X^T K X = diag(values); largest component of each column positive.
 */
export function eigSymGen(k: RMatrix, m: RMatrix): EigSym {
  checkSquare("eigSymGen", k, "k");
  checkSquare("eigSymGen", m, "m");
  if (k.rows !== m.rows) fail("eigSymGen", `k is ${k.rows} x ${k.rows} but m is ${m.rows} x ${m.rows}`);
  checkFinite("eigSymGen", k.data, "k");
  checkFinite("eigSymGen", m.data, "m");
  const n = k.rows;
  const K = symmetrised(k.data, n);
  const M = symmetrised(m.data, n);
  // 1. Unit-diagonal scaling S = diag(1 / sqrt(M_ii)).
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const mii = M[i * n + i];
    if (!(mii > 0)) fail("eigSymGen", "m is not positive definite");
    s[i] = 1 / Math.sqrt(mii);
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const f = s[i] * s[j];
      K[i * n + j] *= f;
      M[i * n + j] *= f;
    }
  // 2. M' = L L^T.
  let L: Float64Array;
  try {
    L = cholesky({ rows: n, cols: n, data: M }).data;
  } catch {
    fail("eigSymGen", "m is not positive definite");
  }
  // 3. C = L^-1 K' L^-T: W = L^-1 K', then C = L^-1 W^T.
  const W = forwardSolve(L, K, n);
  const Wt = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) Wt[j * n + i] = W[i * n + j];
  const C = symmetrised(forwardSolve(L, Wt, n), n);
  // 4. Standard symmetric problem.
  const { values, vectors: Y } = symmetricCore(C, n);
  // 5. X = S L^-T Y.
  const X = backSolveTransposed(L, Y, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) X[i * n + j] *= s[i];
  signRule(X, n, n);
  return { values, vectors: { rows: n, cols: n, data: X } };
}

/** L^-1 B for lower triangular L [n, n] and B [n, n], row-major. */
function forwardSolve(L: Float64Array, B: Float64Array, n: number): Float64Array {
  const x = Float64Array.from(B);
  for (let i = 0; i < n; i++) {
    const ri = i * n;
    for (let q = 0; q < i; q++) {
      const l = L[ri + q];
      if (l === 0) continue;
      const rq = q * n;
      for (let j = 0; j < n; j++) x[ri + j] -= l * x[rq + j];
    }
    const d = 1 / L[ri + i];
    for (let j = 0; j < n; j++) x[ri + j] *= d;
  }
  return x;
}

/** L^-T B for lower triangular L [n, n] and B [n, n], row-major. */
function backSolveTransposed(L: Float64Array, B: Float64Array, n: number): Float64Array {
  const x = Float64Array.from(B);
  for (let i = n - 1; i >= 0; i--) {
    const ri = i * n;
    for (let q = i + 1; q < n; q++) {
      const l = L[q * n + i];
      if (l === 0) continue;
      const rq = q * n;
      for (let j = 0; j < n; j++) x[ri + j] -= l * x[rq + j];
    }
    const d = 1 / L[ri + i];
    for (let j = 0; j < n; j++) x[ri + j] *= d;
  }
  return x;
}
