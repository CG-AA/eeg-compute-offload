// Helpers shared by the scenarios (docs/plans/experiment.md, section 4.9 "Common set-up"; addendum F1).
//
// Keeping truth out of the fit (plan D10): `targetCsd` and `plantedTargets` are the only places where a truth knob
// vector reaches a plant, and they use a NEW reference plant each time. `fitPair` takes targets (plain CSDs) and a
// plant, never a truth vector. Plants in the loop are always built from the default table.
import type { CTensor, Contraption, Csd, DcmTable, DelayModel, DesignParams, FitOptions, KnobSpec, Plant, RigConfig } from "../../contracts";
import { createRng, relativeError } from "../../foundation";
import { machine, target } from "../deps";
import { fit } from "../fit";
import type { FitExtras, FitResultEx } from "../fit";
import { createRig } from "../rig";
import type { Rig, RigDeps, RigExtras } from "../rig";
import { estimateCsd } from "../spectral";
import { FREQS, LAG_TARGET_SEED_OFFSET, PLANTED_DELTA, PLANTED_KNOB_ID, STREAM_TRUTH, TRUTH_SD } from "./constants";

export type FitOpts = Partial<FitOptions> & Partial<FitExtras>;

/** Anything with knobs: a plant, or the knobs of a table. */
export type Knobbed = { readonly knobs: readonly KnobSpec[] };

/** The knobs of a table, without building a plant. */
export function tableKnobs(table: DcmTable): Knobbed {
  return { knobs: target.knobsOf(table) };
}

/** The standard table: 4 regions, mask H1, delay model `lag` unless stated. */
export function stdTable(delayModel?: DelayModel): DcmTable {
  return target.defaultTable({ regions: 4, preset: "H1", delayModel: delayModel ?? "lag" });
}

/** The digital reference of a table. */
export function refPlant(table: DcmTable): Plant {
  return target.referencePlant(table);
}

/** The machine compiled from a table with the default design and the given overrides. */
export function compileMachine(table: DcmTable, overrides?: Partial<DesignParams>): Contraption {
  return machine.compile(target.requiredDynamics(table), { ...machine.defaultParams(), ...(overrides ?? {}) });
}

/** The analytic plant of a compiled machine. */
export function machinePlant(c: Contraption): Plant {
  return machine.plant(c);
}

/** Dependencies of the virtual rig: the machine's time stepper and the contract's spectrum estimator. */
export const RIG_DEPS: RigDeps = Object.freeze({
  simulate: (c: Contraption, opts: Parameters<RigDeps["simulate"]>[1]) => machine.simulate(c, opts),
  estimate: estimateCsd,
});

/** A virtual rig on a compiled machine. */
export function makeRig(c: Contraption, rig: RigConfig, extras?: Partial<RigExtras>, deps: RigDeps = RIG_DEPS): Rig {
  return createRig(c, rig, deps, extras);
}

/** Index of a knob by id; throws if absent. */
export function knobIndex(plant: Knobbed, id: string): number {
  const i = plant.knobs.findIndex((k) => k.id === id);
  if (i < 0) throw new Error(`experiment.lab: knob '${id}' not found; knobs: ${plant.knobs.map((k) => k.id).join(", ")}`);
  return i;
}

export function priorMeans(plant: Knobbed): Float64Array {
  return Float64Array.from(plant.knobs, (k) => k.priorMean);
}

/**
 * A random truth knob vector: priorMean + sd * normal from createRng(seed).fork(TRUTH), one draw per knob in order,
 * clipped into [min + 0.05, max - 0.05].
 */
export function truthVector(seed: number, plant: Knobbed, sd: number = TRUTH_SD): Float64Array {
  const rng = createRng(seed).fork(STREAM_TRUTH);
  return Float64Array.from(plant.knobs, (k) => {
    const v = k.priorMean + sd * rng.normal();
    return Math.min(k.max - 0.05, Math.max(k.min + 0.05, v));
  });
}

/** The data of one target: a NEW reference plant of `table`, set to `knobs`, measured on FREQS. The only place truth enters. */
export async function targetCsd(table: DcmTable, knobs: ArrayLike<number>): Promise<Csd> {
  const p = refPlant(table);
  p.setKnobs(knobs);
  return p.csd(FREQS);
}

/** Base and base + 0.338 on A2[3<-4]; the data model is the table's delay model. Throws if the planted value exceeds the knob's max. */
export async function plantedTargets(table: DcmTable, base: ArrayLike<number>): Promise<{ base: Csd; planted: Csd }> {
  const spec = tableKnobs(table);
  const i = knobIndex(spec, PLANTED_KNOB_ID);
  if (base.length !== spec.knobs.length) throw new Error(`experiment.lab: base has ${base.length} knobs, expected ${spec.knobs.length}`);
  const planted = Float64Array.from(base);
  planted[i] += PLANTED_DELTA;
  if (planted[i] > spec.knobs[i].max)
    throw new Error(`experiment.lab: planted value ${planted[i]} of ${PLANTED_KNOB_ID} exceeds its max ${spec.knobs[i].max}; draw another base`);
  return { base: await targetCsd(table, base), planted: await targetCsd(table, planted) };
}

/** The base knob vector of the lag targets used wherever a calibrated plant is fitted (addendum F1). */
export function lagTargetBase(seed: number): Float64Array {
  return truthVector(seed + LAG_TARGET_SEED_OFFSET, tableKnobs(stdTable()));
}

/** Addendum F1: lagTargets(seed) = plantedTargets(stdTable(), truthVector(seed + 100)). */
export async function lagTargets(seed: number): Promise<{ base: Csd; planted: Csd }> {
  return plantedTargets(stdTable(), lagTargetBase(seed));
}

/**
 * Addendum F1 guard: the knob vector at which a calibration reference is taken must differ from every target's truth.
 * Throws if any base is within 1e-6 (largest component) of `at`.
 */
export function assertCalibrationAwayFromTruth(at: ArrayLike<number>, bases: readonly ArrayLike<number>[]): void {
  for (const b of bases) {
    if (b.length !== at.length) throw new Error("experiment.lab: calibration point and target base differ in length");
    let d = 0;
    for (let k = 0; k < at.length; k++) d = Math.max(d, Math.abs(at[k] - b[k]));
    if (d < 1e-6) throw new Error("experiment.lab: the calibration point equals a target's truth; truth would reach the fit (addendum F1)");
  }
}

/**
 * Fits targets.base, then targets.planted, both from the prior means; the second fit reuses the first fit's
 * start Jacobian (same start point, so the same matrix). No truth argument (plan D10).
 */
export async function fitPair(
  plant: Plant,
  targets: { base: Csd; planted: Csd },
  opts: FitOpts,
): Promise<{ difference: number; base: FitResultEx; planted: FitResultEx; evaluations: number }> {
  const i = knobIndex(plant, PLANTED_KNOB_ID);
  const base = await fit(plant, targets.base, opts);
  const planted = await fit(plant, targets.planted, { ...opts, startJacobian: opts.startJacobian ?? base.startJacobian });
  return { difference: planted.knobs[i] - base.knobs[i], base, planted, evaluations: base.evaluations + planted.evaluations };
}

/** relativeError(a.transfer(FREQS), b.transfer(FREQS)) at the plants' current knobs; throws if either has no transfer. */
export function transferError(a: Plant, b: Plant): number {
  if (!a.transfer || !b.transfer) throw new Error(`experiment.lab: transferError needs two plants with transfer ('${a.name}', '${b.name}')`);
  return relativeError(a.transfer(FREQS), b.transfer(FREQS));
}

/** relativeError(a.csd(FREQS), b.csd(FREQS)) at the plants' current knobs. */
export async function csdError(a: Plant, b: Plant): Promise<number> {
  const sa = await a.csd(FREQS);
  const sb = await b.csd(FREQS);
  return relativeError(sa.data, sb.data);
}

/** Relative Frobenius error per frequency of two [F, ...] tensors: |a_f - b_f| / |b_f|. */
export function errorByFrequency(a: CTensor, b: CTensor): number[] {
  const F = b.shape[0];
  const per = b.re.length / F;
  const out: number[] = [];
  for (let f = 0; f < F; f++) {
    let num = 0;
    let den = 0;
    for (let q = f * per; q < (f + 1) * per; q++) {
      num += (a.re[q] - b.re[q]) ** 2 + (a.im[q] - b.im[q]) ** 2;
      den += b.re[q] ** 2 + b.im[q] ** 2;
    }
    out.push(Math.sqrt(num) / Math.sqrt(den));
  }
  return out;
}

/** Counts csd calls of the plants it wraps: the number of plant runs a scenario makes. */
export class Tally {
  count = 0;
  wrap(p: Plant): Plant {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const tally = this;
    const w: Plant = {
      name: p.name,
      knobs: p.knobs,
      outputs: p.outputs,
      getKnobs: () => p.getKnobs(),
      setKnobs: (v) => p.setKnobs(v),
      csd(freqs) {
        tally.count += 1;
        return p.csd(freqs);
      },
    };
    if (p.transfer) {
      const t = p.transfer.bind(p);
      (w as { transfer?: Plant["transfer"] }).transfer = (freqs) => t(freqs);
    }
    return w;
  }
}

export function maxAbs(v: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < v.length; i++) m = Math.max(m, Math.abs(v[i]));
  return m;
}

export function meanOf(v: readonly number[]): number {
  return v.reduce((s, x) => s + x, 0) / v.length;
}

/** Sample standard deviation (n - 1); 0 for fewer than two values. */
export function sdOf(v: readonly number[]): number {
  if (v.length < 2) return 0;
  const m = meanOf(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}

/** Largest knob distance between two vectors. */
export function maxKnobDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let m = 0;
  for (let k = 0; k < a.length; k++) m = Math.max(m, Math.abs(a[k] - b[k]));
  return m;
}

/**
 * The lowest damping ratio of the machine's population modes (the modes the model wants; stick and frame modes carry
 * only material damping) at the given knobs, or null if the modes cannot be computed.
 */
export function minZeta(c: Contraption, knobs: ArrayLike<number>): number | null {
  try {
    const modes = machine.modes(c, knobs);
    let z = Infinity;
    for (const m of modes) if (m.kind === "population" && Number.isFinite(m.zeta)) z = Math.min(z, m.zeta);
    return Number.isFinite(z) ? z : null;
  } catch {
    return null;
  }
}

/** Plan risk R8: a note when the machine at a fit's solution has a mode with damping ratio below 0.05. */
export function lowDampingNote(c: Contraption, knobs: ArrayLike<number>, what: string): string | null {
  const z = minZeta(c, knobs);
  if (z === null || z >= 0.05) return null;
  return `${what}: the machine at the solution has a population mode with damping ratio ${z.toPrecision(3)} (below 0.05).`;
}
