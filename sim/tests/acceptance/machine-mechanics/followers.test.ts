// Locked acceptance tests, unit machine-mechanics, plan section 6.1: MECH-07, MECH-08, MECH-13, MECH-14.
// One-way followers, the prepared (fast) response, ties, and poles.
import { describe, expect, it } from "vitest";
import { createRng } from "../../../src/foundation";
import { assemble, frf, poles, prepareResponse, stateSpace } from "../../../src/machine/mechanics";
import type { FrameModel } from "../../../src/machine/mechanics";
import {
  at,
  cabs,
  cdiv,
  chainModel,
  cmul,
  cx,
  entry,
  frameModel,
  logspace,
  node,
  onlyFree,
  relErrList,
  relErrTensor,
} from "./helpers";
import type { Cx } from "./helpers";

describe("machine-mechanics followers, prepared response, ties, poles", () => {
  it("MECH-07: a follower is one-way: H[B][A] = k g / ((1 + i w tau) Z_A Z_B) and H[A][B] = 0", () => {
    const mA = 0.02, kA = 300, cA = 1.5;
    const mB = 0.03, kB = 200, cB = 0.8;
    const k = 60, g = -1.8, tau = 5e-3;
    const model = frameModel({
      nodes: [node(0, 0, 0, onlyFree(0)), node(0.1, 0, 0, onlyFree(0)), node(0.1, 0.05, 0, onlyFree(0))],
      masses: [
        { node: 0, mass: mA },
        { node: 1, mass: mB },
      ],
      springs: [
        { a: at(0, 0), k: kA },
        { a: at(1, 0), k: kB },
        { a: at(2, 0), b: at(1, 0), k },
      ],
      dampers: [
        { a: at(0, 0), c: cA },
        { a: at(1, 0), c: cB },
      ],
      followers: [{ id: "AtoB", stage: at(2, 0), source: at(0, 0), gain: g, lags: [tau] }],
      drivers: [
        { at: at(0, 0), forcePerUnit: 1 },
        { at: at(1, 0), forcePerUnit: 1 },
      ],
      sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }, { terms: [{ at: at(1, 0), coef: 1 }] }],
      keep: [at(0, 0), at(1, 0)],
    });
    const sys = assemble(model).system;
    const freqs = logspace(0.5, 300, 20);
    const H = frf(sys, freqs);
    expect(H.shape).toEqual([20, 2, 2]);

    const got: Cx[] = [];
    const want: Cx[] = [];
    let worst = 0;
    freqs.forEach((f, i) => {
      const w = 2 * Math.PI * f;
      const ZA = cx(kA - w * w * mA, w * cA);
      const ZB = cx(kB + k - w * w * mB, w * cB);
      const expected = cdiv(cx(k * g), cmul(cmul(cx(1, w * tau), ZA), ZB));
      const hBA = entry(H, i, 1, 0);
      got.push(hBA);
      want.push(expected);
      // Per frequency as well (stricter than the aggregate).
      expect(relErrList([hBA], [expected])).toBeLessThanOrEqual(1e-9);
      // One-way: the source does not feel the target.
      const hAB = entry(H, i, 0, 1);
      const hAA = entry(H, i, 0, 0);
      worst = Math.max(worst, cabs(hAB) / cabs(hAA));
      expect(cabs(hAB)).toBeLessThanOrEqual(1e-12 * cabs(hAA));
    });
    const e = relErrList(got, want);
    console.log(`MECH-07 relErr H[B][A] ${e.toExponential(3)}, largest |H[A][B]|/|H[A][A]| ${worst.toExponential(3)}`);
    expect(e).toBeLessThanOrEqual(1e-9);
  });

  it("MECH-08: prepareResponse(...).evaluate(g) equals frf(..., g) to 1e-10 for 3 random gain vectors; results are not aliased", () => {
    const sys = assemble(chainModel(true)).system;
    expect(sys.followers.length).toBe(4);
    const freqs = logspace(0.5, 150, 25);
    const prepared = prepareResponse(sys, freqs);
    expect(Array.from(prepared.freqsHz)).toEqual(freqs);

    // Default gains: the followers' own.
    const e0 = relErrTensor(prepared.evaluate(), frf(sys, freqs));
    expect(e0).toBeLessThanOrEqual(1e-10);

    const rng = createRng(61);
    const gainSets = [0, 1, 2].map(() => Float64Array.from({ length: 4 }, () => -3 + 6 * rng.uniform()));
    for (const gains of gainSets) {
      const P = prepared.evaluate(gains);
      expect(P.shape).toEqual([freqs.length, 4, 1]);
      const e = relErrTensor(P, frf(sys, freqs, gains));
      console.log(`MECH-08 gains [${Array.from(gains, (v) => v.toFixed(3)).join(", ")}]: relErr ${e.toExponential(3)}`);
      expect(e).toBeLessThanOrEqual(1e-10);
    }

    // A second evaluate with other gains does not change the first result's values.
    const first = prepared.evaluate(gainSets[0]);
    const re = Float64Array.from(first.re);
    const im = Float64Array.from(first.im);
    const second = prepared.evaluate(gainSets[1]);
    expect(Array.from(first.re)).toEqual(Array.from(re));
    expect(Array.from(first.im)).toEqual(Array.from(im));
    expect(relErrTensor(second, frf(sys, freqs, gainSets[1]))).toBeLessThanOrEqual(1e-10);
  });

  it("MECH-13: a rigid tie u1 = r u0 reduces two masses to n = 1 with K = k0 + r^2 k1, M = m0 + r^2 m1", () => {
    const m0 = 0.02, m1 = 0.03, k0 = 200, k1 = 150, r = -1.7;
    const model = frameModel({
      nodes: [node(0, 0, 0, onlyFree(0)), node(0.1, 0, 0, onlyFree(0))],
      masses: [
        { node: 0, mass: m0 },
        { node: 1, mass: m1 },
      ],
      springs: [
        { a: at(0, 0), k: k0 },
        { a: at(1, 0), k: k1 },
      ],
      ties: [{ slave: at(1, 0), terms: [{ master: at(0, 0), coef: r }] }],
      drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
      keep: [at(0, 0)],
    });
    const sys = assemble(model).system;
    expect(sys.n).toBe(1);
    const K = k0 + r * r * k1;
    const M = m0 + r * r * m1;
    expect(Math.abs(sys.K[0] - K)).toBeLessThanOrEqual(1e-12 * K);
    expect(Math.abs(sys.M[0] - M)).toBeLessThanOrEqual(1e-12 * M);
  });

  it("MECH-14: a critically damped mass has a double pole at -sqrt(k/m); a lagged follower adds one pole at -1/tau", () => {
    const m = 0.02, k = 300, tau = 4e-3;
    const c = 2 * Math.sqrt(k * m);
    const w0 = Math.sqrt(k / m);
    const base = (withFollower: boolean): FrameModel =>
      frameModel({
        nodes: withFollower ? [node(0, 0, 0, onlyFree(0)), node(0.05, 0, 0, onlyFree(0))] : [node(0, 0, 0, onlyFree(0))],
        masses: [{ node: 0, mass: m }],
        // The stage of the follower is held by a spring to ground only, so it does not act back on the mass.
        springs: withFollower ? [{ a: at(0, 0), k }, { a: at(1, 0), k: 50 }] : [{ a: at(0, 0), k }],
        dampers: [{ a: at(0, 0), c }],
        followers: withFollower ? [{ id: "f", stage: at(1, 0), source: at(0, 0), gain: 1.5, lags: [tau] }] : [],
        drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
        sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
        keep: [at(0, 0)],
      });

    const p0 = poles(stateSpace(assemble(base(false)).system));
    expect(p0.re.length).toBe(2);
    for (let i = 0; i < 2; i++) {
      const d = Math.hypot(p0.re[i] + w0, p0.im[i]);
      console.log(`MECH-14 pole ${i}: ${p0.re[i]} + ${p0.im[i]}i, relative distance ${(d / w0).toExponential(3)}`);
      expect(d).toBeLessThanOrEqual(1e-5 * w0);
    }

    const ss1 = stateSpace(assemble(base(true)).system);
    expect(ss1.nStates).toBe(3);
    const p1 = poles(ss1);
    expect(p1.re.length).toBe(3);
    const lag = -1 / tau;
    const dist = Array.from(p1.re, (re, i) => Math.hypot(re - lag, p1.im[i]));
    const iLag = dist.indexOf(Math.min(...dist));
    expect(dist[iLag]).toBeLessThanOrEqual(1e-9 * Math.abs(lag));
    for (let i = 0; i < 3; i++) {
      if (i === iLag) continue;
      expect(Math.hypot(p1.re[i] + w0, p1.im[i])).toBeLessThanOrEqual(1e-5 * w0);
    }
  });
});
