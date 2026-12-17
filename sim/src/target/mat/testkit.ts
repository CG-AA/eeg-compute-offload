// A minimal MAT v5 writer, for the unit tests of this package only (not used by the loader).
// It writes byte layouts by hand so the tests can build every case of plan section 4.15.
import { zlibSync } from "fflate";
import type { MatValue } from "./types";

export const MI = {
  INT8: 1, UINT8: 2, INT16: 3, UINT16: 4, INT32: 5, UINT32: 6, SINGLE: 7, DOUBLE: 9,
  INT64: 12, UINT64: 13, MATRIX: 14, COMPRESSED: 15, UTF8: 16, UTF16: 17, UTF32: 18,
} as const;

export const MX = {
  CELL: 1, STRUCT: 2, OBJECT: 3, CHAR: 4, SPARSE: 5, DOUBLE: 6, SINGLE: 7, INT8: 8, UINT8: 9,
  INT16: 10, UINT16: 11, INT32: 12, UINT32: 13, INT64: 14, UINT64: 15, FUNCTION: 16, OPAQUE: 17,
} as const;

const CLASS_OF: Record<string, number> = {
  double: MX.DOUBLE, single: MX.SINGLE, int8: MX.INT8, uint8: MX.UINT8, int16: MX.INT16, uint16: MX.UINT16,
  int32: MX.INT32, uint32: MX.UINT32, int64: MX.INT64, uint64: MX.UINT64,
};

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Values encoded as data of the given type (little-endian). */
export function typed(type: number, values: readonly number[]): Uint8Array {
  const size: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 4, 9: 8, 12: 8, 13: 8, 16: 1, 17: 2, 18: 4 };
  const out = new Uint8Array(values.length * size[type]);
  const v = new DataView(out.buffer);
  values.forEach((x, k) => {
    switch (type) {
      case MI.INT8: v.setInt8(k, x); break;
      case MI.UINT8: case MI.UTF8: v.setUint8(k, x); break;
      case MI.INT16: v.setInt16(2 * k, x, true); break;
      case MI.UINT16: case MI.UTF16: v.setUint16(2 * k, x, true); break;
      case MI.INT32: v.setInt32(4 * k, x, true); break;
      case MI.UINT32: case MI.UTF32: v.setUint32(4 * k, x, true); break;
      case MI.SINGLE: v.setFloat32(4 * k, x, true); break;
      case MI.DOUBLE: v.setFloat64(8 * k, x, true); break;
      case MI.INT64: v.setBigInt64(8 * k, BigInt(x), true); break;
      case MI.UINT64: v.setBigUint64(8 * k, BigInt(x), true); break;
      default: throw new Error(`typed: type ${type}`);
    }
  });
  return out;
}

/** A data element: 8-byte tag, data, zero padding to a multiple of 8 (none for compressed). */
export function element(type: number, data: Uint8Array): Uint8Array {
  const pad = type === MI.COMPRESSED ? 0 : (8 - (data.length % 8)) % 8;
  const out = new Uint8Array(8 + data.length + pad);
  const v = new DataView(out.buffer);
  v.setUint32(0, type, true);
  v.setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** A small data element (at most 4 bytes of data, packed into the tag word). */
export function smallElement(type: number, data: Uint8Array): Uint8Array {
  if (data.length > 4) throw new Error("smallElement: more than 4 bytes");
  const out = new Uint8Array(8);
  new DataView(out.buffer).setUint32(0, (data.length << 16) | type, true);
  out.set(data, 4);
  return out;
}

export function ascii(s: string): Uint8Array {
  return Uint8Array.from(s, (ch) => ch.charCodeAt(0));
}

/** An miMATRIX element from its parts. `body` follows the flags, dims and name sub-elements. */
export function matrixElement(opts: {
  cls: number; dims: readonly number[]; name: string; complex?: boolean; logical?: boolean; nzmax?: number; body: readonly Uint8Array[];
}): Uint8Array {
  const flags = opts.cls | (opts.complex ? 0x0800 : 0) | (opts.logical ? 0x0200 : 0);
  return element(MI.MATRIX, concat([
    element(MI.UINT32, typed(MI.UINT32, [flags, opts.nzmax ?? 0])),
    element(MI.INT32, typed(MI.INT32, opts.dims)),
    opts.name.length > 0 && opts.name.length <= 4 ? smallElement(MI.INT8, ascii(opts.name)) : element(MI.INT8, ascii(opts.name)),
    ...opts.body,
  ]));
}

/** The 128-byte header. */
export function header(opts: { text?: string; indicator?: string; version?: number } = {}): Uint8Array {
  const out = new Uint8Array(128).fill(0x20);
  const text = opts.text ?? "MATLAB 5.0 MAT-file, Platform: test, Created by the unit tests of src/target/mat";
  out.set(ascii(text.slice(0, 116)), 0);
  out.fill(0, 116, 124);
  const v = new DataView(out.buffer);
  v.setUint16(124, opts.version ?? 0x0100, true);
  out.set(ascii(opts.indicator ?? "IM"), 126);
  return out;
}

export function matFile(...elements: readonly Uint8Array[]): Uint8Array {
  return concat([header(), ...elements]);
}

export function compressed(el: Uint8Array): Uint8Array {
  return element(MI.COMPRESSED, zlibSync(el));
}

/** Encode a MatValue as an miMATRIX element named `name` (numbers stored as doubles). */
export function encode(name: string, v: MatValue): Uint8Array {
  switch (v.kind) {
    case "numeric":
      return matrixElement({
        cls: CLASS_OF[v.cls], dims: v.dims, name, complex: v.im !== undefined, logical: v.logical,
        body: [element(MI.DOUBLE, typed(MI.DOUBLE, Array.from(v.re))), ...(v.im ? [element(MI.DOUBLE, typed(MI.DOUBLE, Array.from(v.im)))] : [])],
      });
    case "sparse":
      return matrixElement({
        cls: MX.SPARSE, dims: v.dims, name, complex: v.im !== undefined, logical: v.logical, nzmax: v.re.length,
        body: [
          element(MI.INT32, typed(MI.INT32, Array.from(v.ir))),
          element(MI.INT32, typed(MI.INT32, Array.from(v.jc))),
          element(MI.DOUBLE, typed(MI.DOUBLE, Array.from(v.re))),
          ...(v.im ? [element(MI.DOUBLE, typed(MI.DOUBLE, Array.from(v.im)))] : []),
        ],
      });
    case "char": {
      const r = v.dims[0];
      const c = r === 0 ? 0 : v.rows[0].length;
      const units: number[] = [];
      for (let j = 0; j < c; j++) for (let i = 0; i < r; i++) units.push(v.rows[i].charCodeAt(j));
      return matrixElement({ cls: MX.CHAR, dims: v.dims, name, body: [element(MI.UINT16, typed(MI.UINT16, units))] });
    }
    case "cell":
      return matrixElement({ cls: MX.CELL, dims: v.dims, name, body: v.items.map((item) => encode("", item)) });
    case "struct": {
      const len = Math.max(1, ...v.fields.map((f) => f.length + 1));
      const names = new Uint8Array(len * v.fields.length);
      v.fields.forEach((f, k) => names.set(ascii(f), k * len));
      const values: Uint8Array[] = [];
      for (const item of v.items) for (const f of v.fields) values.push(encode("", item[f]));
      return matrixElement({
        cls: MX.STRUCT, dims: v.dims, name,
        body: [smallElement(MI.INT32, typed(MI.INT32, [len])), element(MI.INT8, names), ...values],
      });
    }
    case "opaque":
      throw new Error("encode: opaque values are not written");
  }
}

// ------------------------------------------------------------------ MatValue builders

export function num(rows: readonly (readonly number[])[], opts: { cls?: string; logical?: boolean } = {}): MatValue {
  const r = rows.length;
  const c = r ? rows[0].length : 0;
  const re = new Float64Array(r * c);
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) re[i + r * j] = rows[i][j];
  return { kind: "numeric", cls: opts.cls ?? "double", dims: [r, c], re, logical: opts.logical ?? false };
}

export function row(values: readonly number[]): MatValue {
  return num([values]);
}

export function scalarValue(x: number): MatValue {
  return num([[x]]);
}

/** A sparse array holding the non-zero entries of `rows`. */
export function sparse(rows: readonly (readonly number[])[]): MatValue {
  const r = rows.length;
  const c = r ? rows[0].length : 0;
  const ir: number[] = [];
  const jc: number[] = [0];
  const re: number[] = [];
  for (let j = 0; j < c; j++) {
    for (let i = 0; i < r; i++) {
      if (rows[i][j] !== 0) {
        ir.push(i);
        re.push(rows[i][j]);
      }
    }
    jc.push(re.length);
  }
  return { kind: "sparse", dims: [r, c], ir: Int32Array.from(ir), jc: Int32Array.from(jc), re: Float64Array.from(re), logical: false };
}

/** A complex array of any shape from column-major parts. */
export function complexArray(dims: readonly number[], re: readonly number[], im: readonly number[]): MatValue {
  return { kind: "numeric", cls: "double", dims, re: Float64Array.from(re), im: Float64Array.from(im), logical: false };
}

export function str(s: string): MatValue {
  return { kind: "char", dims: [1, s.length], rows: [s] };
}

export function cell(items: readonly MatValue[], column = false): MatValue {
  return { kind: "cell", dims: column ? [items.length, 1] : [1, items.length], items };
}

export function struct(fields: Readonly<Record<string, MatValue>>): MatValue {
  return { kind: "struct", dims: [1, 1], fields: Object.keys(fields), items: [{ ...fields }] };
}
