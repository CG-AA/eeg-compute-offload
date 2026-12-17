// E5 (grand plan section 8 as amended; experiment plan section 6; addendum F4): coupling control.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape, expectJudged, value } from "./helpers";

describe.skipIf(SKIP_SLOW)("E5 coupling off (slow)", () => {
  it(
    "E5: extrinsic gains at +2 give coherence >= 0.2; extrinsic followers off (-32) give <= 0.05; knobs not clamped",
    async () => {
      const rep = (await experiment.run("e5-coupling-off")) as Report;
      checkShape(rep, "e5-coupling-off");
      console.log(rep.metrics.map((m) => `${m.id} = ${m.value}`).join("\n"));
      expectJudged(rep, {
        "e5.off.max-coherence": ["<=", 0.05],
        "e5.off.max-coherence-multisine": ["<=", 0.05],
        "e5.on.max-coherence": [">=", 0.2],
        "e5.knobs-clamped": ["<=", 0],
      });
      expect(rep.pass).toBe(true);
      expect(value(rep, "e5.off.max-coherence")).toBeLessThanOrEqual(0.05);
      expect(value(rep, "e5.off.max-coherence-multisine")).toBeLessThanOrEqual(0.05);
      expect(value(rep, "e5.on.max-coherence")).toBeGreaterThanOrEqual(0.2);
      expect(value(rep, "e5.knobs-clamped")).toBe(0);
    },
    900_000,
  );
});
