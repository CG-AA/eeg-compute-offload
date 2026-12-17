// LAB-reduced (experiment plan section 6; grand plan M5): the reduced variant's error is reported, never judged.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape } from "./helpers";

describe.skipIf(SKIP_SLOW)("LAB reduced-variant (slow)", () => {
  it(
    "LAB-reduced: report only; reduced.transfer-error is finite, or a note says why it is absent",
    async () => {
      const rep = (await experiment.run("reduced-variant")) as Report;
      checkShape(rep, "reduced-variant");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      console.log(rep.notes.join("\n"));
      expect(rep.pass).toBeNull();
      const m = rep.metrics.find((x) => x.id === "reduced.transfer-error");
      if (m) {
        expect(Number.isFinite(m.value)).toBe(true);
      } else {
        const why = rep.notes.slice(1).filter((n) => /reduced/i.test(n));
        expect(why.length, "a note explains why reduced.transfer-error is absent").toBeGreaterThan(0);
      }
    },
    300_000,
  );
});
