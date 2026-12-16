import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ, SPM_ENDOGENOUS_INPUT_SCALE } from "../src/contracts";

describe("scaffold", () => {
  it("exposes the contract constants", () => {
    expect(PAPER_FREQS_HZ).toHaveLength(42);
    expect(PAPER_FREQS_HZ[0]).toBe(4);
    expect(PAPER_FREQS_HZ[41]).toBe(45);
    expect(SPM_ENDOGENOUS_INPUT_SCALE).toBe(512);
  });
});
