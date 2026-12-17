// Small dense real matrix helpers for the frame package (row-major Float64Array). Not exported by the barrel.

/** C = A B, A is [r x k], B is [k x c]. */
export function matMul(A: ArrayLike<number>, r: number, k: number, B: ArrayLike<number>, c: number): Float64Array {
  const out = new Float64Array(r * c);
  for (let i = 0; i < r; i++) {
    const ai = i * k;
    const oi = i * c;
    for (let p = 0; p < k; p++) {
      const a = A[ai + p];
      if (a === 0) continue;
      const bp = p * c;
      for (let j = 0; j < c; j++) out[oi + j] += a * B[bp + j];
    }
  }
  return out;
}

/** C = A^T B, A is [k x r], B is [k x c]; result [r x c]. */
export function matTMul(A: ArrayLike<number>, k: number, r: number, B: ArrayLike<number>, c: number): Float64Array {
  const out = new Float64Array(r * c);
  for (let p = 0; p < k; p++) {
    const ap = p * r;
    const bp = p * c;
    for (let i = 0; i < r; i++) {
      const a = A[ap + i];
      if (a === 0) continue;
      const oi = i * c;
      for (let j = 0; j < c; j++) out[oi + j] += a * B[bp + j];
    }
  }
  return out;
}

/** T^T K T, K is [n x n], T is [n x m]; result [m x m]. */
export function congruence(T: ArrayLike<number>, n: number, m: number, K: ArrayLike<number>): Float64Array {
  return matTMul(T, n, m, matMul(K, n, n, T, m), m);
}

/** T^T f, T is [n x m], f has length n. */
export function transposeApply(T: ArrayLike<number>, n: number, m: number, f: ArrayLike<number>): Float64Array {
  const out = new Float64Array(m);
  for (let i = 0; i < n; i++) {
    const v = f[i];
    if (v === 0) continue;
    const ti = i * m;
    for (let j = 0; j < m; j++) out[j] += T[ti + j] * v;
  }
  return out;
}

/** A x, A is [r x c]. */
export function apply(A: ArrayLike<number>, r: number, c: number, x: ArrayLike<number>): Float64Array {
  const out = new Float64Array(r);
  for (let i = 0; i < r; i++) {
    let s = 0;
    const ai = i * c;
    for (let j = 0; j < c; j++) s += A[ai + j] * x[j];
    out[i] = s;
  }
  return out;
}

/** In place: A <- (A + A^T) / 2. */
export function symmetrise(A: Float64Array, n: number): void {
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const v = 0.5 * (A[i * n + j] + A[j * n + i]);
      A[i * n + j] = v;
      A[j * n + i] = v;
    }
  }
}

/** Rows `rows` and columns `cols` of the square [n x n] matrix A. */
export function subMatrix(A: ArrayLike<number>, n: number, rows: ArrayLike<number>, cols: ArrayLike<number>): Float64Array {
  const out = new Float64Array(rows.length * cols.length);
  for (let i = 0; i < rows.length; i++) {
    const ai = rows[i] * n;
    const oi = i * cols.length;
    for (let j = 0; j < cols.length; j++) out[oi + j] = A[ai + cols[j]];
  }
  return out;
}

export function norm3(v: ArrayLike<number>): number {
  return Math.hypot(v[0], v[1], v[2]);
}

export function cross(a: ArrayLike<number>, b: ArrayLike<number>): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
