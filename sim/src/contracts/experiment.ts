import type { Csd } from "./tensor";
import type { Plant } from "./plant";
import type { Contraption } from "./machine";

export interface RigConfig {
  /** Sampling rate [Hz, model] and record length [s, model]. */
  fs: number;
  duration: number;
  /** Displacement sensor noise, RMS in model volts per sample. */
  sensorNoise: number;
  /** Scale on the model's innovation spectrum. */
  driveLevel: number;
  /** "welch": averaged periodogram. "mar": order-p multivariate autoregressive spectrum, as the pipeline (p = 8). */
  estimator: "welch" | "mar";
  marOrder: number;
  seed: number;
  /**
   * "noise" (default): random drive on all regions at once, Welch or MAR estimate.
   * "multisine": a known periodic drive, one region at a time; the cross-spectrum is built from the
   * measured transfer, and `estimator` and `marOrder` are ignored. A fit with a measured rig in the
   * loop needs this mode: a random-drive estimate is far too noisy for the gains.
   */
  drive?: "noise" | "multisine";
}

export interface FitOptions {
  maxIterations: number;
  /** Relative step for finite-difference gradients, as a real rig would have to do. */
  fdStep: number;
  /** Start point; defaults to the prior means. */
  start?: ArrayLike<number>;
  /** Fixed noise level relative to the target's norm, or "estimate". */
  noise: number | "estimate";
  onIteration?: (it: { iteration: number; knobs: Float64Array; cost: number }) => void;
}

export interface FitResult {
  readonly knobs: Float64Array;
  /** Posterior covariance (Laplace), [K, K] row-major. */
  readonly covariance: Float64Array;
  readonly iterations: number;
  readonly converged: boolean;
  /** Relative Frobenius error between the plant's CSD at the solution and the target. */
  readonly residual: number;
  /** Laplace approximation to the log evidence. */
  readonly logEvidence: number;
  /** Number of plant evaluations: on hardware, the number of measurement runs. */
  readonly evaluations: number;
  readonly trace: readonly { iteration: number; knobs: Float64Array; cost: number }[];
}

export interface Metric {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  /** Present when the metric is judged; absent for report-only numbers. */
  readonly threshold?: { readonly op: "<=" | ">="; readonly value: number };
  readonly pass?: boolean;
}

export interface Report {
  readonly scenario: string;
  readonly title: string;
  /** true only if every judged metric passes. Report-only scenarios have pass = null. */
  readonly pass: boolean | null;
  readonly metrics: readonly Metric[];
  /** Named series for plotting: x, and one or more y. */
  readonly series: readonly {
    id: string;
    label: string;
    x: number[];
    y: number[];
    /** Series with the same `plot` id are drawn in one chart. */
    plot?: string;
    xLabel?: string;
    yLabel?: string;
    yScale?: "linear" | "log";
  }[];
  readonly notes: readonly string[];
  readonly seconds: number;
}

export interface Scenario {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Rough run time class, so the viewer can warn before a long run. */
  readonly cost: "instant" | "seconds" | "minutes";
}

export interface ExperimentApi {
  defaultRig(): RigConfig;
  /** The machine as a measuring rig: time simulation, sensors, sampling, spectrum estimate. */
  rigPlant(c: Contraption, rig: RigConfig): Plant;
  /** Estimate a CSD from sampled signals [channels][samples]. */
  estimateCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts: Pick<RigConfig, "estimator" | "marOrder">): Csd;
  /** Turn the plant's knobs until its CSD matches the target. Leaves the plant at the solution. */
  fit(plant: Plant, target: Csd, opts?: Partial<FitOptions>): Promise<FitResult>;
  readonly scenarios: readonly Scenario[];
  run(id: string, opts?: { seed?: number; onProgress?: (fraction: number, note: string) => void }): Promise<Report>;
}
