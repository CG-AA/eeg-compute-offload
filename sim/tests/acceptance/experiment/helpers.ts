// Shared helpers of the experiment acceptance tests (docs/plans/experiment.md section 6).
// Locked with the tests. Nothing here imports a deeper path than a category's index.ts.
import { expect } from "vitest";
import type { CTensor, Contraption, Csd, KnobSpec, Metric, Plant, Report } from "../../../src/contracts";
import { createRng, relativeError } from "../../../src/foundation";
import { target } from "../../../src/target";
import { machine } from "../../../src/machine";

/** The standing note of the experiment plan (its top, "Standing note"), verbatim. */
export const DISCLAIMER_TEXT =
  "Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.";

/** The 15 scenario ids of experiment plan section 4.9, in order. */
export const SCENARIO_IDS = [
  "forward-match",
  "spm-gap",
  "e1-record-convergence",
  "e2-fit-parity",
  "e3-planted-difference",
  "e4-negative-controls",
  "e5-coupling-off",
  "e6-identifiability",
  "isolation-sweep",
  "follower-bandwidth-sweep",
  "tolerance-monte-carlo",
  "record-length-sweep",
  "reduced-variant",
  "calibration",
  "rig-in-the-loop",
] as const;

/** Cost class of each scenario, from the heading of each scenario in plan section 4.9. */
export const SCENARIO_COST: Readonly<Record<(typeof SCENARIO_IDS)[number], "instant" | "seconds" | "minutes">> = {
  "forward-match": "seconds",
  "spm-gap": "instant",
  "e1-record-convergence": "minutes",
  "e2-fit-parity": "seconds",
  "e3-planted-difference": "minutes",
  "e4-negative-controls": "minutes",
  "e5-coupling-off": "minutes",
  "e6-identifiability": "seconds",
  "isolation-sweep": "seconds",
  "follower-bandwidth-sweep": "minutes",
  "tolerance-monte-carlo": "minutes",
  "record-length-sweep": "minutes",
  "reduced-variant": "seconds",
  calibration: "seconds",
  "rig-in-the-loop": "minutes",
};

export const PLANTED_KNOB_ID = "A2[3<-4]";

/** Slow suites run only when SIM_SLOW is set (addendum A2): use describe.skipIf(SKIP_SLOW). */
export const SKIP_SLOW = !process.env.SIM_SLOW;

// ───────────────────────────── error metric and machines ─────────────────────────────

/** The project's one error metric: foundation's relativeError, |a - b|_F / |b|_F. */
export function relErr(a: CTensor, b: CTensor): number {
  return relativeError(a, b) as number;
}

/** The idealised full machine for the default table (4 regions, H1, lag). */
export function ideal(): Contraption {
  return machine.compile(target.requiredDynamics(target.defaultTable()), { ...machine.defaultParams(), idealised: true });
}

/** The realistic default design for the default table. */
export function realistic(): Contraption {
  return machine.compile(target.requiredDynamics(target.defaultTable()), machine.defaultParams());
}

export function priorMeansOf(plant: Plant): Float64Array {
  return Float64Array.from(plant.knobs.map((k) => k.priorMean));
}

export function knobIndexOf(plant: Plant, id: string): number {
  const i = plant.knobs.findIndex((k) => k.id === id);
  if (i < 0) throw new Error(`knob '${id}' not found; knobs: ${plant.knobs.map((k) => k.id).join(", ")}`);
  return i;
}

// ───────────────────────────── small complex tensors ─────────────────────────────

export function ct(shape: readonly number[]): { shape: number[]; re: Float64Array; im: Float64Array } {
  const n = shape.reduce((a, b) => a * b, 1);
  return { shape: [...shape], re: new Float64Array(n), im: new Float64Array(n) };
}

/** Largest deviation from Hermitian symmetry of each [M, M] slice, relative to the slice's Frobenius norm. */
export function maxHermitianDefect(t: CTensor): number {
  const [F, M, M2] = t.shape;
  if (M !== M2) throw new Error("not square slices");
  let worst = 0;
  for (let f = 0; f < F; f++) {
    let norm2 = 0;
    for (let q = 0; q < M * M; q++) {
      const o = f * M * M + q;
      norm2 += t.re[o] ** 2 + t.im[o] ** 2;
    }
    const norm = Math.sqrt(norm2);
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        const a = f * M * M + i * M + j;
        const b = f * M * M + j * M + i;
        const d = Math.hypot(t.re[a] - t.re[b], t.im[a] + t.im[b]);
        worst = Math.max(worst, norm > 0 ? d / norm : d);
      }
    }
  }
  return worst;
}

/** The real vector of plan section 4.5, written here from its definition. */
export function hv(t: CTensor): Float64Array {
  const [F, M] = t.shape;
  const out = new Float64Array(F * M * M);
  let q = 0;
  for (let f = 0; f < F; f++) {
    const base = f * M * M;
    for (let i = 0; i < M; i++) out[q++] = t.re[base + i * M + i];
    for (let i = 0; i < M; i++) {
      for (let j = i + 1; j < M; j++) {
        out[q++] = Math.SQRT2 * t.re[base + i * M + j];
        out[q++] = Math.SQRT2 * t.im[base + i * M + j];
      }
    }
  }
  return out;
}

export function norm2(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return Math.sqrt(s);
}

/** Bit-for-bit equality of two Float64Arrays. */
export function bitsEqual(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  const ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return false;
  return true;
}

export interface NormalSource {
  normal(): number;
}

/** A random Hermitian [F, M, M] tensor: (X + X^H) / 2 with X complex standard normal (re, then im, per entry). */
export function randomHermitian(rng: NormalSource, F: number, M: number): CTensor {
  const n = F * M * M;
  const xr = new Float64Array(n);
  const xi = new Float64Array(n);
  for (let q = 0; q < n; q++) {
    xr[q] = rng.normal();
    xi[q] = rng.normal();
  }
  const t = ct([F, M, M]);
  for (let f = 0; f < F; f++) {
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        const a = f * M * M + i * M + j;
        const b = f * M * M + j * M + i;
        t.re[a] = (xr[a] + xr[b]) / 2;
        t.im[a] = (xi[a] - xi[b]) / 2;
      }
    }
  }
  return t;
}

/**
 * Adds a Hermitian perturbation whose hv is independent normal with sd sigma = level * |hv(csd)| / sqrt(F M^2):
 * each diagonal entry gets sigma * normal(); each entry above the diagonal gets sigma / sqrt(2) * (normal() + i normal())
 * and the entry below it the conjugate.
 */
export function addNoise(csd: Csd, level: number, rng: NormalSource): Csd {
  const [F, M] = csd.data.shape;
  const sigma = (level * norm2(hv(csd.data))) / Math.sqrt(F * M * M);
  const re = Float64Array.from(csd.data.re);
  const im = Float64Array.from(csd.data.im);
  for (let f = 0; f < F; f++) {
    const base = f * M * M;
    for (let i = 0; i < M; i++) re[base + i * M + i] += sigma * rng.normal();
    for (let i = 0; i < M; i++) {
      for (let j = i + 1; j < M; j++) {
        const dr = (sigma / Math.SQRT2) * rng.normal();
        const di = (sigma / Math.SQRT2) * rng.normal();
        re[base + i * M + j] += dr;
        im[base + i * M + j] += di;
        re[base + j * M + i] += dr;
        im[base + j * M + i] -= di;
      }
    }
  }
  return { freqs: Float64Array.from(csd.freqs), data: { shape: [...csd.data.shape], re, im } };
}

// ───────────────────────────── linear toy plant ─────────────────────────────

export interface ToySize {
  F: number;
  M: number;
  K: number;
}

export interface ToyPlant extends Plant {
  /** The toy's own grid: 4, 5, ..., 3 + F Hz. */
  readonly freqs: Float64Array;
  readonly S0: CTensor;
  readonly D: readonly CTensor[];
  /** Number of csd calls since the last reset(). */
  readonly calls: number;
  /** Knob vector at each csd call since the last reset(). */
  readonly evaluatedAt: readonly Float64Array[];
  /** Argument of each setKnobs call since the last reset(). */
  readonly setCalls: readonly Float64Array[];
  /** The CSD at the given knobs on the toy's whole grid; not counted, does not touch the knobs. */
  csdAt(theta: ArrayLike<number>): Csd;
  reset(): void;
}

/**
 * csd(theta) = S0 + sum_k theta_k D_k, with S0 and D_k drawn from createRng(seed): S0 first, then D_1 .. D_K, each a
 * random Hermitian tensor; S0 gets + 3 I. Knobs "k1".."kK", prior mean 0, prior variance 1/16, bounds +-2.
 * transfer is absent. Records every knob vector at which csd was called, counts csd calls; reset() clears both.
 */
export function linearToyPlant(seed: number, size: Partial<ToySize> = {}): ToyPlant {
  const rng: NormalSource = createRng(seed);
  const F = size.F ?? 3;
  const M = size.M ?? 2;
  const K = size.K ?? 3;
  const freqs = Float64Array.from({ length: F }, (_, i) => 4 + i);
  const S0 = randomHermitian(rng, F, M);
  for (let f = 0; f < F; f++) for (let i = 0; i < M; i++) S0.re[f * M * M + i * M + i] += 3;
  const D: CTensor[] = [];
  for (let k = 0; k < K; k++) D.push(randomHermitian(rng, F, M));
  const knobs: KnobSpec[] = Array.from({ length: K }, (_, k) => ({
    id: `k${k + 1}`,
    label: `toy knob ${k + 1}`,
    priorMean: 0,
    priorVar: 1 / 16,
    min: -2,
    max: 2,
  }));
  let current = new Float64Array(K);
  let calls = 0;
  let evaluatedAt: Float64Array[] = [];
  let setCalls: Float64Array[] = [];

  const csdAt = (theta: ArrayLike<number>): Csd => {
    if (theta.length !== K) throw new Error("toy: wrong knob count");
    const data = ct([F, M, M]);
    for (let q = 0; q < F * M * M; q++) {
      let r = S0.re[q];
      let i = S0.im[q];
      for (let k = 0; k < K; k++) {
        r += theta[k] * D[k].re[q];
        i += theta[k] * D[k].im[q];
      }
      data.re[q] = r;
      data.im[q] = i;
    }
    return { freqs: Float64Array.from(freqs), data };
  };

  return {
    name: "linear-toy",
    knobs,
    outputs: M,
    freqs,
    S0,
    D,
    get calls() {
      return calls;
    },
    get evaluatedAt() {
      return evaluatedAt;
    },
    get setCalls() {
      return setCalls;
    },
    getKnobs: () => Float64Array.from(current),
    setKnobs(values: ArrayLike<number>) {
      if (values.length !== K) throw new Error("toy: wrong knob count");
      setCalls.push(Float64Array.from(values));
      current = Float64Array.from(values);
    },
    async csd(fq: ArrayLike<number>): Promise<Csd> {
      const idx: number[] = [];
      for (let i = 0; i < fq.length; i++) {
        const j = freqs.findIndex((g) => Math.abs(g - fq[i]) <= 1e-9);
        if (j < 0) throw new Error(`toy: frequency ${fq[i]} is not on the toy grid`);
        idx.push(j);
      }
      calls += 1;
      evaluatedAt.push(Float64Array.from(current));
      const full = csdAt(current);
      const out = ct([idx.length, M, M]);
      idx.forEach((j, r) => {
        for (let q = 0; q < M * M; q++) {
          out.re[r * M * M + q] = full.data.re[j * M * M + q];
          out.im[r * M * M + q] = full.data.im[j * M * M + q];
        }
      });
      return { freqs: Float64Array.from(idx.map((j) => freqs[j])), data: out };
    },
    csdAt,
    reset() {
      calls = 0;
      evaluatedAt = [];
      setCalls = [];
    },
  };
}

// ───────────────────────────── small dense real linear algebra ─────────────────────────────

export type Mat = number[][];

export function zeros(r: number, c: number): Mat {
  return Array.from({ length: r }, () => new Array<number>(c).fill(0));
}

export function transpose(a: Mat): Mat {
  return a[0].map((_, j) => a.map((row) => row[j]));
}

export function matmul(a: Mat, b: Mat): Mat {
  const out = zeros(a.length, b[0].length);
  for (let i = 0; i < a.length; i++)
    for (let k = 0; k < b.length; k++) {
      const aik = a[i][k];
      for (let j = 0; j < b[0].length; j++) out[i][j] += aik * b[k][j];
    }
  return out;
}

export function matvec(a: Mat, v: ArrayLike<number>): number[] {
  return a.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
}

/** Inverse by Gauss-Jordan elimination with partial pivoting. */
export function inverse(a: Mat): Mat {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c];
    if (d === 0) throw new Error("singular");
    for (let j = 0; j < 2 * n; j++) m[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c];
      if (f !== 0) for (let j = 0; j < 2 * n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((row) => row.slice(n));
}

/** ln det of a symmetric positive definite matrix, by Cholesky. */
export function logdetSpd(a: Mat): number {
  const n = a.length;
  const l = zeros(n, n);
  let s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let v = a[i][j];
      for (let k = 0; k < j; k++) v -= l[i][k] * l[j][k];
      if (i === j) {
        if (v <= 0) throw new Error("not positive definite");
        l[i][i] = Math.sqrt(v);
        s += Math.log(l[i][i]);
      } else l[i][j] = v / l[j][j];
    }
  }
  return 2 * s;
}

/**
 * Closed-form answers for the linear toy (plan section 6, below the shared helpers):
 * A is [F M^2, K] with columns hv(D_k); y = hv(target); s0 = hv(S0); sigma = noise * |y| / sqrt(F M^2); P0 = 16 I.
 */
export function linearToyClosedForm(p: ToyPlant, targetCsd: Csd, noise: number) {
  const y = hv(targetCsd.data);
  const n = y.length;
  const K = p.D.length;
  const s0 = hv(p.S0);
  const cols = p.D.map((d) => hv(d));
  const A: Mat = Array.from({ length: n }, (_, i) => cols.map((c) => c[i]));
  const sigma = (noise * norm2(y)) / Math.sqrt(n);
  const P0 = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => (i === j ? 16 : 0)));
  const At = transpose(A);
  const H = matmul(At, A).map((row, i) => row.map((v, j) => v / sigma ** 2 + P0[i][j]));
  const cov = inverse(H);
  const r = Array.from(y, (v, i) => v - s0[i]);
  const g = matvec(At, r).map((v) => v / sigma ** 2);
  const map = matvec(cov, g);
  // ln N(y; s0, sigma^2 I + A P0^-1 A^T)
  const AV = A.map((row) => row.map((v) => v / 16));
  const S = matmul(AV, At).map((row, i) => row.map((v, j) => v + (i === j ? sigma ** 2 : 0)));
  const Sinv = inverse(S);
  const quad = r.reduce((s, ri, i) => s + ri * Sinv[i].reduce((t, v, j) => t + v * r[j], 0), 0);
  const logEvidence = -0.5 * (n * Math.log(2 * Math.PI) + logdetSpd(S) + quad);
  return { A, y, s0, sigma, map, cov, logEvidence };
}

// ───────────────────────────── reports ─────────────────────────────

/** The metric with this id, or a test failure naming the id. */
export function metric(report: Report, id: string): Metric {
  const m = report.metrics.find((x) => x.id === id);
  if (!m) throw new Error(`metric '${id}' missing in report '${report.scenario}'; present: ${report.metrics.map((x) => x.id).join(", ")}`);
  return m;
}

export function value(report: Report, id: string): number {
  return metric(report, id).value;
}

export function series(report: Report, id: string): Report["series"][number] {
  const s = report.series.find((x) => x.id === id);
  if (!s) throw new Error(`series '${id}' missing in report '${report.scenario}'; present: ${report.series.map((x) => x.id).join(", ")}`);
  return s;
}

/**
 * The judged metrics of a scenario are exactly `judged` (plan section 4.9, "J" rows), each with the plan's
 * threshold, and each passes.
 */
export function expectJudged(report: Report, judged: Record<string, readonly ["<=" | ">=", number]>): void {
  const withThreshold = report.metrics.filter((m) => m.threshold).map((m) => m.id).sort();
  expect(withThreshold, `judged metric ids of '${report.scenario}'`).toEqual(Object.keys(judged).sort());
  for (const [id, [op, limit]] of Object.entries(judged)) {
    const m = metric(report, id);
    expect(m.threshold, `threshold of ${id}`).toEqual({ op, value: limit });
    expect(m.pass, `${id} = ${m.value} (${op} ${limit})`).toBe(true);
  }
}

/**
 * LAB-shape (plan section 6), applied to every report a test obtains: for each metric with a threshold,
 * `pass` equals the comparison recomputed here; `report.pass` equals the AND (or null without thresholds);
 * `seconds >= 0`; `scenario` equals the id. Also, as the plan and addendum require of every report:
 * notes[0] is the disclaimer (plan 3.3), metric values are finite and ids unique (3.3), report-only metrics
 * carry no `pass` (contract), and every series has equal x and y lengths and fills plot, xLabel, yLabel,
 * yScale (addendum F9).
 */
export function checkShape(report: Report, id: string): void {
  expect(report.scenario).toBe(id);
  expect(Number.isFinite(report.seconds)).toBe(true);
  expect(report.seconds).toBeGreaterThanOrEqual(0);
  expect(report.notes[0]).toBe(DISCLAIMER_TEXT);
  expect(typeof report.title).toBe("string");
  const ids = report.metrics.map((m) => m.id);
  expect(new Set(ids).size, "metric ids unique").toBe(ids.length);
  let judged = false;
  let all = true;
  for (const m of report.metrics) {
    expect(Number.isFinite(m.value), `metric ${m.id} finite (value ${m.value})`).toBe(true);
    if (m.threshold) {
      judged = true;
      const ok = m.threshold.op === "<=" ? m.value <= m.threshold.value : m.value >= m.threshold.value;
      expect(m.pass, `pass of ${m.id}`).toBe(ok);
      all = all && ok;
    } else {
      expect(m.pass, `report-only metric ${m.id} has no pass`).toBeUndefined();
    }
  }
  expect(report.pass).toBe(judged ? all : null);
  const sids = report.series.map((s) => s.id);
  expect(new Set(sids).size, "series ids unique").toBe(sids.length);
  for (const s of report.series) {
    expect(s.x.length, `series ${s.id} lengths`).toBe(s.y.length);
    expect(typeof s.plot === "string" && s.plot.length > 0, `series ${s.id} has plot`).toBe(true);
    expect(typeof s.xLabel === "string" && s.xLabel.length > 0, `series ${s.id} has xLabel`).toBe(true);
    expect(typeof s.yLabel === "string" && s.yLabel.length > 0, `series ${s.id} has yLabel`).toBe(true);
    expect(["linear", "log"], `series ${s.id} yScale`).toContain(s.yScale);
  }
}
