// F-16 generator golden values and F-17 generator statistics (plan 6.3, algorithm in 4.11).
import { describe, expect, it } from "vitest";
import { createRng } from "../../../src/foundation";
import type { Rng } from "../../../src/foundation";
import { errorOf, maxAbsDiff, rngFixture } from "./helpers";

const take = (n: number, draw: () => number): number[] => Array.from({ length: n }, draw);

describe("F-16 generator, golden (protects GRAND_PLAN rule 5, determinism)", () => {
  it("every rng.json stream, each from a fresh generator", () => {
    const fx = rngFixture();
    expect(fx.streams.map((s) => s.seed)).toEqual([0, 1, 42, 4294967301, 9007199254740991]);
    for (const s of fx.streams) {
      const u = createRng(s.seed);
      expect(take(16, () => u.uniform()), `uniform seed ${s.seed}`).toEqual(s.uniform);
      const g = createRng(s.seed);
      expect(maxAbsDiff(take(16, () => g.normal()), s.normal), `normal seed ${s.seed}`).toBeLessThanOrEqual(1e-13);
      const f3 = createRng(s.seed).fork(3);
      expect(take(8, () => f3.uniform()), `fork(3) uniform seed ${s.seed}`).toEqual(s.fork3_uniform);
      const f31 = createRng(s.seed).fork(3).fork(1);
      expect(maxAbsDiff(take(8, () => f31.normal()), s.fork3_fork1_normal), `fork(3).fork(1) normal seed ${s.seed}`).toBeLessThanOrEqual(1e-13);
    }
  });

  it("the seed-42 literals of plan 4.11 hold", () => {
    const u = createRng(42);
    expect(take(3, () => u.uniform())).toEqual([0.6941918757222112, 0.3412714049904304, 0.8996364860560262]);
    const g = createRng(42);
    expect(maxAbsDiff(take(3, () => g.normal()), [-0.8351806642278833, 1.2930847208117167, -1.3549532006433376])).toBeLessThanOrEqual(1e-13);
    const f = createRng(42).fork(3);
    expect(take(3, () => f.uniform())).toEqual([0.014213647190115308, 0.5809215353632045, 0.8311550548104897]);
  });

  it("same seed gives identical sequences; seeds 1 and 2 differ in the first value", () => {
    const a = createRng(2024);
    const b = createRng(2024);
    expect(take(1000, () => a.uniform())).toEqual(take(1000, () => b.uniform()));
    expect(take(1000, () => a.normal())).toEqual(take(1000, () => b.normal()));
    expect(take(1000, () => a.int(17))).toEqual(take(1000, () => b.int(17)));
    expect(createRng(1).uniform()).not.toBe(createRng(2).uniform());
  });

  it("fillNormal and fillUniform continue the same stream as repeated draws", () => {
    const a = createRng(5);
    const b = createRng(5);
    const out = new Float64Array(101);
    const ret = a.fillNormal(out);
    expect(ret).toBe(out);
    const ref = take(101, () => b.normal());
    expect(Array.from(out)).toEqual(ref);
    const c = createRng(5);
    const out2 = new Float64Array(101);
    c.fillNormal(out2, 3, 2);
    expect(maxAbsDiff(out2, ref.map((v) => 3 + 2 * v))).toBeLessThanOrEqual(1e-15);

    const d = createRng(6);
    const e = createRng(6);
    const uo = new Float64Array(64);
    expect(d.fillUniform(uo)).toBe(uo);
    const uref = take(64, () => e.uniform());
    expect(Array.from(uo)).toEqual(uref);
    const h = createRng(6);
    const uo2 = new Float64Array(64);
    h.fillUniform(uo2, -2, 5);
    expect(maxAbsDiff(uo2, uref.map((v) => -2 + 7 * v))).toBeLessThanOrEqual(1e-15);
  });

  it("fork(5) does not advance the parent and does not depend on how many values the parent drew", () => {
    const p1 = createRng(77);
    const p2 = createRng(77);
    p1.fork(5);
    expect(take(10, () => p1.uniform())).toEqual(take(10, () => p2.uniform()));
    // With a cached normal pending, a fork leaves the cache alone too.
    const q1 = createRng(78);
    const q2 = createRng(78);
    q1.normal();
    q2.normal();
    q1.fork(5);
    expect(take(5, () => q1.normal())).toEqual(take(5, () => q2.normal()));

    const fresh = createRng(77).fork(5);
    const used = createRng(77);
    take(100, () => used.uniform());
    const late = used.fork(5);
    expect(take(10, () => late.uniform())).toEqual(take(10, () => fresh.uniform()));
  });

  it("bad seeds and fork keys throw", () => {
    for (const bad of [-1, 1.5, 2 ** 53, NaN]) expect(() => createRng(bad), `seed ${bad}`).toThrow(errorOf("createRng"));
    const r = createRng(1);
    for (const bad of [-1, 0.5, 2 ** 32, NaN]) expect(() => r.fork(bad), `fork key ${bad}`).toThrow();
    expect(() => createRng(0)).not.toThrow();
    expect(() => createRng(2 ** 53 - 1)).not.toThrow();
    expect(() => r.fork(2 ** 32 - 1)).not.toThrow();
  });
});

function moments(x: Float64Array): { mean: number; variance: number; skew: number; kurt: number } {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - m;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  return { mean: m, variance: m2, skew: m3 / m2 ** 1.5, kurt: m4 / (m2 * m2) };
}

function corr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb);
}

const lag1 = (x: Float64Array) => corr(x.subarray(0, x.length - 1), x.subarray(1));

function draws(r: Rng, n: number, kind: "uniform" | "normal"): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = kind === "uniform" ? r.uniform() : r.normal();
  return out;
}

describe("F-17 generator, statistics (protects E1, E3)", () => {
  it("createRng(12345): 200 000 uniforms", () => {
    const u = draws(createRng(12345), 200_000, "uniform");
    let outside = 0;
    for (let i = 0; i < u.length; i++) if (!(u[i] >= 0 && u[i] < 1)) outside += 1;
    expect(outside, "uniforms outside [0, 1)").toBe(0);
    const st = moments(u);
    expect(Math.abs(st.mean - 0.5)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(st.variance - 1 / 12)).toBeLessThanOrEqual(0.002);
    expect(Math.abs(lag1(u))).toBeLessThanOrEqual(0.01);
  });

  it("createRng(12345): 200 000 normals", () => {
    const g = draws(createRng(12345), 200_000, "normal");
    const st = moments(g);
    expect(Math.abs(st.mean)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(Math.sqrt(st.variance) - 1)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(st.skew)).toBeLessThanOrEqual(0.03);
    expect(Math.abs(st.kurt - 3)).toBeLessThanOrEqual(0.1);
  });

  it("createRng(7) against its fork(0) and fork(1): pairwise correlations <= 0.02 over 50 000 normals", () => {
    const parent = createRng(7);
    const f0 = parent.fork(0);
    const f1 = parent.fork(1);
    const a = draws(parent, 50_000, "normal");
    const b = draws(f0, 50_000, "normal");
    const c = draws(f1, 50_000, "normal");
    expect(Math.abs(corr(a, b))).toBeLessThanOrEqual(0.02);
    expect(Math.abs(corr(a, c))).toBeLessThanOrEqual(0.02);
    expect(Math.abs(corr(b, c))).toBeLessThanOrEqual(0.02);
  });

  it("first normal of seeds 0..4999: sd within 1 +- 0.05, lag-1 correlation <= 0.05", () => {
    const x = new Float64Array(5000);
    for (let s = 0; s < 5000; s++) x[s] = createRng(s).normal();
    const st = moments(x);
    expect(Math.abs(Math.sqrt(st.variance) - 1)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(lag1(x))).toBeLessThanOrEqual(0.05);
  });

  it("int(10) over 100 000 draws: every count within 10 000 +- 400", () => {
    const r = createRng(12345);
    const counts = new Array<number>(10).fill(0);
    let bad = 0;
    for (let i = 0; i < 100_000; i++) {
      const k = r.int(10);
      if (Number.isInteger(k) && k >= 0 && k < 10) counts[k] += 1;
      else bad += 1;
    }
    expect(bad, "int(10) values outside 0..9").toBe(0);
    for (let k = 0; k < 10; k++) expect(Math.abs(counts[k] - 10_000), `count of ${k}`).toBeLessThanOrEqual(400);
  });
});
