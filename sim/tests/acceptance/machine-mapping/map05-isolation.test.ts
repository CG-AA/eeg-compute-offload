// MAP-05 (criterion M4): isolation sweep reproduces the spike's shape.
// Error at isolation 0.9 above 20 %, at 0 above 80 %; idealised and realistic default params.
import { describe, expect, it } from "vitest";
import type { CTensor, DesignParams } from "../../../src/contracts";
import { FREQS, MACHINE, TARGET, dyn, identical, idealParams, normalStream, play, realParams, ref, relErr, transferOf } from "./helpers";

const t = () => TARGET.defaultTable();

function errorAt(params: DesignParams): number {
  const table = t();
  const r = ref(table);
  const c = MACHINE.compile(dyn(table), params);
  return relErr(transferOf(play(c, r.getKnobs()), FREQS), transferOf(r, FREQS));
}

describe("MAP-05 (M4): isolation sweep", () => {
  it("idealised: e(1) <= 1e-6, e(0.9) > 0.20, e(0) > 0.80, monotone", () => {
    const iotas = [1, 0.99, 0.9, 0.5, 0];
    const e = new Map<number, number>();
    for (const iota of iotas) e.set(iota, errorAt(idealParams({ isolation: iota })));
    console.log(`MAP-05 idealised ${iotas.map((i) => `e(${i})=${e.get(i)!.toFixed(4)}`).join(" ")} (plan expects 0.07, 0.28, 0.71, 1.00)`);
    expect(e.get(1)!).toBeLessThanOrEqual(1e-6);
    expect(e.get(0.9)!).toBeGreaterThan(0.2);
    expect(e.get(0)!).toBeGreaterThan(0.8);
    expect(e.get(0.99)!).toBeLessThan(e.get(0.9)!);
    expect(e.get(0.9)!).toBeLessThan(e.get(0.5)!);
    expect(e.get(0.5)!).toBeLessThan(e.get(0)!);
  });

  it("idealised, isolation 0: the transfer does not change when the knobs change", () => {
    const table = t();
    const c = MACHINE.compile(dyn(table), idealParams({ isolation: 0 }));
    const k0 = ref(table).getKnobs();
    const base: CTensor = transferOf(play(c, k0), FREQS);
    const z = normalStream(5005);
    const vectors = [Float64Array.from(k0, (v) => v + 0.5 * z()), Float64Array.from(k0, (v) => v + 1), Float64Array.from(k0, () => -32)];
    for (const k of vectors) {
      const other = transferOf(play(c, k), FREQS);
      expect(identical(other, base)).toBe(true);
    }
  });

  it("realistic default params: e(0.9) > 0.20, e(0) > 0.80", () => {
    const e09 = errorAt(realParams({ isolation: 0.9 }));
    const e0 = errorAt(realParams({ isolation: 0 }));
    console.log(`MAP-05 realistic e(0.9)=${e09.toFixed(4)} e(0)=${e0.toFixed(4)}`);
    expect(e09).toBeGreaterThan(0.2);
    expect(e0).toBeGreaterThan(0.8);
  }, 120_000);
});
