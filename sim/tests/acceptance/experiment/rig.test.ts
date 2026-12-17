// RIG-default, RIG-knobs, RIG-determinism, RIG-drive-level (experiment plan section 6). Short records only.
import { describe, expect, it } from "vitest";
import type { Csd, Plant, RigConfig } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { experiment } from "../../../src/experiment";
import { bitsEqual, ideal, priorMeansOf, relErr } from "./helpers";

async function measureAtPrior(rig: Plant): Promise<Csd> {
  rig.setKnobs(priorMeansOf(rig));
  return rig.csd(PAPER_FREQS_HZ);
}

describe("experiment rig", () => {
  it("RIG-default: the default rig configuration", () => {
    const r = experiment.defaultRig() as RigConfig;
    expect(r.fs).toBe(125);
    expect(r.estimator).toBe("welch");
    expect(r.marOrder).toBe(8);
    expect(r.driveLevel).toBe(1);
    expect(r.duration).toBeGreaterThan(0);
    expect(r.sensorNoise).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(r.seed)).toBe(true);
  });

  it("RIG-knobs: setKnobs does not clamp (-32 is stored); wrong length throws", () => {
    const rig = experiment.rigPlant(ideal(), experiment.defaultRig()) as Plant;
    const off = new Float64Array(rig.knobs.length).fill(-32);
    rig.setKnobs(off);
    const back = rig.getKnobs();
    expect(back.length).toBe(rig.knobs.length);
    for (const v of back) expect(v).toBe(-32);
    expect(() => rig.setKnobs(new Float64Array(rig.knobs.length + 1))).toThrow();
    expect(() => rig.setKnobs(new Float64Array(Math.max(0, rig.knobs.length - 1)))).toThrow();
  });

  it("RIG-determinism: same seed gives identical bits; another seed differs by more than 5%", async () => {
    const c = ideal();
    const base = experiment.defaultRig() as RigConfig;
    const cfg: RigConfig = { ...base, duration: 16 };
    const a = await measureAtPrior(experiment.rigPlant(c, cfg));
    const b = await measureAtPrior(experiment.rigPlant(c, cfg));
    const other = await measureAtPrior(experiment.rigPlant(c, { ...cfg, seed: cfg.seed + 1 }));
    expect(bitsEqual(a.data.re, b.data.re)).toBe(true);
    expect(bitsEqual(a.data.im, b.data.im)).toBe(true);
    const e = relErr(other.data, a.data);
    console.log(`RIG-determinism: relErr between seeds ${e}`);
    expect(e).toBeGreaterThan(0.05);
  });

  it("RIG-drive-level: driveLevel 1 and 100 give the same CSD to 1e-8 without sensor noise", async () => {
    const c = ideal();
    const base = experiment.defaultRig() as RigConfig;
    const cfg: RigConfig = { ...base, duration: 16, sensorNoise: 0 };
    const s1 = await measureAtPrior(experiment.rigPlant(c, { ...cfg, driveLevel: 1 }));
    const s100 = await measureAtPrior(experiment.rigPlant(c, { ...cfg, driveLevel: 100 }));
    const e = relErr(s100.data, s1.data);
    console.log(`RIG-drive-level: relErr ${e}`);
    expect(e).toBeLessThanOrEqual(1e-8);
  });
});
