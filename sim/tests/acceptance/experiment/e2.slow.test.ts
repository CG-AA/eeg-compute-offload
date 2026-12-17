// E2 and E2-direct (grand plan section 8; experiment plan section 6): fit parity of the idealised machine with the reference.
import { describe, expect, it } from "vitest";
import type { Csd, Plant, Report } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { target } from "../../../src/target";
import { machine } from "../../../src/machine";
import { experiment } from "../../../src/experiment";
import { PLANTED_KNOB_ID, SKIP_SLOW, checkShape, expectJudged, ideal, knobIndexOf, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("E2 fit parity (slow)", () => {
  it(
    "E2: scenario e2-fit-parity passes; knob difference <= 0.01; reference error vs truth <= 0.05",
    async () => {
      const rep = (await experiment.run("e2-fit-parity")) as Report;
      checkShape(rep, "e2-fit-parity");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, { "e2.max-knob-difference": ["<=", 0.01] });
      expect(rep.pass).toBe(true);
      expect(value(rep, "e2.max-knob-difference")).toBeLessThanOrEqual(0.01);
      expect(value(rep, "e2.reference.max-error-vs-truth")).toBeLessThanOrEqual(0.05);
      // Addendum F9: gains series use the words "true" and "recovered" in their ids.
      const ids = rep.series.map((s) => s.id);
      expect(ids.some((id) => id.includes("gains") && id.includes("true")), `series ids: ${ids.join(", ")}`).toBe(true);
      expect(ids.some((id) => id.includes("gains") && id.includes("recovered")), `series ids: ${ids.join(", ")}`).toBe(true);
    },
    300_000,
  );

  it(
    "E2-direct: fits with the reference and with the idealised machine in the loop agree within 0.01 on every knob",
    async () => {
      const table = target.defaultTable();
      const truthPlant = target.referencePlant(table) as Plant;
      const K = truthPlant.knobs.length;
      const truth = new Float64Array(K).fill(0.2);
      truth[knobIndexOf(truthPlant, PLANTED_KNOB_ID)] = 0.338;
      truthPlant.setKnobs(truth);
      const Y = (await truthPlant.csd(PAPER_FREQS_HZ)) as Csd;

      const refInLoop = target.referencePlant(target.defaultTable()) as Plant;
      const machInLoop = machine.plant(ideal()) as Plant;
      expect(machInLoop.knobs.map((k) => k.id)).toEqual(refInLoop.knobs.map((k) => k.id));
      const a = await experiment.fit(refInLoop, Y);
      const b = await experiment.fit(machInLoop, Y);
      let worst = 0;
      for (let k = 0; k < K; k++) worst = Math.max(worst, Math.abs(a.knobs[k] - b.knobs[k]));
      console.log(`E2-direct: largest knob difference ${worst}; reference evaluations ${a.evaluations}, machine evaluations ${b.evaluations}`);
      expect(worst).toBeLessThanOrEqual(0.01);
    },
    300_000,
  );
});
