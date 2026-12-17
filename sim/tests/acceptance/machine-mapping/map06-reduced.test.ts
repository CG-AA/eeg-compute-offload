// MAP-06 (criterion M5): reduced variant. Its error is reported as a number; there is no threshold on it.
// Addendum E4: a missing or unfinished reduced variant must surface as a failing "reduced-variant" check,
// never as a crash. Part (a) holds in either case; part (b) needs the reduced variant itself.
import { describe, expect, it } from "vitest";
import type { Contraption, RequiredDynamics } from "../../../src/contracts";
import { FREQS, MACHINE, TARGET, allFinite, dyn, realParams, transferOf } from "./helpers";

const REGIONS = [4, 2, 8];
const MODES = [
  { label: "realistic", idealised: false },
  { label: "idealised", idealised: true },
];

function build(N: number, idealised: boolean): { d: RequiredDynamics; c: Contraption } {
  const d = dyn(TARGET.defaultTable({ regions: N }));
  const c = MACHINE.compile(d, realParams({ variant: "reduced", idealised }));
  return { d, c };
}

describe("MAP-06 (M5): reduced variant", () => {
  for (const N of REGIONS) {
    for (const m of MODES) {
      it(`(a) ${N} regions, ${m.label}: compiles without throwing, finite transfer of shape [42, M, ${N}]`, () => {
        let built: { d: RequiredDynamics; c: Contraption } | undefined;
        expect(() => {
          built = build(N, m.idealised);
        }).not.toThrow();
        const { d, c } = built!;
        const fit = c.checks.find((k) => k.id === "reduced-fit-error");
        const missing = c.checks.find((k) => k.id === "reduced-variant");
        // Either the reduced variant reports its error, or its absence is a failing reduced-variant check.
        expect(fit !== undefined || (missing !== undefined && missing.ok === false)).toBe(true);
        expect(c.knobs.length).toBe(d.knobs.length);
        const p = MACHINE.plant(c);
        const T = transferOf(p, FREQS);
        expect(Array.from(T.shape)).toEqual([FREQS.length, d.leadfield.length, N]);
        expect(allFinite(T)).toBe(true);
      }, 120_000);

      it(`(b) ${N} regions, ${m.label}: reduced-fit-error reported, one mass per region`, () => {
        const { c } = build(N, m.idealised);
        const fit = c.checks.find((k) => k.id === "reduced-fit-error");
        expect(fit, "check reduced-fit-error").toBeDefined();
        console.log(`MAP-06 ${N} regions ${m.label}: reduced-fit-error=${fit?.value} (report only, no threshold)`);
        const off = c.checks.find((k) => k.id === "reduced-fit-error-offdiag");
        if (off) console.log(`MAP-06 ${N} regions ${m.label}: reduced-fit-error-offdiag=${off.value} (report only)`);
        expect(Number.isFinite(fit!.value)).toBe(true);
        expect(fit!.value).toBeGreaterThanOrEqual(0);
        expect(fit!.ok).toBe(true);
        expect(c.buildSheet.totals.masses).toBe(N);
      }, 120_000);
    }
  }
});
