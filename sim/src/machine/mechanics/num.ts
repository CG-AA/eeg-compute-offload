// Adapter over the foundation numerics (docs/plans/machine.md section 3.2). All machine code calls
// dense linear algebra through these functions only. Matrices are dense row-major Float64Array.
//
// Bindings: cholSolve -> foundation cholesky/choleskySolve; luSolve -> foundation lu/luSolve;
// symEigGen -> foundation eigSymGen; eigGeneral -> foundation eig/eigvals; expm -> foundation expm.
// csolveInPlace is implemented here: foundation's in-place complex LU is internal to it (not in its
// index.ts), and its public cluSolve copies the right-hand side.
import {
  cholesky,
  choleskySolve,
  eig,
  eigSymGen,
  eigvals,
  expm as foundationExpm,
  lu,
  luSolve as foundationLuSolve,
} from "../../foundation";
import type { RMatrix } from "../../foundation";
import { MechanicsError } from "./errors";

function mat(rows: number, cols: number, data: Float64Array): RMatrix {
  return { rows, cols, data };
}

function checkSize(fn: string, a: ArrayLike<number>, expected: number, what: string): void {
  if (a.length !== expected) throw new MechanicsError("bad-size", `${fn}: ${what} has length ${a.length}, expected ${expected}`);
}

function checkFiniteArray(fn: string, a: ArrayLike<number>, what: string): void {
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i])) throw new MechanicsError("non-finite", `${fn}: ${what} has a non-finite entry at ${i}`);
  }
}

/** Solve A X = B for symmetric positive definite A (Cholesky). B is [n x nrhs]. Throws MechanicsError("not-positive-definite"). */
export function cholSolve(A: Float64Array, n: number, B: Float64Array, nrhs: number): Float64Array {
  checkSize("cholSolve", A, n * n, "A");
  checkSize("cholSolve", B, n * nrhs, "B");
  checkFiniteArray("cholSolve", A, "A");
  checkFiniteArray("cholSolve", B, "B");
  if (n === 0) return new Float64Array(0);
  let L: RMatrix;
  try {
    L = cholesky(mat(n, n, A));
  } catch (e) {
    throw new MechanicsError("not-positive-definite", `cholSolve: ${(e as Error).message}`);
  }
  return choleskySolve(L, mat(n, nrhs, B)).data;
}

/** General real solve, LU with partial pivoting. Throws MechanicsError("singular"). */
export function luSolve(A: Float64Array, n: number, B: Float64Array, nrhs: number): Float64Array {
  checkSize("luSolve", A, n * n, "A");
  checkSize("luSolve", B, n * nrhs, "B");
  checkFiniteArray("luSolve", A, "A");
  checkFiniteArray("luSolve", B, "B");
  if (n === 0) return new Float64Array(0);
  const f = lu(mat(n, n, A));
  if (f.singular) throw new MechanicsError("singular", `luSolve: the ${n} x ${n} matrix is singular`);
  return foundationLuSolve(f, mat(n, nrhs, B)).data;
}

/** K v = lambda M v, K symmetric, M symmetric positive definite. Ascending lambda. Vectors in columns, v^T M v = 1.
 *  Algorithm if absent: M = L L^T, standard symmetric eigenproblem of L^-1 K L^-T, back-transform. */
export function symEigGen(K: Float64Array, M: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  checkSize("symEigGen", K, n * n, "K");
  checkSize("symEigGen", M, n * n, "M");
  checkFiniteArray("symEigGen", K, "K");
  checkFiniteArray("symEigGen", M, "M");
  if (n === 0) return { values: new Float64Array(0), vectors: new Float64Array(0) };
  try {
    const r = eigSymGen(mat(n, n, K), mat(n, n, M));
    return { values: r.values, vectors: r.vectors.data };
  } catch (e) {
    throw new MechanicsError("not-positive-definite", `symEigGen: ${(e as Error).message}`);
  }
}

/** Eigenvalues (and right eigenvectors as columns, when asked) of a general real matrix. */
export function eigGeneral(
  A: Float64Array,
  n: number,
  wantVectors: boolean,
): { re: Float64Array; im: Float64Array; vre?: Float64Array; vim?: Float64Array } {
  checkSize("eigGeneral", A, n * n, "A");
  checkFiniteArray("eigGeneral", A, "A");
  if (n === 0) {
    const z = new Float64Array(0);
    return wantVectors ? { re: z, im: z, vre: z, vim: z } : { re: z, im: z };
  }
  if (wantVectors) {
    const r = eig(mat(n, n, A));
    return { re: r.values.re, im: r.values.im, vre: r.vectors.re, vim: r.vectors.im };
  }
  const v = eigvals(mat(n, n, A));
  return { re: v.re, im: v.im };
}

/** Matrix exponential. */
export function expm(A: Float64Array, n: number): Float64Array {
  checkSize("expm", A, n * n, "A");
  checkFiniteArray("expm", A, "A");
  if (n === 0) return new Float64Array(0);
  return foundationExpm(mat(n, n, A)).data;
}

/** Complex solve in place, LU with partial pivoting on |re| + |im|, no allocation in the call.
 *  A is [n x n], B is [n x nrhs]; on return B holds X. A is destroyed. Throws MechanicsError("singular").
 *  Use foundation's routine only if it works on these buffers without allocating; otherwise implement here (about 60 lines). */
export function csolveInPlace(Are: Float64Array, Aim: Float64Array, n: number, Bre: Float64Array, Bim: Float64Array, nrhs: number): void {
  if (Are.length < n * n || Aim.length < n * n || Bre.length < n * nrhs || Bim.length < n * nrhs) {
    throw new MechanicsError("bad-size", `csolveInPlace: buffers too short for n = ${n}, nrhs = ${nrhs}`);
  }
  // Forward elimination with row swaps applied to A and B at once (no pivot array needed).
  for (let k = 0; k < n; k++) {
    const rk = k * n;
    let p = k;
    let best = Math.abs(Are[rk + k]) + Math.abs(Aim[rk + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(Are[i * n + k]) + Math.abs(Aim[i * n + k]);
      if (v > best) {
        best = v;
        p = i;
      }
    }
    if (!(best > 0) || !Number.isFinite(best)) {
      throw new MechanicsError("singular", `csolveInPlace: the ${n} x ${n} complex matrix is singular (pivot ${k})`);
    }
    if (p !== k) {
      const rp = p * n;
      for (let j = k; j < n; j++) {
        let t = Are[rk + j];
        Are[rk + j] = Are[rp + j];
        Are[rp + j] = t;
        t = Aim[rk + j];
        Aim[rk + j] = Aim[rp + j];
        Aim[rp + j] = t;
      }
      const bk = k * nrhs;
      const bp = p * nrhs;
      for (let j = 0; j < nrhs; j++) {
        let t = Bre[bk + j];
        Bre[bk + j] = Bre[bp + j];
        Bre[bp + j] = t;
        t = Bim[bk + j];
        Bim[bk + j] = Bim[bp + j];
        Bim[bp + j] = t;
      }
    }
    // 1 / pivot.
    const pr = Are[rk + k];
    const pi = Aim[rk + k];
    const den = pr * pr + pi * pi;
    const ir = pr / den;
    const ii = -pi / den;
    for (let i = k + 1; i < n; i++) {
      const ri = i * n;
      const ar = Are[ri + k];
      const ai = Aim[ri + k];
      if (ar === 0 && ai === 0) continue;
      const lr = ar * ir - ai * ii;
      const li = ar * ii + ai * ir;
      for (let j = k + 1; j < n; j++) {
        const ur = Are[rk + j];
        const ui = Aim[rk + j];
        Are[ri + j] -= lr * ur - li * ui;
        Aim[ri + j] -= lr * ui + li * ur;
      }
      const bi = i * nrhs;
      const bk = k * nrhs;
      for (let j = 0; j < nrhs; j++) {
        const ur = Bre[bk + j];
        const ui = Bim[bk + j];
        Bre[bi + j] -= lr * ur - li * ui;
        Bim[bi + j] -= lr * ui + li * ur;
      }
    }
  }
  // Back substitution.
  for (let i = n - 1; i >= 0; i--) {
    const ri = i * n;
    const bi = i * nrhs;
    for (let q = i + 1; q < n; q++) {
      const ar = Are[ri + q];
      const ai = Aim[ri + q];
      if (ar === 0 && ai === 0) continue;
      const bq = q * nrhs;
      for (let j = 0; j < nrhs; j++) {
        const xr = Bre[bq + j];
        const xi = Bim[bq + j];
        Bre[bi + j] -= ar * xr - ai * xi;
        Bim[bi + j] -= ar * xi + ai * xr;
      }
    }
    const pr = Are[ri + i];
    const pi = Aim[ri + i];
    const den = pr * pr + pi * pi;
    const ir = pr / den;
    const ii = -pi / den;
    for (let j = 0; j < nrhs; j++) {
      const xr = Bre[bi + j];
      const xi = Bim[bi + j];
      Bre[bi + j] = xr * ir - xi * ii;
      Bim[bi + j] = xr * ii + xi * ir;
    }
  }
}
