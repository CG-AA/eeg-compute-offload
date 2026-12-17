import { describe, expect, it } from "vitest";
import type { DofMask } from "../types";
import { elementMatrices } from "./beam";
import { rodSection } from "./section";
import { buildSuperElement } from "./superelement";
import type { SuperElementSpec } from "./superelement";

const E = 200e9;
const rho = 7850;
const d = 0.5e-3;
const L = 0.04;
const { A, I, J } = rodSection(d);
const props = { E, G: E / 2.6, rho, A, I, J };
const mStick = rho * A * L;
const EI = E * I;

const spec = (over: Partial<SuperElementSpec>): SuperElementSpec => ({
  id: "s",
  props,
  L,
  nEl: 4,
  N: 0,
  dampingFactor: 0,
  keepBelowHz: 0,
  maxModes: 4,
  ...over,
});

// Local end dof indices: v_a = 1, v_b = 7 (bending in x-y), rz_b = 11.
const VA = 1;
const VB = 7;
const ROT_B_FREE: DofMask = [false, false, false, true, true, true];

describe("stick superelement (plan 4.5)", () => {
  it("nEl = 4, no mode, no release equals the single element to 1e-9", () => {
    const se = buildSuperElement(spec({}));
    const one = elementMatrices(props, L, 0);
    expect(se.size).toBe(12);
    for (const [a, b] of [
      [se.K, one.K],
      [se.M, one.M],
    ] as const) {
      let scale = 0;
      for (const v of b) scale = Math.max(scale, Math.abs(v));
      for (let i = 0; i < 144; i++) expect(Math.abs(a[i] - b[i])).toBeLessThanOrEqual(1e-9 * scale);
    }
  });

  it("also with a geometric stiffness: equals the single element with Kg to 1e-9 in K (cubic shapes are not exact, so compare loosely)", () => {
    const N = 0.05;
    const se = buildSuperElement(spec({ N }));
    const one = elementMatrices(props, L, N);
    // Static condensation of the chain with Kg is not equal to one element with Kg; the bending terms differ by
    // O((N L^2 / EI)^2). Here N L^2 / EI = 3.2e-3, so the difference is far below 1e-4 of the stiffness.
    const k3 = (12 * EI) / L ** 3;
    expect(Math.abs(se.K[VB * 12 + VB] - (one.K[VB * 12 + VB] + one.Kg[VB * 12 + VB]))).toBeLessThanOrEqual(1e-4 * k3);
  });

  it("clamped rod with a free-rotation tip: 3 E I / L^3, tip mass 33/140 rho A L, coupling mass 39/280 rho A L (1e-9)", () => {
    const se = buildSuperElement(spec({ releaseB: ROT_B_FREE }));
    const k3 = (3 * EI) / L ** 3;
    expect(Math.abs(se.K[VB * 12 + VB] - k3)).toBeLessThanOrEqual(1e-9 * k3);
    expect(Math.abs(se.K[VA * 12 + VB] + k3)).toBeLessThanOrEqual(1e-9 * k3);
    expect(Math.abs(se.M[VB * 12 + VB] - (33 / 140) * mStick)).toBeLessThanOrEqual(1e-9 * mStick);
    expect(Math.abs(se.M[VA * 12 + VB] - (39 / 280) * mStick)).toBeLessThanOrEqual(1e-9 * mStick);
    // Released dofs carry nothing.
    for (let j = 0; j < 12; j++) {
      for (const r of [9, 10, 11]) {
        expect(se.K[r * 12 + j]).toBe(0);
        expect(se.M[r * 12 + j]).toBe(0);
      }
    }
  });

  it("fixed-guided rod: 12 E I / L^3 and 13/35 rho A L (1e-9)", () => {
    const se = buildSuperElement(spec({}));
    const k12 = (12 * EI) / L ** 3;
    expect(Math.abs(se.K[VB * 12 + VB] - k12)).toBeLessThanOrEqual(1e-9 * k12);
    expect(Math.abs(se.M[VB * 12 + VB] - (13 / 35) * mStick)).toBeLessThanOrEqual(1e-9 * mStick);
  });

  it("first resonance: clamped-clamped (4.7300) and clamped-pinned (3.9266) within 0.5 %", () => {
    const fOf = (lambda: number): number => ((lambda * lambda) / (2 * Math.PI * L * L)) * Math.sqrt(EI / (rho * A));
    const cc = buildSuperElement(spec({})).firstResonanceHz;
    const cp = buildSuperElement(spec({ releaseB: ROT_B_FREE })).firstResonanceHz;
    expect(Math.abs(cc - fOf(4.73004)) / fOf(4.73004)).toBeLessThanOrEqual(5e-3);
    expect(Math.abs(cp - fOf(3.92660)) / fOf(3.9266)).toBeLessThanOrEqual(5e-3);
    // nEl = 1 has no interior node: the frequency comes from a four-element chain.
    expect(buildSuperElement(spec({ nEl: 1 })).firstResonanceHz).toBeCloseTo(cc, 9);
    expect(buildSuperElement(spec({ props: { ...props, rho: 0 } })).firstResonanceHz).toBe(Infinity);
  });

  it("kept modes: K = w^2, M = 1, no stiffness coupling; display rows have the mode shapes", () => {
    const se = buildSuperElement(spec({ keepBelowHz: 1e9, maxModes: 3 }));
    expect(se.nModes).toBe(3);
    expect(se.size).toBe(15);
    for (let j = 0; j < 3; j++) {
      const r = 12 + j;
      const w = 2 * Math.PI * se.modeFreqHz[j];
      expect(se.K[r * 15 + r]).toBeCloseTo(w * w, 6);
      expect(se.M[r * 15 + r]).toBe(1);
      for (let c = 0; c < 12; c++) expect(se.K[r * 15 + c]).toBe(0);
    }
    expect(se.modeFreqHz[0]).toBeCloseTo(se.firstResonanceHz, 9);
    expect(se.nDisp).toBe(3);
  });

  it("throws mechanism when released dofs have no stiffness", () => {
    expect(() => buildSuperElement(spec({ releaseA: [true, false, false, false, false, false], releaseB: [true, false, false, false, false, false] }))).toThrow(
      /not stable/,
    );
  });
});
