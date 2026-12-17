import { describe, expect, it } from "vitest";
import type { CTensor } from "../../contracts";
import {
  cadjoint,
  cget,
  cmatmul,
  cnorm,
  coffset,
  cset,
  csetSlice,
  cslice,
  ctensor,
  ctranspose,
  imagPart,
  realPart,
  relativeError,
  toComplex,
} from "./ctensor";
import { rmat } from "./rmatrix";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

function rand(next: () => number, shape: number[]): CTensor {
  const n = shape.reduce((p, s) => p * s, 1);
  return ctensor(shape, Array.from({ length: n }, next), Array.from({ length: n }, next));
}

/** Plain triple loop on one [m, k] x [k, n] block. */
function ref(a: CTensor, ao: number, b: CTensor, bo: number, m: number, k: number, n: number) {
  const re = new Float64Array(m * n);
  const im = new Float64Array(m * n);
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++)
      for (let q = 0; q < k; q++) {
        const ar = a.re[ao + i * k + q];
        const ai = a.im[ao + i * k + q];
        const br = b.re[bo + q * n + j];
        const bi = b.im[bo + q * n + j];
        re[i * n + j] += ar * br - ai * bi;
        im[i * n + j] += ar * bi + ai * br;
      }
  return { re, im };
}

describe("ctensor helpers", () => {
  it("cmatmul batching rule", () => {
    const next = lcg(1);
    const m = 3;
    const k = 4;
    const n = 2;
    const cases: [number[], number[], number[]][] = [
      [[m, k], [k, n], [m, n]],
      [[5, m, k], [5, k, n], [5, m, n]],
      [[m, k], [5, k, n], [5, m, n]],
      [[5, m, k], [k, n], [5, m, n]],
      [[2, 3, m, k], [2, 3, k, n], [2, 3, m, n]],
      [[m, k], [2, 3, k, n], [2, 3, m, n]],
    ];
    for (const [sa, sb, sc] of cases) {
      const a = rand(next, sa);
      const b = rand(next, sb);
      const c = cmatmul(a, b);
      expect([...c.shape]).toEqual(sc);
      const batch = sc.slice(0, -2).reduce((p, s) => p * s, 1);
      for (let f = 0; f < batch; f++) {
        const ao = sa.length === 2 ? 0 : f * m * k;
        const bo = sb.length === 2 ? 0 : f * k * n;
        const r = ref(a, ao, b, bo, m, k, n);
        for (let i = 0; i < m * n; i++) {
          expect(Math.abs(c.re[f * m * n + i] - r.re[i])).toBeLessThan(1e-15);
          expect(Math.abs(c.im[f * m * n + i] - r.im[i])).toBeLessThan(1e-15);
        }
      }
    }
  });

  it("cmatmul throw cases", () => {
    const next = lcg(2);
    expect(() => cmatmul(rand(next, [3, 4, 5]), rand(next, [2, 5, 2]))).toThrow(/^foundation\.cmatmul: /);
    expect(() => cmatmul(rand(next, [4, 5]), rand(next, [4, 2]))).toThrow(/^foundation\.cmatmul: /);
    expect(() => cmatmul(rand(next, [5]), rand(next, [5, 2]))).toThrow(/^foundation\.cmatmul: /);
    expect(() => cmatmul(rand(next, [2, 3, 4, 5]), rand(next, [3, 5, 2]))).toThrow(/^foundation\.cmatmul: /);
  });

  it("indexing, slices, transposes", () => {
    const t = ctensor([2, 3]);
    cset(t, [1, 2], 5, -1);
    expect(coffset(t, 1, 2)).toBe(5);
    expect(cget(t, 1, 2)).toEqual({ re: 5, im: -1 });
    expect(() => cget(t, 2, 0)).toThrow(/^foundation\.cget: /);
    expect(() => coffset(t, 0)).toThrow(/^foundation\.coffset: /);
    const s = cslice(t, 1);
    expect([...s.shape]).toEqual([3]);
    expect(Array.from(s.re)).toEqual([0, 0, 5]);
    csetSlice(t, 0, s);
    expect(Array.from(t.re)).toEqual([0, 0, 5, 0, 0, 5]);
    expect(() => cslice(t, 2)).toThrow(/^foundation\.cslice: /);
    const tr = ctranspose(t);
    expect([...tr.shape]).toEqual([3, 2]);
    expect(Array.from(tr.im)).toEqual([0, 0, 0, 0, -1, -1]);
    expect(Array.from(cadjoint(t).im).map((v) => v + 0)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(() => cadjoint(ctensor([3]))).toThrow(/^foundation\.cadjoint: /);
  });

  it("real bridges, norm and the error metric", () => {
    const m = rmat(2, 2, [1, 2, 3, 4]);
    const c = toComplex(m);
    expect(Array.from(realPart(c).data)).toEqual([1, 2, 3, 4]);
    expect(Array.from(imagPart(c).data)).toEqual([0, 0, 0, 0]);
    expect(() => realPart(ctensor([4]))).toThrow(/^foundation\.realPart: /);
    expect(cnorm(ctensor([2], [3, 0], [0, 4]))).toBe(5);
    const b = ctensor([2], [3, 0], [0, 4]);
    expect(relativeError(ctensor([2], [3, 0], [0, 3]), b)).toBeCloseTo(0.2, 15);
    expect(relativeError(ctensor([1]), ctensor([1]))).toBe(0);
    expect(relativeError(ctensor([1], [1]), ctensor([1]))).toBe(Infinity);
    expect(() => relativeError(ctensor([2]), ctensor([1, 2]))).toThrow(/^foundation\.relativeError: /);
  });
});
