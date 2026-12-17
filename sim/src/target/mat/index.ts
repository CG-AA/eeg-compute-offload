// Entry of the MAT loader package (plan docs/plans/target.md, section 3.4).
// Imports only fflate (through reader.ts) and contract types; no Node built-ins.
import { readMat } from "./reader";
import { dcmToFit } from "./spmDcm";
import type { SpmFitDetailed } from "./types";

/** Load a spectral DCM saved by SPM (MAT v5, -v6 or -v7). Throws MatError with a clear code. */
export function loadSpmMat(bytes: Uint8Array): SpmFitDetailed {
  return dcmToFit(readMat(bytes));
}

export { readMat } from "./reader";
export { MatError } from "./types";
export type { MatErrorCode, MatValue, SpmExtras, SpmFitDetailed } from "./types";
