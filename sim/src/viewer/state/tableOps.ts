// Pure operations on DCM tables (docs/plans/viewer.md 3.1 and 4.12). None of them mutates its argument.
import type { DcmTable, DelayModel } from "../../contracts";
import type { GainPreset } from "./types";
import { gaussian } from "./random";

export interface Cell {
  cls: 0 | 1 | 2 | 3;
  target: number;
  source: number;
}

const CLASSES = [0, 1, 2, 3] as const;
const DELAY_MODELS: readonly DelayModel[] = ["none", "lag", "pure", "spm"];

/** The planted difference of the paper: +0.338 on A{2}, from region 4 to region 3. */
export const PLANTED_CELL: Cell = { cls: 1, target: 2, source: 3 };
export const PLANTED_VALUE = 0.338;

function copyMatrix<T>(m: readonly (readonly T[])[]): T[][] {
  return m.map((row) => row.slice());
}

/** Deep copy of a table (plain data only). */
export function cloneTable(t: DcmTable): DcmTable {
  return {
    regions: t.regions.slice(),
    mask: { forward: copyMatrix(t.mask.forward), backward: copyMatrix(t.mask.backward) },
    A: [copyMatrix(t.A[0]), copyMatrix(t.A[1]), copyMatrix(t.A[2]), copyMatrix(t.A[3])],
    G: copyMatrix(t.G),
    T: t.T.slice(),
    S: t.S,
    D: copyMatrix(t.D),
    a: t.a.map((r) => [r[0], r[1]] as [number, number]),
    b: [t.b[0], t.b[1]],
    c: t.c.map((r) => [r[0], r[1]] as [number, number]),
    J: copyMatrix(t.J),
    L: copyMatrix(t.L),
    delayModel: t.delayModel,
  };
}

export function maskFor(table: DcmTable, cls: 0 | 1 | 2 | 3): boolean[][] {
  return cls < 2 ? table.mask.forward : table.mask.backward;
}

/** Masked-in, off-diagonal cells; order class, target, source. */
export function knobCells(table: DcmTable): Cell[] {
  const n = table.regions.length;
  const out: Cell[] = [];
  for (const cls of CLASSES) {
    const m = maskFor(table, cls);
    for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) if (t !== s && m[t]?.[s]) out.push({ cls, target: t, source: s });
  }
  return out;
}

/** "A2[3<-4]" -> { cls: 1, target: 2, source: 3 }; null for anything else. */
export function parseKnobId(id: string): Cell | null {
  const m = /^A([1-4])\[(\d+)<-(\d+)\]$/.exec(id);
  if (!m) return null;
  const t = Number(m[2]) - 1;
  const s = Number(m[3]) - 1;
  if (t < 0 || s < 0) return null;
  return { cls: (Number(m[1]) - 1) as 0 | 1 | 2 | 3, target: t, source: s };
}

export function knobId(cell: Cell): string {
  return `A${cell.cls + 1}[${cell.target + 1}<-${cell.source + 1}]`;
}

export function setGain(table: DcmTable, cell: Cell, value: number): DcmTable {
  const A = [table.A[0], table.A[1], table.A[2], table.A[3]] as [number[][], number[][], number[][], number[][]];
  A[cell.cls] = copyMatrix(table.A[cell.cls]);
  A[cell.cls][cell.target][cell.source] = value;
  return { ...table, A };
}

/**
 * Switch one extrinsic link on or off. Switching on sets the two classes' gains at that cell to 0;
 * switching off leaves the values. Diagonal cells cannot be toggled (throws).
 */
export function toggleMask(table: DcmTable, dir: "forward" | "backward", target: number, source: number, on: boolean): DcmTable {
  if (target === source) throw new RangeError("A region has no extrinsic link to itself.");
  const n = table.regions.length;
  if (target < 0 || source < 0 || target >= n || source >= n) throw new RangeError(`No region pair ${target + 1}<-${source + 1}.`);
  const forward = copyMatrix(table.mask.forward);
  const backward = copyMatrix(table.mask.backward);
  (dir === "forward" ? forward : backward)[target][source] = on;
  let out: DcmTable = { ...table, mask: { forward, backward } };
  if (on) {
    const classes = dir === "forward" ? ([0, 1] as const) : ([2, 3] as const);
    for (const cls of classes) out = setGain(out, { cls, target, source }, 0);
  }
  return out;
}

export function plantedAvailable(table: DcmTable): boolean {
  return table.regions.length >= 4 && Boolean(table.mask.forward[2]?.[3]);
}

export function applyGainPreset(table: DcmTable, preset: GainPreset, seed = 1): DcmTable {
  const cells = knobCells(table);
  const A = [copyMatrix(table.A[0]), copyMatrix(table.A[1]), copyMatrix(table.A[2]), copyMatrix(table.A[3])] as [
    number[][],
    number[][],
    number[][],
    number[][],
  ];
  for (const c of cells) A[c.cls][c.target][c.source] = 0;
  if (preset === "planted" && plantedAvailable(table)) A[PLANTED_CELL.cls][PLANTED_CELL.target][PLANTED_CELL.source] = PLANTED_VALUE;
  if (preset === "random") {
    const g = gaussian(seed);
    for (const c of cells) A[c.cls][c.target][c.source] = Math.min(1, Math.max(-1, 0.25 * g()));
  }
  return { ...table, A };
}

export function scaleLeadField(baseL: number[][], s: number): number[][] {
  return baseL.map((row) => row.map((v) => v * s));
}

/** The delay model the machine runs: none -> none, everything else -> lag. */
export function machineDelayModel(d: DelayModel): "none" | "lag" {
  return d === "none" ? "none" : "lag";
}

// ---------------------------------------------------------------------------------------------
// Validation and files

function isNum(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

function checkMatrix(errors: string[], name: string, x: unknown, rows: number, cols: number, kind: "number" | "boolean" = "number"): void {
  if (!Array.isArray(x)) {
    errors.push(`${name} must be a ${rows} x ${cols} array.`);
    return;
  }
  if (x.length !== rows) {
    errors.push(`${name} must have ${rows} rows (it has ${x.length}).`);
    return;
  }
  for (let i = 0; i < rows; i++) {
    const row: unknown = x[i];
    if (!Array.isArray(row) || row.length !== cols) {
      errors.push(`${name} row ${i + 1} must have ${cols} entries.`);
      return;
    }
    for (const v of row) {
      if (kind === "number" ? !isNum(v) : typeof v !== "boolean") {
        errors.push(`${name} must hold only ${kind === "number" ? "finite numbers" : "true or false"}.`);
        return;
      }
    }
  }
}

function checkVector(errors: string[], name: string, x: unknown, len: number): void {
  if (!Array.isArray(x) || x.length !== len || !x.every(isNum)) errors.push(`${name} must be ${len} finite numbers.`);
}

/** Dimension and value checks of section 4.12; each failure adds one readable message. */
export function validateTable(x: unknown): { ok: true; table: DcmTable } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (x === null || typeof x !== "object") return { ok: false, errors: ["The file holds no table object."] };
  const t = x as Record<string, unknown>;
  const regions = t.regions;
  if (!Array.isArray(regions) || !regions.every((r) => typeof r === "string")) {
    return { ok: false, errors: ["regions must be a list of region names."] };
  }
  const n = regions.length;
  if (n < 2 || n > 8) errors.push(`regions must name 2 to 8 regions (it names ${n}).`);
  const mask = t.mask as Record<string, unknown> | undefined;
  if (!mask || typeof mask !== "object") errors.push("mask must hold forward and backward link patterns.");
  else {
    checkMatrix(errors, "mask.forward", mask.forward, n, n, "boolean");
    checkMatrix(errors, "mask.backward", mask.backward, n, n, "boolean");
  }
  if (!Array.isArray(t.A) || t.A.length !== 4) errors.push("A must hold 4 gain matrices.");
  else for (let k = 0; k < 4; k++) checkMatrix(errors, `A[${k}]`, t.A[k], n, n);
  checkMatrix(errors, "G", t.G, n, 4);
  checkVector(errors, "T", t.T, 4);
  if (!isNum(t.S)) errors.push("S must be a finite number.");
  checkMatrix(errors, "D", t.D, n, n);
  checkMatrix(errors, "a", t.a, n, 2);
  checkVector(errors, "b", t.b, 2);
  const L = t.L;
  const M = Array.isArray(L) ? L.length : 0;
  if (M < 1) errors.push("L must have at least one row (one output mode).");
  else checkMatrix(errors, "L", L, M, n);
  if (M >= 1) checkMatrix(errors, "c", t.c, M, 2);
  checkMatrix(errors, "J", t.J, n, 8);
  if (!DELAY_MODELS.includes(t.delayModel as DelayModel)) errors.push(`delayModel must be one of ${DELAY_MODELS.join(", ")}.`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, table: cloneTable(x as DcmTable) };
}

export function exportTable(table: DcmTable): string {
  return JSON.stringify({ format: "stick-sim/dcm-table", version: 1, table }, null, 2);
}

export function importTable(text: string): { ok: true; table: DcmTable } | { ok: false; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`The file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (parsed === null || typeof parsed !== "object") return { ok: false, errors: ["The file holds no table object."] };
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.format === "string") {
    if (obj.format !== "stick-sim/dcm-table") return { ok: false, errors: [`Unknown file format "${obj.format}".`] };
    if (obj.version !== 1) return { ok: false, errors: [`Unsupported table file version ${String(obj.version)}.`] };
    return validateTable(obj.table);
  }
  return validateTable(obj);
}
