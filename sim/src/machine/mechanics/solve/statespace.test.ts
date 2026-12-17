import { describe, expect, it } from "vitest";
import { MechanicsError } from "../errors";
import { cholSolve, csolveInPlace, luSolve, symEigGen } from "../num";
import type { LinearSystem } from "../types";
import { undampedModes, staticSolve } from "./modal";
import { frf } from "./response";
import { poles, stateSpace } from "./statespace";
import { randomSystem, relErr, singleDof } from "./testing";

/** C (i w I - A)^-1 B with C = sensor rows on q. [F, sensors, drivers]. */
function ssTransfer(sys: LinearSystem, gains: ArrayLike<number> | undefined, freqs: number[]): { re: Float64Array; im: Float64Array } {
  const ss = stateSpace(sys, gains);
  const N = ss.nStates;
  const nd = ss.nInputs;
  const ns = sys.sensors.length;
  const re = new Float64Array(freqs.length * ns * nd);
  const im = new Float64Array(freqs.length * ns * nd);
  freqs.forEach((f, fi) => {
    const w = 2 * Math.PI * f;
    const Zr = new Float64Array(N * N);
    const Zi = new Float64Array(N * N);
    for (let i = 0; i < N * N; i++) Zr[i] = -ss.A[i];
    for (let i = 0; i < N; i++) Zi[i * N + i] = w;
    const Xr = Float64Array.from(ss.B);
    const Xi = new Float64Array(N * nd);
    csolveInPlace(Zr, Zi, N, Xr, Xi, nd);
    sys.sensors.forEach((s, j) => {
      for (let d = 0; d < nd; d++) {
        let ar = 0;
        let ai = 0;
        for (let i = 0; i < sys.n; i++) {
          ar += s[i] * Xr[i * nd + d];
          ai += s[i] * Xi[i * nd + d];
        }
        re[fi * ns * nd + j * nd + d] = ar;
        im[fi * ns * nd + j * nd + d] = ai;
      }
    });
  });
  return { re, im };
}

describe("stateSpace", () => {
  it("C (i w I - A)^-1 B equals frf to 1e-9 on the random 6-coordinate system, two gain sets", () => {
    const sys = randomSystem(11);
    const freqs = [0.3, 2, 9, 31, 77, 150];
    for (const g of [undefined, [-2.2, 0.4, 1.9, -0.6, 2.8]]) {
      const S = ssTransfer(sys, g, freqs);
      const D = frf(sys, freqs, g);
      const e = relErr(S.re, S.im, D.re, D.im);
      console.log(`mech-solve state-space transfer against frf: relErr ${e.toExponential(3)}`);
      expect(e).toBeLessThan(1e-9);
    }
  });

  it("shares filter states between followers with the same source and lags", () => {
    const sys = randomSystem(11);
    const ss = stateSpace(sys);
    // f0 and f4 share (source 0, [3 ms]); f1 has two lags; f2 none; f3 one: 1 + 2 + 1 = 4 filter states.
    expect(ss.nStates).toBe(2 * 6 + 4);
    expect(ss.filterTau.length).toBe(4);
    expect(ss.Y.length).toBe(5 * ss.nStates);
  });

  it("Y gives the stage displacement: g_k z_last, or g_k e . q for a folded follower", () => {
    const sys = randomSystem(11);
    const g = [1, 2, 3, 4, 5];
    const ss = stateSpace(sys, g);
    const N = ss.nStates;
    // Folded follower 2: Y row = 3 * e_1 on q.
    for (let c = 0; c < sys.n; c++) expect(ss.Y[2 * N + c]).toBeCloseTo(3 * sys.sources[1][c], 14);
    // Follower 0 and 4 read the same state.
    const last0 = Array.from(ss.Y.subarray(0, N)).findIndex((v) => v !== 0);
    const last4 = Array.from(ss.Y.subarray(4 * N, 5 * N)).findIndex((v) => v !== 0);
    expect(last0).toBe(last4);
    expect(ss.Y[last0]).toBe(1);
    expect(ss.Y[4 * N + last4]).toBe(5);
  });
});

describe("poles", () => {
  it("critically damped mass: double pole at -sqrt(k/m); a lagged follower adds -1/tau", () => {
    const m = 0.02, k = 300, tau = 4e-3;
    const w0 = Math.sqrt(k / m);
    const sys = singleDof(m, k, 2 * Math.sqrt(k * m));
    const p = poles(stateSpace(sys));
    expect(p.re.length).toBe(2);
    for (let i = 0; i < 2; i++) expect(Math.hypot(p.re[i] + w0, p.im[i])).toBeLessThan(1e-6 * w0);
    const withF: LinearSystem = {
      ...sys,
      sources: [Float64Array.of(1)],
      followers: [{ source: 0, gain: 1.5, lags: [tau], kq: Float64Array.of(0), cq: Float64Array.of(0), mq: Float64Array.of(0) }],
    };
    const p1 = poles(stateSpace(withF), true);
    expect(p1.re.length).toBe(3);
    expect(p1.vectors?.shape).toEqual([3, 3]);
    const d = Array.from(p1.re, (re, i) => Math.hypot(re + 1 / tau, p1.im[i]));
    expect(Math.min(...d)).toBeLessThan(1e-9 / tau);
  });

  it("an underdamped mass has poles -zeta w0 +- i w0 sqrt(1 - zeta^2)", () => {
    const m = 0.05, k = 800, c = 0.9;
    const w0 = Math.sqrt(k / m);
    const z = c / (2 * Math.sqrt(k * m));
    const p = poles(stateSpace(singleDof(m, k, c)));
    const ims = Array.from(p.im).sort((a, b) => a - b);
    expect(p.re[0]).toBeCloseTo(-z * w0, 10);
    expect(ims[1]).toBeCloseTo(w0 * Math.sqrt(1 - z * z), 10);
  });
});

describe("num adapter and modal", () => {
  it("symEigGen on a 2-mass chain equals the closed form", () => {
    // Masses m1, m2; spring k1 to ground at mass 1, k2 between them.
    const m1 = 0.3, m2 = 0.7, k1 = 500, k2 = 200;
    const K = Float64Array.of(k1 + k2, -k2, -k2, k2);
    const M = Float64Array.of(m1, 0, 0, m2);
    // det(K - lambda M) = m1 m2 l^2 - (m1 k2 + m2 (k1 + k2)) l + k1 k2 = 0
    const a = m1 * m2;
    const b = -(m1 * k2 + m2 * (k1 + k2));
    const c = k1 * k2;
    const disc = Math.sqrt(b * b - 4 * a * c);
    const l1 = (-b - disc) / (2 * a);
    const l2 = (-b + disc) / (2 * a);
    const { values, vectors } = symEigGen(K, M, 2);
    expect(Math.abs(values[0] - l1) / l1).toBeLessThan(1e-13);
    expect(Math.abs(values[1] - l2) / l2).toBeLessThan(1e-13);
    // Columns: K v = lambda M v and v^T M v = 1.
    for (let j = 0; j < 2; j++) {
      const v0 = vectors[0 * 2 + j];
      const v1 = vectors[1 * 2 + j];
      expect(m1 * v0 * v0 + m2 * v1 * v1).toBeCloseTo(1, 13);
      expect((k1 + k2) * v0 - k2 * v1).toBeCloseTo(values[j] * m1 * v0, 9);
      // Closed-form shape ratio v1 / v0 = (k1 + k2 - lambda m1) / k2.
      expect(v1 / v0).toBeCloseTo((k1 + k2 - values[j] * m1) / k2, 10);
    }
    const modes = undampedModes(K, M, 2);
    expect(modes.freqHz[0]).toBeCloseTo(Math.sqrt(l1) / (2 * Math.PI), 12);
    expect(modes.freqHz[1]).toBeCloseTo(Math.sqrt(l2) / (2 * Math.PI), 12);
  });

  it("staticSolve, cholSolve and luSolve solve small systems", () => {
    const K = Float64Array.of(4, 1, 1, 3);
    const f = Float64Array.of(1, 2);
    // x = [1/11, 7/11]
    const want = [1 / 11, 7 / 11];
    for (const x of [staticSolve(K, f, 2), cholSolve(K, 2, f, 1), luSolve(K, 2, f, 1)]) {
      expect(x[0]).toBeCloseTo(want[0], 15);
      expect(x[1]).toBeCloseTo(want[1], 15);
    }
  });

  it("errors are thrown as MechanicsError with codes", () => {
    const code = (fn: () => unknown): string => {
      try {
        fn();
      } catch (e) {
        expect(e).toBeInstanceOf(MechanicsError);
        return (e as MechanicsError).code;
      }
      return "no error";
    };
    expect(code(() => cholSolve(Float64Array.of(1, 2, 2, 1), 2, Float64Array.of(1, 1), 1))).toBe("not-positive-definite");
    expect(code(() => luSolve(Float64Array.of(1, 2, 2, 4), 2, Float64Array.of(1, 1), 1))).toBe("singular");
    expect(code(() => staticSolve(new Float64Array(4), Float64Array.of(1, 1), 2))).toBe("singular");
    expect(code(() => symEigGen(Float64Array.of(1, 0, 0, 1), Float64Array.of(1, 0, 0, -1), 2))).toBe("not-positive-definite");
    expect(code(() => stateSpace(singleDof(1, 1, 1), [1]))).toBe("bad-gains");
    expect(code(() => stateSpace({ ...singleDof(0, 1, 1) }))).toBe("singular");
    expect(code(() => frf({ ...singleDof(1, 1, 1), K: new Float64Array(2) }, [1]))).toBe("bad-system");
  });
});
