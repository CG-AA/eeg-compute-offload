// F-11 matrix exponential and F-12 zero-order hold (plan 6.3).
import { describe, expect, it } from "vitest";
import { c2d, expm, rmat, solve } from "../../../src/foundation";
import type { RMatrix } from "../../../src/foundation";
import { errorOf, expmFixture, fromJMat, refIdentity, refMat, relArr, relMat } from "./helpers";

const EXPM_NAMES = ["rand6", "rand20x10", "small8", "nilpotent5", "zeros3", "rot2", "dcm32-1ms", "dcm32-8ms", "osc-stiff"];
const EXPM_LOOSER: Record<string, number> = { "osc-stiff": 1e-11, "dcm32-8ms": 1e-11 };

function scaleM(a: RMatrix, s: number): RMatrix {
  return rmat(a.rows, a.cols, a.data.map((v) => v * s));
}

describe("F-11 matrix exponential (protects M1 time stepping, E1)", () => {
  it("every expm fixture case to 1e-12 (osc-stiff and dcm32-8ms to 1e-11)", () => {
    const fx = expmFixture();
    expect(fx.expm.map((c) => c.name)).toEqual(EXPM_NAMES);
    for (const c of fx.expm) {
      const a = fromJMat(c.a);
      const aCopy = Float64Array.from(a.data);
      const e = expm(a);
      expect(a.data, `${c.name}: input unchanged`).toEqual(aCopy);
      expect(relMat(e, fromJMat(c.e)), c.name).toBeLessThanOrEqual(EXPM_LOOSER[c.name] ?? 1e-12);
    }
  });

  it("zeros3 gives I exactly", () => {
    const e = expm(rmat(3, 3));
    expect([e.rows, e.cols]).toEqual([3, 3]);
    expect(Array.from(e.data)).toEqual(Array.from(refIdentity(3)));
  });

  it("nilpotent5 equals the finite series sum_{k=0..4} A^k / k! to 1e-14 relative", () => {
    const n = 5;
    const d = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) d[i * n + j] = 1;
    const a = rmat(n, n, d);
    let term = rmat(n, n, refIdentity(n));
    const sum = Float64Array.from(term.data);
    for (let k = 1; k <= 4; k++) {
      term = scaleM(refMat(term, a), 1 / k);
      for (let i = 0; i < n * n; i++) sum[i] += term.data[i];
    }
    expect(relArr(expm(a).data, sum)).toBeLessThanOrEqual(1e-14);
  });

  it("rot2 = [[0,-pi],[pi,0]] gives -I to 1e-14", () => {
    const e = expm(rmat(2, 2, [0, -Math.PI, Math.PI, 0]));
    expect(relArr(e.data, [-1, 0, 0, -1])).toBeLessThanOrEqual(1e-14);
  });

  it("expm(A) expm(A) equals expm(2A) for rand6 to 1e-12", () => {
    const c = expmFixture().expm.find((x) => x.name === "rand6");
    expect(c).toBeDefined();
    if (!c) return;
    const a = fromJMat(c.a);
    const e = expm(a);
    expect(relMat(refMat(e, e), expm(scaleM(a, 2)))).toBeLessThanOrEqual(1e-12);
  });

  it("stiff oscillator (20 kHz, zeta 0.01, 1 ms) against the closed form in scaled coordinates to 1e-11", () => {
    const w = 2 * Math.PI * 2e4;
    const zeta = 0.01;
    const t = 1e-3;
    const a = rmat(2, 2, [0, 1 * t, -w * w * t, -2 * zeta * w * t]);
    const r = expm(a);
    const sigma = zeta * w;
    const wd = w * Math.sqrt(1 - zeta * zeta);
    const ex = Math.exp(-sigma * t);
    const cs = Math.cos(wd * t);
    const sn = Math.sin(wd * t);
    const closed = [
      ex * (cs + (sigma / wd) * sn),
      ex * (sn / wd),
      ex * (-(w * w) / wd) * sn,
      ex * (cs - (sigma / wd) * sn),
    ];
    // D = diag(1, 1/w); compare D R D^-1: entry (i, j) times D_i / D_j.
    const scaled = (m: ArrayLike<number>) => [m[0], m[1] * w, m[2] / w, m[3]];
    expect(relArr(scaled(r.data), scaled(closed))).toBeLessThanOrEqual(1e-11);
  });
});

describe("F-12 zero-order hold (protects M1 'time stepping agrees with frequency response to 1%', E1)", () => {
  it("c2d fixture cases: ad and bd to 1e-11", () => {
    const fx = expmFixture();
    expect(fx.c2d.map((c) => c.name)).toEqual(["dcm32-1ms", "chain3"]);
    for (const c of fx.c2d) {
      const { ad, bd } = c2d(fromJMat(c.a), fromJMat(c.b), c.dt);
      expect(relMat(ad, fromJMat(c.ad)), `${c.name} ad`).toBeLessThanOrEqual(1e-11);
      expect(relMat(bd, fromJMat(c.bd)), `${c.name} bd`).toBeLessThanOrEqual(1e-11);
    }
  });

  it("fixed point (I - ad)^-1 bd equals -A^-1 B for dcm32-1ms to 1e-9", () => {
    const c = expmFixture().c2d.find((x) => x.name === "dcm32-1ms");
    expect(c).toBeDefined();
    if (!c) return;
    const a = fromJMat(c.a);
    const b = fromJMat(c.b);
    const { ad, bd } = c2d(a, b, c.dt);
    const n = a.rows;
    const id = refIdentity(n);
    const iMinusAd = rmat(n, n, ad.data.map((v, i) => id[i] - v));
    const lhs = solve(iMinusAd, bd);
    const rhs = solve(a, b);
    expect(relArr(lhs.data, rhs.data.map((v) => -v))).toBeLessThanOrEqual(1e-9);
  });

  const tau = 16e-3;
  const A = rmat(2, 2, [0, 1, -1 / (tau * tau), -2 / tau]);
  const B = rmat(2, 1, [0, 1 / tau]);
  const dt = 1e-3;

  it("critically damped oscillator, 200 steps of 1 ms under constant input 1, equals the analytic step response to 1e-12 tau", () => {
    const { ad, bd } = c2d(A, B, dt);
    expect([ad.rows, ad.cols, bd.rows, bd.cols]).toEqual([2, 2, 2, 1]);
    let x0 = 0;
    let x1 = 0;
    let worst = 0;
    for (let k = 0; k <= 200; k++) {
      const t = k * dt;
      const want = tau * (1 - (1 + t / tau) * Math.exp(-t / tau));
      worst = Math.max(worst, Math.abs(x0 - want));
      const n0 = ad.data[0] * x0 + ad.data[1] * x1 + bd.data[0];
      const n1 = ad.data[2] * x0 + ad.data[3] * x1 + bd.data[1];
      x0 = n0;
      x1 = n1;
    }
    expect(worst).toBeLessThanOrEqual(1e-12 * tau);
  });

  it("composition: c2d(dt) applied twice equals c2d(2 dt) under a constant input, to 1e-12", () => {
    const one = c2d(A, B, dt);
    const two = c2d(A, B, 2 * dt);
    const ad2 = refMat(one.ad, one.ad);
    const adbd = refMat(one.ad, one.bd);
    const bd2 = adbd.data.map((v, i) => v + one.bd.data[i]);
    expect(relMat(ad2, two.ad)).toBeLessThanOrEqual(1e-12);
    expect(relArr(bd2, two.bd.data)).toBeLessThanOrEqual(1e-12);
  });

  it("c2d rejects dt <= 0", () => {
    expect(() => c2d(A, B, 0)).toThrow(errorOf("c2d"));
    expect(() => c2d(A, B, -1e-3)).toThrow(errorOf("c2d"));
  });
});
