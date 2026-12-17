import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import { relativeError } from "../../foundation";
import { marProjection } from "./marProjection";
import { var2Closed, var2ClosedGrid } from "./testing/signals";

const FS = 125;

describe("marProjection", () => {
  it("of a VAR(2) spectrum returns that spectrum at order 2 and at order 4 (1e-6)", () => {
    const closed = var2ClosedGrid(PAPER_FREQS_HZ, FS);
    for (const order of [2, 4]) {
      const p = marProjection((f) => var2Closed(f, FS), FS, order, PAPER_FREQS_HZ);
      expect(relativeError(p.data, closed), `order ${order}`).toBeLessThanOrEqual(1e-6);
    }
  });

  it("of white noise s^2 / fs returns s^2 / fs", () => {
    const flat = () => ({ shape: [1, 1], re: Float64Array.of(4 / FS), im: new Float64Array(1) });
    const p = marProjection(flat, FS, 3, [5, 30]);
    expect(Math.abs(p.data.re[0] / (4 / FS) - 1)).toBeLessThan(1e-9);
    expect(Math.abs(p.data.re[1] / (4 / FS) - 1)).toBeLessThan(1e-9);
  });
});
