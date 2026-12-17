// defaultParams and sanitiseParams (plan 4.2, 4.13).
import { describe, expect, it } from "vitest";
import type { DesignParams } from "../../../contracts";
import { defaultParams, sanitiseParams } from "../defaults";
import { MATERIALS } from "../materials";

describe("defaultParams", () => {
  it("is the realistic default of 4.13 and a fresh object each call", () => {
    const p = defaultParams();
    expect(p).toEqual({
      variant: "full",
      isolation: 1,
      timeScale: 2,
      metresPerVolt: 1e-6,
      mass: 0.02,
      stick: { diameter: 0.8e-3, length: 0.04, material: "steel" },
      stickDiameterScale: { suspension: 0.35, intrinsic: 1, extrinsic: 0.6 },
      followerBandwidthHz: 2000,
      gravity: true,
      tolerance: { diameterPct: 0, massPct: 0, damperPct: 0, seed: 1 },
      idealised: false,
    });
    p.stick.length = 1;
    expect(defaultParams().stick.length).toBe(0.04);
  });

  it("materials of 4.13", () => {
    expect(Object.keys(MATERIALS).sort()).toEqual(["acrylic", "aluminium", "brass", "cfrp", "steel", "titanium"]);
    expect(MATERIALS.steel).toMatchObject({ E: 200e9, rho: 7850, yield: 1000e6, lossFactor: 2e-4 });
  });
});

describe("sanitiseParams", () => {
  it("leaves a good design unchanged with no check", () => {
    const p = defaultParams();
    const s = sanitiseParams(p);
    expect(s.params).toEqual(p);
    expect(s.checks).toEqual([]);
    expect(s.params).not.toBe(p);
  });

  it("Infinity bandwidth is allowed", () => {
    const s = sanitiseParams({ ...defaultParams(), followerBandwidthHz: Infinity });
    expect(s.params.followerBandwidthHz).toBe(Infinity);
    expect(s.checks).toEqual([]);
  });

  const cases: { name: string; patch: (p: DesignParams) => DesignParams; id: string; check: (q: DesignParams) => void }[] = [
    { name: "mass = 0", patch: (p) => ({ ...p, mass: 0 }), id: "params", check: (q) => expect(q.mass).toBe(0.02) },
    { name: "timeScale NaN", patch: (p) => ({ ...p, timeScale: Number.NaN }), id: "params", check: (q) => expect(q.timeScale).toBe(2) },
    { name: "metresPerVolt -1", patch: (p) => ({ ...p, metresPerVolt: -1 }), id: "params", check: (q) => expect(q.metresPerVolt).toBe(1e-6) },
    { name: "isolation 2", patch: (p) => ({ ...p, isolation: 2 }), id: "params", check: (q) => expect(q.isolation).toBe(1) },
    { name: "isolation -0.5", patch: (p) => ({ ...p, isolation: -0.5 }), id: "params", check: (q) => expect(q.isolation).toBe(0) },
    { name: "stick length Infinity", patch: (p) => ({ ...p, stick: { ...p.stick, length: Infinity } }), id: "params", check: (q) => expect(q.stick.length).toBe(0.04) },
    { name: "stick diameter 0", patch: (p) => ({ ...p, stick: { ...p.stick, diameter: 0 } }), id: "params", check: (q) => expect(q.stick.diameter).toBe(0.8e-3) },
    { name: "suspension scale -1", patch: (p) => ({ ...p, stickDiameterScale: { ...p.stickDiameterScale, suspension: -1 } }), id: "params", check: (q) => expect(q.stickDiameterScale.suspension).toBe(0.35) },
    { name: "unknown material", patch: (p) => ({ ...p, stick: { ...p.stick, material: "unobtainium" } }), id: "material", check: (q) => expect(q.stick.material).toBe("steel") },
    { name: "bandwidth 0", patch: (p) => ({ ...p, followerBandwidthHz: 0 }), id: "params", check: (q) => expect(q.followerBandwidthHz).toBe(2000) },
    { name: "negative tolerance", patch: (p) => ({ ...p, tolerance: { ...p.tolerance, massPct: -1 } }), id: "params", check: (q) => expect(q.tolerance.massPct).toBe(0) },
    { name: "seed 1.5", patch: (p) => ({ ...p, tolerance: { ...p.tolerance, seed: 1.5 } }), id: "params", check: (q) => expect(Number.isInteger(q.tolerance.seed)).toBe(true) },
    { name: "variant bad", patch: (p) => ({ ...p, variant: "half" as unknown as DesignParams["variant"] }), id: "params", check: (q) => expect(q.variant).toBe("full") },
  ];
  for (const c of cases) {
    it(`${c.name}: replaced and reported as a failing "${c.id}" check`, () => {
      const s = sanitiseParams(c.patch(defaultParams()));
      expect(s.checks.length).toBe(1);
      expect(s.checks[0].id).toBe(c.id);
      expect(s.checks[0].ok).toBe(false);
      expect(s.checks[0].message.length).toBeGreaterThan(0);
      c.check(s.params);
    });
  }

  it("never throws on garbage", () => {
    expect(() => sanitiseParams({} as DesignParams)).not.toThrow();
    const s = sanitiseParams({} as DesignParams);
    expect(s.checks.length).toBeGreaterThan(5);
    expect(s.params.mass).toBe(0.02);
  });
});
