// Frequency response of the operating system (docs/plans/machine.md 3.3 and 4.7).
//
//   Z q + sum_k d_k g_k h_k (e_src(k) . q) = B u
//   Z = K + i w C - w^2 M,  d_k = kq_k + i w cq_k - w^2 mq_k,  h_k = prod over lags of 1 / (1 + i w tau)
//
// Frequencies are in Hz; w = 2 pi f inside.
import type { CTensor } from "../../../contracts";
import { MechanicsError } from "../errors";
import { csolveInPlace } from "../num";
import type { LinearSystem, PreparedResponse, Rows } from "../types";
import { checkSystem, lagProduct, resolveGains, toFloat64 } from "./common";

/**
 * Fills Zre/Zim (n x n) with the full non-symmetric matrix at angular frequency w and gains g, and
 * hre/him (length followers) with the lag products.
 */
function buildZ(sys: LinearSystem, w: number, g: Float64Array, Zre: Float64Array, Zim: Float64Array, hre: Float64Array, him: Float64Array): void {
  const n = sys.n;
  const w2 = w * w;
  for (let i = 0; i < n * n; i++) {
    Zre[i] = sys.K[i] - w2 * sys.M[i];
    Zim[i] = w * sys.C[i];
  }
  const h = new Float64Array(2);
  sys.followers.forEach((f, k) => {
    lagProduct(f.lags, w, h);
    hre[k] = h[0];
    him[k] = h[1];
    const cr = g[k] * h[0];
    const ci = g[k] * h[1];
    if (cr === 0 && ci === 0) return;
    const e = sys.sources[f.source];
    for (let i = 0; i < n; i++) {
      // d_i = (kq - w^2 mq) + i (w cq)
      const dr = f.kq[i] - w2 * f.mq[i];
      const di = w * f.cq[i];
      if (dr === 0 && di === 0) continue;
      // c * d_i
      const pr = cr * dr - ci * di;
      const pi = cr * di + ci * dr;
      const ri = i * n;
      for (let j = 0; j < n; j++) {
        const ej = e[j];
        if (ej === 0) continue;
        Zre[ri + j] += pr * ej;
        Zim[ri + j] += pi * ej;
      }
    }
  });
}

/** Driver columns as an [n x drivers] real right-hand side. */
function driverMatrix(sys: LinearSystem, out: Float64Array, cols: number): void {
  const n = sys.n;
  sys.drivers.forEach((b, j) => {
    for (let i = 0; i < n; i++) out[i * cols + j] = b[i];
  });
}

/** Direct solve at each frequency. [F, sensors, drivers]. Reference implementation for prepareResponse. */
export function frf(sys: LinearSystem, freqsHz: ArrayLike<number>, gains?: ArrayLike<number>): CTensor {
  checkSystem(sys);
  const freqs = toFloat64(freqsHz, "frf");
  const g = resolveGains(sys, gains);
  const n = sys.n;
  const nd = sys.drivers.length;
  const ns = sys.sensors.length;
  const nf = sys.followers.length;
  const F = freqs.length;
  const re = new Float64Array(F * ns * nd);
  const im = new Float64Array(F * ns * nd);
  const Zre = new Float64Array(n * n);
  const Zim = new Float64Array(n * n);
  const Xre = new Float64Array(n * nd);
  const Xim = new Float64Array(n * nd);
  const hre = new Float64Array(nf);
  const him = new Float64Array(nf);
  for (let fi = 0; fi < F; fi++) {
    buildZ(sys, 2 * Math.PI * freqs[fi], g, Zre, Zim, hre, him);
    Xre.fill(0);
    Xim.fill(0);
    driverMatrix(sys, Xre, nd);
    csolveInPlace(Zre, Zim, n, Xre, Xim, nd);
    const off = fi * ns * nd;
    for (let s = 0; s < ns; s++) {
      const row = sys.sensors[s];
      for (let d = 0; d < nd; d++) {
        let ar = 0;
        let ai = 0;
        for (let i = 0; i < n; i++) {
          ar += row[i] * Xre[i * nd + d];
          ai += row[i] * Xim[i * nd + d];
        }
        re[off + s * nd + d] = ar;
        im[off + s * nd + d] = ai;
      }
    }
  }
  return { shape: [F, ns, nd], re, im };
}

/** Knob-independent work done once; evaluate(gains) costs one small solve per frequency (4.7). */
export function prepareResponse(sys: LinearSystem, freqsHz: ArrayLike<number>): PreparedResponse {
  checkSystem(sys);
  const freqs = toFloat64(freqsHz, "prepareResponse");
  const n = sys.n;
  const nd = sys.drivers.length;
  const ns = sys.sensors.length;
  const nf = sys.followers.length;
  const nw = sys.sources.length;
  const F = freqs.length;
  const cols = nd + nf;
  const zeroG = new Float64Array(nf);

  // Per frequency: Sd [ns x nd], Sy [ns x nf], Wd [nw x nd], Wy [nw x nf], h [nf].
  const SdRe = new Float64Array(F * ns * nd);
  const SdIm = new Float64Array(F * ns * nd);
  const SyRe = new Float64Array(F * ns * nf);
  const SyIm = new Float64Array(F * ns * nf);
  const WdRe = new Float64Array(F * nw * nd);
  const WdIm = new Float64Array(F * nw * nd);
  const WyRe = new Float64Array(F * nw * nf);
  const WyIm = new Float64Array(F * nw * nf);
  const Hre = new Float64Array(F * nf);
  const Him = new Float64Array(F * nf);

  const Zre = new Float64Array(n * n);
  const Zim = new Float64Array(n * n);
  const Xre = new Float64Array(n * cols);
  const Xim = new Float64Array(n * cols);
  const hre = new Float64Array(nf);
  const him = new Float64Array(nf);

  // Project rows (sensors or sources) onto the solution columns.
  const project = (rows: readonly Float64Array[], c0: number, c1: number, outRe: Float64Array, outIm: Float64Array, off: number): void => {
    const width = c1 - c0;
    rows.forEach((row, r) => {
      for (let c = c0; c < c1; c++) {
        let ar = 0;
        let ai = 0;
        for (let i = 0; i < n; i++) {
          const v = row[i];
          if (v === 0) continue;
          ar += v * Xre[i * cols + c];
          ai += v * Xim[i * cols + c];
        }
        outRe[off + r * width + (c - c0)] = ar;
        outIm[off + r * width + (c - c0)] = ai;
      }
    });
  };

  for (let fi = 0; fi < F; fi++) {
    const w = 2 * Math.PI * freqs[fi];
    const w2 = w * w;
    buildZ(sys, w, zeroG, Zre, Zim, hre, him);
    Xre.fill(0);
    Xim.fill(0);
    driverMatrix(sys, Xre, cols);
    sys.followers.forEach((f, k) => {
      for (let i = 0; i < n; i++) {
        Xre[i * cols + nd + k] = f.kq[i] - w2 * f.mq[i];
        Xim[i * cols + nd + k] = w * f.cq[i];
      }
    });
    csolveInPlace(Zre, Zim, n, Xre, Xim, cols);
    project(sys.sensors, 0, nd, SdRe, SdIm, fi * ns * nd);
    project(sys.sensors, nd, cols, SyRe, SyIm, fi * ns * nf);
    project(sys.sources, 0, nd, WdRe, WdIm, fi * nw * nd);
    project(sys.sources, nd, cols, WyRe, WyIm, fi * nw * nf);
    Hre.set(hre, fi * nf);
    Him.set(him, fi * nf);
  }

  const src = Int32Array.from(sys.followers, (f) => f.source);
  // Scratch for evaluate: reused between calls, never returned.
  const Are = new Float64Array(nw * nw);
  const Aim = new Float64Array(nw * nw);
  const wRe = new Float64Array(nw * nd);
  const wIm = new Float64Array(nw * nd);
  const cRe = new Float64Array(nf);
  const cIm = new Float64Array(nf);

  const evaluate = (gains?: ArrayLike<number>): CTensor => {
    const g = resolveGains(sys, gains);
    const re = new Float64Array(F * ns * nd);
    const im = new Float64Array(F * ns * nd);
    for (let fi = 0; fi < F; fi++) {
      const oOut = fi * ns * nd;
      re.set(SdRe.subarray(oOut, oOut + ns * nd), oOut);
      im.set(SdIm.subarray(oOut, oOut + ns * nd), oOut);
      if (nw === 0 || nf === 0) continue;
      // c_k = g_k h_k
      for (let k = 0; k < nf; k++) {
        cRe[k] = g[k] * Hre[fi * nf + k];
        cIm[k] = g[k] * Him[fi * nf + k];
      }
      // A = I + sum_k c_k Wy[:, k] e_src(k)^T
      Are.fill(0);
      Aim.fill(0);
      for (let i = 0; i < nw; i++) Are[i * nw + i] = 1;
      const oWy = fi * nw * nf;
      for (let k = 0; k < nf; k++) {
        const cr = cRe[k];
        const ci = cIm[k];
        if (cr === 0 && ci === 0) continue;
        const col = src[k];
        for (let i = 0; i < nw; i++) {
          const yr = WyRe[oWy + i * nf + k];
          const yi = WyIm[oWy + i * nf + k];
          Are[i * nw + col] += cr * yr - ci * yi;
          Aim[i * nw + col] += cr * yi + ci * yr;
        }
      }
      const oWd = fi * nw * nd;
      wRe.set(WdRe.subarray(oWd, oWd + nw * nd));
      wIm.set(WdIm.subarray(oWd, oWd + nw * nd));
      csolveInPlace(Are, Aim, nw, wRe, wIm, nd);
      // out = Sd - sum_k Sy[:, k] c_k w[src(k), :]
      const oSy = fi * ns * nf;
      for (let k = 0; k < nf; k++) {
        const cr = cRe[k];
        const ci = cIm[k];
        if (cr === 0 && ci === 0) continue;
        const sk = src[k];
        for (let s = 0; s < ns; s++) {
          const yr = SyRe[oSy + s * nf + k];
          const yi = SyIm[oSy + s * nf + k];
          if (yr === 0 && yi === 0) continue;
          // t = Sy[s, k] * c_k
          const tr = yr * cr - yi * ci;
          const ti = yr * ci + yi * cr;
          for (let d = 0; d < nd; d++) {
            const xr = wRe[sk * nd + d];
            const xi = wIm[sk * nd + d];
            re[oOut + s * nd + d] -= tr * xr - ti * xi;
            im[oOut + s * nd + d] -= tr * xi + ti * xr;
          }
        }
      }
    }
    return { shape: [F, ns, nd], re, im };
  };

  return { freqsHz: Float64Array.from(freqs), evaluate };
}

/** Solves for q (n x nd) with followers included; returns q and the stage displacements y (nf x nd). */
function directState(
  sys: LinearSystem,
  w: number,
  g: Float64Array,
  rhs: Float64Array,
  nrhs: number,
): { qRe: Float64Array; qIm: Float64Array; yRe: Float64Array; yIm: Float64Array } {
  const n = sys.n;
  const nf = sys.followers.length;
  const Zre = new Float64Array(n * n);
  const Zim = new Float64Array(n * n);
  const hre = new Float64Array(nf);
  const him = new Float64Array(nf);
  buildZ(sys, w, g, Zre, Zim, hre, him);
  const qRe = Float64Array.from(rhs);
  const qIm = new Float64Array(n * nrhs);
  csolveInPlace(Zre, Zim, n, qRe, qIm, nrhs);
  const yRe = new Float64Array(nf * nrhs);
  const yIm = new Float64Array(nf * nrhs);
  sys.followers.forEach((f, k) => {
    const e = sys.sources[f.source];
    const cr = g[k] * hre[k];
    const ci = g[k] * him[k];
    for (let d = 0; d < nrhs; d++) {
      let pr = 0;
      let pi = 0;
      for (let i = 0; i < n; i++) {
        pr += e[i] * qRe[i * nrhs + d];
        pi += e[i] * qIm[i * nrhs + d];
      }
      yRe[k * nrhs + d] = cr * pr - ci * pi;
      yIm[k * nrhs + d] = cr * pi + ci * pr;
    }
  });
  return { qRe, qIm, yRe, yIm };
}

/** [F, rows.count, drivers]: complex value of each row per unit input. */
export function responseRows(sys: LinearSystem, freqsHz: ArrayLike<number>, rows: Rows, gains?: ArrayLike<number>): CTensor {
  checkSystem(sys);
  const freqs = toFloat64(freqsHz, "responseRows");
  const g = resolveGains(sys, gains);
  const n = sys.n;
  const nd = sys.drivers.length;
  const nf = sys.followers.length;
  const R = rows.count;
  if (rows.q.length !== R * n) throw new MechanicsError("bad-rows", `rows.q has length ${rows.q.length}, expected ${R} x ${n}`);
  if (rows.y.length !== R * nf) throw new MechanicsError("bad-rows", `rows.y has length ${rows.y.length}, expected ${R} x ${nf}`);
  const F = freqs.length;
  const re = new Float64Array(F * R * nd);
  const im = new Float64Array(F * R * nd);
  const rhs = new Float64Array(n * nd);
  driverMatrix(sys, rhs, nd);
  for (let fi = 0; fi < F; fi++) {
    const { qRe, qIm, yRe, yIm } = directState(sys, 2 * Math.PI * freqs[fi], g, rhs, nd);
    const off = fi * R * nd;
    for (let r = 0; r < R; r++) {
      for (let d = 0; d < nd; d++) {
        let ar = 0;
        let ai = 0;
        for (let i = 0; i < n; i++) {
          const v = rows.q[r * n + i];
          if (v === 0) continue;
          ar += v * qRe[i * nd + d];
          ai += v * qIm[i * nd + d];
        }
        for (let k = 0; k < nf; k++) {
          const v = rows.y[r * nf + k];
          if (v === 0) continue;
          ar += v * yRe[k * nd + d];
          ai += v * yIm[k * nd + d];
        }
        re[off + r * nd + d] = ar;
        im[off + r * nd + d] = ai;
      }
    }
  }
  return { shape: [F, R, nd], re, im };
}

/** Complex amplitudes of q [n] and of the stage displacements y [followers] for unit input on one driver. */
export function harmonicState(sys: LinearSystem, freqHz: number, driver: number, gains?: ArrayLike<number>): { q: CTensor; y: CTensor } {
  checkSystem(sys);
  if (!Number.isFinite(freqHz)) throw new MechanicsError("bad-frequency", `harmonicState: frequency is not finite (${freqHz})`);
  if (!Number.isInteger(driver) || driver < 0 || driver >= sys.drivers.length) {
    throw new MechanicsError("bad-index", `harmonicState: driver ${driver} out of range (0 .. ${sys.drivers.length - 1})`);
  }
  const g = resolveGains(sys, gains);
  const { qRe, qIm, yRe, yIm } = directState(sys, 2 * Math.PI * freqHz, g, Float64Array.from(sys.drivers[driver]), 1);
  return {
    q: { shape: [sys.n], re: qRe, im: qIm },
    y: { shape: [sys.followers.length], re: yRe, im: yIm },
  };
}
