import { describe, expect, it } from "vitest";
import type { CTensor, Csd, KnobSpec, Plant, SpectralModel } from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { relativeError } from "../../foundation";
import { sampledDrivePlant } from "./surrogate";
import { FAKE_KNOBS, FAKE_LEADFIELD, FAKE_SPECTRA, makeFakeMachine } from "./testing/fakeMachine";
import { analyticCsd } from "./testing/expected";

const UNIT: SpectralModel = { innovation: () => 1, noiseCommon: () => 0, noiseSpecific: () => 0 };

/** A plant whose transfer is diag(exp(theta), exp(-theta)) at every frequency: the surrogate's CSD then shows W directly. */
function diagonalPlant(): Plant & { theta: number } {
  const knobs: KnobSpec[] = [{ id: "t", label: "t", priorMean: 0, priorVar: 1 / 16, min: -2, max: 2 }];
  const p = {
    name: "diag",
    knobs,
    outputs: 2,
    theta: 0,
    getKnobs: () => Float64Array.of(p.theta),
    setKnobs: (v: ArrayLike<number>) => {
      p.theta = v[0];
    },
    csd: async (): Promise<Csd> => {
      throw new Error("not used");
    },
    transfer(freqs: ArrayLike<number>): CTensor {
      const F = freqs.length;
      const re = new Float64Array(F * 4);
      for (let f = 0; f < F; f++) {
        re[f * 4] = Math.exp(p.theta);
        re[f * 4 + 3] = Math.exp(-p.theta);
      }
      return { shape: [F, 2, 2], re, im: new Float64Array(F * 4) };
    },
  };
  return p;
}

/** The fake machine as an analytic plant with the lead field applied: transfer [F, 2, 2]. */
function fakePlant(): Plant {
  const fm = makeFakeMachine();
  let knobs = Float64Array.of(0);
  const transfer = (freqs: ArrayLike<number>): CTensor => {
    const T = fm.transfer(freqs, knobs);
    const out = { shape: [...T.shape], re: new Float64Array(T.re.length), im: new Float64Array(T.im.length) };
    const [F, M, R] = T.shape;
    for (let f = 0; f < F; f++)
      for (let m = 0; m < M; m++)
        for (let r = 0; r < R; r++)
          for (let q = 0; q < M; q++) {
            out.re[f * M * R + m * R + r] += FAKE_LEADFIELD[m][q] * T.re[f * M * R + q * R + r];
            out.im[f * M * R + m * R + r] += FAKE_LEADFIELD[m][q] * T.im[f * M * R + q * R + r];
          }
    return out;
  };
  return {
    name: "fake",
    knobs: FAKE_KNOBS,
    outputs: 2,
    getKnobs: () => Float64Array.from(knobs),
    setKnobs: (v) => {
      knobs = Float64Array.from(v);
    },
    csd: async (freqs) => ({
      freqs: Float64Array.from(freqs),
      data: analyticCsd(fm.transfer(freqs, knobs), freqs, FAKE_SPECTRA, { leadfield: FAKE_LEADFIELD, modelNoise: true }),
    }),
    transfer,
  };
}

describe("surrogate rig (sampledDrivePlant)", () => {
  it("throws without a base transfer", () => {
    const base = diagonalPlant() as Plant;
    const { transfer: _t, ...rest } = base as Plant & { transfer?: unknown };
    expect(() => sampledDrivePlant(rest as Plant, UNIT, { averages: 4, seed: 1 })).toThrow(/no transfer/);
    expect(() => sampledDrivePlant(base, UNIT, { averages: 0, seed: 1 })).toThrow();
  });

  it("the mean of W over 200 seeds is the identity within 3 standard errors", async () => {
    const K = 4;
    const n = 200;
    const sums = new Float64Array(8);
    for (let seed = 0; seed < n; seed++) {
      const s = await sampledDrivePlant(diagonalPlant(), UNIT, { averages: K, seed }).csd([10]);
      for (let q = 0; q < 4; q++) {
        sums[2 * q] += s.data.re[q] / n;
        sums[2 * q + 1] += s.data.im[q] / n;
      }
    }
    // Diagonal: mean 1, variance 1/K; off-diagonal real and imaginary parts: mean 0, variance 1/(2K).
    const seDiag = Math.sqrt(1 / K / n);
    const seOff = Math.sqrt(1 / (2 * K) / n);
    expect(Math.abs(sums[0] - 1)).toBeLessThan(3 * seDiag);
    expect(Math.abs(sums[6] - 1)).toBeLessThan(3 * seDiag);
    expect(sums[1]).toBe(0);
    expect(sums[7]).toBe(0);
    for (const idx of [2, 3, 4, 5]) expect(Math.abs(sums[idx])).toBeLessThan(3 * seOff);
  });

  it("the drive is frozen: the same W at two knob settings; W depends on the seed and the position of the frequency", async () => {
    const base = diagonalPlant();
    const sur = sampledDrivePlant(base, UNIT, { averages: 16, seed: 3 });
    const W = (s: Csd, theta: number): number[] => {
      const d = [Math.exp(theta), Math.exp(-theta)];
      const out: number[] = [];
      for (let f = 0; f < s.freqs.length; f++)
        for (let i = 0; i < 2; i++)
          for (let j = 0; j < 2; j++) {
            const o = f * 4 + i * 2 + j;
            out.push(s.data.re[o] / (d[i] * d[j]), s.data.im[o] / (d[i] * d[j]));
          }
      return out;
    };
    sur.setKnobs([0]);
    const w0 = W(await sur.csd([5, 6, 7]), 0);
    sur.setKnobs([0.4]);
    expect(base.theta).toBe(0.4);
    expect(Array.from(sur.getKnobs())).toEqual([0.4]);
    const w1 = W(await sur.csd([5, 6, 7]), 0.4);
    w0.forEach((v, i) => expect(Math.abs(v - w1[i])).toBeLessThan(1e-12));
    // Position, not value: another grid of the same length gives the same W.
    sur.setKnobs([0]);
    const w2 = W(await sur.csd([20, 21, 22]), 0);
    w0.forEach((v, i) => expect(Math.abs(v - w2[i])).toBeLessThan(1e-12));
    const other = W(await sampledDrivePlant(diagonalPlant(), UNIT, { averages: 16, seed: 4 }).csd([5, 6, 7]), 0);
    expect(other).not.toEqual(w0);
  });

  it("relative error against the analytic CSD is within 20% of the prediction sqrt(sum (tr S)^2 / K) / |S|", async () => {
    const base = fakePlant();
    const freqs = PAPER_FREQS_HZ;
    const total = (await base.csd(freqs)).data;
    const neural = analyticCsd(makeFakeMachine().transfer(freqs, [0]), freqs, FAKE_SPECTRA, { leadfield: FAKE_LEADFIELD });
    const [F, M] = neural.shape;
    let tr2 = 0;
    for (let f = 0; f < F; f++) {
      let t = 0;
      for (let i = 0; i < M; i++) t += neural.re[f * M * M + i * M + i];
      tr2 += t * t;
    }
    let n2 = 0;
    for (let q = 0; q < total.re.length; q++) n2 += total.re[q] ** 2 + total.im[q] ** 2;
    for (const K of [64, 1024]) {
      const predicted = Math.sqrt(tr2 / K / n2);
      let s2 = 0;
      const seeds = 64;
      for (let seed = 1; seed <= seeds; seed++) {
        const sur = sampledDrivePlant(base, FAKE_SPECTRA, { averages: K, seed });
        s2 += relativeError((await sur.csd(freqs)).data, total) ** 2;
      }
      const rms = Math.sqrt(s2 / seeds);
      expect(Math.abs(rms / predicted - 1)).toBeLessThanOrEqual(0.2);
    }
  });

  it("keeps the base plant's knobs and outputs and has no transfer of its own", () => {
    const base = fakePlant();
    const sur = sampledDrivePlant(base, FAKE_SPECTRA, { averages: 8, seed: 1 });
    expect(sur.knobs).toBe(base.knobs);
    expect(sur.outputs).toBe(2);
    expect(sur.transfer).toBeUndefined();
    expect(sur.name).toContain("K=8");
  });
});
