// Locked acceptance tests, unit machine-mechanics, plan section 6.1: MECH-01, MECH-02, MECH-03, MECH-05.
// Criterion M1 (GRAND_PLAN section 8): cantilever tip stiffness and first three bending frequencies within 1 %
// of the analytic values; any passive assembly reciprocal to 1e-9.
import { describe, expect, it } from "vitest";
import { assemble, frf, undampedModes } from "../../../src/machine/mechanics";
import type { BeamSpec, FrameMaterial, FrameModel, NodeDof } from "../../../src/machine/mechanics";
import { FIXED, ROD_D, ROD_L, STEEL, at, cabs, csub, entry, frameModel, node, section } from "./helpers";

const { A, I } = section(ROD_D);
const EI = STEEL.E * I;
const rhoA = STEEL.rho * A;
/** Cantilever bending frequency for eigenvalue parameter lambda [Hz]. */
const bendHz = (lambda: number): number => ((lambda * lambda) / (2 * Math.PI * ROD_L * ROD_L)) * Math.sqrt(EI / rhoA);

/** MECH-01/02 model: 9 nodes along X, node 0 fully fixed, 8 beams of L/8 with nEl = 1, keep "all", 1 N driver and sensor on tip dof 1. */
function cantileverChain(): FrameModel {
  const nodes = Array.from({ length: 9 }, (_, i) => node((i * ROD_L) / 8, 0, 0, i === 0 ? FIXED : undefined));
  const beams: BeamSpec[] = Array.from({ length: 8 }, (_, i) => ({
    id: `b${i}`,
    a: i,
    b: i + 1,
    diameter: ROD_D,
    material: STEEL,
    nEl: 1,
  }));
  return frameModel({
    nodes,
    beams,
    drivers: [{ at: at(8, 1), forcePerUnit: 1 }],
    sensors: [{ terms: [{ at: at(8, 1), coef: 1 }] }],
    keep: "all",
  });
}

describe("machine-mechanics M1 frame benchmarks", () => {
  it("MECH-01: cantilever tip displacement per newton equals L^3 / (3 E I) within 1 %", () => {
    const asm = assemble(cantileverChain());
    const H = frf(asm.system, [1e-3]);
    expect(H.shape).toEqual([1, 1, 1]);
    const expected = ROD_L ** 3 / (3 * EI);
    const err = cabs(csub(entry(H, 0, 0, 0), { re: expected, im: 0 })) / expected;
    console.log(`MECH-01 tip compliance relative error ${err.toExponential(3)}`);
    expect(err).toBeLessThanOrEqual(0.01);
  });

  it("MECH-02: first three bending frequencies (sorted modes 0, 2, 4; each appears twice) within 1 %", () => {
    const asm = assemble(cantileverChain());
    const sys = asm.system;
    const { freqHz } = undampedModes(sys.K, sys.M, sys.n);
    for (let i = 1; i < freqHz.length; i++) expect(freqHz[i]).toBeGreaterThanOrEqual(freqHz[i - 1]);
    const lambdas = [1.8751, 4.6941, 7.8548];
    lambdas.forEach((lambda, k) => {
      const fa = bendHz(lambda);
      // Each bending mode appears twice (bending in the two planes of a round rod).
      for (const idx of [2 * k, 2 * k + 1]) {
        const err = Math.abs(freqHz[idx] - fa) / fa;
        console.log(`MECH-02 mode ${idx}: ${freqHz[idx].toFixed(4)} Hz, analytic ${fa.toFixed(4)} Hz, error ${err.toExponential(3)}`);
        expect(err).toBeLessThanOrEqual(0.01);
      }
    });
  });

  it("MECH-03: one beam with nEl = 8 and kept internal modes gives the first two bending frequencies within 1 %", () => {
    const model = frameModel({
      nodes: [node(0, 0, 0, FIXED), node(ROD_L, 0, 0)],
      beams: [{ id: "rod", a: 0, b: 1, diameter: ROD_D, material: STEEL, nEl: 8 }],
      keep: ([0, 1, 2, 3, 4, 5] as const).map((d) => at(1, d)),
      keepModesBelowHz: 1e6,
      maxModesPerBeam: 12,
    });
    const sys = assemble(model).system;
    const { freqHz } = undampedModes(sys.K, sys.M, sys.n);
    [1.8751, 4.6941].forEach((lambda, k) => {
      const fa = bendHz(lambda);
      for (const idx of [2 * k, 2 * k + 1]) {
        const err = Math.abs(freqHz[idx] - fa) / fa;
        console.log(`MECH-03 mode ${idx}: ${freqHz[idx].toFixed(4)} Hz, analytic ${fa.toFixed(4)} Hz, error ${err.toExponential(3)}`);
        expect(err).toBeLessThanOrEqual(0.01);
      }
    });
  });

  it("MECH-05: a passive 3D frame is reciprocal to 1e-9, with and without condensation", () => {
    const ALU: FrameMaterial = { E: 69e9, rho: 2700, lossFactor: 0.01 };
    const pairs: NodeDof[] = [at(1, 1), at(3, 2), at(4, 0)];
    const build = (keep: FrameModel["keep"]): FrameModel =>
      frameModel({
        // Five nodes, not in one plane; node 0 fixed.
        nodes: [
          node(0, 0, 0, FIXED),
          node(0.1, 0, 0),
          node(0.1, 0.08, 0),
          node(0.1, 0.08, 0.06),
          node(0.18, 0.03, 0.05),
        ],
        beams: [
          { id: "b0", a: 0, b: 1, diameter: 3e-3, material: STEEL },
          { id: "b1", a: 1, b: 2, diameter: 2.5e-3, material: ALU },
          { id: "b2", a: 2, b: 3, diameter: 2e-3, material: STEEL },
          { id: "b3", a: 1, b: 4, diameter: 2e-3, material: ALU },
        ],
        masses: [{ node: 3, mass: 0.01, inertia: [2e-6, 3e-6, 1.5e-6] }],
        springs: [{ a: at(2, 0), b: at(4, 0), k: 500 }],
        dampers: [{ a: at(2, 2), b: at(4, 2), c: 0.3 }],
        drivers: pairs.map((p) => ({ at: p, forcePerUnit: 1 })),
        sensors: pairs.map((p) => ({ terms: [{ at: p, coef: 1 }] })),
        keep,
        dampingRefHz: 50,
      });

    const full = assemble(build("all"));
    const f1 = undampedModes(full.system.K, full.system.M, full.system.n).freqHz[0];
    expect(f1).toBeGreaterThan(0);
    const freqs = [0.02, 0.1, 0.2, 0.35, 0.5].map((r) => r * f1);

    for (const [label, asm] of [
      ["keep all", full],
      ["keep three dofs", assemble(build(pairs))],
    ] as const) {
      const H = frf(asm.system, freqs);
      expect(H.shape).toEqual([freqs.length, 3, 3]);
      let worst = 0;
      for (let f = 0; f < freqs.length; f++) {
        let maxAbs = 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) maxAbs = Math.max(maxAbs, cabs(entry(H, f, i, j)));
        expect(maxAbs).toBeGreaterThan(0);
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            const d = cabs(csub(entry(H, f, i, j), entry(H, f, j, i)));
            worst = Math.max(worst, d / maxAbs);
            expect(d).toBeLessThanOrEqual(1e-9 * maxAbs);
          }
        }
      }
      console.log(`MECH-05 ${label}: largest asymmetry / max|H| = ${worst.toExponential(3)}`);
    }
  });
});
