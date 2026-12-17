import { describe, expect, it } from "vitest";
import { eigvals } from "./eig";
import { balance } from "./internal-balance";
import { rmat } from "./rmatrix";

describe("balance", () => {
  it("returns powers of two, is an exact similarity, and keeps eigenvalues", () => {
    // A = S T S^-1 with T upper triangular (eigenvalues -1, -2, -3, -4) and wild scales S.
    const n = 4;
    const t = [-1, 3, 5, 7, 0, -2, 11, 13, 0, 0, -3, 17, 0, 0, 0, -4];
    const s = [1, 1e4, 1e-3, 3e6];
    const a = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) a[i * n + j] = (s[i] * t[i * n + j]) / s[j];
    const b = Float64Array.from(a);
    const d = balance(b, n);
    for (const v of d) expect(Number.isInteger(Math.log2(v))).toBe(true);
    // Exactness: b[i][j] == a[i][j] * d[j] / d[i] bit for bit.
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) expect(b[i * n + j]).toBe((a[i * n + j] * d[j]) / d[i]);
    // Balancing reduces the norm.
    const norm = (x: Float64Array) => Math.sqrt(x.reduce((p, v) => p + v * v, 0));
    expect(norm(b)).toBeLessThan(norm(a) * 1e-2);
    const ev = eigvals(rmat(n, n, b));
    const want = [-1, -2, -3, -4];
    for (let i = 0; i < n; i++) {
      expect(Math.abs(ev.re[i] - want[i])).toBeLessThan(1e-12);
      expect(ev.im[i]).toBe(0);
    }
  });

  it("leaves a balanced or decoupled matrix alone", () => {
    const b = Float64Array.of(1, 2, 2, 1);
    expect(Array.from(balance(b, 2))).toEqual([1, 1]);
    expect(Array.from(b)).toEqual([1, 2, 2, 1]);
    const z = Float64Array.of(1, 0, 0, 5);
    expect(Array.from(balance(z, 2))).toEqual([1, 1]);
  });
});
