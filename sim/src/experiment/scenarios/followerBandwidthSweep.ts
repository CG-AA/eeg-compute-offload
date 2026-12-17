// Scenario 10, `follower-bandwidth-sweep` (docs/plans/experiment.md, section 4.9; addendum F1), report only:
// realistic machines with finite follower bandwidth; transfer error and the planted difference, raw and calibrated.
import type { Csd } from "../../contracts";
import { referencePointCalibration } from "../fit";
import { FIT_ANALYTIC, FREQS, PLANTED_DELTA } from "./constants";
import { Tally, compileMachine, fitPair, lagTargetBase, lagTargets, machinePlant, priorMeans, refPlant, stdTable, assertCalibrationAwayFromTruth, transferError } from "./lab";
import type { ScenarioDef } from "./types";

const ALL = [50, 100, 200, 500, 1000, 2000, 5000, Infinity];
const FITTED = new Set([200, 1000, 5000, Infinity]);

const idOf = (hz: number): string => (Number.isFinite(hz) ? String(hz) : "inf");

/**
 * Bandwidth above which the error stays at or below `level`: the last place where it falls through `level` between
 * neighbouring finite bandwidths with every larger finite bandwidth at or below `level`, log-interpolated. null if
 * there is none (never above the level, or still above it at the largest finite bandwidth).
 */
export function crossing(bw: readonly number[], err: readonly number[], level = 0.01): number | null {
  const n = bw.filter((b) => Number.isFinite(b)).length;
  let found: number | null = null;
  for (let i = 0; i + 1 < n; i++) {
    if (err[i] > level && err[i + 1] <= level) {
      const t = (Math.log(level) - Math.log(err[i])) / (Math.log(err[i + 1]) - Math.log(err[i]));
      found = Math.exp(Math.log(bw[i]) + t * (Math.log(bw[i + 1]) - Math.log(bw[i])));
    } else if (err[i + 1] > level) found = null;
  }
  return found;
}

export const followerBandwidthSweep: ScenarioDef = {
  id: "follower-bandwidth-sweep",
  title: "Follower bandwidth sweep",
  description:
    "Realistic machines with follower bandwidth 50 Hz to 5 kHz and ideal: transfer error against the lag reference, the bandwidth needed for 1%, and the planted difference recovered raw and calibrated. Report only.",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const reference = refPlant(table);
    const prior = priorMeans(reference);
    reference.setKnobs(prior);
    const refCsd0 = await reference.csd(FREQS);
    const bws = ctx.smoke ? [200, Infinity] : ALL;
    assertCalibrationAwayFromTruth(prior, [lagTargetBase(ctx.seed)]);
    const targets: { base: Csd; planted: Csd } = await lagTargets(ctx.seed);
    const errs: number[] = [];
    let step = 0;
    for (const hz of bws) {
      const m = tally.wrap(machinePlant(compileMachine(table, { followerBandwidthHz: hz })));
      m.setKnobs(prior);
      const e = transferError(m, reference);
      errs.push(e);
      rep.metric(`bw.${idOf(hz)}.transfer-error`, `Transfer error against the lag reference, follower bandwidth ${Number.isFinite(hz) ? `${hz} Hz` : "ideal"}`, e, "");
      if (FITTED.has(hz)) {
        const raw = await fitPair(m, targets, FIT_ANALYTIC);
        const cal = await fitPair(await referencePointCalibration(m, refCsd0), targets, { ...FIT_ANALYTIC, startJacobian: raw.base.startJacobian });
        rep.metric(`bw.${idOf(hz)}.deviation-raw`, `|recovered difference - 0.338|, uncalibrated, ${idOf(hz)} Hz`, Math.abs(raw.difference - PLANTED_DELTA), "log units");
        rep.metric(`bw.${idOf(hz)}.deviation-calibrated`, `|recovered difference - 0.338|, calibrated, ${idOf(hz)} Hz`, Math.abs(cal.difference - PLANTED_DELTA), "log units");
      }
      ctx.progress(++step / (bws.length + 0.1), `bandwidth ${idOf(hz)}`);
    }
    const req = crossing(bws, errs);
    if (req !== null) rep.metric("bw.required-for-1pct", "Follower bandwidth above which the transfer error stays at or below 1% (log-interpolated)", req, "Hz (machine)");
    else rep.note("bw.required-for-1pct: the transfer error does not fall through 0.01 for good between two neighbouring finite bandwidths of the sweep; left out.");
    const fe = errs.filter((_, i) => Number.isFinite(bws[i]));
    if (fe.some((e, i) => i > 0 && e > fe[i - 1])) rep.note("The transfer error does not fall monotonically with the follower bandwidth over this sweep.");
    const fin = bws.map((b, i) => [b, errs[i]] as const).filter(([b]) => Number.isFinite(b));
    rep.series({
      id: "bw.transfer-error",
      label: "transfer error against the lag reference",
      x: fin.map(([b]) => b),
      y: fin.map(([, e]) => e),
      plot: "bw.transfer-error",
      xLabel: "follower bandwidth [Hz, machine]",
      yLabel: "relative transfer error",
      yScale: "log",
    });
    const inf = bws.indexOf(Infinity);
    if (inf >= 0) rep.note(`Ideal followers (not plotted): transfer error ${errs[inf].toPrecision(3)}.`);
    rep.note("Calibration: once per machine against the digital reference at the default table; targets at truthVector(seed + 100) (addendum F1).");
    rep.note(`Plant evaluations (CSD runs): ${tally.count}; plus 3 reference evaluations.`);
    ctx.progress(1, "done");
  },
};
