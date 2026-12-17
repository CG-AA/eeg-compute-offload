// Locked acceptance tests, unit machine-mechanics, plan section 6.1: MECH-15, MECH-16.
// Ill-posed models raise MechanicsError with the stated codes; the pinwheel guide of plan 4.10.
import { describe, expect, it } from "vitest";
import { MechanicsError, assemble, parasiticModes } from "../../../src/machine/mechanics";
import type { BeamSpec, FrameMaterial, FrameModel, FrameNode, Vec3 } from "../../../src/machine/mechanics";
import { FIXED, ROD_D, ROD_L, at, frameModel, node, onlyFree, section } from "./helpers";

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(MechanicsError);
    return (e as MechanicsError).code;
  }
  throw new Error("expected assemble to throw a MechanicsError, it returned normally");
}

describe("machine-mechanics assembly", () => {
  it("MECH-15: ill-posed models throw MechanicsError with codes stage-conflict, mechanism, damping-reference", () => {
    // (1) A follower's stage dof is also listed in `keep`.
    const stageKept = frameModel({
      nodes: [node(0, 0, 0, onlyFree(0)), node(0.05, 0, 0, onlyFree(0))],
      masses: [{ node: 0, mass: 0.02 }],
      springs: [
        { a: at(0, 0), k: 300 },
        { a: at(1, 0), b: at(0, 0), k: 40 },
      ],
      followers: [{ id: "f", stage: at(1, 0), source: at(0, 0), gain: 2, lags: [1e-3] }],
      drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
      keep: [at(0, 0), at(1, 0)],
    });
    expect(codeOf(() => assemble(stageKept))).toBe("stage-conflict");

    // (2) A free node with a mass and no stiffness whose dofs are not kept (so they are condensed).
    const mechanism = frameModel({
      nodes: [node(0, 0, 0, onlyFree(0)), node(0.05, 0, 0)],
      masses: [
        { node: 0, mass: 0.02 },
        { node: 1, mass: 0.01 },
      ],
      springs: [{ a: at(0, 0), k: 300 }],
      drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
      keep: [at(0, 0)],
    });
    expect(codeOf(() => assemble(mechanism))).toBe("mechanism");

    // (3) A positive loss factor without dampingRefHz.
    const lossy: FrameMaterial = { E: 200e9, rho: 7850, lossFactor: 0.01 };
    const noRef = frameModel({
      nodes: [node(0, 0, 0, FIXED), node(ROD_L, 0, 0)],
      beams: [{ id: "rod", a: 0, b: 1, diameter: ROD_D, material: lossy }],
      drivers: [{ at: at(1, 1), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(1, 1), coef: 1 }] }],
      keep: [at(1, 1)],
    });
    expect(codeOf(() => assemble(noRef))).toBe("damping-reference");
  });

  describe("MECH-16: pinwheel guide of plan 4.10", () => {
    const m = 0.02;
    const r = 7.4e-3;
    const d = 0.3e-3;
    const L = 0.1;
    const E = 200e9;
    const massless: FrameMaterial = { E, rho: 0, lossFactor: 0 };
    const { A, I } = section(d);
    /** Rod j = 0..7: plane sx = +1 for j < 4, -1 for j >= 4; (direction, tangent) pairs of plan 4.10. */
    const PAIRS: readonly [Vec3, Vec3][] = [
      [
        [0, 1, 0],
        [0, 0, 1],
      ],
      [
        [0, -1, 0],
        [0, 0, -1],
      ],
      [
        [0, 0, 1],
        [0, -1, 0],
      ],
      [
        [0, 0, -1],
        [0, 1, 0],
      ],
    ];
    const guide = (tangential: boolean): FrameModel => {
      const nodes: FrameNode[] = [node(0, 0, 0)];
      const beams: BeamSpec[] = [];
      for (let j = 0; j < 8; j++) {
        const sx = j < 4 ? 1 : -1;
        const [dir, tan] = PAIRS[j % 4];
        const t = tangential ? r : 0;
        const o: Vec3 = [sx * r + t * tan[0], t * tan[1], t * tan[2]];
        nodes.push(node(o[0] + L * dir[0], o[1] + L * dir[1], o[2] + L * dir[2], FIXED));
        beams.push({ id: `rod${j}`, a: j + 1, b: 0, diameter: d, material: massless, offsetB: o });
      }
      return frameModel({
        nodes,
        beams,
        masses: [{ node: 0, mass: m, inertia: [(m * r * r) / 2, (7 * m * r * r) / 12, (7 * m * r * r) / 12] }],
        drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
        sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
        keep: [at(0, 0)],
      });
    };

    it("stiffness 96 E I / L^3 and mass m along X; five guide modes, lowest two at sqrt((4 E A / L + 48 E I / L^3) / m) / 2 pi, none below 800 Hz", () => {
      const asm = assemble(guide(true));
      const sys = asm.system;
      expect(sys.n).toBe(1);
      const kx = (96 * E * I) / L ** 3;
      expect(Math.abs(sys.K[0] - kx)).toBeLessThanOrEqual(1e-9 * kx);
      expect(Math.abs(sys.M[0] - m)).toBeLessThanOrEqual(1e-12 * m);

      const modes = parasiticModes(asm);
      const guideModes = modes.filter((p) => p.kind === "guide").sort((a, b) => a.freqHz - b.freqHz);
      // rho = 0: no internal beam modes.
      expect(modes.filter((p) => p.kind === "beam").length).toBe(0);
      expect(guideModes.length).toBe(5);
      console.log(`MECH-16 guide modes [Hz]: ${guideModes.map((p) => p.freqHz.toFixed(2)).join(", ")}`);
      const fLat = Math.sqrt(((4 * E * A) / L + (48 * E * I) / L ** 3) / m) / (2 * Math.PI); // 846 Hz
      for (const p of guideModes.slice(0, 2)) expect(Math.abs(p.freqHz - fLat)).toBeLessThanOrEqual(1e-3 * fLat);
      for (const p of guideModes) expect(p.freqHz).toBeGreaterThanOrEqual(800);
      for (const p of guideModes) {
        expect(p.shape.length).toBe(3 * (asm.model.nodes.length + asm.displayPoints.length));
        const largest = Math.max(...Array.from(p.shape, Math.abs));
        expect(Math.abs(largest - 1)).toBeLessThanOrEqual(1e-12);
      }
    });

    it("without the tangential part of the offsets there is a guide mode below 40 Hz", () => {
      const asm = assemble(guide(false));
      const guideModes = parasiticModes(asm).filter((p) => p.kind === "guide");
      const lowest = Math.min(...guideModes.map((p) => p.freqHz));
      console.log(`MECH-16 radial spiders: lowest guide mode ${lowest.toFixed(2)} Hz`);
      expect(lowest).toBeLessThan(40);
    });
  });
});
