// MAP-01 (criterion M2): the idealised full machine equals the reference transfer to 1e-6
// for delay models "none" and "lag", 10 random tables each, 2 to 8 regions (140 cases).
// Slow (more than about 20 s): runs only with SIM_SLOW=1 (addendum A2).
import { describe, expect, it } from "vitest";
import { FREQS, MACHINE, dyn, idealParams, play, presetFor, randomTable, ref, relErr, transferOf } from "./helpers";

const MODELS = ["none", "lag"] as const;
const TRIALS = 10;
const TOL = 1e-6;

describe.skipIf(!process.env.SIM_SLOW)("MAP-01 (M2): idealised machine equals the reference transfer", () => {
  let largest = 0;
  let cases = 0;

  for (let N = 2; N <= 8; N++) {
    for (const model of MODELS) {
      it(
        `N = ${N}, delay model ${model}: relErr <= ${TOL} on all ${TRIALS} random tables`,
        () => {
          for (let trial = 0; trial < TRIALS; trial++) {
            const t = randomTable(N, model, trial);
            const r = ref(t);
            const c = MACHINE.compile(dyn(t), idealParams());
            const p = play(c, r.getKnobs());
            const e = relErr(transferOf(p, FREQS), transferOf(r, FREQS));
            cases++;
            if (e > largest || Number.isNaN(e)) largest = Number.isNaN(e) ? NaN : e;
            console.log(`MAP-01 N=${N} ${model} trial=${trial} preset=${presetFor(N, trial)} relErr=${e.toExponential(3)}`);
            expect(e, `MAP-01 N=${N} ${model} trial=${trial}`).toBeLessThanOrEqual(TOL);
          }
        },
        600_000,
      );
    }
  }

  it("covers all 140 cases and prints the largest error", () => {
    console.log(`MAP-01 largest relErr over ${cases} cases: ${largest.toExponential(3)}`);
    expect(cases).toBe(140);
    expect(largest).toBeLessThanOrEqual(TOL);
  });
});
