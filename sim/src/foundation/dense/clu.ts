// Complex LU, solves, inverse and determinant. See docs/plans/foundation.md, 3.2 and 4.4.
import type { CTensor } from "../../contracts";
import { checkCTensor, checkFinite, fail } from "./internal-check";
import { cluFactorInPlace, cluSolveInPlace } from "./internal-clu";
import type { CLU, Complex } from "./types";

function checkSquareC(fn: string, a: CTensor): number {
  checkCTensor(fn, a);
  if (a.shape.length !== 2 || a.shape[0] !== a.shape[1]) fail(fn, `matrix must be [n, n], got [${a.shape.join(", ")}]`);
  checkFinite(fn, a.re, "matrix (real part)");
  checkFinite(fn, a.im, "matrix (imaginary part)");
  return a.shape[0];
}

/** Complex LU with partial pivoting of a [n, n] tensor. Copies `a` unless `overwrite` is true. Never throws on singular. */
export function clu(a: CTensor, opts?: { overwrite?: boolean }): CLU {
  const n = checkSquareC("clu", a);
  if (opts?.overwrite === true) return cluFactorInPlace(a.re, a.im, n);
  return cluFactorInPlace(Float64Array.from(a.re), Float64Array.from(a.im), n);
}

/** Right-hand side as [n] or [n, k]: returns (k, copies of re/im, result shape). */
function rhsCopy(fn: string, b: CTensor, n: number): { k: number; re: Float64Array; im: Float64Array; shape: number[] } {
  checkCTensor(fn, b, "right-hand side");
  if (b.shape.length === 1) {
    if (b.shape[0] !== n) fail(fn, `right-hand side has shape [${b.shape.join(", ")}], expected [${n}] or [${n}, k]`);
  } else if (b.shape.length !== 2 || b.shape[0] !== n) {
    fail(fn, `right-hand side has shape [${b.shape.join(", ")}], expected [${n}] or [${n}, k]`);
  }
  checkFinite(fn, b.re, "right-hand side (real part)");
  checkFinite(fn, b.im, "right-hand side (imaginary part)");
  const k = b.shape.length === 1 ? 1 : b.shape[1];
  return { k, re: Float64Array.from(b.re), im: Float64Array.from(b.im), shape: b.shape.slice() };
}

/** Solve with a factorisation from `clu`; b is [n] or [n, k]. Throws if singular. */
export function cluSolve(f: CLU, b: CTensor): CTensor {
  if (f === null || typeof f !== "object" || !(f.re instanceof Float64Array) || f.re.length !== f.n * f.n)
    fail("cluSolve", "argument is not a complex LU factorisation");
  if (f.singular) fail("cluSolve", "matrix is singular");
  const r = rhsCopy("cluSolve", b, f.n);
  cluSolveInPlace(f, r.re, r.im, r.k);
  return { shape: r.shape, re: r.re, im: r.im };
}

/**
 * Complex linear solve.
 *  a [n, n] with b [n] or [n, k]: result has b's shape.
 *  a [F, n, n] with b [n, k] (shared) or [F, n, k] (stacked): result [F, n, k].
 */
export function csolve(a: CTensor, b: CTensor): CTensor {
  checkCTensor("csolve", a);
  checkCTensor("csolve", b, "right-hand side");
  if (a.shape.length === 2) {
    const n = checkSquareC("csolve", a);
    const f = cluFactorInPlace(Float64Array.from(a.re), Float64Array.from(a.im), n);
    if (f.singular) fail("csolve", "matrix is singular");
    const r = rhsCopy("csolve", b, n);
    cluSolveInPlace(f, r.re, r.im, r.k);
    return { shape: r.shape, re: r.re, im: r.im };
  }
  if (a.shape.length !== 3 || a.shape[1] !== a.shape[2])
    fail("csolve", `matrix must be [n, n] or [F, n, n], got [${a.shape.join(", ")}]`);
  checkFinite("csolve", a.re, "matrix (real part)");
  checkFinite("csolve", a.im, "matrix (imaginary part)");
  const F = a.shape[0];
  const n = a.shape[1];
  let k: number;
  let shared: boolean;
  if (b.shape.length === 2 && b.shape[0] === n) {
    k = b.shape[1];
    shared = true;
  } else if (b.shape.length === 3 && b.shape[0] === F && b.shape[1] === n) {
    k = b.shape[2];
    shared = false;
  } else {
    fail("csolve", `right-hand side has shape [${b.shape.join(", ")}], expected [${n}, k] or [${F}, ${n}, k]`);
  }
  checkFinite("csolve", b.re, "right-hand side (real part)");
  checkFinite("csolve", b.im, "right-hand side (imaginary part)");
  const nn = n * n;
  const nk = n * k;
  const outRe = new Float64Array(F * nk);
  const outIm = new Float64Array(F * nk);
  const sr = new Float64Array(nn);
  const si = new Float64Array(nn);
  for (let f = 0; f < F; f++) {
    sr.set(a.re.subarray(f * nn, (f + 1) * nn));
    si.set(a.im.subarray(f * nn, (f + 1) * nn));
    const fac = cluFactorInPlace(sr, si, n);
    if (fac.singular) fail("csolve", `matrix ${f} is singular`);
    const xr = outRe.subarray(f * nk, (f + 1) * nk);
    const xi = outIm.subarray(f * nk, (f + 1) * nk);
    if (shared) {
      xr.set(b.re);
      xi.set(b.im);
    } else {
      xr.set(b.re.subarray(f * nk, (f + 1) * nk));
      xi.set(b.im.subarray(f * nk, (f + 1) * nk));
    }
    cluSolveInPlace(fac, xr, xi, k);
  }
  return { shape: [F, n, k], re: outRe, im: outIm };
}

/** Inverse of [n, n] or of each slice of [F, n, n]. */
export function cinv(a: CTensor): CTensor {
  checkCTensor("cinv", a);
  const r = a.shape.length;
  if (!((r === 2 && a.shape[0] === a.shape[1]) || (r === 3 && a.shape[1] === a.shape[2])))
    fail("cinv", `matrix must be [n, n] or [F, n, n], got [${a.shape.join(", ")}]`);
  checkFinite("cinv", a.re, "matrix (real part)");
  checkFinite("cinv", a.im, "matrix (imaginary part)");
  const F = r === 2 ? 1 : a.shape[0];
  const n = a.shape[r - 1];
  const nn = n * n;
  const outRe = new Float64Array(F * nn);
  const outIm = new Float64Array(F * nn);
  const sr = new Float64Array(nn);
  const si = new Float64Array(nn);
  for (let f = 0; f < F; f++) {
    sr.set(a.re.subarray(f * nn, (f + 1) * nn));
    si.set(a.im.subarray(f * nn, (f + 1) * nn));
    const fac = cluFactorInPlace(sr, si, n);
    if (fac.singular) fail("cinv", r === 2 ? "matrix is singular" : `matrix ${f} is singular`);
    const xr = outRe.subarray(f * nn, (f + 1) * nn);
    const xi = outIm.subarray(f * nn, (f + 1) * nn);
    for (let i = 0; i < n; i++) xr[i * n + i] = 1;
    cluSolveInPlace(fac, xr, xi, n);
  }
  return { shape: a.shape.slice(), re: outRe, im: outIm };
}

/** Determinant of [n, n]; 0 if singular. */
export function cdet(a: CTensor): Complex {
  const n = checkSquareC("cdet", a);
  const f = cluFactorInPlace(Float64Array.from(a.re), Float64Array.from(a.im), n);
  if (f.singular) return { re: 0, im: 0 };
  let dr: number = f.sign;
  let di = 0;
  for (let k = 0; k < n; k++) {
    const ur = f.re[k * n + k];
    const ui = f.im[k * n + k];
    const t = dr * ur - di * ui;
    di = dr * ui + di * ur;
    dr = t;
  }
  return { re: dr, im: di };
}
