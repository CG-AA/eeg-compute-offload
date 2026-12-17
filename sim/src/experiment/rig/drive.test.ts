import { describe, expect, it } from "vitest";
import { createRng, rfft } from "../../foundation";
import { bandWeight, holdGain, synthMultisine, synthNoiseDrive } from "./drive";
import { lineAmplitudes, multisinePeriod, welchAverages } from "./measure";
import { STREAM } from "./streams";
import { RigError } from "./types";

describe("rig drive synthesis", () => {
  it("bandWeight: zero outside, one on the flat part, raised cosine on the edges", () => {
    const band = [0.5, 1.5, 47, 55] as const;
    expect(bandWeight(0.5, band)).toBe(0);
    expect(bandWeight(0.2, band)).toBe(0);
    expect(bandWeight(55, band)).toBe(0);
    expect(bandWeight(60, band)).toBe(0);
    expect(bandWeight(1.5, band)).toBe(1);
    expect(bandWeight(20, band)).toBe(1);
    expect(bandWeight(47, band)).toBe(1);
    expect(bandWeight(1, band)).toBeCloseTo(0.5, 12);
    expect(bandWeight(51, band)).toBeCloseTo(0.5, 12);
    expect(bandWeight(0.75, band)).toBeCloseTo(0.5 - 0.5 * Math.cos(Math.PI / 4), 12);
  });

  it("holdGain: (sin x / x)^2 for foh, sin x / x for zoh, 1 at f = 0", () => {
    const dt = 1e-3;
    const x = Math.PI * 45 * dt;
    expect(holdGain(0, dt, "foh")).toBe(1);
    expect(holdGain(0, dt, "zoh")).toBe(1);
    expect(holdGain(45, dt, "zoh")).toBeCloseTo(Math.sin(x) / x, 15);
    expect(holdGain(45, dt, "foh")).toBeCloseTo((Math.sin(x) / x) ** 2, 15);
  });

  it("synthNoiseDrive: a flat spectrum s0 on a band of width B gives variance 2 s0 B within 3%", () => {
    const steps = 2 ** 18;
    const dt = 1e-3;
    const s0 = 0.7;
    const spectrum = (f: number): number => (f >= 5 && f <= 200 ? s0 : 0);
    const x = synthNoiseDrive(spectrum, steps, dt, createRng(5));
    let mean = 0;
    for (const v of x) mean += v;
    mean /= steps;
    let v2 = 0;
    for (const v of x) v2 += (v - mean) ** 2;
    const variance = v2 / steps;
    const expected = 2 * s0 * (200 - 5);
    expect(Math.abs(variance / expected - 1)).toBeLessThan(0.03);
  });

  it("synthNoiseDrive: the periodogram equals the spectrum on average and is zero outside the band", () => {
    const steps = 2 ** 16;
    const dt = 1e-3;
    const spectrum = (f: number): number => (f >= 10 && f <= 40 ? 2 / f : 0);
    const x = synthNoiseDrive(spectrum, steps, dt, createRng(9));
    const X = rfft(x);
    const df = 1 / (steps * dt);
    let inBand = 0;
    let ratio = 0;
    let count = 0;
    let outside = 0;
    for (let k = 1; k < X.shape[0]; k++) {
      const f = k * df;
      const p = ((X.re[k] ** 2 + X.im[k] ** 2) * dt) / steps;
      if (f >= 10 && f <= 40) {
        ratio += p / spectrum(f);
        count += 1;
        inBand = Math.max(inBand, p);
      } else outside = Math.max(outside, p);
    }
    expect(Math.abs(ratio / count - 1)).toBeLessThan(0.03);
    expect(outside / inBand).toBeLessThan(1e-20);
  });

  it("synthNoiseDrive: the same seed gives the same array; another seed differs", () => {
    const spectrum = (f: number): number => (f > 1 && f < 50 ? 1 / f : 0);
    const a = synthNoiseDrive(spectrum, 5000, 1e-3, createRng(3).fork(STREAM.DRIVE));
    const b = synthNoiseDrive(spectrum, 5000, 1e-3, createRng(3).fork(STREAM.DRIVE));
    const c = synthNoiseDrive(spectrum, 5000, 1e-3, createRng(4).fork(STREAM.DRIVE));
    expect(a.length).toBe(5000);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
  });

  it("synthMultisine and lineAmplitudes: amplitude and phase of every line recovered to 1e-10", () => {
    const fs = 125;
    const freqs = Array.from({ length: 42 }, (_, i) => 4 + i);
    const rng = createRng(11);
    const lines = freqs.map((f) => ({ freqHz: f, amplitude: 0.1 + rng.uniform(), phase: rng.uniform() * 2 * Math.PI }));
    // Three periods of 1 s; measure the last one with t0 = 2 s.
    const u = synthMultisine(lines, 3 * fs, 1 / fs);
    const y = u.slice(2 * fs);
    const Y = lineAmplitudes(y, fs, freqs, 2);
    lines.forEach((l, k) => {
      expect(Math.abs(Y.re[k] - l.amplitude * Math.cos(l.phase))).toBeLessThan(1e-10);
      expect(Math.abs(Y.im[k] - l.amplitude * Math.sin(l.phase))).toBeLessThan(1e-10);
    });
    // Half-integer lines need a 2 s period.
    const half = [4.5, 10, 20.5];
    const hl = half.map((f, k) => ({ freqHz: f, amplitude: 1 + k, phase: 0.3 * k }));
    const v = synthMultisine(hl, 2 * fs, 1 / fs);
    const V = lineAmplitudes(v, fs, half, 0);
    hl.forEach((l, k) => {
      expect(Math.hypot(V.re[k] - l.amplitude * Math.cos(l.phase), V.im[k] - l.amplitude * Math.sin(l.phase))).toBeLessThan(1e-10);
    });
  });

  it("multisinePeriod: smallest of 1, 2, 4, 8 s; none fits throws bad-frequency", () => {
    expect(multisinePeriod([4, 5, 45], 125)).toBe(1);
    expect(multisinePeriod([4.5, 5], 125)).toBe(2);
    expect(multisinePeriod([4.25], 125)).toBe(4);
    expect(multisinePeriod([4], 62.5)).toBe(2);
    expect(() => multisinePeriod([4.3], 125)).toThrow(RigError);
    try {
      multisinePeriod([4.3], 125);
    } catch (e) {
      expect((e as RigError).code).toBe("bad-frequency");
    }
  });

  it("welchAverages: about 0.947 * segments for Hann at 50%; one segment for a short record", () => {
    const w = welchAverages(125 * 1024, 125);
    expect(w.segments).toBe(1023);
    expect(Math.abs(w.effectiveAverages / (0.947 * w.segments) - 1)).toBeLessThan(0.01);
    const short = welchAverages(100, 125);
    expect(short.segments).toBe(1);
    expect(short.effectiveAverages).toBe(1);
  });
});
