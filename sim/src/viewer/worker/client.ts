// Page-side clients of the two workers (docs/plans/viewer.md 3.4 and 4.7).
import type { DcmTable, DelayModel, Report } from "../../contracts";
import type { MaskPreset } from "../state/types";
import type {
  DefaultsView,
  FitSpec,
  FitView,
  FromWorker,
  JobResult,
  LabInput,
  LiveInput,
  MeasuredView,
  SpmView,
  StageName,
  StagePayloads,
  SweepSpec,
  SweepView,
  ToWorker,
  TraceSpec,
  TraceView,
} from "./protocol";
import type { Transport } from "./transport";

export class CancelledError extends Error {
  override name = "CancelledError" as const;
  constructor(message = "Cancelled.") {
    super(message);
  }
}
export interface JobHandle<T> {
  readonly id: number;
  readonly promise: Promise<T>;
}
export interface LiveClient {
  readonly busy: boolean;
  submit(input: LiveInput): void; // flow-controlled, newest wins (section 4.7)
  onStage<S extends StageName>(stage: S, cb: (payload: StagePayloads[S], info: { id: number; ms: number }) => void): () => void;
  onSettled(cb: (info: { id: number; outcome: "complete" | "superseded"; totalMs: number }) => void): () => void;
  onBusy(cb: (busy: boolean) => void): () => void;
  onError(cb: (e: { stage?: string; message: string }) => void): () => void;
  onWarning(cb: (w: { code: string; message: string }) => void): () => void;
  defaults(): Promise<DefaultsView>;
  defaultTable(regions: number, preset: MaskPreset, delayModel: DelayModel): Promise<DcmTable>;
  loadSpm(bytes: Uint8Array): Promise<SpmView>;
  dispose(): void;
}
export interface LabClient {
  readonly busy: boolean;
  measure(input: LabInput): JobHandle<MeasuredView>;
  fit(input: LabInput, spec: FitSpec, onIteration?: (it: { iteration: number; cost: number; knobs: Float64Array }) => void): JobHandle<FitView>;
  scenario(scenarioId: string, seed?: number, onProgress?: (fraction: number, note: string) => void): JobHandle<Report>;
  trace(input: LabInput, spec: TraceSpec): JobHandle<TraceView>;
  sweep(input: LabInput, spec: SweepSpec): JobHandle<SweepView>;
  /** Terminates the worker, rejects every open job with CancelledError, starts a fresh worker lazily. */
  cancelAll(): void;
  onBusy(cb: (busy: boolean) => void): () => void;
  dispose(): void;
}

type Listener<T> = (v: T) => void;

class Emitter<T> {
  private set = new Set<Listener<T>>();
  on(cb: Listener<T>): () => void {
    this.set.add(cb);
    return () => this.set.delete(cb);
  }
  emit(v: T): void {
    for (const cb of [...this.set]) cb(v);
  }
  clear(): void {
    this.set.clear();
  }
}

interface Pending {
  kind: JobResult["kind"];
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  onProgress?: (fraction: number, note: string) => void;
  onIteration?: (it: { iteration: number; cost: number; knobs: Float64Array }) => void;
}

/** Ids are unique across every client of the page, so a stray message never meets the wrong job. */
let nextId = 1;
function newId(): number {
  return nextId++;
}

function jobError(m: { stage?: string; message: string }): Error {
  return new Error(m.stage ? `${m.stage}: ${m.message}` : m.message);
}

export interface LiveClientOptions {
  /**
   * A second live worker for the stages after spectra (engine pipeline "secondary"; the first then runs "spectra").
   * Those stages cannot be interrupted and take hundreds of ms on the real machine; in their own worker they never
   * delay the spectra of the next slider position. Each input reaches it once the first worker has its spectra.
   */
  makeSecondary?: () => Transport;
}

/** `makeTransport` is called once at start and again after each cancelAll. */
export function createLiveClient(makeTransport: () => Transport, opts?: LiveClientOptions): LiveClient {
  const transport = makeTransport();
  const secondary = opts?.makeSecondary?.() ?? null;
  const stageCbs = new Map<StageName, Emitter<{ payload: unknown; info: { id: number; ms: number } }>>();
  const settled = new Emitter<{ id: number; outcome: "complete" | "superseded"; totalMs: number }>();
  const busyE = new Emitter<boolean>();
  const errorE = new Emitter<{ stage?: string; message: string }>();
  const warningE = new Emitter<{ code: string; message: string }>();
  const pending = new Map<number, Pending>();
  let open: { id: number; gotSpectra: boolean; done: boolean } | null = null;
  let waiting: LiveInput | null = null;
  /** The input of `open`, and the secondary worker's open run. */
  let openInput: LiveInput | null = null;
  let secOpen: { id: number; done: boolean } | null = null;
  let forwardedFor = -1;
  let lastBusy = false;
  let disposed = false;

  const isBusy = () => (open !== null && !open.done) || waiting !== null || (secOpen !== null && !secOpen.done);
  const updateBusy = () => {
    const b = isBusy();
    if (b !== lastBusy) {
      lastBusy = b;
      busyE.emit(b);
    }
  };
  /** Hands the open input to the secondary worker, once, when the first worker is done with it up to spectra. */
  const forward = () => {
    if (!secondary || !open || !openInput || forwardedFor === open.id) return;
    forwardedFor = open.id;
    const id = newId();
    secOpen = { id, done: false };
    secondary.post({ t: "live", id, input: openInput });
  };
  const send = (input: LiveInput) => {
    const id = newId();
    open = { id, gotSpectra: false, done: false };
    openInput = input;
    transport.post({ t: "live", id, input });
  };
  const flush = () => {
    if (waiting && open && (open.gotSpectra || open.done)) {
      const x = waiting;
      waiting = null;
      send(x);
    }
  };
  const request = <T>(msg: ToWorker, kind: JobResult["kind"]): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (disposed) return reject(new Error("The live client is disposed."));
      pending.set((msg as { id: number }).id, { kind, resolve: resolve as (v: unknown) => void, reject });
      transport.post(msg);
    });

  transport.onMessage((m: FromWorker) => {
    if (disposed) return;
    switch (m.t) {
      case "stage":
        if (open && m.id === open.id && m.stage === "spectra") {
          open.gotSpectra = true;
          forward();
        }
        // send the waiting input before the page draws: a worker running every stage is about to start the
        // secondary stages and checks for a newer input first (engine grace period), so it must arrive early
        flush();
        stageCbs.get(m.stage)?.emit({ payload: m.payload, info: { id: m.id, ms: m.ms } });
        updateBusy();
        return;
      case "settled":
        if (open && m.id === open.id) {
          open.done = true;
          open.gotSpectra = true;
          forward();
        }
        flush();
        settled.emit({ id: m.id, outcome: m.outcome, totalMs: m.totalMs });
        updateBusy();
        return;
      case "error": {
        const p = pending.get(m.id);
        if (p) {
          pending.delete(m.id);
          p.reject(jobError(m));
          return;
        }
        if (open && m.id === open.id) open.gotSpectra = true;
        errorE.emit({ stage: m.stage, message: m.message });
        flush();
        updateBusy();
        return;
      }
      case "warning":
        warningE.emit({ code: m.code, message: m.message });
        return;
      case "result": {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        p.resolve(m.result.payload);
        return;
      }
      default:
        return;
    }
  });

  // the secondary worker: stages after spectra, its errors and warnings; its settled ends the busy state
  secondary?.onMessage((m: FromWorker) => {
    if (disposed) return;
    switch (m.t) {
      case "stage":
        stageCbs.get(m.stage)?.emit({ payload: m.payload, info: { id: m.id, ms: m.ms } });
        updateBusy();
        return;
      case "settled":
        if (secOpen && m.id === secOpen.id) secOpen.done = true;
        settled.emit({ id: m.id, outcome: m.outcome, totalMs: m.totalMs });
        updateBusy();
        return;
      case "error":
        errorE.emit({ stage: m.stage, message: m.message });
        updateBusy();
        return;
      case "warning":
        warningE.emit({ code: m.code, message: m.message });
        return;
      default:
        return;
    }
  });

  return {
    get busy() {
      return isBusy();
    },
    submit(input) {
      if (disposed) return;
      if (open && !open.gotSpectra && !open.done) waiting = input;
      else send(input);
      updateBusy();
    },
    onStage(stage, cb) {
      let e = stageCbs.get(stage);
      if (!e) {
        e = new Emitter();
        stageCbs.set(stage, e);
      }
      return e.on(({ payload, info }) => cb(payload as never, info));
    },
    onSettled: (cb) => settled.on(cb),
    onBusy: (cb) => busyE.on(cb),
    onError: (cb) => errorE.on(cb),
    onWarning: (cb) => warningE.on(cb),
    defaults: () => request<DefaultsView>({ t: "defaults", id: newId() }, "defaults"),
    defaultTable: (regions, preset, delayModel) => request<DcmTable>({ t: "defaultTable", id: newId(), regions, preset, delayModel }, "table"),
    loadSpm: (bytes) => request<SpmView>({ t: "loadSpm", id: newId(), bytes }, "spm"),
    dispose() {
      if (disposed) return;
      disposed = true;
      transport.terminate();
      secondary?.terminate();
      for (const p of pending.values()) p.reject(new CancelledError("The live client was closed."));
      pending.clear();
      for (const e of stageCbs.values()) e.clear();
      settled.clear();
      busyE.clear();
      errorE.clear();
      warningE.clear();
    },
  };
}

export function createLabClient(makeTransport: () => Transport): LabClient {
  let transport: Transport | null = null;
  const pending = new Map<number, Pending>();
  const busyE = new Emitter<boolean>();
  let lastBusy = false;
  let disposed = false;

  const updateBusy = () => {
    const b = pending.size > 0;
    if (b !== lastBusy) {
      lastBusy = b;
      busyE.emit(b);
    }
  };
  const onMessage = (owner: Transport) => (m: FromWorker) => {
    if (disposed || owner !== transport) return;
    if (m.t === "ready" || m.t === "stage" || m.t === "settled" || m.t === "warning") return;
    const p = pending.get(m.id);
    if (!p) return;
    switch (m.t) {
      case "progress":
        p.onProgress?.(m.fraction, m.note);
        return;
      case "fitIteration":
        p.onIteration?.({ iteration: m.iteration, cost: m.cost, knobs: m.knobs });
        return;
      case "result":
        pending.delete(m.id);
        p.resolve(m.result.payload);
        updateBusy();
        return;
      case "error":
        pending.delete(m.id);
        p.reject(jobError(m));
        updateBusy();
        return;
    }
  };
  const ensure = (): Transport => {
    if (!transport) {
      const t = makeTransport();
      transport = t;
      t.onMessage(onMessage(t));
    }
    return transport;
  };
  const job = <T>(make: (id: number) => ToWorker, kind: JobResult["kind"], extra?: Partial<Pending>): JobHandle<T> => {
    const id = newId();
    const promise = new Promise<T>((resolve, reject) => {
      if (disposed) {
        reject(new CancelledError("The lab client is disposed."));
        return;
      }
      pending.set(id, { kind, resolve: resolve as (v: unknown) => void, reject, ...extra });
      ensure().post(make(id));
    });
    updateBusy();
    return { id, promise };
  };

  return {
    get busy() {
      return pending.size > 0;
    },
    measure: (input) => job<MeasuredView>((id) => ({ t: "measure", id, input }), "measure"),
    fit: (input, spec, onIteration) => job<FitView>((id) => ({ t: "fit", id, input, spec }), "fit", { onIteration }),
    scenario: (scenarioId, seed, onProgress) => job<Report>((id) => ({ t: "scenario", id, scenarioId, seed }), "scenario", { onProgress }),
    trace: (input, spec) => job<TraceView>((id) => ({ t: "trace", id, input, spec }), "trace"),
    sweep: (input, spec) => job<SweepView>((id) => ({ t: "sweep", id, input, spec }), "sweep"),
    cancelAll() {
      if (transport) {
        transport.terminate();
        transport = null;
      }
      const open = [...pending.values()];
      pending.clear();
      for (const p of open) p.reject(new CancelledError());
      updateBusy();
    },
    onBusy: (cb) => busyE.on(cb),
    dispose() {
      if (disposed) return;
      this.cancelAll();
      disposed = true;
      busyE.clear();
    },
  };
}
