import { describe, expect, it } from "vitest";
import type { CTensor } from "../../contracts";
import { eig, eigvals } from "./eig";
import { rmat } from "./rmatrix";
import type { RMatrix } from "./types";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

/** max_j |A v_j - lambda_j v_j| / |A|_F. */
function worstResidual(a: RMatrix, values: CTensor, vectors: CTensor): number {
  const n = a.rows;
  const na = Math.sqrt(a.data.reduce((p, v) => p + v * v, 0));
  let worst = 0;
  for (let j = 0; j < n; j++) {
    let r = 0;
    for (let i = 0; i < n; i++) {
      let sr = 0;
      let si = 0;
      for (let q = 0; q < n; q++) {
        sr += a.data[i * n + q] * vectors.re[q * n + j];
        si += a.data[i * n + q] * vectors.im[q * n + j];
      }
      const lr = values.re[j];
      const li = values.im[j];
      const vr = vectors.re[i * n + j];
      const vi = vectors.im[i * n + j];
      sr -= lr * vr - li * vi;
      si -= lr * vi + li * vr;
      r += sr * sr + si * si;
    }
    worst = Math.max(worst, Math.sqrt(r) / na);
  }
  return worst;
}

describe("eig", () => {
  it("[[0, 1], [-1, 0]] gives +i then -i", () => {
    const e = eig(rmat(2, 2, [0, 1, -1, 0]));
    expect(Array.from(e.values.re)).toEqual([0, 0]);
    expect(Array.from(e.values.im)).toEqual([1, -1]);
    expect(worstResidual(rmat(2, 2, [0, 1, -1, 0]), e.values, e.vectors)).toBeLessThan(1e-15);
  });

  it("companion matrix with roots 1..5, in descending order", () => {
    // (x-1)(x-2)(x-3)(x-4)(x-5) = x^5 - 15x^4 + 85x^3 - 225x^2 + 274x - 120
    const a = rmat(5, 5, [15, -85, 225, -274, 120, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
    const e = eig(a);
    [5, 4, 3, 2, 1].forEach((v, i) => {
      expect(Math.abs(e.values.re[i] - v)).toBeLessThan(1e-10);
      expect(e.values.im[i]).toBe(0);
    });
    expect(worstResidual(a, e.values, e.vectors)).toBeLessThan(1e-14);
  });

  it("2 x 2 Jordan block: double value, nearly parallel vectors, no error", () => {
    const a = rmat(2, 2, [2, 1, 0, 2]);
    const e = eig(a);
    expect(Array.from(e.values.re)).toEqual([2, 2]);
    expect(Math.abs(e.vectors.re[0] - 1)).toBeLessThan(1e-15);
    expect(worstResidual(a, e.values, e.vectors)).toBeLessThan(1e-14);
  });

  it("random matrices: residual, unit norm, sign rule, order, pairs adjacent", () => {
    const next = lcg(17);
    for (const n of [3, 8, 25, 60]) {
      const a = rmat(n, n, Array.from({ length: n * n }, next));
      const { values, vectors } = eig(a);
      expect(worstResidual(a, values, vectors)).toBeLessThan(1e-13);
      for (let j = 0; j < n; j++) {
        let norm = 0;
        let best = -1;
        let at = 0;
        for (let i = 0; i < n; i++) {
          const m = Math.hypot(vectors.re[i * n + j], vectors.im[i * n + j]);
          norm += m * m;
          if (m > best) {
            best = m;
            at = i;
          }
        }
        expect(Math.abs(Math.sqrt(norm) - 1)).toBeLessThan(1e-14);
        expect(vectors.im[at * n + j]).toBe(0);
        expect(vectors.re[at * n + j]).toBeGreaterThan(0);
        if (j + 1 < n) expect(values.re[j + 1]).toBeLessThanOrEqual(values.re[j]);
        if (values.im[j] > 0) {
          expect(values.re[j + 1]).toBe(values.re[j]);
          expect(values.im[j + 1]).toBe(-values.im[j]);
          // The conjugate value has the conjugate vector.
          for (let i = 0; i < n; i++) {
            expect(vectors.re[i * n + j + 1]).toBeCloseTo(vectors.re[i * n + j], 13);
            expect(vectors.im[i * n + j + 1]).toBeCloseTo(-vectors.im[i * n + j], 13);
          }
        }
      }
      const ev = eigvals(a);
      expect(Array.from(ev.re)).toEqual(Array.from(values.re));
      expect(Array.from(ev.im)).toEqual(Array.from(values.im));
    }
  });

  it("badly scaled oscillator: balancing keeps it accurate", () => {
    const w = 2 * Math.PI * 2e4;
    const z = 0.01;
    const a = rmat(2, 2, [0, 1, -w * w, -2 * z * w]);
    const e = eig(a);
    expect(Math.abs(e.values.re[0] + z * w) / w).toBeLessThan(1e-14);
    expect(Math.abs(e.values.im[0] - w * Math.sqrt(1 - z * z)) / w).toBeLessThan(1e-14);
  });

  it("empty, 1 x 1, NaN", () => {
    expect([...eig(rmat(0, 0)).values.shape]).toEqual([0]);
    const one = eig(rmat(1, 1, [-3]));
    expect(Array.from(one.values.re)).toEqual([-3]);
    expect(Array.from(one.vectors.re)).toEqual([1]);
    expect(() => eig(rmat(2, 2, [1, NaN, 0, 1]))).toThrow(/^foundation\.eig: /);
    expect(() => eigvals(rmat(1, 1, [Infinity]))).toThrow(/^foundation\.eigvals: /);
  });
});
