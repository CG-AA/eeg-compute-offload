// MAP-11 (extra): manufacturing tolerance. Plus addendum E1: one diameter draw per population unit,
// applied to all eight suspension rods of that unit.
import { describe, expect, it } from "vitest";
import type { CTensor, DesignParams } from "../../../src/contracts";
import { FREQS, MACHINE, TARGET, dyn, identical, idealParams, play, realParams, ref, relErr, transferOf } from "./helpers";

const tol = (seed: number) => ({ diameterPct: 0.25, massPct: 1, damperPct: 1, seed });

const table = () => TARGET.defaultTable();

function transferWith(params: DesignParams): CTensor {
  const t = table();
  return transferOf(play(MACHINE.compile(dyn(t), params), ref(t).getKnobs()), FREQS);
}

describe("MAP-11: tolerance", () => {
  it("same seed gives an identical transfer (exact)", () => {
    const a = transferWith(realParams({ tolerance: tol(1) }));
    const b = transferWith(realParams({ tolerance: tol(1) }));
    expect(identical(a, b)).toBe(true);
  }, 120_000);

  it("seeds 1 and 2 differ by relErr > 1e-4", () => {
    const a = transferWith(realParams({ tolerance: tol(1) }));
    const b = transferWith(realParams({ tolerance: tol(2) }));
    const e = relErr(a, b);
    console.log(`MAP-11 seed 1 against seed 2: relErr=${e.toExponential(3)}`);
    expect(e).toBeGreaterThan(1e-4);
  }, 120_000);

  it("against the reference: relErr < 0.2 for seeds 1..8", () => {
    const t = table();
    const r = ref(t);
    const R = transferOf(r, FREQS);
    for (let s = 1; s <= 8; s++) {
      const e = relErr(transferOf(play(MACHINE.compile(dyn(t), realParams({ tolerance: tol(s) })), r.getKnobs()), FREQS), R);
      console.log(`MAP-11 seed ${s}: relErr against reference=${e.toExponential(3)}`);
      expect(e, `seed ${s}`).toBeLessThan(0.2);
    }
  }, 300_000);

  it("idealised: tolerance has no effect (exact equality with zero tolerance)", () => {
    const zero = transferWith(idealParams());
    for (const s of [1, 2]) expect(identical(transferWith(idealParams({ tolerance: tol(s) })), zero), `seed ${s}`).toBe(true);
  }, 120_000);

  it("addendum E1: the eight suspension rods of a unit share one diameter draw", () => {
    const t = table();
    const c = MACHINE.compile(dyn(t), realParams({ tolerance: tol(3) }));
    const groups = new Map<string, { d: number[]; k: number[] }>();
    for (const q of c.parts) {
      if (!q.id.startsWith("susp:")) continue;
      const unit = q.id.slice(0, q.id.lastIndexOf(":"));
      const g = groups.get(unit) ?? { d: [], k: [] };
      g.d.push(q.props.diameter);
      g.k.push(q.props.stiffness);
      groups.set(unit, g);
    }
    expect(groups.size).toBe(c.dynamics.populations.length);
    for (const [unit, g] of groups) {
      expect(g.d.length, unit).toBe(8);
      for (const v of g.d) expect(v, `${unit} diameter`).toBe(g.d[0]);
      for (const v of g.k) expect(v, `${unit} stiffness`).toBe(g.k[0]);
    }
  }, 120_000);
});
