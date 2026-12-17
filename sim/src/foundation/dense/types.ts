// Types of the dense package. See docs/plans/foundation.md, section 0.
import type { CTensor } from "../../contracts";

/** Real matrix, row-major. */
export interface RMatrix {
  readonly rows: number;
  readonly cols: number;
  readonly data: Float64Array;
}

/** One complex number. */
export interface Complex {
  readonly re: number;
  readonly im: number;
}

/** Real LU factorisation with partial pivoting (unit lower and upper triangle in one array). */
export interface LU {
  readonly n: number;
  readonly lu: Float64Array;
  readonly piv: Int32Array;
  readonly sign: 1 | -1;
  readonly singular: boolean;
  /** min|u_kk| / max|u_kk|; 0 when singular. A warning sign, not a condition number. */
  readonly pivotRatio: number;
}

/** Complex LU factorisation with partial pivoting, split real and imaginary parts. */
export interface CLU {
  readonly n: number;
  readonly re: Float64Array;
  readonly im: Float64Array;
  readonly piv: Int32Array;
  readonly sign: 1 | -1;
  readonly singular: boolean;
  readonly pivotRatio: number;
}

/** General eigen-decomposition: values [n]; vectors [n, n], column j belongs to values[j]. */
export interface Eig {
  readonly values: CTensor;
  readonly vectors: CTensor;
}

/** Symmetric eigen-decomposition: values ascending, vectors as columns. */
export interface EigSym {
  readonly values: Float64Array;
  readonly vectors: RMatrix;
}

/** Thin SVD: u [m, k], s [k] descending, v [n, k], k = min(m, n). */
export interface Svd {
  readonly u: RMatrix;
  readonly s: Float64Array;
  readonly v: RMatrix;
}
