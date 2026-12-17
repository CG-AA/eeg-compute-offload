import { describe, expect, it } from "vitest";
import type { CTensor } from "../../contracts";
import { cdet, cinv, clu, cluSolve, csolve } from "./clu";
import { cmatmul, cnorm, csub, ctensor } from "./ctensor";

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

describe("complex LU", () => {
  it("residual of csolve on random systems", () => {
    const next = lcg(7);
    for (const n of [1, 2, 5, 33, 90]) {
      const a = rand(next, [n, n]);
      const b = rand(next, [n, 4]);
      const x = csolve(a, b);
      const r = csub(cmatmul(a, x), b);
      expect(cnorm(r)).toBeLessThanOrEqual(1e-13 * cnorm(a) * cnorm(x));
    }
  });

  it("csolve keeps a vector right-hand side's shape and agrees with clu + cluSolve", () => {
    const next = lcg(8);
    const a = rand(next, [6, 6]);
    const b = rand(next, [6]);
    const x = csolve(a, b);
    expect([...x.shape]).toEqual([6]);
    const y = cluSolve(clu(a), b);
    expect(Array.from(y.re)).toEqual(Array.from(x.re));
    expect(Array.from(y.im)).toEqual(Array.from(x.im));
  });

  it("pivoting needs |re| + |im|: a zero leading entry", () => {
    const a = ctensor([2, 2], [0, 1, 1, 0], [0, 0, 0, 0]);
    const x = csolve(a, ctensor([2], [3, 4], [1, 0]));
    expect(Array.from(x.re)).toEqual([4, 3]);
    expect(Array.from(x.im)).toEqual([0, 1]);
  });

  it("cinv and cdet on a known matrix", () => {
    // [[i, 1], [0, 2]]: det = 2i, inverse [[-i, i/2], [0, 1/2]].
    const a = ctensor([2, 2], [0, 1, 0, 2], [1, 0, 0, 0]);
    expect(cdet(a)).toEqual({ re: 0, im: 2 });
    const inv = cinv(a);
    const want = ctensor([2, 2], [0, 0, 0, 0.5], [-1, 0.5, 0, 0]);
    expect(cnorm(csub(inv, want))).toBeLessThan(1e-16);
  });

  it("batched csolve shapes, and the throw cases", () => {
    const next = lcg(9);
    const a = rand(next, [3, 4, 4]);
    expect([...csolve(a, rand(next, [4, 2])).shape]).toEqual([3, 4, 2]);
    expect([...csolve(a, rand(next, [3, 4, 1])).shape]).toEqual([3, 4, 1]);
    expect(() => csolve(a, rand(next, [4]))).toThrow(/^foundation\.csolve: /);
    expect(() => csolve(a, rand(next, [2, 4, 1]))).toThrow(/^foundation\.csolve: /);
    expect(() => csolve(rand(next, [3, 4]), rand(next, [3]))).toThrow(/^foundation\.csolve: /);
    expect(() => clu(ctensor([1, 1], [NaN]))).toThrow(/^foundation\.clu: /);
    const z = ctensor([2, 2]);
    expect(clu(z).singular).toBe(true);
    expect(() => cinv(ctensor([2, 2, 2]))).toThrow(/^foundation\.cinv: matrix 0 is singular/);
    expect(cdet(z)).toEqual({ re: 0, im: 0 });
  });
});
