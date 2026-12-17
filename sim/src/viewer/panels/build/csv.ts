// Build-sheet export (docs/plans/viewer.md 4.13). Pure: no DOM, tested in Node.
import type { BuildSheet, DcmTable, DesignParams, LimitCheck } from "../../../contracts";

const FIXED = ["part_id", "kind", "description", "quantity"] as const;

/** RFC 4180 field: quoted when it holds a comma, a quote or a line break; quotes doubled. */
export function csvField(v: string | number | undefined): string {
  if (v === undefined) return "";
  const s = typeof v === "number" ? String(v) : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Union of all prop keys over the rows, in alphabetical (code unit) order. */
export function propColumns(sheet: BuildSheet): string[] {
  const keys = new Set<string>();
  for (const r of sheet.rows) for (const k of Object.keys(r.props)) keys.add(k);
  return [...keys].sort();
}

/**
 * Header `part_id,kind,description,quantity` followed by the prop columns; one line per row;
 * numbers with String(n); a row without a prop leaves its field empty; every line ends with \r\n.
 */
export function buildSheetCsv(sheet: BuildSheet): string {
  const cols = propColumns(sheet);
  const lines = [[...FIXED, ...cols].map(csvField).join(",")];
  for (const r of sheet.rows) {
    const fields = [r.partId, r.kind, r.description, r.quantity, ...cols.map((k) => r.props[k])];
    lines.push(fields.map(csvField).join(","));
  }
  return lines.map((l) => `${l}\r\n`).join("");
}

export const BUILD_NOTE = "Sized for the machine's own lag delay model. Not comparable with SPM gains.";

export interface BuildSheetFile {
  format: "stick-sim/build-sheet";
  version: 1;
  design: DesignParams;
  table: DcmTable;
  buildSheet: BuildSheet;
  checks: LimitCheck[];
  note: string;
}

/** JSON replacer: Infinity (an ideal follower bandwidth) is written as the string "Infinity", as the session file does. */
function replacer(_k: string, v: unknown): unknown {
  if (typeof v === "number" && !Number.isFinite(v)) return String(v);
  return v;
}

export function buildSheetFile(design: DesignParams, table: DcmTable, buildSheet: BuildSheet, checks: readonly LimitCheck[]): BuildSheetFile {
  return { format: "stick-sim/build-sheet", version: 1, design, table, buildSheet, checks: [...checks], note: BUILD_NOTE };
}

export function buildSheetJson(design: DesignParams, table: DcmTable, buildSheet: BuildSheet, checks: readonly LimitCheck[]): string {
  return JSON.stringify(buildSheetFile(design, table, buildSheet, checks), replacer, 2);
}

/** "16 masses, 68 sticks, 16 dampers, 36 followers, 16 sensors, 4 drivers". */
export function totalsText(t: BuildSheet["totals"]): string {
  return [
    [t.masses, "mass", "masses"],
    [t.sticks, "stick", "sticks"],
    [t.dampers, "damper", "dampers"],
    [t.followers, "follower", "followers"],
    [t.sensors, "sensor", "sensors"],
    [t.drivers, "driver", "drivers"],
  ]
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    .join(", ");
}

/** Props of a row as "key value" pairs for the on-screen table, in the CSV's column order. */
export function propsText(props: Record<string, number | string>): string {
  return Object.keys(props)
    .sort()
    .map((k) => `${k} ${typeof props[k] === "number" ? String(props[k]) : props[k]}`)
    .join(", ");
}
