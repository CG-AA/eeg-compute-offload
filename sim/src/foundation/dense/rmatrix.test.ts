import { describe, expect, it } from "vitest";
import { add, diag, dot, eye, matmul, matvec, norm2, normFro, rmat, rmatFromRows, rmatToRows, scale, sub, transpose } from "./rmatrix";

describe("rmatrix", () => {
  it("rmat copies and validates", () => {
    const src = [1, 2, 3, 4];
    const m = rmat(2, 2, src);
    src[0] = 9;
    expect(Array.from(m.data)).toEqual([1, 2, 3, 4]);
    expect(() => rmat(2, 2, [1])).toThrow(/^foundation\.rmat: /);
    expect(() => rmat(-1, 2)).toThrow(/^foundation\.rmat: /);
    expect(() => rmat(1.5, 2)).toThrow(/^foundation\.rmat: /);
  });

  it("rows round trip, ragged throws, empty is 0 x 0", () => {
    expect(rmatToRows(rmatFromRows([[1, 2], [3, 4]]))).toEqual([[1, 2], [3, 4]]);
    expect(() => rmatFromRows([[1], [2, 3]])).toThrow(/^foundation\.rmatFromRows: /);
    const e = rmatFromRows([]);
    expect([e.rows, e.cols]).toEqual([0, 0]);
  });

  it("products and element-wise operations", () => {
    const a = rmat(2, 3, [1, 2, 3, 4, 5, 6]);
    expect(rmatToRows(matmul(a, transpose(a)))).toEqual([[14, 32], [32, 77]]);
    expect(rmatToRows(matmul(eye(2), a))).toEqual(rmatToRows(a));
    expect(Array.from(matvec(a, [1, 1, 1]))).toEqual([6, 15]);
    expect(() => matvec(a, [1, 1])).toThrow(/^foundation\.matvec: /);
    expect(rmatToRows(add(a, scale(a, -1)))).toEqual([[0, 0, 0], [0, 0, 0]]);
    expect(rmatToRows(sub(a, a))).toEqual([[0, 0, 0], [0, 0, 0]]);
    expect(() => sub(a, transpose(a))).toThrow(/^foundation\.sub: /);
    expect(rmatToRows(diag([1, 2]))).toEqual([[1, 0], [0, 2]]);
    expect(dot([1, 2], [3, 4])).toBe(11);
    expect(() => dot([1], [1, 2])).toThrow(/^foundation\.dot: /);
    expect(norm2([3, 4])).toBe(5);
    expect(normFro(rmat(1, 2, [3, 4]))).toBe(5);
  });
});
