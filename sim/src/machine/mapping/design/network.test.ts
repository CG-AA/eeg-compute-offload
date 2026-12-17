// fullNetwork and directTransfer against an independent evaluation of the contract equation (plan 4.1, map-design).
import { describe, expect, it } from "vitest";
import type { CTensor, RequiredDynamics } from "../../../contracts";
import { createRng } from "../../../foundation";
import { cmcDynamics } from "../testing/cmc";
import { relErr } from "../testing/pipeline";
import { directTransfer } from "./direct";
import { fullNetwork, knobFactors } from "./network";

const FREQS = Array.from({ length: 42 }, (_, i) => 4 + i);

/** Plain complex Gaussian elimination with partial pivoting; A [n x n] row-major, B [n x m]; returns X. */
function cgauss(n: number, m: number, Ar: number[], Ai: number[], Br: number[], Bi: number[]): { re: number[]; im: number[] } {
  const ar = Ar.slice(), ai = Ai.slice(), br = Br.slice(), bi = Bi.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.hypot(ar[r * n + c], ai[r * n + c]) > Math.hypot(ar[p * n + c], ai[p * n + c])) p = r;
    if (p !== c) {
      for (let j = 0; j < n; j++) {
        [ar[c * n + j], ar[p * n + j]] = [ar[p * n + j], ar[c * n + j]];
        [ai[c * n + j], ai[p * n + j]] = [ai[p * n + j], ai[c * n + j]];
      }
      for (let j = 0; j < m; j++) {
        [br[c * m + j], br[p * m + j]] = [br[p * m + j], br[c * m + j]];
        [bi[c * m + j], bi[p * m + j]] = [bi[p * m + j], bi[c * m + j]];
      }
    }
    const dr = ar[c * n + c], di = ai[c * n + c];
    const dd = dr * dr + di * di;
    for (let r = c + 1; r < n; r++) {
      const xr = ar[r * n + c], xi = ai[r * n + c];
      const fr = (xr * dr + xi * di) / dd, fi = (xi * dr - xr * di) / dd;
      for (let j = c; j < n; j++) {
        ar[r * n + j] -= fr * ar[c * n + j] - fi * ai[c * n + j];
        ai[r * n + j] -= fr * ai[c * n + j] + fi * ar[c * n + j];
      }
      for (let j = 0; j < m; j++) {
        br[r * m + j] -= fr * br[c * m + j] - fi * bi[c * m + j];
        bi[r * m + j] -= fr * bi[c * m + j] + fi * br[c * m + j];
      }
    }
  }
  const xr = new Array<number>(n * m).fill(0), xi = new Array<number>(n * m).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    for (let j = 0; j < m; j++) {
      let sr = br[r * m + j], si = bi[r * m + j];
      for (let c = r + 1; c < n; c++) {
        sr -= ar[r * n + c] * xr[c * m + j] - ai[r * n + c] * xi[c * m + j];
        si -= ar[r * n + c] * xi[c * m + j] + ai[r * n + c] * xr[c * m + j];
      }
      const dr = ar[r * n + r], di = ai[r * n + r], dd = dr * dr + di * di;
      xr[r * m + j] = (sr * dr + si * di) / dd;
      xi[r * m + j] = (si * dr - sr * di) / dd;
    }
  }
  return { re: xr, im: xi };
}

/**
 * Independent evaluation of the contract equation of Link (contracts/target.ts), straight from RequiredDynamics:
 *   v'' + (2/tau) v' + v/tau^2 = (1/tau) [ sum rate Delay{v_source} + sum gain u ],  rate = rate0 exp(knob).
 */
function contractTransfer(d: RequiredDynamics, knobs: number[], freqs: number[]): CTensor {
  const n = d.populations.length;
  const R = d.regions.length;
  const re = new Float64Array(freqs.length * R * R);
  const im = new Float64Array(freqs.length * R * R);
  freqs.forEach((f, fi) => {
    const w = 2 * Math.PI * f;
    const Ar = new Array<number>(n * n).fill(0), Ai = new Array<number>(n * n).fill(0);
    d.populations.forEach((p, i) => {
      Ar[i * n + i] = 1 / (p.tau * p.tau) - w * w;
      Ai[i * n + i] = (2 / p.tau) * w;
    });
    for (const l of d.links) {
      const tau = d.populations[l.target].tau;
      const rate = l.rate0 * (l.knob === undefined ? 1 : Math.exp(knobs[l.knob]));
      let Dr = 1, Di = 0;
      const del = d.delayModel === "none" || l.kind === "self" ? 0 : l.delay;
      if (del > 0 && d.delayModel === "lag") {
        const den = 1 + (w * del) ** 2;
        Dr = 1 / den;
        Di = -(w * del) / den;
      } else if (del > 0 && d.delayModel === "pure") {
        Dr = Math.cos(w * del);
        Di = -Math.sin(w * del);
      }
      Ar[l.target * n + l.source] -= (rate / tau) * Dr;
      Ai[l.target * n + l.source] -= (rate / tau) * Di;
    }
    const Br = new Array<number>(n * R).fill(0), Bi = new Array<number>(n * R).fill(0);
    for (const dr of d.drives) Br[dr.target * R + dr.region] += dr.gain / d.populations[dr.target].tau;
    const X = cgauss(n, R, Ar, Ai, Br, Bi);
    for (const ro of d.readout) {
      for (let u = 0; u < R; u++) {
        re[fi * R * R + ro.region * R + u] += ro.weight * X.re[ro.population * R + u];
        im[fi * R * R + ro.region * R + u] += ro.weight * X.im[ro.population * R + u];
      }
    }
  });
  return { shape: [freqs.length, R, R], re, im };
}

describe("fullNetwork", () => {
  it("one unit per population; self links without a knob fold into a0; other links keep their index", () => {
    const d = cmcDynamics();
    const net = fullNetwork(d);
    expect(net.units.length).toBe(16);
    expect(net.links.length).toBe(d.links.length - 4 * 4); // four self links per region
    expect(net.knobs).toBe(d.knobs);
    for (const l of net.links) {
      const src = d.links[l.link!];
      expect(l.target).toBe(src.target);
      expect(l.coef).toBe(src.rate0 / d.populations[src.target].tau);
      expect(l.class).toBe(src.kind === "extrinsic" ? "extrinsic" : "intrinsic");
    }
    // ss: a0 = 1/tau^2 + (800/6)/tau
    const tau = 0.002;
    expect(net.units[0].a0).toBeCloseTo(1 / tau ** 2 + 800 / 6 / tau, 6);
    expect(net.units[0].a1).toBe(2 / tau);
    expect(net.drives[0]).toEqual({ region: 0, unit: 0, beta: 512 / tau });
  });

  it('delay model "none" zeroes every delay', () => {
    const net = fullNetwork(cmcDynamics({ delayModel: "none" }));
    for (const l of net.links) expect(l.delay).toBe(0);
  });

  it("a self link with a knob becomes a network link", () => {
    const d = cmcDynamics();
    const links = d.links.map((l, i) => (i === 0 ? { ...l, knob: 0 } : l));
    const net = fullNetwork({ ...d, links });
    expect(net.links.some((l) => l.target === l.source && l.link === 0)).toBe(true);
  });

  it("knobFactors = exp(sum weight * knob)", () => {
    const net = fullNetwork(cmcDynamics());
    const k = net.knobs.map((_, i) => 0.1 * i - 0.3);
    const f = knobFactors(net, k);
    net.links.forEach((l, i) => expect(f[i]).toBeCloseTo(Math.exp(l.knobs.reduce((s, x) => s + x.weight * k[x.knob], 0)), 14));
  });
});

describe("directTransfer equals the contract equation (1e-12)", () => {
  for (const model of ["none", "lag", "pure"] as const) {
    for (const regions of [2, 4, 6]) {
      it(`${model}, ${regions} regions, random knobs`, () => {
        const d = cmcDynamics({ regions, delayModel: model });
        const rng = createRng(100 + regions);
        const knobs = d.knobs.map(() => 0.5 * rng.normal());
        const a = directTransfer(fullNetwork(d), knobs, FREQS);
        const b = contractTransfer(d, knobs, FREQS);
        expect(Array.from(a.shape)).toEqual([42, regions, regions]);
        const e = relErr(a, b);
        expect(e).toBeLessThan(1e-12);
      });
    }
  }
});
