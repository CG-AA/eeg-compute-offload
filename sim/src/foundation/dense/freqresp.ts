// Frequency response of a real state-space model. See docs/plans/foundation.md, 4.5.
import type { CTensor } from "../../contracts";
import { checkFinite, checkRMatrix, checkSquare, fail } from "./internal-check";
import { cluFactorInPlace, cluSolveInPlace } from "./internal-clu";
import type { RMatrix } from "./types";

/** T[f] = C (i 2 pi f I - A)^-1 B. Returns [F, p, m] for A [n, n], B [n, m], C [p, n]; f in Hz. */
export function freqResponse(a: RMatrix, b: RMatrix, c: RMatrix, freqsHz: ArrayLike<number>): CTensor {
  checkSquare("freqResponse", a, "a");
  checkRMatrix("freqResponse", b, "b");
  checkRMatrix("freqResponse", c, "c");
  const n = a.rows;
  const m = b.cols;
  const p = c.rows;
  if (b.rows !== n) fail("freqResponse", `b has ${b.rows} rows, expected ${n}`);
  if (c.cols !== n) fail("freqResponse", `c has ${c.cols} columns, expected ${n}`);
  checkFinite("freqResponse", a.data, "a");
  checkFinite("freqResponse", b.data, "b");
  checkFinite("freqResponse", c.data, "c");
  checkFinite("freqResponse", freqsHz, "frequencies");
  const F = freqsHz.length;
  const nn = n * n;
  const nm = n * m;
  const pm = p * m;
  const zr = new Float64Array(nn);
  const zi = new Float64Array(nn);
  const xr = new Float64Array(nm);
  const xi = new Float64Array(nm);
  const outRe = new Float64Array(F * pm);
  const outIm = new Float64Array(F * pm);
  const ad = a.data;
  const cd = c.data;
  for (let f = 0; f < F; f++) {
    const w = 2 * Math.PI * freqsHz[f];
    for (let i = 0; i < nn; i++) zr[i] = -ad[i];
    zi.fill(0);
    for (let i = 0; i < n; i++) zi[i * n + i] = w;
    const fac = cluFactorInPlace(zr, zi, n);
    if (fac.singular) fail("freqResponse", `i 2 pi f is an eigenvalue of a at f = ${freqsHz[f]} Hz (singular)`);
    xr.set(b.data);
    xi.fill(0);
    cluSolveInPlace(fac, xr, xi, m);
    // T[f] = C X, C real.
    const o = f * pm;
    for (let i = 0; i < p; i++) {
      const ci = i * n;
      const ti = o + i * m;
      for (let q = 0; q < n; q++) {
        const cv = cd[ci + q];
        if (cv === 0) continue;
        const xq = q * m;
        for (let j = 0; j < m; j++) {
          outRe[ti + j] += cv * xr[xq + j];
          outIm[ti + j] += cv * xi[xq + j];
        }
      }
    }
  }
  return { shape: [F, p, m], re: outRe, im: outIm };
}
