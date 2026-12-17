import { describe, expect, it } from "vitest";
import type { CTensor, Csd, RigConfig } from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { relativeError } from "../../foundation";
import { createRig, defaultRig, defaultRigExtras } from "./plant";
import { FAKE_LEADFIELD, FAKE_SPECTRA, makeFakeMachine } from "./testing/fakeMachine";
import type { FakeMachine } from "./testing/fakeMachine";
import { analyticCsd } from "./testing/expected";
import { testEstimate } from "./testing/periodogram";
import { RigError } from "./types";
import type { RigExtras } from "./types";

const FREQS = PAPER_FREQS_HZ;

function rigOn(fm: FakeMachine, cfg: Partial<RigConfig>, extras?: Partial<RigExtras>) {
  return createRig(fm.contraption, { ...defaultRig(), ...cfg }, { simulate: fm.simulate, estimate: testEstimate }, extras);
}

/** Model CSD of the fake machine with lead field and channel noise. */
function modelCsd(fm: FakeMachine, knob: number): CTensor {
  return analyticCsd(fm.transfer(FREQS, [knob]), FREQS, FAKE_SPECTRA, { leadfield: FAKE_LEADFIELD, modelNoise: true });
}

function bitsEqual(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

async function rejectsWith(p: Promise<unknown> | (() => unknown), code: RigError["code"]): Promise<void> {
  let err: unknown = null;
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(RigError);
  expect((err as RigError).code).toBe(code);
  expect((err as RigError).name).toBe("RigError");
}

/** Largest relative error over single frequency bins. */
function maxBinError(a: CTensor, b: CTensor): number {
  const [F, M] = b.shape;
  let worst = 0;
  for (let f = 0; f < F; f++) {
    let d = 0;
    let n = 0;
    for (let q = 0; q < M * M; q++) {
      const o = f * M * M + q;
      d += (a.re[o] - b.re[o]) ** 2 + (a.im[o] - b.im[o]) ** 2;
      n += b.re[o] ** 2 + b.im[o] ** 2;
    }
    worst = Math.max(worst, Math.sqrt(d / n));
  }
  return worst;
}

describe("rig defaults and plant members", () => {
  it("defaultRig and defaultRigExtras follow the plan", () => {
    const r = defaultRig();
    expect(r).toEqual({ fs: 125, duration: 120, sensorNoise: 4e-5, driveLevel: 1, estimator: "welch", marOrder: 8, seed: 1 });
    const x = defaultRigExtras(r);
    expect(x).toEqual({
      drive: "noise",
      oversample: 8,
      hold: "foh",
      settleSeconds: 2,
      settlePeriods: 2,
      band: [0.5, 1.5, 47, 55],
      maxBlockSeconds: 512,
      addModelNoise: true,
      applyLeadfield: true,
      replayDrive: true,
      freshSensorNoise: true,
    });
    expect(defaultRigExtras({ ...r, drive: "multisine" }).drive).toBe("multisine");
    expect(defaultRigExtras({ ...r, fs: 100 }).band).toEqual([0.5, 1.5, 37.6, 44]);
    expect(defaultRigExtras({ ...r, fs: 2000 }).oversample).toBe(1);
  });

  it("is a Plant: name, knobs at prior means, outputs, no transfer; config.drive sets the mode; extras override it", () => {
    const fm = makeFakeMachine();
    const a = rigOn(fm, {});
    expect(a.name).toBe("rig(noise)");
    expect(a.knobs).toBe(fm.contraption.knobs);
    expect(Array.from(a.getKnobs())).toEqual([0]);
    expect(a.outputs).toBe(2);
    expect("transfer" in a).toBe(false);
    expect(a.transfer).toBeUndefined();
    const b = rigOn(fm, { drive: "multisine" });
    expect(b.name).toBe("rig(multisine)");
    expect(b.extras.drive).toBe("multisine");
    expect(b.config.drive).toBe("multisine");
    const c = rigOn(fm, { drive: "multisine" }, { drive: "noise" });
    expect(c.extras.drive).toBe("noise");
    const d = rigOn(fm, {}, { applyLeadfield: false, addModelNoise: false });
    expect(d.outputs).toBe(2);
  });

  it("setKnobs does not clamp (-32 is stored), returns copies, and rejects a wrong length or a non-finite value", () => {
    const fm = makeFakeMachine();
    const rig = rigOn(fm, {});
    rig.setKnobs([-32]);
    expect(Array.from(rig.getKnobs())).toEqual([-32]);
    rig.setKnobs([7]);
    expect(Array.from(rig.getKnobs())).toEqual([7]);
    const k = rig.getKnobs();
    k[0] = 1;
    expect(rig.getKnobs()[0]).toBe(7);
    expect(() => rig.setKnobs([0, 0])).toThrow(RigError);
    expect(() => rig.setKnobs([])).toThrow(RigError);
    expect(() => rig.setKnobs([Number.NaN])).toThrow(RigError);
  });

  it("rejects bad configurations with code bad-config", async () => {
    const fm = makeFakeMachine();
    await rejectsWith(() => rigOn(fm, {}, { applyLeadfield: false, addModelNoise: true }), "bad-config");
    await rejectsWith(() => rigOn(fm, {}, { applyLeadfield: false }), "bad-config");
    await rejectsWith(() => rigOn(fm, { fs: 0 }), "bad-config");
    await rejectsWith(() => rigOn(fm, { duration: -1 }), "bad-config");
    await rejectsWith(() => rigOn(fm, { seed: 1.5 }), "bad-config");
    await rejectsWith(() => rigOn(fm, { driveLevel: 0 }), "bad-config");
    await rejectsWith(() => rigOn(fm, {}, { oversample: 0 }), "bad-config");
    await rejectsWith(() => rigOn(fm, {}, { band: [0.5, 1.5, 47, 70] }), "bad-config");
    const noise = rigOn(fm, {});
    await rejectsWith(() => noise.measuredTransfer(FREQS), "bad-config");
    const ms = rigOn(fm, { drive: "multisine" });
    await rejectsWith(() => ms.record(), "bad-config");
  });

  it("rejects frequencies the mode cannot measure with code bad-frequency", async () => {
    const fm = makeFakeMachine();
    const noise = rigOn(fm, { duration: 8 });
    await rejectsWith(noise.csd([2]), "bad-frequency");
    await rejectsWith(noise.csd([47]), "bad-frequency");
    await rejectsWith(noise.csd([0]), "bad-frequency");
    const ms = rigOn(fm, { duration: 6, drive: "multisine" });
    await rejectsWith(ms.csd([4.3]), "bad-frequency");
    await rejectsWith(ms.csd([60]), "bad-frequency");
    await rejectsWith(ms.csd([4, 4]), "bad-frequency");
    expect(noise.diagnostics.evaluations).toBe(0);
  });
});

describe("rig, multisine mode", () => {
  it("csd equals L T diag(Gu) T^H L^T + Gn + diag(Gs) to 1e-6, and measuredTransfer equals T to 1e-6 with phase", async () => {
    const fm = makeFakeMachine();
    // R = 2 regions, P = 1 s, 2 settle periods + 1 measured period per region.
    const rig = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" });
    for (const k of [0, 0.3]) {
      rig.setKnobs([k]);
      const s = await rig.csd(FREQS);
      expect(Array.from(s.freqs)).toEqual(FREQS);
      expect(s.data.shape).toEqual([42, 2, 2]);
      const e = relativeError(s.data, modelCsd(fm, k));
      expect(e).toBeLessThanOrEqual(1e-6);
      const T = await rig.measuredTransfer(FREQS);
      expect(T.shape).toEqual([42, 2, 2]);
      expect(relativeError(T, fm.transfer(FREQS, [k]))).toBeLessThanOrEqual(1e-6);
    }
    const last = rig.diagnostics.last!;
    expect(last.drive).toBe("multisine");
    expect(last.periods).toBe(1);
    expect(last.periodSeconds).toBe(1);
    expect(last.blocks).toBe(2);
    expect(last.sensorFloor).toBe(0);
    expect(rig.diagnostics.evaluations).toBe(4);
    // 4 measurements x 2 regions x 3 periods x 1000 steps.
    expect(rig.diagnostics.steps).toBe(4 * 2 * 3 * 1000);
    expect(rig.diagnostics.simulatedSeconds).toBeCloseTo(24, 9);
  });

  it("works with a zero-order-hold machine and hold 'zoh' to 1e-6", async () => {
    const fm = makeFakeMachine({ hold: "zoh" });
    const rig = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" }, { hold: "zoh" });
    rig.setKnobs([0.3]);
    expect(relativeError((await rig.csd(FREQS)).data, modelCsd(fm, 0.3))).toBeLessThanOrEqual(1e-6);
    expect(relativeError(await rig.measuredTransfer(FREQS), fm.transfer(FREQS, [0.3]))).toBeLessThanOrEqual(1e-6);
  });

  it("the wrong hold correction is visible: transfer error above 1e-2, CSD error above 1e-4 in the top bin, far above the right hold", async () => {
    for (const [machineHold, rigHold] of [
      ["foh", "zoh"],
      ["zoh", "foh"],
    ] as const) {
      const fm = makeFakeMachine({ hold: machineHold });
      const right = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" }, { hold: machineHold, oversample: 8 });
      const wrong = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" }, { hold: rigHold, oversample: 8 });
      const ex = modelCsd(fm, 0);
      const eRight = relativeError((await right.csd(FREQS)).data, ex);
      const sWrong = (await wrong.csd(FREQS)).data;
      const eWrong = relativeError(sWrong, ex);
      // Whole grid: 8.6e-5 on this machine (its spectrum is dominated by the low bins); the top bin shows 6.5e-3.
      expect(eWrong).toBeGreaterThan(1e4 * eRight);
      expect(maxBinError(sWrong, ex)).toBeGreaterThan(1e-4);
      expect(relativeError(await wrong.measuredTransfer(FREQS), fm.transfer(FREQS, [0]))).toBeGreaterThan(1e-2);
    }
  });

  it("settlePeriods 0 leaves the start transient in the measurement: error above 1e-2", async () => {
    const fm = makeFakeMachine();
    // One measured period per region in both cases.
    const settled = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" });
    const unsettled = rigOn(fm, { duration: 2, sensorNoise: 0, drive: "multisine" }, { settlePeriods: 0 });
    const ex = modelCsd(fm, 0);
    expect(relativeError((await settled.csd(FREQS)).data, ex)).toBeLessThan(1e-6);
    await unsettled.csd(FREQS);
    expect(unsettled.diagnostics.last!.periods).toBe(1);
    expect(relativeError((await unsettled.csd(FREQS)).data, ex)).toBeGreaterThan(1e-2);
  });

  it("reports the periodicity of the first two measured periods", async () => {
    const fm = makeFakeMachine();
    const rig = rigOn(fm, { duration: 8, sensorNoise: 0, drive: "multisine" });
    await rig.csd(FREQS);
    expect(rig.diagnostics.last!.periods).toBe(2);
    expect(rig.diagnostics.last!.periodicityError).toBeLessThan(1e-9);
    const raw = rigOn(fm, { duration: 4, sensorNoise: 0, drive: "multisine" }, { settlePeriods: 0 });
    await raw.csd(FREQS);
    expect(raw.diagnostics.last!.periodicityError).toBeGreaterThan(1e-2);
  });

  it("regionCsd is the neural part in region space; applyLeadfield and addModelNoise false give the same", async () => {
    const fm = makeFakeMachine();
    const region = analyticCsd(fm.transfer(FREQS, [0.2]), FREQS, FAKE_SPECTRA);
    const rig = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" });
    rig.setKnobs([0.2]);
    expect(relativeError((await rig.regionCsd(FREQS)).data, region)).toBeLessThanOrEqual(1e-6);
    const bare = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" }, { applyLeadfield: false, addModelNoise: false });
    bare.setKnobs([0.2]);
    expect(relativeError((await bare.csd(FREQS)).data, region)).toBeLessThanOrEqual(1e-6);
    const noNoise = rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine" }, { addModelNoise: false });
    noNoise.setKnobs([0.2]);
    const lf = analyticCsd(fm.transfer(FREQS, [0.2]), FREQS, FAKE_SPECTRA, { leadfield: FAKE_LEADFIELD });
    expect(relativeError((await noNoise.csd(FREQS)).data, lf)).toBeLessThanOrEqual(1e-6);
  });

  it("driveLevel does not change the measured CSD; sensor noise changes it by about 5.8 * sensorNoise per period", async () => {
    const fm = makeFakeMachine();
    const a = await rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine", driveLevel: 1 }).csd(FREQS);
    const b = await rigOn(fm, { duration: 6, sensorNoise: 0, drive: "multisine", driveLevel: 100 }).csd(FREQS);
    expect(relativeError(b.data, a.data)).toBeLessThanOrEqual(1e-9);
    const noisy = rigOn(fm, { duration: 6, sensorNoise: 1e-3, drive: "multisine" });
    const c = await noisy.csd(FREQS);
    const e = relativeError(c.data, a.data);
    expect(e).toBeGreaterThan(0);
    expect(e).toBeLessThan(1e-2);
    expect(noisy.diagnostics.last!.sensorFloor).toBeCloseTo((2 * 1e-6) / 125, 15);
  });

  it("diverges with code 'diverged' when the machine is unstable (knob +6)", async () => {
    const fm = makeFakeMachine();
    const ms = rigOn(fm, { duration: 6, drive: "multisine" });
    ms.setKnobs([6]);
    await rejectsWith(ms.csd(FREQS), "diverged");
    const noise = rigOn(fm, { duration: 8 });
    noise.setKnobs([6]);
    await rejectsWith(noise.csd(FREQS), "diverged");
  });
});

describe("rig, noise mode", () => {
  it(
    "the error falls from 64 s to 1024 s by a factor between 3 and 5 (root mean square over 16 seeds)",
    async () => {
      const fm = makeFakeMachine();
      const neural = analyticCsd(fm.transfer(FREQS, [0]), FREQS, FAKE_SPECTRA, { leadfield: FAKE_LEADFIELD });
      const rms: number[] = [];
      for (const duration of [64, 1024]) {
        let s2 = 0;
        for (let seed = 1; seed <= 16; seed++) {
          const rig = rigOn(fm, { duration, sensorNoise: 0, seed }, { addModelNoise: false });
          s2 += relativeError((await rig.csd(FREQS)).data, neural) ** 2;
          if (seed === 1) {
            const last = rig.diagnostics.last!;
            expect(last.blocks).toBe(duration > 512 ? 2 : 1);
            expect(last.effectiveAverages).toBeGreaterThan(0.94 * last.segments!);
          }
        }
        rms.push(Math.sqrt(s2 / 16));
      }
      const factor = rms[0] / rms[1];
      expect(factor).toBeGreaterThanOrEqual(3);
      expect(factor).toBeLessThanOrEqual(5);
    },
    120_000,
  );

  it("driveLevel 1 and 100 give the same CSD to 1e-9 without sensor noise", async () => {
    const fm = makeFakeMachine();
    const a = await rigOn(fm, { duration: 16, sensorNoise: 0, driveLevel: 1 }).csd(FREQS);
    const b = await rigOn(fm, { duration: 16, sensorNoise: 0, driveLevel: 100 }).csd(FREQS);
    expect(relativeError(b.data, a.data)).toBeLessThanOrEqual(1e-9);
  });

  it("the same seed twice gives identical bits; another seed differs", async () => {
    const fm = makeFakeMachine();
    const a = await rigOn(fm, { duration: 16 }).csd(FREQS);
    const b = await rigOn(fm, { duration: 16 }).csd(FREQS);
    const c = await rigOn(fm, { duration: 16, seed: 2 }).csd(FREQS);
    expect(bitsEqual(a.data.re, b.data.re) && bitsEqual(a.data.im, b.data.im)).toBe(true);
    expect(relativeError(c.data, a.data)).toBeGreaterThan(0.05);
  });

  it("freshSensorNoise redraws the noise at each evaluation; false does not; replayDrive false redraws the drive", async () => {
    const fm = makeFakeMachine();
    const run = async (extras: Partial<RigExtras>, sensorNoise: number): Promise<[Csd, Csd]> => {
      const rig = rigOn(fm, { duration: 16, sensorNoise }, extras);
      const first = await rig.csd(FREQS);
      rig.setKnobs([0.1]);
      await rig.csd(FREQS);
      rig.setKnobs([0]);
      const third = await rig.csd(FREQS);
      expect(rig.diagnostics.evaluations).toBe(3);
      return [first, third];
    };
    const [a1, a3] = await run({}, 0.05);
    expect(bitsEqual(a1.data.re, a3.data.re)).toBe(false);
    const [b1, b3] = await run({ freshSensorNoise: false }, 0.05);
    expect(bitsEqual(b1.data.re, b3.data.re) && bitsEqual(b1.data.im, b3.data.im)).toBe(true);
    const [c1, c3] = await run({ replayDrive: false }, 0);
    expect(relativeError(c3.data, c1.data)).toBeGreaterThan(0.05);
    const [d1, d3] = await run({}, 0);
    expect(bitsEqual(d1.data.re, d3.data.re) && bitsEqual(d1.data.im, d3.data.im)).toBe(true);
  });

  it("caches the last result: two csd calls at the same knobs and frequencies make one measurement", async () => {
    const fm = makeFakeMachine();
    const rig = rigOn(fm, { duration: 16 });
    const calls0 = fm.simulateCalls;
    const a = await rig.csd(FREQS);
    a.data.re[0] = 12345; // the caller's copy; the cache must not change
    const b = await rig.csd(Float64Array.from(FREQS));
    expect(rig.diagnostics.evaluations).toBe(1);
    expect(fm.simulateCalls - calls0).toBe(1);
    expect(b.data.re[0]).not.toBe(12345);
    await rig.csd(FREQS.slice(0, 10));
    expect(rig.diagnostics.evaluations).toBe(2);
    rig.setKnobs([0.1]);
    await rig.csd(FREQS.slice(0, 10));
    expect(rig.diagnostics.evaluations).toBe(3);
  });

  it("regionCsd and applyLeadfield false give the region CSD; the lead field scales it by 100 here", async () => {
    const fm = makeFakeMachine();
    const rig = rigOn(fm, { duration: 32, sensorNoise: 0 }, { addModelNoise: false });
    const region = await rig.regionCsd(FREQS);
    const modes = await rig.csd(FREQS);
    expect(region.data.shape).toEqual([42, 2, 2]);
    for (let q = 0; q < region.data.re.length; q++) {
      expect(modes.data.re[q]).toBeCloseTo(100 * region.data.re[q], 6);
      expect(modes.data.im[q]).toBeCloseTo(100 * region.data.im[q], 6);
    }
    const bare = rigOn(fm, { duration: 32, sensorNoise: 0 }, { applyLeadfield: false, addModelNoise: false });
    const b = await bare.csd(FREQS);
    expect(bitsEqual(b.data.re, region.data.re)).toBe(true);
  });

  it("adds Gn to every entry and Gs to the diagonal", async () => {
    const fm = makeFakeMachine();
    const plain = await rigOn(fm, { duration: 16, sensorNoise: 0 }, { addModelNoise: false }).csd(FREQS);
    const withNoise = await rigOn(fm, { duration: 16, sensorNoise: 0 }).csd(FREQS);
    for (let f = 0; f < FREQS.length; f++)
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 2; j++) {
          const o = f * 4 + i * 2 + j;
          const add = FAKE_SPECTRA.noiseCommon(FREQS[f]) + (i === j ? FAKE_SPECTRA.noiseSpecific(FREQS[f], i) : 0);
          expect(withNoise.data.re[o] - plain.data.re[o]).toBeCloseTo(add, 10);
          expect(withNoise.data.im[o]).toBe(plain.data.im[o]);
        }
  });

  it("sensor noise adds sensorNoise^2 / fs to the region auto-spectra (within 10%)", async () => {
    const fm = makeFakeMachine();
    const extras = { applyLeadfield: false, addModelNoise: false };
    const sigma = 20;
    const clean = await rigOn(fm, { duration: 240, sensorNoise: 0 }, extras).regionCsd(FREQS);
    const noisyRig = rigOn(fm, { duration: 240, sensorNoise: sigma }, extras);
    const noisy = await noisyRig.regionCsd(FREQS);
    let s = 0;
    for (let f = 0; f < FREQS.length; f++) for (let i = 0; i < 2; i++) s += noisy.data.re[f * 4 + i * 3] - clean.data.re[f * 4 + i * 3];
    const mean = s / (2 * FREQS.length);
    expect(Math.abs(mean / (sigma ** 2 / 125) - 1)).toBeLessThanOrEqual(0.1);
    expect(noisyRig.diagnostics.last!.sensorFloor).toBeCloseTo(sigma ** 2 / 125, 12);
  });

  it("record returns block 0: sampled region signals with sensor noise and the drive at the same instants", () => {
    const fm = makeFakeMachine();
    const rig = rigOn(fm, { duration: 10, sensorNoise: 0 });
    const rec = rig.record();
    expect(rec.fs).toBe(125);
    expect(rec.signals.length).toBe(2);
    expect(rec.drive.length).toBe(2);
    expect(rec.signals[0].length).toBe(1250);
    expect(rec.drive[1].length).toBe(1250);
    expect(rig.diagnostics.evaluations).toBe(1);
    // The drive is the replayed noise drive: a second record gives the same drive and, without sensor noise, the same signals.
    const again = rig.record();
    expect(bitsEqual(again.drive[0], rec.drive[0])).toBe(true);
    expect(bitsEqual(again.signals[1], rec.signals[1])).toBe(true);
    // The region RMS is of the order the drive and machine give, and finite.
    for (const v of rig.diagnostics.last!.rmsRegion) expect(Number.isFinite(v) && v > 0).toBe(true);
  });

  it("splits long records into equal blocks and sums the effective averages over blocks", async () => {
    const fm = makeFakeMachine();
    const rig = rigOn(fm, { duration: 40, sensorNoise: 0 }, { maxBlockSeconds: 16 });
    await rig.csd(FREQS);
    const last = rig.diagnostics.last!;
    expect(last.blocks).toBe(3);
    // 5000 samples in 3 blocks of 1666; each block: floor((1666 - 250) / 125) + 1 = 12 segments.
    expect(last.segments).toBe(36);
    expect(last.effectiveAverages).toBeGreaterThan(0.94 * 36);
    expect(last.effectiveAverages).toBeLessThan(36);
  });
});
