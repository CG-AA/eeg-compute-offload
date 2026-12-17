import { describe, expect, it } from "vitest";
import { MechanicsError } from "../errors";
import type { Dof, DofMask, FrameMaterial, FrameModel, FrameNode, NodeDof, TieSpec, Vec3 } from "../types";
import { assemble } from "./assemble";
import { beamEndForceRows, beamStaticEndForces, parasiticModes, pointRows } from "./recover";
import { rodSection } from "./section";

const STEEL: FrameMaterial = { E: 200e9, rho: 7850, lossFactor: 0 };
const FIXED: DofMask = [true, true, true, true, true, true];
const G0 = 9.80665;
const at = (node: number, dof: Dof): NodeDof => ({ node, dof });
const onlyFree = (...dofs: Dof[]): DofMask => {
  const m = [true, true, true, true, true, true];
  for (const d of dofs) m[d] = false;
  return [m[0], m[1], m[2], m[3], m[4], m[5]];
};
const nd = (pos: Vec3, fixed?: DofMask): FrameNode => (fixed ? { pos, fixed } : { pos });
const model = (p: Partial<FrameModel> & Pick<FrameModel, "nodes">): FrameModel => ({
  beams: [],
  masses: [],
  springs: [],
  dampers: [],
  ties: [],
  followers: [],
  drivers: [],
  sensors: [],
  keep: "all",
  ...p,
});
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof MechanicsError) return e.code;
    throw e;
  }
  return "none";
};
const relMax = (a: Float64Array, b: Float64Array): number => {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.length; i++) {
    num = Math.max(num, Math.abs(a[i] - b[i]));
    den = Math.max(den, Math.abs(b[i]));
  }
  return num / den;
};

describe("assemble: rigid end offsets", () => {
  it("a beam with offsetB equals the same beam joined through six rigid-arm ties (1e-9), with gravity", () => {
    const o: Vec3 = [0.011, -0.004, 0.007];
    const Lr = 0.05;
    const anchor: Vec3 = [o[0], o[1] + Lr, o[2] + 0.01];
    const mass = { node: 0, mass: 0.02, inertia: [1e-6, 2e-6, 3e-6] as Vec3 };
    const keep = ([0, 1, 2, 3, 4, 5] as Dof[]).map((d) => at(0, d));
    const withOffset = model({
      nodes: [nd([0, 0, 0]), nd(anchor, FIXED)],
      beams: [{ id: "rod", a: 1, b: 0, diameter: 0.6e-3, material: STEEL, offsetB: o }],
      masses: [mass],
      keep,
      gravity: [0, 0, -G0],
    });
    // u_end = u_node + theta x o; rotations equal.
    const arm: TieSpec[] = [
      { slave: at(2, 0), terms: [{ master: at(0, 0), coef: 1 }, { master: at(0, 4), coef: o[2] }, { master: at(0, 5), coef: -o[1] }] },
      { slave: at(2, 1), terms: [{ master: at(0, 1), coef: 1 }, { master: at(0, 5), coef: o[0] }, { master: at(0, 3), coef: -o[2] }] },
      { slave: at(2, 2), terms: [{ master: at(0, 2), coef: 1 }, { master: at(0, 3), coef: o[1] }, { master: at(0, 4), coef: -o[0] }] },
      { slave: at(2, 3), terms: [{ master: at(0, 3), coef: 1 }] },
      { slave: at(2, 4), terms: [{ master: at(0, 4), coef: 1 }] },
      { slave: at(2, 5), terms: [{ master: at(0, 5), coef: 1 }] },
    ];
    const withTies = model({
      nodes: [nd([0, 0, 0]), nd(anchor, FIXED), nd(o)],
      beams: [{ id: "rod", a: 1, b: 2, diameter: 0.6e-3, material: STEEL }],
      masses: [mass],
      ties: arm,
      keep,
      gravity: [0, 0, -G0],
    });
    const a = assemble(withOffset);
    const b = assemble(withTies);
    expect(a.system.n).toBe(6);
    expect(b.system.n).toBe(6);
    expect(relMax(a.system.K, b.system.K)).toBeLessThanOrEqual(1e-9);
    expect(relMax(a.system.M, b.system.M)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(a.beams[0].staticAxial - b.beams[0].staticAxial)).toBeLessThanOrEqual(1e-9 * Math.abs(b.beams[0].staticAxial));
    expect(relMax(a.staticU.subarray(0, 6), b.staticU.subarray(0, 6))).toBeLessThanOrEqual(1e-9);
  });
});

describe("assemble: link stick with a follower stage (plan D-M3)", () => {
  const d = 0.5e-3;
  const L = 0.04;
  const { A, I } = rodSection(d);
  const k3 = (3 * STEEL.E * I) / L ** 3;
  const ms = STEEL.rho * A * L;
  const m0 = 0.02;
  const k0 = 300;
  const linkModel = (): FrameModel =>
    model({
      nodes: [nd([0, 0, 0], onlyFree(0)), nd([0, L, 0], onlyFree(0)), nd([0.1, 0, 0], onlyFree(0))],
      beams: [{ id: "stick", a: 1, b: 0, diameter: d, material: STEEL, releaseB: [true, false, false, true, true, true] }],
      masses: [
        { node: 0, mass: m0 },
        { node: 2, mass: 0.03 },
      ],
      springs: [
        { a: at(0, 0), k: k0 },
        { a: at(2, 0), k: 200 },
      ],
      followers: [{ id: "f", stage: at(1, 0), source: at(2, 0), gain: 2, lags: [1e-3] }],
      drivers: [{ at: at(2, 0), forcePerUnit: 1 }],
      sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
      keep: [at(0, 0), at(2, 0)],
    });

  it("target gains 3 E I / L^3 and 33/140 of the stick mass; the stage couples with -3 E I / L^3 and 39/280 of the stick mass", () => {
    const asm = assemble(linkModel());
    const sys = asm.system;
    expect(sys.n).toBe(2);
    expect(Math.abs(sys.K[0] - (k0 + k3))).toBeLessThanOrEqual(1e-9 * (k0 + k3));
    expect(Math.abs(sys.M[0] - (m0 + (33 / 140) * ms))).toBeLessThanOrEqual(1e-12);
    const f = sys.followers[0];
    expect(Math.abs(f.kq[0] + k3)).toBeLessThanOrEqual(1e-9 * k3);
    expect(Math.abs(f.mq[0] - (39 / 280) * ms)).toBeLessThanOrEqual(1e-12);
    expect(f.kq[1]).toBe(0);
    expect(sys.sources.length).toBe(1);
    expect(Array.from(sys.sources[0])).toEqual([0, 1]);
    expect(asm.beams[0].eulerLoad).toBeCloseTo((Math.PI ** 2 * STEEL.E * I) / (0.699 * L) ** 2, 9);
  });

  it("global end-force rows give the shear along X at the mass end", () => {
    const asm = assemble(linkModel());
    const rows = beamEndForceRows(asm, 0, "global");
    expect(rows.count).toBe(12);
    // End b (row 6 = Fx at b): stick pushed by the mass along X.
    expect(Math.abs(rows.q[6 * 2 + 0] - k3)).toBeLessThanOrEqual(1e-9 * k3);
    expect(Math.abs(rows.y[6] + k3)).toBeLessThanOrEqual(1e-9 * k3);
    // Equilibrium: the X forces at the two ends cancel.
    expect(Math.abs(rows.q[0] + rows.q[6 * 2])).toBeLessThanOrEqual(1e-9 * k3);
  });
});

describe("assemble: condensation through a stage", () => {
  it("a condensed node between a stage and a kept dof: rows, coupling stiffness and coupling mass", () => {
    const k0 = 200;
    const k1 = 40;
    const k2 = 60;
    const m0 = 0.02;
    const m2 = 0.005;
    const asm = assemble(
      model({
        nodes: [nd([0, 0, 0], onlyFree(0)), nd([0, 0.1, 0], onlyFree(0)), nd([0, 0.05, 0], onlyFree(0))],
        masses: [
          { node: 0, mass: m0 },
          { node: 2, mass: m2 },
        ],
        springs: [
          { a: at(0, 0), k: k0 },
          { a: at(1, 0), b: at(2, 0), k: k1 },
          { a: at(2, 0), b: at(0, 0), k: k2 },
        ],
        followers: [{ id: "f", stage: at(1, 0), source: at(0, 0), gain: 1, lags: [] }],
        drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
        sensors: [{ terms: [{ at: at(0, 0), coef: 1 }] }],
        keep: [at(0, 0)],
      }),
    );
    const s = k1 + k2;
    const sys = asm.system;
    expect(sys.K[0]).toBeCloseTo(k0 + (k1 * k2) / s, 10);
    expect(sys.M[0]).toBeCloseTo(m0 + m2 * (k2 / s) ** 2, 14);
    expect(sys.followers[0].kq[0]).toBeCloseTo((-k1 * k2) / s, 10);
    expect(sys.followers[0].mq[0]).toBeCloseTo((m2 * k1 * k2) / (s * s), 14);
    const pr = pointRows(asm);
    expect(pr.count).toBe(9);
    expect(pr.q[3 * 2]).toBeCloseTo(k2 / s, 14); // node 2, X, per q
    expect(pr.y[3 * 2]).toBeCloseTo(k1 / s, 14); // node 2, X, per stage displacement
    expect(pr.y[3 * 1]).toBe(1); // the stage itself
    expect(asm.Uy[6 * 1]).toBe(1);
  });
});

describe("assemble: gravity", () => {
  it("a hanging rod with its own weight: mean axial force and static end forces", () => {
    const d = 0.4e-3;
    const L = 0.08;
    const m = 0.005;
    const { A } = rodSection(d);
    const W = m * G0;
    const wr = STEEL.rho * A * L * G0;
    const asm = assemble(
      model({
        nodes: [nd([0, 0, 0], onlyFree(0, 1, 2)), nd([0, 0, L], FIXED)],
        beams: [{ id: "upper", a: 1, b: 0, diameter: d, material: STEEL }],
        masses: [{ node: 0, mass: m }],
        keep: [at(0, 0)],
        gravity: [0, 0, -G0],
      }),
    );
    expect(asm.beams[0].staticAxial).toBeCloseTo(W + wr / 2, 12);
    const f = beamStaticEndForces(asm, 0);
    // Local x points down (a = top). The top pulls up (-x), the mass pulls down (+x).
    expect(f[0]).toBeCloseTo(-(W + wr), 12);
    expect(f[6]).toBeCloseTo(W, 12);
    // Sag: the mass node moves down by the axial stretch.
    expect(asm.staticU[2]).toBeLessThan(0);
  });
});

describe("assemble: kept modes and parasitic modes", () => {
  it("a mode of a stick that couples to nothing kept is dropped", () => {
    const asm = assemble(
      model({
        nodes: [nd([0, 0, 0], FIXED), nd([0.1, 0, 0], FIXED), nd([0, 0.1, 0], onlyFree(0))],
        beams: [{ id: "idle", a: 0, b: 1, diameter: 0.5e-3, material: STEEL }],
        masses: [{ node: 2, mass: 0.01 }],
        springs: [{ a: at(2, 0), k: 100 }],
        keep: [at(2, 0)],
        keepModesBelowHz: 1e5,
      }),
    );
    expect(asm.system.n).toBe(1);
    expect(asm.system.coordKind).toEqual(["primary"]);
  });

  it("lists the lowest internal mode of each massive beam with its shape on the display points", () => {
    const asm = assemble(
      model({
        nodes: [nd([0, 0, 0], FIXED), nd([0.1, 0, 0], onlyFree(1))],
        beams: [{ id: "rod", a: 0, b: 1, diameter: 0.5e-3, material: STEEL }],
        masses: [{ node: 1, mass: 0.002 }],
        keep: [at(1, 1)],
      }),
    );
    const modes = parasiticModes(asm);
    const beamModes = modes.filter((p) => p.kind === "beam");
    expect(beamModes.length).toBe(1);
    expect(beamModes[0].freqHz).toBe(asm.beams[0].firstResonanceHz);
    const shape = beamModes[0].shape;
    expect(shape.length).toBe(3 * (2 + 3));
    for (let i = 0; i < 6; i++) expect(shape[i]).toBe(0); // ends held
    expect(Math.max(...Array.from(shape, Math.abs))).toBe(1);
    // No condensed dofs: no guide mode.
    expect(modes.filter((p) => p.kind === "guide").length).toBe(0);
  });

  it("idealised (lumped) systems may carry negative springs when nothing is condensed", () => {
    const asm = assemble(
      model({
        nodes: [nd([0, 0, 0], onlyFree(0))],
        masses: [{ node: 0, mass: 0.02 }],
        springs: [{ a: at(0, 0), k: -50 }],
      }),
    );
    expect(asm.system.K[0]).toBe(-50);
  });
});

describe("assemble: MechanicsError cases of 4.6", () => {
  const base = (p: Partial<FrameModel>): FrameModel =>
    model({
      nodes: [nd([0, 0, 0], onlyFree(0)), nd([0.05, 0, 0], onlyFree(0)), nd([0.1, 0, 0], onlyFree(0)), nd([0.2, 0, 0], FIXED)],
      masses: [
        { node: 0, mass: 0.02 },
        { node: 2, mass: 0.01 },
      ],
      springs: [
        { a: at(0, 0), k: 300 },
        { a: at(1, 0), b: at(0, 0), k: 40 },
        { a: at(2, 0), k: 100 },
      ],
      keep: [at(0, 0), at(2, 0)],
      ...p,
    });
  const follower = { id: "f", stage: at(1, 0), source: at(0, 0), gain: 2, lags: [1e-3] };

  it("stage-conflict", () => {
    expect(codeOf(() => assemble(base({ followers: [{ ...follower, stage: at(3, 0) }] })))).toBe("stage-conflict"); // fixed
    expect(codeOf(() => assemble(base({ followers: [follower, { ...follower, id: "g" }] })))).toBe("stage-conflict"); // second stage
    expect(codeOf(() => assemble(base({ followers: [follower], keep: [at(0, 0), at(1, 0)] })))).toBe("stage-conflict"); // kept
    expect(codeOf(() => assemble(base({ followers: [follower], ties: [{ slave: at(1, 0), terms: [{ master: at(0, 0), coef: 1 }] }] })))).toBe("stage-conflict"); // tied
  });

  it("tie-conflict", () => {
    const t1: TieSpec = { slave: at(2, 0), terms: [{ master: at(0, 0), coef: 1 }] };
    const keep = [at(0, 0)];
    expect(codeOf(() => assemble(base({ keep, ties: [t1, { slave: at(1, 0), terms: [{ master: at(2, 0), coef: 1 }] }] })))).toBe("tie-conflict"); // master is a slave
    expect(codeOf(() => assemble(base({ keep, ties: [{ slave: at(3, 0), terms: [{ master: at(0, 0), coef: 1 }] }] })))).toBe("tie-conflict"); // slave fixed
    expect(codeOf(() => assemble(base({ keep, ties: [t1, t1] })))).toBe("tie-conflict"); // slave tied twice
  });

  it("keep-conflict", () => {
    expect(codeOf(() => assemble(base({ keep: [at(0, 0), at(3, 0)] })))).toBe("keep-conflict");
    expect(codeOf(() => assemble(base({ keep: [at(0, 0), at(0, 0)] })))).toBe("keep-conflict");
    expect(codeOf(() => assemble(base({ keep: [at(0, 0), at(2, 0)], ties: [{ slave: at(2, 0), terms: [{ master: at(0, 0), coef: 1 }] }] })))).toBe("keep-conflict");
  });

  it("mechanism: a condensed free node without stiffness, and a gravity system without support", () => {
    expect(codeOf(() => assemble(base({ keep: [at(0, 0)], springs: [{ a: at(0, 0), k: 300 }] })))).toBe("mechanism");
    expect(codeOf(() => assemble(base({ springs: [{ a: at(0, 0), k: 300 }], gravity: [0, 0, -G0] })))).toBe("mechanism");
  });

  it("damping-reference, zero-length, bad-index", () => {
    const lossy: FrameMaterial = { E: 200e9, rho: 7850, lossFactor: 1e-3 };
    const beamModel = (p: Partial<FrameModel>): FrameModel =>
      model({
        nodes: [nd([0, 0, 0], FIXED), nd([0.1, 0, 0])],
        beams: [{ id: "rod", a: 0, b: 1, diameter: 1e-3, material: lossy }],
        keep: [at(1, 1)],
        ...p,
      });
    expect(codeOf(() => assemble(beamModel({})))).toBe("damping-reference");
    expect(codeOf(() => assemble(beamModel({ dampingRefHz: 10 })))).toBe("none");
    expect(codeOf(() => assemble(beamModel({ dampingRefHz: 10, nodes: [nd([0, 0, 0], FIXED), nd([0, 0, 0])] })))).toBe("zero-length");
    expect(codeOf(() => assemble(base({ springs: [{ a: at(7, 0), k: 1 }] })))).toBe("bad-index");
    expect(codeOf(() => assemble(base({ keep: [{ node: 0, dof: 6 as Dof }] })))).toBe("bad-index");
  });
});
