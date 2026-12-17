// First-order state space of the operating system, and its poles (docs/plans/machine.md 3.3 and 4.8).
//
// State x = [q (n); q' (n); filter states z]. Followers without a lag are folded into K', C', M'
// (non-symmetric). Followers with lags are grouped by (source, lags); each group is one chain of unit-gain
// first-order filters z_1' = (e . q - z_1) / tau_1, z_j' = (z_(j-1) - z_j) / tau_j, and y_k = g_k z_last.
// The row of z_last in A has no entry on q', so y_k'' = g_k (row of z_last) A x never needs q''.
import type { CTensor } from "../../../contracts";
import { luSolve, eigGeneral } from "../num";
import type { LinearSystem, StateSpace } from "../types";
import { checkSystem, resolveGains } from "./common";

export function stateSpace(sys: LinearSystem, gains?: ArrayLike<number>): StateSpace {
  checkSystem(sys);
  const g = resolveGains(sys, gains);
  const n = sys.n;
  const nf = sys.followers.length;
  const nd = sys.drivers.length;

  // Filter chains, one per distinct (source, lags).
  const groupOf = new Map<string, { base: number; lags: readonly number[]; source: number }>();
  const lastState = new Int32Array(nf).fill(-1);
  let nz = 0;
  sys.followers.forEach((f, k) => {
    if (f.lags.length === 0) return;
    const key = `${f.source}|${f.lags.join(",")}`;
    let grp = groupOf.get(key);
    if (grp === undefined) {
      grp = { base: 2 * n + nz, lags: f.lags, source: f.source };
      groupOf.set(key, grp);
      nz += f.lags.length;
    }
    lastState[k] = grp.base + grp.lags.length - 1;
  });
  const N = 2 * n + nz;
  const A = new Float64Array(N * N);
  const B = new Float64Array(N * nd);
  const filterTau = new Float64Array(nz);

  // Rows of q: q' = q'.
  for (let i = 0; i < n; i++) A[i * N + n + i] = 1;
  // Rows of the filter states.
  for (const grp of groupOf.values()) {
    const e = sys.sources[grp.source];
    grp.lags.forEach((tau, j) => {
      const row = grp.base + j;
      filterTau[row - 2 * n] = tau;
      if (j === 0) {
        for (let c = 0; c < n; c++) A[row * N + c] = e[c] / tau;
      } else {
        A[row * N + row - 1] = 1 / tau;
      }
      A[row * N + row] = -1 / tau;
    });
  }

  // Folded matrices for followers without a lag.
  const Mp = Float64Array.from(sys.M);
  const Cp = Float64Array.from(sys.C);
  const Kp = Float64Array.from(sys.K);
  sys.followers.forEach((f, k) => {
    if (f.lags.length !== 0 || g[k] === 0) return;
    const e = sys.sources[f.source];
    for (let i = 0; i < n; i++) {
      const km = g[k] * f.kq[i];
      const cm = g[k] * f.cq[i];
      const mm = g[k] * f.mq[i];
      if (km === 0 && cm === 0 && mm === 0) continue;
      for (let j = 0; j < n; j++) {
        const ej = e[j];
        if (ej === 0) continue;
        Kp[i * n + j] += km * ej;
        Cp[i * n + j] += cm * ej;
        Mp[i * n + j] += mm * ej;
      }
    }
  });

  // Right-hand side of M' q'' = P x + Bd u, as [n x (N + nd)].
  const W = N + nd;
  const P = new Float64Array(n * W);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      P[i * W + j] = -Kp[i * n + j];
      P[i * W + n + j] = -Cp[i * n + j];
    }
    sys.drivers.forEach((b, d) => {
      P[i * W + N + d] = b[i];
    });
  }
  const R = new Float64Array(N);
  const RA = new Float64Array(N);
  sys.followers.forEach((f, k) => {
    if (f.lags.length === 0 || g[k] === 0) return;
    const zl = lastState[k];
    // R = row of z_last in A (entries on q and z only).
    for (let c = 0; c < N; c++) R[c] = A[zl * N + c];
    // RA = R A, using the rows of q (unit on q') and of z (filled above).
    RA.fill(0);
    for (let j = 0; j < N; j++) {
      const r = R[j];
      if (r === 0) continue;
      if (j < n) {
        RA[n + j] += r;
      } else {
        // j is a filter state (R has no q' entries).
        for (let c = 0; c < N; c++) RA[c] += r * A[j * N + c];
      }
    }
    const gk = g[k];
    for (let i = 0; i < n; i++) {
      const kq = gk * f.kq[i];
      const cq = gk * f.cq[i];
      const mq = gk * f.mq[i];
      if (kq === 0 && cq === 0 && mq === 0) continue;
      P[i * W + zl] -= kq;
      for (let c = 0; c < N; c++) P[i * W + c] -= cq * R[c] + mq * RA[c];
    }
  });
  if (n > 0) {
    const X = luSolve(Mp, n, P, W);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < N; c++) A[(n + i) * N + c] = X[i * W + c];
      for (let d = 0; d < nd; d++) B[(n + i) * nd + d] = X[i * W + N + d];
    }
  }

  // Stage displacement rows.
  const Y = new Float64Array(nf * N);
  sys.followers.forEach((f, k) => {
    if (f.lags.length === 0) {
      const e = sys.sources[f.source];
      for (let c = 0; c < n; c++) Y[k * N + c] = g[k] * e[c];
    } else {
      Y[k * N + lastState[k]] = g[k];
    }
  });

  return { n, nStates: N, nInputs: nd, A, B, Y, filterTau };
}

/** Eigenvalues of A [1/s]; vectors [nStates, nStates] (columns) when asked. */
export function poles(ss: StateSpace, wantVectors = false): { re: Float64Array; im: Float64Array; vectors?: CTensor } {
  const N = ss.nStates;
  const r = eigGeneral(ss.A, N, wantVectors);
  if (!wantVectors || r.vre === undefined || r.vim === undefined) return { re: r.re, im: r.im };
  return { re: r.re, im: r.im, vectors: { shape: [N, N], re: r.vre, im: r.vim } };
}
