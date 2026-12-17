// Unit tests of package map-reduced (docs/plans/machine.md 4.15 and the package's done-when list in section 5).
import { describe, expect, it } from "vitest";
import type { CTensor, DesignParams, RequiredDynamics } from "../../../contracts";
import { assemble, frf } from "../../mechanics";
import { defaultParams, sanitiseParams } from "../defaults";
import { staticChecks } from "../design/checks";
import { directTransfer } from "../design/direct";
import { buildFrame } from "../design/framebuild";
import { layoutMachine } from "../design/layout";
import { fullNetwork, knobFactors, priorMeans } from "../design/network";
import { buildParts, buildSheet } from "../design/parts";
import { sizeMachine } from "../design/sizing";
import { applyTolerance } from "../design/tolerance";
import { chainPairs, cmcDynamics, fullPairs } from "../testing/cmc";
import type { NetworkSpec } from "../types";
import { buildReducedNetwork, fitReduced, fitReducedDetailed, reducedFitFreqs, reducedPairs } from "./fit";
import { reducedNetwork } from "./index";

function relErr(a: CTensor, b: CTensor): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    num += (a.re[i] - b.re[i]) ** 2 + (a.im[i] - b.im[i]) ** 2;
    den += b.re[i] ** 2 + b.im[i] ** 2;
  }
  return Math.sqrt(num / den);
}

/** The design half of compile on a given network, then the kernel's operating system (no runtime package needed). */
function machineOf(net: NetworkSpec, p: DesignParams) {
  const s = sanitiseParams(p);
  const sized = sizeMachine(net, s.params);
  const sizing = applyTolerance(sized.sizing);
  const layout = layoutMachine(net, sizing);
  const parts = buildParts(net, sizing, layout);
  const build = buildFrame(net, sizing, layout, parts);
  const asm = assemble(build.model);
  const sheet = buildSheet(parts, net, sizing);
  const checks = [...s.checks, ...sized.checks, ...staticChecks(net, sizing, parts)];
  const gains = (knobs: ArrayLike<number>): Float64Array => {
    const f = knobFactors(net, knobs);
    const f0 = knobFactors(net, priorMeans(net));
    const g = new Float64Array(build.model.followers.length);
    build.followerOfLink.forEach((fi, l) => {
      if (fi >= 0) g[fi] = sizing.links[l].gain0 * (f[l] / f0[l]);
    });
    return g;
  };
  /** Region read-out per unit drive in model units, [F, regions, regions]. */
  const transfer = (knobs: ArrayLike<number>, freqs: ArrayLike<number>): CTensor =>
    frf(
      asm.system,
      Array.from(freqs, (f) => f / s.params.timeScale),
      gains(knobs),
    );
  return { params: s.params, sizing, parts, build, asm, sheet, checks, gains, transfer };
}

describe("reduced variant: fit of the canonical microcircuit (H1, 4 regions, lag)", () => {
  const fit = fitReducedDetailed(fullNetwork(cmcDynamics()));

  it("error 0.116 +- 0.01, f0 34.5 Hz +- 1, zeta 0.47 +- 0.03 (plan 4.15, measured values)", () => {
    console.log(
      `reduced H1: error ${fit.error}, diagonal ${fit.errorDiagonal}, off-diagonal ${fit.errorOffDiagonal}, ` +
        `iterations ${fit.iterations} from the ${fit.start} Hz start, f0 ${Array.from(fit.params.f0).join(", ")}, zeta ${Array.from(fit.params.zeta).join(", ")}`,
    );
    expect(Math.abs(fit.error - 0.116)).toBeLessThanOrEqual(0.01);
    for (const f0 of fit.params.f0) expect(Math.abs(f0 - 34.5)).toBeLessThanOrEqual(1);
    for (const z of fit.params.zeta) expect(Math.abs(z - 0.47)).toBeLessThanOrEqual(0.03);
    expect(Math.abs(fit.errorDiagonal - 0.11)).toBeLessThanOrEqual(0.01);
    expect(fit.errorOffDiagonal).toBeGreaterThan(0.5);
  });

  it("network shape: one unit per region, one extrinsic link per directed pair sorted by (target, source)", () => {
    const n = fit.net;
    expect(n.units.map((u) => u.id)).toEqual(["r1.x", "r2.x", "r3.x", "r4.x"]);
    expect(n.units.every((u, r) => u.region === r)).toBe(true);
    expect(n.links.map((l) => [l.target, l.source])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 0],
      [3, 1],
      [3, 2],
    ]);
    expect(n.links.every((l) => l.class === "extrinsic" && Math.abs(l.delay - 0.008) < 1e-15)).toBe(true);
    // Each H1 pair carries the two knobs of its two full links, weight 1/2 each.
    for (const l of n.links) {
      expect(l.knobs.length).toBe(2);
      for (const k of l.knobs) expect(k.weight).toBe(0.5);
    }
    expect(n.drives.map((d) => [d.region, d.unit])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(n.readout.every((r) => r.weight === 1)).toBe(true);
    expect(n.knobs).toStrictEqual(fullNetwork(cmcDynamics()).knobs);
    expect(n.delayModel).toBe("lag");
  });

  it("the reported errors are the relative Frobenius errors of directTransfer against the full network", () => {
    const freqs = reducedFitFreqs();
    expect(Array.from(freqs)).toEqual(Array.from({ length: 42 }, (_, i) => 4 + i));
    const full = fullNetwork(cmcDynamics());
    const Tf = directTransfer(full, priorMeans(full), freqs);
    const Tr = directTransfer(fit.net, priorMeans(full), freqs);
    expect(Math.abs(relErr(Tr, Tf) - fit.error)).toBeLessThanOrEqual(1e-12);
  });

  it("deterministic: two calls give identical networks and errors", () => {
    const a = fitReduced(fullNetwork(cmcDynamics()));
    const b = fitReduced(fullNetwork(cmcDynamics()));
    expect(b.error).toBe(a.error);
    expect(b.iterations).toBe(a.iterations);
    expect(JSON.stringify(b.net)).toBe(JSON.stringify(a.net));
  });
});

describe("reduced variant: the fit recovers a network that is itself reduced", () => {
  it("parameters back to 1e-4 from a synthetic reduced target (3 regions, chain, lag)", () => {
    const full = fullNetwork(cmcDynamics({ regions: 3, ...chainPairs(3) }));
    const pairs = reducedPairs(full);
    expect(pairs.length).toBe(4);
    const truth = {
      f0: Float64Array.from([28, 36, 22]),
      zeta: Float64Array.from([0.4, 0.6, 0.3]),
      b: Float64Array.from([0.15, 0.12, 0.2]),
      kappa: Float64Array.from([0.05, -0.08, 0.1, -0.03]),
    };
    const known = buildReducedNetwork(full, pairs, truth);
    const fit = fitReducedDetailed(known);
    console.log(`synthetic reduced target: error ${fit.error}, iterations ${fit.iterations}`);
    const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);
    for (let r = 0; r < 3; r++) {
      expect(rel(fit.params.f0[r], truth.f0[r])).toBeLessThanOrEqual(1e-4);
      expect(rel(fit.params.zeta[r], truth.zeta[r])).toBeLessThanOrEqual(1e-4);
      expect(rel(fit.params.b[r], truth.b[r])).toBeLessThanOrEqual(1e-4);
    }
    for (let p = 0; p < 4; p++) expect(rel(fit.params.kappa[p], truth.kappa[p])).toBeLessThanOrEqual(1e-4);
    expect(fit.error).toBeLessThanOrEqual(1e-6);
  });
});

describe("reduced variant: 2 to 8 regions", () => {
  const cases: { label: string; d: () => RequiredDynamics }[] = [];
  for (let n = 2; n <= 8; n++) cases.push({ label: `${n} regions, chain`, d: () => cmcDynamics({ regions: n, ...chainPairs(n) }) });
  cases.push({ label: "8 regions, full mask", d: () => cmcDynamics({ regions: 8, forward: fullPairs(8), backward: fullPairs(8) }) });
  cases.push({ label: "4 regions, no extrinsic link", d: () => cmcDynamics({ regions: 4, forward: [], backward: [] }) });
  cases.push({ label: "4 regions H1, delay model none", d: () => cmcDynamics({ delayModel: "none" }) });
  cases.push({ label: "4 regions H1, delay model pure", d: () => cmcDynamics({ delayModel: "pure" }) });

  for (const c of cases) {
    it(`${c.label}: does not throw, finite errors, report-only checks`, () => {
      const d = c.d();
      let out: ReturnType<typeof reducedNetwork> | undefined;
      expect(() => {
        out = reducedNetwork(d, defaultParams());
      }).not.toThrow();
      const { net, checks } = out!;
      expect(net.units.length).toBe(d.regions.length);
      expect(net.knobs.length).toBe(d.knobs.length);
      const e = checks.find((k) => k.id === "reduced-fit-error");
      const o = checks.find((k) => k.id === "reduced-fit-error-offdiag");
      expect(e?.ok).toBe(true);
      expect(o?.ok).toBe(true);
      expect(Number.isFinite(e!.value) && e!.value >= 0).toBe(true);
      expect(e!.message).toMatch(/reported, not judged/);
      const T = directTransfer(net, priorMeans(net), reducedFitFreqs());
      expect(Array.from(T.re).every(Number.isFinite) && Array.from(T.im).every(Number.isFinite)).toBe(true);
      console.log(`${c.label}: error ${e!.value}, off-diagonal ${o!.value}`);
    });
  }

  it("the check message says coupling is not reproduced when the off-diagonal error is above 0.5", () => {
    const { checks } = reducedNetwork(cmcDynamics(), defaultParams());
    const e = checks.find((k) => k.id === "reduced-fit-error")!;
    const o = checks.find((k) => k.id === "reduced-fit-error-offdiag")!;
    expect(o.value).toBeGreaterThan(0.5);
    expect(e.message).toMatch(/does not reproduce between-region coupling/);
    expect(o.message).toMatch(/does not reproduce between-region coupling/);
  });
});

describe("reduced variant: the machine built from the reduced network", () => {
  const d = cmcDynamics();
  const { net } = reducedNetwork(d, defaultParams());
  const freqs = reducedFitFreqs();

  it("idealised machine equals directTransfer(reduced net) to 1e-9, at prior and at random knobs", () => {
    const m = machineOf(net, { ...defaultParams(), variant: "reduced", idealised: true });
    const prior = priorMeans(net);
    const e0 = relErr(m.transfer(prior, freqs), directTransfer(net, prior, freqs));
    const knobs = Float64Array.from(prior, (v, i) => v + 0.3 * Math.sin(1.7 * i + 0.4));
    const e1 = relErr(m.transfer(knobs, freqs), directTransfer(net, knobs, freqs));
    console.log(`reduced idealised machine against directTransfer: ${e0} (prior), ${e1} (moved knobs)`);
    expect(e0).toBeLessThanOrEqual(1e-9);
    expect(e1).toBeLessThanOrEqual(1e-9);
    expect(m.sheet.totals.masses).toBe(4);
    expect(m.sheet.totals.followers).toBe(net.links.length);
  });

  it("a knob change of +0.5 on both knobs of one pair multiplies that follower gain by exp(0.5)", () => {
    const m = machineOf(net, { ...defaultParams(), variant: "reduced" });
    const prior = priorMeans(net);
    const pair = 0;
    const moved = Float64Array.from(prior);
    for (const k of net.links[pair].knobs) moved[k.knob] += 0.5;
    const g0 = m.gains(prior);
    const g1 = m.gains(moved);
    const fi = m.build.followerOfLink[pair];
    expect(fi).toBeGreaterThanOrEqual(0);
    expect(Math.abs(g1[fi] / g0[fi] - Math.exp(0.5))).toBeLessThanOrEqual(1e-12);
    // Other pairs do not share these knobs in H1, so their gains stay.
    net.links.forEach((l, k) => {
      if (k === pair) return;
      const shared = l.knobs.some((a) => net.links[pair].knobs.some((b) => a.knob === b.knob));
      const f = m.build.followerOfLink[k];
      if (!shared && f >= 0) expect(g1[f]).toBe(g0[f]);
    });
    expect(knobFactors(net, moved)[pair] / knobFactors(net, prior)[pair]).toBeCloseTo(Math.exp(0.5), 12);
  });

  it("realistic (frame) machine assembles; R masses, 8R suspension rods, R dampers, one follower per pair", () => {
    const m = machineOf(net, { ...defaultParams(), variant: "reduced" });
    expect(m.sheet.totals.masses).toBe(4);
    expect(m.sheet.totals.dampers).toBe(4);
    expect(m.sheet.totals.followers).toBe(6);
    expect(m.parts.filter((q) => q.id.startsWith("susp:")).length).toBe(32);
    const T = m.transfer(priorMeans(net), freqs);
    const e = relErr(T, directTransfer(net, priorMeans(net), freqs));
    const failing = m.checks.filter((k) => !k.ok).map((k) => `${k.id}${k.partId ? `(${k.partId})` : ""}`);
    console.log(`reduced realistic machine against its own network: ${e}; failing static checks: ${failing.join(", ") || "none"}`);
    expect(Array.from(T.re).every(Number.isFinite)).toBe(true);
  });
});
