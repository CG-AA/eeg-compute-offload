// Scenario 9, `isolation-sweep` (docs/plans/experiment.md, section 4.9; addendum F1): powered against passive links,
// criterion M4's thresholds on the transfer error, and what a fit recovers at each isolation.
import type { Csd } from "../../contracts";
import { FIT_ANALYTIC } from "./constants";
import { Tally, compileMachine, fitPair, lagTargets, machinePlant, priorMeans, stdTable, transferError } from "./lab";
import type { ScenarioDef } from "./types";

const LEVELS = [1, 0.99, 0.9, 0.5, 0] as const;
const JUDGED: Partial<Record<(typeof LEVELS)[number], number>> = { 0.9: 0.2, 0: 0.8 };

export const isolationSweep: ScenarioDef = {
  id: "isolation-sweep",
  title: "Powered against passive links",
  description:
    "Idealised machines at isolation 1, 0.99, 0.9, 0.5 and 0 (0 = the same sticks tied straight to the source masses): transfer error against the powered machine (criterion M4: at 0.9 at least 0.20, at 0 at least 0.80) and the planted difference a fit recovers.",
  cost: "seconds",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const powered = tally.wrap(machinePlant(compileMachine(table, { idealised: true, isolation: 1 })));
    const prior = priorMeans(powered);
    powered.setKnobs(prior);
    let targets: { base: Csd; planted: Csd } | null = null;
    if (!ctx.smoke) targets = await lagTargets(ctx.seed);
    const errs: number[] = [];
    const diffs: number[] = [];
    let step = 0;
    for (const iso of LEVELS) {
      const p = tally.wrap(machinePlant(compileMachine(table, { idealised: true, isolation: iso })));
      p.setKnobs(prior);
      const e = transferError(p, powered);
      errs.push(e);
      if (iso !== 1) {
        const limit = JUDGED[iso];
        rep.metric(`iso.${iso}.transfer-error`, `Transfer error against the powered machine, isolation ${iso}`, e, "", limit !== undefined ? { op: ">=", value: limit } : undefined);
      }
      if (targets) {
        const pair = await fitPair(p, targets, { ...FIT_ANALYTIC, maxIterations: 20 });
        diffs.push(pair.difference);
        rep.metric(`iso.${iso}.recovered-difference`, `Recovered planted difference, isolation ${iso}`, pair.difference, "log units");
        rep.metric(`iso.${iso}.residual`, `Relative residual of the base fit, isolation ${iso}`, pair.base.residual, "");
      }
      ctx.progress(++step / (LEVELS.length + 0.1), `isolation ${iso}`);
    }
    const x = [...LEVELS];
    rep.series({ id: "iso.transfer-error", label: "transfer error against the powered machine", x, y: errs, plot: "iso.transfer-error", xLabel: "isolation", yLabel: "relative transfer error", yScale: "linear" });
    if (diffs.length === LEVELS.length)
      rep.series({ id: "iso.recovered-difference", label: "recovered planted difference (planted 0.338)", x, y: diffs, plot: "iso.recovered-difference", xLabel: "isolation", yLabel: "recovered difference [log units]", yScale: "linear" });
    if (ctx.smoke) rep.note("Smoke run: no fits.");
    rep.note("Targets for the fits: lag reference at truthVector(seed + 100) and the same plus 0.338 on A2[3<-4] (addendum F1).");
    rep.note(`Plant evaluations (CSD runs): ${tally.count}${targets ? "; plus 2 reference evaluations to make the targets" : ""}.`);
    ctx.progress(1, "done");
  },
};
