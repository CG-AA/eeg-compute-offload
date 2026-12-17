// buildFrame (plan 4.11): the kernel assembles every design; the lumped system equals the hand-built matrices of
// 4.2; the idealised machine equals the network equation; the realistic default is close to it.
import { describe, expect, it } from "vitest";
import type { DesignParams } from "../../../contracts";
import { createRng } from "../../../foundation";
import { assemble, frf } from "../../mechanics";
import { defaultParams } from "../defaults";
import { cmcDynamics, maskedDynamics } from "../testing/cmc";
import { designMachine, followerGains, relErr } from "../testing/pipeline";
import type { NetworkSpec } from "../types";
import { directTransfer } from "./direct";
import { buildFrame } from "./framebuild";
import { layoutMachine } from "./layout";
import { buildParts, buildSheet } from "./parts";
import { sizeMachine } from "./sizing";
import { applyTolerance } from "./tolerance";

const FREQS = Array.from({ length: 42 }, (_, i) => 4 + i);

describe("assemble(buildFrame(...).model) succeeds", () => {
  for (let n = 2; n <= 8; n++) {
    for (const isolation of [0, 0.5, 1]) {
      for (const idealised of [true, false]) {
        const mask = n % 2 === 0 ? "full" : "chain";
        it(`${n} regions (${mask}), isolation ${isolation}, ${idealised ? "lumped" : "frame"}`, () => {
          const r = designMachine(maskedDynamics(n, mask), { ...defaultParams(), isolation, idealised });
          const asm = assemble(r.build.model);
          expect(asm.system.n).toBeGreaterThanOrEqual(r.net.units.length);
          if (idealised) expect(asm.system.n).toBe(r.net.units.length);
          expect(asm.system.drivers.length).toBe(n);
          expect(asm.system.sensors.length).toBe(n);
          expect(asm.system.followers.length).toBe(isolation > 0 ? r.net.links.length : 0);
        });
      }
    }
  }
});

describe("lumped operating system equals the hand-built matrices of 4.2", () => {
  for (const isolation of [1, 0.5, 0]) {
    it(`isolation ${isolation}`, () => {
      const r = designMachine(cmcDynamics(), { ...defaultParams(), idealised: true, isolation });
      const sys = assemble(r.build.model).system;
      const n = 16;
      expect(sys.n).toBe(n);
      const K = new Float64Array(n * n);
      const M = new Float64Array(n * n);
      const C = new Float64Array(n * n);
      r.sizing.units.forEach((u, i) => {
        K[i * n + i] += u.kSusp;
        M[i * n + i] = r.params.mass;
        C[i * n + i] = u.cNeed;
      });
      r.net.links.forEach((l, k) => {
        const s = r.sizing.links[k];
        K[l.target * n + l.target] += s.kLink; // powered + passive stick on the target
        const kp = (1 - isolation) * s.kLink; // passive stick through the lever: (x_t - g x_s)
        K[l.source * n + l.source] += kp * s.gain0 * s.gain0;
        K[l.target * n + l.source] -= kp * s.gain0;
        K[l.source * n + l.target] -= kp * s.gain0;
      });
      const scale = Math.max(...K.map(Math.abs));
      for (let i = 0; i < n * n; i++) {
        expect(Math.abs(sys.K[i] - K[i])).toBeLessThanOrEqual(1e-12 * scale);
        expect(Math.abs(sys.M[i] - M[i])).toBeLessThanOrEqual(1e-15);
        expect(Math.abs(sys.C[i] - C[i])).toBeLessThanOrEqual(1e-12);
      }
      // followers: stage pushes the target through iota * kLink
      let f = 0;
      r.net.links.forEach((l, k) => {
        if (isolation === 0) return;
        const t = sys.followers[f++];
        const s = r.sizing.links[k];
        expect(t.gain).toBe(s.gain0);
        expect(t.lags).toEqual(s.lags);
        for (let i = 0; i < n; i++) expect(t.kq[i]).toBeCloseTo(i === l.target ? -isolation * s.kLink : 0, 10);
        expect(Array.from(sys.sources[t.source]).map((v, i) => (i === l.source ? v - 1 : v)).every((v) => v === 0)).toBe(true);
      });
      expect(f).toBe(sys.followers.length);
      // diagonal of K at isolation 1 is the required total stiffness
      if (isolation === 1) r.sizing.units.forEach((u, i) => expect(sys.K[i * n + i]).toBeCloseTo(u.kTot, 8));
    });
  }
});

describe("the idealised machine plays the network equation (kernel frf, 1e-9)", () => {
  for (const model of ["none", "lag"] as const) {
    for (const [n, mask] of [[2, "chain"], [4, "H1"], [5, "full"], [8, "chain"]] as const) {
      it(`${model}, ${n} regions, ${mask}, random knobs and design`, () => {
        const rng = createRng(31 * n + (model === "lag" ? 1 : 0));
        const d = maskedDynamics(n, mask, model);
        const p = defaultParams();
        const params: DesignParams = {
          ...p,
          idealised: true,
          timeScale: 1 + 3 * rng.uniform(),
          mass: 0.01 + 0.05 * rng.uniform(),
          metresPerVolt: 1e-7 * (1 + 10 * rng.uniform()),
        };
        const r = designMachine(d, params);
        const knobs = d.knobs.map(() => 0.5 * rng.normal());
        const sys = assemble(r.build.model).system;
        const H = frf(
          sys,
          FREQS.map((f) => f / params.timeScale),
          followerGains(r, knobs),
        );
        const e = relErr(H, directTransfer(r.net, knobs, FREQS));
        expect(e).toBeLessThan(1e-9);
      });
    }
  }
});

describe("a network of the reduced kind (one unit per region, extrinsic links only, knob weights 1/2)", () => {
  const net: NetworkSpec = {
    regions: 3,
    units: [0, 1, 2].map((r) => ({ id: `r${r + 1}.x`, region: r, a1: 2 * 0.5 * 2 * Math.PI * 30, a0: (2 * Math.PI * 30) ** 2 })),
    links: [
      { target: 1, source: 0, coef: 0.1 * (2 * Math.PI * 30) ** 2, delay: 0.008, class: "extrinsic", knobs: [{ knob: 0, weight: 0.5 }, { knob: 1, weight: 0.5 }] },
      { target: 2, source: 1, coef: -0.05 * (2 * Math.PI * 30) ** 2, delay: 0.008, class: "extrinsic", knobs: [{ knob: 2, weight: 1 }] },
    ],
    drives: [0, 1, 2].map((r) => ({ region: r, unit: r, beta: (2 * Math.PI * 30) ** 2 * 0.01 })),
    readout: [0, 1, 2].map((r) => ({ region: r, unit: r, weight: 1 })),
    knobs: [0, 1, 2].map((i) => ({ id: `k${i}`, label: `k${i}`, priorMean: 0, priorVar: 1 / 16, min: -32, max: 4 })),
    delayModel: "lag",
  };
  for (const idealised of [true, false]) {
    it(`${idealised ? "lumped" : "frame"}: assembles, parts and sheet are well formed`, () => {
      const params = { ...defaultParams(), idealised };
      const sizing = applyTolerance(sizeMachine(net, params).sizing);
      expect(Number.isNaN(sizing.G.intrinsic)).toBe(true);
      const layout = layoutMachine(net, sizing);
      const parts = buildParts(net, sizing, layout);
      const build = buildFrame(net, sizing, layout, parts);
      const sheet = buildSheet(parts, net, sizing);
      expect(sheet.totals).toEqual({ masses: 3, sticks: 26, dampers: 3, followers: 2, sensors: 3, drivers: 3 });
      expect(sheet.rows.find((x) => x.partId === "mass:r2.x")!.description).toContain("r2.x");
      expect(parts.find((q) => q.kind === "frame")!.id).toBe("frame:r1");
      const sys = assemble(build.model).system;
      if (idealised) {
        const knobs = [0.3, -0.2, 0.4];
        const r = { net, sizing, build } as unknown as Parameters<typeof followerGains>[0];
        const H = frf(
          sys,
          FREQS.map((f) => f / params.timeScale),
          followerGains(r, knobs),
        );
        expect(relErr(H, directTransfer(net, knobs, FREQS))).toBeLessThan(1e-9);
      }
    });
  }
});

describe("realistic default against the network equation", () => {
  it("at most 0.006 (plan expects 0.0033)", () => {
    const d = cmcDynamics();
    const p = defaultParams();
    const r = designMachine(d, p);
    const asm = assemble(r.build.model);
    const k0 = d.knobs.map(() => 0);
    const e = relErr(
      frf(
        asm.system,
        FREQS.map((f) => f / p.timeScale),
        followerGains(r, k0),
      ),
      directTransfer(r.net, k0, FREQS),
    );
    console.log(`map-design: realistic default relErr against directTransfer = ${e.toExponential(4)}`);
    expect(e).toBeLessThanOrEqual(0.006);
  });

  it("kernel display points are the layout's display nodes; beams follow the stick parts", () => {
    const r = designMachine(cmcDynamics(), defaultParams());
    const asm = assemble(r.build.model);
    const L = r.layout;
    expect(asm.displayPoints.length).toBe(L.nodes.length - L.structuralCount);
    asm.displayPoints.forEach((v, i) => {
      for (let ax = 0; ax < 3; ax++) expect(v[ax]).toBeCloseTo(L.nodes[L.structuralCount + i][ax], 12);
    });
    r.parts.forEach((q, k) => {
      const b = r.build.beamOfPart[k];
      expect(b >= 0).toBe(q.kind === "stick");
      if (b >= 0) expect(r.build.model.beams[b].id).toBe(q.id);
    });
    expect(r.build.model.beams.length).toBe(164);
    // follower k of the model belongs to net link k at isolation 1
    r.build.followerOfLink.forEach((f, l) => expect(r.build.model.followers[f].id).toBe(`follower:L${l}`));
  });

  it("gravity: the lower rods carry compression, the upper rods tension", () => {
    const r = designMachine(cmcDynamics(), defaultParams());
    const asm = assemble(r.build.model);
    const m = r.params.mass;
    const g = 9.80665;
    // rod j = 3 (direction -Z) of every unit is in compression of about a quarter of the weight per spider
    r.parts.forEach((q, k) => {
      const b = r.build.beamOfPart[k];
      if (b < 0 || !q.id.startsWith("susp:")) return;
      const j = Number(q.id.slice(q.id.lastIndexOf(":") + 1));
      const axial = asm.beams[b].staticAxial;
      if (j % 4 === 3) expect(axial).toBeLessThan(-0.2 * (m * g) / 4);
      if (j % 4 === 2) expect(axial).toBeGreaterThan(0.2 * (m * g) / 4);
    });
  });
});
