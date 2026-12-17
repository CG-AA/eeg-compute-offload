// Scenario 11, `tolerance-monte-carlo` (docs/plans/experiment.md, section 4.9, D9; addendum E1, F1), report only:
// manufacturing scatter at 0.5 to 5% stiffness, raw and calibrated fits of the planted difference.
import { referencePointCalibration } from "../fit";
import { FIT_ANALYTIC, FREQS, PLANTED_DELTA } from "./constants";
import {
  Tally,
  assertCalibrationAwayFromTruth,
  compileMachine,
  fitPair,
  machinePlant,
  meanOf,
  plantedTargets,
  priorMeans,
  refPlant,
  sdOf,
  stdTable,
  tableKnobs,
  transferError,
  truthVector,
} from "./lab";
import type { ScenarioDef } from "./types";

const LEVELS = [0.5, 1, 2, 5];

function rmsError(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) ** 2;
  return Math.sqrt(s / a.length);
}

export const toleranceMonteCarlo: ScenarioDef = {
  id: "tolerance-monte-carlo",
  title: "Tolerance Monte Carlo",
  description:
    "Realistic machines with manufacturing scatter of 0.5, 1, 2 and 5% on stiffness (rod diameter a quarter of that, dampers the same, exact masses), 6 seeds each: transfer error, and the planted difference recovered raw and calibrated. Report only.",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const spec = tableKnobs(table);
    const prior = priorMeans(spec);
    const reference = refPlant(table);
    reference.setKnobs(prior);
    const refCsd0 = await reference.csd(FREQS);
    const levels = ctx.smoke ? [1] : LEVELS;
    const nSeeds = ctx.smoke ? 2 : 6;
    const sdRaw: number[] = [];
    const sdCal: number[] = [];
    let step = 0;
    for (const level of levels) {
      const tErr: number[] = [];
      const out = { raw: { diff: [] as number[], gain: [] as number[] }, cal: { diff: [] as number[], gain: [] as number[] } };
      for (let i = 0; i < nSeeds; i++) {
        const s = ctx.seed + i;
        // Make targets: the only place truth enters.
        const base = truthVector(s, spec);
        assertCalibrationAwayFromTruth(prior, [base]);
        const targets = await plantedTargets(table, base);
        // Fit: the scattered machine compiled from the default table.
        const c = compileMachine(table, { tolerance: { diameterPct: level / 4, massPct: 0, damperPct: level, seed: s } });
        const m = tally.wrap(machinePlant(c));
        const raw = await fitPair(m, targets, FIT_ANALYTIC);
        const cal = await fitPair(await referencePointCalibration(m, refCsd0), targets, { ...FIT_ANALYTIC, startJacobian: raw.base.startJacobian });
        m.setKnobs(prior);
        tErr.push(transferError(m, reference));
        // Score.
        out.raw.diff.push(raw.difference);
        out.cal.diff.push(cal.difference);
        out.raw.gain.push(rmsError(raw.base.knobs, base));
        out.cal.gain.push(rmsError(cal.base.knobs, base));
        ctx.progress(++step / (levels.length * nSeeds + 0.1), `level ${level}%, seed ${s}`);
      }
      rep.metric(`tol.${level}.transfer-error-mean`, `Transfer error against the reference, ${level}% scatter (mean)`, meanOf(tErr), "");
      for (const v of ["raw", "cal"] as const) {
        const d = out[v].diff;
        const dev = d.map((x) => Math.abs(x - PLANTED_DELTA));
        const name = v === "raw" ? "uncalibrated" : "calibrated";
        rep.metric(`tol.${level}.${v}.mean-deviation`, `Mean of (recovered difference - 0.338), ${level}%, ${name}`, meanOf(d) - PLANTED_DELTA, "log units");
        rep.metric(`tol.${level}.${v}.sd-difference`, `Sd of the recovered difference, ${level}%, ${name}`, sdOf(d), "log units");
        rep.metric(`tol.${level}.${v}.max-deviation`, `Largest |recovered difference - 0.338|, ${level}%, ${name}`, Math.max(...dev), "log units");
        rep.metric(`tol.${level}.${v}.in-band-fraction`, `Share of seeds within 0.338 +- 0.12, ${level}%, ${name}`, dev.filter((x) => x <= 0.12).length / dev.length, "");
        rep.metric(`tol.${level}.${v}.rms-gain-error`, `RMS error of the base fit's gains against truth, ${level}%, ${name}`, meanOf(out[v].gain), "log units");
      }
      sdRaw.push(sdOf(out.raw.diff));
      sdCal.push(sdOf(out.cal.diff));
    }
    const common = { plot: "tol.sd", xLabel: "stiffness scatter [%]", yLabel: "sd of the recovered difference [log units]", yScale: "log" as const };
    rep.series({ id: "tol.sd.raw", label: "uncalibrated", x: levels, y: sdRaw, ...common });
    rep.series({ id: "tol.sd.calibrated", label: "calibrated at the default table", x: levels, y: sdCal, ...common });
    rep.note("Scatter level l: rod diameter l/4 % (one draw per unit and per link stick), damper l %, exact masses. Targets at truthVector(seed + i); calibration at the prior means.");
    rep.note(`Plant evaluations (CSD runs): ${tally.count}; plus ${1 + 2 * levels.length * nSeeds} reference evaluations.`);
    ctx.progress(1, "done");
  },
};
