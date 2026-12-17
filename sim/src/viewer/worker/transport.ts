// Transports between the page and an engine (docs/plans/viewer.md 3.4).
import type { Backend, BackendKind } from "./backend";
import type { EngineOptions } from "./engine";
import { Engine } from "./engine";
import type { FromWorker, LivePipeline, ToWorker, WorkerRole } from "./protocol";

export interface Transport {
  post(msg: ToWorker, transfer?: Transferable[]): void;
  onMessage(cb: (msg: FromWorker) => void): void;
  terminate(): void;
}

/**
 * A real Worker: new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }). A live worker may run only
 * part of the live pipeline (`pipeline`, see EngineOptions).
 */
export function workerTransport(role: WorkerRole, backend: BackendKind | "auto", pipeline?: LivePipeline): Transport {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: `stick-sim-${role}${pipeline && pipeline !== "all" ? `-${pipeline}` : ""}` });
  const listeners: ((msg: FromWorker) => void)[] = [];
  let dead = false;
  worker.onmessage = (ev: MessageEvent<FromWorker>) => {
    if (dead) return;
    for (const l of listeners) l(ev.data);
  };
  worker.onerror = (ev: ErrorEvent) => {
    if (dead) return;
    const msg: FromWorker = { t: "warning", code: "worker-error", message: ev.message || "The compute worker failed to start." };
    for (const l of listeners) l(msg);
  };
  const init: ToWorker = pipeline ? { t: "init", role, backend, pipeline } : { t: "init", role, backend };
  worker.postMessage(init);
  return {
    post(msg, transfer) {
      if (!dead) worker.postMessage(msg, transfer ?? []);
    },
    onMessage(cb) {
      listeners.push(cb);
    },
    terminate() {
      dead = true;
      worker.terminate();
    },
  };
}

/** In-process pair for tests. Messages are delivered in a later macrotask, in order. After terminate() nothing more is delivered in either direction. */
export function loopbackTransport(backend: Backend, role: WorkerRole, opts?: EngineOptions): { transport: Transport; engine: Engine } {
  void role;
  let dead = false;
  const listeners: ((msg: FromWorker) => void)[] = [];
  const engine = new Engine(
    backend,
    (msg) => {
      if (dead) return;
      const copy = structuredClone(msg);
      setTimeout(() => {
        if (dead) return;
        for (const l of listeners) l(copy);
      }, 0);
    },
    opts,
  );
  const transport: Transport = {
    post(msg) {
      if (dead) return;
      const copy = structuredClone(msg);
      setTimeout(() => {
        if (!dead) engine.handle(copy);
      }, 0);
    },
    onMessage(cb) {
      listeners.push(cb);
    },
    terminate() {
      dead = true;
    },
  };
  return { transport, engine };
}
