import { describe, expect, it } from "vitest";
import { createMockBackend } from "../../mock/index";
import { clampGain, clampMessage, DEFAULT_GAIN_LIMITS, knobLimits } from "./limits";

describe("table editor limits from the knobs (addendum G4)", () => {
  it("the knobs' bounds, not the editor's default -3 to 3", () => {
    const b = createMockBackend({ delayScale: 0 });
    const knobs = b.target.knobsOf(b.target.defaultTable());
    expect(knobLimits(knobs)).toEqual({ min: -2, max: 2 });
    expect(DEFAULT_GAIN_LIMITS).toEqual({ min: -3, max: 3 });
  });

  it("smallest min and largest max over the knobs; null when unusable", () => {
    expect(knobLimits([{ min: -2, max: 2 }, { min: -1, max: 4 }])).toEqual({ min: -2, max: 4 });
    expect(knobLimits([])).toBeNull();
    expect(knobLimits([{ min: 1, max: 1 }])).toBeNull();
    expect(knobLimits([{ min: -Infinity, max: Infinity }])).toBeNull();
  });

  it("a typed 99 is clamped to the knob bound", () => {
    expect(clampGain(99, -2, 2)).toBe(2);
    expect(clampGain(-99, -2, 2)).toBe(-2);
    expect(clampGain(0.338, -2, 2)).toBe(0.338);
  });

  // docs/FINAL_REVIEW.md 4, item 5: a typed gain above the bound was cut to 2 with no message
  it("a limited gain gets a message that names the typed value, the range and the value used", () => {
    const msg = clampMessage("A{2} from region 4 to region 3", 5, 2, { min: -2, max: 2 });
    expect(msg).toContain("you typed 5");
    expect(msg).toContain("between -2 and 2");
    expect(msg).toContain("limited to 2");
    expect(clampMessage("x", -7.25, -2, { min: -2, max: 2 })).toContain("limited to -2");
    expect(clampMessage("x", 0.338, 0.338, { min: -2, max: 2 })).toBeNull();
    expect(clampMessage("x", 2, 2, { min: -2, max: 2 })).toBeNull();
  });
});
