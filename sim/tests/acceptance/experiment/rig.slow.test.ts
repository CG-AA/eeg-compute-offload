// RIG-like, RIG-floor, RIG-leadfield, RIG-sensor-floor (experiment plan section 6). Time simulations: slow (addendum A2).
import { describe, expect, it } from "vitest";
import type { CTensor, Contraption, Csd, Plant, RigConfig } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { target } from "../../../src/target";
import { machine } from "../../../src/machine";
import { experiment } from "../../../src/experiment";
import { SKIP_SLOW, ct, ideal, priorMeansOf, relErr } from "./helpers";

/** S = T diag(Gu) T^H + Gn * ones + diag(Gs), built here from the plant's transfer and the dynamics' spectra (units.ts rule 6). */
function modelCsd(plant: Plant, c: Contraption, freqs: readonly number[]): CTensor {
  if (!plant.transfer) throw new Error("machine plant has no transfer");
  const T = plant.transfer(freqs);
  const [F, M, U] = T.shape;
  const sp = c.dynamics.spectra;
  const out = ct([F, M, M]);
  for (let f = 0; f < F; f++) {
    const fz = freqs[f];
    const gu = Array.from({ length: U }, (_, r) => sp.innovation(fz, r));
    const gn = sp.noiseCommon(fz);
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < U; r++) {
          const a = f * M * U + i * U + r;
          const b = f * M * U + j * U + r;
          // T[i][r] * Gu[r] * conj(T[j][r])
          sr += gu[r] * (T.re[a] * T.re[b] + T.im[a] * T.im[b]);
          si += gu[r] * (T.im[a] * T.re[b] - T.re[a] * T.im[b]);
        }
        sr += gn;
        if (i === j) sr += sp.noiseSpecific(fz, i);
        out.re[f * M * M + i * M + j] = sr;
        out.im[f * M * M + i * M + j] = si;
      }
    }
  }
  return out;
}

function alternating(n: number): Float64Array {
  return Float64Array.from({ length: n }, (_, k) => 0.3 * (k % 2 === 0 ? 1 : -1));
}

async function at(p: Plant, knobs: ArrayLike<number>): Promise<Csd> {
  p.setKnobs(knobs);
  return p.csd(PAPER_FREQS_HZ);
}

describe.skipIf(SKIP_SLOW)("experiment rig (slow)", () => {
  it(
    "RIG-like: machine plant CSD is T diag(Gu) T^H + Gn + diag(Gs); multisine rig matches it within 2e-3",
    async () => {
      const c = ideal();
      const plant = machine.plant(c) as Plant;
      const cfg: RigConfig = { ...(experiment.defaultRig() as RigConfig), duration: 12, sensorNoise: 0 };
      const r = experiment.extras.rig(c, cfg, { drive: "multisine" }) as Plant;

      expect(r.outputs).toBe(plant.outputs);
      expect(r.knobs.map((k) => k.id)).toEqual(plant.knobs.map((k) => k.id));
      expect(r.transfer).toBeUndefined();

      const settings: [string, Float64Array][] = [
        ["prior means", priorMeansOf(plant)],
        ["0.3 * (-1)^k", alternating(plant.knobs.length)],
      ];
      for (const [label, knobs] of settings) {
        const pc = await at(plant, knobs);
        const built = modelCsd(plant, c, PAPER_FREQS_HZ);
        const ea = relErr(pc.data, built);
        const rc = await at(r, knobs);
        const eb = relErr(rc.data, pc.data);
        console.log(`RIG-like at ${label}: plant vs built ${ea}; rig vs plant ${eb}`);
        expect(ea, `(a) at ${label}`).toBeLessThanOrEqual(1e-10);
        expect(eb, `(b) at ${label}`).toBeLessThanOrEqual(2e-3);
      }
    },
    120_000,
  );

  it(
    "RIG-floor: multisine rig against the analytic plant at oversample 8 (default), 16 and 4, each within 2e-3",
    async () => {
      const c = ideal();
      const plant = machine.plant(c) as Plant;
      const prior = priorMeansOf(plant);
      const ref = await at(plant, prior);
      const cfg: RigConfig = { ...(experiment.defaultRig() as RigConfig), duration: 12, sensorNoise: 0 };
      const results: string[] = [];
      for (const extras of [{ drive: "multisine" as const }, { drive: "multisine" as const, oversample: 16 }, { drive: "multisine" as const, oversample: 4 }]) {
        const r = experiment.extras.rig(c, cfg, extras) as Plant;
        const e = relErr((await at(r, prior)).data, ref.data);
        results.push(`oversample ${"oversample" in extras ? extras.oversample : "default"}: ${e}`);
        expect(e, JSON.stringify(extras)).toBeLessThanOrEqual(2e-3);
      }
      console.log(`RIG-floor: ${results.join("; ")}`);
    },
    120_000,
  );

  it(
    "RIG-leadfield: 8 output modes through a synthetic lead field; rig matches the plant within 2e-3",
    async () => {
      const t8 = target.extras.withLeadfield(target.defaultTable(), target.extras.syntheticLeadfield(8, 4));
      const c = machine.compile(target.requiredDynamics(t8), { ...machine.defaultParams(), idealised: true }) as Contraption;
      const plant = machine.plant(c) as Plant;
      const cfg: RigConfig = { ...(experiment.defaultRig() as RigConfig), duration: 12, sensorNoise: 0 };
      const r = experiment.extras.rig(c, cfg, { drive: "multisine" }) as Plant;
      expect(r.outputs).toBe(8);
      const prior = priorMeansOf(plant);
      const e = relErr((await at(r, prior)).data, (await at(plant, prior)).data);
      console.log(`RIG-leadfield: relErr ${e}`);
      expect(e).toBeLessThanOrEqual(2e-3);
    },
    120_000,
  );

  it(
    "RIG-sensor-floor: sensor noise 0.4 adds 0.4^2 / 125 to the region auto-spectra (within 10%)",
    async () => {
      const c = ideal();
      const base = experiment.defaultRig() as RigConfig;
      const cfg: RigConfig = { ...base, duration: 240 };
      const extras = { applyLeadfield: false, addModelNoise: false };
      const clean = experiment.extras.rig(c, { ...cfg, sensorNoise: 0 }, extras);
      const noisy = experiment.extras.rig(c, { ...cfg, sensorNoise: 0.4 }, extras);
      const prior = priorMeansOf(clean as Plant);
      clean.setKnobs(prior);
      noisy.setKnobs(prior);
      const a = (await clean.regionCsd(PAPER_FREQS_HZ)) as Csd;
      const b = (await noisy.regionCsd(PAPER_FREQS_HZ)) as Csd;
      const [F, R] = a.data.shape;
      let s = 0;
      for (let f = 0; f < F; f++) for (let i = 0; i < R; i++) s += b.data.re[f * R * R + i * R + i] - a.data.re[f * R * R + i * R + i];
      const mean = s / (F * R);
      const expected = 0.4 ** 2 / 125;
      console.log(`RIG-sensor-floor: mean auto-spectrum difference ${mean} (expected ${expected})`);
      expect(Math.abs(mean / expected - 1)).toBeLessThanOrEqual(0.1);
    },
    300_000,
  );
});
