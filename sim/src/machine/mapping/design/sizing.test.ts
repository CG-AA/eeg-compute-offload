// Sizing identities, default H1 values (plan 4.12 table) and tolerance (plan 4.2, 4.11; addendum E1).
import { describe, expect, it } from "vitest";
import type { DesignParams } from "../../../contracts";
import { RODS } from "../constants";
import { defaultParams } from "../defaults";
import { cmcDynamics } from "../testing/cmc";
import { designMachine } from "../testing/pipeline";
import { fullNetwork } from "./network";
import { linkStickStiffness, rodStiffness, sizeMachine } from "./sizing";
import { applyTolerance } from "./tolerance";

const within = (a: number, b: number, rel: number): boolean => Math.abs(a - b) <= rel * Math.abs(b);

describe("sizing identities", () => {
  for (const idealised of [false, true]) {
    for (const isolation of [1, 0.5, 0]) {
      it(`idealised=${idealised}, isolation=${isolation}`, () => {
        const net = fullNetwork(cmcDynamics());
        const p: DesignParams = { ...defaultParams(), idealised, isolation };
        const { sizing } = sizeMachine(net, p);
        const E = sizing.material.E;
        net.links.forEach((l, k) => {
          const s = sizing.links[k];
          expect(within(s.kLink * Math.abs(s.gain0), Math.abs(s.kc0), 1e-12)).toBe(true);
          expect(Math.sign(s.gain0)).toBe(Math.sign(l.coef));
          // stick from design dimensions equals kLink
          expect(within(linkStickStiffness(E, s.diameter, s.length), s.kLink, 1e-12)).toBe(true);
          // isolation split sums to kLink
          const kp = s.poweredDiameter > 0 ? linkStickStiffness(E, s.built.poweredDiameter, s.length) : 0;
          const kq = s.passiveDiameter > 0 ? linkStickStiffness(E, s.built.passiveDiameter, s.length) : 0;
          expect(within(kp + kq, s.kLink, 1e-12)).toBe(true);
          expect(within(kp, isolation * s.kLink, 1e-12) || (isolation === 0 && kp === 0)).toBe(true);
          if (isolation === 1) expect(s.passiveDiameter).toBe(0);
          if (isolation === 0) expect(s.poweredDiameter).toBe(0);
        });
        sizing.units.forEach((u) => {
          expect(within(u.kIn + u.kSusp, u.kTot, 1e-12)).toBe(true);
          // rod stiffness equals kSusp / 8 (the default design is feasible)
          expect(within(rodStiffness(E, u.built.rodDiameter[0], u.rodLength), u.kSusp / RODS, 1e-12)).toBe(true);
        });
      });
    }
  }

  it("kTot, damping and drive force follow 4.2", () => {
    const net = fullNetwork(cmcDynamics());
    const p = defaultParams();
    const { sizing } = sizeMachine(net, p);
    net.units.forEach((u, i) => {
      expect(within(sizing.units[i].kTot, (p.mass * u.a0) / p.timeScale ** 2, 1e-14)).toBe(true);
      expect(within(sizing.units[i].cNeed, (p.mass * u.a1) / p.timeScale, 1e-14)).toBe(true);
    });
    net.drives.forEach((d, k) => expect(within(sizing.drives[k].forcePerUnit, (p.mass * d.beta * p.metresPerVolt) / p.timeScale ** 2, 1e-14)).toBe(true));
    expect(sizing.sensorScale).toBe(1 / p.metresPerVolt);
  });

  it("lags sum to delay * timeScale (finite bandwidth), one lag of delay * timeScale when idealised", () => {
    const net = fullNetwork(cmcDynamics());
    const p = defaultParams();
    const real = sizeMachine(net, p).sizing;
    const ideal = sizeMachine(net, { ...p, idealised: true }).sizing;
    const tb = 1 / (2 * Math.PI * p.followerBandwidthHz);
    net.links.forEach((l, k) => {
      const lags = real.links[k].lags;
      expect(lags.length).toBe(2);
      expect(lags[1]).toBe(tb);
      expect(within(lags[0] + lags[1], l.delay * p.timeScale, 1e-14)).toBe(true);
      expect(ideal.links[k].lags).toEqual([l.delay * p.timeScale]);
    });
    const none = sizeMachine(fullNetwork(cmcDynamics({ delayModel: "none" })), { ...p, idealised: true }).sizing;
    for (const s of none.links) expect(s.lags).toEqual([]);
    const noneReal = sizeMachine(fullNetwork(cmcDynamics({ delayModel: "none" })), p).sizing;
    for (const s of noneReal.links) expect(s.lags).toEqual([tb]);
  });
});

describe("default H1 values (plan 4.12 table, 1 %)", () => {
  const r = designMachine(cmcDynamics(), defaultParams());
  it("class gains 3.54 and 3.41", () => {
    expect(within(r.sizing.G.intrinsic, 3.54, 0.01)).toBe(true);
    expect(within(r.sizing.G.extrinsic, 3.41, 0.01)).toBe(true);
  });
  it("suspension shares 0.59 to 0.94", () => {
    const s = r.sizing.units.map((u) => u.share);
    expect(within(Math.min(...s), 0.59, 0.01)).toBe(true);
    expect(within(Math.max(...s), 0.94, 0.01)).toBe(true);
  });
  it("rods 0.28 mm x 15.7 to 92.9 mm", () => {
    const L = r.sizing.units.map((u) => u.rodLength);
    expect(within(Math.min(...L), 0.0157, 0.01)).toBe(true);
    expect(within(Math.max(...L), 0.0929, 0.01)).toBe(true);
    for (const u of r.sizing.units) expect(u.rodDiameter).toBeCloseTo(0.28e-3, 15);
  });
  it("link sticks 0.209 to 0.800 mm x 40 mm", () => {
    const d = r.sizing.links.map((l) => l.diameter);
    expect(within(Math.min(...d), 0.209e-3, 0.01)).toBe(true);
    expect(within(Math.max(...d), 0.8e-3, 0.01)).toBe(true);
  });
  it("dampers 10, 1.25, 0.714 N s/m", () => {
    const c = r.sizing.units.map((u) => u.damper);
    for (const [i, want] of [[0, 10], [2, 1.25], [3, 0.714]] as const) expect(within(c[i], want, 0.01)).toBe(true);
  });
  it("every static check passes", () => {
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.checks.filter((c) => c.id === "negative-stiffness").length).toBe(16);
  });
});

describe("thick sticks (G about 1)", () => {
  // The plan's done-when says "6 failing negative-stiffness checks". Six suspensions are negative (the spike's
  // finding: r1.ii, r2.ii, r3.ii, r3.dp, r4.ii, r4.dp); the check limit is a share of 0.10, so the two dp units at
  // share 0.034 fail the check as well: 8 failing checks. Both numbers are asserted.
  it("six negative suspensions; eight failing negative-stiffness checks (limit 0.10)", () => {
    const p = defaultParams();
    const scale = Math.pow(3.5368, 0.25);
    const r = designMachine(cmcDynamics(), { ...p, stick: { ...p.stick, diameter: p.stick.diameter * scale } });
    expect(r.sizing.G.intrinsic).toBeCloseTo(1, 3);
    const negative = r.net.units.filter((_, i) => r.sizing.units[i].kSusp < 0).map((u) => u.id);
    expect(negative).toEqual(["r1.ii", "r2.ii", "r3.ii", "r3.dp", "r4.ii", "r4.dp"]);
    const failing = r.checks.filter((c) => c.id === "negative-stiffness" && !c.ok);
    expect(failing.map((c) => c.partId)).toEqual(["mass:r1.ii", "mass:r1.dp", "mass:r2.ii", "mass:r2.dp", "mass:r3.ii", "mass:r3.dp", "mass:r4.ii", "mass:r4.dp"]);
  });
});

describe("tolerance", () => {
  const net = fullNetwork(cmcDynamics());
  const tolP = (seed: number, isolation = 1): DesignParams => ({ ...defaultParams(), isolation, tolerance: { diameterPct: 0.25, massPct: 1, damperPct: 1, seed } });

  it("deterministic per seed, different between seeds", () => {
    const a = applyTolerance(sizeMachine(net, tolP(1)).sizing);
    const b = applyTolerance(sizeMachine(net, tolP(1)).sizing);
    const c = applyTolerance(sizeMachine(net, tolP(2)).sizing);
    expect(a.units).toEqual(b.units);
    expect(a.links).toEqual(b.links);
    expect(a.units[0].built.lumpedMass).not.toBe(c.units[0].built.lumpedMass);
  });

  it("the same draw count for any isolation: unit draws do not depend on isolation", () => {
    const a = applyTolerance(sizeMachine(net, tolP(5, 1)).sizing);
    const b = applyTolerance(sizeMachine(net, tolP(5, 0.5)).sizing);
    const c = applyTolerance(sizeMachine(net, tolP(5, 0)).sizing);
    for (const s of [b, c]) {
      s.units.forEach((u, i) => {
        expect(u.built.rodDiameter[0] / u.rodDiameter).toBe(a.units[i].built.rodDiameter[0] / a.units[i].rodDiameter);
        expect(u.built.damper / u.damper).toBeCloseTo(a.units[i].built.damper / a.units[i].damper, 14);
      });
    }
    // powered draw at isolation 1 equals powered draw at isolation 0.5 (same position in the stream)
    a.links.forEach((l, k) => expect(b.links[k].built.poweredDiameter / b.links[k].poweredDiameter).toBeCloseTo(l.built.poweredDiameter / l.poweredDiameter, 14));
  });

  it("one diameter draw per unit for all eight rods (addendum E1)", () => {
    const s = applyTolerance(sizeMachine(net, tolP(3)).sizing);
    for (const u of s.units) for (const d of u.built.rodDiameter) expect(d).toBe(u.built.rodDiameter[0]);
    expect(new Set(s.units.map((u) => u.built.rodDiameter[0])).size).toBe(16);
  });

  it("identity at zero percent and in lumped mode", () => {
    const design = sizeMachine(net, { ...defaultParams(), tolerance: { diameterPct: 0, massPct: 0, damperPct: 0, seed: 9 } }).sizing;
    expect(applyTolerance(design)).toEqual(design);
    const lumped = sizeMachine(net, { ...tolP(3), idealised: true }).sizing;
    expect(applyTolerance(lumped)).toBe(lumped);
  });

  it("scatter has the requested relative size", () => {
    // 200 seeds x 16 units: sd of rod diameter ratio near 0.25 %
    const ratios: number[] = [];
    for (let seed = 1; seed <= 200; seed++) {
      const s = applyTolerance(sizeMachine(net, tolP(seed)).sizing);
      for (const u of s.units) ratios.push(u.built.rodDiameter[0] / u.rodDiameter - 1);
    }
    const sd = Math.sqrt(ratios.reduce((a, x) => a + x * x, 0) / ratios.length);
    expect(sd).toBeGreaterThan(0.0023);
    expect(sd).toBeLessThan(0.0027);
  });
});
