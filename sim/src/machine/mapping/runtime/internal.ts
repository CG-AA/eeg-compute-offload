// Shared helpers of the runtime functions (docs/plans/machine.md 4.13): access to the compiled machine's internal
// state, knob validation, follower gains, the driver-to-region map and small complex helpers.
import type { Contraption, KnobSpec } from "../../../contracts";
import { parasiticModes } from "../../mechanics";
import type { ParasiticMode, Rows } from "../../mechanics";
import type { MachineInternal } from "../types";

/** Keys of MachineInternal.scratch used by the runtime. */
export const SCRATCH = {
  /** ParasiticMode[] of the assembly (frame mode), computed once by compile. */
  parasitic: "parasitic",
  /** Int32Array: drive region of every driver of the operating system. */
  driverRegion: "driverRegion",
  /** Int32Array: net link of every follower of the operating system. */
  followerLink: "followerLink",
  /** string: message of the error that replaced the machine by the dummy system. */
  failed: "failed",
  /** Cached state space and discretisation of the last simulate call. */
  sim: "sim",
} as const;

export function internalOf(c: Contraption): MachineInternal {
  const it = c.internal as MachineInternal | undefined;
  if (!it || typeof it !== "object" || !("asm" in it) || !("scratch" in it)) {
    throw new TypeError("this Contraption was not compiled by the machine category (internal state missing)");
  }
  return it;
}

/** true when compile replaced the machine by the dummy system (a failing `assembly` check says why). */
export function isFailed(c: Contraption): boolean {
  return internalOf(c).scratch.has(SCRATCH.failed);
}

/** Stick and guide modes of the assembly (frame mode; empty in lumped mode or after a failure), computed once. */
export function parasiticOf(c: Contraption): ParasiticMode[] {
  const it = internalOf(c);
  let list = it.scratch.get(SCRATCH.parasitic) as ParasiticMode[] | undefined;
  if (list === undefined) {
    list = it.sizing.mode === "frame" && !it.scratch.has(SCRATCH.failed) ? parasiticModes(it.asm) : [];
    it.scratch.set(SCRATCH.parasitic, list);
  }
  return list;
}

export function priorKnobs(knobs: readonly KnobSpec[]): Float64Array {
  return Float64Array.from(knobs, (k) => k.priorMean);
}

/**
 * Knob values as given (never clamped), or the prior means when omitted.
 * Throws RangeError on a wrong length or a non-finite value (machine plan 1.3 item 1).
 */
export function resolveKnobs(c: Contraption, knobs: ArrayLike<number> | undefined, what: string): Float64Array {
  if (knobs === undefined) return priorKnobs(c.knobs);
  if (knobs.length !== c.knobs.length) throw new RangeError(`${what}: expected ${c.knobs.length} knob values, got ${knobs.length}`);
  const k = Float64Array.from(knobs);
  for (let i = 0; i < k.length; i++) {
    if (!Number.isFinite(k[i])) throw new RangeError(`${what}: knob ${i} (${c.knobs[i].id}) is not finite (${k[i]})`);
  }
  return k;
}

/** Follower gains of the operating system for knob values k: g_f = gain0_l * exp(sum_j weight_j (k_j - priorMean_j)). */
export function followerGains(c: Contraption, knobs: Float64Array): Float64Array {
  const it = internalOf(c);
  const link = it.scratch.get(SCRATCH.followerLink) as Int32Array;
  const g = new Float64Array(it.asm.system.followers.length);
  for (let f = 0; f < g.length; f++) {
    const l = link[f];
    const nl = it.net.links[l];
    let s = 0;
    for (const kw of nl.knobs) s += kw.weight * (knobs[kw.knob] - it.net.knobs[kw.knob].priorMean);
    g[f] = it.sizing.links[l].gain0 * Math.exp(s);
  }
  return g;
}

export function driverRegions(c: Contraption): Int32Array {
  return internalOf(c).scratch.get(SCRATCH.driverRegion) as Int32Array;
}

/** One row of a Rows set, as separate q and y vectors. */
export interface Row {
  q: Float64Array;
  y: Float64Array;
}

export function rowOf(rows: Rows, r: number, n: number, nf: number): Row {
  return { q: rows.q.slice(r * n, r * n + n), y: rows.y.slice(r * nf, r * nf + nf) };
}

/** a * x + b * y, row-wise. */
export function combine(terms: readonly { row: Row; coef: number }[], n: number, nf: number): Row {
  const q = new Float64Array(n);
  const y = new Float64Array(nf);
  for (const { row, coef } of terms) {
    if (coef === 0) continue;
    for (let i = 0; i < n; i++) q[i] += coef * row.q[i];
    for (let i = 0; i < nf; i++) y[i] += coef * row.y[i];
  }
  return { q, y };
}

export function packRows(list: readonly Row[], n: number, nf: number): Rows {
  const q = new Float64Array(list.length * n);
  const y = new Float64Array(list.length * nf);
  list.forEach((r, i) => {
    q.set(r.q, i * n);
    y.set(r.y, i * nf);
  });
  return { q, y, count: list.length };
}

export function fmt(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e5) return String(Number(x.toPrecision(3)));
  return x.toExponential(2);
}
