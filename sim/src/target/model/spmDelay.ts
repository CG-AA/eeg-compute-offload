// Port of spm_dcm_delay (plan 4.8): SPM's delay operator Q, returned as Jd = Q J0 and Bd = Q B
// (the products spm_dcm_mtf.m:88-89 forms). Line numbers refer to spm_dcm_delay.m.
import { RM_STEP, RM_TOL, SPM_DELAY_ORDER, SPM_INV_REG } from "./constants";
import { solveReal } from "./numerics";
import type { Lin, SpmDelayInfo } from "./types";

export interface SpmDelayResult {
  readonly Jd: Float64Array;
  readonly Bd: Float64Array;
  readonly info: SpmDelayInfo;
}

/** Largest absolute row sum (MATLAB norm(X, Inf)). NaN entries make it NaN, as in MATLAB. */
export function normInf(X: Float64Array, n: number, m: number = n): number {
  let best = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    const o = i * m;
    for (let j = 0; j < m; j++) s += Math.abs(X[o + j]);
    if (s > best || Number.isNaN(s)) best = s;
    if (Number.isNaN(best)) return NaN;
  }
  return best;
}

/** Dense C = A B that keeps IEEE semantics for 0 * Inf and 0 * NaN (no skipping of zeros). */
function matmulDense(A: Float64Array, B: Float64Array, n: number, k: number, m: number): Float64Array {
  const C = new Float64Array(n * m);
  for (let i = 0; i < n; i++) {
    const ci = i * m;
    const ai = i * k;
    for (let p = 0; p < k; p++) {
      const a = A[ai + p];
      const bp = p * m;
      for (let j = 0; j < m; j++) C[ci + j] += a * B[bp + j];
    }
  }
  return C;
}

function allFinite(x: Float64Array): boolean {
  for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) return false;
  return true;
}

/** Jd, Bd from X = [J | B] solved against a matrix: Jd = Q X_J, Bd = Q X_B. */
function splitProduct(Q: Float64Array, X: Float64Array, n: number, U: number): { Jd: Float64Array; Bd: Float64Array } {
  const P = matmulDense(Q, X, n, n, n + U);
  const Jd = new Float64Array(n * n);
  const Bd = new Float64Array(n * U);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) Jd[i * n + j] = P[i * (n + U) + j];
    for (let u = 0; u < U; u++) Bd[i * U + u] = P[i * (n + U) + n + u];
  }
  return { Jd, Bd };
}

function joinJB(J: Float64Array, B: Float64Array, n: number, U: number): Float64Array {
  const X = new Float64Array(n * (n + U));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) X[i * (n + U) + j] = J[i * n + j];
    for (let u = 0; u < U; u++) X[i * (n + U) + n + u] = B[i * U + u];
  }
  return X;
}

/**
 * SPM's delay operator for J = lin.J, B = lin.B and the delay matrix D (spmDelayMatrix).
 * order 0: first-order operator Q = (I + D o J)^-1 (spm_dcm_delay.m:127-130).
 * Otherwise the Robbins-Monro solution of the 256-term series (spm_dcm_delay.m:134-175).
 * Never throws on non-convergence: `info` says what happened.
 */
export function spmDelay(lin: Lin, D: Float64Array, order: number = SPM_DELAY_ORDER): SpmDelayResult {
  const n = lin.n;
  const U = lin.inputs;
  const J = lin.J;
  const nn = n * n;
  if (order === 0) {
    // Q = inv(I + D.*J); Jd = Q J; Bd = Q B                             :128
    const M = new Float64Array(nn);
    for (let i = 0; i < nn; i++) M[i] = D[i] * J[i];
    for (let i = 0; i < n; i++) M[i * n + i] += 1;
    const X = solveReal(M, n, joinJB(J, lin.B, n, U), n + U);
    const Jd = new Float64Array(nn);
    const Bd = new Float64Array(n * U);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) Jd[i * n + j] = X[i * (n + U) + j];
      for (let u = 0; u < U; u++) Bd[i * U + u] = X[i * (n + U) + n + u];
    }
    return { Jd, Bd, info: { outerIterations: 0, innerMax: 0, converged: true, finite: allFinite(Jd) && allFinite(Bd), tol: 0 } };
  }

  // D = -D; QJ = (I - D.*J) \ J; TOL = norm(QJ, Inf) * 1e-6            :134-137
  const Dm = new Float64Array(nn);
  for (let i = 0; i < nn; i++) Dm[i] = -D[i];
  const M = new Float64Array(nn);
  for (let i = 0; i < nn; i++) M[i] = -(Dm[i] * J[i]);
  for (let i = 0; i < n; i++) M[i * n + i] += 1;
  let QJ = solveReal(M, n, J, n);
  const TOL = normInf(QJ, n) * RM_TOL;

  // Sparse structure of J: Dn{k} = (D.^k) .* J has it (plan 4.8).
  const rowStart = new Int32Array(n + 1);
  const cols: number[] = [];
  const jv: number[] = [];
  for (let i = 0; i < n; i++) {
    rowStart[i] = cols.length;
    for (let j = 0; j < n; j++) {
      if (J[i * n + j] !== 0) {
        cols.push(j);
        jv.push(J[i * n + j]);
      }
    }
  }
  rowStart[n] = cols.length;
  const nnz = cols.length;
  const dmNz = new Float64Array(nnz);
  for (let i = 0; i < n; i++) for (let e = rowStart[i]; e < rowStart[i + 1]; e++) dmNz[e] = Dm[i * n + cols[e]];
  // Entries of D where J == 0 matter only through IEEE rules: (D.^k) there can overflow to Inf, and Inf * 0 = NaN
  // poisons the whole row of dQ, which spm_dcm_delay.m:159 then sets to 0. Track that per row.
  let canOverflow = false;
  for (let i = 0; i < nn; i++) if (J[i] === 0 && Math.abs(Dm[i]) > 1) canOverflow = true;

  // Dn{k}, built lazily: values on the nonzeros of J, and rows poisoned by Inf * 0.   :138-143
  const DnVals: Float64Array[] = [];
  const DnPoison: (Uint8Array | null)[] = [];
  const DnDense: (Float64Array | null)[] = [];
  let dnNz = new Float64Array(nnz).fill(1);
  let dnFull: Float64Array | null = canOverflow ? new Float64Array(nn).fill(1) : null;
  const ensureDn = (k: number): void => {
    while (DnVals.length <= k) {
      const next = new Float64Array(nnz);
      for (let e = 0; e < nnz; e++) next[e] = dnNz[e] * dmNz[e];
      dnNz = next;
      const vals = new Float64Array(nnz);
      for (let e = 0; e < nnz; e++) vals[e] = dnNz[e] * jv[e];
      DnVals.push(vals);
      if (dnFull) {
        const f = new Float64Array(nn);
        for (let i = 0; i < nn; i++) f[i] = dnFull[i] * Dm[i];
        dnFull = f;
        let poison: Uint8Array | null = null;
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            if (J[i * n + j] === 0 && !Number.isFinite(f[i * n + j])) {
              poison ??= new Uint8Array(n);
              poison[i] = 1;
            }
          }
        }
        DnPoison.push(poison);
      } else {
        DnPoison.push(null);
      }
      DnDense.push(null);
    }
  };
  const denseDn = (k: number): Float64Array => {
    let d = DnDense[k];
    if (!d) {
      d = new Float64Array(nn);
      // (D.^(k+1)) .* J with IEEE semantics everywhere; recomputed by repeated products as :141 does.
      let p = new Float64Array(nn).fill(1);
      for (let q = 0; q <= k; q++) {
        const r = new Float64Array(nn);
        for (let i = 0; i < nn; i++) r[i] = p[i] * Dm[i];
        p = r;
      }
      for (let i = 0; i < nn; i++) d[i] = p[i] * J[i];
      DnDense[k] = d;
    }
    return d;
  };

  const identity = new Float64Array(nn);
  for (let i = 0; i < n; i++) identity[i * n + i] = 1;

  let Q: Float64Array = J.slice();
  let converged = false;
  let outer = 0;
  let innerMax = 0;
  for (let it = 0; it < SPM_DELAY_ORDER; it++) {
    outer = it + 1;
    let QJn: Float64Array = identity; //                                :151
    Q = J.slice(); //                                                    :152
    for (let k = 0; k < SPM_DELAY_ORDER; k++) {
      // QJn = QJn*QJ/n                                                   :157
      const prod = matmulDense(QJn, QJ, n, n, n);
      const denom = k + 1;
      for (let i = 0; i < nn; i++) prod[i] /= denom;
      QJn = prod;
      // dQ = Dn{n}*QJn                                                   :158
      ensureDn(k);
      let dQ: Float64Array;
      if (!allFinite(QJn)) {
        dQ = matmulDense(denseDn(k), QJn, n, n, n);
      } else {
        dQ = new Float64Array(nn);
        const vals = DnVals[k];
        for (let i = 0; i < n; i++) {
          const oi = i * n;
          for (let e = rowStart[i]; e < rowStart[i + 1]; e++) {
            const a = vals[e];
            const ob = cols[e] * n;
            for (let j = 0; j < n; j++) dQ[oi + j] += a * QJn[ob + j];
          }
        }
        const poison = DnPoison[k];
        if (poison) for (let i = 0; i < n; i++) if (poison[i]) for (let j = 0; j < n; j++) dQ[i * n + j] = NaN;
      }
      // dQ(isnan(dQ)) = 0; Q = Q + dQ                                    :159-160
      for (let i = 0; i < nn; i++) {
        if (Number.isNaN(dQ[i])) dQ[i] = 0;
        Q[i] += dQ[i];
      }
      innerMax = Math.max(innerMax, k + 1);
      if (normInf(dQ, n) < TOL) break; //                                :164
    }
    // QJ = QJ*(1 - a) + Q*a; break if norm(QJ - Q, Inf) < TOL          :170-172
    const next = new Float64Array(nn);
    for (let i = 0; i < nn; i++) next[i] = QJ[i] * (1 - RM_STEP) + Q[i] * RM_STEP;
    QJ = next;
    const diff = new Float64Array(nn);
    for (let i = 0; i < nn; i++) diff[i] = QJ[i] - Q[i];
    if (normInf(diff, n) < TOL) {
      converged = true;
      break;
    }
  }
  // Q = Q * spm_inv(J, exp(-16)) = Q (J + exp(-16) I)^-1; then Jd = Q J, Bd = Q B.   :175, spm_inv.m:29
  const Jr = J.slice();
  for (let i = 0; i < n; i++) Jr[i * n + i] += SPM_INV_REG;
  const X = solveReal(Jr, n, joinJB(J, lin.B, n, U), n + U);
  const { Jd, Bd } = splitProduct(Q, X, n, U);
  return { Jd, Bd, info: { outerIterations: outer, innerMax, converged, finite: allFinite(Jd) && allFinite(Bd), tol: TOL } };
}

// ------------------------------------------------------------------ cache

interface CacheEntry {
  readonly J: Float64Array;
  readonly B: Float64Array;
  readonly D: Float64Array;
  readonly order: number;
  readonly result: SpmDelayResult;
}

const CACHE_SIZE = 8;
const cache: CacheEntry[] = [];

function same(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) return false;
  return true;
}

/**
 * spmDelay with a small cache keyed by the exact contents of J, B, D and the order: the operator costs up to
 * about a second for 8 regions and several diagnostics ask for it on the same table. Results are shared:
 * callers must not modify the returned arrays.
 */
export function spmDelayCached(lin: Lin, D: Float64Array, order: number = SPM_DELAY_ORDER): SpmDelayResult {
  for (let i = 0; i < cache.length; i++) {
    const e = cache[i];
    if (e.order === order && same(e.J, lin.J) && same(e.B, lin.B) && same(e.D, D)) {
      if (i > 0) {
        cache.splice(i, 1);
        cache.unshift(e);
      }
      return e.result;
    }
  }
  const result = spmDelay(lin, D, order);
  cache.unshift({ J: lin.J.slice(), B: lin.B.slice(), D: D.slice(), order, result });
  if (cache.length > CACHE_SIZE) cache.pop();
  return result;
}
