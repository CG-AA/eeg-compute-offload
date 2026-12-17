// EST-* (experiment plan section 6): spectrum estimators, scale of units.ts rule 6 and the index convention of tensor.ts.
import { describe, expect, it } from "vitest";
import type { CTensor, Csd } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { createRng } from "../../../src/foundation";
import { experiment } from "../../../src/experiment";
import { ct, maxHermitianDefect, relErr } from "./helpers";

const FS = 125;
const WHITE_VAR = 4;
const WHITE_LEVEL = WHITE_VAR / FS; // s^2 / fs, two-sided per Hz

/** Two independent white channels, variance 4, 200 000 samples, from createRng(1) (channel 0 first). */
function whiteChannels(): Float64Array[] {
  const rng = createRng(1);
  const a = new Float64Array(200_000);
  const b = new Float64Array(200_000);
  for (let i = 0; i < a.length; i++) a[i] = 2 * rng.normal();
  for (let i = 0; i < b.length; i++) b[i] = 2 * rng.normal();
  return [a, b];
}

/** Mean over bins of the real part of auto-spectrum i. */
function meanAuto(csd: Csd, i: number): number {
  const [F, M] = csd.data.shape;
  let s = 0;
  for (let f = 0; f < F; f++) s += csd.data.re[f * M * M + i * M + i];
  return s / F;
}

// VAR(2) of EST-var2: x_t = B1 x_{t-1} + B2 x_{t-2} + e_t, Cov(e) = SIGMA.
const B1 = [
  [0.5, 0.2],
  [-0.1, 0.4],
];
const B2 = [
  [-0.3, 0],
  [0.1, -0.2],
];
const SIGMA = [
  [1, 0.3],
  [0.3, 2],
];

/** Closed form S(f) = A^-1 Sigma A^-H / fs with A(f) = I - B1 z - B2 z^2, z = exp(-i 2 pi f / fs). One [2, 2] tensor. */
function var2Spectrum(f: number): CTensor {
  const w = (2 * Math.PI * f) / FS;
  const z1r = Math.cos(w);
  const z1i = -Math.sin(w);
  const z2r = Math.cos(2 * w);
  const z2i = -Math.sin(2 * w);
  // A entries as complex numbers
  const Ar: number[][] = [
    [0, 0],
    [0, 0],
  ];
  const Ai: number[][] = [
    [0, 0],
    [0, 0],
  ];
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      Ar[i][j] = (i === j ? 1 : 0) - B1[i][j] * z1r - B2[i][j] * z2r;
      Ai[i][j] = -B1[i][j] * z1i - B2[i][j] * z2i;
    }
  // inverse of a 2x2 complex matrix
  const detR = Ar[0][0] * Ar[1][1] - Ai[0][0] * Ai[1][1] - (Ar[0][1] * Ar[1][0] - Ai[0][1] * Ai[1][0]);
  const detI = Ar[0][0] * Ai[1][1] + Ai[0][0] * Ar[1][1] - (Ar[0][1] * Ai[1][0] + Ai[0][1] * Ar[1][0]);
  const dd = detR * detR + detI * detI;
  const div = (re: number, im: number): [number, number] => [(re * detR + im * detI) / dd, (im * detR - re * detI) / dd];
  // inv([[a, b], [c, d]]) = [[d, -b], [-c, a]] / det
  const h00 = div(Ar[1][1], Ai[1][1]);
  const h01 = div(-Ar[0][1], -Ai[0][1]);
  const h10 = div(-Ar[1][0], -Ai[1][0]);
  const h11 = div(Ar[0][0], Ai[0][0]);
  const Hr = [
    [h00[0], h01[0]],
    [h10[0], h11[0]],
  ];
  const Hi = [
    [h00[1], h01[1]],
    [h10[1], h11[1]],
  ];
  // S = H Sigma H^H / fs
  const out = ct([2, 2]);
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      let sr = 0;
      let si = 0;
      for (let a = 0; a < 2; a++)
        for (let b = 0; b < 2; b++) {
          // H[i][a] * SIGMA[a][b] * conj(H[j][b])
          const pr = Hr[i][a] * Hr[j][b] + Hi[i][a] * Hi[j][b];
          const pi = Hi[i][a] * Hr[j][b] - Hr[i][a] * Hi[j][b];
          sr += SIGMA[a][b] * pr;
          si += SIGMA[a][b] * pi;
        }
      out.re[i * 2 + j] = sr / FS;
      out.im[i * 2 + j] = si / FS;
    }
  return out;
}

function var2Closed(freqs: readonly number[]): CTensor {
  const out = ct([freqs.length, 2, 2]);
  freqs.forEach((f, k) => {
    const s = var2Spectrum(f);
    out.re.set(s.re, k * 4);
    out.im.set(s.im, k * 4);
  });
  return out;
}

function var2Data(): Float64Array[] {
  const rng = createRng(4);
  const N = 100_000;
  const burn = 1000;
  const l11 = 1;
  const l21 = 0.3;
  const l22 = Math.sqrt(2 - 0.09);
  const x0 = new Float64Array(N + burn);
  const x1 = new Float64Array(N + burn);
  for (let t = 0; t < N + burn; t++) {
    const z0 = rng.normal();
    const z1 = rng.normal();
    const e0 = l11 * z0;
    const e1 = l21 * z0 + l22 * z1;
    const a0 = t >= 1 ? x0[t - 1] : 0;
    const a1 = t >= 1 ? x1[t - 1] : 0;
    const b0 = t >= 2 ? x0[t - 2] : 0;
    const b1 = t >= 2 ? x1[t - 2] : 0;
    x0[t] = B1[0][0] * a0 + B1[0][1] * a1 + B2[0][0] * b0 + B2[0][1] * b1 + e0;
    x1[t] = B1[1][0] * a0 + B1[1][1] * a1 + B2[1][0] * b0 + B2[1][1] * b1 + e1;
  }
  return [x0.slice(burn), x1.slice(burn)];
}

describe("experiment estimators", () => {
  it("EST-white-welch: white noise of variance 4 gives 4 / fs per Hz; Hermitian; freqs echoed", () => {
    const sig = whiteChannels();
    const csd = experiment.estimateCsd(sig, FS, PAPER_FREQS_HZ, { estimator: "welch", marOrder: 8 }) as Csd;
    expect(Array.from(csd.freqs)).toEqual([...PAPER_FREQS_HZ]);
    expect([...csd.data.shape]).toEqual([42, 2, 2]);
    for (const i of [0, 1]) {
      const ratio = meanAuto(csd, i) / WHITE_LEVEL;
      expect(Math.abs(ratio - 1), `channel ${i} mean auto-spectrum ratio ${ratio}`).toBeLessThanOrEqual(0.02);
    }
    let cross = 0;
    for (let f = 0; f < 42; f++) cross += Math.hypot(csd.data.re[f * 4 + 1], csd.data.im[f * 4 + 1]);
    cross /= 42;
    expect(cross).toBeLessThan(0.05 * WHITE_LEVEL);
    expect(maxHermitianDefect(csd.data)).toBeLessThanOrEqual(1e-12);
  });

  it("EST-white-mar: pooled MAR within 3% of 4 / fs; pipeline MAR between 1.02 and 1.11 times 4 / fs", () => {
    const sig = whiteChannels().map((x) => x.subarray(0, 50_000));
    const pooled = experiment.extras.marCsd(sig, FS, PAPER_FREQS_HZ, { order: 8, mode: "pooled" }) as Csd;
    const pipeline = experiment.estimateCsd(sig, FS, PAPER_FREQS_HZ, { estimator: "mar", marOrder: 8 }) as Csd;
    for (const i of [0, 1]) {
      const rp = meanAuto(pooled, i) / WHITE_LEVEL;
      console.log(`EST-white-mar channel ${i}: pooled ${rp.toFixed(4)}, pipeline ${(meanAuto(pipeline, i) / WHITE_LEVEL).toFixed(4)}`);
      expect(Math.abs(rp - 1), `pooled channel ${i} ratio ${rp}`).toBeLessThanOrEqual(0.03);
      const rq = meanAuto(pipeline, i) / WHITE_LEVEL;
      expect(rq, `pipeline channel ${i} ratio`).toBeGreaterThanOrEqual(1.02);
      expect(rq, `pipeline channel ${i} ratio`).toBeLessThanOrEqual(1.11);
    }
  });

  it("EST-line: a unit cosine at 10 Hz gives S_00(10 Hz) = 1/3 with 2 s Hann segments", () => {
    const x = Float64Array.from({ length: 1000 }, (_, j) => Math.cos((2 * Math.PI * 10 * j) / FS));
    const csd = experiment.estimateCsd([x], FS, [10], { estimator: "welch", marOrder: 8 }) as Csd;
    expect(Math.abs(csd.data.re[0] - 1 / 3)).toBeLessThanOrEqual(1e-9);
  });

  it("EST-phase: channel 1 = channel 0 delayed one sample gives arg S_01(10 Hz) = +2 pi 10 / 125, Welch and MAR", () => {
    const rng = createRng(2);
    const N = 100_000;
    const w = new Float64Array(N + 1);
    for (let i = 0; i < w.length; i++) w[i] = rng.normal();
    const ch0 = w.slice(1); // ch0[j] = w[j + 1]
    const ch1 = w.slice(0, N); // ch1[j] = w[j] = ch0[j - 1]
    const expected = (2 * Math.PI * 10) / FS;
    const k = PAPER_FREQS_HZ.indexOf(10);
    for (const estimator of ["welch", "mar"] as const) {
      const csd = experiment.estimateCsd([ch0, ch1], FS, PAPER_FREQS_HZ, { estimator, marOrder: 8 }) as Csd;
      const arg = Math.atan2(csd.data.im[k * 4 + 1], csd.data.re[k * 4 + 1]);
      console.log(`EST-phase ${estimator}: arg S_01(10 Hz) = ${arg.toFixed(4)} (expected ${expected.toFixed(4)})`);
      expect(Math.abs(arg - expected), `${estimator} phase ${arg}`).toBeLessThanOrEqual(0.05);
    }
  });

  it("EST-var2: MAR(2) on a seeded VAR(2) matches A^-1 Sigma A^-H / fs within 5%", () => {
    const csd = experiment.estimateCsd(var2Data(), FS, PAPER_FREQS_HZ, { estimator: "mar", marOrder: 2 }) as Csd;
    const e = relErr(csd.data, var2Closed(PAPER_FREQS_HZ));
    console.log(`EST-var2: relErr ${e}`);
    expect(e).toBeLessThanOrEqual(0.05);
  });

  it("EST-projection: marProjection of the VAR(2) spectrum at order 2 returns the closed form to 1e-6", () => {
    const csd = experiment.extras.marProjection(var2Spectrum, FS, 2, PAPER_FREQS_HZ) as Csd;
    const e = relErr(csd.data, var2Closed(PAPER_FREQS_HZ));
    console.log(`EST-projection: relErr ${e}`);
    expect(e).toBeLessThanOrEqual(1e-6);
  });
});
