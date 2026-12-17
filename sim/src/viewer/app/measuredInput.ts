// Which design a rig measurement belongs to (docs/FINAL_REVIEW.md, section 4, item 3). A measurement is tagged with
// the table, design and rig settings it was started with; once any of them changes, the measurement is stale: the
// spectra panel then draws it grey and dashed and labels it as belonging to an earlier design. Pure: tested in Node.
import { stableKey } from "../worker/numeric";
import type { LabInput } from "../worker/protocol";

const tags = new WeakMap<object, string>();

/** A key of everything a rig measurement depends on. */
export function labInputKey(input: LabInput): string {
  return stableKey({ table: input.table, design: input.design, rig: input.rig });
}

/** Remembers the input a measurement was started with; returns the measurement. */
export function tagMeasured<T extends object>(measured: T, input: LabInput): T {
  tags.set(measured, labInputKey(input));
  return measured;
}

/** true when the measurement was made for other table, design or rig settings than `current`; false if untagged. */
export function measuredIsStale(measured: object, current: LabInput): boolean {
  const k = tags.get(measured);
  return k !== undefined && k !== labInputKey(current);
}

/** Plot label and status line of a stale measurement. */
export const STALE_LABEL = "Rig measurement (stale: earlier design)";
export const STALE_NOTE =
  "This measurement belongs to an earlier design, table or rig setting, so it is drawn grey and dashed. Press \"Measure on the rig\" to measure the current design.";
