// LAB-rig-loop (experiment plan section 6; addendum F7): a fit with the measured rig in the loop.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, metric, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("LAB rig-in-the-loop (slow)", () => {
  it(
    "LAB-rig-loop: deviation <= 0.05; parity with the analytic plant <= 0.02; at most 80 rig runs",
    async () => {
      const rep = (await experiment.run("rig-in-the-loop")) as Report;
      checkShape(rep, "rig-in-the-loop");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "ril.deviation": ["<=", 0.05],
        "ril.parity": ["<=", 0.02],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "ril.deviation")).toBeLessThanOrEqual(0.05);
      expect(value(rep, "ril.parity")).toBeLessThanOrEqual(0.02);
      expect(value(rep, "ril.evaluations")).toBeLessThanOrEqual(80);
      // Addendum F7: the sensor noise limit is also reported in metres.
      expect(metric(rep, "ril.sensor-noise-limit-m")).toBeDefined();
    },
    1_200_000,
  );
});
