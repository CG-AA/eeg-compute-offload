// Diagonal balancing (Parlett and Reinsch, Numer. Math. 13, 1969), scaling only, radix 2, no permutation.
// See docs/plans/foundation.md, 4.6. Not re-exported by index.ts.

/**
 * Scale the row-major n x n matrix `a` in place to D^-1 A D and return the diagonal d of D.
 * Every factor is a power of two, so the similarity is exact in floating point.
 * If x is an eigenvector of the balanced matrix, D x is one of A.
 */
export function balance(a: Float64Array, n: number): Float64Array {
  const d = new Float64Array(n).fill(1);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < n; i++) {
      let c = 0;
      let r = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        c += Math.abs(a[j * n + i]);
        r += Math.abs(a[i * n + j]);
      }
      if (c === 0 || r === 0) continue;
      const s = c + r;
      let f = 1;
      while (c < r / 2) {
        f *= 2;
        c *= 4;
      }
      while (c >= r * 2) {
        f /= 2;
        c /= 4;
      }
      if ((c + r) / f < 0.95 * s) {
        d[i] *= f;
        const g = 1 / f;
        for (let j = 0; j < n; j++) a[i * n + j] *= g;
        for (let j = 0; j < n; j++) a[j * n + i] *= f;
        changed = true;
      }
    }
  }
  return d;
}
