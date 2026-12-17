// Spectral model: the structured-innovation factor Mu and the filter phi (plan 4.10).
import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import { spectralModel } from "./spectra";
import { defaultTable } from "./table";

describe("spectralModel", () => {
  const grid = [...PAPER_FREQS_HZ];

  it("the DCT factor Mu and the filter phi are 1 at d = 0, f = 0", () => {
    const t = defaultTable();
    const plain = spectralModel(t);
    const ext = spectralModel(t, { d: [[0, 0, 0, 0], [0, 0, 0, 0]], f: [0, 0], gridHz: grid });
    for (const f of grid) {
      for (let r = 0; r < 4; r++) expect(ext.innovation(f, r)).toBe(plain.innovation(f, r));
      expect(ext.noiseCommon(f)).toBe(plain.noiseCommon(f));
      expect(ext.noiseSpecific(f, 2)).toBe(plain.noiseSpecific(f, 2));
    }
  });

  it("Mu = exp(sum_k sqrt(2/nf) cos(pi (2i + 1) k / (2 nf)) d[k-1][r]) and phi = exp(f0 + f1 (i + 1)/nf)", () => {
    const t = defaultTable();
    const d = [[0.3, -0.1, 0, 0.2], [0.05, 0.4, -0.2, 0]];
    const ff: [number, number] = [0.2, -0.5];
    const plain = spectralModel(t);
    const ext = spectralModel(t, { d, f: ff, gridHz: grid });
    const nf = grid.length;
    for (const i of [0, 7, 41]) {
      const f = grid[i];
      const phi = Math.exp(ff[0] + (ff[1] * (i + 1)) / nf);
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 1; k <= 2; k++) s += Math.sqrt(2 / nf) * Math.cos((Math.PI * (2 * i + 1) * k) / (2 * nf)) * d[k - 1][r];
        expect(ext.innovation(f, r) / plain.innovation(f, r)).toBeCloseTo(Math.exp(s) * phi, 13);
      }
      expect(ext.noiseCommon(f) / plain.noiseCommon(f)).toBeCloseTo(phi, 13);
      expect(ext.noiseSpecific(f, 1) / plain.noiseSpecific(f, 1)).toBeCloseTo(phi, 13);
    }
  });

  it("channel noise uses the exponent of channel 0 for every channel (spm_csd_mtf_gu.m:77)", () => {
    const t = { ...defaultTable(), c: [[0, 0.5], [0, -0.7], [0, 0], [0, 0]] as [number, number][] };
    const sp = spectralModel(t);
    expect(sp.noiseSpecific(10, 1)).toBeCloseTo(Math.exp(-2) * Math.pow(10, -Math.exp(0.5)), 15);
  });
});
