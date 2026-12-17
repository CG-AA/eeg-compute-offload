// The default trace for `anim-source = trajectory` (docs/plans/viewer.md 5.4 item 5): when the 3D view asks for a
// trajectory and no recorded trace fits the machine on screen, run an impulse on region 1 for 0.5 s model time at
// the rig's sample rate, with node recording. Owned by the app controller so it works whatever dock tab was opened.
import type { AppState } from "../state/types";
import type { MachineView, TraceSpec, TraceView } from "../worker/protocol";

/** Default trace (5.4 item 5): impulse on region 1, 0.5 s model time, at the rig's sample rate. */
export const DEFAULT_TRACE = { signal: "impulse" as const, region: 0, duration: 0.5, freqHz: 10, amplitude: 1 };

export function defaultTraceSpec(rig: { fs: number; seed: number }): TraceSpec {
  return { ...DEFAULT_TRACE, seed: rig.seed, fs: rig.fs, recordNodes: true };
}

/** A trace whose recorded frames cover every node of the machine on screen. */
export function traceFits(t: TraceView | undefined, m: MachineView | undefined): boolean {
  return !!(t?.frames && m && t.frames.data.length === t.frames.count * m.nodes.length);
}

export interface AutoTraceDeps {
  state(): AppState;
  machine(): MachineView | undefined;
  trace(): TraceView | undefined;
  run(spec: TraceSpec): Promise<TraceView>;
  onResult(t: TraceView): void;
  onError?(e: unknown): void;
}

/**
 * `check()` is called on every store change and every new machine. It starts the default trace once per machine
 * shape (node and part count) while the source is `trajectory` and no fitting trace exists or is running.
 */
export function createAutoTrace(d: AutoTraceDeps): { check(): void; readonly running: boolean } {
  let running = false;
  let triedKey = "";
  return {
    get running() {
      return running;
    },
    check() {
      const s = d.state();
      if (s.view.anim.source !== "trajectory" || running) return;
      const m = d.machine();
      if (!m || traceFits(d.trace(), m)) return;
      const key = `${m.nodes.length}|${m.parts.length}`;
      if (key === triedKey) return; // tried once for this machine shape
      triedKey = key;
      running = true;
      d.run(defaultTraceSpec(s.rig)).then(
        (t) => {
          running = false;
          d.onResult(t);
        },
        (e: unknown) => {
          running = false;
          d.onError?.(e);
        },
      );
    },
  };
}
