// Page-side buildability: combines the spectra stage (first, knows only whether the machine is the zero stand-in)
// and the machine stage (later, has the limit checks). Pure: no DOM, tested in Node.
import type { BuildBlock } from "../worker/protocol";

export interface BuildState {
  buildable: boolean;
  /** The machine is the zero stand-in: its curve, loads and margins mean nothing. */
  zero: boolean;
  reasons: BuildBlock["reasons"];
  /** One line for the header, the 3D view and the panels; "" when buildable. */
  summary: string;
}

export const BUILDABLE_STATE: BuildState = Object.freeze({ buildable: true, zero: false, reasons: [], summary: "" }) as BuildState;

/**
 * `spectra` is always the newest input's; `machine` may still be the previous input's while it is recomputed.
 * - spectra says zero: blocked, with the reasons it carries.
 * - spectra says not zero, machine says zero: the machine view is stale (another design); no reason known yet.
 * - otherwise: the machine view's reasons (a negative suspension, an unstable machine, ...).
 */
export function buildState(spectra?: { block?: BuildBlock }, machine?: { block?: BuildBlock }): BuildState {
  const sb = spectra?.block;
  const mb = machine?.block;
  let zero = false;
  let reasons: BuildBlock["reasons"] = [];
  if (sb?.zero) {
    zero = true;
    reasons = sb.reasons.length ? sb.reasons : (mb?.zero ? mb.reasons : []);
  } else if (mb && !(sb && mb.zero)) {
    zero = !sb && mb.zero;
    reasons = mb.reasons;
  }
  if (!zero && reasons.length === 0) return BUILDABLE_STATE;
  return { buildable: false, zero, reasons, summary: blockSummary(reasons) };
}

/** "This design cannot be built: <first reason>" plus a count of the others. */
export function blockSummary(reasons: BuildBlock["reasons"]): string {
  if (reasons.length === 0) return "This design cannot be built.";
  const first = reasons[0].message.replace(/\s+$/, "");
  const more = reasons.length - 1;
  return `This design cannot be built: ${first}${more > 0 ? ` (${more} more ${more === 1 ? "reason" : "reasons"} under Physical data, Overview.)` : ""}`;
}
