// VA11: the error metric and the derived spectra the page computes. docs/plans/viewer.md 3.4, 4.1, 4.2 and 6.1.
import { describe, expect, it } from "vitest";
import { coherence, entrySeries } from "../../../src/viewer/app/derive";
import { relFrobenius, stableKey, toCArr } from "../../../src/viewer/worker/numeric";
import type { CArr } from "../../../src/viewer/worker/protocol";

function carr(shape: number[], f: (k: number) => [number, number]): CArr {
  const n = shape.reduce((a, b) => a * b, 1);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < n; k++) [re[k], im[k]] = f(k);
  return { shape, re, im };
}

describe("VA11 relFrobenius", () => {
  const a = carr([3, 2, 2], (k) => [Math.sin(k + 1), Math.cos(3 * k)]);

  it("relFrobenius(a, a) is 0 and relFrobenius(1.1 a, a) is 0.1", () => {
    expect(relFrobenius(a, a)).toBe(0);
    const b = carr([3, 2, 2], (k) => [1.1 * a.re[k], 1.1 * a.im[k]]);
    expect(Math.abs(relFrobenius(b, a) - 0.1)).toBeLessThanOrEqual(1e-12);
  });

  it("shape mismatch throws", () => {
    expect(() => relFrobenius(a, carr([2, 3, 2], () => [1, 0]))).toThrow();
  });

  it("both zero gives 0; only b zero gives Infinity (4.1)", () => {
    const z = carr([3, 2, 2], () => [0, 0]);
    expect(relFrobenius(z, z)).toBe(0);
    expect(relFrobenius(a, z)).toBe(Infinity);
  });

  it("toCArr copies and stableKey writes Infinity as a string", () => {
    const t = { shape: [1, 1, 2] as readonly number[], re: Float64Array.of(1, 2), im: Float64Array.of(3, 4) };
    const c = toCArr(t);
    t.re[0] = 99;
    expect([...c.shape]).toEqual([1, 1, 2]);
    expect(Array.from(c.re)).toEqual([1, 2]);
    expect(Array.from(c.im)).toEqual([3, 4]);
    expect(JSON.parse(stableKey({ a: Infinity, b: 1 }))).toEqual({ a: "Infinity", b: 1 });
    expect(stableKey({ x: [1, 2] })).toBe(stableKey({ x: [1, 2] }));
    expect(stableKey({ x: [1, 2] })).not.toBe(stableKey({ x: [1, 3] }));
  });
});

describe("VA11 derived spectra", () => {
  it("rank-one CSD x x^H has coherence 1 for every pair", () => {
    const F = 4;
    const M = 3;
    const x = (f: number, i: number): [number, number] => [Math.cos(f + 2 * i) * (i + 1), Math.sin(3 * f - i) + 0.5];
    const csd = carr([F, M, M], (k) => {
      const f = Math.floor(k / (M * M));
      const i = Math.floor((k % (M * M)) / M);
      const j = k % M;
      const [ar, ai] = x(f, i);
      const [br, bi] = x(f, j);
      return [ar * br + ai * bi, ai * br - ar * bi]; // x_i conj(x_j)
    });
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        const coh = coherence(csd, i, j);
        expect(coh.length).toBe(F);
        for (let f = 0; f < F; f++) expect(Math.abs(coh[f] - 1), `coherence ${i},${j} at ${f}`).toBeLessThanOrEqual(1e-12);
      }
    }
  });

  it("diagonal CSD has coherence 0 off the diagonal", () => {
    const F = 3;
    const M = 3;
    const csd = carr([F, M, M], (k) => {
      const i = Math.floor((k % (M * M)) / M);
      const j = k % M;
      return i === j ? [1 + i + k * 0.01, 0] : [0, 0];
    });
    for (let i = 0; i < M; i++)
      for (let j = 0; j < M; j++) {
        if (i === j) continue;
        for (const v of Array.from(coherence(csd, i, j))) expect(v).toBe(0);
      }
  });

  it("entrySeries of 1 + i: magnitude sqrt 2, phase 45 degrees", () => {
    const e = entrySeries(carr([1, 1, 1], () => [1, 1]), 0, 0);
    expect(Math.abs(e.mag[0] - Math.SQRT2)).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(e.phaseDeg[0] - 45)).toBeLessThanOrEqual(1e-12);
  });
});
