import { describe, expect, it } from "vitest";
import { matmul, rmat } from "./rmatrix";
import { lstsq, pinv, singularValues, svd } from "./svd";

describe("svd", () => {
  it("known singular values, thin shapes for tall and wide", () => {
    const a = rmat(3, 2, [3, 0, 0, 4, 0, 0]);
    const { u, s, v } = svd(a);
    expect([u.rows, u.cols, v.rows, v.cols]).toEqual([3, 2, 2, 2]);
    expect(Math.abs(s[0] - 4)).toBeLessThan(1e-15);
    expect(Math.abs(s[1] - 3)).toBeLessThan(1e-15);
    const w = svd(rmat(2, 3, [3, 0, 0, 0, 4, 0]));
    expect([w.u.rows, w.u.cols, w.v.rows, w.v.cols]).toEqual([2, 2, 3, 2]);
    expect(Array.from(singularValues(rmat(2, 3, [3, 0, 0, 0, 4, 0])))).toEqual(Array.from(w.s));
  });

  it("lstsq: exact for square, minimum norm for wide, rcond cut for rank deficient", () => {
    const x = lstsq(rmat(2, 2, [2, 0, 0, 4]), Float64Array.of(2, 2));
    expect(Math.abs(x[0] - 1)).toBeLessThan(1e-15);
    expect(Math.abs(x[1] - 0.5)).toBeLessThan(1e-15);
    // x1 + x2 = 2: minimum-norm solution (1, 1).
    const w = lstsq(rmat(1, 2, [1, 1]), Float64Array.of(2));
    expect(Math.abs(w[0] - 1)).toBeLessThan(1e-15);
    expect(Math.abs(w[1] - 1)).toBeLessThan(1e-15);
    // Rank one: columns equal.
    const r = lstsq(rmat(3, 2, [1, 1, 2, 2, 3, 3]), rmat(3, 1, [1, 2, 3]));
    expect(Math.abs(r.data[0] - 0.5)).toBeLessThan(1e-14);
    expect(Math.abs(r.data[1] - 0.5)).toBeLessThan(1e-14);
  });

  it("pinv of a rank-deficient matrix satisfies a pinv(a) a = a", () => {
    const a = rmat(3, 2, [1, 1, 2, 2, 3, 3]);
    const p = pinv(a);
    expect([p.rows, p.cols]).toEqual([2, 3]);
    const apa = matmul(matmul(a, p), a).data;
    for (let i = 0; i < 6; i++) expect(Math.abs(apa[i] - a.data[i])).toBeLessThan(1e-14);
  });

  it("bad input throws", () => {
    expect(() => svd(rmat(1, 1, [NaN]))).toThrow(/^foundation\.svd: /);
    expect(() => lstsq(rmat(2, 2, [1, 0, 0, 1]), Float64Array.of(1))).toThrow(/^foundation\.lstsq: /);
    expect(() => pinv(rmat(1, 1, [1]), -1)).toThrow(/^foundation\.pinv: /);
  });
});
