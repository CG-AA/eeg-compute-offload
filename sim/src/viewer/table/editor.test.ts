import { describe, expect, it } from "vitest";
import type { DcmTable } from "../../contracts";
import { contrastRatio, hexToRgb, theme } from "../theme/theme";
import { cellColour, cellEnabled, clampGain, formatGain } from "./editor";

function table(): DcmTable {
  const n = 3;
  const z = () => Array.from({ length: n }, () => Array<number>(n).fill(0));
  const forward = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  forward[2][0] = true;
  const backward = forward.map((r, t) => r.map((_v, s) => forward[s][t]));
  return {
    regions: ["a", "b", "c"],
    mask: { forward, backward },
    A: [z(), z(), z(), z()],
    G: Array.from({ length: n }, () => [0, 0, 0, 0]),
    T: [0, 0, 0, 0],
    S: 0,
    D: z(),
    a: Array.from({ length: n }, () => [0, 0] as [number, number]),
    b: [0, 0],
    c: Array.from({ length: n }, () => [0, 0] as [number, number]),
    J: Array.from({ length: n }, () => [0, 0, 1, 0, 0, 0, 0, 0]),
    L: z(),
    delayModel: "lag",
  };
}

describe("table editor helpers", () => {
  it("cells are enabled by the class's mask, never on the diagonal", () => {
    const t = table();
    expect(cellEnabled(t, 0, 2, 0)).toBe(true);
    expect(cellEnabled(t, 1, 2, 0)).toBe(true);
    expect(cellEnabled(t, 2, 2, 0)).toBe(false);
    expect(cellEnabled(t, 2, 0, 2)).toBe(true);
    expect(cellEnabled(t, 3, 0, 2)).toBe(true);
    expect(cellEnabled(t, 0, 1, 1)).toBe(false);
  });

  it("formats and clamps gains", () => {
    expect(formatGain(0.338)).toBe("0.338");
    expect(formatGain(0.123456)).toBe("0.1235");
    expect(formatGain(-0.00001)).toBe("0");
    expect(formatGain(-32)).toBe("-32");
    expect(clampGain(5, -3, 3)).toBe(3);
    expect(clampGain(-0.5, -3, 3)).toBe(-0.5);
  });

  it("cell colours: grey at 0, ramp ends at the limits, readable text", () => {
    expect(cellColour(0, -3, 3).bg).toBe(theme.rampDiverging[4]);
    expect(cellColour(3, -3, 3).bg).toBe(theme.rampDiverging[8]);
    expect(cellColour(-9, -3, 3).bg).toBe(theme.rampDiverging[0]);
    for (let v = -3; v <= 3; v += 0.25) {
      const { bg, fg } = cellColour(v, -3, 3);
      expect(contrastRatio(hexToRgb(bg), hexToRgb(fg)), `value ${v}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
