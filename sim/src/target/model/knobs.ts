// Knobs: the in-mask extrinsic log-gains (plan D6). Order: class c = 0..3; inside a class, source
// ascending, then target ascending. This is spm_vec order of P.A{c+1}, i.e. the order of SPM's Ep and Cp.
import type { DcmTable, KnobSpec } from "../../contracts";
import { KNOB_MAX, KNOB_MIN, PRIOR_VAR_A } from "./constants";
import { cloneTable } from "./table";
import { normalRng } from "./numerics";

export interface KnobEntry {
  readonly cls: 0 | 1 | 2 | 3;
  readonly target: number;
  readonly source: number;
}

const CLASS_LABEL = ["forward sp→ss", "forward sp→dp", "backward dp→sp", "backward dp→ii"];

/** Mask of class c: forward for c = 0, 1; backward for c = 2, 3. */
export function classMask(table: DcmTable, c: number): readonly (readonly boolean[])[] {
  return c < 2 ? table.mask.forward : table.mask.backward;
}

export function knobEntries(table: DcmTable): KnobEntry[] {
  const n = table.regions.length;
  const out: KnobEntry[] = [];
  for (let c = 0; c < 4; c++) {
    const mask = classMask(table, c);
    for (let s = 0; s < n; s++) for (let t = 0; t < n; t++) if (mask[t][s]) out.push({ cls: c as 0 | 1 | 2 | 3, target: t, source: s });
  }
  return out;
}

/** Id "A2[3<-4]" (class, target <- source, 1-based as in the paper). */
export function knobId(e: KnobEntry): string {
  return `A${e.cls + 1}[${e.target + 1}<-${e.source + 1}]`;
}

export function knobsOf(table: DcmTable): KnobSpec[] {
  return knobEntries(table).map((e) => ({
    id: knobId(e),
    label: `A{${e.cls + 1}} ${e.source + 1}→${e.target + 1} ${CLASS_LABEL[e.cls]}`,
    priorMean: 0,
    priorVar: PRIOR_VAR_A,
    min: KNOB_MIN,
    max: KNOB_MAX,
  }));
}

export function knobValues(table: DcmTable): Float64Array {
  const es = knobEntries(table);
  const v = new Float64Array(es.length);
  es.forEach((e, i) => (v[i] = table.A[e.cls][e.target][e.source]));
  return v;
}

/** Position of the knob with this id, or -1. */
export function knobIndex(table: DcmTable, id: string): number {
  return knobEntries(table).findIndex((e) => knobId(e) === id);
}

/** A copy of the table with the knob values written into A. Values are used as given (no clamping). */
export function withKnobs(table: DcmTable, values: ArrayLike<number>): DcmTable {
  const es = knobEntries(table);
  if (values.length !== es.length) throw new RangeError(`withKnobs: expected ${es.length} values, got ${values.length}`);
  for (let i = 0; i < es.length; i++) {
    if (!Number.isFinite(values[i])) throw new RangeError(`withKnobs: value ${i} is not finite (${values[i]})`);
  }
  const t = cloneTable(table);
  es.forEach((e, i) => (t.A[e.cls][e.target][e.source] = values[i]));
  return t;
}

/** knobs += sd * z, z standard normal from a seeded generator, in knob order. sd default 0.25. */
export function perturbKnobs(table: DcmTable, opts: { seed: number; sd?: number }): DcmTable {
  const sd = opts.sd ?? 0.25;
  const z = normalRng(opts.seed);
  const v = knobValues(table);
  for (let i = 0; i < v.length; i++) v[i] += sd * z();
  return withKnobs(table, v);
}
