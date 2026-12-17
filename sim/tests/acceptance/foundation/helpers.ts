// Shared helpers for the foundation acceptance tests (docs/plans/foundation.md, section 6).
// Rules (6.1): import only from the foundation index and the contracts; fixtures are read with
// readFileSync so that type-checking does not depend on generated files; random test data come
// from the local linear congruential generator below, never from the code under test.
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { CTensor } from "../../../src/contracts";
import { ctensor, rmat } from "../../../src/foundation";
import type { RMatrix } from "../../../src/foundation";

// ───────────────────────────── fixture schemas (plan 6.2) ─────────────────────────────

export type JMat = { rows: number; cols: number; data: number[] };
export type JC = { shape: number[]; re: number[]; im: number[] };
export type Meta = { generator: string; numpy: string; scipy: string; seed: number };

export interface LinalgFixture {
  meta: Meta;
  solve: { name: string; a: JMat; b: JMat; x: JMat; inv: JMat; det: number; sign: number; logabsdet: number; cond: number }[];
  csolve: { name: string; a: JC; b: JC; x: JC; inv: JC; det: { re: number; im: number }; cond: number }[];
  lstsq: { name: string; a: JMat; b: JMat; x: JMat; rank: number; s: number[] }[];
  resolvent: { name: string; a: JMat; b: JMat; c: JMat; freqs: number[]; t: JC }[];
}

export interface EigFixture {
  meta: Meta;
  general: { name: string; a: JMat; values: { re: number[]; im: number[] }; cond_v: number }[];
  symmetric: { name: string; a: JMat; values: number[] }[];
  generalized: { name: string; k: JMat; m: JMat; values: number[] }[];
}

export interface ExpmFixture {
  meta: Meta;
  expm: { name: string; a: JMat; e: JMat }[];
  c2d: { name: string; a: JMat; b: JMat; dt: number; ad: JMat; bd: JMat }[];
}

export interface FftFixture {
  meta: Meta;
  fft: { n: number; x: JC; X: JC }[];
  rfft: { n: number; x: number[]; X: JC }[];
  windows: { kind: string; n: number; periodic: boolean; w: number[] }[];
  fftfreq: { n: number; fs: number; f: number[] }[];
  rfftfreq: { n: number; fs: number; f: number[] }[];
}

export interface RngFixture {
  meta: Meta;
  streams: { seed: number; uniform: number[]; normal: number[]; fork3_uniform: number[]; fork3_fork1_normal: number[] }[];
}

export interface OptimizeFixture {
  meta: Meta;
  expfit: { t: number[]; y: number[]; x0: number[]; x: number[]; cost: number };
  rosenbrockBounded: { x0: number[]; lower: (number | null)[]; upper: (number | null)[]; x: number[]; cost: number };
  linear: { a: JMat; b: number[]; x: number[] };
}

export interface StatsFixture {
  meta: Meta;
  samples: {
    x: number[];
    mean: number;
    var0: number;
    var1: number | null;
    std1: number | null;
    rms: number;
    median: number;
    q: { p: number; value: number }[];
  }[];
  linfit: { x: number[]; y: number[]; slope: number; intercept: number; r2: number; slopeStdErr: number }[];
}

// Each loader reads its file on first use only, so a missing fixture fails only the tests that need it.
const cache = new Map<string, unknown>();
function load<T>(key: string, url: URL): T {
  if (!cache.has(key)) cache.set(key, JSON.parse(readFileSync(url, "utf8")));
  return cache.get(key) as T;
}
export const linalgFixture = (): LinalgFixture =>
  load("linalg", new URL("../../../fixtures/foundation/linalg.json", import.meta.url));
export const eigFixture = (): EigFixture => load("eig", new URL("../../../fixtures/foundation/eig.json", import.meta.url));
export const expmFixture = (): ExpmFixture => load("expm", new URL("../../../fixtures/foundation/expm.json", import.meta.url));
export const fftFixture = (): FftFixture => load("fft", new URL("../../../fixtures/foundation/fft.json", import.meta.url));
export const rngFixture = (): RngFixture => load("rng", new URL("../../../fixtures/foundation/rng.json", import.meta.url));
export const optimizeFixture = (): OptimizeFixture =>
  load("optimize", new URL("../../../fixtures/foundation/optimize.json", import.meta.url));
export const statsFixture = (): StatsFixture => load("stats", new URL("../../../fixtures/foundation/stats.json", import.meta.url));

/** Fixture real matrix -> RMatrix (6.1). */
export const fromJMat = (m: JMat): RMatrix => rmat(m.rows, m.cols, m.data);
/** Fixture complex array -> CTensor (6.1). */
export const fromJC = (c: JC): CTensor => ctensor(c.shape, c.re, c.im);

// ───────────────────────────── local random numbers (6.1) ─────────────────────────────

/** Local LCG: s = (imul(s, 1664525) + 1013904223) >>> 0; value = s / 2^32 - 0.5. */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

export function randArray(next: () => number, n: number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = next();
  return out;
}

export function randRMat(next: () => number, rows: number, cols: number): RMatrix {
  return rmat(rows, cols, randArray(next, rows * cols));
}

export function randCTensor(next: () => number, shape: readonly number[]): CTensor {
  const size = shape.reduce((p, s) => p * s, 1);
  return ctensor(shape, randArray(next, size), randArray(next, size));
}

// ───────────────────────────── error measures ─────────────────────────────

/** rel = |got - want|_F / |want|_F over the whole array (6.1). Lengths must agree. */
export function relArr(got: ArrayLike<number>, want: ArrayLike<number>): number {
  expect(got.length, "array length").toBe(want.length);
  let num = 0;
  let den = 0;
  for (let i = 0; i < want.length; i++) {
    const d = got[i] - want[i];
    num += d * d;
    den += want[i] * want[i];
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

/** rel for complex arrays given as split parts. */
export function relC(got: { re: ArrayLike<number>; im: ArrayLike<number> }, want: { re: ArrayLike<number>; im: ArrayLike<number> }): number {
  expect(got.re.length, "re length").toBe(want.re.length);
  expect(got.im.length, "im length").toBe(want.im.length);
  let num = 0;
  let den = 0;
  for (let i = 0; i < want.re.length; i++) {
    const dr = got.re[i] - want.re[i];
    const di = got.im[i] - want.im[i];
    num += dr * dr + di * di;
    den += want.re[i] * want.re[i] + want.im[i] * want.im[i];
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

/** rel between two real matrices, with a shape check. */
export function relMat(got: RMatrix, want: RMatrix): number {
  expect([got.rows, got.cols], "matrix shape").toEqual([want.rows, want.cols]);
  return relArr(got.data, want.data);
}

/** rel between two complex tensors, with a shape check. */
export function relTensor(got: CTensor, want: CTensor): number {
  expect([...got.shape], "tensor shape").toEqual([...want.shape]);
  return relC(got, want);
}

export function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length, "array length").toBe(b.length);
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

export function frob(a: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s);
}

// ───────────────────────────── local reference arithmetic ─────────────────────────────
// Independent of the code under test, so a wrong library routine cannot hide in the check.

/** Plain real product of row-major [m, k] and [k, n]. */
export function refMatmul(a: ArrayLike<number>, b: ArrayLike<number>, m: number, k: number, n: number): Float64Array {
  const c = new Float64Array(m * n);
  for (let i = 0; i < m; i++)
    for (let q = 0; q < k; q++) {
      const aiq = a[i * k + q];
      for (let j = 0; j < n; j++) c[i * n + j] += aiq * b[q * n + j];
    }
  return c;
}

export function refMat(a: RMatrix, b: RMatrix): RMatrix {
  expect(a.cols, "inner dimension").toBe(b.rows);
  return rmat(a.rows, b.cols, refMatmul(a.data, b.data, a.rows, a.cols, b.cols));
}

export function refTranspose(a: RMatrix): RMatrix {
  const out = new Float64Array(a.rows * a.cols);
  for (let i = 0; i < a.rows; i++) for (let j = 0; j < a.cols; j++) out[j * a.rows + i] = a.data[i * a.cols + j];
  return rmat(a.cols, a.rows, out);
}

export function refIdentity(n: number): Float64Array {
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) out[i * n + i] = 1;
  return out;
}

/** Plain complex product of split row-major [m, k] and [k, n] blocks. */
export function refCMatmul(
  are: ArrayLike<number>,
  aim: ArrayLike<number>,
  bre: ArrayLike<number>,
  bim: ArrayLike<number>,
  m: number,
  k: number,
  n: number,
): { re: Float64Array; im: Float64Array } {
  const re = new Float64Array(m * n);
  const im = new Float64Array(m * n);
  for (let i = 0; i < m; i++)
    for (let q = 0; q < k; q++) {
      const ar = are[i * k + q];
      const ai = aim[i * k + q];
      for (let j = 0; j < n; j++) {
        re[i * n + j] += ar * bre[q * n + j] - ai * bim[q * n + j];
        im[i * n + j] += ar * bim[q * n + j] + ai * bre[q * n + j];
      }
    }
  return { re, im };
}

/** Regex for the error-message convention of plan section 0: "foundation.<function>: ...". */
export const errorOf = (fn: string): RegExp => new RegExp(`^foundation\\.${fn}: `);

/** The paper's 42 integer bins 4..45 Hz, built locally. */
export const BINS_4_45: readonly number[] = Array.from({ length: 42 }, (_, i) => 4 + i);
