// window.__viewer (docs/plans/viewer.md 3.11): read-only use by tests and for debugging.
import type { SceneProbe } from "../scene/types";
import type { AppState } from "../state/types";
import type { BackendKind } from "../worker/backend";
import type { ResultsMap } from "./panelApi";

export interface ViewerDebug {
  backend: BackendKind;
  getState(): AppState;
  setControl(id: string, shown: number | string | boolean): void; // same code path as the panel
  results<K extends keyof ResultsMap>(key: K): ResultsMap[K] | undefined;
  latency: { last: { rev: number; controlId: string; ms: number } | null; samples: { rev: number; controlId: string; ms: number }[] };
  scene(): SceneProbe;
  idle(): Promise<void>; // resolves when data-busy is false
}

export function installDebugHook(hook: ViewerDebug): void {
  Object.defineProperty(window, "__viewer", { value: hook, configurable: true, enumerable: false, writable: false });
}
