import { describe, expect, it } from "vitest";
import type { LimitCheck } from "../../contracts";
import { ZERO_REASON, allZero, buildBlockOf } from "./buildBlock";

const chk = (id: string, ok: boolean, message = id, partId?: string): LimitCheck => ({ id, ok, value: 0, limit: 0, unit: "-", message, ...(partId ? { partId } : {}) });

describe("buildBlockOf", () => {
  it("passing checks and ordinary limit failures do not block", () => {
    expect(buildBlockOf([chk("negative-stiffness", true), chk("stress", false), chk("buckling", false), chk("stick-resonance", false)], false)).toEqual({ zero: false, reasons: [] });
  });

  it("a failing negative-stiffness, sizing or stability check blocks, most basic cause first", () => {
    const b = buildBlockOf([chk("stability", false, "s"), chk("stress", false), chk("negative-stiffness", false, "n", "mass:r4.dp"), chk("sizing", false, "z")], false);
    expect(b.zero).toBe(false);
    expect(b.reasons).toEqual([
      { id: "negative-stiffness", partId: "mass:r4.dp", message: "n" },
      { id: "sizing", message: "z" },
      { id: "stability", message: "s" },
    ]);
  });

  it("assembly blocks only for the zero stand-in (it also reports uncomputed dynamic checks of a built machine)", () => {
    expect(buildBlockOf([chk("assembly", false, "dyn")], false).reasons).toEqual([]);
    expect(buildBlockOf([chk("assembly", false, "asm"), chk("negative-stiffness", false, "n")], true).reasons.map((r) => r.id)).toEqual(["negative-stiffness", "assembly"]);
  });

  it("a zero machine without a reason still gets one", () => {
    expect(buildBlockOf([], true)).toEqual({ zero: true, reasons: [{ id: "assembly", message: ZERO_REASON }] });
  });
});

describe("allZero", () => {
  it("is true only for non-empty all-zero data", () => {
    expect(allZero(new Float64Array(3), [0, 0])).toBe(true);
    expect(allZero(new Float64Array(3), [0, 1e-300])).toBe(false);
    expect(allZero([], [])).toBe(false);
  });
});
