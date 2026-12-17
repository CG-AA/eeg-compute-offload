// MAP-15 (extra, V2 support): speed of the design path and of the knob path.
// Limits from addendum E2 (they replace the plan's 300 ms): compile + plant + csd(42 bins) median <= 200 ms;
// setKnobs + csd median <= 20 ms.
import { describe, expect, it } from "vitest";
import { FREQS, MACHINE, TARGET, dyn, median, normalStream } from "./helpers";

describe("MAP-15: speed on the realistic default machine", () => {
  it("compile + plant + csd: median of 5 after one warm-up <= 200 ms; setKnobs + csd: median of 20 <= 20 ms", async () => {
    const d = dyn(TARGET.defaultTable());
    const params = MACHINE.defaultParams();

    const design = async () => {
      const t0 = performance.now();
      const c = MACHINE.compile(d, params);
      const p = MACHINE.plant(c);
      await p.csd(FREQS);
      return { ms: performance.now() - t0, p };
    };

    const { p } = await design(); // warm-up
    const designMs: number[] = [];
    for (let i = 0; i < 5; i++) designMs.push((await design()).ms);

    const z = normalStream(1515);
    const k0 = p.getKnobs();
    await p.csd(FREQS); // warm-up of the knob path
    const knobMs: number[] = [];
    for (let i = 0; i < 20; i++) {
      const k = Float64Array.from(k0, (v) => v + 0.25 * z());
      const t0 = performance.now();
      p.setKnobs(k);
      await p.csd(FREQS);
      knobMs.push(performance.now() - t0);
    }

    const mDesign = median(designMs);
    const mKnob = median(knobMs);
    console.log(`MAP-15 compile+plant+csd median=${mDesign.toFixed(1)} ms; setKnobs+csd median=${mKnob.toFixed(2)} ms`);
    expect(mDesign).toBeLessThanOrEqual(200);
    expect(mKnob).toBeLessThanOrEqual(20);
  }, 120_000);
});
