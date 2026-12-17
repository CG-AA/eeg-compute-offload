// Numerics adapter: the only file of the target category that imports foundation (plan 4.12).
// Every need of plan 4.12 is met by foundation; no fallback is written here.
import { createRng, csolve, eig, eigvals, rmat, solve } from "../../foundation";

/** X = A^-1 B for real A [n, n] and B [n, m], row-major. Throws if A is singular. */
export function solveReal(A: Float64Array, n: number, B: Float64Array, m: number): Float64Array {
  return solve(rmat(n, n, A), rmat(n, m, B)).data;
}

/** X = A^-1 B for complex A [n, n] and B [n, m], split real and imaginary parts, row-major. */
export function solveComplex(
  Are: Float64Array,
  Aim: Float64Array,
  n: number,
  Bre: Float64Array,
  Bim: Float64Array,
  m: number,
): { re: Float64Array; im: Float64Array } {
  const x = csolve({ shape: [n, n], re: Are, im: Aim }, { shape: [n, m], re: Bre, im: Bim });
  return { re: x.re, im: x.im };
}

/**
 * Eigenvalues and right eigenvectors of a real non-symmetric matrix [n, n], row-major.
 * Eigenvalue k is (re[k], im[k]); its eigenvector is column k of the row-major n*n arrays vecRe, vecIm.
 */
export function eigReal(A: Float64Array, n: number): { re: Float64Array; im: Float64Array; vecRe: Float64Array; vecIm: Float64Array } {
  const e = eig(rmat(n, n, A));
  return { re: e.values.re, im: e.values.im, vecRe: e.vectors.re, vecIm: e.vectors.im };
}

/** Eigenvalues only of a real matrix [n, n], row-major. */
export function eigvalsReal(A: Float64Array, n: number): { re: Float64Array; im: Float64Array } {
  const v = eigvals(rmat(n, n, A));
  return { re: v.re, im: v.im };
}

/** Seeded standard-normal generator. */
export function normalRng(seed: number): () => number {
  const rng = createRng(seed);
  return () => rng.normal();
}
