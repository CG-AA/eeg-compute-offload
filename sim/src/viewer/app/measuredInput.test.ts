// docs/FINAL_REVIEW.md 4, item 3: a rig measurement must not look current after the design changes.
import { describe, expect, it } from "vitest";
import { defaultState } from "../state/defaults";
import { mockDefaults } from "../state/testFixture";
import type { LabInput } from "../worker/protocol";
import { labInputKey, measuredIsStale, tagMeasured } from "./measuredInput";

function input(): LabInput {
  const s = defaultState(mockDefaults());
  return { table: s.table, design: s.design, rig: s.rig };
}

describe("measuredIsStale", () => {
  it("fresh for the input it was made with, also for an equal copy", () => {
    const i = input();
    const m = tagMeasured({ csd: 1 }, i);
    expect(measuredIsStale(m, i)).toBe(false);
    expect(measuredIsStale(m, structuredClone(i))).toBe(false);
  });

  it("stale after a change of design, table or rig; fresh again when the change is undone", () => {
    const i = input();
    const m = tagMeasured({ csd: 1 }, i);
    const design = { ...i, design: { ...i.design, variant: i.design.variant === "full" ? ("reduced" as const) : ("full" as const) } };
    expect(measuredIsStale(m, design)).toBe(true);
    const table = structuredClone(i);
    table.table.A[1][0][1] += 0.5;
    expect(measuredIsStale(m, table)).toBe(true);
    expect(measuredIsStale(m, { ...i, rig: { ...i.rig, seed: i.rig.seed + 1 } })).toBe(true);
    expect(measuredIsStale(m, i)).toBe(false);
    expect(labInputKey(design)).not.toBe(labInputKey(i));
  });

  it("an untagged measurement is not called stale", () => {
    expect(measuredIsStale({ csd: 1 }, input())).toBe(false);
  });
});
