import { describe, expect, it } from "vitest";
import type { BuildBlock } from "../worker/protocol";
import { BUILDABLE_STATE, blockSummary, buildState } from "./buildable";

const ok: BuildBlock = { zero: false, reasons: [] };
const neg = { id: "negative-stiffness", partId: "mass:r4.dp", message: "r4.dp: the suspension would need -0.148 N/m" };
const asm = { id: "assembly", message: "the machine could not be built at the assembly step; every transfer is zero." };
const zeroBlock: BuildBlock = { zero: true, reasons: [neg, asm] };
const negBlock: BuildBlock = { zero: false, reasons: [neg] };

describe("buildState", () => {
  it("nothing known yet, or both stages buildable: buildable", () => {
    expect(buildState()).toBe(BUILDABLE_STATE);
    expect(buildState({ block: ok }, { block: ok })).toBe(BUILDABLE_STATE);
  });

  it("the spectra stage alone already blocks a zero machine, with its reason", () => {
    const s = buildState({ block: zeroBlock }, { block: ok });
    expect(s.buildable).toBe(false);
    expect(s.zero).toBe(true);
    expect(s.summary).toBe("This design cannot be built: r4.dp: the suspension would need -0.148 N/m (1 more reason under Physical data, Overview.)");
  });

  it("a built machine with a negative suspension is blocked by the machine stage, not zero", () => {
    const s = buildState({ block: ok }, { block: negBlock });
    expect(s).toMatchObject({ buildable: false, zero: false });
    expect(s.summary).toBe(`This design cannot be built: ${neg.message}`);
  });

  it("a stale zero machine view does not block new non-zero spectra", () => {
    expect(buildState({ block: ok }, { block: zeroBlock })).toBe(BUILDABLE_STATE);
  });

  it("views without a block field (older payloads) count as buildable", () => {
    expect(buildState({}, {})).toBe(BUILDABLE_STATE);
  });

  it("blockSummary without reasons", () => {
    expect(blockSummary([])).toBe("This design cannot be built.");
  });
});
