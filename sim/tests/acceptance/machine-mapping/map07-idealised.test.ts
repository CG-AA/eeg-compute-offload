// MAP-07 (extra): the idealised transfer does not depend on the physical scale of the design.
// MAP-16 (extra, E5 support): with every knob at -32 the regions are uncoupled.
import { describe, expect, it } from "vitest";
import type { CTensor, DesignParams } from "../../../src/contracts";
import { FREQS, MACHINE, TARGET, abs, dyn, flat, idealParams, play, ref, relErr, transferOf, withIdentityLeadfield } from "./helpers";

describe("MAP-07: idealised H1 machine, four physical scalings", () => {
  it("transfers agree pairwise with relErr <= 1e-9", () => {
    const t = TARGET.defaultTable();
    const d = dyn(t);
    const k = ref(t).getKnobs();
    const base = MACHINE.defaultParams();
    // (timeScale, metresPerVolt, mass, stick.length), inside the feasible window of machine plan D-M4.
    const combos: [number, number, number, number][] = [
      [2, 1e-6, 0.02, 0.04],
      [1.5, 1e-7, 0.05, 0.035],
      [2, 1e-5, 0.01, 0.06],
      [1.75, 3e-6, 0.1, 0.05],
    ];
    const transfers: CTensor[] = combos.map(([timeScale, metresPerVolt, mass, length]) => {
      const p: DesignParams = idealParams({ timeScale, metresPerVolt, mass, stick: { ...base.stick, length } });
      return transferOf(play(MACHINE.compile(d, p), k), FREQS);
    });
    let largest = 0;
    for (let i = 0; i < transfers.length; i++) {
      for (let j = i + 1; j < transfers.length; j++) {
        const e = relErr(transfers[i], transfers[j]);
        largest = Math.max(largest, e);
        expect(e, `combination ${i} against ${j}`).toBeLessThanOrEqual(1e-9);
      }
    }
    console.log(`MAP-07 largest pairwise relErr=${largest.toExponential(3)}`);
  });
});

describe("MAP-16: followers off (knobs at -32) uncouple the regions", () => {
  it("every off-diagonal source-space entry is below 1e-9 of the largest diagonal entry, per frequency", () => {
    const t = withIdentityLeadfield(TARGET.defaultTable());
    const c = MACHINE.compile(dyn(t), idealParams());
    const off = new Float64Array(c.knobs.length).fill(-32);
    const T = transferOf(play(c, off), FREQS);
    const R = t.regions.length;
    expect(Array.from(T.shape)).toEqual([FREQS.length, R, R]);
    let worst = 0;
    for (let f = 0; f < FREQS.length; f++) {
      let diag = 0;
      for (let i = 0; i < R; i++) diag = Math.max(diag, abs(T, flat(T, f, i, i)));
      expect(diag).toBeGreaterThan(0);
      for (let i = 0; i < R; i++) {
        for (let j = 0; j < R; j++) {
          if (i === j) continue;
          const v = abs(T, flat(T, f, i, j));
          worst = Math.max(worst, v / diag);
          expect(v, `f=${FREQS[f]} (${i},${j})`).toBeLessThan(1e-9 * diag);
        }
      }
    }
    console.log(`MAP-16 largest off-diagonal / diagonal ratio=${worst.toExponential(3)}`);
  });
});
