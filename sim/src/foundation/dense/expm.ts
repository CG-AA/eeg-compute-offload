// Matrix exponential and exact zero-order-hold discretisation. See docs/plans/foundation.md, 4.9.
// Higham, "The scaling and squaring method for the matrix exponential revisited",
// SIAM J. Matrix Anal. Appl. 26 (2005): degree-13 Pade only, preceded by diagonal balancing.
import { balance } from "./internal-balance";
import { checkFinite, checkRMatrix, checkSquare, fail } from "./internal-check";
import { solve } from "./lu";
import { matmul } from "./rmatrix";
import type { RMatrix } from "./types";

const THETA13 = 5.371920351148152;
const B13 = [
  64764752532480000, 32382376266240000, 7771770303897600, 1187353796428800, 129060195264000, 10559470521600, 670442572800,
  33522128640, 1323241920, 40840800, 960960, 16380, 182, 1,
];

/** out = sum_i c_i * M_i (+ c_I * I), all n x n. */
function lincomb(n: number, terms: [number, Float64Array][], identityCoef: number): Float64Array {
  const out = new Float64Array(n * n);
  for (const [c, m] of terms) for (let i = 0; i < out.length; i++) out[i] += c * m[i];
  if (identityCoef !== 0) for (let i = 0; i < n; i++) out[i * n + i] += identityCoef;
  return out;
}

function expmCore(fn: string, a: RMatrix): RMatrix {
  checkSquare(fn, a);
  checkFinite(fn, a.data);
  const n = a.rows;
  if (n === 0) return { rows: 0, cols: 0, data: new Float64Array(0) };
  const B = Float64Array.from(a.data);
  const d = balance(B, n);
  let norm = 0;
  for (let j = 0; j < n; j++) {
    let c = 0;
    for (let i = 0; i < n; i++) c += Math.abs(B[i * n + j]);
    if (c > norm) norm = c;
  }
  const s = norm > THETA13 ? Math.max(0, Math.ceil(Math.log2(norm / THETA13))) : 0;
  if (s > 0) {
    const f = Math.pow(2, -s);
    for (let i = 0; i < B.length; i++) B[i] *= f;
  }
  const mat = (x: Float64Array): RMatrix => ({ rows: n, cols: n, data: x });
  const b = B13;
  const B2 = matmul(mat(B), mat(B)).data;
  const B4 = matmul(mat(B2), mat(B2)).data;
  const B6 = matmul(mat(B4), mat(B2)).data;
  const u1 = lincomb(n, [[b[13], B6], [b[11], B4], [b[9], B2]], 0);
  const u2 = matmul(mat(B6), mat(u1)).data;
  const u3 = lincomb(n, [[1, u2], [b[7], B6], [b[5], B4], [b[3], B2]], b[1]);
  const U = matmul(mat(B), mat(u3)).data;
  const v1 = lincomb(n, [[b[12], B6], [b[10], B4], [b[8], B2]], 0);
  const v2 = matmul(mat(B6), mat(v1)).data;
  const V = lincomb(n, [[1, v2], [b[6], B6], [b[4], B4], [b[2], B2]], b[0]);
  const P = new Float64Array(n * n);
  const Q = new Float64Array(n * n);
  for (let i = 0; i < P.length; i++) {
    P[i] = V[i] + U[i];
    Q[i] = V[i] - U[i];
  }
  let R = solve(mat(Q), mat(P));
  for (let k = 0; k < s; k++) R = matmul(R, R);
  const out = R.data;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i * n + j] = (out[i * n + j] * d[i]) / d[j];
  return { rows: n, cols: n, data: out };
}

/** Matrix exponential of a square finite matrix. */
export function expm(a: RMatrix): RMatrix {
  return expmCore("expm", a);
}

/**
 * Exact zero-order-hold discretisation of x' = A x + B u over a step dt (seconds):
 * x[k+1] = ad x[k] + bd u[k]. Built from expm([[A dt, B dt], [0, 0]]).
 */
export function c2d(a: RMatrix, b: RMatrix, dt: number): { ad: RMatrix; bd: RMatrix } {
  checkSquare("c2d", a, "a");
  checkRMatrix("c2d", b, "b");
  const n = a.rows;
  const m = b.cols;
  if (b.rows !== n) fail("c2d", `b has ${b.rows} rows, expected ${n}`);
  if (typeof dt !== "number" || !Number.isFinite(dt) || !(dt > 0)) fail("c2d", `dt must be a finite number > 0, got ${dt}`);
  checkFinite("c2d", a.data, "a");
  checkFinite("c2d", b.data, "b");
  const N = n + m;
  const big = new Float64Array(N * N);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) big[i * N + j] = a.data[i * n + j] * dt;
    for (let j = 0; j < m; j++) big[i * N + n + j] = b.data[i * m + j] * dt;
  }
  const e = expmCore("c2d", { rows: N, cols: N, data: big }).data;
  const ad = new Float64Array(n * n);
  const bd = new Float64Array(n * m);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) ad[i * n + j] = e[i * N + j];
    for (let j = 0; j < m; j++) bd[i * m + j] = e[i * N + n + j];
  }
  return { ad: { rows: n, cols: n, data: ad }, bd: { rows: n, cols: m, data: bd } };
}
