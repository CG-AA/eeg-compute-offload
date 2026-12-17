// Types of the scenario registry (docs/plans/experiment.md, section 3.6). Kept apart from registry.ts so that the
// scenario files can import them without an import cycle.
import type { Scenario } from "../../contracts";
import type { ReportBuilder } from "../report";

export interface ScenarioContext {
  /** Integer >= 0; default 1. */
  seed: number;
  /** Reduced size, never judged (plan D14). */
  smoke: boolean;
  /** Progress in [0, 1]; values below the last one are raised to it. */
  progress(fraction: number, note: string): void;
  report: ReportBuilder;
}

export interface ScenarioDef extends Scenario {
  run(ctx: ScenarioContext): Promise<void>;
}
