// Transfer functions T(f) = C (sI - J)^-1 B, [F, M, U], s = i 2 pi f (plan D3, 4.7).
import type { CTensor } from "../../contracts";
import { TargetError } from "./errors";
import { eigReal, solveComplex } from "./numerics";
import type { Lin } from "./types";

export type Kernel = "none" | "lag" | "pure";

/** Frequencies must be finite and > 0. Returns a copy. */
export function checkFreqs(freqs: ArrayLike<number>): Float64Array {
  if (freqs === null || typeof freqs !== "object" || typeof freqs.length !== "number") throw new TargetError("bad-frequency", "frequencies must be an array of numbers");
  const out = new Float64Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    const f = freqs[i];
    if (typeof f !== "number" || !Number.isFinite(f) || f <= 0) throw new TargetError("bad-frequency", `frequency ${i} must be finite and > 0 Hz, got ${String(f)}`);
    out[i] = f;
  }
  return out;
}

/** T[f] = C X with C real [M, n] and X complex [n, U]; writes into out at offset o. */
function applyC(C: Float64Array, M: number, n: number, U: number, xr: Float64Array, xi: Float64Array, outRe: Float64Array, outIm: Float64Array, o: number): void {
  for (let m = 0; m < M; m++) {
    const cm = m * n;
    const tm = o + m * U;
    for (let q = 0; q < n; q++) {
      const c = C[cm + q];
      if (c === 0) continue;
      const xq = q * U;
      for (let u = 0; u < U; u++) {
        outRe[tm + u] += c * xr[xq + u];
        outIm[tm + u] += c * xi[xq + u];
      }
    }
  }
}

/**
 * Elementwise delay kernel on the entries of J: T(f) = C (sI - J o H(s))^-1 B with H[a][b] = h(s, D[a][b]),
 * h = 1/(1 + s d) for "lag", exp(-s d) for "pure", and 1 where D = 0 or for "none" (plan D1, 4.7).
 * One complex solve of size n per frequency.
 */
export function transferElementwise(lin: Lin, D: Float64Array | null, kernel: Kernel, freqs: ArrayLike<number>): CTensor {
  const fz = checkFreqs(freqs);
  const { n, inputs: U, outputs: M, J, B, C } = lin;
  const nn = n * n;
  const F = fz.length;
  // Delayed entries: J != 0 and D > 0.
  const idx: number[] = [];
  const del: number[] = [];
  if (kernel !== "none" && D) {
    for (let e = 0; e < nn; e++) {
      if (J[e] !== 0 && D[e] !== 0) {
        idx.push(e);
        del.push(D[e]);
      }
    }
  }
  const outRe = new Float64Array(F * M * U);
  const outIm = new Float64Array(F * M * U);
  const Mre = new Float64Array(nn);
  const Mim = new Float64Array(nn);
  const Bim = new Float64Array(n * U);
  for (let f = 0; f < F; f++) {
    const w = 2 * Math.PI * fz[f];
    for (let e = 0; e < nn; e++) Mre[e] = -J[e];
    Mim.fill(0);
    for (let q = 0; q < idx.length; q++) {
      const e = idx[q];
      const x = w * del[q];
      let hr: number;
      let hi: number;
      if (kernel === "lag") {
        // 1/(1 + i x) = (1 - i x)/(1 + x^2)
        const d = 1 + x * x;
        hr = 1 / d;
        hi = -x / d;
      } else {
        // exp(-i x)
        hr = Math.cos(x);
        hi = -Math.sin(x);
      }
      Mre[e] = -J[e] * hr;
      Mim[e] = -J[e] * hi;
    }
    for (let i = 0; i < n; i++) Mim[i * n + i] += w;
    const X = solveComplex(Mre, Mim, n, B, Bim, U);
    applyC(C, M, n, U, X.re, X.im, outRe, outIm, f * M * U);
  }
  return { shape: [F, M, U], re: outRe, im: outIm };
}

interface Modes {
  readonly n: number;
  readonly lre: Float64Array;
  readonly lim: Float64Array;
  /** P_k = (C v_k)(row k of V^-1 Bd), [n, M, U] complex. */
  readonly pre: Float64Array;
  readonly pim: Float64Array;
}

/** Eigen-decomposition of Jd and the per-mode residues P_k = (C v_k)(w_k), W = V^-1 Bd (spm_dcm_mtf.m:91, :123-124). */
function modes(lin: Lin, Jd: Float64Array, Bd: Float64Array): Modes {
  const { n, inputs: U, outputs: M, C } = lin;
  const ev = eigReal(Jd, n);
  // W = V^-1 Bd (pinv(V) in SPM; equal when V is invertible).
  const W = solveComplex(ev.vecRe, ev.vecIm, n, Bd, new Float64Array(n * U), U);
  // CV = C V, [M, n].
  const cvr = new Float64Array(M * n);
  const cvi = new Float64Array(M * n);
  for (let m = 0; m < M; m++) {
    for (let q = 0; q < n; q++) {
      const c = C[m * n + q];
      if (c === 0) continue;
      for (let k = 0; k < n; k++) {
        cvr[m * n + k] += c * ev.vecRe[q * n + k];
        cvi[m * n + k] += c * ev.vecIm[q * n + k];
      }
    }
  }
  const pre = new Float64Array(n * M * U);
  const pim = new Float64Array(n * M * U);
  for (let k = 0; k < n; k++) {
    for (let m = 0; m < M; m++) {
      const ar = cvr[m * n + k];
      const ai = cvi[m * n + k];
      for (let u = 0; u < U; u++) {
        const br = W.re[k * U + u];
        const bi = W.im[k * U + u];
        pre[(k * M + m) * U + u] = ar * br - ai * bi;
        pim[(k * M + m) * U + u] = ar * bi + ai * br;
      }
    }
  }
  return { n, lre: ev.re, lim: ev.im, pre, pim };
}

/**
 * SPM's conditioning shift e_k of each eigenvalue, s_k = lambda_k - e_k (spm_dcm_mtf.m:101-105):
 *   max(freqs) > 1: s = i Im(lambda) + Re(lambda) - exp(Re(lambda))  ->  e = exp(Re lambda)
 *   otherwise:      s = i Im(lambda) + min(Re(lambda), -1/32)        ->  e = max(0, Re lambda + 1/32)
 */
function conditioning(lre: Float64Array, freqs: Float64Array): Float64Array {
  let maxF = -Infinity;
  for (let i = 0; i < freqs.length; i++) maxF = Math.max(maxF, freqs[i]);
  const e = new Float64Array(lre.length);
  for (let k = 0; k < lre.length; k++) e[k] = maxF > 1 ? Math.exp(lre[k]) : Math.max(0, lre[k] + 1 / 32);
  return e;
}

/**
 * SPM route (plan D3, 4.7): direct solve with Jd, Bd plus SPM's conditioning as a correction summed over
 * eigenmodes. With a_k = s - lambda_k:  T = T_plain + sum_k P_k * factor_k,
 * factor_k = -e_k / ((a_k + e_k) a_k), or -1/a_k when e_k is +Infinity.
 * Equal to C V diag(1/(s - s_k)) V^-1 Bd in exact arithmetic (spm_dcm_mtf.m:123-132).
 */
export function transferSpm(lin: Lin, Jd: Float64Array, Bd: Float64Array, freqs: ArrayLike<number>): CTensor {
  const fz = checkFreqs(freqs);
  const T = transferElementwise({ ...lin, J: Jd, B: Bd }, null, "none", fz);
  const { inputs: U, outputs: M } = lin;
  const md = modes(lin, Jd, Bd);
  const e = conditioning(md.lre, fz);
  const MU = M * U;
  for (let f = 0; f < fz.length; f++) {
    const w = 2 * Math.PI * fz[f];
    const o = f * MU;
    for (let k = 0; k < md.n; k++) {
      const ek = e[k];
      if (ek === 0) continue;
      const ar = -md.lre[k];
      const ai = w - md.lim[k];
      let fr: number;
      let fi: number;
      if (ek === Infinity) {
        // -1/a
        const d = ar * ar + ai * ai;
        fr = -ar / d;
        fi = ai / d;
      } else {
        // -e / ((a + e) a)
        const dr = (ar + ek) * ar - ai * ai;
        const di = (ar + ek) * ai + ai * ar;
        const d = dr * dr + di * di;
        if (Number.isFinite(d) && d > 0) {
          fr = (-ek * dr) / d;
          fi = (ek * di) / d;
        } else {
          // Same quantity without overflow: -(e/(a + e))/a.
          const qr0 = ar + ek;
          const qd = qr0 * qr0 + ai * ai;
          const qr = (ek * qr0) / qd;
          const qi = (-ek * ai) / qd;
          const ad = ar * ar + ai * ai;
          fr = -(qr * ar + qi * ai) / ad;
          fi = -(qi * ar - qr * ai) / ad;
        }
      }
      const pk = k * MU;
      for (let j = 0; j < MU; j++) {
        const pr = md.pre[pk + j];
        const pi = md.pim[pk + j];
        T.re[o + j] += pr * fr - pi * fi;
        T.im[o + j] += pr * fi + pi * fr;
      }
    }
  }
  return T;
}

/** SPM's literal route sum_k (C v_k)(w_k)/(s - s_k) (spm_dcm_mtf.m:123-132). For unit tests only. */
export function transferEigRaw(lin: Lin, Jd: Float64Array, Bd: Float64Array, freqs: ArrayLike<number>): CTensor {
  const fz = checkFreqs(freqs);
  const { inputs: U, outputs: M } = lin;
  const md = modes(lin, Jd, Bd);
  const e = conditioning(md.lre, fz);
  const MU = M * U;
  const F = fz.length;
  const re = new Float64Array(F * MU);
  const im = new Float64Array(F * MU);
  for (let f = 0; f < F; f++) {
    const w = 2 * Math.PI * fz[f];
    for (let k = 0; k < md.n; k++) {
      // 1/(s - s_k), s_k = lambda_k - e_k
      const dr = -(md.lre[k] - e[k]);
      const di = w - md.lim[k];
      const d = dr * dr + di * di;
      const gr = dr / d;
      const gi = -di / d;
      for (let j = 0; j < MU; j++) {
        const pr = md.pre[k * MU + j];
        const pi = md.pim[k * MU + j];
        re[f * MU + j] += pr * gr - pi * gi;
        im[f * MU + j] += pr * gi + pi * gr;
      }
    }
  }
  return { shape: [F, M, U], re, im };
}
