// Shared test fixture: the mock's defaults as the page would receive them. Test-only.
import { PAPER_FREQS_HZ } from "../../contracts";
import { createMockBackend } from "../mock/index";
import type { DefaultsView } from "../worker/protocol";

export function mockDefaults(): DefaultsView {
  const b = createMockBackend({ delayScale: 0 });
  return {
    backend: "mock",
    table: b.target.defaultTable(),
    design: b.machine.defaultParams(),
    rig: b.experiment.defaultRig(),
    materials: structuredClone({ ...b.machine.materials }),
    scenarios: [...b.experiment.scenarios],
    freqs: Float64Array.from(PAPER_FREQS_HZ),
  };
}
