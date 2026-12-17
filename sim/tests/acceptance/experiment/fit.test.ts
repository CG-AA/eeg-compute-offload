// FIT-* and CAL-exact (experiment plan section 6): fit-back and reference-point calibration on toy plants.
import { describe, expect, it } from "vitest";
import type { Csd, Plant } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { createRng } from "../../../src/foundation";
import { experiment } from "../../../src/experiment";
import { addNoise, bitsEqual, ct, linearToyClosedForm, linearToyPlant, randomHermitian, relErr } from "./helpers";

const TRUTH = [0.2, -0.1, 0.3];

describe("experiment fit", () => {
  it("FIT-linear: linear toy at fixed noise gives the closed-form MAP, covariance and log evidence", async () => {
    const p = linearToyPlant(7);
    const tgt = p.csdAt(TRUTH);
    p.reset();
    const res = await experiment.fit(p, tgt, { noise: 0.01 });
    const cf = linearToyClosedForm(p, tgt, 0.01);
    const K = 3;

    expect(res.knobs.length).toBe(K);
    for (let k = 0; k < K; k++) expect(Math.abs(res.knobs[k] - cf.map[k]), `knob ${k}`).toBeLessThanOrEqual(1e-6);

    expect(res.covariance.length).toBe(K * K);
    let d2 = 0;
    let n2 = 0;
    for (let i = 0; i < K; i++)
      for (let j = 0; j < K; j++) {
        d2 += (res.covariance[i * K + j] - cf.cov[i][j]) ** 2;
        n2 += cf.cov[i][j] ** 2;
      }
    expect(Math.sqrt(d2 / n2), "covariance relative error").toBeLessThanOrEqual(1e-6);

    expect(Math.abs(res.logEvidence - cf.logEvidence), `logEvidence ${res.logEvidence} vs ${cf.logEvidence}`).toBeLessThanOrEqual(1e-6);
    expect(res.evaluations).toBe(p.calls);
    expect(Array.from(p.getKnobs())).toEqual(Array.from(res.knobs));
    const atSolution = p.csdAt(res.knobs);
    expect(Math.abs(res.residual - relErr(atSolution.data, tgt.data))).toBeLessThanOrEqual(1e-9);
    expect(res.converged).toBe(true);
    expect(Array.from(res.trace[0].knobs)).toEqual([0, 0, 0]);
  });

  it("FIT-blind: the start is the prior means whatever the plant's knobs are; results are bit-identical", async () => {
    const p1 = linearToyPlant(7);
    const p2 = linearToyPlant(7);
    const tgt = p1.csdAt(TRUTH);
    p1.setKnobs(TRUTH);
    p2.setKnobs([1, 1, 1]);
    p1.reset();
    p2.reset();
    const r1 = await experiment.fit(p1, tgt);
    const r2 = await experiment.fit(p2, tgt);
    expect(Array.from(p1.evaluatedAt[0])).toEqual([0, 0, 0]);
    expect(Array.from(p2.evaluatedAt[0])).toEqual([0, 0, 0]);
    expect(bitsEqual(r1.knobs, r2.knobs)).toBe(true);

    const p3 = linearToyPlant(7);
    p3.reset();
    await experiment.fit(p3, tgt, { start: [0.5, 0, 0] });
    expect(Array.from(p3.evaluatedAt[0])).toEqual([0.5, 0, 0]);
  });

  it("FIT-fd-only: fit never calls transfer", async () => {
    const inner = linearToyPlant(7);
    const tgt = inner.csdAt(TRUTH);
    let transferCalls = 0;
    const wrapper: Plant = {
      name: "transfer-throws",
      knobs: inner.knobs,
      outputs: inner.outputs,
      getKnobs: () => inner.getKnobs(),
      setKnobs: (v) => inner.setKnobs(v),
      csd: (f) => inner.csd(f),
      transfer: () => {
        transferCalls += 1;
        throw new Error("fit must not call transfer");
      },
    };
    const res = await experiment.fit(wrapper, tgt);
    expect(res.knobs.length).toBe(3);
    expect(transferCalls).toBe(0);
  });

  it("FIT-bounds: a target outside the box ends on the bound; every evaluated point is inside the box", async () => {
    const p = linearToyPlant(7);
    const tgt = p.csdAt([3, 0, 0]);
    p.reset();
    const res = await experiment.fit(p, tgt, { noise: 1e-4 });
    expect(Math.abs(res.knobs[0] - 2)).toBeLessThanOrEqual(1e-9);
    expect(p.setCalls.length).toBeGreaterThan(0);
    for (const v of p.setCalls) for (const x of v) {
      expect(x).toBeGreaterThanOrEqual(-2);
      expect(x).toBeLessThanOrEqual(2);
    }
    for (const v of p.evaluatedAt) for (const x of v) {
      expect(x).toBeGreaterThanOrEqual(-2);
      expect(x).toBeLessThanOrEqual(2);
    }
    expect(Array.from(res.atBound)).toContain(0);
  });

  it("FIT-estimate: estimated noise level within 20% of 0.02; noise-free target reaches the floor and the truth", async () => {
    const size = { F: 42, M: 4, K: 3 };
    const p = linearToyPlant(7, size);
    expect(Array.from(p.freqs)).toEqual([...PAPER_FREQS_HZ]);
    const clean = p.csdAt(TRUTH);
    const noisy = addNoise(clean, 0.02, createRng(3));
    p.reset();
    const r1 = await experiment.fit(p, noisy, { noise: "estimate" });
    console.log(`FIT-estimate: noiseLevel ${r1.noiseLevel}`);
    expect(Math.abs(r1.noiseLevel - 0.02)).toBeLessThanOrEqual(0.2 * 0.02);

    const q = linearToyPlant(7, size);
    q.reset();
    const r2 = await experiment.fit(q, clean, { noise: "estimate" });
    for (let k = 0; k < 3; k++) expect(Math.abs(r2.knobs[k] - TRUTH[k]), `knob ${k}`).toBeLessThanOrEqual(1e-5);
    expect(r2.noiseLevel).toBeLessThanOrEqual(1e-4);
  });

  it("FIT-iteration: onIteration once per trace entry after the first; iterations count up; costs never increase", async () => {
    const p = linearToyPlant(7);
    const tgt = p.csdAt(TRUTH);
    p.reset();
    const seen: { iteration: number; knobs: Float64Array; cost: number }[] = [];
    const maxIterations = 10;
    const res = await experiment.fit(p, tgt, {
      noise: 0.01,
      maxIterations,
      onIteration: (it: { iteration: number; knobs: Float64Array; cost: number }) => {
        seen.push({ iteration: it.iteration, knobs: Float64Array.from(it.knobs), cost: it.cost });
      },
    });
    expect(res.trace.length).toBeGreaterThanOrEqual(1);
    expect(res.trace[0].iteration).toBe(0);
    expect(seen.length).toBe(res.trace.length - 1);
    for (let i = 0; i < seen.length; i++) {
      expect(seen[i].iteration).toBe(i + 1);
      expect(seen[i].cost).toBe(res.trace[i + 1].cost);
    }
    for (let i = 1; i < res.trace.length; i++) {
      expect(res.trace[i].iteration).toBe(res.trace[i - 1].iteration + 1);
      expect(res.trace[i].cost).toBeLessThanOrEqual(res.trace[i - 1].cost);
    }
    expect(res.iterations).toBeLessThanOrEqual(maxIterations);
  });

  it("CAL-exact: calibrated CSD equals the reference at the calibration point and inner + offset elsewhere", async () => {
    const inner = linearToyPlant(7);
    const offset = randomHermitian(createRng(99), 3, 2);
    const base = inner.csdAt([0, 0, 0]);
    const refData = ct([3, 2, 2]);
    for (let q = 0; q < refData.re.length; q++) {
      refData.re[q] = base.data.re[q] + 0.5 * offset.re[q];
      refData.im[q] = base.data.im[q] + 0.5 * offset.im[q];
    }
    const ref: Csd = { freqs: Float64Array.from(base.freqs), data: refData };
    const before = [0.1, -0.2, 0.05];
    inner.setKnobs(before);
    const cal = (await experiment.extras.calibrate(inner, ref)) as Plant & { correctionNorm: number };
    expect(Array.from(inner.getKnobs())).toEqual(before);
    expect(cal.correctionNorm).toBeGreaterThan(0);

    cal.setKnobs([0, 0, 0]);
    expect(relErr((await cal.csd(ref.freqs)).data, ref.data)).toBeLessThanOrEqual(1e-13);

    cal.setKnobs([0.3, 0, 0]);
    expect(Array.from(inner.getKnobs())).toEqual([0.3, 0, 0]);
    expect(Array.from(cal.getKnobs())).toEqual([0.3, 0, 0]);
    const moved = inner.csdAt([0.3, 0, 0]);
    const expected = ct([3, 2, 2]);
    for (let q = 0; q < expected.re.length; q++) {
      expected.re[q] = moved.data.re[q] + 0.5 * offset.re[q];
      expected.im[q] = moved.data.im[q] + 0.5 * offset.im[q];
    }
    expect(relErr((await cal.csd(ref.freqs)).data, expected)).toBeLessThanOrEqual(1e-13);

    // Frequencies the inner toy accepts but that differ from the reference's: the calibrated plant must throw.
    await expect((async () => cal.csd([4, 5]))()).rejects.toThrow();
    await expect((async () => cal.csd([4, 6, 5]))()).rejects.toThrow();
  });
});
