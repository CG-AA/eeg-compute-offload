// Plot hints for scenario report series (docs/plans/viewer.md 4.14; addendum F9).
// The real experiment fills `plot`, `xLabel`, `yLabel` and `yScale` on every series (F9); those fields win.
// A hint fills whatever a series leaves out, and adds what the contract has no field for: the colour role,
// the plot kind ("gains": true against recovered with +-1 sd) and a logarithmic x axis.
// First match wins. Written after reading the real scenarios (src/experiment/scenarios/*.ts) and the mock's.
// Type-only imports: this file must not pull the real categories onto the page.
import type { SeriesRole } from "../theme/theme";

export interface SeriesHint {
  match: RegExp;
  group: string;
  xLabel: string;
  yLabel: string;
  yScale?: "linear" | "log";
  /** Not in the plan's list: x axis scale for groups whose x spans decades. */
  xScale?: "linear" | "log";
  role?: SeriesRole;
  plot?: "line" | "gains";
}

const FREQ = "Frequency (Hz, model time)";
const KNOB = "Knob (link)";
const LOG_GAIN = "Log-gain (natural log)";

export const SERIES_HINTS: SeriesHint[] = [
  // ---------------------------------------------------------------- real scenarios: gains, true against recovered
  { match: /^e2\.gains\.true$/, group: "e2.gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "truth", plot: "gains" },
  { match: /^e2\.gains\.recovered\./, group: "e2.gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "recovered", plot: "gains" },
  { match: /^e2\.gains\.sd$/, group: "e2.gains-sd", xLabel: KNOB, yLabel: "Posterior sd (log units)", yScale: "log", role: "aux1" },
  { match: /^e4\.gains\.true$/, group: "e4.gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "truth", plot: "gains" },
  { match: /^e4\.[a-z]+\.gains\.recovered$/, group: "e4.gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "recovered", plot: "gains" },
  // rig-in-the-loop has no truth series: drawn as lines of recovered values
  { match: /^ril\.gains\.recovered\.rig$/, group: "ril.gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "measured" },
  { match: /^ril\.gains\.recovered\.analytic$/, group: "ril.gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "machine" },

  // ---------------------------------------------------------------- real scenarios: spectra and errors
  { match: /^fm\.spectrum\.reference$/, group: "fm.spectrum", xLabel: FREQ, yLabel: "Auto-spectrum of the last channel (model V^2/Hz)", yScale: "log", role: "reference" },
  { match: /^fm\.spectrum\.idealised$/, group: "fm.spectrum", xLabel: FREQ, yLabel: "Auto-spectrum of the last channel (model V^2/Hz)", yScale: "log", role: "machine" },
  { match: /^fm\.spectrum\.realistic$/, group: "fm.spectrum", xLabel: FREQ, yLabel: "Auto-spectrum of the last channel (model V^2/Hz)", yScale: "log", role: "measured" },
  { match: /^fm\.error-by-frequency$/, group: "fm.error-by-frequency", xLabel: FREQ, yLabel: "Relative transfer error", yScale: "log", role: "machine" },
  { match: /^gap\.by-frequency$/, group: "gap.by-frequency", xLabel: FREQ, yLabel: "Relative transfer gap, lag against SPM", yScale: "log", role: "spm" },
  { match: /^reduced\.error-by-frequency$/, group: "reduced.error-by-frequency", xLabel: FREQ, yLabel: "Relative transfer error", yScale: "log", role: "machine" },
  { match: /^e5\.coherence\./, group: "e5.coherence", xLabel: FREQ, yLabel: "Largest coherence between regions (0 to 1)" },
  { match: /^e6\.reference\.singular-values$/, group: "e6.singular-values", xLabel: "Index", yLabel: "Singular value", yScale: "log", role: "reference" },
  { match: /^e6\.idealised\.singular-values$/, group: "e6.singular-values", xLabel: "Index", yLabel: "Singular value", yScale: "log", role: "machine" },
  { match: /^e6\.realistic\.singular-values$/, group: "e6.singular-values", xLabel: "Index", yLabel: "Singular value", yScale: "log", role: "measured" },
  { match: /^e6\./, group: "e6.weakest-direction", xLabel: KNOB, yLabel: "Component" },

  // ---------------------------------------------------------------- real scenarios: sweeps over record length and averages
  { match: /^e1\./, group: "e1.convergence", xLabel: "Effective averages K", yLabel: "Relative CSD error", yScale: "log", xScale: "log" },
  { match: /^rl\./, group: "rl", xLabel: "Record (s, model time)", yLabel: "Relative CSD error", yScale: "log", xScale: "log" },
  { match: /^cal\.raw$/, group: "cal.distance", xLabel: "Knob distance from the calibration table (sd)", yLabel: "Relative CSD error", yScale: "log", role: "machine" },
  { match: /^cal\.calibrated$/, group: "cal.distance", xLabel: "Knob distance from the calibration table (sd)", yLabel: "Relative CSD error", yScale: "log", role: "reference" },
  { match: /^e3b\.raw$/, group: "e3b.differences", xLabel: "Tolerance seed", yLabel: "Recovered difference (log units)", role: "machine" },
  { match: /^e3b\.calibrated$/, group: "e3b.differences", xLabel: "Tolerance seed", yLabel: "Recovered difference (log units)", role: "reference" },
  { match: /^e3b\.band\./, group: "e3b.differences", xLabel: "Tolerance seed", yLabel: "Recovered difference (log units)", role: "start" },
  { match: /^tol\.sd\.raw$/, group: "tol.sd", xLabel: "Stiffness scatter (%)", yLabel: "sd of the recovered difference (log units)", yScale: "log", role: "machine" },
  { match: /^tol\.sd\.calibrated$/, group: "tol.sd", xLabel: "Stiffness scatter (%)", yLabel: "sd of the recovered difference (log units)", yScale: "log", role: "reference" },

  // ---------------------------------------------------------------- mock scenarios (docs/plans/viewer.md 4.9)
  { match: /^csd\.reference$/, group: "csd", xLabel: FREQ, yLabel: "Cross-spectrum magnitude (model V^2/Hz, two-sided)", yScale: "log", role: "reference" },
  { match: /^csd\.machine$/, group: "csd", xLabel: FREQ, yLabel: "Cross-spectrum magnitude (model V^2/Hz, two-sided)", yScale: "log", role: "machine" },
  { match: /^gains\.true$/, group: "gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "truth", plot: "gains" },
  { match: /^gains\.recovered$/, group: "gains", xLabel: KNOB, yLabel: LOG_GAIN, role: "recovered", plot: "gains" },
  { match: /^trace\.cost$/, group: "trace", xLabel: "Iteration", yLabel: "Cost", yScale: "log", role: "aux1" },
];
