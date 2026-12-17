import { describe, expect, it } from "vitest";
import { c2d, expm } from "./expm";
import { solve } from "./lu";
import { matmul, rmat } from "./rmatrix";

function rel(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let n = 0;
  let d = 0;
  for (let i = 0; i < b.length; i++) {
    n += (a[i] - b[i]) ** 2;
    d += b[i] ** 2;
  }
  return Math.sqrt(n / d);
}

describe("expm", () => {
  it("zeros give I exactly", () => {
    expect(Array.from(expm(rmat(3, 3)).data)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it("nilpotent matrix equals its finite series", () => {
    const a = rmat(3, 3, [0, 2, 3, 0, 0, 5, 0, 0, 0]);
    // I + A + A^2/2: A^2 = [[0,0,10],[0,0,0],[0,0,0]]
    const want = [1, 2, 3 + 5, 0, 1, 5, 0, 0, 1];
    expect(rel(expm(a).data, want)).toBeLessThan(1e-15);
  });

  it("[[0, -pi], [pi, 0]] gives -I", () => {
    expect(rel(expm(rmat(2, 2, [0, -Math.PI, Math.PI, 0])).data, [-1, 0, 0, -1])).toBeLessThan(1e-14);
  });

  it("diagonal and scaling-and-squaring range", () => {
    const e = expm(rmat(2, 2, [-50, 0, 0, 3]));
    expect(Math.abs(e.data[0] - Math.exp(-50)) / Math.exp(-50)).toBeLessThan(1e-13);
    expect(Math.abs(e.data[3] - Math.exp(3)) / Math.exp(3)).toBeLessThan(1e-14);
  });

  it("stiff oscillator against the closed form, in scaled coordinates", () => {
    const w = 2 * Math.PI * 2e4;
    const z = 0.01;
    const t = 1e-3;
    const r = expm(rmat(2, 2, [0, t, -w * w * t, -2 * z * w * t])).data;
    const sg = z * w;
    const wd = w * Math.sqrt(1 - z * z);
    const ex = Math.exp(-sg * t);
    const cs = Math.cos(wd * t);
    const sn = Math.sin(wd * t);
    const closed = [ex * (cs + (sg / wd) * sn), (ex * sn) / wd, (-ex * w * w * sn) / wd, ex * (cs - (sg / wd) * sn)];
    const scaled = (m: ArrayLike<number>) => [m[0], m[1] * w, m[2] / w, m[3]];
    expect(rel(scaled(r), scaled(closed))).toBeLessThan(1e-11);
  });
});

describe("c2d", () => {
  it("fixed point (I - ad)^-1 bd = -A^-1 B", () => {
    const a = rmat(3, 3, [-10, 2, 0, 1, -30, 4, 0, 5, -200]);
    const b = rmat(3, 2, [1, 0, 0, 1, 1, 1]);
    const { ad, bd } = c2d(a, b, 1e-3);
    const ima = rmat(3, 3, ad.data.map((v, i) => (i % 4 === 0 ? 1 : 0) - v));
    const lhs = solve(ima, bd).data;
    const rhs = solve(a, b).data.map((v) => -v);
    expect(rel(lhs, rhs)).toBeLessThan(1e-11);
  });

  it("scalar case: ad = e^(a dt), bd = (e^(a dt) - 1) b / a", () => {
    const { ad, bd } = c2d(rmat(1, 1, [-5]), rmat(1, 1, [2]), 0.1);
    expect(Math.abs(ad.data[0] - Math.exp(-0.5))).toBeLessThan(1e-15);
    expect(Math.abs(bd.data[0] - ((Math.exp(-0.5) - 1) * 2) / -5)).toBeLessThan(1e-15);
  });

  it("two steps equal one double step", () => {
    const a = rmat(2, 2, [0, 1, -400, -4]);
    const b = rmat(2, 1, [0, 1]);
    const one = c2d(a, b, 1e-2);
    const two = c2d(a, b, 2e-2);
    expect(rel(matmul(one.ad, one.ad).data, two.ad.data)).toBeLessThan(1e-13);
  });

  it("rejects bad dt and shapes", () => {
    expect(() => c2d(rmat(1, 1, [1]), rmat(1, 1, [1]), 0)).toThrow(/^foundation\.c2d: /);
    expect(() => c2d(rmat(1, 1, [1]), rmat(1, 1, [1]), NaN)).toThrow(/^foundation\.c2d: /);
    expect(() => c2d(rmat(2, 2), rmat(1, 1), 1)).toThrow(/^foundation\.c2d: /);
    expect(() => expm(rmat(2, 3))).toThrow(/^foundation\.expm: /);
  });
});
