import { describe, expect, it } from "vitest";
import { det, inv, lu, luSolve, slogdet, solve } from "./lu";
import { matmul, rmat } from "./rmatrix";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

function randMat(next: () => number, r: number, c: number) {
  return rmat(r, c, Array.from({ length: r * c }, next));
}

function frob(x: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s);
}

describe("real LU", () => {
  it("residual of solve on random systems", () => {
    const next = lcg(5);
    for (const n of [1, 2, 7, 40, 120]) {
      const a = randMat(next, n, n);
      const b = randMat(next, n, 3);
      const x = solve(a, b);
      const ax = matmul(a, x).data;
      const r = ax.map((v, i) => v - b.data[i]);
      expect(frob(r)).toBeLessThanOrEqual(1e-13 * frob(a.data) * frob(x.data));
    }
  });

  it("pivoting: [[0, 1], [1, 0]] and a matrix that needs a row swap at step 2", () => {
    expect(Array.from(solve(rmat(2, 2, [0, 1, 1, 0]), Float64Array.of(3, 4)))).toEqual([4, 3]);
    const a = rmat(3, 3, [1, 1, 1, 1, 1, 2, 1, 2, 2]);
    const f = lu(a);
    expect(f.singular).toBe(false);
    const x = luSolve(f, Float64Array.of(3, 4, 5));
    expect(Array.from(x).map((v) => Math.round(v * 1e12) / 1e12)).toEqual([1, 1, 1]);
    expect(det(a)).toBeCloseTo(-1, 14);
  });

  it("singular matrix: flags, throws with the caller's name, det 0", () => {
    const s = rmat(2, 2, [1, 2, 2, 4]);
    const f = lu(s);
    expect(f.singular).toBe(true);
    expect(f.pivotRatio).toBe(0);
    expect(() => luSolve(f, Float64Array.of(1, 1))).toThrow(/^foundation\.luSolve: matrix is singular/);
    expect(() => solve(s, Float64Array.of(1, 1))).toThrow(/^foundation\.solve: matrix is singular/);
    expect(() => inv(s)).toThrow(/^foundation\.inv: matrix is singular/);
    expect(det(s)).toBe(0);
    expect(slogdet(s)).toEqual({ sign: 0, logabsdet: -Infinity });
  });

  it("inverse, det and slogdet agree", () => {
    const next = lcg(6);
    const a = randMat(next, 9, 9);
    const p = matmul(a, inv(a)).data;
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) expect(Math.abs(p[i * 9 + j] - (i === j ? 1 : 0))).toBeLessThan(1e-13);
    const d = det(a);
    const sl = slogdet(a);
    expect(sl.sign).toBe(Math.sign(d));
    expect(Math.abs(Math.exp(sl.logabsdet) - Math.abs(d)) / Math.abs(d)).toBeLessThan(1e-13);
  });

  it("diagonal systems are solved exactly", () => {
    const b0 = 64764752532480000;
    const x = solve(rmat(2, 2, [b0, 0, 0, b0]), rmat(2, 2, [b0, 0, 0, b0]));
    expect(Array.from(x.data)).toEqual([1, 0, 0, 1]);
  });

  it("bad input throws", () => {
    expect(() => lu(rmat(2, 3))).toThrow(/^foundation\.lu: /);
    expect(() => lu(rmat(1, 1, [NaN]))).toThrow(/^foundation\.lu: /);
    expect(() => solve(rmat(2, 2, [1, 0, 0, 1]), Float64Array.of(1))).toThrow(/^foundation\.solve: /);
  });
});
