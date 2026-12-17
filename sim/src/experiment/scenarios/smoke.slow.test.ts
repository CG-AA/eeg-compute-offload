// Integration test of the scenarios (docs/plans/experiment.md, WP exp-scenarios): every scenario's smoke run returns a
// report that is never judged, with finite metrics and complete series. Needs Target and Machine; slow (addendum A2).
import { describe, expect, it } from "vitest";
import { DISCLAIMER, SMOKE_NOTE } from "../report/builder";
import { SCENARIOS, runScenario } from "./registry";

describe.skipIf(!process.env.SIM_SLOW)("scenario smoke runs (slow)", () => {
  for (const s of SCENARIOS) {
    it(
      `${s.id}: smoke run, pass null, finite metrics, no thresholds`,
      async () => {
        const fractions: number[] = [];
        const rep = await runScenario(s.id, { smoke: true, onProgress: (f) => fractions.push(f) });
        expect(rep.scenario).toBe(s.id);
        expect(rep.pass).toBeNull();
        expect(rep.notes[0]).toBe(DISCLAIMER);
        expect(rep.notes[1]).toBe(SMOKE_NOTE);
        expect(rep.metrics.length).toBeGreaterThan(0);
        for (const m of rep.metrics) {
          expect(Number.isFinite(m.value), `${m.id} = ${m.value}`).toBe(true);
          expect(m.threshold).toBeUndefined();
        }
        for (const x of rep.series) {
          expect(x.x.length).toBe(x.y.length);
          expect(x.plot && x.xLabel && x.yLabel && x.yScale).toBeTruthy();
        }
        // Every scenario states its evaluation count (WP exp-scenarios rules).
        expect(rep.notes.some((n) => /evaluations|runs/i.test(n)), "a note with the evaluation count").toBe(true);
        expect(fractions[0]).toBe(0);
        expect(fractions[fractions.length - 1]).toBe(1);
        for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
      },
      600_000,
    );
  }
});
