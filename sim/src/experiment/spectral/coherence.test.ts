import { describe, expect, it } from "vitest";
import { coherence, maxOffDiagonalCoherence } from "./coherence";
import { estimateCsd } from "./estimate";
import { whiteNoise } from "./testing/signals";
import { welchCsd } from "./welch";

describe("coherence", () => {
  it("two identical channels give 1 everywhere", () => {
    const [x] = whiteNoise(1, 1, 5000, 1);
    const c = coherence(welchCsd([x, x], 125, [5, 10, 20]));
    for (const v of c) expect(Math.abs(v - 1)).toBeLessThan(1e-12);
    expect(Math.abs(maxOffDiagonalCoherence(welchCsd([x, x], 125, [5, 10, 20])) - 1)).toBeLessThan(1e-12);
  });

  it("a diagonal CSD gives 0 off the diagonal and 1 on it", () => {
    const re = Float64Array.of(2, 0, 0, 3, 1, 0, 0, 5);
    const csd = { freqs: Float64Array.of(4, 5), data: { shape: [2, 2, 2], re, im: new Float64Array(8) } };
    expect(Array.from(coherence(csd))).toEqual([1, 0, 0, 1, 1, 0, 0, 1]);
    expect(maxOffDiagonalCoherence(csd)).toBe(0);
  });
});

describe("estimateCsd", () => {
  it("dispatches to Welch and to pipeline MAR of the requested order", () => {
    const x = whiteNoise(2, 2, 4000, 1);
    const w = estimateCsd(x, 125, [10], { estimator: "welch", marOrder: 8 });
    expect(Array.from(w.data.re)).toEqual(Array.from(welchCsd(x, 125, [10]).data.re));
    const m = estimateCsd(x, 125, [10], { estimator: "mar", marOrder: 3 });
    expect(m.marOrderUsed).toBe(3);
    expect(() => estimateCsd(x, 125, [10], { estimator: "nope" as "welch", marOrder: 8 })).toThrow(/^experiment\.estimateCsd: /);
  });
});
