import { describe, expect, it } from "vitest";
import { createRng } from "./rng";

const take = (n: number, draw: () => number): number[] => Array.from({ length: n }, draw);

describe("createRng", () => {
  it("golden values of plan 4.11", () => {
    const u = createRng(42);
    expect(take(3, () => u.uniform())).toEqual([0.6941918757222112, 0.3412714049904304, 0.8996364860560262]);
    const g = createRng(42);
    const got = take(3, () => g.normal());
    const want = [-0.8351806642278833, 1.2930847208117167, -1.3549532006433376];
    for (let i = 0; i < 3; i++) expect(Math.abs(got[i] - want[i])).toBeLessThanOrEqual(1e-15);
    const f = createRng(42).fork(3);
    expect(take(3, () => f.uniform())).toEqual([0.014213647190115308, 0.5809215353632045, 0.8311550548104897]);
  });

  it("first uniform draw of seed 42 comes from next() words 2981531395 and 1526833212", () => {
    const want = ((2981531395 >>> 5) * 67108864 + (1526833212 >>> 6)) / 2 ** 53;
    expect(createRng(42).uniform()).toBe(want);
  });

  it("fork does not advance the parent and does not depend on draws taken", () => {
    const a = createRng(9);
    const b = createRng(9);
    a.fork(1);
    expect(take(20, () => a.uniform())).toEqual(take(20, () => b.uniform()));
    const late = createRng(9);
    take(57, () => late.normal());
    expect(take(10, () => late.fork(4).uniform())).toEqual(take(10, () => createRng(9).fork(4).uniform()));
    expect(createRng(9).fork(4).uniform()).not.toBe(createRng(9).fork(5).uniform());
  });

  it("fill functions follow the scalar stream", () => {
    const a = createRng(3);
    const b = createRng(3);
    const out = a.fillNormal(new Float64Array(9));
    expect(Array.from(out)).toEqual(take(9, () => b.normal()));
    // the cached second normal carries across calls
    expect(a.normal()).toBe(b.normal());
    const c = createRng(4);
    const d = createRng(4);
    expect(Array.from(c.fillUniform(new Float64Array(5)))).toEqual(take(5, () => d.uniform()));
  });

  it("int, ranges and bad arguments", () => {
    const r = createRng(1);
    for (let i = 0; i < 1000; i++) {
      const k = r.int(3);
      expect(k === 0 || k === 1 || k === 2).toBe(true);
    }
    expect(r.int(1)).toBe(0);
    expect(() => r.int(0)).toThrow(/^foundation\.createRng: /);
    expect(() => r.int(2 ** 32 + 1)).toThrow(/^foundation\.createRng: /);
    for (const bad of [-1, 1.5, 2 ** 53, NaN, Infinity]) expect(() => createRng(bad)).toThrow(/^foundation\.createRng: /);
    for (const bad of [-1, 0.5, 2 ** 32, NaN]) expect(() => r.fork(bad)).toThrow(/^foundation\.createRng: /);
    expect(() => createRng(2 ** 53 - 1).uniform()).not.toThrow();
  });

  it("normal moments over 100 000 draws", () => {
    const r = createRng(2026);
    let s = 0;
    let s2 = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      const v = r.normal();
      s += v;
      s2 += v * v;
    }
    expect(Math.abs(s / n)).toBeLessThan(0.015);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.02);
  });
});
