import { describe, expect, it } from "vitest";
import { eigSym, eigSymGen } from "./eigsym";
import { diag, matmul, rmat, transpose } from "./rmatrix";

function chain(n: number, k: number) {
  const K = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    K[i * n + i] = 2 * k;
    if (i > 0) K[i * n + i - 1] = -k;
    if (i + 1 < n) K[i * n + i + 1] = -k;
  }
  return rmat(n, n, K);
}

describe("eigSym", () => {
  it("2 x 2 known case, ascending, sign rule", () => {
    const { values, vectors } = eigSym(rmat(2, 2, [2, 1, 1, 2]));
    expect(Math.abs(values[0] - 1)).toBeLessThan(1e-15);
    expect(Math.abs(values[1] - 3)).toBeLessThan(1e-15);
    const s = Math.SQRT1_2;
    // Column 0 is (1, -1)/sqrt2 up to sign: the first of the tied largest components is positive.
    expect(Math.abs(vectors.data[0] - s)).toBeLessThan(1e-15);
    expect(Math.abs(vectors.data[2] + s)).toBeLessThan(1e-15);
    expect(Math.abs(vectors.data[1] - s)).toBeLessThan(1e-15);
    expect(Math.abs(vectors.data[3] - s)).toBeLessThan(1e-15);
  });

  it("uses (a + a^T) / 2", () => {
    const a = eigSym(rmat(2, 2, [2, 0, 2, 2]));
    const b = eigSym(rmat(2, 2, [2, 1, 1, 2]));
    expect(Array.from(a.values)).toEqual(Array.from(b.values));
  });
});

describe("eigSymGen", () => {
  it("uniform spring chain equals (4k/m) sin^2(j pi / (2(n+1)))", () => {
    const n = 12;
    const k = 3000;
    const m = 0.02;
    const K = chain(n, k);
    const M = diag(new Array<number>(n).fill(m));
    const { values, vectors: X } = eigSymGen(K, M);
    for (let j = 1; j <= n; j++) {
      const want = ((4 * k) / m) * Math.sin((j * Math.PI) / (2 * (n + 1))) ** 2;
      expect(Math.abs(values[j - 1] - want) / want).toBeLessThan(1e-12);
    }
    const xtmx = matmul(matmul(transpose(X), M), X).data;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) expect(Math.abs(xtmx[i * n + j] - (i === j ? 1 : 0))).toBeLessThan(1e-12);
  });

  it("non-uniform masses spanning 1e4: X^T M X = I, K X = M X Lambda", () => {
    const n = 8;
    const K = chain(n, 1000);
    const md = Array.from({ length: n }, (_, i) => 10 ** (-2 + (4 * i) / (n - 1)));
    const M = diag(md);
    const { values, vectors: X } = eigSymGen(K, M);
    const kx = matmul(K, X).data;
    const mx = matmul(M, X).data;
    let r = 0;
    let s = 0;
    for (let i = 0; i < n * n; i++) {
      r += (kx[i] - mx[i] * values[i % n]) ** 2;
      s += kx[i] ** 2;
    }
    expect(Math.sqrt(r / s)).toBeLessThan(1e-12);
    const xtmx = matmul(matmul(transpose(X), M), X).data;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) expect(Math.abs(xtmx[i * n + j] - (i === j ? 1 : 0))).toBeLessThan(1e-12);
  });

  it("throws when m is not positive definite", () => {
    const K = chain(3, 1);
    expect(() => eigSymGen(K, diag([1, 1, 0]))).toThrow(/^foundation\.eigSymGen: m is not positive definite/);
    // Positive diagonal but indefinite.
    expect(() => eigSymGen(rmat(2, 2, [1, 0, 0, 1]), rmat(2, 2, [1, 2, 2, 1]))).toThrow(
      /^foundation\.eigSymGen: m is not positive definite/,
    );
  });
});
