// Regressions (review findings, machine-mapping round 1, buildability):
//  1. A link stick ends in an eyelet on the rim of the target body: its modelled free length is stick.length and no
//     part of it lies inside any mass body (before, the last r of every link stick lay inside the solid body and all
//     incoming sticks of a unit crossed at the mass centre).
//  2. The damper vane is part of the moving mass: the steel body is the moving mass less the riding stick mass and
//     less the vane, and the body is sized from that steel mass (before, the body was sized from the full mass and a
//     machine built to the sheet carried up to 4 g more on 8 of 16 units).
import { describe, expect, it } from "vitest";
import type { DesignParams } from "../../../contracts";
import type { Vec3 } from "../../mechanics";
import { assemble } from "../../mechanics";
import { DAMPER, MASS_DENSITY, RODS, TRIM_FRACTION_LINK, TRIM_FRACTION_SUSPENSION } from "../constants";
import { defaultParams } from "../defaults";
import { cmcDynamics, maskedDynamics } from "../testing/cmc";
import { designMachine } from "../testing/pipeline";
import type { DesignResult } from "../testing/pipeline";

const area = (d: number): number => (Math.PI * d * d) / 4;

function bodies(r: DesignResult): { c: Vec3; radius: number }[] {
  return r.net.units.map((u) => {
    const q = r.parts.find((x) => x.id === `mass:${u.id}`)!;
    return { c: r.layout.nodes[q.nodes[0]], radius: q.props.radius };
  });
}

/** How deep a point lies inside a body cylinder (axis X, radius r, length 2 r); <= 0 when outside. */
function depthInside(p: Vec3, b: { c: Vec3; radius: number }): number {
  const radial = b.radius - Math.hypot(p[1] - b.c[1], p[2] - b.c[2]);
  const axial = b.radius - Math.abs(p[0] - b.c[0]);
  return Math.min(radial, axial);
}

describe("link sticks end on the rim of the body", () => {
  const cases: { n: number; mask: "H1" | "full"; isolation: number }[] = [
    { n: 4, mask: "H1", isolation: 1 },
    { n: 4, mask: "H1", isolation: 0.5 },
    { n: 8, mask: "full", isolation: 1 },
  ];
  for (const k of cases) {
    it(`${k.n} regions ${k.mask}, isolation ${k.isolation}: free length = stick length, eyelet on the rim, nothing inside a body`, () => {
      const p: DesignParams = { ...defaultParams(), isolation: k.isolation };
      const r = designMachine(k.mask === "H1" ? cmcDynamics() : maskedDynamics(k.n, k.mask), p);
      const all = bodies(r);
      const model = r.build.model;
      let links = 0;
      r.parts.forEach((q, pi) => {
        if (q.kind !== "stick" || q.id.startsWith("susp:")) return;
        links++;
        const beam = model.beams[r.build.beamOfPart[pi]];
        const a = model.nodes[beam.a].pos;
        const m = model.nodes[beam.b].pos;
        const o = beam.offsetB ?? [0, 0, 0];
        const tip: Vec3 = [m[0] + o[0], m[1] + o[1], m[2] + o[2]];
        const target = all.find((b) => b.c === r.layout.nodes[q.nodes[1]])!;
        // free length is the design length
        expect(Math.hypot(tip[0] - a[0], tip[1] - a[1], tip[2] - a[2]) / p.stick.length).toBeCloseTo(1, 12);
        // eyelet on the cylindrical surface of the target body, at its mid-length
        expect(Math.hypot(o[1], o[2]) / target.radius).toBeCloseTo(1, 12);
        expect(o[0]).toBe(0);
        // no point of the stick (tip excluded) inside any body
        for (let s = 0; s < 400; s++) {
          const t = s / 400;
          const pt: Vec3 = [a[0] + t * (tip[0] - a[0]), a[1] + t * (tip[1] - a[1]), a[2] + t * (tip[2] - a[2])];
          for (const b of all) expect(depthInside(pt, b)).toBeLessThanOrEqual(1e-12);
        }
        // display nodes lie between the clamped end and the eyelet
        for (let t = 1; t <= 3; t++) {
          const dn = r.layout.nodes[q.props.interiorStart + t - 1];
          for (let ax = 0; ax < 3; ax++) expect(dn[ax]).toBeCloseTo(a[ax] + (t / 4) * (tip[ax] - a[ax]), 14);
        }
      });
      expect(links).toBeGreaterThan(0);
    });
  }

  it("the assembled link-stick beams have the design length, so their stiffness is 3 E I / L^3 of the part", () => {
    const r = designMachine(cmcDynamics(), defaultParams());
    const asm = assemble(r.build.model);
    r.parts.forEach((q, pi) => {
      if (q.kind !== "stick" || q.id.startsWith("susp:")) return;
      expect(asm.beams[r.build.beamOfPart[pi]].length / q.props.length).toBeCloseTo(1, 12);
    });
  });
});

describe("the damper vane is part of the moving mass", () => {
  it("frame mode: body + vane + riding stick mass = m; the body is sized from its steel mass; the kernel mass is body + vane", () => {
    const p = defaultParams();
    const r = designMachine(cmcDynamics(), p);
    const rho = r.sizing.material.rho;
    r.net.units.forEach((u, i) => {
      const us = r.sizing.units[i];
      const mass = r.parts.find((x) => x.id === `mass:${u.id}`)!;
      const damper = r.parts.find((x) => x.id === `damper:${u.id}`)!;
      const vane = (us.damper * DAMPER.rho) / (DAMPER.geometry * DAMPER.sigma * DAMPER.B * DAMPER.B);
      let riding = RODS * TRIM_FRACTION_SUSPENSION * rho * area(us.rodDiameter) * us.rodLength;
      r.net.links.forEach((l, k) => {
        if (l.target !== i) return;
        const s = r.sizing.links[k];
        riding += TRIM_FRACTION_LINK * rho * (area(s.poweredDiameter) + area(s.passiveDiameter)) * s.length;
      });
      expect(mass.props.vaneMass).toBeCloseTo(vane, 15);
      expect(damper.props.vaneMass).toBeCloseTo(vane, 15);
      expect((mass.props.bodyMass + vane + riding) / p.mass).toBeCloseTo(1, 12);
      expect(us.lumpedMass).toBeCloseTo(mass.props.bodyMass + vane, 15);
      // the steel cylinder of the sheet weighs the body mass
      const rad = mass.props.radius;
      expect((MASS_DENSITY * Math.PI * rad * rad * mass.props.length) / mass.props.bodyMass).toBeCloseTo(1, 12);
      // the kernel carries body + vane at the node
      expect(r.build.model.masses[i].mass).toBe(us.built.lumpedMass);
      // mass-trim judges the steel body
      const trim = r.checks.find((k) => k.id === "mass-trim" && k.partId === `mass:${u.id}`)!;
      expect(trim.value).toBeCloseTo(mass.props.bodyMass / p.mass, 14);
    });
    // r1.ss carries the largest vane (about 4.0 g of 20 g): its body is about 15.9 g, not 20 g
    const ss = r.parts.find((x) => x.id === "mass:r1.ss")!;
    expect(ss.props.vaneMass).toBeGreaterThan(0.0039);
    expect(ss.props.vaneMass).toBeLessThan(0.0041);
    expect(ss.props.bodyMass).toBeLessThan(0.81 * p.mass);
    expect(ss.props.radius).toBeLessThan(0.0070);
    const row = r.sheet.rows.find((x) => x.partId === "mass:r1.ss")!;
    expect(row.description).toContain("vane");
    expect(row.description).toContain(`${Number((ss.props.bodyMass * 1000).toPrecision(3))} g`);
  });

  it("lumped mode: the kernel mass stays m; the body is m less the vane", () => {
    const p = { ...defaultParams(), idealised: true };
    const r = designMachine(cmcDynamics(), p);
    r.net.units.forEach((u, i) => {
      const mass = r.parts.find((x) => x.id === `mass:${u.id}`)!;
      expect(r.build.model.masses[i].mass).toBe(p.mass);
      expect((mass.props.bodyMass + mass.props.vaneMass) / p.mass).toBeCloseTo(1, 14);
    });
  });
});
