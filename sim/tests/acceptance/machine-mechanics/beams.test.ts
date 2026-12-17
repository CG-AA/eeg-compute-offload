// Locked acceptance tests, unit machine-mechanics, plan section 6.1: MECH-09, MECH-10, MECH-11, MECH-12.
// Stick superelement against the exact beam, kept modes, gravity (geometric stiffness), force and stress recovery.
import { describe, expect, it } from "vitest";
import {
  assemble,
  beamEndForceRows,
  beamStress,
  exactBeamDynamicStiffness,
  frf,
  pointRows,
} from "../../../src/machine/mechanics";
import type { FrameMaterial, FrameModel } from "../../../src/machine/mechanics";
import {
  FIXED,
  ROD_D,
  ROD_L,
  STEEL,
  at,
  cabs,
  cdiv,
  csub,
  cx,
  entry,
  exactDynStiffnessRef,
  frameModel,
  node,
  onlyFree,
  rowValue,
  section,
} from "./helpers";

const G0 = 9.80665;

describe("machine-mechanics beams", () => {
  // MECH-09 / MECH-10: rod d = 0.5 mm, L = 0.1 m, one end fixed, the other guided (only dof 1 free) with 2 g on it.
  const d = 0.5e-3;
  const L = 0.1;
  const m = 0.002;
  const { A, I } = section(d);
  const EI = STEEL.E * I;
  const rhoA = STEEL.rho * A;
  /** First internal (both ends held) frequency, lambda = 4.7300: 224.7 Hz. */
  const f1 = ((4.730040745 ** 2) / (2 * Math.PI * L * L)) * Math.sqrt(EI / rhoA);
  const guided = (keepModesBelowHz?: number): FrameModel =>
    frameModel({
      nodes: [node(0, 0, 0, FIXED), node(L, 0, 0, onlyFree(1))],
      beams: [{ id: "rod", a: 0, b: 1, diameter: d, material: STEEL }],
      masses: [{ node: 1, mass: m }],
      drivers: [{ at: at(1, 1), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(1, 1), coef: 1 }] }],
      keep: [at(1, 1)],
      ...(keepModesBelowHz === undefined ? {} : { keepModesBelowHz }),
    });
  /** Receptance error against 1 / (D[2][2] - w^2 m), D from exactBeamDynamicStiffness. */
  const receptanceError = (model: ReturnType<typeof assemble>, ratio: number): number => {
    const f = ratio * f1;
    const w = 2 * Math.PI * f;
    const D = exactBeamDynamicStiffness(EI, rhoA, L, w);
    expect(D.length).toBe(16);
    // The oracle itself is checked against an independent port of Appendix A.
    const ref = exactDynStiffnessRef(EI, rhoA, L, w);
    let num = 0;
    let den = 0;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        num += (D[4 * i + j] - ref[i][j]) ** 2;
        den += ref[i][j] ** 2;
      }
    }
    expect(Math.sqrt(num / den)).toBeLessThanOrEqual(1e-8);
    const expected = cdiv(cx(1), cx(D[2 * 4 + 2] - w * w * m));
    const H = frf(model.system, [f]);
    return cabs(csub(entry(H, 0, 0, 0), expected)) / cabs(expected);
  };

  it("MECH-09: guided rod with tip mass, no kept mode, matches the exact beam within 2e-3 at 0.1 and 0.2 f1", () => {
    expect(f1).toBeGreaterThan(224.6);
    expect(f1).toBeLessThan(224.8);
    const asm = assemble(guided());
    expect(asm.system.n).toBe(1);
    for (const ratio of [0.1, 0.2]) {
      const err = receptanceError(asm, ratio);
      console.log(`MECH-09 receptance error at ${ratio} f1: ${err.toExponential(3)}`);
      expect(err).toBeLessThanOrEqual(2e-3);
    }
    const fr = asm.beams[0].firstResonanceHz;
    console.log(`MECH-09 firstResonanceHz ${fr} (analytic ${f1})`);
    expect(Math.abs(fr - f1) / f1).toBeLessThanOrEqual(0.005);
  });

  it("MECH-10: with keepModesBelowHz = 400, within 1e-3 at 0.2 and 0.5 f1 and 2e-3 at 0.8 f1; kept coordinates are modal", () => {
    const asm = assemble(guided(400));
    const sys = asm.system;
    expect([2, 3]).toContain(sys.n);
    expect(sys.coordKind.length).toBe(sys.n);
    expect(sys.coordKind[0]).toBe("primary");
    for (let i = 1; i < sys.n; i++) expect(sys.coordKind[i]).toBe("modal");
    for (const [ratio, tol] of [
      [0.2, 1e-3],
      [0.5, 1e-3],
      [0.8, 2e-3],
    ] as const) {
      const err = receptanceError(asm, ratio);
      console.log(`MECH-10 receptance error at ${ratio} f1: ${err.toExponential(3)} (n = ${sys.n})`);
      expect(err).toBeLessThanOrEqual(tol);
    }
  });

  describe("MECH-11: gravity", () => {
    const dg = 0.4e-3;
    const Lg = 0.08;
    const mg = 0.005;
    const W = mg * G0;
    const massless: FrameMaterial = { E: 200e9, rho: 0, lossFactor: 0 };
    const EIg = massless.E * section(dg).I;
    const k12 = (12 * EIg) / Lg ** 3;

    it("(a) two vertical rods, above and below: axial forces +-mg/2 and lateral stiffness 2 * 12 E I / L^3", () => {
      const model = frameModel({
        nodes: [node(0, 0, 0), node(0, 0, Lg, FIXED), node(0, 0, -Lg, FIXED)],
        beams: [
          { id: "upper", a: 1, b: 0, diameter: dg, material: massless },
          { id: "lower", a: 2, b: 0, diameter: dg, material: massless },
        ],
        masses: [{ node: 0, mass: mg, inertia: [1e-7, 1e-7, 1e-7] }],
        drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
        sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
        keep: [at(0, 0)],
        gravity: [0, 0, -G0],
      });
      const asm = assemble(model);
      expect(Math.abs(asm.beams[0].staticAxial - W / 2)).toBeLessThanOrEqual(1e-6 * (W / 2));
      expect(Math.abs(asm.beams[1].staticAxial + W / 2)).toBeLessThanOrEqual(1e-6 * (W / 2));
      expect(asm.system.n).toBe(1);
      const err = Math.abs(asm.system.K[0] - 2 * k12) / (2 * k12);
      console.log(`MECH-11a K = ${asm.system.K[0]}, 24 E I / L^3 = ${2 * k12}, relative ${err.toExponential(3)}`);
      expect(err).toBeLessThanOrEqual(1e-3);
    });

    it("(b) one hanging rod, mass rotations fixed: lateral stiffness 12 E I / L^3 + 6 m g / (5 L) within 1 %", () => {
      const model = frameModel({
        nodes: [node(0, 0, 0, onlyFree(0, 1, 2)), node(0, 0, Lg, FIXED)],
        beams: [{ id: "upper", a: 1, b: 0, diameter: dg, material: massless }],
        masses: [{ node: 0, mass: mg, inertia: [1e-7, 1e-7, 1e-7] }],
        drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
        sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
        keep: [at(0, 0)],
        gravity: [0, 0, -G0],
      });
      const asm = assemble(model);
      expect(Math.abs(asm.beams[0].staticAxial - W)).toBeLessThanOrEqual(1e-6 * W);
      const expected = k12 + (6 * W) / (5 * Lg);
      const err = Math.abs(asm.system.K[0] - expected) / expected;
      console.log(`MECH-11b K = ${asm.system.K[0]}, expected ${expected}, relative ${err.toExponential(3)}`);
      expect(err).toBeLessThanOrEqual(0.01);
    });
  });

  it("MECH-12: cantilever end forces, stress, Euler load and display points", () => {
    const { I: Ic } = section(ROD_D);
    const EIc = STEEL.E * Ic;
    const model = frameModel({
      nodes: [node(0, 0, 0, FIXED), node(ROD_L, 0, 0)],
      beams: [{ id: "rod", a: 0, b: 1, diameter: ROD_D, material: STEEL, nEl: 4 }],
      drivers: [{ at: at(1, 1), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(1, 1), coef: 1 }] }],
      keep: [at(1, 1)],
    });
    const asm = assemble(model);
    const sys = asm.system;
    expect(sys.n).toBe(1);
    const q = [1 / sys.K[0]]; // static displacement under the 1 N tip load

    // End forces the nodes exert on the beam, local frame (x along a -> b = global X, y = global Y, z = global Z):
    // [Fx Fy Fz Mx My Mz] at a, then at b. Static recovery f = K_e u_e.
    const rows = beamEndForceRows(asm, 0, "local");
    expect(rows.count).toBe(12);
    const fEnd = Array.from({ length: 12 }, (_, r) => rowValue(rows, sys.n, r, q));
    console.log(`MECH-12 end forces ${fEnd.map((v) => v.toExponential(4)).join(", ")}`);
    const expectedEnd = [0, -1, 0, 0, 0, -ROD_L, 0, 1, 0, 0, 0, 0];
    const scale = [1, 1, 1, ROD_L, ROD_L, ROD_L, 1, 1, 1, ROD_L, ROD_L, ROD_L];
    for (let i = 0; i < 12; i++) expect(Math.abs(fEnd[i] - expectedEnd[i])).toBeLessThanOrEqual(1e-6 * scale[i]);
    // Base shear 1 N and base moment L N m.
    expect(Math.abs(Math.abs(fEnd[1]) - 1)).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(Math.abs(fEnd[5]) - ROD_L)).toBeLessThanOrEqual(1e-6 * ROD_L);

    const stress = beamStress(fEnd, ROD_D);
    const sigma = (32 * ROD_L) / (Math.PI * ROD_D ** 3);
    expect(Math.abs(stress.a - sigma)).toBeLessThanOrEqual(1e-6 * sigma);
    expect(Math.abs(stress.b)).toBeLessThanOrEqual(1e-6 * sigma);

    const euler = (Math.PI ** 2 * EIc) / (0.5 * ROD_L) ** 2;
    expect(Math.abs(asm.beams[0].eulerLoad - euler)).toBeLessThanOrEqual(1e-9 * euler);

    // Translations of every node, then every display point (nEl - 1 = 3 points at L/4, L/2, 3L/4).
    expect(asm.displayPoints.length).toBe(3);
    [0.25, 0.5, 0.75].forEach((xi, i) => {
      const p = asm.displayPoints[i];
      expect(Math.abs(p[0] - xi * ROD_L)).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(p[1])).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(p[2])).toBeLessThanOrEqual(1e-12);
    });
    const pr = pointRows(asm);
    expect(pr.count).toBe(3 * (2 + 3));
    const unit = [1];
    expect(Math.abs(rowValue(pr, sys.n, 3 * 1 + 1, unit) - 1)).toBeLessThanOrEqual(1e-6); // tip, uy
    // Static cantilever shape w(x)/w(L) = x^2 (3L - x) / (2 L^3): 11/128, 5/16, 81/128.
    [11 / 128, 5 / 16, 81 / 128].forEach((w, i) => {
      expect(Math.abs(rowValue(pr, sys.n, 3 * (2 + i) + 1, unit) - w)).toBeLessThanOrEqual(1e-6);
    });
    // Mid display point: 5/16.
    expect(Math.abs(rowValue(pr, sys.n, 3 * (2 + 1) + 1, unit) - 5 / 16)).toBeLessThanOrEqual(1e-6);
  });
});
