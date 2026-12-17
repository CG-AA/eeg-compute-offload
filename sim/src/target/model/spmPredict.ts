// SPM's own prediction for a loaded fit (plan 4.14, D12, D13): delay model "spm", the finite-difference
// sigmoid slope of spm_diff, structured innovations and the filter. Used to check criterion T4.
import { PAPER_FREQS_HZ } from "../../contracts";
import type { Csd, SpmFit } from "../../contracts";
import { csdFromTransfer, spectralModel } from "./spectra";
import { requireUsable, spmOperator } from "./statespace";
import { validateTable } from "./table";
import { transferSpm } from "./transfer";
import type { SpectralExtras } from "./types";

export function spmPredict(fit: SpmFit & { extras?: SpectralExtras }): Csd {
  const table = fit.table;
  validateTable(table);
  const freqs: ArrayLike<number> = fit.extras?.gridHz ?? fit.observed?.freqs ?? PAPER_FREQS_HZ;
  const { lin, op } = spmOperator(table, { slope: "spm_diff" });
  // SPM used the operator whether or not its loop converged; only a non-finite one is refused.
  requireUsable(op, true);
  const T = transferSpm(lin, op.Jd, op.Bd, freqs);
  return csdFromTransfer(T, freqs, spectralModel(table, fit.extras));
}
