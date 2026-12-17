// MAP-12 (extra): compile never throws on bad or infeasible inputs; it reports through failing checks.
import { describe, expect, it } from "vitest";
import type { DesignParams, RequiredDynamics } from "../../../src/contracts";
import { FREQS, MACHINE, TARGET, allFinite, dyn, realParams, transferOf } from "./helpers";

interface Case {
  readonly name: string;
  readonly dynamics: () => RequiredDynamics;
  readonly params: () => DesignParams;
  readonly failing: string;
}

const lagDyn = () => dyn(TARGET.defaultTable());

const CASES: Case[] = [
  { name: "mass = 0", dynamics: lagDyn, params: () => realParams({ mass: 0 }), failing: "params" },
  {
    name: 'stick.material = "unobtainium"',
    dynamics: lagDyn,
    params: () => {
      const p = realParams();
      return { ...p, stick: { ...p.stick, material: "unobtainium" } };
    },
    failing: "material",
  },
  { name: "timeScale = 5 (infeasible)", dynamics: lagDyn, params: () => realParams({ timeScale: 5 }), failing: "negative-stiffness" },
  { name: 'delay model "pure"', dynamics: () => dyn(TARGET.defaultTable({ delayModel: "pure" })), params: () => realParams(), failing: "delay-model" },
  { name: "isolation = 2", dynamics: lagDyn, params: () => realParams({ isolation: 2 }), failing: "params" },
];

describe("MAP-12: bad inputs", () => {
  for (const k of CASES) {
    it(`${k.name}: compile does not throw, failing "${k.failing}" check, finite transfer`, () => {
      const d = k.dynamics();
      const p = k.params();
      let c: ReturnType<typeof MACHINE.compile> | undefined;
      expect(() => {
        c = MACHINE.compile(d, p);
      }).not.toThrow();
      const failing = c!.checks.filter((x) => !x.ok).map((x) => x.id);
      console.log(`MAP-12 ${k.name}: failing checks ${[...new Set(failing)].join(", ")}`);
      expect(failing).toContain(k.failing);
      const T = transferOf(MACHINE.plant(c!), FREQS);
      expect(Array.from(T.shape)).toEqual([FREQS.length, d.leadfield.length, d.regions.length]);
      expect(allFinite(T)).toBe(true);
    }, 120_000);
  }
});
