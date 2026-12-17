// Scenario 6, `e4-negative-controls` (docs/plans/experiment.md, section 4.9; addendum F12): criterion E4.
// Two controls that must fail: passive links (isolation 0), and fitting spm-generated data with the lag machine.
// pass = true means "both controls failed as they must".
import type { Csd, Plant } from "../../contracts";
import { FIT_ANALYTIC, PLANTED_DELTA } from "./constants";
import { Tally, compileMachine, fitPair, machinePlant, plantedTargets, priorMeans, stdTable, tableKnobs } from "./lab";
import type { FitOpts } from "./lab";
import type { ScenarioContext, ScenarioDef } from "./types";

async function control(ctx: ScenarioContext, name: "passive" | "spm", plant: Plant, targets: { base: Csd; planted: Csd }, opts: FitOpts): Promise<Float64Array> {
  const rep = ctx.report;
  const pair = await fitPair(plant, targets, opts);
  rep.metric(`e4.${name}.residual`, `Relative residual of the base fit, ${name} control (must be large)`, pair.base.residual, "", { op: ">=", value: 0.1 });
  rep.metric(`e4.${name}.deviation`, `|recovered difference - 0.338|, ${name} control (must miss)`, Math.abs(pair.difference - PLANTED_DELTA), "log units", { op: ">=", value: 0.05 });
  rep.metric(`e4.${name}.recovered-difference`, `Recovered difference, ${name} control`, pair.difference, "log units");
  rep.metric(`e4.${name}.knobs-at-bound`, `Knobs at a bound after the base fit, ${name} control`, pair.base.atBound.length, "count");
  rep.metric(`e4.${name}.converged`, `Base fit converged (1) or not (0), ${name} control`, pair.base.converged ? 1 : 0, "");
  rep.metric(`e4.${name}.evaluations`, `Plant evaluations of the two fits, ${name} control`, pair.evaluations, "count");
  if (pair.base.failedEvaluations + pair.planted.failedEvaluations > 0)
    rep.note(`${name} control: ${pair.base.failedEvaluations + pair.planted.failedEvaluations} plant evaluations failed (treated as failed runs by the fit).`);
  return pair.base.knobs;
}

export const e4NegativeControls: ScenarioDef = {
  id: "e4-negative-controls",
  title: "E4: controls that must fail (pass = both controls failed as they must)",
  description:
    "Negative controls of criterion E4: the idealised machine with passive links (isolation 0) fitted to lag-reference data, and the idealised powered machine fitted to data from SPM's delay operator. Both must miss the planted +0.338 and leave a large residual.",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const opts: FitOpts = { ...FIT_ANALYTIC, maxIterations: ctx.smoke ? 6 : 40 };
    const prior = priorMeans(tableKnobs(stdTable()));

    // Control "passive": targets from the lag reference at the prior means.
    const lagTargets = await plantedTargets(stdTable("lag"), prior);
    const passive = tally.wrap(machinePlant(compileMachine(stdTable(), { idealised: true, isolation: 0 })));
    const kPassive = await control(ctx, "passive", passive, lagTargets, opts);
    ctx.progress(0.5, "passive control");

    // Control "spm": targets from SPM's delay operator at the prior means (where it converges), powered idealised machine.
    const spmTargets = await plantedTargets(stdTable("spm"), prior);
    const powered = tally.wrap(machinePlant(compileMachine(stdTable(), { idealised: true })));
    const kSpm = await control(ctx, "spm", powered, spmTargets, opts);
    ctx.progress(0.98, "spm control");

    const x = Array.from({ length: prior.length }, (_, k) => k + 1);
    const common = { plot: "e4.gains", xLabel: "knob index", yLabel: "log-gain", yScale: "linear" as const };
    rep.series({ id: "e4.gains.true", label: "true gains of the base targets (prior means)", x, y: Array.from(prior), ...common });
    rep.series({ id: "e4.passive.gains.recovered", label: "recovered, passive links", x, y: Array.from(kPassive), ...common });
    rep.series({ id: "e4.spm.gains.recovered", label: "recovered, spm data", x, y: Array.from(kSpm), ...common });
    rep.note("pass = true means that both controls failed as they must: the machine cannot reproduce the data and misses the planted difference.");
    rep.note("Expected (addendum F12): a recovered difference near 0, not the spike's +0.07 (that was for a machine with trimmed dampers); the criterion is only that it misses.");
    rep.note(`Plant evaluations (CSD runs): ${tally.count}; plus 4 reference evaluations to make the targets.`);
    ctx.progress(1, "done");
  },
};
