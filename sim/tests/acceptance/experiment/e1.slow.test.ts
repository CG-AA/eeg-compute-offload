// E1 (grand plan section 8; experiment plan section 6): measured CSD converges to the analytic one as the record grows.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, metric, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("E1 record convergence (slow)", () => {
  it(
    "E1: Welch error falls with the square root of the averages; longest record within 0.08; multisine floor within 2e-3",
    async () => {
      const rep = (await experiment.run("e1-record-convergence")) as Report;
      checkShape(rep, "e1-record-convergence");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "e1.slope-deviation": ["<=", 0.1],
        "e1.error-longest": ["<=", 0.08],
        "e1.multisine-floor": ["<=", 2e-3],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "e1.slope-deviation")).toBeLessThanOrEqual(0.1);
      expect(value(rep, "e1.error-longest")).toBeLessThanOrEqual(0.08);
      expect(value(rep, "e1.error.16")).toBeGreaterThan(value(rep, "e1.error.64"));
      expect(value(rep, "e1.error.64")).toBeGreaterThan(value(rep, "e1.error.256"));
      expect(value(rep, "e1.error.256")).toBeGreaterThan(value(rep, "e1.error.1024"));
      expect(value(rep, "e1.multisine-floor")).toBeLessThanOrEqual(2e-3);
      expect(metric(rep, "e1.mar.error-longest")).toBeDefined();
    },
    600_000,
  );
});
