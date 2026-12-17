// Locked acceptance tests, unit "target": the SPM .mat loader.
// Plan docs/plans/target.md section 6: X-mat-synthetic, X-mat-narrowed, X-mat-errors
// (formats in sections 4.15, 4.16 and fixtures in 4.18).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import { MAT_DIR, allFinite, mulberry32, readJson, thrown } from "./helpers";
import type { CodedError, TensorJson } from "./helpers";

function bytesOf(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(MAT_DIR, name)));
}

/**
 * Compare `actual` against `expected` recursively: numbers to `tol` absolute, everything else
 * exactly. Only the keys present in `expected` are compared. Typed arrays count as arrays.
 * Returns a list of mismatches (empty when equal).
 */
function diff(actual: unknown, expected: unknown, tol: number, path = "$", out: string[] = []): string[] {
  if (out.length > 20) return out;
  if (typeof expected === "number") {
    if (typeof actual !== "number" || !(Math.abs(actual - expected) <= tol || actual === expected)) {
      out.push(`${path}: ${String(actual)} vs ${expected}`);
    }
    return out;
  }
  if (Array.isArray(expected)) {
    const a = ArrayBuffer.isView(actual) ? Array.from(actual as unknown as ArrayLike<number>) : actual;
    if (!Array.isArray(a)) {
      out.push(`${path}: not an array`);
      return out;
    }
    if (a.length !== expected.length) {
      out.push(`${path}: length ${a.length} vs ${expected.length}`);
      return out;
    }
    expected.forEach((e, i) => diff(a[i], e, tol, `${path}[${i}]`, out));
    return out;
  }
  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object") {
      out.push(`${path}: missing`);
      return out;
    }
    for (const [k, e] of Object.entries(expected)) diff((actual as Record<string, unknown>)[k], e, tol, `${path}.${k}`, out);
    return out;
  }
  if (actual !== expected) out.push(`${path}: ${String(actual)} vs ${String(expected)}`);
  return out;
}

/** An expected CSD in the fixture: { freqs, data: tensor } or a bare tensor. */
type CsdJson = TensorJson | { freqs?: number[]; data: TensorJson };

interface SyntheticExpected {
  table: Record<string, unknown>;
  extras: { d: number[][]; f: [number, number]; gridHz: number[]; source?: string; spatial?: string };
  observed: CsdJson;
  fitted: CsdJson;
  freeEnergy: number;
}

function checkCsd(label: string, actual: { freqs: Float64Array; data: { shape: readonly number[]; re: Float64Array; im: Float64Array } } | undefined, expected: CsdJson): void {
  expect(actual, `${label} present`).toBeDefined();
  const a = actual!;
  const data = "data" in expected ? expected.data : expected;
  expect([...a.data.shape], `${label} shape`).toEqual([42, 4, 4]);
  expect([...a.data.shape], `${label} shape`).toEqual(data.shape);
  expect(diff(a.data.re, data.re, 1e-12), `${label} re`).toEqual([]);
  expect(diff(a.data.im, data.im ?? new Array<number>(data.re.length).fill(0), 1e-12), `${label} im`).toEqual([]);
  if ("data" in expected && expected.freqs) expect(diff(a.freqs, expected.freqs, 1e-12), `${label} freqs`).toEqual([]);
}

function expectMatError(fn: () => unknown, codes: readonly string[]): CodedError {
  const e = thrown(fn) as CodedError | undefined;
  expect(e, `expected MatError ${codes.join(" or ")}`).toBeDefined();
  expect(e!.name).toBe("MatError");
  expect(codes).toContain(e!.code);
  return e!;
}

// ------------------------------------------------------------------ narrowed.expected.json
// One entry per variable: dims, class (MatValue.cls of a numeric array, or "char"), logical,
// values in MatValue order (column-major; a nested 2-D array is read as [row][col]), and the
// imaginary part when complex. Accepted key spellings: values | re | real, imag | im, class | cls,
// and for char: rows | value | text. The file may wrap the entries in { "variables": { ... } }.
interface NarrowedEntry {
  dims: number[];
  class?: string;
  cls?: string;
  logical?: boolean;
  values?: unknown;
  re?: unknown;
  real?: unknown;
  imag?: unknown;
  im?: unknown;
  rows?: string[];
  value?: string;
  text?: string;
}

function flatColumnMajor(v: unknown, dims: number[]): number[] {
  if (!Array.isArray(v)) throw new Error("expected values must be an array");
  if (v.length > 0 && Array.isArray(v[0])) {
    const rows = v as number[][];
    const out: number[] = [];
    for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) out.push(rows[i][j]);
    return out;
  }
  return v as number[];
}

type MatVal = ReturnType<typeof target.extras.readMat>[string];

describe("target .mat loader", () => {
  it("X-mat-synthetic: v6 and v7 files load to the expected table, extras, spectra and free energy", () => {
    const expected = readJson<SyntheticExpected>(join(MAT_DIR, "synthetic_dcm.expected.json"));
    const fits = ["synthetic_dcm_v6.mat", "synthetic_dcm_v7.mat"].map((name) => {
      const fit = target.loadSpmMat(bytesOf(name));
      expect(fit.table.delayModel, name).toBe("spm");
      expect(diff(fit.table, expected.table, 1e-12), `${name} table`).toEqual([]);
      expect(diff(fit.extras.d, expected.extras.d, 1e-12), `${name} extras.d`).toEqual([]);
      expect(diff(fit.extras.f, expected.extras.f, 1e-12), `${name} extras.f`).toEqual([]);
      expect(diff(fit.extras.gridHz, expected.extras.gridHz, 1e-12), `${name} extras.gridHz`).toEqual([]);
      if (expected.extras.source !== undefined) expect(fit.extras.source, name).toBe(expected.extras.source);
      if (expected.extras.spatial !== undefined) expect(fit.extras.spatial, name).toBe(expected.extras.spatial);
      expect(fit.freeEnergy, `${name} freeEnergy`).toBeTypeOf("number");
      expect(Math.abs((fit.freeEnergy as number) - expected.freeEnergy), `${name} freeEnergy`).toBeLessThanOrEqual(1e-12);
      checkCsd(`${name} observed`, fit.observed, expected.observed);
      checkCsd(`${name} fitted`, fit.fitted, expected.fitted);
      return fit;
    });
    expect(fits[1], "v6 and v7 files give identical results").toEqual(fits[0]);

    const pred = target.extras.spmPredict(fits[0]);
    expect([...pred.data.shape]).toEqual([42, 4, 4]);
    expect(allFinite(pred.data)).toBe(true);
  });

  it("X-mat-narrowed: narrowed numeric types, small element, complex, char, logical read exactly", () => {
    const raw = readJson<Record<string, unknown>>(join(MAT_DIR, "narrowed.expected.json"));
    const expected = (raw.variables && typeof raw.variables === "object" ? raw.variables : raw) as Record<string, NarrowedEntry>;
    const vars = target.extras.readMat(bytesOf("narrowed.mat"));
    expect(Object.keys(vars).sort()).toEqual(Object.keys(expected).sort());
    expect(Object.keys(vars).sort()).toEqual(["s", "t", "x", "y", "z"]);
    for (const [name, e] of Object.entries(expected)) {
      const v: MatVal = vars[name];
      expect(v, name).toBeDefined();
      const cls = e.class ?? e.cls;
      expect([...(v as { dims: readonly number[] }).dims], `${name} dims`).toEqual(e.dims);
      if (cls === "char") {
        expect(v.kind, `${name} kind`).toBe("char");
        const rows = e.rows ?? [e.value ?? e.text ?? (typeof e.values === "string" ? e.values : "")];
        if (v.kind === "char") expect([...v.rows], `${name} rows`).toEqual(rows);
        continue;
      }
      expect(v.kind, `${name} kind`).toBe("numeric");
      if (v.kind !== "numeric") continue;
      expect(v.cls, `${name} class`).toBe(cls);
      expect(v.logical, `${name} logical`).toBe(e.logical ?? false);
      const re = flatColumnMajor(e.values ?? e.re ?? e.real, e.dims);
      expect(Array.from(v.re), `${name} values`).toEqual(re);
      const imE = e.imag ?? e.im;
      if (imE !== undefined) {
        expect(v.im, `${name} imaginary part`).toBeDefined();
        expect(Array.from(v.im!), `${name} imaginary part`).toEqual(flatColumnMajor(imE, e.dims));
      } else {
        expect(v.im, `${name} has no imaginary part`).toBeUndefined();
      }
    }
  });

  it("X-mat-errors: v7.3, random bytes, truncated file, big-endian give clear MatError codes", () => {
    const e73 = expectMatError(() => target.loadSpmMat(bytesOf("v73_header.bin")), ["mat-v73"]);
    expect(String(e73.message)).toMatch(/7\.3/);
    expect(String(e73.message)).toMatch(/-v7/);

    const rnd = mulberry32(20261217);
    const junk = new Uint8Array(200);
    for (let i = 0; i < junk.length; i++) junk[i] = Math.floor(rnd() * 256);
    expectMatError(() => target.loadSpmMat(junk), ["mat-not-v5", "mat-v4"]);

    const v6 = bytesOf("synthetic_dcm_v6.mat");
    expect(v6.length).toBeGreaterThan(300);
    expectMatError(() => target.loadSpmMat(v6.slice(0, 300)), ["mat-corrupt"]);

    const be = v6.slice();
    be[126] = "M".charCodeAt(0);
    be[127] = "I".charCodeAt(0);
    expectMatError(() => target.loadSpmMat(be), ["mat-big-endian"]);
  });
});
