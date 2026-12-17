// F-08 general eigenproblem, F-09 symmetric and generalised symmetric, F-10 SVD and least squares (plan 6.3).
import { describe, expect, it } from "vitest";
import {
  eig,
  eigSym,
  eigSymGen,
  eigvals,
  lstsq,
  pinv,
  rmat,
  singularValues,
  svd,
} from "../../../src/foundation";
import type { RMatrix } from "../../../src/foundation";
import {
  eigFixture,
  errorOf,
  frob,
  fromJMat,
  lcg,
  linalgFixture,
  maxAbsDiff,
  randRMat,
  refIdentity,
  refMat,
  refTranspose,
  relArr,
  relMat,
} from "./helpers";

/** Tolerance on eigenvalues against the fixture, relative to max(1, |lambda|) (F-08). */
const GENERAL_TOL: Record<string, number> = {
  rand6: 1e-10,
  rand12: 1e-10,
  rand40: 1e-10,
  rot2: 1e-14,
  companion5: 1e-9,
  dcm32: 1e-8,
  critical2: 1e-5,
};

/**
 * Sign rule of plan 3.2: the largest-modulus component (first one on ties) is real and positive.
 * Components whose modulus is within 1e-12 (relative) of the largest are treated as tied, because
 * rounding decides between them; one of the tied components must be real (|im| <= imTol) and positive.
 */
function signRuleHolds(re: ArrayLike<number>, im: ArrayLike<number>, imTol: number): boolean {
  let max = 0;
  for (let i = 0; i < re.length; i++) max = Math.max(max, Math.hypot(re[i], im[i]));
  for (let i = 0; i < re.length; i++) {
    if (Math.hypot(re[i], im[i]) >= max * (1 - 1e-12) && Math.abs(im[i]) <= imTol && re[i] > 0) return true;
  }
  return false;
}

function column(data: ArrayLike<number>, n: number, cols: number, j: number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = data[i * cols + j];
  return out;
}

describe("F-08 general eigenproblem (protects T2, M-modes)", () => {
  it("lists the seven general cases", () => {
    expect(eigFixture().general.map((c) => c.name)).toEqual(Object.keys(GENERAL_TOL));
  });

  it("residuals, normalisation, sign rule, order and values against the fixture", () => {
    for (const c of eigFixture().general) {
      const a = fromJMat(c.a);
      const aCopy = Float64Array.from(a.data);
      const n = a.rows;
      const e = eig(a);
      expect(a.data, `${c.name}: input unchanged`).toEqual(aCopy);
      expect([...e.values.shape], `${c.name} values shape`).toEqual([n]);
      expect([...e.vectors.shape], `${c.name} vectors shape`).toEqual([n, n]);
      const normA = frob(a.data);
      for (let j = 0; j < n; j++) {
        const lr = e.values.re[j];
        const li = e.values.im[j];
        const vr = column(e.vectors.re, n, n, j);
        const vi = column(e.vectors.im, n, n, j);
        const vnorm = Math.sqrt(frob(vr) ** 2 + frob(vi) ** 2);
        expect(Math.abs(vnorm - 1), `${c.name} |v_${j}| = 1`).toBeLessThanOrEqual(1e-13);
        let res = 0;
        for (let i = 0; i < n; i++) {
          let avr = 0;
          let avi = 0;
          for (let q = 0; q < n; q++) {
            avr += a.data[i * n + q] * vr[q];
            avi += a.data[i * n + q] * vi[q];
          }
          const rr = avr - (lr * vr[i] - li * vi[i]);
          const ri = avi - (lr * vi[i] + li * vr[i]);
          res += rr * rr + ri * ri;
        }
        expect(Math.sqrt(res), `${c.name} residual of pair ${j}`).toBeLessThanOrEqual(1e-12 * normA);
        expect(signRuleHolds(vr, vi, 1e-13), `${c.name} sign rule of vector ${j}`).toBe(true);
      }
      // Order: real parts non-increasing; conjugate pairs adjacent, positive imaginary part first.
      for (let j = 0; j + 1 < n; j++) expect(e.values.re[j + 1], `${c.name} order at ${j}`).toBeLessThanOrEqual(e.values.re[j]);
      for (let j = 0; j < n; j++) {
        const im = e.values.im[j];
        if (im > 0) {
          expect(j + 1, `${c.name} pair at ${j}`).toBeLessThan(n);
          expect(e.values.re[j + 1], `${c.name} conjugate re at ${j}`).toBe(e.values.re[j]);
          expect(e.values.im[j + 1], `${c.name} conjugate im at ${j}`).toBe(-im);
        } else if (im < 0) {
          expect(j, `${c.name} pair at ${j}`).toBeGreaterThan(0);
          expect(e.values.re[j - 1], `${c.name} conjugate re at ${j}`).toBe(e.values.re[j]);
          expect(e.values.im[j - 1], `${c.name} conjugate im at ${j}`).toBe(-im);
        }
      }
      // Values against the fixture as multisets (greedy nearest match), relative to max(1, |lambda|).
      const tol = GENERAL_TOL[c.name];
      const used = new Array<boolean>(n).fill(false);
      for (let w = 0; w < n; w++) {
        const wr = c.values.re[w];
        const wi = c.values.im[w];
        let best = -1;
        let bestD = Infinity;
        for (let j = 0; j < n; j++) {
          if (used[j]) continue;
          const d = Math.hypot(e.values.re[j] - wr, e.values.im[j] - wi);
          if (d < bestD) {
            bestD = d;
            best = j;
          }
        }
        used[best] = true;
        expect(bestD / Math.max(1, Math.hypot(wr, wi)), `${c.name} value ${wr} + ${wi}i`).toBeLessThanOrEqual(tol);
      }
      // eigvals equals eig(...).values exactly.
      const ev = eigvals(a);
      expect([...ev.shape]).toEqual([n]);
      expect(Array.from(ev.re), `${c.name} eigvals re`).toEqual(Array.from(e.values.re));
      expect(Array.from(ev.im), `${c.name} eigvals im`).toEqual(Array.from(e.values.im));
    }
  });

  it("dcm32: values.re[0] equals the fixture's largest real part to 1e-6 absolute", () => {
    const c = eigFixture().general.find((g) => g.name === "dcm32");
    expect(c).toBeDefined();
    if (!c) return;
    const want = Math.max(...c.values.re);
    expect(Math.abs(eig(fromJMat(c.a)).values.re[0] - want)).toBeLessThanOrEqual(1e-6);
  });

  it("rot2 = [[0,1],[-1,0]] gives +i then -i (local)", () => {
    const e = eig(rmat(2, 2, [0, 1, -1, 0]));
    expect(maxAbsDiff(e.values.re, [0, 0])).toBeLessThanOrEqual(1e-14);
    expect(maxAbsDiff(e.values.im, [1, -1])).toBeLessThanOrEqual(1e-14);
  });

  it("NaN input throws", () => {
    expect(() => eig(rmat(2, 2, [1, NaN, 0, 1]))).toThrow(errorOf("eig"));
    // eigvals is steps 1 to 3 and 6 of eig (plan 4.7), so it may report either name.
    expect(() => eigvals(rmat(2, 2, [1, 0, Infinity, 1]))).toThrow(/^foundation\.(eig|eigvals): /);
  });
});

/** Uniform fixed-fixed spring chain of F-09: K tridiagonal (2k, -k), M = m I. */
function chain(n: number, k: number, m: number): { K: RMatrix; M: RMatrix } {
  const K = new Float64Array(n * n);
  const M = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    K[i * n + i] = 2 * k;
    if (i > 0) K[i * n + i - 1] = -k;
    if (i + 1 < n) K[i * n + i + 1] = -k;
    M[i * n + i] = m;
  }
  return { K: rmat(n, n, K), M: rmat(n, n, M) };
}

function checkGeneralised(name: string, K: RMatrix, M: RMatrix, values: Float64Array, X: RMatrix): void {
  const n = K.rows;
  expect([X.rows, X.cols], `${name} X shape`).toEqual([n, n]);
  expect(values.length, `${name} values length`).toBe(n);
  for (let j = 0; j + 1 < n; j++) expect(values[j + 1], `${name} ascending at ${j}`).toBeGreaterThanOrEqual(values[j]);
  const xtmx = refMat(refMat(refTranspose(X), M), X);
  expect(maxAbsDiff(xtmx.data, refIdentity(n)), `${name} X^T M X = I`).toBeLessThanOrEqual(1e-10);
  const kx = refMat(K, X);
  const mx = refMat(M, X);
  const r = kx.data.map((v, idx) => v - mx.data[idx] * values[idx % n]);
  expect(frob(r), `${name} K X - M X Lambda`).toBeLessThanOrEqual(1e-10 * frob(kx.data));
  for (let j = 0; j < n; j++) {
    const col = column(X.data, n, n, j);
    expect(signRuleHolds(col, new Float64Array(n), 0), `${name} sign rule of column ${j}`).toBe(true);
  }
}

describe("F-09 symmetric eigenproblems (protects M-modes)", () => {
  it("eigSym on every symmetric fixture case", () => {
    const fx = eigFixture();
    expect(fx.symmetric.map((c) => c.name)).toEqual(["sym1", "sym2", "sym10", "sym60"]);
    for (const c of fx.symmetric) {
      const a = fromJMat(c.a);
      const n = a.rows;
      const normA = frob(a.data);
      const { values, vectors } = eigSym(a);
      expect(values.length).toBe(n);
      expect([vectors.rows, vectors.cols]).toEqual([n, n]);
      for (let j = 0; j + 1 < n; j++) expect(values[j + 1], `${c.name} ascending`).toBeGreaterThanOrEqual(values[j]);
      expect(maxAbsDiff(values, c.values), `${c.name} values`).toBeLessThanOrEqual(1e-12 * normA);
      const av = refMat(a, vectors);
      const r = av.data.map((v, idx) => v - vectors.data[idx] * values[idx % n]);
      expect(frob(r), `${c.name} A V - V Lambda`).toBeLessThanOrEqual(1e-12 * normA);
      const vtv = refMat(refTranspose(vectors), vectors);
      expect(maxAbsDiff(vtv.data, refIdentity(n)), `${c.name} V^T V = I`).toBeLessThanOrEqual(1e-12);
      for (let j = 0; j < n; j++) {
        const col = column(vectors.data, n, n, j);
        expect(signRuleHolds(col, new Float64Array(n), 0), `${c.name} sign rule of column ${j}`).toBe(true);
      }
    }
  });

  it("eigSymGen on the uniform chain equals (4k/m) sin^2(j pi / 22) to 1e-11 relative", () => {
    const k = 3000;
    const m = 0.02;
    const { K, M } = chain(10, k, m);
    const kCopy = Float64Array.from(K.data);
    const { values, vectors } = eigSymGen(K, M);
    expect(K.data).toEqual(kCopy);
    for (let j = 1; j <= 10; j++) {
      const want = ((4 * k) / m) * Math.sin((j * Math.PI) / 22) ** 2;
      expect(Math.abs(values[j - 1] - want) / want, `mode ${j}`).toBeLessThanOrEqual(1e-11);
    }
    checkGeneralised("chain", K, M, values, vectors);
  });

  it("eigSymGen on the generalized fixture cases", () => {
    const fx = eigFixture();
    expect(fx.generalized.map((c) => c.name)).toEqual(["spd30", "scaled20"]);
    const tol: Record<string, number> = { spd30: 1e-10, scaled20: 1e-7 };
    for (const c of fx.generalized) {
      const K = fromJMat(c.k);
      const M = fromJMat(c.m);
      const { values, vectors } = eigSymGen(K, M);
      for (let j = 0; j < values.length; j++)
        expect(Math.abs(values[j] - c.values[j]) / Math.abs(c.values[j]), `${c.name} value ${j}`).toBeLessThanOrEqual(tol[c.name]);
      checkGeneralised(c.name, K, M, values, vectors);
    }
  });

  it("eigSymGen with a singular mass matrix throws", () => {
    const { K } = chain(10, 3000, 0.02);
    const d = new Float64Array(100);
    for (let i = 0; i < 9; i++) d[i * 10 + i] = 1;
    expect(() => eigSymGen(K, rmat(10, 10, d))).toThrow(errorOf("eigSymGen"));
  });
});

function checkSvd(name: string, a: RMatrix): void {
  const m = a.rows;
  const n = a.cols;
  const k = Math.min(m, n);
  const { u, s, v } = svd(a);
  expect([u.rows, u.cols], `${name} u shape`).toEqual([m, k]);
  expect(s.length, `${name} s length`).toBe(k);
  expect([v.rows, v.cols], `${name} v shape`).toEqual([n, k]);
  for (let i = 0; i < k; i++) expect(s[i], `${name} s non-negative`).toBeGreaterThanOrEqual(0);
  for (let i = 0; i + 1 < k; i++) expect(s[i + 1], `${name} s non-increasing`).toBeLessThanOrEqual(s[i]);
  const us = rmat(
    m,
    k,
    u.data.map((x, idx) => x * s[idx % k]),
  );
  expect(relMat(refMat(us, refTranspose(v)), a), `${name} u diag(s) v^T`).toBeLessThanOrEqual(1e-12);
  expect(maxAbsDiff(refMat(refTranspose(u), u).data, refIdentity(k)), `${name} u^T u`).toBeLessThanOrEqual(1e-12);
  expect(maxAbsDiff(refMat(refTranspose(v), v).data, refIdentity(k)), `${name} v^T v`).toBeLessThanOrEqual(1e-12);
  expect(Array.from(singularValues(a)), `${name} singularValues`).toEqual(Array.from(s));
  const apa = refMat(refMat(a, pinv(a)), a);
  expect(relMat(apa, a), `${name} a pinv(a) a = a`).toBeLessThanOrEqual(1e-11);
}

describe("F-10 SVD, least squares (protects E6, AR fit)", () => {
  it("local 200 x 12, 3 x 5, 6 x 6", () => {
    const next = lcg(31);
    for (const [m, n] of [
      [200, 12],
      [3, 5],
      [6, 6],
    ]) {
      const a = randRMat(next, m, n);
      const aCopy = Float64Array.from(a.data);
      checkSvd(`${m}x${n}`, a);
      expect(a.data).toEqual(aCopy);
    }
  });

  it("lstsq against every fixture case to 1e-10; singular values to 1e-11 relative above 1e-10", () => {
    const fx = linalgFixture();
    expect(fx.lstsq.map((c) => c.name)).toEqual(["tall-20x4", "square-5", "wide-3x6", "rankdef-8x5"]);
    for (const c of fx.lstsq) {
      const a = fromJMat(c.a);
      const b = fromJMat(c.b);
      const x = lstsq(a, b);
      expect(relMat(x, fromJMat(c.x)), `lstsq ${c.name}`).toBeLessThanOrEqual(1e-10);
      // Vector overload agrees with the matrix overload's first column.
      const b0 = Float64Array.from({ length: b.rows }, (_, i) => b.data[i * b.cols]);
      const x0 = lstsq(a, b0);
      expect(x0).toBeInstanceOf(Float64Array);
      const want0 = Float64Array.from({ length: c.x.rows }, (_, i) => c.x.data[i * c.x.cols]);
      expect(relArr(x0, want0), `lstsq vector ${c.name}`).toBeLessThanOrEqual(1e-10);
      const s = singularValues(a);
      expect(s.length).toBe(c.s.length);
      for (let i = 0; i < c.s.length; i++) {
        if (c.s[i] <= 1e-10) continue;
        expect(Math.abs(s[i] - c.s[i]) / c.s[i], `${c.name} s[${i}]`).toBeLessThanOrEqual(1e-11);
      }
      const apa = refMat(refMat(a, pinv(a)), a);
      expect(relMat(apa, a), `${c.name} a pinv(a) a = a`).toBeLessThanOrEqual(1e-11);
    }
  });
});
