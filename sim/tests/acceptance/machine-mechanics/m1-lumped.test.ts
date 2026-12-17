// Locked acceptance tests, unit machine-mechanics, plan section 6.1: MECH-04, MECH-06.
// Criterion M1 (GRAND_PLAN section 8): single mass-spring-damper response exact to 1e-9; time stepping agrees
// with frequency response to 1 % on a multi-mass system.
import { describe, expect, it } from "vitest";
import { assemble, discretise, frf, prepareResponse, simulate, stateSpace } from "../../../src/machine/mechanics";
import { at, cabs, cdiv, chainModel, csub, cx, entry, fitSine, frameModel, logspace, node, onlyFree, relErrList } from "./helpers";
import type { Cx } from "./helpers";

describe("machine-mechanics M1 lumped benchmarks", () => {
  it("MECH-04: single mass-spring-damper equals 1 / (k - w^2 m + i w c) to 1e-9, through frf and prepareResponse", () => {
    const m = 0.02;
    const k = 300;
    const c = 2;
    const model = frameModel({
      nodes: [node(0, 0, 0, onlyFree(0))],
      masses: [{ node: 0, mass: m }],
      springs: [{ a: at(0, 0), k }],
      dampers: [{ a: at(0, 0), c }],
      drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
    });
    const sys = assemble(model).system;
    const freqs = logspace(0.5, 200, 20);
    const expected: Cx[] = freqs.map((f) => {
      const w = 2 * Math.PI * f;
      return cdiv(cx(1), cx(k - w * w * m, w * c));
    });

    const H = frf(sys, freqs);
    expect(H.shape).toEqual([20, 1, 1]);
    const e1 = relErrList(
      freqs.map((_, i) => entry(H, i, 0, 0)),
      expected,
    );
    const P = prepareResponse(sys, freqs).evaluate();
    expect(P.shape).toEqual([20, 1, 1]);
    const e2 = relErrList(
      freqs.map((_, i) => entry(P, i, 0, 0)),
      expected,
    );
    console.log(`MECH-04 relErr frf ${e1.toExponential(3)}, prepareResponse ${e2.toExponential(3)}`);
    expect(e1).toBeLessThanOrEqual(1e-9);
    expect(e2).toBeLessThanOrEqual(1e-9);
  });

  it("MECH-06: first-order-hold time stepping of a 4-mass chain with a follower matches frf within 1 % for every sensor", () => {
    const sys = assemble(chainModel(false)).system;
    expect(sys.followers.length).toBe(1);
    const ss = stateSpace(sys);
    const perPeriod = 200;
    const periods = 400;
    const fitPeriods = 100;
    for (const f of [3, 11, 27]) {
      const dt = 1 / (perPeriod * f);
      const steps = periods * perPeriod;
      const w = 2 * Math.PI * f;
      const u = new Float64Array(steps);
      for (let k = 0; k < steps; k++) u[k] = Math.sin(w * k * dt);
      const disc = discretise(ss, dt);
      const out = simulate(sys, ss, disc, [u], steps);
      expect(out.sensors.length).toBe(4);
      const H = frf(sys, [f]);
      for (let j = 0; j < 4; j++) {
        expect(out.sensors[j].length).toBeGreaterThanOrEqual(steps);
        const g = fitSine(out.sensors[j], steps - fitPeriods * perPeriod, steps, w, dt);
        const h = entry(H, 0, j, 0);
        const err = cabs(csub(g, h)) / cabs(h);
        console.log(`MECH-06 f = ${f} Hz, sensor ${j}: relative error ${err.toExponential(3)}`);
        expect(err).toBeLessThanOrEqual(0.01);
      }
    }
  });
});
