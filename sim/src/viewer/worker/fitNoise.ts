// The noise level a fit back assumes (acceptance finding: Fit back on the rig measurement drove knobs to their
// bounds). Pure: no DOM, used by the engine in the worker and by the tests panel for its text.
import type { RigConfig } from "../../contracts";

/**
 * Predicted relative error per bin of the Welch estimate: 1 / sqrt(effective averages), for 2 s Hann segments at
 * 50 % overlap (the rig's setting). Overlap correlation of two neighbouring segments' windows is
 * (sum w_j w_{j+L/2} / sum w_j^2)^2 = 1/36 for that window.
 * null for the MAR estimator (no closed form) and for records shorter than one segment.
 */
export function welchPredictedError(rig: Pick<RigConfig, "fs" | "duration" | "estimator">): number | null {
  if (rig.estimator !== "welch") return null;
  const samples = Math.round(rig.fs * rig.duration);
  const L = Math.round(2 * rig.fs);
  if (!(L >= 2) || samples < L) return null;
  const step = Math.floor(L / 2);
  const segments = Math.floor((samples - L) / step) + 1;
  const rho = 1 / 36;
  const effective = segments / (1 + 2 * (1 - 1 / segments) * rho);
  return 1 / Math.sqrt(effective);
}

/**
 * Noise level for a fit whose target spectra come from `data`.
 * - An explicit `requested` level wins.
 * - Rig data (a random-drive estimate) carry an estimation error of order 1 / sqrt(averages), often 10 % or more.
 *   The fit's default 0.003 is meant for noise-free analytic targets; with it the data term outweighs the priors
 *   by about (0.1 / 0.003)^2 = 1000 and the fit chases the estimation noise into the knob bounds. So the fit
 *   assumes the Welch estimate's predicted error, or estimates the level from the residual when there is no
 *   prediction (MAR estimator).
 * - Analytic data: undefined, the fit's own default applies.
 */
export function fitNoiseFor(
  data: "reference" | "rig",
  rig: Pick<RigConfig, "fs" | "duration" | "estimator">,
  requested?: number | "estimate",
): { noise: number | "estimate" | undefined; note: string } {
  if (requested !== undefined) return { noise: requested, note: requested === "estimate" ? "Noise level estimated from the residual (requested)." : `Noise level ${requested} of the target's norm (requested).` };
  if (data === "reference") return { noise: undefined, note: "Noise-free reference targets: the fit's default noise level." };
  const e = welchPredictedError(rig);
  if (e !== null) return { noise: e, note: "Rig targets: noise level set to the Welch estimate's predicted error per bin." };
  return { noise: "estimate", note: "Rig targets without a predicted error (MAR estimate): noise level estimated from the residual." };
}
