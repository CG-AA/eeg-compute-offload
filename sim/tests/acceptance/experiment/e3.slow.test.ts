// E3 (grand plan section 8; experiment plan section 6; addendum F1 to F3): a planted +0.338 on A{2} 4->3 is recovered.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, metric, series, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("E3 planted difference (slow)", () => {
  it(
    "E3: (a) uncalibrated realistic machine within 0.338 +- 0.05; (b) 1% scatter, 8 seeds, calibrated, within +- 0.12",
    async () => {
      const rep = (await experiment.run("e3-planted-difference")) as Report;
      checkShape(rep, "e3-planted-difference");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "e3a.deviation": ["<=", 0.05],
        "e3b.max-deviation": ["<=", 0.12],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "e3a.deviation")).toBeLessThanOrEqual(0.05);
      expect(value(rep, "e3b.max-deviation")).toBeLessThanOrEqual(0.12);
      // The uncalibrated result for the same seeds is reported beside the judged one (grand plan E3, addendum F2).
      expect(metric(rep, "e3b.raw.max-deviation")).toBeDefined();
      expect(metric(rep, "e3b.raw.in-band-count")).toBeDefined();
      expect(metric(rep, "e3a.calibrated.deviation")).toBeDefined();
      // Addendum F3: the effective per-unit stiffness scatter is reported.
      expect(metric(rep, "e3b.unit-stiffness-scatter")).toBeDefined();
      const cal = series(rep, "e3b.calibrated");
      expect(cal.x.length).toBe(8);
      expect(cal.y.length).toBe(8);
    },
    1_200_000,
  );
});
