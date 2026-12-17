// Complex LU kernels on split re/im arrays, shared by clu.ts and freqresp.ts. Not re-exported.
// See docs/plans/foundation.md, 4.4. No function calls and no allocation inside the elimination loops.
import type { CLU } from "./types";

/**
 * Factor the row-major n x n complex matrix (re, im) in place with partial pivoting
 * (pivot = largest |re| + |im|). Never throws: an exactly zero pivot sets `singular`.
 */
export function cluFactorInPlace(re: Float64Array, im: Float64Array, n: number): CLU {
  const piv = new Int32Array(n);
  let sign: 1 | -1 = 1;
  let singular = false;
  for (let k = 0; k < n; k++) {
    const kr = k * n;
    let p = k;
    let best = Math.abs(re[kr + k]) + Math.abs(im[kr + k]);
    for (let i = k + 1; i < n; i++) {
      const o = i * n + k;
      const v = Math.abs(re[o]) + Math.abs(im[o]);
      if (v > best) {
        best = v;
        p = i;
      }
    }
    piv[k] = p;
    if (p !== k) {
      const pr = p * n;
      for (let j = 0; j < n; j++) {
        const tr = re[kr + j];
        re[kr + j] = re[pr + j];
        re[pr + j] = tr;
        const ti = im[kr + j];
        im[kr + j] = im[pr + j];
        im[pr + j] = ti;
      }
      sign = sign === 1 ? -1 : 1;
    }
    const pr = re[kr + k];
    const pi = im[kr + k];
    if (pr === 0 && pi === 0) {
      singular = true;
      continue;
    }
    // Reciprocal of the pivot, Smith's formula (no overflow).
    let ir: number;
    let ii: number;
    if (Math.abs(pr) >= Math.abs(pi)) {
      const t = pi / pr;
      const d = pr + pi * t;
      ir = 1 / d;
      ii = -t / d;
    } else {
      const t = pr / pi;
      const d = pr * t + pi;
      ir = t / d;
      ii = -1 / d;
    }
    for (let i = k + 1; i < n; i++) {
      const row = i * n;
      const ar = re[row + k];
      const ai = im[row + k];
      const lr = ar * ir - ai * ii;
      const li = ar * ii + ai * ir;
      re[row + k] = lr;
      im[row + k] = li;
      if (lr === 0 && li === 0) continue;
      for (let j = k + 1; j < n; j++) {
        const ur = re[kr + j];
        const ui = im[kr + j];
        re[row + j] -= lr * ur - li * ui;
        im[row + j] -= lr * ui + li * ur;
      }
    }
  }
  let pivotRatio = n === 0 ? 1 : 0;
  if (!singular && n > 0) {
    let lo = Infinity;
    let hi = 0;
    for (let k = 0; k < n; k++) {
      const v = Math.abs(re[k * n + k]) + Math.abs(im[k * n + k]);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    pivotRatio = lo / hi;
  }
  return { n, re, im, piv, sign, singular, pivotRatio };
}

/**
 * Solve in place for a row-major [n, k] right-hand side block (xr, xi), given a non-singular
 * factorisation. All k columns are processed together (contiguous inner loop).
 */
export function cluSolveInPlace(f: CLU, xr: Float64Array, xi: Float64Array, k: number): void {
  const { n, re, im, piv } = f;
  for (let i = 0; i < n; i++) {
    const p = piv[i];
    if (p !== i) {
      const ri = i * k;
      const rp = p * k;
      for (let j = 0; j < k; j++) {
        const tr = xr[ri + j];
        xr[ri + j] = xr[rp + j];
        xr[rp + j] = tr;
        const ti = xi[ri + j];
        xi[ri + j] = xi[rp + j];
        xi[rp + j] = ti;
      }
    }
  }
  // Forward: unit lower triangle.
  for (let i = 1; i < n; i++) {
    const ri = i * k;
    const mi = i * n;
    for (let q = 0; q < i; q++) {
      const lr = re[mi + q];
      const li = im[mi + q];
      if (lr === 0 && li === 0) continue;
      const rq = q * k;
      for (let j = 0; j < k; j++) {
        const vr = xr[rq + j];
        const vi = xi[rq + j];
        xr[ri + j] -= lr * vr - li * vi;
        xi[ri + j] -= lr * vi + li * vr;
      }
    }
  }
  // Backward: upper triangle.
  for (let i = n - 1; i >= 0; i--) {
    const ri = i * k;
    const mi = i * n;
    for (let q = i + 1; q < n; q++) {
      const ur = re[mi + q];
      const ui = im[mi + q];
      if (ur === 0 && ui === 0) continue;
      const rq = q * k;
      for (let j = 0; j < k; j++) {
        const vr = xr[rq + j];
        const vi = xi[rq + j];
        xr[ri + j] -= ur * vr - ui * vi;
        xi[ri + j] -= ur * vi + ui * vr;
      }
    }
    const pr = re[mi + i];
    const pi = im[mi + i];
    let ir: number;
    let ii: number;
    if (Math.abs(pr) >= Math.abs(pi)) {
      const t = pi / pr;
      const d = pr + pi * t;
      ir = 1 / d;
      ii = -t / d;
    } else {
      const t = pr / pi;
      const d = pr * t + pi;
      ir = t / d;
      ii = -1 / d;
    }
    for (let j = 0; j < k; j++) {
      const vr = xr[ri + j];
      const vi = xi[ri + j];
      xr[ri + j] = vr * ir - vi * ii;
      xi[ri + j] = vr * ii + vi * ir;
    }
  }
}
