import { describe, expect, it } from "vitest";
import { createMockBackend } from "../mock/index";
import { defaultState } from "../state/defaults";
import { mockDefaults } from "../state/testFixture";
import { CancelledError, createLabClient, createLiveClient } from "./client";
import type { FromWorker, LiveInput, ToWorker } from "./protocol";
import type { Transport } from "./transport";
import { loopbackTransport } from "./transport";

/** A hand-driven transport: the test decides what the "worker" answers. */
function fake() {
  const sent: ToWorker[] = [];
  let cb: ((m: FromWorker) => void) | null = null;
  let terminated = false;
  const transport: Transport = {
    post: (m) => void sent.push(m),
    onMessage: (c) => void (cb = c),
    terminate: () => void (terminated = true),
  };
  return { transport, sent, emit: (m: FromWorker) => cb?.(m), terminated: () => terminated };
}

function input(rev: number): LiveInput {
  const s = defaultState(mockDefaults());
  return { rev, table: s.table, design: s.design, driveLevel: 1, anim: { source: "off", freqHz: 10, driveRegion: 0, modeIndex: 0 } };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("live client flow control", () => {
  it("one open request without spectra; the newest waiting input wins", () => {
    const f = fake();
    const c = createLiveClient(() => f.transport);
    const busy: boolean[] = [];
    c.onBusy((b) => busy.push(b));
    c.submit(input(1));
    c.submit(input(2));
    c.submit(input(3));
    expect(f.sent.map((m) => m.t === "live" && m.input.rev)).toEqual([1]);
    expect(c.busy).toBe(true);
    const id1 = (f.sent[0] as { id: number }).id;
    f.emit({ t: "stage", id: id1, stage: "spectra", payload: {} as never, ms: 1 });
    expect(f.sent.map((m) => m.t === "live" && m.input.rev)).toEqual([1, 3]);
    f.emit({ t: "settled", id: id1, outcome: "superseded", totalMs: 1 });
    expect(c.busy).toBe(true);
    const id3 = (f.sent[1] as { id: number }).id;
    f.emit({ t: "stage", id: id3, stage: "spectra", payload: {} as never, ms: 1 });
    expect(c.busy).toBe(true);
    f.emit({ t: "settled", id: id3, outcome: "complete", totalMs: 1 });
    expect(c.busy).toBe(false);
    expect(busy).toEqual([true, false]);
  });

  it("the waiting input is sent before the spectra callbacks run (the page draws after)", () => {
    const f = fake();
    const c = createLiveClient(() => f.transport);
    const sentWhenDrawn: number[] = [];
    c.onStage("spectra", () => sentWhenDrawn.push(f.sent.length));
    c.submit(input(1));
    c.submit(input(2));
    const id1 = (f.sent[0] as { id: number }).id;
    f.emit({ t: "stage", id: id1, stage: "spectra", payload: {} as never, ms: 1 });
    expect(sentWhenDrawn).toEqual([2]);
    expect(f.sent.map((m) => m.t === "live" && m.input.rev)).toEqual([1, 2]);
  });

  it("an error or a settled without spectra also releases the waiting input", () => {
    const f = fake();
    const c = createLiveClient(() => f.transport);
    const errors: string[] = [];
    c.onError((e) => errors.push(e.message));
    c.submit(input(1));
    c.submit(input(2));
    const id1 = (f.sent[0] as { id: number }).id;
    f.emit({ t: "error", id: id1, stage: "reference", message: "boom" });
    expect(errors).toEqual(["boom"]);
    expect(f.sent.length).toBe(2);
    c.submit(input(3));
    const id2 = (f.sent[1] as { id: number }).id;
    f.emit({ t: "settled", id: id2, outcome: "complete", totalMs: 1 });
    expect(f.sent.length).toBe(3);
  });

  it("requests resolve from results and reject from errors; dispose rejects open ones", async () => {
    const f = fake();
    const c = createLiveClient(() => f.transport);
    const p1 = c.defaultTable(4, "H1", "lag");
    const p2 = c.loadSpm(new Uint8Array(1));
    const p3 = c.defaults();
    const [a, b] = f.sent as { id: number }[];
    f.emit({ t: "result", id: a.id, result: { kind: "table", payload: { regions: ["x"] } as never } });
    f.emit({ t: "error", id: b.id, message: "no mat" });
    await expect(p1).resolves.toEqual({ regions: ["x"] });
    await expect(p2).rejects.toThrow("no mat");
    c.dispose();
    await expect(p3).rejects.toBeInstanceOf(CancelledError);
    expect(f.terminated()).toBe(true);
  });

  it("runs end to end on the loopback transport", async () => {
    const backend = createMockBackend({ delayScale: 0 });
    const c = createLiveClient(() => loopbackTransport(backend, "live").transport);
    const stages: string[] = [];
    c.onStage("spectra", () => stages.push("spectra"));
    c.onStage("gap", () => stages.push("gap"));
    const done = new Promise<void>((r) => c.onSettled((i) => i.outcome === "complete" && r()));
    c.submit(input(1));
    await done;
    expect(stages).toEqual(["spectra", "gap"]);
    expect(c.busy).toBe(false);
    c.dispose();
  });
});

describe("live client split over two workers (spectra first, slow stages in the second)", () => {
  /** A mock that counts `physical` calls, and a gate the test opens. */
  function gatedBackend() {
    const backend = createMockBackend({ delayScale: 0 });
    let open: () => void = () => undefined;
    const gate = new Promise<void>((r) => (open = r));
    let calls = 0;
    const machine = {
      ...backend.machine,
      physical: (...a: Parameters<typeof backend.machine.physical>) => {
        calls++;
        return backend.machine.physical(...a);
      },
    };
    return { backend: { ...backend, machine }, release: () => open(), gate: () => gate, calls: () => calls };
  }

  it("stages arrive from both workers; busy ends with the second worker's settled", async () => {
    const backend = createMockBackend({ delayScale: 0 });
    const c = createLiveClient(() => loopbackTransport(backend, "live", { pipeline: "spectra" }).transport, {
      makeSecondary: () => loopbackTransport(backend, "live", { pipeline: "secondary" }).transport,
    });
    const stages: string[] = [];
    for (const s of ["spectra", "machine", "anim", "physical", "modes", "gap"] as const) c.onStage(s, () => stages.push(s));
    const settled: string[] = [];
    let complete = 0;
    const done = new Promise<void>((r) =>
      c.onSettled((i) => {
        settled.push(i.outcome);
        if (i.outcome === "complete" && ++complete === 2) r();
      }),
    );
    c.submit(input(1));
    await done;
    expect(stages).toEqual(["spectra", "machine", "physical", "modes", "gap"]); // anim source "off"
    expect(c.busy).toBe(false);
    c.dispose();
  });

  it("a new input gets its spectra while the second worker is still inside a slow stage", async () => {
    const g = gatedBackend();
    let secondaryYield: () => Promise<void> = () => Promise.resolve();
    const c = createLiveClient(() => loopbackTransport(g.backend, "live", { pipeline: "spectra" }).transport, {
      makeSecondary: () => loopbackTransport(g.backend, "live", { pipeline: "secondary", yieldFn: () => secondaryYield() }).transport,
    });
    secondaryYield = () => g.gate(); // the second worker hangs before its first stage until released
    const spectraRevs: number[] = [];
    c.onStage("spectra", (v) => spectraRevs.push(v.rev));
    c.submit(input(1));
    for (let i = 0; i < 20 && spectraRevs.length < 1; i++) await tick();
    expect(spectraRevs).toEqual([1]);
    expect(c.busy).toBe(true); // the second worker has not settled
    const x2 = input(2);
    c.submit({ ...x2, design: { ...x2.design, isolation: 0.5 } });
    for (let i = 0; i < 20 && spectraRevs.length < 2; i++) await tick();
    expect(spectraRevs).toEqual([1, 2]); // not held up by the stuck second worker
    expect(g.calls()).toBe(0);
    secondaryYield = () => Promise.resolve();
    g.release();
    const idle = new Promise<void>((r) => c.onBusy((b) => !b && r()));
    await idle;
    expect(c.busy).toBe(false);
    c.dispose();
  });
});

describe("lab client", () => {
  it("progress, results, busy, cancelAll with a fresh worker afterwards", async () => {
    const made: ReturnType<typeof fake>[] = [];
    const lab = createLabClient(() => {
      const f = fake();
      made.push(f);
      return f.transport;
    });
    expect(made.length).toBe(0); // lazy
    const busy: boolean[] = [];
    lab.onBusy((b) => busy.push(b));
    const progress: number[] = [];
    const j = lab.scenario("mock-fit", 1, (fr) => progress.push(fr));
    expect(lab.busy).toBe(true);
    made[0].emit({ t: "progress", id: j.id, fraction: 0.5, note: "" });
    made[0].emit({ t: "result", id: j.id, result: { kind: "scenario", payload: { pass: true } as never } });
    await expect(j.promise).resolves.toEqual({ pass: true });
    expect(progress).toEqual([0.5]);
    expect(lab.busy).toBe(false);
    const k = lab.measure({} as never);
    lab.cancelAll();
    await expect(k.promise).rejects.toBeInstanceOf(CancelledError);
    expect(made[0].terminated()).toBe(true);
    const t = lab.trace({} as never, {} as never);
    t.promise.catch(() => undefined);
    expect(made.length).toBe(2);
    expect(busy).toEqual([true, false, true, false, true]);
    lab.dispose();
    await tick();
  });
});
