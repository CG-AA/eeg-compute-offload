import { describe, expect, it } from "vitest";
import { defaultState } from "../state/defaults";
import { mockDefaults } from "../state/testFixture";
import type { AppState } from "../state/types";
import type { MachineView, TraceSpec, TraceView } from "../worker/protocol";
import { createAutoTrace, defaultTraceSpec, traceFits } from "./autoTrace";

const machine = (nodes: number, parts = 3): MachineView => ({ nodes: new Float32Array(nodes * 3), parts: new Array(parts).fill({}) } as unknown as MachineView);
const traceFor = (nodes: number, count = 2): TraceView => ({ spec: defaultTraceSpec({ fs: 250, seed: 1 }), frames: { data: new Float32Array(count * nodes * 3), count, stride: 1 } } as unknown as TraceView);
const flush = () => new Promise((r) => setTimeout(r, 0));

function harness(source: AppState["view"]["anim"]["source"]) {
  const base = defaultState(mockDefaults());
  let state: AppState = { ...base, view: { ...base.view, anim: { ...base.view.anim, source } } };
  let m: MachineView | undefined;
  let t: TraceView | undefined;
  const runs: TraceSpec[] = [];
  const auto = createAutoTrace({
    state: () => state,
    machine: () => m,
    trace: () => t,
    run: (spec) => {
      runs.push(spec);
      return Promise.resolve(traceFor(m ? m.nodes.length / 3 : 0));
    },
    onResult: (v) => (t = v),
  });
  return {
    auto,
    runs,
    setSource: (s: AppState["view"]["anim"]["source"]) => (state = { ...state, view: { ...state.view, anim: { ...state.view.anim, source: s } } }),
    setMachine: (v: MachineView) => (m = v),
    trace: () => t,
    state: () => state,
  };
}

describe("default trace for the trajectory motion (5.4 item 5)", () => {
  it("the default spec: impulse on region 1, 0.5 s, rig sample rate, nodes recorded", () => {
    expect(defaultTraceSpec({ fs: 500, seed: 7 })).toEqual({ signal: "impulse", region: 0, duration: 0.5, freqHz: 10, amplitude: 1, seed: 7, fs: 500, recordNodes: true });
  });

  it("a trace fits only when its frames cover every node", () => {
    expect(traceFits(traceFor(10), machine(10))).toBe(true);
    expect(traceFits(traceFor(10), machine(11))).toBe(false);
    expect(traceFits(undefined, machine(10))).toBe(false);
  });

  it("starts from the controller as soon as the source is trajectory and a machine exists, without any panel", async () => {
    const h = harness("harmonic");
    h.setMachine(machine(20));
    h.auto.check();
    expect(h.runs.length).toBe(0);
    h.setSource("trajectory");
    h.auto.check();
    expect(h.runs.length).toBe(1);
    expect(h.runs[0].fs).toBe(h.state().rig.fs);
    expect(h.auto.running).toBe(true);
    h.auto.check(); // a second check while it runs starts nothing
    expect(h.runs.length).toBe(1);
    await flush();
    expect(h.auto.running).toBe(false);
    expect(traceFits(h.trace(), machine(20))).toBe(true);
    h.auto.check(); // a fitting trace exists
    expect(h.runs.length).toBe(1);
  });

  it("waits for the machine, then runs once per machine shape", async () => {
    const h = harness("trajectory");
    h.auto.check();
    expect(h.runs.length).toBe(0);
    h.setMachine(machine(20));
    h.auto.check();
    await flush();
    expect(h.runs.length).toBe(1);
    h.setMachine(machine(30, 5));
    h.auto.check();
    await flush();
    expect(h.runs.length).toBe(2);
  });
});
