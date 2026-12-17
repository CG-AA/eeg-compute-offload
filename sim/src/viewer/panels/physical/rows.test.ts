import { describe, expect, it } from "vitest";
import type { LimitCheck, PartLoad } from "../../../contracts";
import { createMockBackend } from "../../mock/index";
import type { LiveInput, MachineView, PhysicalView, ModesView, StagePayloads, TraceView } from "../../worker/protocol";
import { Engine } from "../../worker/engine";
import type { FromWorker } from "../../worker/protocol";
import {
  bandTopMachineHz,
  driverRows,
  finiteMax,
  finiteSum,
  followerRows,
  limitRows,
  marginLimits,
  meterFraction,
  modeRows,
  overview,
  resonanceMargin,
  rowTotals,
  smallest,
  sortRows,
  stickResonances,
  stickRows,
  sweepMagnitude,
  traceSeries,
  usableLoads,
} from "./rows";
import { keepAllSplits, linearTicks, logTicks, secondarySplits } from "./ticks";

/** One live run on the mock through the real engine, as the page gets it. */
async function liveViews(designPatch: Record<string, unknown> = {}): Promise<{ machine: MachineView; physical: PhysicalView; modes: ModesView; knobs: StagePayloads["spectra"]["knobs"] }> {
  const b = createMockBackend({ delayScale: 0 });
  const got: Partial<StagePayloads> = {};
  const engine = new Engine(b, (m: FromWorker) => {
    if (m.t === "stage") (got as Record<string, unknown>)[m.stage] = m.payload;
  }, { yieldFn: () => Promise.resolve() });
  const input: LiveInput = {
    rev: 1,
    table: b.target.defaultTable(),
    design: { ...b.machine.defaultParams(), ...designPatch },
    driveLevel: 1,
    anim: { source: "harmonic", freqHz: 10, driveRegion: 0, modeIndex: 0 },
  };
  engine.handle({ t: "live", id: 1, input });
  await engine.idle();
  if (!got.machine || !got.physical || !got.modes || !got.spectra) throw new Error("missing stage");
  return { machine: got.machine, physical: got.physical, modes: got.modes, knobs: got.spectra.knobs };
}

const check = (id: string, ok: boolean, limit = 1, partId?: string): LimitCheck => ({ id, ok, value: 0, limit, unit: "x", message: id, ...(partId ? { partId } : {}) });

describe("unit conversions (4.3)", () => {
  it("band top and resonance margin", () => {
    expect(bandTopMachineHz(1)).toBe(45);
    expect(bandTopMachineHz(10)).toBe(4.5);
    expect(resonanceMargin(225, 1)).toBe(5);
    expect(resonanceMargin(45, 10)).toBe(10);
  });
  it("margin limits from the checks, with fallbacks", () => {
    expect(marginLimits([], 1)).toEqual({ stress: 2, buckling: 3, resonance: 5 });
    const l = marginLimits([check("stress", true, 2.5), check("buckling", true, 4), check("stick-resonance", true, 90), check("stick-resonance", true, 45)], 2);
    expect(l).toEqual({ stress: 2.5, buckling: 4, resonance: 2 });
  });
});

describe("stress checks stated in Pa (the real machine's shape)", () => {
  // Real backend: one `stress` check per stick, value = peak stress, limit = allowable stress, unit Pa.
  const pa = (partId: string, value: number, ok: boolean): LimitCheck => ({ id: "stress", partId, ok, value, limit: 1e9, unit: "Pa", message: "" });

  it("a Pa limit is not a margin limit: allowable / peak >= 1", () => {
    expect(marginLimits([pa("s1", 3986576, true)], 1).stress).toBe(1);
    expect(marginLimits([pa("s1", 3986576, true), check("stress", true, 2)], 1).stress).toBe(1);
    expect(marginLimits([{ ...check("buckling", true, 3), unit: "-" }], 1).buckling).toBe(3);
  });

  it("sticks that pass their own stress check are not flagged; a failed check flags its stick", async () => {
    const v = await liveViews();
    const sticks = v.machine.parts.filter((p) => p.kind === "stick");
    const checks = sticks.map((p, i) => pa(p.id, 4e6, i !== 3));
    const m = { ...v.machine, checks };
    const rows = stickRows(m, v.physical.loads);
    expect(rows.filter((r) => r.low.stress).map((r) => r.id)).toEqual([sticks[3].id]);
    const o = overview(m, v.physical.loads, { sensorNoise: 0 });
    expect(o.limits.stress).toBe(1);
    expect(o.low.stress).toBe(true);
    const allOk = overview({ ...m, checks: sticks.map((p) => pa(p.id, 4e6, true)) }, v.physical.loads, { sensorNoise: 0 });
    expect(allOk.low.stress).toBe(false);
    expect(allOk.failedChecks).toBe(0);
  });

  it("the per-part check wins over the numeric margin", async () => {
    const v = await liveViews();
    const sticks = v.machine.parts.filter((p) => p.kind === "stick");
    // an absurd ratio limit that every stick misses numerically, but each stick's own check says ok
    const checks = [check("stress", true, 1e12), ...sticks.map((p) => ({ ...check("stress", true, 1e12, p.id) }))];
    const rows = stickRows({ ...v.machine, checks }, v.physical.loads);
    expect(rows.some((r) => r.low.stress)).toBe(false);
    // without per-part checks the numeric limit decides
    const rows2 = stickRows({ ...v.machine, checks: [check("stress", true, 1e12)] }, v.physical.loads);
    expect(rows2.every((r) => r.low.stress)).toBe(true);
  });
});

describe("limit rows", () => {
  it("failed first, order kept within groups, numbered in shown order", () => {
    const rows = limitRows([check("a", true), check("b", false), check("c", true), check("d", false)]);
    expect(rows.map((r) => r.check.id)).toEqual(["b", "d", "a", "c"]);
    expect(rows.map((r) => r.n)).toEqual([0, 1, 2, 3]);
  });
});

describe("rows on the mock machine", () => {
  it("one stick row per stick part with loads and margins", async () => {
    const v = await liveViews();
    const rows = stickRows(v.machine, v.physical.loads);
    expect(rows.length).toBe(v.machine.parts.filter((p) => p.kind === "stick").length);
    expect(rows.length).toBe(68);
    const r = rows.find((q) => q.id === "sus.r1.ss.a");
    expect(r).toBeDefined();
    if (!r) return;
    const load = v.physical.loads.find((l) => l.partId === r.id) as PartLoad;
    expect(r.cls).toBe("suspension");
    expect(r.diameter).toBe(0.001);
    expect(r.stressMargin).toBe(load.stressMargin);
    expect(r.resonanceMargin).toBeCloseTo(load.firstResonanceHz / 45, 12);
    expect(r.flagged).toBe(false);
    expect(new Set(rows.map((q) => q.cls))).toEqual(new Set(["suspension", "intrinsic", "extrinsic"]));
  });

  it("a stick below a limit is flagged", async () => {
    const v = await liveViews({ stick: { diameter: 0.0004, length: 0.1, material: "steel" } });
    const rows = stickRows(v.machine, v.physical.loads);
    const lim = marginLimits(v.machine.checks, v.machine.params.timeScale);
    const low = rows.filter((r) => r.flagged);
    expect(low.length).toBeGreaterThan(0);
    for (const r of low) expect(r.stressMargin < lim.stress || r.bucklingMargin < lim.buckling || r.resonanceMargin < lim.resonance).toBe(true);
  });

  it("followers: link endpoints, knob label, gain, loads; drivers per region", async () => {
    const v = await liveViews();
    const fr = followerRows(v.machine, v.physical.loads, v.knobs);
    expect(fr.length).toBe(36);
    const ext = fr.filter((r) => r.kind === "extrinsic");
    expect(ext.length).toBe(12);
    for (const r of ext) expect(r.knob).toMatch(/^A\{[1-4]\} \d->\d$/);
    for (const r of fr.filter((q) => q.kind === "intrinsic")) expect(r.knob).toBe("");
    const f4 = fr.find((r) => r.id === "fol.4");
    expect(f4?.gain).toBe(-2);
    expect(f4?.source).toMatch(/^r1\./);
    const dr = driverRows(v.machine, v.physical.loads);
    expect(dr.map((r) => r.region)).toEqual(["1: Occipital", "2: Auditory", "3: Medial temporal", "4: Precuneus"]);
    const t = rowTotals(fr);
    expect(t.power).toBeCloseTo(fr.reduce((s, r) => s + r.power, 0), 15);
    expect(t.stroke).toBe(Math.max(...fr.map((r) => r.stroke)));
  });

  it("overview: extremes, margins, power, band top, sensor noise in metres", async () => {
    const v = await liveViews();
    const o = overview(v.machine, v.physical.loads, { sensorNoise: 1e-3 });
    const sticks = v.machine.parts.filter((p) => p.kind === "stick");
    const k = sticks.map((p) => p.geom.stiffness as number);
    expect(o.stiffest.value).toBe(Math.max(...k));
    expect(o.softest.value).toBe(Math.min(...k));
    expect(o.thinnest.value).toBeCloseTo(0.0006, 15);
    expect(o.thickest.value).toBe(0.001);
    expect(o.parts).toBe(v.machine.parts.length);
    const stressCheck = v.machine.checks.find((c) => c.id === "stress");
    expect(o.stressMargin.value).toBeCloseTo(stressCheck?.value ?? NaN, 9);
    expect(o.bandTopMachineHz).toBe(45);
    expect(o.sensorNoiseM).toBeCloseTo(1e-3 * 1e-4, 18);
    expect(o.failedChecks).toBe(0);
    expect(o.followerPower).toBeGreaterThan(0);
    expect(o.resonanceMargin.value).toBeCloseTo(Math.min(...stickRows(v.machine, v.physical.loads).map((r) => r.resonanceMargin)), 12);
  });

  it("overview without loads leaves the load figures as NaN", async () => {
    const v = await liveViews();
    const o = overview(v.machine, undefined, { sensorNoise: 0 });
    expect(Number.isNaN(o.travel.value)).toBe(true);
    expect(o.travel.partId).toBeNull();
    expect(Number.isNaN(o.followerPower)).toBe(true);
  });

  it("a zero machine (could not be assembled): no load figure, no 'meets limit' verdict (acceptance finding)", async () => {
    const v = await liveViews();
    const zero: MachineView = { ...v.machine, block: { zero: true, reasons: [{ id: "assembly", message: "x" }] } };
    // the stand-in reports zero loads: margins would come out as infinity and pass every limit
    const zeroLoads: PartLoad[] = v.physical.loads.map((l) => ({ ...l, rmsDisplacement: 0, rmsForce: 0, peakStress: 0, stressMargin: Infinity, bucklingMargin: Infinity, powerW: 0 }));
    const o = overview(zero, zeroLoads, { sensorNoise: 0 });
    expect(o.noMachine).toBe(true);
    expect(Number.isNaN(o.travel.value)).toBe(true);
    expect(Number.isNaN(o.stressMargin.value)).toBe(true);
    expect(Number.isNaN(o.bucklingMargin.value)).toBe(true);
    expect(o.low).toEqual({ stress: null, buckling: null, resonance: null });
    expect(Number.isNaN(o.followerPower)).toBe(true);
    expect(usableLoads(zero, zeroLoads)).toBeUndefined();
    expect(usableLoads(v.machine, v.physical.loads)).toBe(v.physical.loads);
    expect(overview(v.machine, v.physical.loads, { sensorNoise: 0 }).noMachine).toBe(false);
  });

  it("mode rows keep the index and mark modes above the band", async () => {
    const v = await liveViews();
    const rows = modeRows(v.modes, 1);
    expect(rows.map((r) => r.index)).toEqual(v.modes.modes.map((m) => m.index));
    // at defaults the stick modes (270 and 449 Hz) lie above the 45 Hz band top, the slowest population modes (5.7 Hz) inside it
    expect(rows.filter((r) => r.kind === "parasitic").every((r) => r.aboveBand)).toBe(true);
    expect(rows.filter((r) => r.kind === "population").some((r) => !r.aboveBand)).toBe(true);
    expect(rows.find((r) => r.freqHz > 45 && r.freqHz < 46)).toBeUndefined();
  });

  it("stick resonances: distinct, ascending", async () => {
    const v = await liveViews();
    expect(stickResonances(stickRows(v.machine, v.physical.loads)).map((f) => Math.round(f))).toEqual([270, 449]);
  });
});

describe("sorting and small helpers", () => {
  const rows = [
    { id: "b", v: 2 },
    { id: "a", v: NaN },
    { id: "c", v: Infinity },
    { id: "d", v: 2 },
    { id: "e", v: -1 },
  ];
  it("numbers ascending and descending, NaN last, ties stable", () => {
    expect(sortRows(rows, "v", "asc").map((r) => r.id)).toEqual(["e", "b", "d", "c", "a"]);
    expect(sortRows(rows, "v", "desc").map((r) => r.id)).toEqual(["c", "b", "d", "e", "a"]);
    expect(sortRows(rows, "id", "desc").map((r) => r.id)).toEqual(["e", "d", "c", "b", "a"]);
    expect(rows[0].id).toBe("b");
  });
  it("finite sum, max, smallest", () => {
    expect(finiteSum([1, NaN, 2])).toBe(3);
    expect(Number.isNaN(finiteSum([NaN]))).toBe(true);
    expect(finiteMax([1, Infinity, 3, NaN])).toBe(3);
    expect(smallest([3, NaN, Infinity, 1])).toEqual({ value: 1, index: 3 });
  });
  it("meter fraction is log, clamped, Infinity full", () => {
    expect(meterFraction(0.5)).toBe(0);
    expect(meterFraction(1000)).toBe(1);
    expect(meterFraction(Infinity)).toBe(1);
    expect(meterFraction(NaN)).toBe(0);
    expect(meterFraction(-1)).toBe(0);
    expect(meterFraction(Math.sqrt(500))).toBeCloseTo(0.5, 12);
  });
});

describe("plot series", () => {
  const trace = (n: number, region: number): TraceView => ({
    spec: { signal: "impulse", region, amplitude: 1, freqHz: 10, seed: 1, duration: 0.02, fs: 250, recordNodes: false },
    dt: 0.004,
    steps: 5,
    timeScale: 2,
    metresPerVolt: 1e-4,
    readout: Array.from({ length: n }, (_v, r) => Float32Array.from([0, r, -r, r, 0])),
    drive: new Float32Array(5),
    ms: 1,
  });
  it("trace: model time axis, travel factor, all regions when few", () => {
    const t = traceSeries(trace(3, 0));
    expect(Array.from(t.x)).toEqual([0, 0.004, 0.008, 0.012, 0.016]);
    expect(t.travelPerVolt).toBeCloseTo(100, 12);
    expect(t.series.map((s) => s.region)).toEqual([0, 1, 2]);
    expect(t.hidden).toBe(0);
  });
  it("trace: with many regions keeps the driven one and the largest others", () => {
    const t = traceSeries(trace(7, 1), 4);
    expect(t.series.map((s) => s.region)).toEqual([1, 4, 5, 6]);
    expect(t.hidden).toBe(3);
  });
  it("sweep magnitude of one entry", () => {
    const a = { shape: [2, 2, 3], re: new Float64Array(12), im: new Float64Array(12) };
    a.re[(1 * 2 + 1) * 3 + 2] = 3;
    a.im[(1 * 2 + 1) * 3 + 2] = 4;
    expect(Array.from(sweepMagnitude(a, 1, 2) ?? [])).toEqual([0, 5]);
    expect(sweepMagnitude(a, 2, 0)).toBeNull();
    expect(sweepMagnitude(null, 0, 0)).toBeNull();
  });
});

describe("ticks of a converted scale", () => {
  it("linear ticks are round and inside the range", () => {
    expect(linearTicks(0, 1)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(linearTicks(-3.3, 7.1)).toEqual([-2, 0, 2, 4, 6]);
    expect(linearTicks(2, 2)).toEqual([2]);
  });
  it("log ticks: 1-2-5 for short spans, decades for long ones", () => {
    expect(logTicks(1, 100)).toEqual([1, 2, 5, 10, 20, 50, 100]);
    expect(logTicks(0.5, 9000)).toEqual([1, 10, 100, 1000]);
    expect(logTicks(0, 10)).toEqual([]);
  });
  it("secondary splits sit where secondary = primary x factor is round", () => {
    const s = secondarySplits(10, 90000, 0.1, true);
    expect(s.map((v) => Number((v * 0.1).toPrecision(6)))).toEqual([1, 10, 100, 1000]);
    expect(s.map((v) => Number(v.toPrecision(6)))).toEqual([10, 100, 1000, 10000]);
    const lin = secondarySplits(0, 0.05, 100, false);
    expect(lin.map((v) => Number((v * 100).toPrecision(6)))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(secondarySplits(0, 1, 0, false)).toEqual([]);
  });
  it("machine-Hz ticks at time scale 2 sit at primary 2, 20, 200 and the axis filter keeps them all", () => {
    const s = secondarySplits(1, 900, 0.5, true);
    expect(s.map((v) => Number(v.toPrecision(6)))).toEqual([2, 20, 200]);
    // uPlot's default log filter would drop these (mantissa 2 at wide spans); ours keeps every split
    expect(keepAllSplits(null, s)).toEqual(s);
    expect(keepAllSplits(null, [null, 20, null])).toEqual([null, 20, null]);
  });
});
