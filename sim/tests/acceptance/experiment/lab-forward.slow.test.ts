// LAB-forward (experiment plan section 6): forward-match carries the M2 and M3 thresholds.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("LAB forward-match (slow)", () => {
  it(
    "LAB-forward: idealised transfer error <= 1e-6 (lag, none); realistic <= 0.01; no failed checks",
    async () => {
      const rep = (await experiment.run("forward-match")) as Report;
      checkShape(rep, "forward-match");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "fm.idealised.transfer-error.lag": ["<=", 1e-6],
        "fm.idealised.transfer-error.none": ["<=", 1e-6],
        "fm.realistic.transfer-error.lag": ["<=", 0.01],
        "fm.realistic.failed-checks": ["<=", 0],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "fm.idealised.transfer-error.lag")).toBeLessThanOrEqual(1e-6);
      expect(value(rep, "fm.realistic.transfer-error.lag")).toBeLessThanOrEqual(0.01);
    },
    300_000,
  );
});
