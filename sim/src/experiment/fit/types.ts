// Types of the fit package (docs/plans/experiment.md, section 3.5).
import type { Csd, FitResult, Plant } from "../../contracts";

/** Options of `fit` beyond the contract's FitOptions. */
export interface FitExtras {
  /** 1: new finite-difference Jacobian after every accepted step. n: after every n-th. Infinity: only the first. */
  jacobianRefresh: number;
  /** Raw Jacobian [n * K] at the start point, from an earlier FitResultEx.startJacobian. */
  startJacobian?: Float64Array;
  /** Relative decrease of the objective that ends the fit. Default 1e-10. */
  tolCost: number;
  /** Largest component of one step. Default 1.0. */
  maxStep: number;
  /** Lower bound of the relative noise level for noise "estimate". Default 1e-6. */
  noiseFloor: number;
}

export interface FitResultEx extends FitResult {
  /** The relative noise level used at the end. */
  readonly noiseLevel: number;
  readonly termination: "gradient" | "step" | "cost" | "maxIterations" | "stalled";
  /** Plant evaluations that threw or returned non-finite values. */
  readonly failedEvaluations: number;
  /** Knob indices within 1e-9 of min or max. */
  readonly atBound: readonly number[];
  /** Raw [n * K], d hvec(csd) / d knob at the start point. */
  readonly startJacobian: Float64Array;
  /** Raw [n * K] used for the covariance. */
  readonly jacobian: Float64Array;
}

export interface Sensitivity {
  readonly n: number;
  readonly K: number;
  /** [n * K] row-major, d hvec(csd) / d knob, divided by |hvec(csd(at))|. */
  readonly jacobian: Float64Array;
  /** [K], descending. */
  readonly singularValues: Float64Array;
  /** [K * K], row i is the knob direction of singular value i. */
  readonly rightVectors: Float64Array;
  readonly conditionNumber: number;
  readonly evaluations: number;
}

export interface CalibratedPlant extends Plant {
  readonly inner: Plant;
  /** Delta, added to every measurement. */
  readonly correction: Csd;
  /** |Delta|_F / |reference|_F. */
  readonly correctionNorm: number;
  readonly at: Float64Array;
}
