import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import { relFrobenius } from "../worker/numeric";
import { createMockBackend } from "./index";
import { KnobBox } from "./context";
import { forwardMask, mockKnobsOf, referenceSpec } from "./target";
import { csdFromTransfer, delayFactor, F0, outputTransfer, sourceTransfer, staticCoupling, toySpectra, toyTransfer } from "./toy";

const F = Float64Array.from(PAPER_FREQS_HZ);
const b = () => createMockBackend({ delayScale: 0 });

describe("mock toy model", () => {
  it("F0, delay factors and coupling", () => {
    expect(F0(0)).toBe(7);
    expect(F0(2)).toBe(12);
    expect(delayFactor("none", 10, 0.008)).toEqual([1, 0]);
    const [re, im] = delayFactor("pure", 10, 0.008);
    expect(Math.hypot(re, im)).toBeCloseTo(1, 12);
    const lag = delayFactor("lag", 10, 0.008);
    expect(Math.hypot(lag[0], lag[1])).toBeLessThan(1);
    const t = b().target.defaultTable();
    const spec = referenceSpec(t, "lag");
    const C = staticCoupling(spec, new Float64Array(12));
    expect(C.length).toBe(4);
  });

  it("transfer shapes and the first-order structure", () => {
    const t = b().target.defaultTable();
    const spec = referenceSpec(t, "lag");
    const k = new Float64Array(12);
    const X = sourceTransfer(spec, k, F);
    expect(X.shape).toEqual([42, 4, 4]);
    const T = outputTransfer(t.L, X);
    expect(T.shape).toEqual([42, 4, 4]);
    expect(relFrobenius(T, toyTransfer(spec, k, F))).toBe(0);
    const S = csdFromTransfer(T, F, toySpectra(t.a, t.b, t.c));
    for (let f = 0; f < 42; f++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const a = (f * 4 + i) * 4 + j;
      const c = (f * 4 + j) * 4 + i;
      expect(S.re[a]).toBe(S.re[c]);
      expect(S.im[a] === -S.im[c]).toBe(true);
    }
    const S2 = csdFromTransfer(T, F, toySpectra(t.a, t.b, t.c), 2);
    expect(relFrobenius(S2, S)).toBeGreaterThan(0);
  });

  it("KnobBox copies and checks the length", () => {
    const specs = mockKnobsOf(b().target.defaultTable()).slice(0, 2);
    const box = new KnobBox(specs, [1, 2]);
    const g = box.get();
    g[0] = 9;
    expect(box.get()[0]).toBe(1);
    expect(() => box.set([1])).toThrow();
  });
});

describe("mock target", () => {
  it("defaultTable, masks, knobs", () => {
    const { target } = b();
    const t = target.defaultTable();
    expect(t.regions).toEqual(["Occipital", "Auditory", "Medial temporal", "Precuneus"]);
    expect(t.L).toEqual([[10, 0, 0, 0], [0, 10, 0, 0], [0, 0, 10, 0], [0, 0, 0, 10]]);
    expect(target.defaultTable({ regions: 6, preset: "chain" }).regions).toEqual(["R1", "R2", "R3", "R4", "R5", "R6"]);
    // addendum G3: the hub is the last region
    expect(forwardMask("hub", 3)).toEqual([[false, false, false], [false, false, false], [true, true, false]]);
    expect(forwardMask("full", 2)).toEqual([[false, true], [true, false]]);
    const knobs = target.knobsOf(t);
    expect(knobs.length).toBe(12);
    expect(knobs[5].id).toBe("A2[3<-4]");
    expect(mockKnobsOf(t)).toEqual(knobs);
    expect(knobs[0]).toMatchObject({ priorMean: 0, priorVar: 1 / 16, min: -2, max: 2 });
  });

  it("requiredDynamics, referencePlant, loadSpmMat", async () => {
    const { target } = b();
    const t = target.defaultTable();
    expect(() => target.requiredDynamics({ ...t, delayModel: "spm" })).toThrow(RangeError);
    const d = target.requiredDynamics(t);
    expect(d.populations.length).toBe(16);
    expect(d.links.filter((l) => l.kind === "extrinsic").length).toBe(12);
    const p = target.referencePlant(t);
    expect(p.name).toBe("mock reference (lag)");
    expect(Array.from(p.getKnobs())).toEqual(new Array(12).fill(0));
    const S = await p.csd(F);
    expect(S.data.shape).toEqual([42, 4, 4]);
    expect(p.transfer?.(F).shape).toEqual([42, 4, 4]);
    expect(() => target.loadSpmMat(new Uint8Array(1))).toThrow("The mock backend cannot read SPM .mat files.");
  });
});

describe("mock machine", () => {
  it("compile, plant, modes, harmonic, physical, simulate", async () => {
    const { target, machine } = b();
    expect(Object.keys(machine.materials)).toEqual(["steel", "aluminium", "cfrp"]);
    const t = target.defaultTable();
    const c = machine.compile(target.requiredDynamics(t), machine.defaultParams());
    expect(c.buildSheet.totals).toMatchObject({ masses: 16, sticks: 68, followers: 36 });
    expect(c.checks.every((k) => k.ok)).toBe(true);
    const p = machine.plant(c);
    expect(p.name).toBe("mock machine");
    const S = await p.csd(F);
    expect(S.data.shape).toEqual([42, 4, 4]);
    const modes = machine.modes(c);
    expect(modes.length).toBeGreaterThan(0);
    for (let i = 1; i < modes.length; i++) expect(modes[i].freqHz).toBeGreaterThanOrEqual(modes[i - 1].freqHz);
    const h = machine.harmonic(c, 10, 0);
    expect(h.shape).toEqual([c.nodes.length, 3]);
    const loads = machine.physical(c, { driveLevel: 1 });
    expect(loads.length).toBeGreaterThan(0);
    const loads2 = machine.physical(c, { driveLevel: 2 });
    // driveLevel scales the drive power: travel grows with its square root
    expect(loads2[0].rmsDisplacement).toBeCloseTo(Math.SQRT2 * loads[0].rmsDisplacement, 12);
    const drive = [new Float64Array(50), new Float64Array(50), new Float64Array(50), new Float64Array(50)];
    drive[0][1] = 100;
    const tr = machine.simulate(c, { dt: 0.004, steps: 50, drive, recordNodes: true });
    expect(tr.readout.length).toBe(4);
    expect(tr.nodeDisp?.length).toBe(50 * c.nodes.length * 3);
  });

  it("idealised with isolation 1 equals the reference; the error grows as isolation falls", () => {
    const { target, machine } = b();
    const t = target.defaultTable();
    const ref = target.referencePlant(t).transfer?.(F);
    const err = (patch: object) => {
      const c = machine.compile(target.requiredDynamics(t), { ...machine.defaultParams(), ...patch });
      return relFrobenius(machine.plant(c).transfer?.(F) ?? ref!, ref!);
    };
    expect(err({ idealised: true, isolation: 1 })).toBeLessThan(1e-12);
    expect(err({ isolation: 0.5 })).toBeGreaterThan(err({ isolation: 0.9 }));
  });
});

describe("mock experiment", () => {
  it("defaultRig, rigPlant, estimateCsd, fit, scenarios, run", async () => {
    const { target, machine, experiment } = b();
    const rig = experiment.defaultRig();
    const t = target.defaultTable();
    const c = machine.compile(target.requiredDynamics(t), machine.defaultParams());
    const rp = experiment.rigPlant(c, rig);
    expect(rp.name).toBe("mock rig");
    expect(rp.transfer).toBeUndefined();
    const S1 = await rp.csd(F);
    const S2 = await experiment.rigPlant(c, { ...rig, seed: rig.seed + 1 }).csd(F);
    expect(relFrobenius(S1.data, S2.data)).toBeGreaterThan(0);
    const sig = [Float64Array.from({ length: 512 }, (_v, i) => Math.sin(i / 3)), Float64Array.from({ length: 512 }, (_v, i) => Math.cos(i / 5))];
    const est = experiment.estimateCsd(sig, 250, F, { estimator: "welch", marOrder: 8 });
    expect(est.data.shape).toEqual([42, 2, 2]);
    const A = structuredClone(t.A);
    A[1][2][3] = 0.338;
    const truth = target.referencePlant({ ...t, A });
    const data = await truth.csd(F);
    const fitPlant = target.referencePlant(t);
    const res = await experiment.fit(fitPlant, data);
    expect(Math.abs(res.knobs[5] - 0.338)).toBeLessThan(0.05);
    expect(experiment.scenarios.map((s) => s.id)).toEqual(["mock-instant", "mock-fit", "mock-long", "mock-fail", "mock-report"]);
    expect((await experiment.run("mock-instant")).pass).toBe(true);
    expect((await experiment.run("mock-fail")).pass).toBe(false);
    expect((await experiment.run("mock-report")).pass).toBeNull();
    await expect(experiment.run("nope")).rejects.toThrow();
  });
});
