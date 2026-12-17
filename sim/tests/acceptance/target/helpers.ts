// Shared helpers for the locked acceptance tests of review unit "target".
// Spec: docs/plans/target.md section 6, as amended by docs/plans/ADDENDUM.md.
// These helpers are independent of src/target: they read fixtures and do small complex algebra.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DcmTable } from "../../../src/contracts";

export const SIM_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const FIXTURES = join(SIM_ROOT, "fixtures", "target");
export const GOLDEN = join(FIXTURES, "golden");
export const MAT_DIR = join(FIXTURES, "mat");
export const SPM_DIR = join(FIXTURES, "spm");
export const ORACLE_DIR = join(SIM_ROOT, "oracle");

// ------------------------------------------------------------------ fixture types (plan 4.18)

/** Tensor encoding of the fixtures: row-major, `im` omitted for real tensors. */
export interface TensorJson {
  shape: number[];
  re: number[];
  im?: number[];
}

export interface CaseLink {
  target: number;
  source: number;
  rate0: number;
  delay: number;
  kind: "self" | "intrinsic" | "extrinsic";
  knob?: number;
}

export interface CasePopulation {
  id: string;
  region: number;
  kind: "ss" | "sp" | "ii" | "dp";
  tau: number;
}

export interface CaseModel {
  transfer: TensorJson;
  csd: TensorJson | { freqs: number[]; data: TensorJson };
  maxRealEig?: number;
  stateSpace?: { n: number; A: TensorJson; B: TensorJson; C: TensorJson };
  delayedJ?: TensorJson;
  delayedB?: TensorJson;
  rm?: { outerIterations: number; innerMax: number; converged: boolean };
}

export interface CaseFile {
  schemaVersion: number;
  id: string;
  description: string;
  seed?: number;
  table: DcmTable;
  knobIds: string[];
  knobValues: number[];
  freqs: number[];
  populations: CasePopulation[];
  links: CaseLink[];
  base: { n: number; J: TensorJson; B: TensorJson; C: TensorJson };
  models: { none: CaseModel; lag: CaseModel; pure: CaseModel; spm: CaseModel };
}

export interface ManifestCase {
  id: string;
  file: string;
  sha256: string;
  regions: number;
  modes: number;
  preset: "H1" | "chain" | "hub" | "full";
  random: boolean;
}

export interface Manifest {
  schemaVersion: number;
  oracleVersion: string;
  spmSource: { repo: string; commit: string };
  cases: ManifestCase[];
  spikeReproduction: { maxRealEigSpm: number; gapNoneVsSpm: number; gapSpmFirstOrderVsSpm: number; gapAllDelayedVsSpm: number };
  contractGaps: { lagVsSpm: number; pureVsSpm: number; lagVsPure: number; lagVsNone: number };
}

// ------------------------------------------------------------------ fixture reading

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

let manifestCache: Manifest | null | undefined;

/** The golden manifest, or null if the oracle has not written it yet. */
export function tryManifest(): Manifest | null {
  if (manifestCache === undefined) {
    const path = join(GOLDEN, "manifest.json");
    manifestCache = existsSync(path) ? readJson<Manifest>(path) : null;
  }
  return manifestCache;
}

/** The golden manifest; throws a clear error if the oracle has not written it yet. */
export function manifest(): Manifest {
  const m = tryManifest();
  if (!m) throw new Error(`missing fixture ${join(GOLDEN, "manifest.json")} (written by target-oracle)`);
  return m;
}

const caseCache = new Map<string, CaseFile>();

export function loadCase(entry: ManifestCase): CaseFile {
  let c = caseCache.get(entry.id);
  if (!c) {
    c = readJson<CaseFile>(join(GOLDEN, entry.file));
    caseCache.set(entry.id, c);
  }
  return c;
}

export function caseById(id: string): CaseFile {
  const entry = manifest().cases.find((e) => e.id === id);
  if (!entry) throw new Error(`case ${id} not listed in the golden manifest`);
  return loadCase(entry);
}

/** A case's table with the delay model set (the file's delayModel is a placeholder, plan 4.18). */
export function tableOf(c: CaseFile, delayModel: DcmTable["delayModel"]): DcmTable {
  return { ...(c.table as DcmTable), delayModel };
}

/** A fixture CSD may be stored as a bare tensor or as { freqs, data }. */
export function asTensor(x: TensorJson | { freqs: number[]; data: TensorJson }): TensorJson {
  return "data" in x ? x.data : x;
}

// ------------------------------------------------------------------ error metric

export interface ComplexLike {
  readonly re: ArrayLike<number>;
  readonly im?: ArrayLike<number>;
}

/** relErr(a, b) = sqrt(sum |a - b|^2) / sqrt(sum |b|^2) over all entries, complex (plan section 6). */
export function relErr(a: ComplexLike, b: ComplexLike): number {
  if (a.re.length !== b.re.length) throw new Error(`relErr: length ${a.re.length} vs ${b.re.length}`);
  let num = 0;
  let den = 0;
  for (let k = 0; k < b.re.length; k++) {
    const ai = a.im ? a.im[k] : 0;
    const bi = b.im ? b.im[k] : 0;
    const dr = a.re[k] - b.re[k];
    const di = ai - bi;
    num += dr * dr + di * di;
    den += b.re[k] * b.re[k] + bi * bi;
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

/** Frobenius norm of a complex array. */
export function frob(a: ComplexLike): number {
  let s = 0;
  for (let k = 0; k < a.re.length; k++) {
    const ai = a.im ? a.im[k] : 0;
    s += a.re[k] * a.re[k] + ai * ai;
  }
  return Math.sqrt(s);
}

export function allFinite(a: ComplexLike): boolean {
  for (let k = 0; k < a.re.length; k++) {
    if (!Number.isFinite(a.re[k])) return false;
    if (a.im && !Number.isFinite(a.im[k])) return false;
  }
  return true;
}

// ------------------------------------------------------------------ complex linear algebra (test-local)

/**
 * Solve A X = B for complex A (n x n) and B (n x m), row-major, by Gaussian elimination with
 * partial pivoting. Inputs are not modified.
 */
export function complexSolve(
  Are: Float64Array, Aim: Float64Array, n: number,
  Bre: Float64Array, Bim: Float64Array, m: number,
): { re: Float64Array; im: Float64Array } {
  const ar = Float64Array.from(Are);
  const ai = Float64Array.from(Aim);
  const xr = Float64Array.from(Bre);
  const xi = Float64Array.from(Bim);
  for (let k = 0; k < n; k++) {
    let piv = k;
    let best = -1;
    for (let i = k; i < n; i++) {
      const mag = Math.hypot(ar[i * n + k], ai[i * n + k]);
      if (mag > best) { best = mag; piv = i; }
    }
    if (best === 0) throw new Error("complexSolve: singular matrix");
    if (piv !== k) {
      for (let j = 0; j < n; j++) {
        swap(ar, k * n + j, piv * n + j);
        swap(ai, k * n + j, piv * n + j);
      }
      for (let j = 0; j < m; j++) {
        swap(xr, k * m + j, piv * m + j);
        swap(xi, k * m + j, piv * m + j);
      }
    }
    const pr = ar[k * n + k];
    const pi = ai[k * n + k];
    const pd = pr * pr + pi * pi;
    for (let i = k + 1; i < n; i++) {
      const er = ar[i * n + k];
      const ei = ai[i * n + k];
      if (er === 0 && ei === 0) continue;
      // f = e / p
      const fr = (er * pr + ei * pi) / pd;
      const fi = (ei * pr - er * pi) / pd;
      for (let j = k; j < n; j++) {
        const ur = ar[k * n + j];
        const ui = ai[k * n + j];
        ar[i * n + j] -= fr * ur - fi * ui;
        ai[i * n + j] -= fr * ui + fi * ur;
      }
      for (let j = 0; j < m; j++) {
        const ur = xr[k * m + j];
        const ui = xi[k * m + j];
        xr[i * m + j] -= fr * ur - fi * ui;
        xi[i * m + j] -= fr * ui + fi * ur;
      }
    }
  }
  for (let k = n - 1; k >= 0; k--) {
    const pr = ar[k * n + k];
    const pi = ai[k * n + k];
    const pd = pr * pr + pi * pi;
    for (let j = 0; j < m; j++) {
      let sr = xr[k * m + j];
      let si = xi[k * m + j];
      for (let l = k + 1; l < n; l++) {
        const ur = ar[k * n + l];
        const ui = ai[k * n + l];
        const vr = xr[l * m + j];
        const vi = xi[l * m + j];
        sr -= ur * vr - ui * vi;
        si -= ur * vi + ui * vr;
      }
      xr[k * m + j] = (sr * pr + si * pi) / pd;
      xi[k * m + j] = (si * pr - sr * pi) / pd;
    }
  }
  return { re: xr, im: xi };
}

function swap(a: Float64Array, i: number, j: number): void {
  const t = a[i];
  a[i] = a[j];
  a[j] = t;
}

/**
 * Transfer C (sI - A)^-1 B of a real state space over frequencies [Hz], s = i 2 pi f.
 * Returns a row-major [F, outputs, inputs] complex tensor.
 */
export function stateSpaceTransfer(
  ss: { n: number; inputs: number; outputs: number; A: ArrayLike<number>; B: ArrayLike<number>; C: ArrayLike<number> },
  freqs: ArrayLike<number>,
): { shape: number[]; re: Float64Array; im: Float64Array } {
  const { n, inputs: U, outputs: M } = ss;
  const F = freqs.length;
  const re = new Float64Array(F * M * U);
  const im = new Float64Array(F * M * U);
  for (let f = 0; f < F; f++) {
    const w = 2 * Math.PI * freqs[f];
    const Mr = new Float64Array(n * n);
    const Mi = new Float64Array(n * n);
    for (let k = 0; k < n * n; k++) Mr[k] = -ss.A[k];
    for (let k = 0; k < n; k++) Mi[k * n + k] = w;
    const X = complexSolve(Mr, Mi, n, Float64Array.from(ss.B), new Float64Array(n * U), U);
    for (let m = 0; m < M; m++) {
      for (let u = 0; u < U; u++) {
        let sr = 0;
        let si = 0;
        for (let k = 0; k < n; k++) {
          const c = ss.C[m * n + k];
          sr += c * X.re[k * U + u];
          si += c * X.im[k * U + u];
        }
        re[(f * M + m) * U + u] = sr;
        im[(f * M + m) * U + u] = si;
      }
    }
  }
  return { shape: [F, M, U], re, im };
}

/**
 * Signal part of the CSD, T diag(Gu) T^H, from a transfer [F, M, U] and an innovation function.
 * Returns a row-major [F, M, M] complex tensor.
 */
export function signalCsd(
  T: { shape: readonly number[]; re: ArrayLike<number>; im: ArrayLike<number> },
  freqs: ArrayLike<number>,
  innovation: (freqHz: number, region: number) => number,
): { shape: number[]; re: Float64Array; im: Float64Array } {
  const [F, M, U] = T.shape;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  for (let f = 0; f < F; f++) {
    const gu = Array.from({ length: U }, (_, r) => innovation(freqs[f], r));
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < U; r++) {
          const ar = T.re[(f * M + i) * U + r];
          const ai = T.im[(f * M + i) * U + r];
          const br = T.re[(f * M + j) * U + r];
          const bi = T.im[(f * M + j) * U + r];
          // a * gu * conj(b)
          sr += gu[r] * (ar * br + ai * bi);
          si += gu[r] * (ai * br - ar * bi);
        }
        re[(f * M + i) * M + j] = sr;
        im[(f * M + i) * M + j] = si;
      }
    }
  }
  return { shape: [F, M, M], re, im };
}

// ------------------------------------------------------------------ misc

export function eye(n: number, scale = 1): number[][] {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? scale : 0)));
}

/** Runs fn and returns what it threw, or undefined if it did not throw. */
export function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

/** Awaits fn and returns what it rejected with, or undefined if it resolved. */
export async function rejected(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

export interface CodedError {
  name?: unknown;
  code?: unknown;
  message?: unknown;
}

/** Deterministic uniform generator (mulberry32) for test-local data. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const k = Math.floor(s.length / 2);
  return s.length % 2 ? s[k] : 0.5 * (s[k - 1] + s[k]);
}
