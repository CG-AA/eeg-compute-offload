// F-02 real solve and F-03 inverse, determinant, Cholesky (plan 6.3), plus the real helpers of section 0.
import { describe, expect, it } from "vitest";
import {
  add,
  cholesky,
  choleskySolve,
  det,
  diag,
  dot,
  eye,
  inv,
  lu,
  luSolve,
  matmul,
  matvec,
  norm2,
  normFro,
  rmat,
  rmatFromRows,
  rmatToRows,
  scale,
  slogdet,
  solve,
  sub,
  transpose,
} from "../../../src/foundation";
import type { RMatrix } from "../../../src/foundation";
import {
  errorOf,
  frob,
  fromJMat,
  lcg,
  linalgFixture,
  maxAbsDiff,
  randArray,
  randRMat,
  refIdentity,
  refMat,
  refMatmul,
  refTranspose,
  relArr,
  relMat,
} from "./helpers";

/** An exactly singular 3 x 3 (row 1 = 2 * row 0); partial-pivoting LU meets an exact zero pivot. */
const SINGULAR3 = rmat(3, 3, [1, 2, 3, 2, 4, 6, 1, 0, 1]);

describe("F-02 real solve (protects M1, E-fit)", () => {
  it("solve and luSolve match every linalg.json solve case to 1e-12", () => {
    const fx = linalgFixture();
    expect(fx.solve.map((c) => c.name)).toEqual(["n1", "n2", "n5", "n20", "n60"]);
    for (const c of fx.solve) {
      const a = fromJMat(c.a);
      const b = fromJMat(c.b);
      const want = fromJMat(c.x);
      const x = solve(a, b);
      expect(relMat(x, want), `solve ${c.name}`).toBeLessThanOrEqual(1e-12);
      const x2 = luSolve(lu(a), b);
      expect(relMat(x2, want), `luSolve ${c.name}`).toBeLessThanOrEqual(1e-12);
    }
  });

  it("local random 100 x 100 with 5 right-hand sides: |AX - B|_F <= 1e-12 |A|_F |X|_F; inputs untouched", () => {
    const next = lcg(1);
    const a = randRMat(next, 100, 100);
    const b = randRMat(next, 100, 5);
    const aCopy = Float64Array.from(a.data);
    const bCopy = Float64Array.from(b.data);
    const x = solve(a, b);
    expect([x.rows, x.cols]).toEqual([100, 5]);
    const ax = refMatmul(a.data, x.data, 100, 100, 5);
    const res = frob(ax.map((v, i) => v - b.data[i]));
    expect(res).toBeLessThanOrEqual(1e-12 * frob(a.data) * frob(x.data));
    // Inputs are bit-identical after the call.
    expect(a.data).toEqual(aCopy);
    expect(b.data).toEqual(bCopy);
    expect([a.rows, a.cols, b.rows, b.cols]).toEqual([100, 100, 100, 5]);
  });

  it("vector overload returns a Float64Array equal to the one-column matrix result", () => {
    const next = lcg(2);
    const a = randRMat(next, 100, 100);
    const bv = randArray(next, 100);
    const bvCopy = Float64Array.from(bv);
    const xv = solve(a, bv);
    expect(xv).toBeInstanceOf(Float64Array);
    const xm = solve(a, rmat(100, 1, bv));
    expect([xm.rows, xm.cols]).toEqual([100, 1]);
    expect(Array.from(xv)).toEqual(Array.from(xm.data));
    expect(bv).toEqual(bvCopy);
    const xl = luSolve(lu(a), bv);
    expect(xl).toBeInstanceOf(Float64Array);
    expect(relArr(xl, xv)).toBeLessThanOrEqual(1e-14);
  });

  it("[[0,1],[1,0]] needs pivoting", () => {
    const x = solve(rmat(2, 2, [0, 1, 1, 0]), new Float64Array([1, 2]));
    expect(Array.from(x)).toEqual([2, 1]);
  });

  it("[[1e-20,1],[1,1]] is solved to 1e-14 against the exact solution for right-hand side [1, 2]", () => {
    // Exact: x1 = 1 / (1 - 1e-20), x2 = (1 - 2e-20) / (1 - 1e-20); both round to 1 in double precision.
    const want = [1 / (1 - 1e-20), (1 - 2e-20) / (1 - 1e-20)];
    const x = solve(rmat(2, 2, [1e-20, 1, 1, 1]), new Float64Array([1, 2]));
    expect(maxAbsDiff(x, want)).toBeLessThanOrEqual(1e-14);
  });

  it("a singular 3 x 3: solve and inv throw, det is 0, lu(...).singular is true", () => {
    const f = lu(SINGULAR3);
    expect(f.singular).toBe(true);
    expect(f.pivotRatio).toBe(0);
    expect(() => solve(SINGULAR3, new Float64Array([1, 2, 3]))).toThrow(errorOf("solve"));
    expect(() => solve(SINGULAR3, rmat(3, 2))).toThrow(errorOf("solve"));
    expect(() => inv(SINGULAR3)).toThrow(errorOf("inv"));
    expect(() => luSolve(f, new Float64Array([1, 2, 3]))).toThrow(errorOf("luSolve"));
    expect(det(SINGULAR3)).toBe(0);
    const sl = slogdet(SINGULAR3);
    expect(sl.sign).toBe(0);
    expect(sl.logabsdet).toBe(-Infinity);
  });

  it("lu of a regular matrix is not singular and has pivotRatio in (0, 1]", () => {
    const next = lcg(3);
    const f = lu(randRMat(next, 20, 20));
    expect(f.singular).toBe(false);
    expect(f.n).toBe(20);
    expect(f.pivotRatio).toBeGreaterThan(0);
    expect(f.pivotRatio).toBeLessThanOrEqual(1);
  });
});

describe("F-03 inverse, determinant, Cholesky (protects E6 Laplace terms)", () => {
  it("inv, det, slogdet against every solve fixture case", () => {
    for (const c of linalgFixture().solve) {
      const a = fromJMat(c.a);
      expect(relMat(inv(a), fromJMat(c.inv)), `inv ${c.name}`).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(det(a) - c.det) / Math.abs(c.det), `det ${c.name}`).toBeLessThanOrEqual(1e-11);
      const sl = slogdet(a);
      expect(sl.sign, `slogdet sign ${c.name}`).toBe(c.sign);
      expect(Math.abs(sl.logabsdet - c.logabsdet), `slogdet logabsdet ${c.name}`).toBeLessThanOrEqual(1e-10);
    }
  });

  it("n60 times 1e6: det may overflow, slogdet stays finite and exact to 1e-9", () => {
    const c = linalgFixture().solve.find((s) => s.name === "n60");
    expect(c).toBeDefined();
    if (!c) return;
    const a = scaleLocal(fromJMat(c.a), 1e6);
    const d = det(a);
    expect(Number.isNaN(d)).toBe(false);
    if (Number.isFinite(d)) expect(Math.sign(d)).toBe(c.sign);
    else expect(d).toBe(c.sign * Infinity);
    const sl = slogdet(a);
    expect(Number.isFinite(sl.logabsdet)).toBe(true);
    expect(sl.sign).toBe(c.sign);
    expect(Math.abs(sl.logabsdet - (c.logabsdet + 60 * Math.log(1e6)))).toBeLessThanOrEqual(1e-9);
  });

  it("cholesky of A^T A + I: L L^T to 1e-13, strict upper triangle exactly 0, choleskySolve against solve to 1e-12", () => {
    const cases: { name: string; a: RMatrix; b: RMatrix }[] = linalgFixture().solve.map((c) => ({
      name: c.name,
      a: fromJMat(c.a),
      b: fromJMat(c.b),
    }));
    const next = lcg(4);
    cases.push({ name: "local30", a: randRMat(next, 30, 30), b: randRMat(next, 30, 3) });
    for (const c of cases) {
      const n = c.a.rows;
      const ata = refMat(refTranspose(c.a), c.a);
      const id = refIdentity(n);
      const spd = rmat(n, n, ata.data.map((v, i) => v + id[i]));
      const spdCopy = Float64Array.from(spd.data);
      const l = cholesky(spd);
      expect([l.rows, l.cols]).toEqual([n, n]);
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) expect(l.data[i * n + j], `${c.name} upper (${i},${j})`).toBe(0);
      expect(relMat(refMat(l, refTranspose(l)), spd), `L L^T ${c.name}`).toBeLessThanOrEqual(1e-13);
      expect(relMat(choleskySolve(l, c.b), solve(spd, c.b)), `choleskySolve ${c.name}`).toBeLessThanOrEqual(1e-12);
      const bv = Float64Array.from({ length: n }, (_, i) => c.b.data[i * c.b.cols]);
      const xv = choleskySolve(l, bv);
      expect(xv).toBeInstanceOf(Float64Array);
      expect(relArr(xv, solve(spd, bv)), `choleskySolve vector ${c.name}`).toBeLessThanOrEqual(1e-12);
      expect(spd.data).toEqual(spdCopy);
    }
  });

  it("cholesky of diag(1, -1) throws", () => {
    expect(() => cholesky(rmat(2, 2, [1, 0, 0, -1]))).toThrow(errorOf("cholesky"));
  });
});

describe("section 0 real helpers", () => {
  const a = rmat(2, 3, [1, 2, 3, 4, 5, 6]);
  const b = rmat(3, 2, [7, 8, 9, 10, 11, 12]);

  it("rmat copies its data and validates the length", () => {
    const src = new Float64Array([1, 2, 3, 4]);
    const m = rmat(2, 2, src);
    src[0] = 99;
    expect(Array.from(m.data)).toEqual([1, 2, 3, 4]);
    expect(Array.from(rmat(2, 3).data)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(() => rmat(2, 2, [1, 2, 3])).toThrow(errorOf("rmat"));
  });

  it("rmatFromRows: ragged input throws, [] is 0 x 0", () => {
    expect(() => rmatFromRows([[1, 2], [3]])).toThrow(errorOf("rmatFromRows"));
    const e = rmatFromRows([]);
    expect([e.rows, e.cols, e.data.length]).toEqual([0, 0, 0]);
    expect(rmatToRows(rmatFromRows([[1, 2, 3], [4, 5, 6]]))).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it("eye, diag, transpose, matmul, matvec, add, sub, scale, dot, norm2, normFro", () => {
    expect(rmatToRows(eye(3))).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(rmatToRows(diag([2, -3]))).toEqual([
      [2, 0],
      [0, -3],
    ]);
    expect(rmatToRows(transpose(a))).toEqual([
      [1, 4],
      [2, 5],
      [3, 6],
    ]);
    expect(rmatToRows(matmul(a, b))).toEqual([
      [58, 64],
      [139, 154],
    ]);
    expect(() => matmul(a, a)).toThrow(errorOf("matmul"));
    const mv = matvec(a, [1, 0, -1]);
    expect(mv).toBeInstanceOf(Float64Array);
    expect(Array.from(mv)).toEqual([-2, -2]);
    expect(rmatToRows(add(a, a))).toEqual([
      [2, 4, 6],
      [8, 10, 12],
    ]);
    expect(rmatToRows(sub(a, scale(a, 2)))).toEqual([
      [-1, -2, -3],
      [-4, -5, -6],
    ]);
    expect(() => add(a, b)).toThrow(errorOf("add"));
    expect(dot([1, 2, 3], [4, 5, 6])).toBe(32);
    expect(norm2([3, 4])).toBe(5);
    expect(normFro(rmat(2, 2, [1, 1, 1, 1]))).toBe(2);
    // Pure: operands unchanged.
    expect(Array.from(a.data)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(Array.from(b.data)).toEqual([7, 8, 9, 10, 11, 12]);
  });
});

function scaleLocal(a: RMatrix, s: number): RMatrix {
  return rmat(a.rows, a.cols, a.data.map((v) => v * s));
}
