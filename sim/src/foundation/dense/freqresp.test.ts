import { describe, expect, it } from "vitest";
import { freqResponse } from "./freqresp";
import { rmat } from "./rmatrix";

describe("freqResponse", () => {
  it("first-order lag 1 / (1 + s d) to 1e-15", () => {
    const d = 8e-3;
    const freqs = [0, 1, 10, 45, 1000];
    const t = freqResponse(rmat(1, 1, [-1 / d]), rmat(1, 1, [1 / d]), rmat(1, 1, [1]), freqs);
    expect([...t.shape]).toEqual([5, 1, 1]);
    freqs.forEach((f, i) => {
      const w = 2 * Math.PI * f;
      const den = 1 + w * w * d * d;
      expect(Math.abs(t.re[i] - 1 / den)).toBeLessThan(1e-15);
      expect(Math.abs(t.im[i] + (w * d) / den)).toBeLessThan(1e-15);
    });
  });

  it("two decoupled states, 2 inputs, 3 outputs: shape and entries", () => {
    const a = rmat(2, 2, [-1, 0, 0, -2]);
    const b = rmat(2, 2, [1, 0, 0, 1]);
    const c = rmat(3, 2, [1, 0, 0, 1, 1, 1]);
    const t = freqResponse(a, b, c, [0]);
    expect([...t.shape]).toEqual([1, 3, 2]);
    expect(Array.from(t.re)).toEqual([1, 0, 0, 0.5, 1, 0.5]);
  });

  it("throws on a pole on the axis and on bad shapes", () => {
    expect(() => freqResponse(rmat(1, 1, [0]), rmat(1, 1, [1]), rmat(1, 1, [1]), [0])).toThrow(/^foundation\.freqResponse: /);
    expect(() => freqResponse(rmat(2, 2), rmat(1, 1), rmat(1, 2), [1])).toThrow(/^foundation\.freqResponse: /);
    expect(() => freqResponse(rmat(1, 1, [-1]), rmat(1, 1, [1]), rmat(1, 1, [1]), [NaN])).toThrow(/^foundation\.freqResponse: /);
  });
});
