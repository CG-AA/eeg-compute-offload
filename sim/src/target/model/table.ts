// DCM tables: defaults, validation, copies, lead field (plan 4.11, D5).
import type { DcmTable, DelayModel } from "../../contracts";
import { DEFAULT_LEADFIELD_SCALE, MASKED_LOG_GAIN, PAPER_REGIONS } from "./constants";
import { TargetError } from "./errors";
import { maskPreset } from "./presets";
import type { MaskPreset } from "./types";

const DELAY_MODELS: readonly DelayModel[] = ["none", "lag", "pure", "spm"];

function zeros(r: number, c: number): number[][] {
  return Array.from({ length: r }, () => new Array<number>(c).fill(0));
}

/**
 * SPM prior table for N regions (spm_cmc_priors.m:80, :121-124; spm_ssr_priors.m:47-49; spm_L_priors.m:112),
 * with the lead field L = 10 I (plan D5). regions 2..8 (RangeError otherwise), preset "H1", delay model "lag" by default.
 * Every call returns fresh arrays.
 */
export function defaultTable(opts?: { regions?: number; preset?: MaskPreset; delayModel?: DelayModel }): DcmTable {
  const n = opts?.regions ?? 4;
  const preset = opts?.preset ?? "H1";
  const delayModel = opts?.delayModel ?? "lag";
  if (!Number.isInteger(n) || n < 2 || n > 8) throw new RangeError(`defaultTable: regions must be an integer 2..8, got ${n}`);
  if (!DELAY_MODELS.includes(delayModel)) throw new RangeError(`defaultTable: unknown delay model ${String(delayModel)}`);
  const mask = maskPreset(n, preset);
  const A = [0, 1, 2, 3].map((c) => {
    const m = c < 2 ? mask.forward : mask.backward;
    return m.map((row) => row.map((on) => (on ? 0 : MASKED_LOG_GAIN)));
  }) as [number[][], number[][], number[][], number[][]];
  return {
    regions: n === 4 && preset === "H1" ? [...PAPER_REGIONS] : Array.from({ length: n }, (_, i) => `R${i + 1}`),
    mask,
    A,
    G: zeros(n, 4),
    T: [0, 0, 0, 0],
    S: 0,
    D: zeros(n, n),
    a: Array.from({ length: n }, () => [0, 0] as [number, number]),
    b: [0, 0],
    c: Array.from({ length: n }, () => [0, 0] as [number, number]),
    J: Array.from({ length: n }, () => [0, 0, 1, 0, 0, 0, 0, 0]),
    L: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? DEFAULT_LEADFIELD_SCALE : 0))),
    delayModel,
  };
}

// ------------------------------------------------------------------ validation

function bad(field: string, why: string): never {
  throw new TargetError("bad-table", `DcmTable.${field}: ${why}`);
}

function checkNumber(field: string, x: unknown): void {
  if (typeof x !== "number" || !Number.isFinite(x)) bad(field, `must be a finite number, got ${String(x)}`);
}

function checkVector(field: string, x: unknown, len: number): void {
  if (!Array.isArray(x)) bad(field, "must be an array");
  if (x.length !== len) bad(field, `must have ${len} entries, got ${x.length}`);
  for (let i = 0; i < len; i++) checkNumber(`${field}[${i}]`, x[i]);
}

function checkMatrix(field: string, x: unknown, rows: number, cols: number): void {
  if (!Array.isArray(x)) bad(field, "must be an array of rows");
  if (x.length !== rows) bad(field, `must have ${rows} rows, got ${x.length}`);
  for (let i = 0; i < rows; i++) checkVector(`${field}[${i}]`, x[i], cols);
}

function checkMask(field: string, x: unknown, n: number): void {
  if (!Array.isArray(x)) bad(field, "must be an array of rows");
  if (x.length !== n) bad(field, `must have ${n} rows, got ${x.length}`);
  for (let i = 0; i < n; i++) {
    const row: unknown = x[i];
    if (!Array.isArray(row) || row.length !== n) bad(`${field}[${i}]`, `must be an array of ${n} booleans`);
    for (let j = 0; j < n; j++) if (typeof row[j] !== "boolean") bad(`${field}[${i}][${j}]`, "must be a boolean");
    if (row[i] !== false) bad(`${field}[${i}][${i}]`, "the diagonal must be false");
  }
}

/** Throws TargetError("bad-table") naming the first malformed field. The maths works for any N >= 1. */
export function validateTable(table: DcmTable): void {
  const t = table as unknown as Record<string, unknown>;
  if (t === null || typeof t !== "object" || Array.isArray(t)) bad("(table)", "must be an object");
  const regions = t.regions;
  if (!Array.isArray(regions) || regions.length < 1) bad("regions", "must be a non-empty array of names");
  for (let i = 0; i < regions.length; i++) if (typeof regions[i] !== "string") bad(`regions[${i}]`, "must be a string");
  const n = regions.length;
  const mask = t.mask as Record<string, unknown> | null | undefined;
  if (mask === null || typeof mask !== "object") bad("mask", "must be an object { forward, backward }");
  checkMask("mask.forward", mask.forward, n);
  checkMask("mask.backward", mask.backward, n);
  if (!Array.isArray(t.A) || t.A.length !== 4) bad("A", "must hold 4 matrices");
  for (let c = 0; c < 4; c++) checkMatrix(`A[${c}]`, t.A[c], n, n);
  checkMatrix("G", t.G, n, 4);
  checkVector("T", t.T, 4);
  checkNumber("S", t.S);
  checkMatrix("D", t.D, n, n);
  checkMatrix("a", t.a, n, 2);
  checkVector("b", t.b, 2);
  if (!Array.isArray(t.L) || t.L.length < 1) bad("L", "must have at least one row (mode)");
  const m = t.L.length;
  checkMatrix("L", t.L, m, n);
  checkMatrix("c", t.c, m, 2);
  checkMatrix("J", t.J, n, 8);
  if (!DELAY_MODELS.includes(t.delayModel as DelayModel)) bad("delayModel", `must be one of ${DELAY_MODELS.join(", ")}, got ${String(t.delayModel)}`);
}

// ------------------------------------------------------------------ copies

const rows = <T>(m: readonly (readonly T[])[]): T[][] => m.map((r) => [...r]);
const pairs = (m: readonly (readonly number[])[]): [number, number][] => m.map((r) => [r[0], r[1]]);

/** Deep copy. */
export function cloneTable(table: DcmTable): DcmTable {
  return {
    regions: [...table.regions],
    mask: { forward: rows(table.mask.forward), backward: rows(table.mask.backward) },
    A: [rows(table.A[0]), rows(table.A[1]), rows(table.A[2]), rows(table.A[3])],
    G: rows(table.G),
    T: [...table.T],
    S: table.S,
    D: rows(table.D),
    a: pairs(table.a),
    b: [table.b[0], table.b[1]],
    c: pairs(table.c),
    J: rows(table.J),
    L: rows(table.L),
    delayModel: table.delayModel,
  };
}

/** Validate and deep copy; for JSON import. */
export function parseTable(json: unknown): DcmTable {
  validateTable(json as DcmTable);
  return cloneTable(json as DcmTable);
}

export function withDelayModel(table: DcmTable, delayModel: DelayModel): DcmTable {
  if (!DELAY_MODELS.includes(delayModel)) throw new TargetError("bad-table", `DcmTable.delayModel: unknown delay model ${String(delayModel)}`);
  return { ...cloneTable(table), delayModel };
}

// ------------------------------------------------------------------ lead field

/**
 * Deterministic M x N lead field with orthonormal, zero-mean columns (DCT-II columns 1..N) times `scale`:
 * L[m][r] = scale * sqrt(2/M) * cos(pi (2m + 1)(r + 1) / (2M)). Requires M > N (plan D5, 4.11).
 */
export function syntheticLeadfield(modes: number, regions: number, scale: number = DEFAULT_LEADFIELD_SCALE): number[][] {
  if (!Number.isInteger(regions) || regions < 1) throw new RangeError(`syntheticLeadfield: regions must be an integer >= 1, got ${regions}`);
  if (!Number.isInteger(modes) || modes <= regions) throw new RangeError(`syntheticLeadfield: modes must be an integer > regions (${regions}), got ${modes}`);
  if (!Number.isFinite(scale)) throw new RangeError(`syntheticLeadfield: scale must be finite, got ${scale}`);
  const M = modes;
  const k = scale * Math.sqrt(2 / M);
  return Array.from({ length: M }, (_, m) => Array.from({ length: regions }, (_, r) => k * Math.cos((Math.PI * (2 * m + 1) * (r + 1)) / (2 * M))));
}

/** Installs the lead field L [mode][region]; c gets L.length rows, each a copy of c[0]. */
export function withLeadfield(table: DcmTable, L: number[][]): DcmTable {
  const n = table.regions.length;
  if (!Array.isArray(L) || L.length < 1) bad("L", "must have at least one row (mode)");
  checkMatrix("L", L, L.length, n);
  const t = cloneTable(table);
  const c0 = table.c[0];
  return { ...t, L: rows(L), c: L.map(() => [c0[0], c0[1]] as [number, number]) };
}
