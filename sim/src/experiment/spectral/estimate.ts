// The contract's ExperimentApi.estimateCsd. See docs/plans/experiment.md, section 3.2.
import type { RigConfig } from "../../contracts";
import { fail } from "./check";
import { marCsd } from "./mar";
import type { CsdEx } from "./types";
import { welchCsd } from "./welch";

/** Welch with default options, or the pipeline MAR estimator of order `marOrder`. */
export function estimateCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts: Pick<RigConfig, "estimator" | "marOrder">): CsdEx {
  if (!opts) fail("estimateCsd", "options { estimator, marOrder } are required");
  if (opts.estimator === "welch") return welchCsd(signals, fs, freqs);
  if (opts.estimator === "mar") return marCsd(signals, fs, freqs, { order: opts.marOrder });
  return fail("estimateCsd", `unknown estimator "${String(opts.estimator)}"`);
}
