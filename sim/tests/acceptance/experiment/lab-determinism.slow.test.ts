// LAB-determinism (experiment plan section 6; grand plan rule 5): the same seed gives the same numbers.
import { describe, expect, it } from "vitest";
import type { Report } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, checkShape } from "./helpers";

describe.skipIf(SKIP_SLOW)("LAB determinism (slow)", () => {
  it(
    "LAB-determinism: e2-fit-parity with seed 3 twice gives identical metric values",
    async () => {
      const a = (await experiment.run("e2-fit-parity", { seed: 3 })) as Report;
      const b = (await experiment.run("e2-fit-parity", { seed: 3 })) as Report;
      checkShape(a, "e2-fit-parity");
      checkShape(b, "e2-fit-parity");
      expect(b.metrics.map((m) => m.id)).toEqual(a.metrics.map((m) => m.id));
      for (let i = 0; i < a.metrics.length; i++) {
        expect(Object.is(b.metrics[i].value, a.metrics[i].value), `${a.metrics[i].id}: ${a.metrics[i].value} vs ${b.metrics[i].value}`).toBe(true);
      }
    },
    600_000,
  );
});
