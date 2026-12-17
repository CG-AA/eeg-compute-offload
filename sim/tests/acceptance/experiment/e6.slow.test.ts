// E6 (grand plan section 8; experiment plan section 6): identifiability is reported.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, series, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("E6 identifiability (slow)", () => {
  it(
    "E6: report only; 12 positive descending singular values; condition = first / last; idealised machine agrees to 1e-3",
    async () => {
      const rep = (await experiment.run("e6-identifiability")) as Report;
      checkShape(rep, "e6-identifiability");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expect(rep.pass).toBeNull();
      const s = series(rep, "e6.reference.singular-values");
      expect(s.y.length).toBe(12);
      expect(s.x).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
      for (let i = 0; i < 12; i++) {
        expect(Number.isFinite(s.y[i])).toBe(true);
        expect(s.y[i]).toBeGreaterThan(0);
        if (i > 0) expect(s.y[i]).toBeLessThanOrEqual(s.y[i - 1]);
      }
      expect(Math.abs(value(rep, "e6.reference.condition") - s.y[0] / s.y[11])).toBeLessThanOrEqual(1e-9);
      expect(value(rep, "e6.idealised.sv-max-relative-difference")).toBeLessThanOrEqual(1e-3);
    },
    300_000,
  );
});
