import type { CTensor, Csd } from "./tensor";

/** One adjustable run-time setting. For the DCM these are the link log-gains. */
export interface KnobSpec {
  /** Stable id, e.g. "A2[3<-4]" (class, target <- source, 1-based as in the paper). */
  readonly id: string;
  readonly label: string;
  /** Prior mean and variance in log units (SPM: 0 and 1/16 for extrinsic gains). */
  readonly priorMean: number;
  readonly priorVar: number;
  /** Bounds for the fit and for sliders only. setKnobs accepts values outside them without clamping. */
  readonly min: number;
  readonly max: number;
}

/**
 * Anything that can "play a DCM table": set the knobs, get cross-spectra.
 * Implemented by the digital reference (target), the analytic machine (machine) and the
 * measured virtual rig (experiment). The fit and every test use only this interface.
 */
export interface Plant {
  readonly name: string;
  readonly knobs: readonly KnobSpec[];
  /** Number of output modes M. */
  readonly outputs: number;
  getKnobs(): Float64Array;
  /** Values are used as given, never clamped. A value of -32 switches that link off (as SPM's masked entries). */
  setKnobs(values: ArrayLike<number>): void;
  /** Cross-spectra [F, M, M] at model frequencies. Async: a measured rig runs a time simulation. */
  csd(freqs: ArrayLike<number>): Promise<Csd>;
  /** Transfer [F, M, U], drive per region to output mode. Absent on a measured rig. */
  transfer?(freqs: ArrayLike<number>): CTensor;
}
