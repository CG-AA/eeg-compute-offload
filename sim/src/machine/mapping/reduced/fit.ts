// Reduced variant: one resonator per region, fitted to the full network (docs/plans/machine.md D-M10 and 4.15).
// Report-only (criterion M5): its error is reported, never judged.
import type { CTensor } from "../../../contracts";
import { levenbergMarquardt } from "../../../foundation";
import { BAND_BOTTOM_HZ, BAND_TOP_HZ } from "../constants";
import { directTransfer } from "../design/direct";
import { priorMeans } from "../design/network";
import { regionNameOf } from "../design/parts";
import type { NetLink, NetUnit, NetworkSpec } from "../types";

/** Bounds on the resonator frequency [Hz, model] and damping ratio, applied by clipping inside the residual. */
export const REDUCED_F0_BOUNDS: readonly [number, number] = [1, 200];
export const REDUCED_ZETA_BOUNDS: readonly [number, number] = [0.02, 5];
/** Start frequencies [Hz, model] tried in this order; the best fit is kept. */
export const REDUCED_F0_STARTS: readonly number[] = [20, 10, 40];
export const REDUCED_ZETA_START = 0.5;
/** Iteration cap of each Levenberg-Marquardt run. */
export const REDUCED_MAX_ITERATIONS = 200;

/** The fit grid: the paper's 42 bins, 4 to 45 Hz (model). */
export function reducedFitFreqs(): Float64Array {
  return Float64Array.from({ length: BAND_TOP_HZ - BAND_BOTTOM_HZ + 1 }, (_, i) => BAND_BOTTOM_HZ + i);
}

/** One directed region pair (t <- s) that carries at least one extrinsic link in the full network. */
export interface ReducedPair {
  readonly target: number;
  readonly source: number;
  /** Mean delay of the pair's extrinsic links [model s]. */
  readonly delay: number;
  /** Distinct knobs of the pair's extrinsic links, ascending. */
  readonly knobs: readonly number[];
}

/** Directed region pairs with extrinsic links, sorted by (target, source). */
export function reducedPairs(full: NetworkSpec): ReducedPair[] {
  const map = new Map<number, { t: number; s: number; delays: number[]; knobs: Set<number> }>();
  for (const l of full.links) {
    if (l.class !== "extrinsic") continue;
    const t = full.units[l.target].region;
    const s = full.units[l.source].region;
    if (t === s) continue;
    const key = t * full.regions + s;
    let e = map.get(key);
    if (!e) {
      e = { t, s, delays: [], knobs: new Set() };
      map.set(key, e);
    }
    e.delays.push(l.delay);
    for (const k of l.knobs) e.knobs.add(k.knob);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, e]) => ({
      target: e.t,
      source: e.s,
      delay: e.delays.reduce((x, y) => x + y, 0) / e.delays.length,
      knobs: [...e.knobs].sort((a, b) => a - b),
    }));
}

/** Physical parameters of the reduced network, per region and per pair. */
export interface ReducedParams {
  readonly f0: Float64Array; // Hz, model
  readonly zeta: Float64Array;
  readonly b: Float64Array; // static drive gain
  readonly kappa: Float64Array; // coupling relative to w0_t^2, per pair
}

const clip = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** theta = [ln f0 (R), ln zeta (R), b (R), kappa (P)] -> parameters, with the bounds applied by clipping. */
export function thetaToParams(theta: ArrayLike<number>, R: number, P: number): ReducedParams {
  const f0 = new Float64Array(R);
  const zeta = new Float64Array(R);
  const b = new Float64Array(R);
  const kappa = new Float64Array(P);
  for (let r = 0; r < R; r++) {
    f0[r] = clip(Math.exp(theta[r]), REDUCED_F0_BOUNDS[0], REDUCED_F0_BOUNDS[1]);
    zeta[r] = clip(Math.exp(theta[R + r]), REDUCED_ZETA_BOUNDS[0], REDUCED_ZETA_BOUNDS[1]);
    b[r] = theta[2 * R + r];
  }
  for (let p = 0; p < P; p++) kappa[p] = theta[3 * R + p];
  return { f0, zeta, b, kappa };
}

/**
 * The reduced network for given parameters, at the design point: unit r ("<region>.x") obeys
 *   v'' + 2 zeta w0 v' + w0^2 v = sum_pairs w0_t^2 kappa Delay{v_s} + w0^2 b u_r,  w0 = 2 pi f0.
 * A pair's link carries the pair's knobs with weight 1/n each; its stored coef is divided by the knob factor at the
 * prior means, so the given kappa holds at prior knobs.
 */
export function buildReducedNetwork(full: NetworkSpec, pairs: readonly ReducedPair[], q: ReducedParams): NetworkSpec {
  const R = full.regions;
  const w0 = Float64Array.from(q.f0, (f) => 2 * Math.PI * f);
  const units: NetUnit[] = Array.from({ length: R }, (_, r) => ({
    id: `${regionNameOf(full, r)}.x`,
    region: r,
    a1: 2 * q.zeta[r] * w0[r],
    a0: w0[r] * w0[r],
  }));
  const links: NetLink[] = pairs.map((p, j) => {
    const n = p.knobs.length;
    const knobs = p.knobs.map((k) => ({ knob: k, weight: 1 / n }));
    let s = 0;
    for (const k of knobs) s += k.weight * full.knobs[k.knob].priorMean;
    return {
      target: p.target,
      source: p.source,
      coef: (w0[p.target] * w0[p.target] * q.kappa[j]) / Math.exp(s),
      delay: p.delay,
      class: "extrinsic",
      knobs,
    };
  });
  const driven = [...new Set(full.drives.map((d) => d.region))].sort((a, b) => a - b);
  const read = [...new Set(full.readout.map((d) => d.region))].sort((a, b) => a - b);
  return {
    regions: R,
    units,
    links,
    drives: driven.map((r) => ({ region: r, unit: r, beta: w0[r] * w0[r] * q.b[r] })),
    readout: read.map((r) => ({ region: r, unit: r, weight: 1 })),
    knobs: full.knobs,
    delayModel: full.delayModel,
  };
}

/** Relative Frobenius errors |a - b| / |b|: all entries, diagonal entries, off-diagonal entries of [F, R, R]. */
export function splitErrors(a: CTensor, b: CTensor): { error: number; errorDiagonal: number; errorOffDiagonal: number } {
  const R = b.shape[1];
  const acc = { n: 0, d: 0, nd: 0, dd: 0, no: 0, do: 0 };
  for (let i = 0; i < b.re.length; i++) {
    const dr = a.re[i] - b.re[i];
    const di = a.im[i] - b.im[i];
    const e = dr * dr + di * di;
    const m = b.re[i] * b.re[i] + b.im[i] * b.im[i];
    const k = i % (R * R);
    const diag = Math.floor(k / R) === k % R;
    acc.n += e;
    acc.d += m;
    if (diag) {
      acc.nd += e;
      acc.dd += m;
    } else {
      acc.no += e;
      acc.do += m;
    }
  }
  const ratio = (n: number, d: number): number => (d > 0 ? Math.sqrt(n / d) : n > 0 ? Infinity : 0);
  return { error: ratio(acc.n, acc.d), errorDiagonal: ratio(acc.nd, acc.dd), errorOffDiagonal: ratio(acc.no, acc.do) };
}

export interface ReducedFit {
  readonly net: NetworkSpec;
  readonly error: number;
  readonly errorDiagonal: number;
  readonly errorOffDiagonal: number;
  /** Levenberg-Marquardt iterations of the kept start. */
  readonly iterations: number;
  readonly params: ReducedParams;
  readonly pairs: readonly ReducedPair[];
  /** Start frequency [Hz] of the kept run. */
  readonly start: number;
}

/**
 * Fit the reduced network to the full network's transfer at prior knobs over the 42 bins by unweighted complex
 * least squares (the project's error metric). Deterministic: fixed starts, no random draw.
 */
export function fitReducedDetailed(full: NetworkSpec): ReducedFit {
  const R = full.regions;
  const freqs = reducedFitFreqs();
  const prior = priorMeans(full);
  const Tf = directTransfer(full, prior, freqs);
  const pairs = reducedPairs(full);
  const P = pairs.length;
  let norm = 0;
  for (let i = 0; i < Tf.re.length; i++) norm += Tf.re[i] * Tf.re[i] + Tf.im[i] * Tf.im[i];
  // One global scale: it leaves the weighting unweighted and only conditions the cost.
  const scale = norm > 0 ? 1 / Math.sqrt(norm) : 1;
  const len = Tf.re.length;

  const residual = (theta: Float64Array): Float64Array => {
    const net = buildReducedNetwork(full, pairs, thetaToParams(theta, R, P));
    const T = directTransfer(net, prior, freqs);
    const out = new Float64Array(2 * len);
    for (let i = 0; i < len; i++) {
      out[i] = (T.re[i] - Tf.re[i]) * scale;
      out[len + i] = (T.im[i] - Tf.im[i]) * scale;
    }
    return out;
  };

  let best: { x: Float64Array; cost: number; iterations: number; start: number } | undefined;
  for (const f0 of REDUCED_F0_STARTS) {
    const x0 = new Float64Array(3 * R + P);
    for (let r = 0; r < R; r++) {
      x0[r] = Math.log(f0);
      x0[R + r] = Math.log(REDUCED_ZETA_START);
      // Static gain from the lowest bin; the resonator is near its static response there.
      x0[2 * R + r] = Tf.re[r * R + r];
    }
    let run: { x: Float64Array; cost: number; iterations: number };
    try {
      const res = levenbergMarquardt(residual, x0, { maxIterations: REDUCED_MAX_ITERATIONS });
      run = { x: res.x, cost: res.cost, iterations: res.iterations };
    } catch {
      continue; // a start that runs into a non-finite residual is dropped; another start is kept
    }
    if (!Number.isFinite(run.cost)) continue;
    if (!best || run.cost < best.cost) best = { ...run, start: f0 };
  }
  if (!best) {
    // Every start failed (degenerate target): keep the first start unfitted, so compile still has a machine.
    const x0 = new Float64Array(3 * R + P);
    for (let r = 0; r < R; r++) {
      x0[r] = Math.log(REDUCED_F0_STARTS[0]);
      x0[R + r] = Math.log(REDUCED_ZETA_START);
      x0[2 * R + r] = Number.isFinite(Tf.re[r * R + r]) ? Tf.re[r * R + r] : 0;
    }
    best = { x: x0, cost: NaN, iterations: 0, start: REDUCED_F0_STARTS[0] };
  }
  const params = thetaToParams(best.x, R, P);
  const net = buildReducedNetwork(full, pairs, params);
  const errs = splitErrors(directTransfer(net, prior, freqs), Tf);
  return { net, ...errs, iterations: best.iterations, params, pairs, start: best.start };
}

/** docs/plans/machine.md 3.6. */
export function fitReduced(full: NetworkSpec): { net: NetworkSpec; error: number; errorDiagonal: number; errorOffDiagonal: number; iterations: number } {
  const r = fitReducedDetailed(full);
  return { net: r.net, error: r.error, errorDiagonal: r.errorDiagonal, errorOffDiagonal: r.errorOffDiagonal, iterations: r.iterations };
}
