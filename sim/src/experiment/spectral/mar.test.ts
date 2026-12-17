import { describe, expect, it } from "vitest";
import type { CTensor } from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { createRng, relativeError } from "../../foundation";
import { marCsd, marFit, marSpectrum, pipelineWindows, principalMode } from "./mar";
import { maxHermitianDefect, VAR2, var2ClosedGrid, var2Data, whiteNoise } from "./testing/signals";
import type { MarModel } from "./types";

const FS = 125;

function meanAuto(t: CTensor, i: number): number {
  const [F, M] = t.shape;
  let s = 0;
  for (let f = 0; f < F; f++) s += t.re[f * M * M + i * M + i];
  return s / F;
}

describe("marFit", () => {
  it("recovers the coefficients of a seeded VAR(2) within 0.02 and the noise covariance within 3%", () => {
    const m = marFit([var2Data(5, 100_000)], 2);
    expect(m.order).toBe(2);
    expect(m.channels).toBe(2);
    for (let e = 0; e < 4; e++) {
      expect(Math.abs(m.B[0][e] - VAR2.B1[e])).toBeLessThan(0.02);
      expect(Math.abs(m.B[1][e] - VAR2.B2[e])).toBeLessThan(0.02);
    }
    for (const e of [0, 1, 3]) expect(Math.abs(m.noiseCov[e] / VAR2.Sigma[e] - 1)).toBeLessThan(0.03);
    expect(m.noiseCov[1]).toBe(m.noiseCov[2]);
  });

  it("throws with fewer than 2 * (order * M + order) rows", () => {
    const x = whiteNoise(1, 2, 30, 1); // rows = 22 < 2 * (8 * 2 + 8) = 48
    expect(() => marFit([x], 8)).toThrow(/^experiment\.marFit: .*rows/);
  });
});

describe("marSpectrum", () => {
  it("of the true VAR(2) equals the closed form A^-1 Sigma A^-H / fs to 1e-12", () => {
    const model: MarModel = { order: 2, channels: 2, B: [Float64Array.from(VAR2.B1), Float64Array.from(VAR2.B2)], noiseCov: Float64Array.from(VAR2.Sigma), rows: 0 };
    const s = marSpectrum(model, FS, PAPER_FREQS_HZ);
    expect(relativeError(s, var2ClosedGrid(PAPER_FREQS_HZ, FS))).toBeLessThan(1e-12);
    expect(maxHermitianDefect(s)).toBe(0);
  });
});

describe("marCsd", () => {
  const white = whiteNoise(1, 2, 50_000, 4);

  it("white noise, pooled mode: within 3% of 4 / fs", () => {
    const c = marCsd(white, FS, PAPER_FREQS_HZ, { order: 8, mode: "pooled" });
    for (const i of [0, 1]) expect(Math.abs(meanAuto(c.data, i) / (4 / FS) - 1)).toBeLessThanOrEqual(0.03);
  });

  it("white noise, pipeline mode: between 1.02 and 1.11 times 4 / fs (short-window bias p M / w)", () => {
    const c = marCsd(white, FS, PAPER_FREQS_HZ, { order: 8 });
    for (const i of [0, 1]) {
      const r = meanAuto(c.data, i) / (4 / FS);
      expect(r).toBeGreaterThanOrEqual(1.02);
      expect(r).toBeLessThanOrEqual(1.11);
    }
    expect(maxHermitianDefect(c.data)).toBeLessThan(1e-15);
    expect(c.notes).toBeUndefined();
  });

  it("the seeded VAR(2) through the pipeline at order 2 is within 5% of the closed form", () => {
    const c = marCsd(var2Data(4, 100_000), FS, PAPER_FREQS_HZ, { order: 2 });
    expect(relativeError(c.data, var2ClosedGrid(PAPER_FREQS_HZ, FS))).toBeLessThanOrEqual(0.05);
  });

  it("a one-sample delay in channel 1 gives arg S_01 = +2 pi f / fs", () => {
    const rng = createRng(2);
    const w = new Float64Array(100_001);
    for (let i = 0; i < w.length; i++) w[i] = rng.normal();
    const c = marCsd([w.slice(1), w.slice(0, 100_000)], FS, [10], { order: 8 });
    expect(Math.abs(Math.atan2(c.data.im[1], c.data.re[1]) - (2 * Math.PI * 10) / FS)).toBeLessThan(0.05);
  });

  it("lowers an order too high for the window and says so (addendum F10)", () => {
    // w = 250 samples, M = 4: largest feasible order floor(250 / 11) = 22
    const x = whiteNoise(9, 4, 2000, 1);
    const c = marCsd(x, FS, [10, 20], { order: 30 });
    expect(c.marOrderUsed).toBe(22);
    expect(c.notes?.[0]).toMatch(/lowered from 30 to 22/);
    expect(c.data.re.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe("pipeline windows and principal mode", () => {
  it("window positions for Ne = 500, w = 250 are 0, 31, 62, 93, 125, 156, 187, 218", () => {
    expect(pipelineWindows(500, 250)).toEqual([0, 31, 62, 93, 125, 156, 187, 218]);
    expect(pipelineWindows(300, 250)).toEqual([0]);
  });

  it("principal mode of identical columns returns that column to 1e-10", () => {
    const model: MarModel = { order: 2, channels: 2, B: [Float64Array.from(VAR2.B1), Float64Array.from(VAR2.B2)], noiseCov: Float64Array.from(VAR2.Sigma), rows: 0 };
    const s = marSpectrum(model, FS, PAPER_FREQS_HZ);
    const copies = Array.from({ length: 8 }, () => ({ shape: s.shape.slice(), re: s.re.slice(), im: s.im.slice() }));
    const p = principalMode(copies);
    expect(relativeError(p, s)).toBeLessThan(1e-10);
  });
});
