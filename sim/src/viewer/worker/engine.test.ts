import { describe, expect, it } from "vitest";
import { createMockBackend } from "../mock/index";
import { defaultState } from "../state/defaults";
import { mockDefaults } from "../state/testFixture";
import { Engine } from "./engine";
import type { FromWorker, LiveInput } from "./protocol";

function setup(opts?: { yieldFn?: () => Promise<void> }) {
  const backend = createMockBackend({ delayScale: 0 });
  const out: FromWorker[] = [];
  const engine = new Engine(backend, (m) => out.push(m), { yieldFn: opts?.yieldFn ?? (() => Promise.resolve()) });
  return { backend, engine, out };
}

function input(rev = 1, patch?: (x: LiveInput) => LiveInput): LiveInput {
  const s = defaultState(mockDefaults());
  const x: LiveInput = { rev, table: s.table, design: s.design, driveLevel: s.rig.driveLevel, anim: { source: "harmonic", freqHz: 10, driveRegion: 0, modeIndex: 0 } };
  return patch ? patch(x) : x;
}

const stagesOf = (out: FromWorker[], id: number) => out.filter((m): m is Extract<FromWorker, { t: "stage" }> => m.t === "stage" && m.id === id).map((m) => m.stage);

describe("Engine live pipeline", () => {
  it("posts the stages in order, then settled", async () => {
    const { engine, out } = setup();
    engine.handle({ t: "live", id: 1, input: input() });
    await engine.idle();
    expect(stagesOf(out, 1)).toEqual(["spectra", "machine", "anim", "physical", "modes", "gap"]);
    expect(out.at(-1)).toMatchObject({ t: "settled", id: 1, outcome: "complete" });
    expect(out.filter((m) => m.t === "error")).toEqual([]);
  });

  it("caches: an identical input posts nothing but settled; a view change reruns anim only", async () => {
    const { engine, out } = setup();
    engine.handle({ t: "live", id: 1, input: input() });
    await engine.idle();
    engine.handle({ t: "live", id: 2, input: input(2) });
    await engine.idle();
    expect(stagesOf(out, 2)).toEqual([]);
    engine.handle({ t: "live", id: 3, input: input(3, (x) => ({ ...x, anim: { ...x.anim, freqHz: 20 } })) });
    await engine.idle();
    expect(stagesOf(out, 3)).toEqual(["anim"]);
    engine.handle({ t: "live", id: 4, input: input(4, (x) => ({ ...x, anim: { ...x.anim, freqHz: 20 }, driveLevel: x.driveLevel * 2 })) });
    await engine.idle();
    expect(stagesOf(out, 4)).toEqual(["physical"]);
    engine.handle({ t: "live", id: 5, input: input(5, (x) => ({ ...x, design: { ...x.design, isolation: 0.5 } })) });
    await engine.idle();
    expect(stagesOf(out, 5)).toEqual(["spectra", "machine", "anim", "physical", "modes"]);
    const sp = out.find((m) => m.t === "stage" && m.id === 5 && m.stage === "spectra");
    expect(sp && sp.t === "stage" && sp.stage === "spectra" && sp.payload.recompiled).toBe(true);
    engine.handle({ t: "live", id: 6, input: input(6, (x) => ({ ...x, design: { ...x.design, isolation: 0.5 }, anim: { ...x.anim, source: "off" } })) });
    await engine.idle();
    expect(stagesOf(out, 6)).toEqual([]);
  });

  it("a gain change posts spectra without recompiling", async () => {
    const { engine, out } = setup();
    engine.handle({ t: "live", id: 1, input: input() });
    await engine.idle();
    const x = input(2);
    const A = structuredClone(x.table.A);
    A[1][2][3] = 0.3;
    engine.handle({ t: "live", id: 2, input: { ...x, table: { ...x.table, A } } });
    await engine.idle();
    const sp = out.find((m) => m.t === "stage" && m.id === 2 && m.stage === "spectra");
    expect(sp && sp.t === "stage" && sp.stage === "spectra" && sp.payload.recompiled).toBe(false);
    expect(stagesOf(out, 2)).toContain("gap");
  });

  it("a newer live input supersedes after spectra", async () => {
    let release: (() => void) | null = null;
    const { engine, out } = setup({ yieldFn: () => new Promise<void>((r) => (release = r)) });
    engine.handle({ t: "live", id: 1, input: input() });
    await new Promise((r) => setTimeout(r, 0));
    engine.handle({ t: "live", id: 2, input: input(2, (x) => ({ ...x, design: { ...x.design, isolation: 0.7 } })) });
    engine.handle({ t: "live", id: 3, input: input(3, (x) => ({ ...x, design: { ...x.design, isolation: 0.6 } })) });
    for (let i = 0; i < 50 && (release || out.at(-1)?.t !== "settled" || (out.at(-1) as { id: number }).id !== 3); i++) {
      const r = release as (() => void) | null;
      release = null;
      r?.();
      await new Promise((res) => setTimeout(res, 0));
    }
    await engine.idle();
    expect(stagesOf(out, 1)).toEqual(["spectra"]);
    expect(out.find((m) => m.t === "settled" && m.id === 1)).toMatchObject({ outcome: "superseded" });
    expect(out.find((m) => m.t === "settled" && m.id === 2)).toMatchObject({ outcome: "superseded" });
    expect(stagesOf(out, 2)).toEqual([]);
    expect(stagesOf(out, 3)[0]).toBe("spectra");
    expect(out.find((m) => m.t === "settled" && m.id === 3)).toMatchObject({ outcome: "complete" });
  });

  it("grace period: an input sent on receipt of the spectra preempts the uninterruptible secondary stages", async () => {
    const backend = createMockBackend({ delayScale: 0 });
    const out: FromWorker[] = [];
    let engine: Engine | null = null;
    let sentNext = false;
    let checksRead = 0;
    const counted = { ...backend, machine: { ...backend.machine, compile: (...a: Parameters<typeof backend.machine.compile>) => {
      const c = backend.machine.compile(...a);
      return new Proxy(c, { get: (t, k) => (k === "checks" && checksRead++, Reflect.get(t, k)) });
    } } };
    // the "page": on the first spectra, after a page-side delay, it sends the newest slider position
    let supersededAt = 0;
    engine = new Engine(counted, (m) => {
      out.push(m);
      if (m.t === "settled" && m.id === 1) supersededAt = Date.now();
      if (m.t === "stage" && m.stage === "spectra" && m.id === 1 && !sentNext) {
        sentNext = true;
        setTimeout(() => engine?.handle({ t: "live", id: 2, input: input(2, (x) => ({ ...x, design: { ...x.design, isolation: 0.6 } })) }), 15);
      }
    }, { yieldFn: () => Promise.resolve(), graceMs: 500 });
    const t0 = Date.now();
    engine.handle({ t: "live", id: 1, input: input() });
    await new Promise((r) => setTimeout(r, 40));
    await engine.idle();
    expect(stagesOf(out, 1)).toEqual(["spectra"]);
    expect(out.find((m) => m.t === "settled" && m.id === 1)).toMatchObject({ outcome: "superseded" });
    // the newer input ended the wait at once: run 1 did not sit out its 500 ms grace
    expect(stagesOf(out, 2)[0]).toBe("spectra");
    expect(supersededAt - t0).toBeLessThan(400);
    // only run 2 built the machine view (run 1 never read the lazily computed checks)
    expect(checksRead).toBe(1);
  });

  it("grace period without a newer input: the secondary stages follow after the wait", async () => {
    const backend = createMockBackend({ delayScale: 0 });
    const out: FromWorker[] = [];
    const e = new Engine(backend, (m) => out.push(m), { yieldFn: () => Promise.resolve(), graceMs: 30 });
    const t0 = Date.now();
    e.handle({ t: "live", id: 1, input: input() });
    await new Promise((r) => setTimeout(r, 0));
    await e.idle();
    expect(stagesOf(out, 1)).toEqual(["spectra", "machine", "anim", "physical", "modes", "gap"]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(25);
  });

  it("pipeline 'spectra' settles right after spectra; 'secondary' posts the rest, quietly, without spectra", async () => {
    const backend = createMockBackend({ delayScale: 0 });
    const a: FromWorker[] = [];
    const b: FromWorker[] = [];
    const ref = backend.target.referencePlant.bind(backend.target);
    const odd = { ...backend, target: { ...backend.target, referencePlant: (t: Parameters<typeof ref>[0]) => {
      const p = ref(t);
      p.setKnobs(Float64Array.from(p.getKnobs(), (v) => v + 0.1));
      return p;
    } } };
    const first = new Engine(odd, (m) => a.push(m), { yieldFn: () => Promise.resolve(), pipeline: "spectra" });
    const second = new Engine(odd, (m) => b.push(m), { yieldFn: () => Promise.resolve(), pipeline: "secondary" });
    first.handle({ t: "live", id: 1, input: input() });
    second.handle({ t: "live", id: 2, input: input() });
    await Promise.all([first.idle(), second.idle()]);
    expect(stagesOf(a, 1)).toEqual(["spectra"]);
    expect(a.at(-1)).toMatchObject({ t: "settled", id: 1, outcome: "complete" });
    expect(stagesOf(b, 2)).toEqual(["machine", "anim", "physical", "modes", "gap"]);
    expect(b.at(-1)).toMatchObject({ t: "settled", id: 2, outcome: "complete" });
    // the knob warning is posted once, by the first worker only
    expect(a.some((m) => m.t === "warning" && m.code === "knob-convention")).toBe(true);
    expect(b.some((m) => m.t === "warning")).toBe(false);
  });

  it("errors leave as messages and the run still settles", async () => {
    const { backend, out } = setup();
    const broken = { ...backend, machine: { ...backend.machine, compile: () => { throw new Error("no machine today"); } } };
    const e = new Engine(broken, (m) => out.push(m), { yieldFn: () => Promise.resolve() });
    e.handle({ t: "live", id: 1, input: input() });
    await e.idle();
    expect(out.find((m) => m.t === "error" && m.id === 1)).toMatchObject({ stage: "compile", message: "no machine today" });
    expect(out.at(-1)).toMatchObject({ t: "settled", id: 1 });
  });

  it("posts a knob-convention warning when the knobs differ from the table", async () => {
    const { backend, out } = setup();
    const ref = backend.target.referencePlant.bind(backend.target);
    const odd = { ...backend, target: { ...backend.target, referencePlant: (t: Parameters<typeof ref>[0]) => {
      const p = ref(t);
      p.setKnobs(Float64Array.from(p.getKnobs(), (v) => v + 0.1));
      return p;
    } } };
    const e = new Engine(odd, (m) => out.push(m), { yieldFn: () => Promise.resolve() });
    e.handle({ t: "live", id: 1, input: input() });
    await e.idle();
    expect(out.some((m) => m.t === "warning" && m.code === "knob-convention")).toBe(true);
  });
});

describe("Engine requests and lab jobs", () => {
  it("defaults, defaultTable, loadSpm error", async () => {
    const { engine, out } = setup();
    engine.handle({ t: "defaults", id: 1 });
    engine.handle({ t: "defaultTable", id: 2, regions: 5, preset: "chain", delayModel: "lag" });
    engine.handle({ t: "loadSpm", id: 3, bytes: new Uint8Array(4) });
    await engine.idle();
    const r1 = out.find((m) => m.t === "result" && m.id === 1);
    expect(r1 && r1.t === "result" && r1.result.kind).toBe("defaults");
    const r2 = out.find((m) => m.t === "result" && m.id === 2);
    expect(r2 && r2.t === "result" && r2.result.kind === "table" && r2.result.payload.regions.length).toBe(5);
    expect(out.find((m) => m.t === "error" && m.id === 3)).toMatchObject({ message: "The mock backend cannot read SPM .mat files." });
  });

  it("measure, trace, sweep, fit, scenario", async () => {
    const { engine, out } = setup();
    const s = defaultState(mockDefaults());
    const lab = { table: s.table, design: s.design, rig: { ...s.rig, duration: 4 } };
    engine.handle({ t: "measure", id: 1, input: lab });
    engine.handle({ t: "trace", id: 2, input: lab, spec: { signal: "impulse", region: 0, amplitude: 1, freqHz: 10, duration: 0.5, fs: 250, seed: 1, recordNodes: true } });
    engine.handle({ t: "sweep", id: 3, input: lab, spec: { fMin: 1, fMax: 100, points: 50 } });
    engine.handle({ t: "fit", id: 4, input: lab, spec: { plant: "reference", data: "reference" } });
    engine.handle({ t: "scenario", id: 5, scenarioId: "mock-instant" });
    await engine.idle();
    const res = (id: number) => {
      const m = out.find((x) => x.t === "result" && x.id === id);
      if (!m || m.t !== "result") throw new Error(`no result ${id}: ${JSON.stringify(out.filter((x) => x.t === "error"))}`);
      return m.result;
    };
    const m = res(1);
    expect(m.kind === "measure" && m.payload.csd.shape).toEqual([42, 4, 4]);
    const t = res(2);
    expect(t.kind === "trace" && t.payload.steps).toBe(125);
    expect(t.kind === "trace" && (t.payload.frames?.count ?? 0) <= 400).toBe(true);
    const w = res(3);
    expect(w.kind === "sweep" && w.payload.freqs.length).toBe(50);
    const f = res(4);
    expect(f.kind === "fit" && f.payload.maxAbsError).toBeLessThan(0.05);
    expect(out.some((x) => x.t === "fitIteration" && x.id === 4)).toBe(true);
    const sc = res(5);
    expect(sc.kind === "scenario" && sc.payload.pass).toBe(true);
  });
});
