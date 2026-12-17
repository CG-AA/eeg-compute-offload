// Multivariate autoregressive (MAR) spectrum, as the EEG pipeline's stage 02 builds its data features.
// See docs/plans/experiment.md, section 4.8. Sources (SPM, https://raw.githubusercontent.com/spm/spm/main/...):
//   spm_dcm_csd_data.m:183-221  windows, order 8, averaging over trials, principal mode
//   spm_mar.m:6, :86, :93, :200  model x_t = -sum a_k x_{t-k} + e_t (a_k = -B_k), least-squares start, noise covariance
//   spm_mar_spectra.m:80-84, :127  transfer A(f)^-1 and spectrum scale
// Deliberate differences, stated in the plan (4.8, risk R6): least squares instead of SPM's Bayesian shrinkage;
// residual covariance over the residual degrees of freedom; two-sided 1 / fs scale (units.ts rule 6) instead of
// SPM's one-sided 2 / ns; conj(mean(v1)) in the principal-mode step.
import type { CTensor } from "../../contracts";
import { cholesky, choleskySolve, cinv, lstsq, rmat } from "../../foundation";
import type { RMatrix } from "../../foundation";
import { checkFreqs, checkFs, checkSignals, fail } from "./check";
import type { CsdEx, MarModel, MarOptions } from "./types";

export const MAR_DEFAULTS: Readonly<MarOptions> = Object.freeze({ order: 8, mode: "pipeline", epochSeconds: 4, windowSeconds: 2, principalMode: true });

/** Smallest number of response rows marFit accepts for order p and M channels. */
export function marMinRows(order: number, channels: number): number {
  return 2 * (order * channels + order);
}

/** Solve the symmetric positive system XtX W = XtY; Cholesky first, least squares if that fails. */
function solveNormal(xtx: RMatrix, xty: RMatrix): RMatrix {
  try {
    return choleskySolve(cholesky(xtx), xty);
  } catch {
    return lstsq(xtx, xty);
  }
}

/** Builds B_k (k = 1..p) from W [M p, M]: B_k = (rows (k-1) M .. k M - 1 of W)^T. */
function coefficientsFromW(W: RMatrix, p: number, M: number): Float64Array[] {
  const B: Float64Array[] = [];
  for (let k = 0; k < p; k++) {
    const b = new Float64Array(M * M);
    for (let r = 0; r < M; r++) for (let c = 0; c < M; c++) b[c * M + r] = W.data[(k * M + r) * M + c];
    B.push(b);
  }
  return B;
}

/**
 * One MAR(p) model fitted by least squares to the pooled normal equations of all segments.
 * Each segment is [channels][samples]; its channel means are removed first.
 * noiseCov = (YtY - W^T XtY) / (rows - M p).
 */
export function marFit(segments: readonly (readonly Float64Array[])[], order: number): MarModel {
  const fn = "marFit";
  if (!Number.isInteger(order) || order < 1) fail(fn, `order must be a positive integer, got ${order}`);
  if (!segments || segments.length < 1) fail(fn, "at least one segment is needed");
  const M = segments[0].length;
  if (M < 1) fail(fn, "a segment has no channels");
  const p = order;
  const D = M * p;
  let rows = 0;
  for (let s = 0; s < segments.length; s++) {
    if (segments[s].length !== M) fail(fn, `segment ${s} has ${segments[s].length} channels, expected ${M}`);
    const [, T] = checkSignals(fn, segments[s]);
    rows += Math.max(0, T - p);
  }
  const need = marMinRows(p, M);
  if (rows < need) fail(fn, `${rows} rows are fewer than 2 * (order * M + order) = ${need} (order ${p}, ${M} channels)`);

  const xtx = new Float64Array(D * D);
  const xty = new Float64Array(D * M);
  const yty = new Float64Array(M * M);
  const z = new Float64Array(D);
  const y = new Float64Array(M);
  for (const seg of segments) {
    const T = seg[0].length;
    if (T <= p) continue;
    // demeaned copy, channel-major
    const x: Float64Array[] = [];
    for (let i = 0; i < M; i++) {
      const src = seg[i];
      let mean = 0;
      for (let t = 0; t < T; t++) mean += src[t];
      mean /= T;
      const d = new Float64Array(T);
      for (let t = 0; t < T; t++) d[t] = src[t] - mean;
      x.push(d);
    }
    for (let t = p; t < T; t++) {
      for (let k = 1; k <= p; k++) for (let i = 0; i < M; i++) z[(k - 1) * M + i] = x[i][t - k];
      for (let i = 0; i < M; i++) y[i] = x[i][t];
      for (let a = 0; a < D; a++) {
        const za = z[a];
        if (za === 0) continue;
        const ra = a * D;
        for (let b = a; b < D; b++) xtx[ra + b] += za * z[b];
        const rya = a * M;
        for (let c = 0; c < M; c++) xty[rya + c] += za * y[c];
      }
      for (let a = 0; a < M; a++) for (let b = a; b < M; b++) yty[a * M + b] += y[a] * y[b];
    }
  }
  for (let a = 0; a < D; a++) for (let b = 0; b < a; b++) xtx[a * D + b] = xtx[b * D + a];
  for (let a = 0; a < M; a++) for (let b = 0; b < a; b++) yty[a * M + b] = yty[b * M + a];
  let tr = 0;
  for (let a = 0; a < D; a++) tr += xtx[a * D + a];
  const ridge = (1e-10 * tr) / D;
  for (let a = 0; a < D; a++) xtx[a * D + a] += ridge;

  const XtY = rmat(D, M, xty);
  const W = solveNormal(rmat(D, D, xtx), XtY);
  // noiseCov = (YtY - W^T XtY) / (rows - D)
  const dof = rows - D;
  const noiseCov = new Float64Array(M * M);
  for (let a = 0; a < M; a++)
    for (let b = a; b < M; b++) {
      let s = 0;
      for (let r = 0; r < D; r++) s += W.data[r * M + a] * xty[r * M + b];
      const v = (yty[a * M + b] - s) / dof;
      noiseCov[a * M + b] = v;
      noiseCov[b * M + a] = v;
    }
  return { order: p, channels: M, B: coefficientsFromW(W, p, M), noiseCov, rows };
}

/**
 * Spectrum of a MAR model, [F, M, M], two-sided per Hz:
 *   A(f) = I - sum_k B_k exp(-i 2 pi f k / fs),  H = A^-1,  S = H noiseCov H^H / fs.
 * Each slice is made exactly Hermitian (upper triangle computed, lower mirrored).
 */
export function marSpectrum(model: MarModel, fs: number, freqs: ArrayLike<number>): CTensor {
  checkFs("marSpectrum", fs);
  const M = model.channels;
  const p = model.order;
  const F = freqs.length;
  const MM = M * M;
  const aRe = new Float64Array(F * MM);
  const aIm = new Float64Array(F * MM);
  for (let k = 0; k < F; k++) {
    const base = k * MM;
    for (let i = 0; i < M; i++) aRe[base + i * M + i] = 1;
    for (let l = 1; l <= p; l++) {
      const ang = (2 * Math.PI * freqs[k] * l) / fs;
      const c = Math.cos(ang);
      const s = -Math.sin(ang);
      const B = model.B[l - 1];
      for (let e = 0; e < MM; e++) {
        aRe[base + e] -= B[e] * c;
        aIm[base + e] -= B[e] * s;
      }
    }
  }
  const H = cinv({ shape: [F, M, M], re: aRe, im: aIm });
  const S = model.noiseCov;
  const re = new Float64Array(F * MM);
  const im = new Float64Array(F * MM);
  const tRe = new Float64Array(MM); // H S
  const tIm = new Float64Array(MM);
  for (let k = 0; k < F; k++) {
    const base = k * MM;
    tRe.fill(0);
    tIm.fill(0);
    for (let i = 0; i < M; i++)
      for (let a = 0; a < M; a++) {
        const hr = H.re[base + i * M + a];
        const hi = H.im[base + i * M + a];
        for (let b = 0; b < M; b++) {
          const sv = S[a * M + b];
          tRe[i * M + b] += hr * sv;
          tIm[i * M + b] += hi * sv;
        }
      }
    // (H S) H^H: entry (i, j) = sum_b T[i][b] conj(H[j][b])
    for (let i = 0; i < M; i++)
      for (let j = i; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let b = 0; b < M; b++) {
          const tr = tRe[i * M + b];
          const ti = tIm[i * M + b];
          const hr = H.re[base + j * M + b];
          const hi = H.im[base + j * M + b];
          sr += tr * hr + ti * hi;
          si += ti * hr - tr * hi;
        }
        sr /= fs;
        si /= fs;
        re[base + i * M + j] = sr;
        re[base + j * M + i] = sr;
        if (i === j) continue;
        im[base + i * M + j] = si;
        im[base + j * M + i] = -si;
      }
  }
  return { shape: [F, M, M], re, im };
}

/**
 * Principal mode of the window spectra (spm_dcm_csd_data.m:219-220): columns vec(P_k) form Kmat;
 * v1 is the leading eigenvector of Kmat^H Kmat (power iteration, 200 steps, start all ones);
 * result (Kmat v1) * conj(mean(v1)), made exactly Hermitian.
 */
export function principalMode(spectra: readonly CTensor[]): CTensor {
  const Nw = spectra.length;
  if (Nw < 1) fail("principalMode", "no spectra");
  const shape = spectra[0].shape;
  const n = spectra[0].re.length;
  // Gram matrix G = Kmat^H Kmat
  const gRe = new Float64Array(Nw * Nw);
  const gIm = new Float64Array(Nw * Nw);
  for (let a = 0; a < Nw; a++)
    for (let b = a; b < Nw; b++) {
      const A = spectra[a];
      const B = spectra[b];
      let sr = 0;
      let si = 0;
      for (let i = 0; i < n; i++) {
        // conj(A_i) B_i
        sr += A.re[i] * B.re[i] + A.im[i] * B.im[i];
        si += A.re[i] * B.im[i] - A.im[i] * B.re[i];
      }
      gRe[a * Nw + b] = sr;
      gIm[a * Nw + b] = si;
      gRe[b * Nw + a] = sr;
      gIm[b * Nw + a] = -si;
    }
  let vRe = new Float64Array(Nw).fill(1 / Math.sqrt(Nw));
  let vIm = new Float64Array(Nw);
  for (let it = 0; it < 200; it++) {
    const nRe = new Float64Array(Nw);
    const nIm = new Float64Array(Nw);
    for (let a = 0; a < Nw; a++) {
      let sr = 0;
      let si = 0;
      for (let b = 0; b < Nw; b++) {
        const gr = gRe[a * Nw + b];
        const gi = gIm[a * Nw + b];
        sr += gr * vRe[b] - gi * vIm[b];
        si += gr * vIm[b] + gi * vRe[b];
      }
      nRe[a] = sr;
      nIm[a] = si;
    }
    let norm = 0;
    for (let a = 0; a < Nw; a++) norm += nRe[a] * nRe[a] + nIm[a] * nIm[a];
    norm = Math.sqrt(norm);
    if (!(norm > 0)) break;
    for (let a = 0; a < Nw; a++) {
      nRe[a] /= norm;
      nIm[a] /= norm;
    }
    vRe = nRe;
    vIm = nIm;
  }
  let mRe = 0;
  let mIm = 0;
  for (let a = 0; a < Nw; a++) {
    mRe += vRe[a];
    mIm += vIm[a];
  }
  mRe /= Nw;
  mIm = -mIm / Nw; // conj(mean(v1))
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let a = 0; a < Nw; a++) {
    // coefficient v_a * conj(mean)
    const cr = vRe[a] * mRe - vIm[a] * mIm;
    const ci = vRe[a] * mIm + vIm[a] * mRe;
    const P = spectra[a];
    for (let i = 0; i < n; i++) {
      re[i] += P.re[i] * cr - P.im[i] * ci;
      im[i] += P.re[i] * ci + P.im[i] * cr;
    }
  }
  return hermitianPart({ shape: shape.slice(), re, im });
}

/** (S + S^H) / 2 for each [M, M] slice of an [F, M, M] tensor. Leaves an exactly Hermitian input unchanged. */
function hermitianPart(t: CTensor): CTensor {
  const [F, M] = t.shape;
  const MM = M * M;
  for (let k = 0; k < F; k++) {
    const base = k * MM;
    for (let i = 0; i < M; i++) {
      t.im[base + i * M + i] = 0;
      for (let j = i + 1; j < M; j++) {
        const u = base + i * M + j;
        const l = base + j * M + i;
        const r = 0.5 * (t.re[u] + t.re[l]);
        const q = 0.5 * (t.im[u] - t.im[l]);
        t.re[u] = r;
        t.re[l] = r;
        t.im[u] = q;
        t.im[l] = -q;
      }
    }
  }
  return t;
}

/** Window start positions inside an epoch (spm_dcm_csd_data.m:200, :205). */
export function pipelineWindows(Ne: number, w: number): number[] {
  const Nw = Math.max(8 * (Math.floor(Ne / w) - 1), 1);
  return Array.from({ length: Nw }, (_, k) => Math.floor((k * w) / 8));
}

/**
 * MAR cross-spectrum of sampled signals [channels][samples].
 * "pipeline" (default): epochs of epochSeconds, windows of windowSeconds inside each epoch at the
 * positions of spm_dcm_csd_data.m, one model per window and epoch, spectra averaged over epochs,
 * then the principal mode over windows. If the order is too high for the window it is lowered to the
 * largest feasible value and the result carries a note (addendum F10).
 * "pooled": one model over all whole epochs, one spectrum.
 */
export function marCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<MarOptions>): CsdEx {
  const fn = "marCsd";
  checkFs(fn, fs);
  const [M, N] = checkSignals(fn, signals);
  const fr = checkFreqs(fn, freqs, fs);
  const o: MarOptions = { ...MAR_DEFAULTS, ...(opts ?? {}) };
  if (!Number.isInteger(o.order) || o.order < 1) fail(fn, `order must be a positive integer, got ${o.order}`);
  if (o.mode !== "pipeline" && o.mode !== "pooled") fail(fn, `unknown mode "${String(o.mode)}"`);
  if (!(o.epochSeconds > 0) || !(o.windowSeconds > 0)) fail(fn, "epochSeconds and windowSeconds must be positive");

  let Ne = Math.round(o.epochSeconds * fs);
  if (Ne > N || Ne < 1) Ne = N;
  const E = Math.floor(N / Ne);
  const epoch = (e: number, start: number, len: number): Float64Array[] => signals.map((x) => x.subarray(e * Ne + start, e * Ne + start + len));

  if (o.mode === "pooled") {
    const segs: Float64Array[][] = [];
    for (let e = 0; e < E; e++) segs.push(epoch(e, 0, Ne));
    const model = marFit(segs, o.order);
    return { freqs: fr, data: marSpectrum(model, fs, fr), marOrderUsed: o.order };
  }

  const w = Math.min(Math.floor(o.windowSeconds * fs), Ne);
  const notes: string[] = [];
  let p = o.order;
  const pMax = Math.floor(w / (2 * M + 3)); // w - p >= 2 (p M + p)
  if (pMax < 1) fail(fn, `a window of ${w} samples is too short for any MAR order with ${M} channels`);
  if (p > pMax) {
    notes.push(`MAR order lowered from ${p} to ${pMax}: a window of ${w} samples with ${M} channels allows at most ${pMax}.`);
    p = pMax;
  }
  const starts = pipelineWindows(Ne, w);
  const windowSpectra: CTensor[] = [];
  for (const start of starts) {
    let acc: CTensor | null = null;
    for (let e = 0; e < E; e++) {
      const s = marSpectrum(marFit([epoch(e, start, w)], p), fs, fr);
      if (acc === null) acc = s;
      else
        for (let i = 0; i < s.re.length; i++) {
          acc.re[i] += s.re[i];
          acc.im[i] += s.im[i];
        }
    }
    const P = acc as CTensor;
    for (let i = 0; i < P.re.length; i++) {
      P.re[i] /= E;
      P.im[i] /= E;
    }
    windowSpectra.push(P);
  }
  let data: CTensor;
  if (o.principalMode && windowSpectra.length > 1) data = principalMode(windowSpectra);
  else {
    const n = windowSpectra[0].re.length;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (const P of windowSpectra)
      for (let i = 0; i < n; i++) {
        re[i] += P.re[i] / windowSpectra.length;
        im[i] += P.im[i] / windowSpectra.length;
      }
    data = { shape: [fr.length, M, M], re, im };
  }
  const out: CsdEx = notes.length ? { freqs: fr, data, notes, marOrderUsed: p } : { freqs: fr, data, marOrderUsed: p };
  return out;
}
