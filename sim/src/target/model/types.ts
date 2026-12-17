// Public extra types of the target category and the internal types of the model package.
// Plan: docs/plans/target.md, section 3.2.
import type { CTensor, Csd, DcmTable, DelayModel, Plant, RequiredDynamics, SpectralModel, SpmFit } from "../../contracts";
import type { MatValue } from "../mat/types";

export type MaskPreset = "H1" | "chain" | "hub" | "full";

/** RequiredDynamics plus the table's knob values, same order as `knobs`. */
export interface RequiredDynamicsEx extends RequiredDynamics {
  readonly knobValues: readonly number[];
}

export interface ReferencePlant extends Plant {
  /** Always present on the reference. [F, M, U]. */
  transfer(freqs: ArrayLike<number>): CTensor;
  /** A copy of the table with the current knob values written into A. */
  currentTable(): DcmTable;
}

/** Real state space x' = A x + B u, y = C x. Matrices row-major. */
export interface StateSpace {
  readonly n: number;
  readonly inputs: number;
  readonly outputs: number;
  /** n * n */
  readonly A: Float64Array;
  /** n * inputs */
  readonly B: Float64Array;
  /** outputs * n */
  readonly C: Float64Array;
  /** "r1.ss.v", "r1.ss.i", ..., "lag:17" (17 = index of the link in requiredDynamics().links). */
  readonly stateLabels: readonly string[];
}

export interface Stability {
  /** Largest real part of an eigenvalue [1/s]; null for "pure" (infinite-dimensional). */
  readonly maxRealEig: number | null;
  /** Frequency [Hz] and damping ratio of that eigenvalue. */
  readonly freqHz: number | null;
  readonly zeta: number | null;
  readonly stable: boolean | null;
}

export interface SpmDelayInfo {
  readonly outerIterations: number;
  readonly innerMax: number;
  readonly converged: boolean;
  readonly finite: boolean;
  readonly tol: number;
}

/** Relative Frobenius errors of the transfer over `freqs`, |a - b| / |b|. */
export interface DelayGaps {
  readonly noneVsSpm: number;
  readonly spmFirstOrderVsSpm: number;
  readonly allDelayedVsSpm: number;
  readonly lagVsSpm: number;
  readonly pureVsSpm: number;
  readonly lagVsPure: number;
  readonly lagVsNone: number;
}

export interface TargetExtras {
  readonly DEFAULT_LEADFIELD_SCALE: 10;
  /** Throws TargetError "bad-table" naming the field. */
  validateTable(table: DcmTable): void;
  /** Validate and deep copy; for JSON import. */
  parseTable(json: unknown): DcmTable;
  maskPreset(regions: number, preset: MaskPreset): { forward: boolean[][]; backward: boolean[][] };
  knobValues(table: DcmTable): Float64Array;
  /** -1 if absent. */
  knobIndex(table: DcmTable, id: string): number;
  withKnobs(table: DcmTable, values: ArrayLike<number>): DcmTable;
  /** knobs += N(0, sd), sd default 0.25. */
  perturbKnobs(table: DcmTable, opts: { seed: number; sd?: number }): DcmTable;
  withDelayModel(table: DcmTable, delayModel: DelayModel): DcmTable;
  /** scale default 10. */
  syntheticLeadfield(modes: number, regions: number, scale?: number): number[][];
  /** Resizes c to L.length (copies c[0]). */
  withLeadfield(table: DcmTable, L: number[][]): DcmTable;
  /** none: J0; lag: augmented; spm: Q J0; pure: throws. */
  stateSpace(table: DcmTable): StateSpace;
  stability(table: DcmTable): Stability;
  /** Ignores table.delayModel. */
  spmDelayInfo(table: DcmTable): SpmDelayInfo;
  /** Default freqs: PAPER_FREQS_HZ. */
  delayGaps(table: DcmTable, freqs?: ArrayLike<number>): DelayGaps;
  /** |noise part|_F / |CSD|_F. */
  noiseShare(table: DcmTable, freqs?: ArrayLike<number>): number;
  spectra(table: DcmTable): SpectralModel;
  /** S = T diag(Gu) T^H + Gn + diag(Gs); T is [F, M, U]. The one CSD builder (units.ts item 6). */
  csdFromTransfer(transfer: CTensor, freqs: ArrayLike<number>, spectra: SpectralModel): Csd;
  /** SPM's prediction for a loaded fit: spm model, finite-difference slope, structured innovations and filter. */
  spmPredict(fit: SpmFit): Csd;
  readMat(bytes: Uint8Array): Record<string, MatValue>;
}

// ------------------------------------------------------------------ internal types

/** Effective parameters, after all log-scalings. */
export interface Rates {
  /** Regions. */
  readonly n: number;
  /** [4] seconds, ss sp ii dp. */
  readonly tau: Float64Array;
  /** [n*10] row-major, 1/s, columns G1..G10. */
  readonly G: Float64Array;
  /** [4] of [n*n] row-major [target][source]; 0 outside the mask; lateral factor applied. */
  readonly Aeff: readonly Float64Array[];
  /** [4] of [n*n]: the lateral divisor (1 or 5) of each entry. */
  readonly lateral: readonly Float64Array[];
  /** Sigmoid slope at rest. */
  readonly dS: number;
  /** [n] seconds. */
  readonly delayIntrinsic: Float64Array;
  /** [n*n] seconds, [target][source], diagonal unused. */
  readonly delayExtrinsic: Float64Array;
}

/** Linearisation at x = 0 in SPM state order: x' = J x + B u, y = C x. */
export interface Lin {
  /** Number of states (8 * regions). */
  readonly n: number;
  readonly inputs: number;
  readonly outputs: number;
  readonly J: Float64Array;
  readonly B: Float64Array;
  readonly C: Float64Array;
}

/** SPM's structured innovations, filter, and the frequency grid they refer to. */
export interface SpectralExtras {
  readonly d: number[][];
  readonly f: [number, number];
  readonly gridHz: readonly number[];
}
