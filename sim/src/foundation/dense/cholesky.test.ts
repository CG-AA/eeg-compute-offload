import { describe, expect, it } from "vitest";
import { cholesky, choleskySolve } from "./cholesky";
import { solve } from "./lu";
import { matmul, rmat, transpose } from "./rmatrix";

describe("cholesky", () => {
  it("factors a known SPD matrix and solves with it", () => {
    const a = rmat(3, 3, [4, 12, -16, 12, 37, -43, -16, -43, 98]);
    const l = cholesky(a);
    expect(Array.from(l.data)).toEqual([2, 0, 0, 6, 1, 0, -8, 5, 3]);
    expect(Array.from(matmul(l, transpose(l)).data)).toEqual(Array.from(a.data));
    const b = Float64Array.of(1, 2, 3);
    const x = choleskySolve(l, b);
    const y = solve(a, b);
    for (let i = 0; i < 3; i++) expect(Math.abs(x[i] - y[i])).toBeLessThan(1e-12 * Math.abs(y[i]) + 1e-15);
  });

  it("reads only the lower triangle", () => {
    const l1 = cholesky(rmat(2, 2, [4, 999, 2, 5]));
    const l2 = cholesky(rmat(2, 2, [4, 2, 2, 5]));
    expect(Array.from(l1.data)).toEqual(Array.from(l2.data));
  });

  it("throws on indefinite, NaN and non-square input", () => {
    expect(() => cholesky(rmat(2, 2, [1, 0, 0, -1]))).toThrow(/^foundation\.cholesky: matrix is not positive definite \(pivot 1\)/);
    expect(() => cholesky(rmat(1, 1, [NaN]))).toThrow(/^foundation\.cholesky: /);
    expect(() => cholesky(rmat(1, 2))).toThrow(/^foundation\.cholesky: /);
  });
});
