import { describe, expect, it } from "vitest";
import { fitPlotHeight, PLOT_HEIGHT } from "./fit";

describe("spectra plot height from the dock's free height", () => {
  it("at 1440 x 900 the plot shrinks so title, axis labels and legend fit the dock", () => {
    // measured before the fix: 345 px panel, plots starting 141 px down, 65 px of chrome around a 220 px canvas
    // (517 px of content): the legend lay below the window
    const h = fitPlotHeight(345 - 12 - 141, 65);
    expect(h).toBeLessThan(220);
    expect(141 + 65 + h).toBeLessThanOrEqual(345 - 12);
  });
  it("clamped to the limits, whole pixels, a fallback for unusable input", () => {
    expect(fitPlotHeight(10, 65)).toBe(PLOT_HEIGHT.min);
    expect(fitPlotHeight(2000, 65)).toBe(PLOT_HEIGHT.max);
    expect(fitPlotHeight(300.6, 65)).toBe(236);
    expect(fitPlotHeight(NaN, 65)).toBe(PLOT_HEIGHT.initial);
  });
});
