// E6-direct (experiment plan section 6; grand plan E6): identifiability of the reference plant's knobs.
import { describe, expect, it } from "vitest";
import type { Plant } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { target } from "../../../src/target";
import { experiment } from "../../../src/experiment";
import { bitsEqual } from "./helpers";

describe("experiment sensitivity", () => {
  it(
    "E6-direct: 12 positive descending singular values; knobs unchanged; a second call gives identical values",
    async () => {
      const plant = target.referencePlant(target.defaultTable()) as Plant;
      const K = plant.knobs.length;
      expect(K).toBe(12);
      const preset = Float64Array.from({ length: K }, (_, k) => 0.05 * (k + 1) * (k % 2 === 0 ? 1 : -1));
      plant.setKnobs(preset);

      const s1 = await experiment.extras.sensitivity(plant, PAPER_FREQS_HZ);
      expect(Array.from(plant.getKnobs())).toEqual(Array.from(preset));
      const sv = s1.singularValues as Float64Array;
      expect(sv.length).toBe(12);
      expect(s1.K).toBe(12);
      for (let i = 0; i < 12; i++) {
        expect(Number.isFinite(sv[i])).toBe(true);
        expect(sv[i]).toBeGreaterThan(0);
        if (i > 0) expect(sv[i]).toBeLessThanOrEqual(sv[i - 1]);
      }
      console.log(`E6-direct: singular values ${Array.from(sv, (v) => v.toPrecision(3)).join(" ")}; condition ${s1.conditionNumber}`);

      const s2 = await experiment.extras.sensitivity(plant, PAPER_FREQS_HZ);
      expect(bitsEqual(s2.singularValues, sv)).toBe(true);
      expect(Array.from(plant.getKnobs())).toEqual(Array.from(preset));
    },
    120_000,
  );
});
