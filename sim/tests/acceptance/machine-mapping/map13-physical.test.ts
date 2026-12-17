// MAP-13 (extra): per-part loads of the realistic default machine.
import { beforeAll, describe, expect, it } from "vitest";
import type { Contraption, PartLoad } from "../../../src/contracts";
import { MACHINE, TARGET, dyn, flat } from "./helpers";

let c: Contraption;
let l1: PartLoad[];
let l4: PartLoad[];

beforeAll(() => {
  c = MACHINE.compile(dyn(TARGET.defaultTable()), MACHINE.defaultParams());
  l1 = MACHINE.physical(c, { driveLevel: 1 });
  l4 = MACHINE.physical(c, { driveLevel: 4 });
}, 120_000);

function close(b: number, a: number, rel: number): boolean {
  return Math.abs(b - a) <= rel * Math.abs(a);
}

describe("MAP-13: physical loads", () => {
  it("one entry per non-frame part", () => {
    const want = c.parts.filter((q) => q.kind !== "frame").map((q) => q.id).sort();
    expect(l1.map((x) => x.partId).sort()).toEqual(want);
    expect(l4.map((x) => x.partId).sort()).toEqual(want);
  });

  it("RMS values scale by 2 between drive levels 1 and 4 (1e-9)", () => {
    const by4 = new Map(l4.map((x) => [x.partId, x]));
    for (const a of l1) {
      const b = by4.get(a.partId)!;
      expect(b, a.partId).toBeDefined();
      expect(close(b.rmsDisplacement, 2 * a.rmsDisplacement, 1e-9), `${a.partId} rmsDisplacement`).toBe(true);
      expect(close(b.rmsForce, 2 * a.rmsForce, 1e-9), `${a.partId} rmsForce`).toBe(true);
    }
  });

  it("mass RMS displacement equals the harmonic integral (1e-6 relative)", () => {
    // 257 log-spaced model frequencies from 1 to 128 Hz, trapezoid rule in ln f:
    // integral g(f) df = integral g(f) f d(ln f).
    const n = 257;
    const lo = Math.log(1), hi = Math.log(128);
    const u = Array.from({ length: n }, (_, j) => lo + ((hi - lo) * j) / (n - 1));
    const f = u.map(Math.exp);
    const R = c.dynamics.regions.length;
    const masses = c.parts.filter((q) => q.kind === "mass");
    expect(masses.length).toBe(16);
    const g = masses.map(() => new Float64Array(n)); // integrand per mass part
    for (let j = 0; j < n; j++) {
      for (let r = 0; r < R; r++) {
        const H = MACHINE.harmonic(c, f[j], r);
        const Gu = c.dynamics.spectra.innovation(f[j], r);
        masses.forEach((q, m) => {
          const k = flat(H, q.nodes[0], 0);
          g[m][j] += (H.re[k] * H.re[k] + H.im[k] * H.im[k]) * Gu * f[j];
        });
      }
    }
    const byId = new Map(l1.map((x) => [x.partId, x]));
    masses.forEach((q, m) => {
      let integral = 0;
      for (let j = 0; j + 1 < n; j++) integral += 0.5 * (u[j + 1] - u[j]) * (g[m][j] + g[m][j + 1]);
      const want = 2 * integral;
      const got = byId.get(q.id)!.rmsDisplacement ** 2;
      expect(want, q.id).toBeGreaterThan(0);
      expect(Math.abs(got - want) / want, `${q.id}: ${got} against ${want}`).toBeLessThanOrEqual(1e-6);
    });
  }, 300_000);

  it("margins, resonances and power", () => {
    const kind = new Map(c.parts.map((q) => [q.id, q.kind]));
    let minStress = Infinity, minBuckling = Infinity;
    for (const x of l1) {
      expect(x.stressMargin, `${x.partId} stressMargin`).toBeGreaterThan(1);
      expect(x.bucklingMargin, `${x.partId} bucklingMargin`).toBeGreaterThanOrEqual(3);
      minStress = Math.min(minStress, x.stressMargin);
      minBuckling = Math.min(minBuckling, x.bucklingMargin);
      if (kind.get(x.partId) === "stick") expect(Number.isFinite(x.firstResonanceHz), `${x.partId} firstResonanceHz`).toBe(true);
      if (kind.get(x.partId) === "follower") expect(Number.isFinite(x.powerW), `${x.partId} powerW`).toBe(true);
    }
    console.log(`MAP-13 smallest stress margin=${minStress.toPrecision(4)}, smallest buckling margin=${minBuckling.toPrecision(4)}`);
    expect(l1.filter((x) => kind.get(x.partId) === "stick").length).toBe(164);
    expect(l1.filter((x) => kind.get(x.partId) === "follower").length).toBe(36);
  });
});
