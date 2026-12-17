// General real eigenproblem: our balancing around ml-matrix's orthes + hqr2, then our own
// unpacking, normalisation and ordering. See docs/plans/foundation.md, 3.2 and 4.7.
import { EigenvalueDecomposition, Matrix } from "ml-matrix";
import type { CTensor } from "../../contracts";
import { balance } from "./internal-balance";
import { checkFinite, checkSquare } from "./internal-check";
import type { Eig, RMatrix } from "./types";

interface Raw {
  n: number;
  wr: Float64Array;
  wi: Float64Array;
  /** Row-major n x n eigenvector matrix of the balanced matrix, as hqr2 packs it. */
  v: Float64Array;
  d: Float64Array;
}

function decompose(fn: string, a: RMatrix): Raw {
  checkSquare(fn, a);
  checkFinite(fn, a.data);
  const n = a.rows;
  if (n === 0) return { n, wr: new Float64Array(0), wi: new Float64Array(0), v: new Float64Array(0), d: new Float64Array(0) };
  if (n === 1) return { n, wr: Float64Array.of(a.data[0]), wi: new Float64Array(1), v: Float64Array.of(1), d: Float64Array.of(1) };
  const copy = Float64Array.from(a.data);
  const d = balance(copy, n);
  const e = new EigenvalueDecomposition(Matrix.from1DArray(n, n, copy), { assumeSymmetric: false });
  const wr = Float64Array.from(e.realEigenvalues);
  const wi = Float64Array.from(e.imaginaryEigenvalues);
  const V = e.eigenvectorMatrix;
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) v[i * n + j] = V.get(i, j);
  return { n, wr, wi, v, d };
}

/** Order: real part descending; then |imaginary part| descending; then imaginary part descending. */
function order(wr: Float64Array, wi: Float64Array): number[] {
  const idx = Array.from({ length: wr.length }, (_, i) => i);
  idx.sort((p, q) => {
    if (wr[p] !== wr[q]) return wr[q] - wr[p];
    const ap = Math.abs(wi[p]);
    const aq = Math.abs(wi[q]);
    if (ap !== aq) return aq - ap;
    if (wi[p] !== wi[q]) return wi[q] - wi[p];
    return p - q;
  });
  return idx;
}

function valuesOf(raw: Raw, idx: number[]): CTensor {
  const n = raw.n;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    re[j] = raw.wr[idx[j]];
    im[j] = raw.wi[idx[j]];
  }
  return { shape: [n], re, im };
}

/**
 * Eigenvalues and right eigenvectors of a general real matrix.
 * Values: real part descending, ties by imaginary part, so values.re[0] is the spectral abscissa and a
 * conjugate pair is adjacent with the positive imaginary part first. Each vector has unit 2-norm and its
 * largest-modulus component (first on ties) is real and positive. Throws on non-finite input.
 */
export function eig(a: RMatrix): Eig {
  const raw = decompose("eig", a);
  const { n, wr, wi, v, d } = raw;
  // Unpack hqr2's real storage into complex columns, undo the balancing, normalise.
  const ur = new Float64Array(n * n);
  const ui = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    let cr: number;
    let ci: number;
    let sgn = 1;
    if (wi[j] === 0) {
      cr = j;
      ci = -1;
    } else if (wi[j] > 0) {
      cr = j;
      ci = j + 1;
    } else {
      cr = j - 1;
      ci = j;
      sgn = -1;
    }
    let norm = 0;
    for (let i = 0; i < n; i++) {
      const xr = v[i * n + cr] * d[i];
      const xi = ci < 0 ? 0 : sgn * v[i * n + ci] * d[i];
      ur[i * n + j] = xr;
      ui[i * n + j] = xi;
      norm += xr * xr + xi * xi;
    }
    norm = Math.sqrt(norm);
    // Largest-modulus component (first on ties) becomes real and positive.
    let kmax = 0;
    let mmax = -1;
    for (let i = 0; i < n; i++) {
      const mod = Math.hypot(ur[i * n + j], ui[i * n + j]);
      if (mod > mmax) {
        mmax = mod;
        kmax = i;
      }
    }
    if (mmax > 0 && norm > 0) {
      // Multiply by conj(x_k) / (|x_k| norm).
      const pr = ur[kmax * n + j] / (mmax * norm);
      const pi = -ui[kmax * n + j] / (mmax * norm);
      for (let i = 0; i < n; i++) {
        const xr = ur[i * n + j];
        const xi = ui[i * n + j];
        ur[i * n + j] = xr * pr - xi * pi;
        ui[i * n + j] = xr * pi + xi * pr;
      }
      ur[kmax * n + j] = mmax / norm;
      ui[kmax * n + j] = 0;
    }
  }
  const idx = order(wr, wi);
  const vr = new Float64Array(n * n);
  const vi = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    const s = idx[j];
    for (let i = 0; i < n; i++) {
      vr[i * n + j] = ur[i * n + s];
      vi[i * n + j] = ui[i * n + s];
    }
  }
  return { values: valuesOf(raw, idx), vectors: { shape: [n, n], re: vr, im: vi } };
}

/** Eigenvalues only, in the order of `eig`. */
export function eigvals(a: RMatrix): CTensor {
  const raw = decompose("eigvals", a);
  return valuesOf(raw, order(raw.wr, raw.wi));
}
