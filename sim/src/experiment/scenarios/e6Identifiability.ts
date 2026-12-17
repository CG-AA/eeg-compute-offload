// Scenario 8, `e6-identifiability` (docs/plans/experiment.md, section 4.9, 4.7): criterion E6, report only.
// Singular values of the sensitivity of the CSD to the knobs, for the reference and the two machines.
import type { Plant } from "../../contracts";
import { posteriorSd, sensitivity } from "../fit";
import type { Sensitivity } from "../fit";
import { FIT_NOISE, FREQS, PLANTED_KNOB_ID } from "./constants";
import { Tally, compileMachine, knobIndex, machinePlant, priorMeans, refPlant, stdTable } from "./lab";
import type { ScenarioDef } from "./types";

export const e6Identifiability: ScenarioDef = {
  id: "e6-identifiability",
  title: "E6: how well the spectra determine the gains",
  description:
    "Singular values of the sensitivity of the CSD to the 12 knobs (central differences at the prior means) for the digital reference, the idealised machine and the realistic machine, with the posterior sd of the planted knob at fit noise 0.003 (criterion E6). Report only.",
  cost: "seconds",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const plants: [string, Plant][] = [
      ["reference", tally.wrap(refPlant(table))],
      ["idealised", tally.wrap(machinePlant(compileMachine(table, { idealised: true })))],
      ["realistic", tally.wrap(machinePlant(compileMachine(table)))],
    ];
    const sens: Record<string, Sensitivity> = {};
    let step = 0;
    for (const [name, p] of plants) {
      const at = priorMeans(p);
      p.setKnobs(at);
      const s = await sensitivity(p, FREQS, { at, step: 1e-4, central: true });
      sens[name] = s;
      const K = s.K;
      const sd = posteriorSd(s, FIT_NOISE, p.knobs.map((k) => k.priorVar));
      rep.metric(`e6.${name}.sv-max`, `Largest singular value, ${name}`, s.singularValues[0], "");
      rep.metric(`e6.${name}.sv-min`, `Smallest singular value, ${name}`, s.singularValues[K - 1], "");
      rep.metric(`e6.${name}.condition`, `Condition number (largest over smallest), ${name}`, s.conditionNumber, "");
      rep.metric(`e6.${name}.planted-sd`, `Posterior sd of ${PLANTED_KNOB_ID} at fit noise ${FIT_NOISE}, ${name}`, sd[knobIndex(p, PLANTED_KNOB_ID)], "log units");
      rep.series({
        id: `e6.${name}.singular-values`,
        label: name,
        x: Array.from({ length: K }, (_, i) => i + 1),
        y: Array.from(s.singularValues),
        plot: "e6.singular-values",
        xLabel: "index",
        yLabel: "singular value of the normalised sensitivity",
        yScale: "log",
      });
      ctx.progress(++step / 3.05, name);
    }
    const ref = sens.reference;
    const ide = sens.idealised;
    let rel = 0;
    for (let k = 0; k < ref.K; k++) rel = Math.max(rel, Math.abs(ide.singularValues[k] - ref.singularValues[k]) / ref.singularValues[k]);
    rep.metric("e6.idealised.sv-max-relative-difference", "Largest relative difference of the singular values, idealised machine against the reference", rel, "");
    const K = ref.K;
    rep.series({
      id: "e6.reference.weakest-direction",
      label: "knob direction of the smallest singular value, reference",
      x: Array.from({ length: K }, (_, i) => i + 1),
      y: Array.from(ref.rightVectors.subarray((K - 1) * K, K * K)),
      plot: "e6.weakest-direction",
      xLabel: "knob index",
      yLabel: "component",
      yScale: "linear",
    });
    rep.note(`Knobs in order: ${plants[0][1].knobs.map((k) => k.id).join(", ")}.`);
    rep.note("Sensitivity: d hvec(CSD) / d knob divided by |hvec(CSD)|, central differences with step 1e-4 at the prior means.");
    rep.note(`Plant evaluations (CSD runs): ${tally.count}.`);
    ctx.progress(1, "done");
  },
};
