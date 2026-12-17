// The mock backend (docs/plans/viewer.md 3.5 and 4.9): a toy with the right shapes that answers every control.
// It is not the SPM model and the page says "mock" wherever its numbers are shown.
import type { Backend } from "../worker/backend";
import type { MockContext } from "./context";
import { createMockExperiment } from "./experiment";
import { createMockMachine } from "./machine";
import { createMockTarget } from "./target";

/** `delayScale` multiplies every artificial wait (default 1; tests pass 0). */
export function createMockBackend(opts?: { delayScale?: number }): Backend {
  const ctx: MockContext = { delayScale: opts?.delayScale ?? 1, csdKnobs: new WeakMap() };
  const target = createMockTarget(ctx);
  const machine = createMockMachine(ctx);
  const experiment = createMockExperiment(ctx, target, machine);
  return { kind: "mock", target, machine, experiment };
}
