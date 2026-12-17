// The worker script (docs/plans/viewer.md 3.4). On init it loads the backend, builds an Engine and posts ready;
// then it forwards every message to engine.handle. Messages that arrive before the engine exists wait.
/// <reference lib="webworker" />
import { loadBackend } from "./backend";
import { Engine, LIVE_GRACE_MS } from "./engine";
import type { FromWorker, ToWorker } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
let engine: Engine | null = null;
let failure: string | null = null;
const waiting: ToWorker[] = [];

function post(msg: FromWorker, transfer?: Transferable[]): void {
  scope.postMessage(msg, transfer ?? []);
}

function refuse(msg: ToWorker): void {
  if ("id" in msg) post({ t: "error", id: msg.id, message: failure ?? "The compute backend is not available." });
}

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  if (msg.t === "init") {
    loadBackend(msg.backend).then(
      (backend) => {
        engine = new Engine(backend, post, msg.role === "live" ? { graceMs: LIVE_GRACE_MS, pipeline: msg.pipeline ?? "all" } : undefined);
        post({ t: "ready", role: msg.role, backend: backend.kind });
        for (const m of waiting.splice(0)) engine.handle(m);
      },
      (e: unknown) => {
        failure = `The compute backend failed to load: ${e instanceof Error ? e.message : String(e)}`;
        post({ t: "warning", code: "backend-load", message: failure });
        for (const m of waiting.splice(0)) refuse(m);
      },
    );
    return;
  }
  if (engine) engine.handle(msg);
  else if (failure) refuse(msg);
  else waiting.push(msg);
};
