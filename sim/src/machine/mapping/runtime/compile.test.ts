// compileMachine and the plant's transfer (plan 4.13, map-runtime done-when): idealised equals the network equation,
// realistic default close to it, every check passes at default, scale invariance, failure paths never throw.
import { describe, expect, it } from "vitest";
import type { CTensor, DesignParams, LimitCheck } from "../../../contracts";
import { PAPER_FREQS_HZ } from "../../../contracts";
import { createRng } from "../../../foundation";
import { defaultParams } from "../defaults";
import { directTransfer } from "../design/direct";
import { fullNetwork } from "../design/network";
import { cmcDynamics, maskedDynamics } from "../testing/cmc";
import { relErr } from "../testing/pipeline";
import type { ReducedBuilder } from "../types";
import { createMachineApi } from "./api";
import { internalOf, isFailed } from "./internal";

const api = createMachineApi();
const FREQS = PAPER_FREQS_HZ;
const ideal = (over: Partial<DesignParams> = {}): DesignParams => ({ ...defaultParams(), idealised: true, ...over });

function transferAt(d: ReturnType<typeof cmcDynamics>, p: DesignParams, knobs?: ArrayLike<number>): CTensor {
  const plant = api.plant(api.compile(d, p));
  if (knobs) plant.setKnobs(knobs);
  return plant.transfer!(FREQS);
}

function allFinite(t: CTensor): boolean {
  for (let i = 0; i < t.re.length; i++) if (!Number.isFinite(t.re[i]) || !Number.isFinite(t.im[i])) return false;
  return true;
}

describe("idealised machine equals the network equation (1e-9)", () => {
  for (let n = 2; n <= 8; n++) {
    for (const delayModel of ["none", "lag"] as const) {
      it(`${n} regions, ${delayModel}, random knobs`, () => {
        const mask = n === 4 ? "H1" : n % 2 === 0 ? "full" : "chain";
        const d = maskedDynamics(n, mask, delayModel);
        const rng = createRng(100 * n + (delayModel === "lag" ? 1 : 0));
        const knobs = Float64Array.from(d.knobs, () => 0.5 * rng.normal());
        const got = transferAt(d, ideal(), knobs);
        const want = directTransfer(fullNetwork(d), knobs, FREQS);
        expect(Array.from(got.shape)).toEqual([FREQS.length, n, n]);
        expect(relErr(got, want)).toBeLessThanOrEqual(1e-9);
      });
    }
  }
});

describe("realistic default design", () => {
  const d = cmcDynamics();
  const c = api.compile(d, defaultParams());

  it("transfer error against the network equation at most 0.006 (plan expects 0.0033)", () => {
    const k = new Float64Array(d.knobs.length);
    const e = relErr(api.plant(c).transfer!(FREQS), directTransfer(fullNetwork(d), k, FREQS));
    expect(e).toBeLessThanOrEqual(0.006);
    expect(e).toBeGreaterThan(1e-4); // the realistic machine is not the ideal one
  });

  it("every check passes, and every dynamic check is present", () => {
    const failing = c.checks.filter((k) => !k.ok).map((k: LimitCheck) => `${k.id}:${k.partId ?? ""} ${k.message}`);
    expect(failing).toEqual([]);
    const ids = new Set(c.checks.map((k) => k.id));
    for (const id of ["stability", "travel", "follower-stroke", "stress", "buckling", "guide-resonance"]) expect(ids.has(id), id).toBe(true);
    expect(c.checks.filter((k) => k.id === "travel").length).toBe(16);
    expect(c.checks.filter((k) => k.id === "follower-stroke").length).toBe(36);
    expect(c.checks.filter((k) => k.id === "stress").length).toBe(164);
  });

  it("dynamic checks are computed once, on the first read of checks (addendum E2)", () => {
    const fresh = api.compile(d, defaultParams());
    const it0 = internalOf(fresh);
    expect(it0.scratch.has("parasitic")).toBe(false);
    const a = fresh.checks;
    expect(fresh.checks).toBe(a);
    expect(it0.scratch.has("parasitic")).toBe(true);
    expect(a.some((k) => k.id === "stability")).toBe(true);
    expect(Object.keys(fresh)).toContain("checks");
  });

  it("Contraption fields: sanitised params, knobs of the dynamics, nodes and parts", () => {
    expect(c.knobs).toBe(d.knobs);
    expect(c.dynamics).toBe(d);
    expect(c.params).toEqual(defaultParams());
    expect(c.nodes.length).toBeGreaterThan(0);
    expect(c.buildSheet.totals).toEqual({ masses: 16, sticks: 164, dampers: 16, followers: 36, sensors: 16, drivers: 4 });
    expect(isFailed(c)).toBe(false);
  });
});

describe("idealised transfer does not depend on the physical scale (1e-9)", () => {
  const d = cmcDynamics();
  const base = transferAt(d, ideal());
  const cases: [string, Partial<DesignParams>][] = [
    ["timeScale 1", { timeScale: 1 }],
    ["timeScale 5", { timeScale: 5 }],
    ["metresPerVolt 1e-7", { metresPerVolt: 1e-7 }],
    ["metresPerVolt 1e-5", { metresPerVolt: 1e-5 }],
    ["mass 0.01", { mass: 0.01 }],
    ["mass 0.1", { mass: 0.1 }],
  ];
  for (const [name, over] of cases) {
    it(name, () => {
      expect(relErr(transferAt(d, ideal(over)), base)).toBeLessThanOrEqual(1e-9);
    });
  }
});

describe("failure paths never throw", () => {
  const d = cmcDynamics();

  it("a reduced builder that throws gives failing assembly and reduced-variant checks and a zero transfer", () => {
    const bad: ReducedBuilder = () => {
      throw new Error("no fit today");
    };
    const m = createMachineApi({ reducedNetwork: bad });
    const c = m.compile(d, { ...defaultParams(), variant: "reduced" });
    const failing = c.checks.filter((k) => !k.ok).map((k) => k.id);
    expect(failing).toContain("assembly");
    expect(failing).toContain("reduced-variant");
    expect(c.checks.find((k) => k.id === "assembly")!.message).toContain("no fit today");
    expect(c.knobs.length).toBe(d.knobs.length);
    const T = m.plant(c).transfer!(FREQS);
    expect(Array.from(T.shape)).toEqual([FREQS.length, 4, 4]);
    expect(allFinite(T)).toBe(true);
    expect(T.re.every((v) => v === 0) && T.im.every((v) => v === 0)).toBe(true);
    // The other play functions work on the dummy machine.
    expect(m.modes(c)).toEqual([]);
    expect(m.physical(c, { driveLevel: 1 }).every((l) => l.rmsDisplacement === 0)).toBe(true);
    const tr = m.simulate(c, { dt: 1e-3, steps: 5, drive: Array.from({ length: 4 }, () => new Float64Array(5).fill(1)) });
    expect(tr.readout.length).toBe(4);
    expect(m.harmonic(c, 10, 0).shape).toEqual([c.nodes.length, 3]);
  });

  it('variant "reduced" without a builder gives a failing reduced-variant check and the full machine', () => {
    const c = api.compile(d, { ...defaultParams(), variant: "reduced", idealised: true });
    const k = c.checks.find((x) => x.id === "reduced-variant");
    expect(k?.ok).toBe(false);
    expect(c.buildSheet.totals.masses).toBe(16);
    expect(relErr(api.plant(c).transfer!(FREQS), directTransfer(fullNetwork(d), new Float64Array(d.knobs.length), FREQS))).toBeLessThanOrEqual(1e-9);
  });

  it("a reduced builder is used for variant reduced, and its checks are kept", () => {
    const builder: ReducedBuilder = (dyn) => ({ net: fullNetwork(dyn), checks: [{ id: "reduced-fit-error", ok: true, value: 0, limit: 0, unit: "-", message: "test" }] });
    const c = createMachineApi({ reducedNetwork: builder }).compile(d, { ...defaultParams(), variant: "reduced" });
    expect(c.checks.some((k) => k.id === "reduced-fit-error")).toBe(true);
    expect(c.checks.some((k) => k.id === "reduced-variant")).toBe(false);
  });

  it("infeasible and bad designs compile, report, and give finite transfers", () => {
    const cases: [Partial<DesignParams>, string][] = [
      [{ mass: 0 }, "params"],
      [{ isolation: 2 }, "params"],
      [{ timeScale: 5 }, "negative-stiffness"],
      [{ stick: { diameter: -1, length: 0.04, material: "steel" } }, "params"],
      [{ stick: { diameter: 0.8e-3, length: 0.04, material: "unobtainium" } }, "material"],
    ];
    for (const [over, id] of cases) {
      let c: ReturnType<typeof api.compile> | undefined;
      expect(() => (c = api.compile(d, { ...defaultParams(), ...over }))).not.toThrow();
      expect(c!.checks.filter((k) => !k.ok).map((k) => k.id)).toContain(id);
      expect(allFinite(api.plant(c!).transfer!(FREQS))).toBe(true);
    }
  });

  it('delay model "pure" is played with lags and flagged', () => {
    const c = api.compile(cmcDynamics({ delayModel: "pure" }), ideal());
    expect(c.checks.find((k) => k.id === "delay-model")?.ok).toBe(false);
    const lag = cmcDynamics({ delayModel: "lag" });
    expect(relErr(api.plant(c).transfer!(FREQS), directTransfer(fullNetwork(lag), new Float64Array(lag.knobs.length), FREQS))).toBeLessThanOrEqual(1e-9);
  });
});
