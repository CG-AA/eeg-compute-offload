// Backend selection (docs/plans/viewer.md 3.3). Adding src/viewer/real/backend.ts is the whole mock-to-real swap.
import type { ExperimentApi, MachineApi, TargetApi } from "../../contracts";

export type BackendKind = "mock" | "real";
export type GeomKey = "diameter" | "length" | "mass" | "stiffness" | "damping" | "gain";
export interface BackendHints { propAliases?: Partial<Record<GeomKey, readonly string[]>> }
export interface Backend {
  readonly kind: BackendKind;
  readonly target: TargetApi;
  readonly machine: MachineApi;
  readonly experiment: ExperimentApi;
  readonly hints?: BackendHints;
}

const REAL = import.meta.glob<{ realBackend: () => Promise<Backend> }>("../real/backend.ts");

/** true when src/viewer/real/backend.ts exists in this build. */
export function realBackendPresent(): boolean {
  return Object.keys(REAL).length > 0;
}

/** "auto" = real if src/viewer/real/backend.ts exists, else mock. Asking for "real" when it is absent rejects. */
export async function loadBackend(want: BackendKind | "auto"): Promise<Backend> {
  const loader = Object.values(REAL)[0];
  if (want === "real" || (want === "auto" && loader)) {
    if (!loader) throw new Error("The real backend (src/viewer/real/backend.ts) is not part of this build.");
    const mod = await loader();
    return mod.realBackend();
  }
  const mock = await import("../mock/index");
  return mock.createMockBackend();
}
