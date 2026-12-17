// LAB-smoke (experiment plan section 6, D14): smoke runs of the long report-only scenarios are never judged.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape } from "./helpers";

const SMOKE_IDS = ["follower-bandwidth-sweep", "tolerance-monte-carlo", "record-length-sweep", "calibration"] as const;

describe.skipIf(SKIP_SLOW)("LAB smoke runs (slow)", () => {
  for (const id of SMOKE_IDS) {
    it(
      `LAB-smoke ${id}: pass null, no thresholds, finite metrics, smoke note, at least one series`,
      async () => {
        const rep = (await experiment.run(id, { smoke: true })) as Report;
        checkShape(rep, id);
        console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
        expect(rep.pass).toBeNull();
        for (const m of rep.metrics) {
          expect(m.threshold, `${m.id} has no threshold in a smoke run`).toBeUndefined();
          expect(Number.isFinite(m.value), `${m.id} finite`).toBe(true);
        }
        expect(rep.notes[1]).toContain("Smoke run");
        expect(rep.series.length).toBeGreaterThanOrEqual(1);
      },
      600_000,
    );
  }
});
