import { describe, expect, it } from "vitest";
import { linearFit, linspace, mean, median, quantile, rms, std, variance } from "./stats";

describe("statistics", () => {
  it("hand-computed small cases", () => {
    const x = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(mean(x)).toBe(5);
    expect(variance(x, 0)).toBe(4);
    expect(variance(x)).toBeCloseTo(32 / 7, 15);
    expect(std(x, 0)).toBe(2);
    expect(rms([3, 4])).toBeCloseTo(Math.sqrt(12.5), 15);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(quantile([1, 2, 3, 4, 5], 0.1)).toBeCloseTo(1.4, 15);
    expect(quantile([10, 0], 0.25)).toBe(2.5);
    expect(quantile([7], 0.3)).toBe(7);
  });

  it("errors", () => {
    expect(() => mean([])).toThrow(/^foundation\.mean: /);
    expect(() => variance([1], 1)).toThrow(/^foundation\.variance: /);
    expect(() => std([])).toThrow(/^foundation\.std: /);
    expect(() => rms([])).toThrow(/^foundation\.rms: /);
    expect(() => median([])).toThrow(/^foundation\.median: /);
    expect(() => quantile([1], 1.5)).toThrow(/^foundation\.quantile: /);
    expect(() => linearFit([1, 2], [1])).toThrow(/^foundation\.linearFit: /);
    expect(() => linearFit([3, 3], [1, 2])).toThrow(/^foundation\.linearFit: /);
    expect(() => linspace(0, 1, 1.5)).toThrow(/^foundation\.linspace: /);
  });

  it("linearFit: exact line, two points, constant y, noisy case by hand", () => {
    const r = linearFit([0, 1, 2, 3], [1, 3, 5, 7]);
    expect(r.slope).toBe(2);
    expect(r.intercept).toBe(1);
    expect(r.r2).toBe(1);
    expect(r.slopeStdErr).toBe(0);
    expect(Number.isNaN(linearFit([0, 2], [1, 0]).slopeStdErr)).toBe(true);
    const flat = linearFit([0, 1, 2], [4, 4, 4]);
    expect(Object.is(flat.slope, 0)).toBe(true);
    expect(flat.r2).toBe(1);
    // x = 0,1,2; y = 0,2,1: Sxx = 2, Sxy = 1, Syy = 2, slope 0.5, intercept 0.5, residuals -0.5, 1, -0.5
    const n = linearFit([0, 1, 2], [0, 2, 1]);
    expect(n.slope).toBe(0.5);
    expect(n.intercept).toBe(0.5);
    expect(n.r2).toBe(0.25);
    expect(n.slopeStdErr).toBeCloseTo(Math.sqrt(1.5 / 1 / 2), 15);
  });

  it("linspace", () => {
    expect(Array.from(linspace(0, 1, 5))).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(Array.from(linspace(4, 45, 42))).toEqual(Array.from({ length: 42 }, (_, i) => 4 + i));
    expect(Array.from(linspace(2, 9, 1))).toEqual([2]);
    expect(linspace(2, 9, 0).length).toBe(0);
    expect(linspace(0, 0.3, 7)[6]).toBe(0.3);
  });
});
