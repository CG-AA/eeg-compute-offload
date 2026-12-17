// makePlant (plan 4.13, 1.3 items 1, 3, 5): knob handling, CSD formula and Hermitian slices, followers off.
import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../../contracts";
import { defaultParams } from "../defaults";
import { cmcDynamics } from "../testing/cmc";
import { relErr } from "../testing/pipeline";
import { createMachineApi } from "./api";

const api = createMachineApi();
const FREQS = PAPER_FREQS_HZ;
const d = cmcDynamics();
const c = api.compile(d, defaultParams());

describe("knobs", () => {
  it("starts at the prior means, getKnobs returns a copy, name and outputs", () => {
    const p = api.plant(c);
    expect(Array.from(p.getKnobs())).toEqual(d.knobs.map((k) => k.priorMean));
    p.getKnobs()[0] = 3;
    expect(p.getKnobs()[0]).toBe(d.knobs[0].priorMean);
    expect(p.name).toBe("machine (full, realistic)");
    expect(p.outputs).toBe(d.leadfield.length);
    expect(p.knobs).toBe(d.knobs);
  });

  it("setKnobs does not clamp, throws RangeError on a wrong length or a non-finite value", () => {
    const p = api.plant(c);
    const k = new Float64Array(d.knobs.length).fill(9);
    p.setKnobs(k);
    expect(Array.from(p.getKnobs())).toEqual(Array.from(k));
    expect(() => p.setKnobs([1, 2])).toThrow(RangeError);
    k[2] = Number.NaN;
    expect(() => p.setKnobs(k)).toThrow(RangeError);
  });

  it("a knob change changes the transfer; two plants of one machine are independent", () => {
    const a = api.plant(c);
    const b = api.plant(c);
    const T0 = a.transfer!(FREQS);
    b.setKnobs(new Float64Array(d.knobs.length).fill(0.5));
    expect(relErr(b.transfer!(FREQS), T0)).toBeGreaterThan(1e-3);
    expect(relErr(a.transfer!(FREQS), T0)).toBe(0);
  });

  it("knobs at -32 uncouple the regions (idealised, 1e-9 of the diagonal)", () => {
    const p = api.plant(api.compile(d, { ...defaultParams(), idealised: true }));
    p.setKnobs(new Float64Array(d.knobs.length).fill(-32));
    const T = p.transfer!(FREQS);
    const R = 4;
    for (let f = 0; f < FREQS.length; f++) {
      let diag = 0;
      for (let i = 0; i < R; i++) diag = Math.max(diag, Math.hypot(T.re[(f * R + i) * R + i], T.im[(f * R + i) * R + i]));
      for (let i = 0; i < R; i++) for (let j = 0; j < R; j++) if (i !== j) expect(Math.hypot(T.re[(f * R + i) * R + j], T.im[(f * R + i) * R + j])).toBeLessThan(1e-9 * diag);
    }
  });
});

describe("csd", () => {
  it("equals T diag(Gu) T^H + Gn + diag(Gs) and every slice is Hermitian", async () => {
    // A non-identity lead field with more modes than regions.
    const L = [
      [1, 0.2, 0, -0.1],
      [0, 1, 0.3, 0],
      [0.5, 0, 1, 0],
      [0, 0, 0.1, 1],
      [0.2, 0.2, 0.2, 0.2],
    ];
    const dl = { ...d, leadfield: L };
    const p = api.plant(api.compile(dl, defaultParams()));
    p.setKnobs(new Float64Array(d.knobs.length).fill(0.3));
    const T = p.transfer!(FREQS);
    const S = await p.csd(FREQS);
    const M = L.length;
    const U = 4;
    expect(Array.from(T.shape)).toEqual([FREQS.length, M, U]);
    expect(Array.from(S.data.shape)).toEqual([FREQS.length, M, M]);
    expect(Array.from(S.freqs)).toEqual([...FREQS]);
    let num = 0;
    let den = 0;
    for (let f = 0; f < FREQS.length; f++) {
      const fz = FREQS[f];
      for (let i = 0; i < M; i++) {
        for (let j = 0; j < M; j++) {
          let wr = d.spectra.noiseCommon(fz) + (i === j ? d.spectra.noiseSpecific(fz, i) : 0);
          let wi = 0;
          for (let u = 0; u < U; u++) {
            const a = (f * M + i) * U + u;
            const b = (f * M + j) * U + u;
            const g = d.spectra.innovation(fz, u);
            wr += (T.re[a] * T.re[b] + T.im[a] * T.im[b]) * g;
            wi += (T.im[a] * T.re[b] - T.re[a] * T.im[b]) * g;
          }
          const k = (f * M + i) * M + j;
          const kt = (f * M + j) * M + i;
          num += (S.data.re[k] - wr) ** 2 + (S.data.im[k] - wi) ** 2;
          den += wr * wr + wi * wi;
          expect(S.data.re[k]).toBe(S.data.re[kt]);
          expect(S.data.im[k] + S.data.im[kt]).toBe(0);
        }
      }
    }
    expect(Math.sqrt(num / den)).toBeLessThanOrEqual(1e-13);
  });

  it("rejects a non-finite frequency", async () => {
    await expect(api.plant(c).csd([4, Number.NaN])).rejects.toThrow(RangeError);
  });
});
