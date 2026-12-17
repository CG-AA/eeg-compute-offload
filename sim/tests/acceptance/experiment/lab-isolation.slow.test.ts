// LAB-isolation (experiment plan section 6): isolation-sweep carries the M4 thresholds.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("LAB isolation-sweep (slow)", () => {
  it(
    "LAB-isolation: transfer error at isolation 0.9 >= 0.20 and at 0 >= 0.80",
    async () => {
      const rep = (await experiment.run("isolation-sweep")) as Report;
      checkShape(rep, "isolation-sweep");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "iso.0.9.transfer-error": [">=", 0.2],
        "iso.0.transfer-error": [">=", 0.8],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "iso.0.9.transfer-error")).toBeGreaterThanOrEqual(0.2);
      expect(value(rep, "iso.0.transfer-error")).toBeGreaterThanOrEqual(0.8);
    },
    600_000,
  );
});
