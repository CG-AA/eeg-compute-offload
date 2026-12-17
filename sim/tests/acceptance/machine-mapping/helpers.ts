// Shared helpers for the locked acceptance tests of review unit "machine-mapping".
// Specification: docs/plans/machine.md section 6.2, as amended by docs/plans/ADDENDUM.md part E.
// The code under test is reached only through src/machine/index.ts; the reference through
// src/target/index.ts; random numbers through foundation's seeded generator.
import { machine } from "../../../src/machine";
import { target } from "../../../src/target";
import { createRng } from "../../../src/foundation";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import type {
  CTensor,
  Contraption,
  DcmTable,
  DelayModel,
  DesignParams,
  MachineApi,
  Plant,
  RequiredDynamics,
  TargetApi,
} from "../../../src/contracts";

/** The machine API under test (src/machine/index.ts exports exactly `machine`). */
export const MACHINE: MachineApi = machine;
/** The digital reference (only the frozen TargetApi surface is used). */
export const TARGET: TargetApi = target;

/** The paper's 42 bins, 4..45 Hz. */
export const FREQS: readonly number[] = PAPER_FREQS_HZ;

/** Standard normal stream from foundation's seeded generator. */
export function normalStream(seed: number): () => number {
  const make: (s: number) => { normal(): number } = createRng;
  const rng = make(seed);
  return () => rng.normal();
}

/** relErr(a, b) = sqrt(sum |a - b|^2) / sqrt(sum |b|^2) over all entries. Shapes must be equal. */
export function relErr(a: CTensor, b: CTensor): number {
  expectSameShape(a, b);
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    const dr = a.re[i] - b.re[i];
    const di = a.im[i] - b.im[i];
    num += dr * dr + di * di;
    den += b.re[i] * b.re[i] + b.im[i] * b.im[i];
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

export function expectSameShape(a: CTensor, b: CTensor): void {
  const sa = Array.from(a.shape).join("x");
  const sb = Array.from(b.shape).join("x");
  if (sa !== sb) throw new Error(`shape mismatch: ${sa} against ${sb}`);
  if (a.re.length !== b.re.length || a.im.length !== b.im.length) throw new Error("data length mismatch");
}

/** true when every entry of the tensor is finite. */
export function allFinite(t: CTensor): boolean {
  for (let i = 0; i < t.re.length; i++) if (!Number.isFinite(t.re[i]) || !Number.isFinite(t.im[i])) return false;
  return t.re.length === t.im.length;
}

/** Exact equality of two tensors (shape and every entry). */
export function identical(a: CTensor, b: CTensor): boolean {
  if (Array.from(a.shape).join("x") !== Array.from(b.shape).join("x")) return false;
  if (a.re.length !== b.re.length || a.im.length !== b.im.length) return false;
  for (let i = 0; i < a.re.length; i++) if (!Object.is(a.re[i], b.re[i]) || !Object.is(a.im[i], b.im[i])) return false;
  return true;
}

/** Row-major flat index of a multi-index. */
export function flat(t: CTensor, ...idx: number[]): number {
  if (idx.length !== t.shape.length) throw new Error("index rank mismatch");
  let k = 0;
  for (let d = 0; d < idx.length; d++) k = k * t.shape[d] + idx[d];
  return k;
}

export function abs(t: CTensor, k: number): number {
  return Math.hypot(t.re[k], t.im[k]);
}

/** Plant.transfer is optional in the contract; the reference and the analytic machine must have it. */
export function transferOf(p: Plant, freqs: ArrayLike<number>): CTensor {
  if (typeof p.transfer !== "function") throw new Error(`plant ${p.name} has no transfer()`);
  return p.transfer(freqs);
}

/** ref(table) = target.referencePlant(table). */
export function ref(t: DcmTable): Plant {
  return TARGET.referencePlant(t);
}

/** dyn(table) = target.requiredDynamics(table). */
export function dyn(t: DcmTable): RequiredDynamics {
  return TARGET.requiredDynamics(t);
}

/** play(c, k) = { const p = machine.plant(c); p.setKnobs(k); return p; } */
export function play(c: Contraption, k: ArrayLike<number>): Plant {
  const p = MACHINE.plant(c);
  p.setKnobs(k);
  return p;
}

export function idealParams(over: Partial<DesignParams> = {}): DesignParams {
  return { ...MACHINE.defaultParams(), idealised: true, ...over };
}

export function realParams(over: Partial<DesignParams> = {}): DesignParams {
  return { ...MACHINE.defaultParams(), ...over };
}

export type Preset = "H1" | "chain" | "hub" | "full";

/** Preset of the random table for (N, trial): "H1" for N = 4, trial = 0, else chain / hub / full by trial % 3. */
export function presetFor(N: number, trial: number): Preset {
  if (N === 4 && trial === 0) return "H1";
  return (["chain", "hub", "full"] as const)[trial % 3];
}

/** Fixed seed of the random table for (N, model, trial). */
export function tableSeed(N: number, model: DelayModel, trial: number): number {
  const m = model === "none" ? 0 : model === "lag" ? 1 : model === "pure" ? 2 : 3;
  return 20261217 + 1000 * N + 100 * m + trial;
}

/**
 * Random table for (N, model, trial), machine plan 6.2: target.defaultTable({ regions: N, preset, delayModel: model }),
 * then normal draws added: sd 0.5 to every masked entry of A (classes 0 and 1 use the forward mask, 2 and 3 the backward
 * mask, [target][source]), sd 0.2 to every entry of G, T and D. Draw order: A class 0..3 row-major (masked entries only),
 * then G, T, D row-major.
 */
export function randomTable(N: number, model: DelayModel, trial: number): DcmTable {
  const base = TARGET.defaultTable({ regions: N, preset: presetFor(N, trial), delayModel: model });
  const t = structuredClone(base) as DcmTable;
  const z = normalStream(tableSeed(N, model, trial));
  for (let cls = 0; cls < 4; cls++) {
    const mask = cls < 2 ? t.mask.forward : t.mask.backward;
    const A = t.A[cls];
    for (let i = 0; i < A.length; i++) for (let j = 0; j < A[i].length; j++) if (mask[i][j]) A[i][j] += 0.5 * z();
  }
  for (const row of t.G) for (let j = 0; j < row.length; j++) row[j] += 0.2 * z();
  for (let k = 0; k < t.T.length; k++) t.T[k] += 0.2 * z();
  for (const row of t.D) for (let j = 0; j < row.length; j++) row[j] += 0.2 * z();
  return t;
}

/** The same table with an identity lead field (modes = regions), so that `transfer` is the region read-out itself. */
export function withIdentityLeadfield(t: DcmTable): DcmTable {
  const n = t.regions.length;
  const L = Array.from({ length: n }, (_, m) => Array.from({ length: n }, (_, r) => (m === r ? 1 : 0)));
  const c = Array.from({ length: n }, (_, m) => [...(t.c[m] ?? t.c[0])] as [number, number]);
  return { ...structuredClone(t), L, c };
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

/** Node index of the mass part of population p. */
export function massNodeOf(c: Contraption, population: number): number {
  const part = c.parts.find((q) => q.kind === "mass" && q.population === population);
  if (!part) throw new Error(`no mass part for population ${population}`);
  return part.nodes[0];
}
