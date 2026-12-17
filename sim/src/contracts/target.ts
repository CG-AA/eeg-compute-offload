import type { Csd } from "./tensor";
import type { KnobSpec, Plant } from "./plant";

export type PopulationKind = "ss" | "sp" | "ii" | "dp";

/**
 * How delays are treated.
 *  - "none": no delays. Reference, SPM-with-delays-off and the machine agree exactly.
 *  - "lag":  each directed link carries a first-order lag 1/(1 + s d). Self terms are instant.
 *            This is what a follower of finite bandwidth does; the machine realises it exactly.
 *  - "pure": each directed link carries a pure delay exp(-s d). Self terms are instant.
 *  - "spm":  SPM's dense delay operator (spm_dcm_delay, 256-term series). Reference only:
 *            no sparse machine can realise it (see oracle/spike/RESULTS.md).
 */
export type DelayModel = "none" | "lag" | "pure" | "spm";

/** A DCM table: everything needed to say which model is to be played. Log-scalings as in SPM. */
export interface DcmTable {
  readonly regions: readonly string[];
  /** Which extrinsic links exist, [target][source]. Backward links use `backward`. */
  readonly mask: { readonly forward: boolean[][]; readonly backward: boolean[][] };
  /**
   * Extrinsic log-gains, four classes, each [target][source]:
   * A[0] forward sp->ss, A[1] forward sp->dp, A[2] backward dp->sp, A[3] backward dp->ii.
   * Entries outside the mask are ignored (SPM sets them to -32).
   */
  readonly A: readonly [number[][], number[][], number[][], number[][]];
  /** Intrinsic log-scalings [region][4], on G7, G2, G3, G4 as in spm_fx_cmc. Default 0. */
  readonly G: number[][];
  /** Time-constant log-scalings [4] for ss, sp, ii, dp. Default 0. */
  readonly T: number[];
  /** Sigmoid slope log-scaling. Default 0. */
  readonly S: number;
  /** Delay log-scalings [target][source]; diagonal = intrinsic (1 ms), off-diagonal = extrinsic (8 ms). */
  readonly D: number[][];
  /** Innovation spectrum per region: [log amplitude, log exponent]. */
  readonly a: [number, number][];
  /** Common channel noise: [log amplitude, log exponent]. */
  readonly b: [number, number];
  /**
   * Channel-specific noise per output mode: [log amplitude, log exponent].
   * Only c[0][1] is used as the exponent for every mode, as SPM does (spm_csd_mtf_gu.m).
   */
  readonly c: [number, number][];
  /** State contribution weights per region [8] (SPM's J; default sp voltage only). */
  readonly J: number[][];
  /** Lead field, [mode][region]. Sets the signal scale against channel noise. */
  readonly L: number[][];
  readonly delayModel: DelayModel;
}

export interface Population {
  readonly id: string; // e.g. "r4.sp"
  readonly region: number; // 0-based
  readonly kind: PopulationKind;
  /** Synaptic time constant in model seconds. */
  readonly tau: number;
}

/**
 * One directed influence. With all links, each population p obeys
 *   v_p'' + (2/tau_p) v_p' + v_p/tau_p^2 = (1/tau_p) * [ sum_links rate * Delay{v_source} + sum_drives gain * u ]
 * where rate = rate0 * exp(knob value) if the link has a knob, else rate0.
 * rate0 is signed and already contains the sigmoid slope at rest.
 */
export interface Link {
  readonly target: number; // population index
  readonly source: number; // population index
  readonly rate0: number;
  /** Delay in model seconds; ignored when delayModel is "none". Zero for self links. */
  readonly delay: number;
  readonly kind: "self" | "intrinsic" | "extrinsic";
  /** Index into `knobs`, if this link's strength is a run-time knob. */
  readonly knob?: number;
}

/**
 * Medium-neutral statement of what the physics must do (the repo's L1 "required dynamics").
 * Defined for delay models "none", "lag" and "pure"; requesting it for "spm" is an error.
 */
export interface RequiredDynamics {
  readonly regions: readonly string[];
  readonly populations: readonly Population[];
  readonly links: readonly Link[];
  /** Endogenous drive per region: enters population `target` with `gain` (512 in SPM). */
  readonly drives: readonly { region: number; target: number; gain: number }[];
  /** Region signal = sum of weight * v_population. */
  readonly readout: readonly { region: number; population: number; weight: number }[];
  /** Lead field [mode][region], applied digitally after sensing. */
  readonly leadfield: number[][];
  readonly knobs: readonly KnobSpec[];
  /**
   * Knob values of the table these dynamics were built from, same order as `knobs`.
   * Informative only: a plant compiled from these dynamics still starts at each knob's priorMean,
   * and the caller sets the table's values with setKnobs.
   */
  readonly knobValues?: readonly number[];
  readonly delayModel: Exclude<DelayModel, "spm">;
  /** Spectra in model units at model frequencies (Hz), two-sided per Hz. */
  readonly spectra: SpectralModel;
}

export interface SpectralModel {
  /** Innovation spectrum Gu for region r. */
  innovation(freqHz: number, region: number): number;
  /** Common channel noise Gn, added to every entry of the CSD. */
  noiseCommon(freqHz: number): number;
  /** Channel-specific noise Gs, added to the diagonal. */
  noiseSpecific(freqHz: number, mode: number): number;
}

export interface SpmFit {
  readonly table: DcmTable;
  readonly observed?: Csd;
  readonly fitted?: Csd;
  readonly freeEnergy?: number;
}

export interface TargetApi {
  /** SPM prior table for n regions with the given mask preset. */
  defaultTable(opts?: { regions?: number; preset?: "H1" | "chain" | "hub" | "full"; delayModel?: DelayModel }): DcmTable;
  /** The 12 (or however many the mask gives) extrinsic gain knobs of a table, in fixed order. */
  knobsOf(table: DcmTable): KnobSpec[];
  requiredDynamics(table: DcmTable): RequiredDynamics;
  /** The digital reference. Supports every delay model including "spm". */
  referencePlant(table: DcmTable): Plant;
  /** Loader slot for SPM25 DCM .mat files (MAT v5 / v7). Throws a clear error on unsupported files. */
  loadSpmMat(bytes: Uint8Array): SpmFit;
}
