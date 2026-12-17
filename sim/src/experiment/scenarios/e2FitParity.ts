// Scenario 4, `e2-fit-parity` (docs/plans/experiment.md, section 4.9): criterion E2. Fitting with the idealised
// machine in the loop recovers the knobs that fitting with the digital reference in the loop recovers.
import type { Csd, Plant } from "../../contracts";
import { fit } from "../fit";
import type { FitResultEx } from "../fit";
import { FIT_ANALYTIC, PLANTED_DELTA, PLANTED_KNOB_ID } from "./constants";
import { Tally, compileMachine, knobIndex, machinePlant, maxKnobDifference, meanOf, refPlant, stdTable, targetCsd, truthVector } from "./lab";
import type { ScenarioDef } from "./types";

const CASES = 3;

/** Phase 1, make targets: the only code that sees truth. */
async function makeTargets(seed: number): Promise<{ truths: Float64Array[]; targets: Csd[] }> {
  const spec = refPlant(stdTable());
  const i = knobIndex(spec, PLANTED_KNOB_ID);
  const truths: Float64Array[] = [];
  const targets: Csd[] = [];
  for (let c = 0; c < CASES; c++) {
    const t = truthVector(seed + c, spec);
    t[i] = PLANTED_DELTA;
    truths.push(t);
    targets.push(await targetCsd(stdTable(), t));
  }
  return { truths, targets };
}

/** Phase 2, fit: plants built from the default table, targets as plain CSDs. No truth. */
async function fitBoth(reference: Plant, machine: Plant, target: Csd): Promise<{ a: FitResultEx; b: FitResultEx }> {
  const a = await fit(reference, target, FIT_ANALYTIC);
  const b = await fit(machine, target, FIT_ANALYTIC);
  return { a, b };
}

export const e2FitParity: ScenarioDef = {
  id: "e2-fit-parity",
  title: "E2: the machine in the loop recovers what the reference in the loop recovers",
  description:
    "Three noise-free targets from the lag reference (random gains, +0.338 on A2[3<-4]); each is fitted with a fresh reference plant and with the idealised machine in the loop. The recovered knobs must agree within 0.01 (criterion E2).",
  cost: "seconds",
  async run(ctx) {
    const rep = ctx.report;
    const { truths, targets } = await makeTargets(ctx.seed);
    ctx.progress(0.1, "targets");
    const tally = new Tally();
    // The idealised machine compiled from the default table (plan D10 rule 4).
    const machine = tally.wrap(machinePlant(compileMachine(stdTable(), { idealised: true })));
    const results: { a: FitResultEx; b: FitResultEx }[] = [];
    for (let c = 0; c < CASES; c++) {
      const reference = tally.wrap(refPlant(stdTable()));
      results.push(await fitBoth(reference, machine, targets[c]));
      ctx.progress(0.1 + (0.85 * (c + 1)) / CASES, `case ${c + 1} of ${CASES}`);
    }

    // Phase 3, score.
    let diff = 0;
    let errA = 0;
    let errB = 0;
    let resid = 0;
    for (let c = 0; c < CASES; c++) {
      const { a, b } = results[c];
      diff = Math.max(diff, maxKnobDifference(a.knobs, b.knobs));
      errA = Math.max(errA, maxKnobDifference(a.knobs, truths[c]));
      errB = Math.max(errB, maxKnobDifference(b.knobs, truths[c]));
      resid = Math.max(resid, a.residual, b.residual);
    }
    rep.metric("e2.max-knob-difference", "Largest knob difference, machine in the loop against reference in the loop", diff, "log units", { op: "<=", value: 0.01 });
    rep.metric("e2.reference.max-error-vs-truth", "Largest knob error against truth, reference in the loop", errA, "log units");
    rep.metric("e2.machine.max-error-vs-truth", "Largest knob error against truth, machine in the loop", errB, "log units");
    rep.metric("e2.reference.evaluations", "Plant evaluations per fit, reference in the loop (mean)", meanOf(results.map((r) => r.a.evaluations)), "count");
    rep.metric("e2.machine.evaluations", "Plant evaluations per fit, machine in the loop (mean)", meanOf(results.map((r) => r.b.evaluations)), "count");
    rep.metric("e2.max-residual", "Largest relative residual of the six fits", resid, "");

    const K = truths[0].length;
    const x = Array.from({ length: K }, (_, k) => k + 1);
    const common = { plot: "e2.gains", xLabel: "knob index", yLabel: "log-gain", yScale: "linear" as const };
    const b0 = results[0].b;
    rep.series({ id: "e2.gains.true", label: "true gains (case 1)", x, y: Array.from(truths[0]), ...common });
    rep.series({ id: "e2.gains.recovered.reference", label: "recovered, reference in the loop", x, y: Array.from(results[0].a.knobs), ...common });
    rep.series({ id: "e2.gains.recovered.machine", label: "recovered, idealised machine in the loop", x, y: Array.from(b0.knobs), ...common });
    rep.series({
      id: "e2.gains.sd",
      label: "posterior sd, machine in the loop",
      x,
      y: Array.from({ length: K }, (_, k) => Math.sqrt(Math.max(0, b0.covariance[k * K + k]))),
      plot: "e2.gains-sd",
      xLabel: "knob index",
      yLabel: "posterior sd [log units]",
      yScale: "log",
    });
    rep.note(`Knobs in order: ${machine.knobs.map((k) => k.id).join(", ")}.`);
    rep.note(`Plant evaluations (CSD runs, fits only): ${tally.count}; plus ${CASES} reference evaluations to make the targets.`);
    ctx.progress(1, "done");
  },
};
