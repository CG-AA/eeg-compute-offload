import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import { createRng } from "../../foundation";
import { maxHermitianDefect, whiteNoise } from "./testing/signals";
import { welchCsd, welchInfo } from "./welch";

const FS = 125;

describe("welchCsd", () => {
  it("white noise of variance 4 gives 4 / fs per Hz (within 2%), uncorrelated channels, Hermitian, freqs echoed", () => {
    const x = whiteNoise(1, 2, 200_000, 4);
    const csd = welchCsd(x, FS, PAPER_FREQS_HZ);
    expect([...csd.data.shape]).toEqual([42, 2, 2]);
    expect(Array.from(csd.freqs)).toEqual([...PAPER_FREQS_HZ]);
    for (const i of [0, 1]) {
      let s = 0;
      for (let f = 0; f < 42; f++) s += csd.data.re[f * 4 + i * 3];
      expect(Math.abs(s / 42 / (4 / FS) - 1)).toBeLessThanOrEqual(0.02);
    }
    let cross = 0;
    for (let f = 0; f < 42; f++) cross += Math.hypot(csd.data.re[f * 4 + 1], csd.data.im[f * 4 + 1]);
    expect(cross / 42).toBeLessThan(0.05 * (4 / FS));
    expect(maxHermitianDefect(csd.data)).toBe(0);
    for (let f = 0; f < 42; f++) expect(csd.data.im[f * 4]).toBe(0);
  });

  it("a unit cosine at 10 Hz with 2 s Hann segments gives exactly L / (6 fs) = 1/3", () => {
    const x = Float64Array.from({ length: 1000 }, (_, j) => Math.cos((2 * Math.PI * 10 * j) / FS));
    const csd = welchCsd([x], FS, [10]);
    expect(Math.abs(csd.data.re[0] - 1 / 3)).toBeLessThanOrEqual(1e-9);
  });

  it("first index is unconjugated: a one-sample delay in channel 1 gives arg S_01 = +2 pi f / fs", () => {
    const rng = createRng(2);
    const w = new Float64Array(100_001);
    for (let i = 0; i < w.length; i++) w[i] = rng.normal();
    const csd = welchCsd([w.slice(1), w.slice(0, 100_000)], FS, [10]);
    const arg = Math.atan2(csd.data.im[1], csd.data.re[1]);
    expect(Math.abs(arg - (2 * Math.PI * 10) / FS)).toBeLessThan(0.05);
  });

  it("a record shorter than one segment uses one segment of the whole record", () => {
    const x = whiteNoise(3, 1, 100, 1);
    const info = welchInfo(100, FS);
    expect(info).toMatchObject({ segmentSamples: 100, segments: 1 });
    expect(info.effectiveAverages).toBe(1);
    const csd = welchCsd(x, FS, [10, 20]);
    expect(csd.data.re.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("rejects bad input with experiment.welchCsd messages", () => {
    expect(() => welchCsd([new Float64Array(1)], FS, [10])).toThrow(/^experiment\.welchCsd: .*fewer than 2 samples/);
    expect(() => welchCsd([new Float64Array(10), new Float64Array(11)], FS, [10])).toThrow(/^experiment\.welchCsd: .*unequal length/);
    expect(() => welchCsd([new Float64Array(10)], FS, [0])).toThrow(/^experiment\.welchCsd: /);
    expect(() => welchCsd([new Float64Array(10)], FS, [62.5])).toThrow(/^experiment\.welchCsd: /);
  });
});

describe("welchInfo", () => {
  it("Hann at 50% overlap gives about 0.947 * segments (within 1%)", () => {
    const info = welchInfo(1024 * FS, FS);
    expect(info.segmentSamples).toBe(250);
    expect(info.step).toBe(125);
    expect(info.segments).toBe(Math.floor((1024 * FS - 250) / 125) + 1);
    // rho_1 = 1/36 for periodic Hann at 50%
    expect(Math.abs(info.effectiveAverages / info.segments / 0.947 - 1)).toBeLessThan(0.01);
  });

  it("a rectangular window without overlap gives exactly the number of segments", () => {
    const info = welchInfo(10_000, FS, { window: "rect", overlap: 0 });
    expect(info.step).toBe(250);
    expect(info.segments).toBe(40);
    expect(info.effectiveAverages).toBe(40);
  });
});
