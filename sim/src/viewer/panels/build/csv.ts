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

/**
 * Shop units for the build sheet's prop keys. The machine reports props in SI under plain names (diameter in m,
 * mass in kg, ...; src/machine/mapping/design/parts.ts). For the shop each column carries its unit in its name and
 * the values are converted: lengths in mm, masses in g, times in ms, angles in degrees. Keys without a unit are
 * plain ratios or text (PLAIN_COLUMNS). A key that is neither (for example the mock's, which already end in a unit)
 * is passed through unchanged.
 */
export const SHOP_UNITS: Readonly<Record<string, { name: string; factor?: number; codes?: Readonly<Record<number, string>> }>> = {
  angle: { name: "angle_deg", factor: 180 / Math.PI },
  bandwidthHz: { name: "bandwidth_Hz" },
  bodyMass: { name: "bodyMass_g", factor: 1e3 },
  class: { name: "class", codes: { 0: "suspension", 1: "intrinsic", 2: "extrinsic" } },
  conductorMassFraction: { name: "conductorMassFraction_pct", factor: 100 },
  coupling: { name: "coupling_N_per_m" },
  damping: { name: "damping_Ns_per_m" },
  dampingRatio: { name: "dampingRatio" },
  diameter: { name: "diameter_mm", factor: 1e3 },
  extraLag: { name: "extraLag_ms", factor: 1e3 },
  firstResonanceHz: { name: "firstResonance_Hz" },
  forcePerUnit: { name: "forcePerUnit_N" },
  gain: { name: "gain" },
  lag: { name: "lag_ms", factor: 1e3 },
  length: { name: "length_mm", factor: 1e3 },
  lumpedMass: { name: "lumpedMass_g", factor: 1e3 },
  mass: { name: "mass_g", factor: 1e3 },
  naturalFreqHz: { name: "naturalFreq_Hz" },
  radius: { name: "radius_mm", factor: 1e3 },
  ratio: { name: "ratio" },
  scale: { name: "sensorScale_V_per_m" },
  sizeX: { name: "sizeX_mm", factor: 1e3 },
  sizeY: { name: "sizeY_mm", factor: 1e3 },
  sizeZ: { name: "sizeZ_mm", factor: 1e3 },
  stiffness: { name: "stiffness_N_per_m" },
  stiffnessTotal: { name: "stiffnessTotal_N_per_m" },
  vaneMass: { name: "vaneMass_g", factor: 1e3 },
};

/** Columns that are plain ratios, codes or text, so they carry no unit. */
export const PLAIN_COLUMNS: readonly string[] = ["class", "dampingRatio", "function", "gain", "material", "ratio"];

/** The caption above the on-screen table; true for every column shopSheet writes. */
export const SHEET_CAPTION =
  "Parts grouped by kind and size. Each column with a unit carries it in its name (diameter_mm, mass_g, stiffness_N_per_m, lag_ms, ...); gain, ratio, dampingRatio, class, material and function are plain numbers or text.";

/** Rounds away float noise of the unit conversion (0.28 * 1000 = 280.00000000000006). */
function clean(v: number): number {
  return Number.isFinite(v) ? Number(v.toPrecision(12)) : v;
}

/** The build sheet in shop units: renamed columns with their unit, converted values (SHOP_UNITS). */
export function shopSheet(sheet: BuildSheet): BuildSheet {
  return {
    totals: sheet.totals,
    rows: sheet.rows.map((r) => {
      const props: Record<string, number | string> = {};
      for (const [k, v] of Object.entries(r.props)) {
        const u = SHOP_UNITS[k];
        if (!u) props[k] = v;
        else if (typeof v !== "number") props[u.name] = v;
        else if (u.codes) props[u.name] = u.codes[v] ?? v;
        else props[u.name] = clean(v * (u.factor ?? 1));
      }
      return { ...r, props };
    }),
  };
}

/** The CSV for download: shop units, the unit in each column name. buildSheetCsv(shopSheet(sheet)). */
export function buildSheetShopCsv(sheet: BuildSheet): string {
  return buildSheetCsv(shopSheet(sheet));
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
