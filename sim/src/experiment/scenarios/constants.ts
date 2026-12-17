// Constants of the scenarios (docs/plans/experiment.md, section 3.6; addendum F2, F3, F8).
// Thresholds are written in each scenario next to its metric, as section 4.9 states them; do not tune them.
import { PAPER_FREQS_HZ } from "../../contracts";

/** The paper's grid: the 42 integers 4..45 Hz. */
export const FREQS: readonly number[] = Object.freeze([...PAPER_FREQS_HZ]);

/** The planted difference of criterion E3: +0.338 on A{2} 4 -> 3. */
export const PLANTED_KNOB_ID = "A2[3<-4]";
export const PLANTED_DELTA = 0.338;

/** Fixed relative noise level of every judged fit (plan D8). */
export const FIT_NOISE = 0.003;
/** Standard deviation of random truth tables around the prior means. */
export const TRUTH_SD = 0.25;

/** Fit settings with an analytic plant in the loop. */
export const FIT_ANALYTIC = Object.freeze({ noise: 0.003, fdStep: 1e-3, maxIterations: 40 } as const);
/** Fit settings with a measured rig in the loop: Jacobian measured once with a large step. */
export const FIT_RIG = Object.freeze({ noise: 0.003, fdStep: 0.2, maxIterations: 12, jacobianRefresh: Infinity, tolCost: 1e-4 } as const);

/**
 * "1% stiffness scatter" (plan D12, addendum F3): rod diameter 0.25% (stiffness goes with diameter^4), damper 1%,
 * exact masses; the machine draws one diameter error per unit and one per link stick (addendum E1).
 */
export const SCATTER_1PCT = Object.freeze({ diameterPct: 0.25, massPct: 0, damperPct: 1 } as const);

/**
 * Addendum F2: which variant of E3 part (b) is judged. The owner settled "calibrated" on 2026-12-17 (card D2); the
 * other variant is reported beside it. Flip this one constant to judge the uncalibrated machine instead.
 */
export const E3B_JUDGED: "calibrated" | "raw" = "calibrated";

/** Random stream key of truth tables (plan 4.1). */
export const STREAM_TRUTH = 11;

/** Truth tables of the lag targets used with calibrated plants are drawn at seed + this offset (addendum F1). */
export const LAG_TARGET_SEED_OFFSET = 100;

/** Knob value that switches a follower off, as SPM's masked entries (contract plant.ts). */
export const KNOB_OFF = -32;
