// Types of the spectrum estimators. See docs/plans/experiment.md, sections 3.2, 4.4 and 4.8.
import type { Csd } from "../../contracts";

export interface WelchOptions {
  /** Segment length in seconds (default 2). A record shorter than one segment uses one segment. */
  segmentSeconds: number;
  /** Fraction of a segment shared with the next one (default 0.5). */
  overlap: number;
  /** Periodic window (default "hann"). */
  window: "hann" | "rect";
  /** Remove each segment's mean before the transform (default true). */
  detrend: boolean;
}

export interface WelchInfo {
  segmentSamples: number;
  step: number;
  segments: number;
  /** Equivalent number of independent averages (Welch 1967; Harris 1978, eq. 21). */
  effectiveAverages: number;
}

export interface MarOptions {
  /** Model order p (default 8, as spm_dcm_csd_data.m). */
  order: number;
  /** "pipeline": the EEG pipeline's short windows, averaged, principal mode. "pooled": one model over all epochs. */
  mode: "pipeline" | "pooled";
  /** Epoch length in seconds (default 4). */
  epochSeconds: number;
  /** Window length in seconds inside an epoch (default 2). */
  windowSeconds: number;
  /** Pipeline mode: keep the principal mode of the window spectra instead of their mean (default true). */
  principalMode: boolean;
}

/** x_t = sum_k B_k x_{t-k} + e_t.  B[k-1] is M*M row-major.  noiseCov is M*M row-major. */
export interface MarModel {
  order: number;
  channels: number;
  B: Float64Array[];
  noiseCov: Float64Array;
  /** Number of response rows the model was fitted on. */
  rows: number;
}

/**
 * A CSD that may carry notes about how it was made (addendum F10: a MAR order lowered to fit the window).
 * Structurally a contract `Csd`; the extra fields are optional.
 */
export type CsdEx = Csd & { readonly notes?: readonly string[]; readonly marOrderUsed?: number };
