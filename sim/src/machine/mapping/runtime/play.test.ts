// simulate, harmonic, physical and modes on the realistic default machine (plan 4.13, map-runtime done-when).
import { describe, expect, it } from "vitest";
import { defaultParams } from "../defaults";
import { cmcDynamics } from "../testing/cmc";
import { createMachineApi } from "./api";
import { physicalGrid } from "./physical";

const api = createMachineApi();
const d = cmcDynamics(); // identity lead field: transfer is the region read-out
const c = api.compile(d, defaultParams());
const R = 4;

describe("simulate against transfer (MAP-08)", () => {
  for (const f of [6, 40]) {
    it(`f = ${f} Hz model: every region's read-out gain within 1 % of the transfer (expected (w dt)^2 / 12 = 8.2e-5)`, () => {
      const dt = 1 / (200 * f);
      const steps = 300 * 200;
      const drive = Array.from({ length: R }, () => new Float64Array(steps));
      for (let k = 0; k < steps; k++) drive[0][k] = Math.sin(2 * Math.PI * f * k * dt);
      const knobs = new Float64Array(d.knobs.length).fill(0.2);
      const tr = api.simulate(c, { dt, steps, drive, knobs });
      expect(tr.dt).toBe(dt);
      expect(tr.steps).toBe(steps);
      const p = api.plant(c);
      p.setKnobs(knobs);
      const H = p.transfer!([f]);
      const w = 2 * Math.PI * f;
      const k0 = steps - 100 * 200;
      let ss = 0, sc = 0, cc = 0;
      for (let k = k0; k < steps; k++) {
        const s = Math.sin(w * k * dt), co = Math.cos(w * k * dt);
        ss += s * s; sc += s * co; cc += co * co;
      }
      const det = ss * cc - sc * sc;
      for (let r = 0; r < R; r++) {
        let ys = 0, yc = 0;
        for (let k = k0; k < steps; k++) {
          ys += tr.readout[r][k] * Math.sin(w * k * dt);
          yc += tr.readout[r][k] * Math.cos(w * k * dt);
        }
        const a = (cc * ys - sc * yc) / det;
        const b = (ss * yc - sc * ys) / det;
        const hr = H.re[r * R], hi = H.im[r * R];
        expect(Math.hypot(a - hr, b - hi) / Math.hypot(hr, hi), `region ${r}`).toBeLessThanOrEqual(0.01);
      }
    }, 60_000);
  }

  it("records node displacements [steps, nodes, 3] and starts from rest", () => {
    const steps = 50;
    const drive = Array.from({ length: R }, () => Float64Array.from({ length: steps }, (_, k) => (k > 0 ? 1 : 0)));
    const tr = api.simulate(c, { dt: 1e-4, steps, drive, recordNodes: true });
    expect(tr.nodeDisp!.length).toBe(steps * c.nodes.length * 3);
    expect(tr.readout[0][0]).toBe(0);
    expect(tr.nodeDisp!.subarray(0, c.nodes.length * 3).every((v) => v === 0)).toBe(true);
    expect(() => api.simulate(c, { dt: 1e-4, steps, drive: drive.slice(1) })).toThrow(RangeError);
  });
});

describe("harmonic", () => {
  it("sp mass X displacement / metresPerVolt equals the transfer column (1e-9); shape [nodes, 3]", () => {
    for (const region of [0, 3]) {
      const H = api.harmonic(c, 10, region);
      expect(Array.from(H.shape)).toEqual([c.nodes.length, 3]);
      const T = api.plant(c).transfer!([10]);
      let num = 0, den = 0;
      for (const ro of d.readout) {
        const n = c.parts.find((q) => q.kind === "mass" && q.population === ro.population)!.nodes[0];
        const xr = H.re[3 * n] / c.params.metresPerVolt;
        const xi = H.im[3 * n] / c.params.metresPerVolt;
        const k = ro.region * R + region;
        num += (xr - T.re[k]) ** 2 + (xi - T.im[k]) ** 2;
        den += T.re[k] ** 2 + T.im[k] ** 2;
      }
      expect(Math.sqrt(num / den)).toBeLessThanOrEqual(1e-9);
    }
    expect(() => api.harmonic(c, 10, 4)).toThrow(RangeError);
  });
});

describe("physical", () => {
  const l1 = api.physical(c, { driveLevel: 1 });

  it("one entry per non-frame part, all finite, margins above the limits", () => {
    expect(l1.map((x) => x.partId)).toEqual(c.parts.filter((q) => q.kind !== "frame").map((q) => q.id));
    for (const x of l1) {
      expect(Number.isFinite(x.rmsDisplacement) && Number.isFinite(x.rmsForce) && Number.isFinite(x.powerW), x.partId).toBe(true);
      expect(x.stressMargin, x.partId).toBeGreaterThan(1);
      expect(x.bucklingMargin, x.partId).toBeGreaterThanOrEqual(3);
    }
    // The lower vertical rods of the slowest population carry weight in compression.
    expect(l1.some((x) => x.partId.startsWith("susp:") && Number.isFinite(x.bucklingMargin))).toBe(true);
  });

  it("mass RMS equals the integral of the harmonic response (1e-6)", () => {
    const { f, w } = physicalGrid(257);
    const masses = c.parts.filter((q) => q.kind === "mass");
    const acc = new Float64Array(masses.length);
    for (let j = 0; j < f.length; j++) {
      for (let r = 0; r < R; r++) {
        const H = api.harmonic(c, f[j], r);
        const g = d.spectra.innovation(f[j], r);
        masses.forEach((q, m) => {
          const k = 3 * q.nodes[0];
          acc[m] += w[j] * (H.re[k] ** 2 + H.im[k] ** 2) * g;
        });
      }
    }
    const by = new Map(l1.map((x) => [x.partId, x]));
    masses.forEach((q, m) => {
      const want = 2 * acc[m];
      expect(Math.abs(by.get(q.id)!.rmsDisplacement ** 2 - want) / want, q.id).toBeLessThanOrEqual(1e-6);
    });
  }, 60_000);

  it("drive level scales RMS by its square root; follower stroke and power are reported", () => {
    const l4 = api.physical(c, { driveLevel: 4 });
    l1.forEach((a, i) => {
      expect(l4[i].rmsDisplacement).toBeCloseTo(2 * a.rmsDisplacement, 15);
      expect(Math.abs(l4[i].powerW - 4 * a.powerW)).toBeLessThanOrEqual(1e-9 * Math.abs(4 * a.powerW) + 1e-300);
    });
    const fol = l1.filter((x) => x.partId.startsWith("follower:"));
    expect(fol.length).toBe(36);
    for (const x of fol) expect(x.rmsDisplacement).toBeGreaterThan(0);
    expect(() => api.physical(c, { driveLevel: -1 })).toThrow(RangeError);
  });
});

describe("modes", () => {
  it("a population pole at 8.8 to 9.3 Hz model with damping 0.57 (within 2 %); parasitic modes above the limit; sorted", () => {
    const modes = api.modes(c);
    const ts = c.params.timeScale;
    for (let i = 1; i < modes.length; i++) expect(modes[i].freqHz).toBeGreaterThanOrEqual(modes[i - 1].freqHz);
    const hit = modes.filter((m) => m.kind === "population" && m.freqHz * ts >= 8.8 && m.freqHz * ts <= 9.3 && Math.abs(m.zeta - 0.57) <= 0.02 * 0.57);
    expect(hit.length).toBeGreaterThanOrEqual(1);
    const par = modes.filter((m) => m.kind === "parasitic");
    expect(par.length).toBeGreaterThanOrEqual(164);
    for (const m of par) expect(m.freqHz).toBeGreaterThanOrEqual((5 * 45) / ts);
    for (const m of modes) {
      expect(Array.from(m.shape.shape)).toEqual([c.nodes.length, 3]);
      let mx = 0;
      for (let i = 0; i < m.shape.re.length; i++) mx = Math.max(mx, Math.hypot(m.shape.re[i], m.shape.im[i]));
      if (mx > 0) expect(mx).toBeCloseTo(1, 12);
    }
  });

  it("idealised machine: only population modes (no stick or guide list)", () => {
    const modes = api.modes(api.compile(d, { ...defaultParams(), idealised: true }));
    expect(modes.length).toBeGreaterThan(0);
    expect(modes.every((m) => m.kind === "population")).toBe(true);
  });
});
