// Shared helpers for the vitest acceptance tests of review unit "viewer" (docs/plans/viewer.md section 6.1).
// Not a test file: vitest collects only *.test.ts.
import type { DesignParams, Plant } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { createMockBackend } from "../../../src/viewer/mock/index";
import type { Backend } from "../../../src/viewer/worker/backend";
import type { DefaultsView, FromWorker, LiveInput, StageName, StagePayloads, ToWorker, WorkerRole } from "../../../src/viewer/worker/protocol";
import type { Transport } from "../../../src/viewer/worker/transport";
import { loopbackTransport } from "../../../src/viewer/worker/transport";
import type { EngineOptions } from "../../../src/viewer/worker/engine";
import type { LiveClient } from "../../../src/viewer/worker/client";
import { createLiveClient } from "../../../src/viewer/worker/client";
import type { AppState } from "../../../src/viewer/state/types";

/** The paper's 42 bins, 4 to 45 Hz. */
export const FREQS = Float64Array.from(PAPER_FREQS_HZ);

export function mock(delayScale = 0): Backend {
  return createMockBackend({ delayScale });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor(pred: () => boolean, what: string, timeoutMs = 20_000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(1);
  }
}

// ---------------------------------------------------------------------------------------------
// Transport recording

export interface Recorder {
  readonly transport: Transport;
  /** Every message the client posted, in order. */
  readonly sent: ToWorker[];
  /** Every message delivered to the client, in order. */
  readonly received: FromWorker[];
  /** Ordered log of what happened, for ordering checks across sent, received and client callbacks. */
  readonly events: string[];
}

export function record(inner: Transport): Recorder {
  const sent: ToWorker[] = [];
  const received: FromWorker[] = [];
  const events: string[] = [];
  const transport: Transport = {
    post(msg, transfer) {
      sent.push(msg);
      events.push(`sent:${msg.t}`);
      inner.post(msg, transfer);
    },
    onMessage(cb) {
      inner.onMessage((m) => {
        received.push(m);
        events.push(m.t === "stage" ? `stage:${m.stage}:${m.id}` : m.t === "settled" ? `settled:${m.id}:${m.outcome}` : `recv:${m.t}`);
        cb(m);
      });
    },
    terminate() {
      inner.terminate();
    },
  };
  return { transport, sent, received, events };
}

export function loopback(backend: Backend, role: WorkerRole, opts?: EngineOptions): Recorder {
  return record(loopbackTransport(backend, role, opts).transport);
}

/** DefaultsView of a backend, fetched through the live engine as the page does. */
export async function defaultsOf(backend: Backend): Promise<DefaultsView> {
  const client = createLiveClient(() => loopbackTransport(backend, "live").transport);
  try {
    return await client.defaults();
  } finally {
    client.dispose();
  }
}

export function liveInput(state: AppState, rev: number): LiveInput {
  const a = state.view.anim;
  return {
    rev,
    table: state.table,
    design: state.design,
    driveLevel: state.rig.driveLevel,
    anim: { source: a.source, freqHz: a.freqHz, driveRegion: a.driveRegion, modeIndex: a.modeIndex },
  };
}

export type StageMsg = Extract<FromWorker, { t: "stage" }>;
export type SettledMsg = Extract<FromWorker, { t: "settled" }>;

export interface LiveRun {
  id: number;
  stages: StageMsg[];
  settled: SettledMsg;
  errors: Extract<FromWorker, { t: "error" }>[];
  warnings: Extract<FromWorker, { t: "warning" }>[];
}

/** Submit one input when nothing is open, wait for its `settled`, and return what arrived for it. */
export async function submitAndSettle(client: LiveClient, rec: Recorder, input: LiveInput, timeoutMs = 30_000): Promise<LiveRun> {
  const sentBefore = rec.sent.length;
  const recvBefore = rec.received.length;
  client.submit(input);
  let id = -1;
  await waitFor(
    () => {
      for (let k = sentBefore; k < rec.sent.length; k++) {
        const m = rec.sent[k];
        if (m.t === "live" && m.input.rev === input.rev) {
          id = m.id;
          return true;
        }
      }
      return false;
    },
    `the live message of rev ${input.rev}`,
    timeoutMs,
  );
  await waitFor(() => rec.received.some((m) => m.t === "settled" && m.id === id), `settled of live request ${id}`, timeoutMs);
  const mine = rec.received.slice(recvBefore);
  const stages = mine.filter((m): m is StageMsg => m.t === "stage" && m.id === id);
  const settled = mine.find((m): m is SettledMsg => m.t === "settled" && m.id === id);
  if (!settled) throw new Error("settled message vanished");
  const errors = mine.filter((m): m is Extract<FromWorker, { t: "error" }> => m.t === "error" && m.id === id);
  const warnings = mine.filter((m): m is Extract<FromWorker, { t: "warning" }> => m.t === "warning");
  return { id, stages, settled, errors, warnings };
}

export function stageNames(run: LiveRun): StageName[] {
  return run.stages.map((s) => s.stage);
}

export function payloadOf<S extends StageName>(run: LiveRun, stage: S): StagePayloads[S] | undefined {
  const m = run.stages.find((s) => s.stage === stage);
  return m ? (m.payload as StagePayloads[S]) : undefined;
}

// ---------------------------------------------------------------------------------------------
// Plain-data helpers

export function clone<T>(x: T): T {
  return structuredClone(x);
}

export function deepFreeze<T>(x: T): T {
  if (x !== null && typeof x === "object" && !ArrayBuffer.isView(x) && !Object.isFrozen(x)) {
    for (const v of Object.values(x as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(x);
  }
  return x;
}

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Mutates `obj` (use on a clone). */
export function setPath(obj: unknown, path: string, value: unknown): void {
  const keys = path.split(".");
  let cur = obj as Record<string, unknown>;
  for (const key of keys.slice(0, -1)) cur = cur[key] as Record<string, unknown>;
  cur[keys[keys.length - 1]] = value;
}

/** JSON text of anything: typed arrays as plain arrays, non-finite numbers and NaN as strings. */
export function fingerprint(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => {
    if (typeof v === "number" && !Number.isFinite(v)) return String(v);
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return Array.from(v as unknown as ArrayLike<number>, (n) => (Number.isFinite(n) ? n : String(n)));
    return v;
  });
}

export function relClose(actual: number, expected: number, rel: number): boolean {
  if (actual === expected) return true;
  return Math.abs(actual - expected) <= rel * Math.abs(expected);
}

// ---------------------------------------------------------------------------------------------
// Complex arrays (CArr and CTensor share this layout)

export interface Cx {
  readonly shape: readonly number[];
  readonly re: ArrayLike<number>;
  readonly im: ArrayLike<number>;
}

/** Independent relative Frobenius error |a - b| / |b| (GRAND_PLAN section 6). */
export function relErr(a: Cx, b: Cx): number {
  if (a.shape.join(",") !== b.shape.join(",")) throw new Error(`shape mismatch ${a.shape} vs ${b.shape}`);
  let num = 0;
  let den = 0;
  for (let k = 0; k < b.re.length; k++) {
    const dr = a.re[k] - b.re[k];
    const di = a.im[k] - b.im[k];
    num += dr * dr + di * di;
    den += b.re[k] * b.re[k] + b.im[k] * b.im[k];
  }
  if (den === 0) return num === 0 ? 0 : Infinity;
  return Math.sqrt(num) / Math.sqrt(den);
}

/**
 * Largest Hermitian defect of a [F, M, M] array, relative to the largest magnitude in the same
 * frequency slice: max |S_ij - conj(S_ji)| and max |Im S_ii|.
 */
export function hermitianDefect(c: Cx): number {
  const [F, M, M2] = c.shape;
  if (M !== M2) throw new Error(`not square: ${c.shape}`);
  let worst = 0;
  for (let f = 0; f < F; f++) {
    let scale = 0;
    for (let k = 0; k < M * M; k++) scale = Math.max(scale, Math.hypot(c.re[f * M * M + k], c.im[f * M * M + k]));
    if (scale === 0) continue;
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        const a = f * M * M + i * M + j;
        const b = f * M * M + j * M + i;
        const d = Math.hypot(c.re[a] - c.re[b], c.im[a] + c.im[b]);
        worst = Math.max(worst, d / scale);
      }
    }
  }
  return worst;
}

export function diagonalReal(c: Cx, f: number, i: number): { re: number; im: number } {
  const M = c.shape[1];
  const k = f * M * M + i * M + i;
  return { re: c.re[k], im: c.im[k] };
}

// ---------------------------------------------------------------------------------------------
// Instrumented backend: logs every API call and every plant call, and lets a test change plants.

export interface CallLog {
  name: string;
  args: unknown[];
}

export type PlantOrigin = "reference" | "machine" | "rig";

export interface Instrumented {
  backend: Backend;
  log: CallLog[];
  count(name: string, from?: number): number;
  calls(name: string, from?: number): CallLog[];
}

function wrapApi<T extends object>(api: T, prefix: string, log: CallLog[], after?: (name: string, result: unknown) => unknown): T {
  return new Proxy(api, {
    get(target, prop) {
      const v: unknown = Reflect.get(target, prop, target);
      if (typeof v !== "function") return v;
      const fn = v as (...a: unknown[]) => unknown;
      return (...args: unknown[]) => {
        log.push({ name: `${prefix}.${String(prop)}`, args });
        const r = fn.apply(target, args);
        return after ? after(String(prop), r) : r;
      };
    },
  });
}

function wrapPlant(p: Plant, origin: PlantOrigin, log: CallLog[]): Plant {
  return wrapApi(p, `${origin}Plant`, log);
}

export function instrument(base: Backend, hook?: (origin: PlantOrigin, plant: Plant) => Plant): Instrumented {
  const log: CallLog[] = [];
  const plantAfter = (origin: PlantOrigin) => (_name: string, r: unknown) => {
    const p = r as Plant;
    return wrapPlant(hook ? hook(origin, p) : p, origin, log);
  };
  const target = wrapApi(base.target, "target", log, (name, r) => (name === "referencePlant" ? plantAfter("reference")(name, r) : r));
  const machine = wrapApi(base.machine, "machine", log, (name, r) => (name === "plant" ? plantAfter("machine")(name, r) : r));
  const experiment = wrapApi(base.experiment, "experiment", log, (name, r) => (name === "rigPlant" ? plantAfter("rig")(name, r) : r));
  const backend: Backend = { kind: base.kind, target, machine, experiment, hints: base.hints };
  const calls = (name: string, from = 0) => log.slice(from).filter((c) => c.name === name);
  return { backend, log, calls, count: (name, from = 0) => calls(name, from).length };
}

/** A plant that behaves like `p` except where `over` says otherwise. Methods are bound to `p`. */
export function overridePlant(p: Plant, over: Partial<Pick<Plant, "getKnobs" | "csd">>): Plant {
  return new Proxy(p, {
    get(target, prop) {
      if (prop === "getKnobs" && over.getKnobs) return over.getKnobs;
      if (prop === "csd" && over.csd) return over.csd;
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

export function withDesign(d: DesignParams, patch: Partial<DesignParams>): DesignParams {
  return { ...clone(d), ...patch };
}
