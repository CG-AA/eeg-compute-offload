// MAP-08 (extra): time stepping agrees with the frequency response on the realistic default machine.
// MAP-09 (extra): harmonic node displacements agree with the transfer.
// Both use the default table with an identity lead field (L = I, 4 modes), so that `transfer` is the
// source-space region read-out itself (machine plan 6.2, last paragraph).
import { beforeAll, describe, expect, it } from "vitest";
import type { Contraption, DcmTable } from "../../../src/contracts";
import { MACHINE, TARGET, dyn, flat, ref, transferOf, withIdentityLeadfield } from "./helpers";

let t: DcmTable;
let c: Contraption;
let knobs: Float64Array;

beforeAll(() => {
  t = withIdentityLeadfield(TARGET.defaultTable());
  c = MACHINE.compile(dyn(t), MACHINE.defaultParams());
  knobs = ref(t).getKnobs();
}, 120_000);

describe("MAP-08: simulate against transfer", () => {
  const DRIVE_REGION = 0; // region 1 of the paper's 1-based numbering
  for (const f of [6, 20, 40]) {
    it(`f = ${f} Hz model: read-out gain of every region within 1 % of the source-space transfer`, () => {
      const R = t.regions.length;
      const dt = 1 / (200 * f);
      const perPeriod = 200;
      const steps = 300 * perPeriod;
      const drive = Array.from({ length: R }, () => new Float64Array(steps));
      for (let k = 0; k < steps; k++) drive[DRIVE_REGION][k] = Math.sin(2 * Math.PI * f * k * dt);

      const tr = MACHINE.simulate(c, { dt, steps, drive, knobs });
      expect(tr.steps).toBe(steps);
      expect(tr.dt).toBe(dt);
      expect(tr.readout.length).toBe(R);

      const p = MACHINE.plant(c);
      p.setKnobs(knobs);
      const H = transferOf(p, [f]);
      expect(Array.from(H.shape)).toEqual([1, R, R]);

      // Least-squares fit of y = a sin(w t) + b cos(w t) over the last 100 periods; complex gain = a + i b.
      const k0 = steps - 100 * perPeriod;
      let ss = 0, sc = 0, cc = 0;
      const w = 2 * Math.PI * f;
      for (let k = k0; k < steps; k++) {
        const s = Math.sin(w * k * dt), co = Math.cos(w * k * dt);
        ss += s * s; sc += s * co; cc += co * co;
      }
      const det = ss * cc - sc * sc;
      for (let r = 0; r < R; r++) {
        const y = tr.readout[r];
        expect(y.length).toBeGreaterThanOrEqual(steps);
        let ys = 0, yc = 0;
        for (let k = k0; k < steps; k++) {
          ys += y[k] * Math.sin(w * k * dt);
          yc += y[k] * Math.cos(w * k * dt);
        }
        const a = (cc * ys - sc * yc) / det;
        const b = (ss * yc - sc * ys) / det;
        const i = flat(H, 0, r, DRIVE_REGION);
        const hr = H.re[i], hi = H.im[i];
        const e = Math.hypot(a - hr, b - hi) / Math.hypot(hr, hi);
        console.log(`MAP-08 f=${f} region ${r}: gain error=${e.toExponential(3)}`);
        expect(Math.hypot(hr, hi)).toBeGreaterThan(0);
        expect(e, `region ${r}`).toBeLessThanOrEqual(0.01);
      }
    }, 300_000);
  }
});

describe("MAP-09: harmonic against transfer", () => {
  it("sp mass X displacement / metresPerVolt, through the read-out and lead field, equals transfer([10])[0][:, 0]", () => {
    const d = c.dynamics;
    const R = t.regions.length;
    const H = MACHINE.harmonic(c, 10, 0);
    expect(Array.from(H.shape)).toEqual([c.nodes.length, 3]);

    const mpv = c.params.metresPerVolt;
    // Region signal = sum of weight * v_population, v = x / metresPerVolt (units.ts item 4).
    const regRe = new Float64Array(R), regIm = new Float64Array(R);
    for (const ro of d.readout) {
      if (ro.weight === 0) continue;
      expect(d.populations[ro.population].kind).toBe("sp");
      const n = c.parts.find((q) => q.kind === "mass" && q.population === ro.population)!.nodes[0];
      regRe[ro.region] += (ro.weight * H.re[flat(H, n, 0)]) / mpv;
      regIm[ro.region] += (ro.weight * H.im[flat(H, n, 0)]) / mpv;
    }
    const L = d.leadfield;
    const M = L.length;
    const p = MACHINE.plant(c);
    p.setKnobs(knobs);
    const T = transferOf(p, [10]);
    expect(Array.from(T.shape)).toEqual([1, M, R]);
    let num = 0, den = 0;
    for (let m = 0; m < M; m++) {
      let pr = 0, pi = 0;
      for (let r = 0; r < R; r++) {
        pr += L[m][r] * regRe[r];
        pi += L[m][r] * regIm[r];
      }
      const i = flat(T, 0, m, 0);
      num += (pr - T.re[i]) ** 2 + (pi - T.im[i]) ** 2;
      den += T.re[i] ** 2 + T.im[i] ** 2;
    }
    const e = Math.sqrt(num) / Math.sqrt(den);
    console.log(`MAP-09 relErr=${e.toExponential(3)}`);
    expect(den).toBeGreaterThan(0);
    expect(e).toBeLessThanOrEqual(1e-9);
  });

  it("Y and Z displacements of every mass node are below 1e-6 of the largest X displacement", () => {
    const H = MACHINE.harmonic(c, 10, 0);
    const massNodes = c.parts.filter((q) => q.kind === "mass").map((q) => q.nodes[0]);
    expect(massNodes.length).toBe(c.dynamics.populations.length);
    let maxX = 0, maxYZ = 0;
    for (const n of massNodes) {
      maxX = Math.max(maxX, Math.hypot(H.re[flat(H, n, 0)], H.im[flat(H, n, 0)]));
      for (const ax of [1, 2]) maxYZ = Math.max(maxYZ, Math.hypot(H.re[flat(H, n, ax)], H.im[flat(H, n, ax)]));
    }
    console.log(`MAP-09 largest |Y|,|Z| / largest |X| = ${(maxYZ / maxX).toExponential(3)}`);
    expect(maxX).toBeGreaterThan(0);
    expect(maxYZ).toBeLessThan(1e-6 * maxX);
  });
});
