// E4 (grand plan section 8; experiment plan section 6; addendum F12): controls that must fail.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, metric, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("E4 negative controls (slow)", () => {
  it(
    "E4: passive links and spm-generated data both miss (residual >= 0.10, deviation >= 0.05)",
    async () => {
      const rep = (await experiment.run("e4-negative-controls")) as Report;
      checkShape(rep, "e4-negative-controls");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "e4.passive.residual": [">=", 0.1],
        "e4.spm.residual": [">=", 0.1],
        "e4.passive.deviation": [">=", 0.05],
        "e4.spm.deviation": [">=", 0.05],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "e4.passive.residual")).toBeGreaterThanOrEqual(0.1);
      expect(value(rep, "e4.spm.residual")).toBeGreaterThanOrEqual(0.1);
      expect(value(rep, "e4.passive.deviation")).toBeGreaterThanOrEqual(0.05);
      expect(value(rep, "e4.spm.deviation")).toBeGreaterThanOrEqual(0.05);
      expect(metric(rep, "e4.passive.recovered-difference")).toBeDefined();
      expect(metric(rep, "e4.spm.recovered-difference")).toBeDefined();
    },
    600_000,
  );
});
