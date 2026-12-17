import { describe, expect, it } from "vitest";
import { MechanicsError } from "../errors";
import type { Rows } from "../types";
import { frf } from "./response";
import { stateSpace } from "./statespace";
import { discretise, simulate } from "./timestep";
import { fitSine, randomSystem, singleDof } from "./testing";

describe("discretise and simulate", () => {
  it("first-order hold response to a ramp equals the analytic mass-spring-damper response to 1e-9", () => {
    const m = 0.02, k = 300, c = 0.6;
    const sys = singleDof(m, k, c);
    const ss = stateSpace(sys);
    const dt = 1e-3;
    const steps = 3000;
    const u = Float64Array.from({ length: steps }, (_, i) => i * dt); // u(t) = t, exactly piecewise linear
    const out = simulate(sys, ss, discretise(ss, dt), [u], steps);
    // m x'' + c x' + k x = t from rest: x = t/k - c/k^2 + e^(-s t) (A cos wd t + B sin wd t).
    const s = c / (2 * m);
    const wd = Math.sqrt(k / m - s * s);
    const A = c / (k * k);
    const B = (s * A - 1 / k) / wd;
    let num = 0;
    let den = 0;
    for (let i = 0; i < steps; i++) {
      const t = i * dt;
      const x = t / k - c / (k * k) + Math.exp(-s * t) * (A * Math.cos(wd * t) + B * Math.sin(wd * t));
      num += (out.sensors[0][i] - x) ** 2;
      den += x * x;
    }
    const err = Math.sqrt(num / den);
    console.log(`mech-solve ramp: relative error ${err.toExponential(3)}`);
    expect(err).toBeLessThan(1e-9);
  });

  it("a sampled sinusoid shows the (w dt)^2 / 12 gain deficit of first-order hold, within 5 %", () => {
    const m = 0.02;
    const wn = 2 * Math.PI * 20;
    const k = m * wn * wn;
    const c = 2 * 0.5 * Math.sqrt(k * m);
    const sys = singleDof(m, k, c);
    const ss = stateSpace(sys);
    const f = 5;
    const w = 2 * Math.PI * f;
    const dt = 0.1 / w; // w dt = 0.1
    const steps = 20000; // about 32 periods; transients decay as exp(-63 t)
    const u = Float64Array.from({ length: steps }, (_, i) => Math.sin(w * i * dt));
    const out = simulate(sys, ss, discretise(ss, dt), [u], steps);
    const g = fitSine(out.sensors[0], steps / 2, steps, w, dt);
    const H = frf(sys, [f]);
    const ratio = Math.hypot(g.re, g.im) / Math.hypot(H.re[0], H.im[0]);
    const deficit = 1 - ratio;
    const expected = (w * dt) ** 2 / 12;
    console.log(`mech-solve FOH deficit ${deficit.toExponential(4)} against (w dt)^2/12 = ${expected.toExponential(4)}`);
    expect(Math.abs(deficit - expected)).toBeLessThan(0.05 * expected);
    // The deficit is a real factor: no phase change beyond the aliases.
    const phase = Math.atan2(g.im, g.re) - Math.atan2(H.im[0], H.re[0]);
    expect(Math.abs(phase)).toBeLessThan(0.05 * expected);
  });

  it("time stepping of the random system with followers matches frf at a low frequency", () => {
    const sys = randomSystem(11);
    const ss = stateSpace(sys);
    const f = 3;
    const w = 2 * Math.PI * f;
    const dt = 1 / (400 * f);
    const steps = 400 * 40;
    const u0 = Float64Array.from({ length: steps }, (_, i) => Math.sin(w * i * dt));
    const out = simulate(sys, ss, discretise(ss, dt), [u0, new Float64Array(steps)], steps);
    const H = frf(sys, [f]);
    for (let j = 0; j < 3; j++) {
      const g = fitSine(out.sensors[j], steps / 2, steps, w, dt);
      const h = { re: H.re[j * 2], im: H.im[j * 2] };
      expect(Math.hypot(g.re - h.re, g.im - h.im) / Math.hypot(h.re, h.im)).toBeLessThan(1e-3);
    }
  });

  it("zero-order and first-order hold agree for a constant input; recorded rows equal the sensors", () => {
    const sys = randomSystem(4);
    const ss = stateSpace(sys);
    const dt = 2e-3;
    const steps = 50;
    const one = new Float64Array(steps).fill(1);
    const zero = new Float64Array(steps);
    const n = sys.n;
    const nf = sys.followers.length;
    const q = new Float64Array(3 * n);
    sys.sensors.forEach((s, r) => q.set(s, r * n));
    const rows: Rows = { q, y: new Float64Array(3 * nf), count: 3 };
    const a = simulate(sys, ss, discretise(ss, dt, "foh"), [one, zero], steps, { rows });
    const b = simulate(sys, ss, discretise(ss, dt, "zoh"), [one, zero], steps);
    expect(a.rows?.length).toBe(steps * 3);
    for (let k = 0; k < steps; k++) {
      for (let j = 0; j < 3; j++) {
        expect(Math.abs(a.sensors[j][k] - b.sensors[j][k])).toBeLessThan(1e-13 + 1e-10 * Math.abs(b.sensors[j][k]));
        expect(a.rows?.[k * 3 + j]).toBe(a.sensors[j][k]);
      }
    }
    expect(a.xEnd.length).toBe(ss.nStates);
  });

  it("rejects bad steps and inputs with MechanicsError", () => {
    const sys = singleDof(1, 1, 1);
    const ss = stateSpace(sys);
    expect(() => discretise(ss, 0)).toThrow(MechanicsError);
    const disc = discretise(ss, 0.01);
    expect(() => simulate(sys, ss, disc, [], 3)).toThrow(MechanicsError);
    expect(() => simulate(sys, ss, disc, [new Float64Array(2)], 3)).toThrow(MechanicsError);
  });
});
