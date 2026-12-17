// Reduced-variant builder (docs/plans/machine.md 4.15; addendum E4). Imported by src/machine/index.ts.
import type { DesignParams, LimitCheck, RequiredDynamics } from "../../../contracts";
import { fullNetwork } from "../design/network";
import type { ReducedBuilder } from "../types";
import { fitReducedDetailed } from "./fit";

export { fitReduced, fitReducedDetailed } from "./fit";

/** Off-diagonal error above which the check message says that coupling is not reproduced. */
export const REDUCED_COUPLING_NOTE_ABOVE = 0.5;

const fmt = (v: number): string => (Number.isFinite(v) ? v.toPrecision(3) : String(v));

/**
 * One resonator per region, one follower per directed region pair, fitted to the full lag-model transfer at prior
 * knobs. Returns the network and two report-only checks (always ok): `reduced-fit-error` and
 * `reduced-fit-error-offdiag`. Criterion M5: the error is reported, never judged.
 */
export const reducedNetwork: ReducedBuilder = (dynamics: RequiredDynamics, _params: DesignParams) => {
  const fit = fitReducedDetailed(fullNetwork(dynamics));
  const f0 = Array.from(fit.params.f0, (v) => v.toFixed(1)).join(", ");
  const zeta = Array.from(fit.params.zeta, (v) => v.toFixed(2)).join(", ");
  const coupling =
    fit.errorOffDiagonal > REDUCED_COUPLING_NOTE_ABOVE
      ? ` It does not reproduce between-region coupling (off-diagonal error ${fmt(fit.errorOffDiagonal)}).`
      : "";
  const knobNote =
    "Each pair's follower gain moves with the mean of the log-gains of the pair's full links (a choice, not a derivation).";
  const base =
    `Reduced variant (one resonator per region; f0 = ${f0} Hz model, damping ${zeta}): ` +
    `reported, not judged. Relative transfer error against the full network at prior knobs over 4 to 45 Hz: ` +
    `${fmt(fit.error)} overall, ${fmt(fit.errorDiagonal)} on the diagonal, ${fmt(fit.errorOffDiagonal)} off the diagonal.`;
  const checks: LimitCheck[] = [
    {
      id: "reduced-fit-error",
      ok: true,
      value: fit.error,
      limit: Infinity,
      unit: "-",
      message: `${base}${coupling} ${knobNote}`,
    },
    {
      id: "reduced-fit-error-offdiag",
      ok: true,
      value: fit.errorOffDiagonal,
      limit: Infinity,
      unit: "-",
      message:
        `Reduced variant, between-region paths only: relative error ${fmt(fit.errorOffDiagonal)} (reported, not judged).` + coupling,
    },
  ];
  return { net: fit.net, checks };
};
