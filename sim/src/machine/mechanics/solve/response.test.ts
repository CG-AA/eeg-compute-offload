import { describe, expect, it } from "vitest";
import { createRng } from "../../../foundation";
import { MechanicsError } from "../errors";
import { csolveInPlace } from "../num";
import type { Rows } from "../types";
import { frf, harmonicState, prepareResponse, responseRows } from "./response";
import { randomSystem, relErr, singleDof } from "./testing";

const logspace = (lo: number, hi: number, n: number): number[] =>
  Array.from({ length: n }, (_, i) => Math.exp(Math.log(lo) + ((Math.log(hi) - Math.log(lo)) * i) / (n - 1)));

describe("csolveInPlace", () => {
  it("solves a hand-checked 3 x 3 complex system", () => {
    // A = [[1+i, 2, 0], [0, 3, -i], [1, 0, 2+2i]], x = [1, i, 1-i]
    // B = A x = [1 + 3i, -1 + 2i, 5] (by hand: row 1: 3i + (-i)(1 - i) = -1 + 2i; row 2: 1 + (2+2i)(1-i) = 5).
    const Are = Float64Array.of(1, 2, 0, 0, 3, 0, 1, 0, 2);
    const Aim = Float64Array.of(1, 0, 0, 0, 0, -1, 0, 0, 2);
    const Bre = Float64Array.of(1, -1, 5);
    const Bim = Float64Array.of(3, 2, 0);
    csolveInPlace(Are, Aim, 3, Bre, Bim, 1);
    const want = [
      [1, 0],
      [0, 1],
      [1, -1],
    ];
    want.forEach(([r, i], k) => {
      expect(Math.abs(Bre[k] - r)).toBeLessThan(1e-14);
      expect(Math.abs(Bim[k] - i)).toBeLessThan(1e-14);
    });
  });

  it("pivots past a zero leading entry and handles several right-hand sides", () => {
    // A = [[0, 1, 0], [1, 0, 0], [0, 0, i]]; columns of B: [1, 2, 3] -> x = [2, 1, -3i]; [0, 0, i] -> x = [0, 0, 1].
    const Are = Float64Array.of(0, 1, 0, 1, 0, 0, 0, 0, 0);
    const Aim = Float64Array.of(0, 0, 0, 0, 0, 0, 0, 0, 1);
    const Bre = Float64Array.of(1, 0, 2, 0, 3, 0);
    const Bim = Float64Array.of(0, 0, 0, 0, 0, 1);
    csolveInPlace(Are, Aim, 3, Bre, Bim, 2);
    expect(Array.from(Bre)).toEqual([2, 0, 1, 0, 0, 1]);
    expect(Array.from(Bim).map((v) => v + 0)).toEqual([0, 0, 0, 0, -3, 0]);
  });

  it("throws MechanicsError('singular') on a singular matrix", () => {
    const Are = Float64Array.of(1, 2, 2, 4);
    const Aim = new Float64Array(4);
    const run = (): void => csolveInPlace(Are, Aim, 2, Float64Array.of(1, 1), new Float64Array(2), 1);
    expect(run).toThrow(MechanicsError);
    try {
      csolveInPlace(Float64Array.of(1, 2, 2, 4), new Float64Array(4), 2, Float64Array.of(1, 1), new Float64Array(2), 1);
    } catch (e) {
      expect((e as MechanicsError).code).toBe("singular");
    }
  });
});

describe("frf", () => {
  it("equals 1 / (k - w^2 m + i w c) for a single mass", () => {
    const m = 0.02, k = 300, c = 2;
    const freqs = logspace(0.5, 200, 20);
    const H = frf(singleDof(m, k, c), freqs);
    expect(H.shape).toEqual([20, 1, 1]);
    const wantRe: number[] = [];
    const wantIm: number[] = [];
    for (const f of freqs) {
      const w = 2 * Math.PI * f;
      const a = k - w * w * m;
      const b = w * c;
      wantRe.push(a / (a * a + b * b));
      wantIm.push(-b / (a * a + b * b));
    }
    expect(relErr(H.re, H.im, wantRe, wantIm)).toBeLessThan(1e-12);
  });

  it("rejects a gain vector of the wrong length with MechanicsError('bad-gains')", () => {
    const sys = randomSystem(3);
    try {
      frf(sys, [1], [1, 2]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MechanicsError);
      expect((e as MechanicsError).code).toBe("bad-gains");
    }
  });
});

describe("prepareResponse", () => {
  it("evaluate equals frf to 1e-10 on a random 6-coordinate system with 5 followers, three gain sets", () => {
    const sys = randomSystem(11);
    const freqs = logspace(0.5, 200, 30);
    const prepared = prepareResponse(sys, freqs);
    expect(Array.from(prepared.freqsHz)).toEqual(freqs);
    const e0 = prepared.evaluate();
    const r0 = frf(sys, freqs);
    expect(e0.shape).toEqual([30, 3, 2]);
    expect(relErr(e0.re, e0.im, r0.re, r0.im)).toBeLessThan(1e-10);
    const rng = createRng(5);
    for (let t = 0; t < 3; t++) {
      const g = Float64Array.from({ length: 5 }, () => -3 + 6 * rng.uniform());
      const P = prepared.evaluate(g);
      const D = frf(sys, freqs, g);
      const e = relErr(P.re, P.im, D.re, D.im);
      console.log(`mech-solve prepareResponse against frf: relErr ${e.toExponential(3)}`);
      expect(e).toBeLessThan(1e-10);
    }
  });

  it("the followers matter (the check above is not vacuous) and results are not aliased", () => {
    const sys = randomSystem(11);
    const freqs = [1, 10, 40];
    const prepared = prepareResponse(sys, freqs);
    const a = prepared.evaluate();
    const keep = Float64Array.from(a.re);
    const b = prepared.evaluate([0, 0, 0, 0, 0]);
    expect(relErr(a.re, a.im, b.re, b.im)).toBeGreaterThan(1e-3);
    expect(Array.from(a.re)).toEqual(Array.from(keep));
  });

  it("works without followers", () => {
    const sys = singleDof(0.02, 300, 2);
    const freqs = [1, 5, 25];
    const P = prepareResponse(sys, freqs).evaluate();
    const D = frf(sys, freqs);
    expect(relErr(P.re, P.im, D.re, D.im)).toBeLessThan(1e-14);
  });
});

describe("responseRows and harmonicState", () => {
  it("rows that copy the sensors reproduce frf; y rows give the stage displacement", () => {
    const sys = randomSystem(21);
    const n = sys.n;
    const nf = sys.followers.length;
    const freqs = [2, 17, 60];
    const g = [0.5, -1.1, 2, 0.3, 1.7];
    // Rows: the three sensors, then stage displacement of follower 3.
    const count = sys.sensors.length + 1;
    const q = new Float64Array(count * n);
    const y = new Float64Array(count * nf);
    sys.sensors.forEach((s, r) => q.set(s, r * n));
    y[(count - 1) * nf + 3] = 1;
    const rows: Rows = { q, y, count };
    const R = responseRows(sys, freqs, rows, g);
    expect(R.shape).toEqual([3, count, 2]);
    const D = frf(sys, freqs, g);
    for (let f = 0; f < 3; f++) {
      for (let s = 0; s < 3; s++) {
        for (let d = 0; d < 2; d++) {
          const o = f * 3 * 2 + s * 2 + d;
          const p = f * count * 2 + s * 2 + d;
          expect(Math.hypot(R.re[p] - D.re[o], R.im[p] - D.im[o])).toBeLessThan(1e-12 * Math.hypot(D.re[o], D.im[o]));
        }
      }
    }
    // Stage displacement of follower 3 = g h (e . q), compared with harmonicState.
    for (let f = 0; f < 3; f++) {
      for (let d = 0; d < 2; d++) {
        const hs = harmonicState(sys, freqs[f], d, g);
        expect(hs.q.shape).toEqual([n]);
        expect(hs.y.shape).toEqual([nf]);
        const p = f * count * 2 + (count - 1) * 2 + d;
        expect(Math.hypot(R.re[p] - hs.y.re[3], R.im[p] - hs.y.im[3])).toBeLessThan(1e-12 * Math.hypot(hs.y.re[3], hs.y.im[3]));
        // Sensor 0 from harmonicState q.
        let sr = 0;
        let si = 0;
        for (let i = 0; i < n; i++) {
          sr += sys.sensors[0][i] * hs.q.re[i];
          si += sys.sensors[0][i] * hs.q.im[i];
        }
        const o = f * 3 * 2 + d;
        expect(Math.hypot(sr - D.re[o], si - D.im[o])).toBeLessThan(1e-12 * Math.hypot(D.re[o], D.im[o]));
      }
    }
  });

  it("harmonicState rejects a driver out of range", () => {
    expect(() => harmonicState(singleDof(1, 1, 1), 1, 1)).toThrow(MechanicsError);
  });
});
