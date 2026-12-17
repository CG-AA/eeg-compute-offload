import { describe, expect, it } from "vitest";
import { hashFloats } from "../kit/hash";
import { extent, linearRange, logRange, plotAttributes, prepareData, tickLabel, whiskers } from "./data";

describe("plot data", () => {
  it("non-finite y values are gaps; a log axis ignores values <= 0", () => {
    const p = prepareData([1, 2, 3, 4], [[1, NaN, -1, 0]], false, true);
    expect(p.x).toEqual([1, 2, 3, 4]);
    expect(p.ys[0]).toEqual([1, null, null, null]);
    const q = prepareData([1, 2, 3], [[0, -1, Infinity]], false, false);
    expect(q.ys[0]).toEqual([0, -1, null]);
  });

  it("drops x <= 0 on a log x axis and non-finite x always", () => {
    const p = prepareData([0, 1, NaN, 10], [[5, 6, 7, 8]], true, false);
    expect(p.x).toEqual([1, 10]);
    expect(p.ys[0]).toEqual([6, 8]);
  });

  it("a short y array is padded with gaps", () => {
    expect(prepareData([1, 2, 3], [[1]], false, false).ys[0]).toEqual([1, null, null]);
  });

  it("attributes: hash over x then every y, ids joined, point count", () => {
    const a = plotAttributes([1, 2], [
      { id: "ref", y: [3, 4] },
      { id: "mach", y: [5, 6] },
    ]);
    expect(a).toEqual({ hash: hashFloats([1, 2], [3, 4], [5, 6]), series: "ref,mach", points: "2" });
  });

  it("ranges", () => {
    expect(logRange(0.03, 450)).toEqual([0.01, 1000]);
    expect(logRange(1, 1)).toEqual([0.1, 10]);
    expect(logRange(null, 3)).toEqual([1, 10]);
    expect(linearRange(0, 10)).toEqual([-0.5, 10.5]);
    expect(linearRange(2, 2)).toEqual([1.8, 2.2]);
    expect(linearRange(0, 0)).toEqual([-1, 1]);
    expect(extent([[1, null, 5], [-2]], false)).toEqual([-2, 5]);
    expect(extent([[-1, 0]], true)).toBeNull();
  });

  it("whiskers and tick labels", () => {
    expect(whiskers([0.3, NaN, 1], [0.1, 0.1, undefined as unknown as number])).toEqual([[0.19999999999999998, 0.4], null, null]);
    expect(whiskers([1], undefined)).toEqual([null]);
    expect(tickLabel(0.25)).toBe("0.25");
    expect(tickLabel(1e-5)).toBe("1e-5");
    expect(tickLabel(25000)).toBe("2.5e4");
    expect(tickLabel(0)).toBe("0");
  });
});
