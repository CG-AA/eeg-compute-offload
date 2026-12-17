// Parts and build sheet (plan 4.11), static checks (plan 4.12), and the part conventions of addendum E3.
import { describe, expect, it } from "vitest";
import { defaultParams } from "../defaults";
import { cmcDynamics } from "../testing/cmc";
import { designMachine } from "../testing/pipeline";
import { damperFraction, stickResonanceHz } from "./parts";

describe("parts of the default H1 machine", () => {
  const r = designMachine(cmcDynamics(), defaultParams());
  const nodes = r.layout.nodes;

  it("build-sheet totals 16 / 164 / 16 / 36 / 16 / 4", () => {
    expect(r.sheet.totals).toEqual({ masses: 16, sticks: 164, dampers: 16, followers: 36, sensors: 16, drivers: 4 });
  });

  it("ids unique, node indices in range, props finite", () => {
    const ids = r.parts.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of r.parts) {
      expect(q.nodes.length).toBeGreaterThan(0);
      for (const i of q.nodes) expect(Number.isInteger(i) && i >= 0 && i < nodes.length).toBe(true);
      for (const [k, v] of Object.entries(q.props)) expect(Number.isFinite(v), `${q.id}.${k}`).toBe(true);
    }
  });

  it("sticks: two ends, three consecutive interior display nodes, all distinct", () => {
    const sticks = r.parts.filter((q) => q.kind === "stick");
    expect(sticks.length).toBe(164);
    sticks.forEach((q, i) => {
      expect(q.nodes.length).toBe(2);
      expect(q.props.interiorCount).toBe(3);
      expect(q.props.interiorStart).toBe(r.layout.structuralCount + 3 * i);
      expect(q.material).toBe("steel");
    });
    expect(sticks[sticks.length - 1].props.interiorStart + 3).toBe(nodes.length);
  });

  it("followers list [stage, stage mount, source mass]; frames have 8 corners", () => {
    const massNode = new Map(r.parts.filter((q) => q.kind === "mass").map((q) => [q.population, q.nodes[0]]));
    const followers = r.parts.filter((q) => q.kind === "follower");
    expect(followers.length).toBe(36);
    for (const q of followers) {
      const k = Number(q.id.slice("follower:L".length));
      const l = r.net.links[k];
      expect(q.nodes).toEqual([r.layout.stageNode[k], r.layout.stageMount[k], massNode.get(r.net.units[l.source].population)]);
      expect(q.link).toBe(l.link);
      expect(q.props.gain).toBe(r.sizing.links[k].gain0);
      expect(q.props.bandwidthHz).toBe(2000);
    }
    for (const q of r.parts.filter((x) => x.kind === "frame")) expect(q.nodes.length).toBe(8);
  });

  it("closed forms of stick props", () => {
    const q = r.parts.find((x) => x.id === "susp:r1.ss:0")!;
    const E = 200e9, rho = 7850;
    const d = q.props.diameter, L = q.props.length;
    expect(q.props.stiffness).toBeCloseTo((12 * E * Math.PI * d ** 4) / 64 / L ** 3, 10);
    expect(q.props.firstResonanceHz).toBeCloseTo(((4.73 ** 2) / (2 * Math.PI * L * L)) * Math.sqrt((E * d * d) / (16 * rho)), 6);
    expect(stickResonanceHz(3.9266, E, rho, 1e-3, 0.04)).toBeCloseTo(((3.9266 ** 2) / (2 * Math.PI * 0.0016)) * Math.sqrt((E * 1e-6) / (16 * rho)), 6);
    // the vane fraction of the ss damper is 0.20 (plan 4.12 table)
    expect(damperFraction(10, 0.02)).toBeCloseTo(0.2009, 3);
  });

  it("suspension rods of a unit form one row with quantity 8; every row has a description and a function", () => {
    const rows = r.sheet.rows;
    const susp = rows.filter((x) => x.partId.startsWith("susp:"));
    expect(susp.length).toBe(16);
    for (const x of susp) expect(x.quantity).toBe(8);
    for (const x of rows) {
      expect(x.description.trim().length).toBeGreaterThan(0);
      expect(typeof x.props.function).toBe("string");
      for (const v of Object.values(x.props)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    }
    const f = rows.find((x) => x.kind === "follower")!;
    expect(f.description).toMatch(/^Follower stage L\d+ \(piezo/);
  });

  it("static checks: one negative-stiffness and one mass-trim per unit, two per stick, one per damper, one delay-model", () => {
    const count = (id: string) => r.checks.filter((c) => c.id === id).length;
    expect(count("negative-stiffness")).toBe(16);
    expect(count("mass-trim")).toBe(16);
    expect(count("slenderness")).toBe(164);
    expect(count("stick-resonance")).toBe(164);
    expect(count("damper")).toBe(16);
    expect(count("delay-model")).toBe(1);
    expect(r.checks.every((c) => c.ok)).toBe(true);
  });
});

describe("isolation and delay model", () => {
  it("isolation 0.5: 128 rods + 36 powered + 36 passive sticks, 36 levers, 36 followers", () => {
    const r = designMachine(cmcDynamics(), { ...defaultParams(), isolation: 0.5 });
    expect(r.sheet.totals.sticks).toBe(200);
    expect(r.parts.filter((q) => q.kind === "lever").length).toBe(36);
    expect(r.sheet.totals.followers).toBe(36);
    for (const q of r.parts.filter((x) => x.kind === "lever")) expect(q.nodes[1]).toBe(r.layout.leverNode[Number(q.id.slice("lever:L".length))]);
  });

  it("isolation 0: no follower, 36 passive sticks", () => {
    const r = designMachine(cmcDynamics(), { ...defaultParams(), isolation: 0 });
    expect(r.sheet.totals.followers).toBe(0);
    expect(r.sheet.totals.sticks).toBe(164);
    expect(r.parts.some((q) => q.id.startsWith("pstick:"))).toBe(true);
    expect(r.build.model.followers.length).toBe(0);
    expect(r.build.model.ties.length).toBe(36);
  });

  it('delay model "pure" fails the delay-model check, others pass', () => {
    const pure = designMachine(cmcDynamics({ delayModel: "pure" }), defaultParams());
    const c = pure.checks.find((x) => x.id === "delay-model")!;
    expect(c.ok).toBe(false);
    expect(c.value).toBe(0.008);
    expect(designMachine(cmcDynamics({ delayModel: "none" }), defaultParams()).checks.find((x) => x.id === "delay-model")!.ok).toBe(true);
  });

  it("time scale 5 is infeasible: negative-stiffness fails, geometry stays finite", () => {
    const r = designMachine(cmcDynamics(), { ...defaultParams(), timeScale: 5 });
    expect(r.checks.some((c) => c.id === "negative-stiffness" && !c.ok)).toBe(true);
    for (const v of r.layout.nodes) for (const x of v) expect(Number.isFinite(x)).toBe(true);
    for (const q of r.parts) for (const v of Object.values(q.props)) expect(Number.isFinite(v)).toBe(true);
  });

  it("real time fails the damper check (vane 0.40 of the moving mass)", () => {
    const r = designMachine(cmcDynamics(), { ...defaultParams(), timeScale: 1 });
    const c = r.checks.filter((x) => x.id === "damper" && !x.ok);
    expect(c.length).toBe(8); // the ss and sp dampers of four regions
    expect(c[0].value).toBeCloseTo(0.4, 1);
  });
});
