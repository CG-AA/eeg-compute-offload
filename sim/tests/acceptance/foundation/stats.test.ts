// F-22 statistics (plan 6.3, formulas in 4.13).
import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { linearFit, linspace, mean, median, quantile, rms, std, variance } from "../../../src/foundation";
import { errorOf, lcg, randArray, statsFixture } from "./helpers";

// Plan 4.13 defines median through quantile, std through variance and variance through the mean,
// so an error raised inside the composed function may carry that function's name.
const VARIANCE_ERR = /^foundation\.(variance|mean): /;
const STD_ERR = /^foundation\.(std|variance|mean): /;

/** 1e-12 relative, or 1e-12 absolute where the reference value is 0. */
function close(got: number, want: number, label: string): void {
  const err = want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want);
  expect(err, `${label}: got ${got}, want ${want}`).toBeLessThanOrEqual(1e-12);
}

describe("F-22 statistics (protects the E1 slope check)", () => {
  it("every stats.json sample to 1e-12", () => {
    const fx = statsFixture();
    expect(fx.samples.map((s) => s.x.length)).toEqual([1, 2, 7, 100]);
    for (const s of fx.samples) {
      const n = s.x.length;
      const copy = [...s.x];
      close(mean(s.x), s.mean, `mean n=${n}`);
      close(variance(s.x, 0), s.var0, `var0 n=${n}`);
      if (s.var1 === null || !Number.isFinite(s.var1)) {
        // n - ddof <= 0 throws (plan 3.2); the generator cannot store numpy's nan in JSON.
        expect(n).toBe(1);
        expect(() => variance(s.x, 1)).toThrow(VARIANCE_ERR);
        expect(() => variance(s.x)).toThrow(VARIANCE_ERR);
      } else {
        close(variance(s.x, 1), s.var1, `var1 n=${n}`);
        close(variance(s.x), s.var1, `var default ddof n=${n}`);
      }
      if (s.std1 === null || !Number.isFinite(s.std1)) {
        expect(n).toBe(1);
        expect(() => std(s.x, 1)).toThrow(STD_ERR);
      } else {
        close(std(s.x, 1), s.std1, `std1 n=${n}`);
        close(std(s.x), s.std1, `std default ddof n=${n}`);
      }
      close(rms(s.x), s.rms, `rms n=${n}`);
      close(median(s.x), s.median, `median n=${n}`);
      expect(s.q.map((q) => q.p)).toEqual([0, 0.1, 0.25, 0.5, 0.9, 1]);
      for (const q of s.q) close(quantile(s.x, q.p), q.value, `quantile(${q.p}) n=${n}`);
      expect(s.x).toEqual(copy);
    }
  });

  it("every stats.json linfit case to 1e-12", () => {
    const fx = statsFixture();
    expect(fx.linfit.map((c) => c.x.length)).toEqual([3, 50]);
    for (const c of fx.linfit) {
      const r = linearFit(c.x, c.y);
      const n = c.x.length;
      close(r.slope, c.slope, `slope n=${n}`);
      close(r.intercept, c.intercept, `intercept n=${n}`);
      close(r.r2, c.r2, `r2 n=${n}`);
      close(r.slopeStdErr, c.slopeStdErr, `slopeStdErr n=${n}`);
    }
  });

  it("exact line y = 2x - 3", () => {
    const x = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const r = linearFit(
      x,
      x.map((v) => 2 * v - 3),
    );
    expect(r.slope).toBe(2);
    expect(r.intercept).toBe(-3);
    expect(Math.abs(r.r2 - 1)).toBeLessThanOrEqual(1e-13);
    expect(Math.abs(r.slopeStdErr)).toBeLessThanOrEqual(1e-12);
  });

  it("linearFit edge cases of plan 3.2", () => {
    expect(() => linearFit([1], [2])).toThrow(errorOf("linearFit"));
    expect(() => linearFit([2, 2, 2], [1, 2, 3])).toThrow(errorOf("linearFit"));
    const two = linearFit([0, 1], [1, 3]);
    expect(two.slope).toBe(2);
    expect(two.intercept).toBe(1);
    expect(Number.isNaN(two.slopeStdErr)).toBe(true);
    const flat = linearFit([0, 1, 2, 3], [5, 5, 5, 5]);
    expect(flat.slope).toBe(0);
    expect(flat.intercept).toBe(5);
    expect(flat.r2).toBe(1);
  });

  it("quantile at 0 and 1 are min and max exactly", () => {
    const x = Array.from(randArray(lcg(61), 37));
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of x) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(quantile(x, 0)).toBe(lo);
    expect(quantile(x, 1)).toBe(hi);
  });

  it("linspace", () => {
    const a = linspace(0, 1, 5);
    expect(a).toBeInstanceOf(Float64Array);
    expect(Array.from(a)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(Array.from(linspace(4, 45, 42))).toEqual([...PAPER_FREQS_HZ]);
    expect(Array.from(linspace(3, 7, 1))).toEqual([3]);
    const b = linspace(0, 0.3, 7);
    expect(b[6]).toBe(0.3);
  });

  it("empty input throws", () => {
    expect(() => mean([])).toThrow(errorOf("mean"));
    expect(() => variance([])).toThrow(VARIANCE_ERR);
    expect(() => quantile([], 0.5)).toThrow(errorOf("quantile"));
    expect(() => median([])).toThrow(/^foundation\.(median|quantile): /);
    expect(() => std([])).toThrow(STD_ERR);
    expect(() => rms([])).toThrow(errorOf("rms"));
  });
});
