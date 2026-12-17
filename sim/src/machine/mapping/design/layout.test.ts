// Layout (plan 4.10): node spacing, hub, module overlap, display nodes.
import { describe, expect, it } from "vitest";
import type { DesignParams } from "../../../contracts";
import { defaultParams } from "../defaults";
import { cmcDynamics, maskedDynamics as dynamicsFor } from "../testing/cmc";
import { designMachine } from "../testing/pipeline";
import { hubRegion, rodOffset, slotAngle, stickOrder } from "./layout";
import { fullNetwork } from "./network";

function minDistance(nodes: readonly (readonly number[])[], count: number): number {
  let best = Infinity;
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const d = Math.hypot(nodes[i][0] - nodes[j][0], nodes[i][1] - nodes[j][1], nodes[i][2] - nodes[j][2]);
      if (d < best) best = d;
    }
  }
  return best;
}

describe("slot angles", () => {
  it("45 + 90 j, then 22.5 + 45 j, then 11.25 + 22.5 j, all distinct", () => {
    const deg = (j: number) => (slotAngle(j) * 180) / Math.PI;
    expect([0, 1, 2, 3].map(deg)).toEqual([45, 135, 225, 315]);
    expect(deg(4)).toBeCloseTo(22.5, 12);
    expect(deg(11)).toBeCloseTo(337.5, 12);
    expect(deg(12)).toBeCloseTo(11.25, 12);
    expect(deg(28)).toBeCloseTo(5.625, 12);
    const all = Array.from({ length: 60 }, (_, j) => Math.round(deg(j) * 1e6));
    expect(new Set(all).size).toBe(60);
  });
});

describe("layout", () => {
  it("hub is region 4 for H1", () => {
    expect(hubRegion(fullNetwork(cmcDynamics()))).toBe(3);
  });

  it("pinwheel offsets: tangential, at radius r on each end face", () => {
    const r = 0.0074;
    for (let j = 0; j < 8; j++) {
      const o = rodOffset(j, r);
      expect(Math.abs(o[0])).toBeCloseTo(r, 15);
      expect(Math.hypot(o[1], o[2])).toBeCloseTo(r, 15);
    }
  });

  const cases: { n: number; mask: "chain" | "full" | "H1"; isolation: number }[] = [];
  for (let n = 2; n <= 8; n++) for (const mask of ["chain", "full"] as const) for (const isolation of [0, 0.5, 1]) cases.push({ n, mask, isolation });
  cases.push({ n: 4, mask: "H1", isolation: 1 });

  for (const k of cases) {
    it(`${k.n} regions, ${k.mask}, isolation ${k.isolation}: nodes apart, modules apart, display nodes`, () => {
      const p: DesignParams = { ...defaultParams(), isolation: k.isolation };
      const r = designMachine(dynamicsFor(k.n, k.mask), p);
      const L = r.layout;
      for (const v of L.nodes) for (const x of v) expect(Number.isFinite(x)).toBe(true);
      expect(minDistance(L.nodes, L.structuralCount)).toBeGreaterThan(1e-3);

      // modules: frame boxes do not overlap
      const frames = r.parts.filter((q) => q.kind === "frame");
      expect(frames.length).toBe(k.n);
      for (let a = 0; a < frames.length; a++) {
        for (let b = a + 1; b < frames.length; b++) {
          const ca = L.nodes[frames[a].nodes[0]], cb = L.nodes[frames[b].nodes[0]];
          const dx = Math.abs(ca[0] - cb[0]), dy = Math.abs(ca[1] - cb[1]);
          const { sizeX, sizeY } = frames[a].props;
          expect(dx >= sizeX - 1e-12 || dy >= sizeY - 1e-12).toBe(true);
        }
      }
      // every structural node of a unit lies inside its region's box
      const box = (g: number) => {
        const c = L.frameCorners[g];
        return { lo: L.nodes[c[0]], hi: L.nodes[c[7]] };
      };
      r.net.units.forEach((u, i) => {
        const { lo, hi } = box(u.region);
        for (const node of [L.massNode[i], ...L.anchorNode[i], L.damperMount[i], L.sensorMount[i]]) {
          for (let ax = 0; ax < 3; ax++) {
            expect(L.nodes[node][ax]).toBeGreaterThanOrEqual(lo[ax] - 1e-12);
            expect(L.nodes[node][ax]).toBeLessThanOrEqual(hi[ax] + 1e-12);
          }
        }
      });
      // display nodes: three per stick part at the quarter points
      const order = stickOrder(r.net, r.sizing);
      expect(L.nodes.length - L.structuralCount).toBe(3 * order.length);
    });
  }

  it("frame corners follow i = 4 ix + 2 iy + iz", () => {
    const r = designMachine(cmcDynamics(), defaultParams());
    for (const c of r.layout.frameCorners) {
      const p = c.map((i) => r.layout.nodes[i]);
      for (let i = 0; i < 8; i++) {
        const ix = (i >> 2) & 1, iy = (i >> 1) & 1, iz = i & 1;
        expect(p[i][0] > p[0][0]).toBe(ix === 1);
        expect(p[i][1] > p[0][1]).toBe(iy === 1);
        expect(p[i][2] > p[0][2]).toBe(iz === 1);
      }
    }
  });

  it("suspension display nodes lie between anchor and the attachment point on the rim", () => {
    const r = designMachine(cmcDynamics(), defaultParams());
    const q = r.parts.find((x) => x.id === "susp:r4.dp:3")!;
    const a = r.layout.nodes[q.nodes[0]];
    const m = r.layout.nodes[q.nodes[1]];
    const o = rodOffset(3, r.parts.find((x) => x.id === "mass:r4.dp")!.props.radius);
    const b = [m[0] + o[0], m[1] + o[1], m[2] + o[2]];
    const s = q.props.interiorStart;
    for (let t = 1; t <= 3; t++) {
      const d = r.layout.nodes[s + t - 1];
      for (let ax = 0; ax < 3; ax++) expect(d[ax]).toBeCloseTo(a[ax] + (t / 4) * (b[ax] - a[ax]), 14);
    }
    // the rod with direction -Z is below the mass
    expect(a[2]).toBeLessThan(m[2]);
  });
});
