// The 15 scenarios in the order of docs/plans/experiment.md section 4.9, and the runner behind experiment.run.
import type { Report } from "../../contracts";
import { ReportBuilder } from "../report";
import { calibrationScenario } from "./calibration";
import { e1RecordConvergence } from "./e1RecordConvergence";
import { e2FitParity } from "./e2FitParity";
import { e3PlantedDifference } from "./e3PlantedDifference";
import { e4NegativeControls } from "./e4NegativeControls";
import { e5CouplingOff } from "./e5CouplingOff";
import { e6Identifiability } from "./e6Identifiability";
import { followerBandwidthSweep } from "./followerBandwidthSweep";
import { forwardMatch } from "./forwardMatch";
import { isolationSweep } from "./isolationSweep";
import { recordLengthSweep } from "./recordLengthSweep";
import { reducedVariant } from "./reducedVariant";
import { rigInTheLoop } from "./rigInTheLoop";
import { spmGap } from "./spmGap";
import { toleranceMonteCarlo } from "./toleranceMonteCarlo";
import type { ScenarioContext, ScenarioDef } from "./types";

export type { ScenarioContext, ScenarioDef } from "./types";

export const SCENARIOS: readonly ScenarioDef[] = Object.freeze([
  forwardMatch,
  spmGap,
  e1RecordConvergence,
  e2FitParity,
  e3PlantedDifference,
  e4NegativeControls,
  e5CouplingOff,
  e6Identifiability,
  isolationSweep,
  followerBandwidthSweep,
  toleranceMonteCarlo,
  recordLengthSweep,
  reducedVariant,
  calibrationScenario,
  rigInTheLoop,
]);

export interface RunOptions {
  seed?: number;
  smoke?: boolean;
  onProgress?: (fraction: number, note: string) => void;
}

/**
 * Runs one scenario and returns its report. Unknown id: rejects with a message that lists the known ids.
 * `seed` defaults to 1 and must be an integer >= 0. Calls onProgress(0, "start") first and onProgress(1, "done") last.
 */
export async function runScenario(id: string, opts: RunOptions = {}): Promise<Report> {
  const def = SCENARIOS.find((s) => s.id === id);
  if (!def) throw new Error(`experiment.run: unknown scenario '${id}'. Known: ${SCENARIOS.map((s) => s.id).join(", ")}`);
  const seed = opts.seed ?? 1;
  if (!(Number.isSafeInteger(seed) && seed >= 0)) throw new Error(`experiment.run: seed must be an integer >= 0, got ${seed}`);
  const smoke = opts.smoke === true;
  const onProgress = opts.onProgress;
  let last = 0;
  const report = new ReportBuilder({ id: def.id, title: def.title, description: def.description, cost: def.cost }, { smoke });
  const ctx: ScenarioContext = {
    seed,
    smoke,
    report,
    progress(fraction: number, note: string) {
      const f = Number.isFinite(fraction) ? Math.min(1, Math.max(last, fraction)) : last;
      last = f;
      onProgress?.(f, note);
    },
  };
  const t0 = performance.now();
  onProgress?.(0, "start");
  await def.run(ctx);
  const seconds = (performance.now() - t0) / 1000;
  onProgress?.(1, "done");
  return report.build(seconds);
}
