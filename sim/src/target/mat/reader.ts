// MAT v5 reader (plan docs/plans/target.md, section 4.15).
// Format: MathWorks, "MAT-File Format", Level 5 MAT-files. Little-endian files only; uncompressed
// (save -v6) and compressed (save -v7, zlib through fflate). v7.3 (HDF5) and v4 are refused with
// a clear error. Imports nothing but fflate and the local types (no Node built-ins).
import { unzlibSync } from "fflate";
import { MatError } from "./types";
import type { MatValue } from "./types";

// Data types of data elements.
const MI_INT8 = 1;
const MI_UINT8 = 2;
const MI_INT16 = 3;
const MI_UINT16 = 4;
const MI_INT32 = 5;
const MI_UINT32 = 6;
const MI_SINGLE = 7;
const MI_DOUBLE = 9;
const MI_INT64 = 12;
const MI_UINT64 = 13;
const MI_MATRIX = 14;
const MI_COMPRESSED = 15;
const MI_UTF8 = 16;
const MI_UTF16 = 17;
const MI_UTF32 = 18;

const ELEMENT_SIZE: Readonly<Record<number, number>> = {
  [MI_INT8]: 1, [MI_UINT8]: 1, [MI_INT16]: 2, [MI_UINT16]: 2, [MI_INT32]: 4, [MI_UINT32]: 4,
  [MI_SINGLE]: 4, [MI_DOUBLE]: 8, [MI_INT64]: 8, [MI_UINT64]: 8, [MI_UTF8]: 1, [MI_UTF16]: 2, [MI_UTF32]: 4,
};

// Array classes (low byte of the first array-flags word).
const MX_CELL = 1;
const MX_STRUCT = 2;
const MX_OBJECT = 3;
const MX_CHAR = 4;
const MX_SPARSE = 5;
const MX_FUNCTION = 16;
const MX_OPAQUE = 17;
const NUMERIC_CLASS: Readonly<Record<number, string>> = {
  6: "double", 7: "single", 8: "int8", 9: "uint8", 10: "int16", 11: "uint16",
  12: "int32", 13: "uint32", 14: "int64", 15: "uint64",
};

const FLAG_COMPLEX = 0x0800;
const FLAG_LOGICAL = 0x0200;

const HEADER_BYTES = 128;
const HDF5_SIGNATURE = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a];
/** Nesting limit for cells and structs; far above any real DCM file, it guards the stack. */
const MAX_DEPTH = 256;
/** Compressed elements may not nest deeper than this. */
const MAX_COMPRESSION_DEPTH = 2;
/** Largest struct array without fields that is accepted (it occupies no bytes in the file). */
const MAX_EMPTY_STRUCT_ELEMENTS = 1_000_000;

/** A byte buffer being parsed, with a label that places offsets in error messages. */
interface Buf {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly label: string;
}

interface Tag {
  readonly type: number;
  readonly nbytes: number;
  /** Offset of the data. */
  readonly dataOff: number;
  /** Offset of the next element (after padding). */
  readonly next: number;
}

function makeBuf(bytes: Uint8Array, label: string): Buf {
  return { bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), label };
}

function corrupt(buf: Buf, off: number, what: string): never {
  throw new MatError("mat-corrupt", `Corrupt or truncated MAT file: ${what} (at byte ${off}${buf.label}).`);
}

/** Read a data element tag at `off`; its data must end at or before `end`. */
function readTag(buf: Buf, off: number, end: number): Tag {
  if (off + 8 > end) corrupt(buf, off, "a data element tag runs past the end of its container");
  const w0 = buf.view.getUint32(off, true);
  const small = w0 >>> 16;
  if (small !== 0) {
    // Small data element: byte count in the upper 16 bits, data in the next 4 bytes.
    if (small > 4) corrupt(buf, off, `a small data element claims ${small} bytes`);
    return { type: w0 & 0xffff, nbytes: small, dataOff: off + 4, next: off + 8 };
  }
  const nbytes = buf.view.getUint32(off + 4, true);
  const dataOff = off + 8;
  if (nbytes > end - dataOff) {
    corrupt(buf, off, `a data element of ${nbytes} bytes does not fit (${Math.max(0, end - dataOff)} bytes left)`);
  }
  // Data are padded to a multiple of 8 bytes, except a compressed element.
  const padded = w0 === MI_COMPRESSED ? nbytes : Math.ceil(nbytes / 8) * 8;
  return { type: w0, nbytes, dataOff, next: Math.min(dataOff + padded, end) };
}

/** The numbers of a numeric data element, converted by its stored type. */
function readNumbers(buf: Buf, tag: Tag): Float64Array {
  const size = ELEMENT_SIZE[tag.type];
  if (size === undefined || tag.type === MI_UTF8 || tag.type === MI_UTF16 || tag.type === MI_UTF32) {
    corrupt(buf, tag.dataOff, `data type ${tag.type} where numbers were expected`);
  }
  if (tag.nbytes % size !== 0) corrupt(buf, tag.dataOff, `${tag.nbytes} bytes is not a whole number of type-${tag.type} values`);
  const n = tag.nbytes / size;
  const out = new Float64Array(n);
  const v = buf.view;
  let p = tag.dataOff;
  switch (tag.type) {
    case MI_INT8: for (let k = 0; k < n; k++, p += 1) out[k] = v.getInt8(p); break;
    case MI_UINT8: for (let k = 0; k < n; k++, p += 1) out[k] = v.getUint8(p); break;
    case MI_INT16: for (let k = 0; k < n; k++, p += 2) out[k] = v.getInt16(p, true); break;
    case MI_UINT16: for (let k = 0; k < n; k++, p += 2) out[k] = v.getUint16(p, true); break;
    case MI_INT32: for (let k = 0; k < n; k++, p += 4) out[k] = v.getInt32(p, true); break;
    case MI_UINT32: for (let k = 0; k < n; k++, p += 4) out[k] = v.getUint32(p, true); break;
    case MI_SINGLE: for (let k = 0; k < n; k++, p += 4) out[k] = v.getFloat32(p, true); break;
    case MI_DOUBLE: for (let k = 0; k < n; k++, p += 8) out[k] = v.getFloat64(p, true); break;
    case MI_INT64: for (let k = 0; k < n; k++, p += 8) out[k] = Number(v.getBigInt64(p, true)); break;
    case MI_UINT64: for (let k = 0; k < n; k++, p += 8) out[k] = Number(v.getBigUint64(p, true)); break;
    default: corrupt(buf, tag.dataOff, `unknown data type ${tag.type}`);
  }
  return out;
}

/** Integers of a data element (dimensions, lengths, indices). */
function readIntegers(buf: Buf, tag: Tag, what: string): number[] {
  const values = readNumbers(buf, tag);
  for (const x of values) if (!Number.isInteger(x)) corrupt(buf, tag.dataOff, `${what} contains a non-integer`);
  return Array.from(values);
}

/** Text of a one-byte data element, up to the first NUL. */
function readAscii(buf: Buf, tag: Tag, what: string): string {
  if (tag.type !== MI_INT8 && tag.type !== MI_UINT8 && tag.type !== MI_UTF8) {
    corrupt(buf, tag.dataOff, `${what} has data type ${tag.type}`);
  }
  let s = "";
  for (let k = 0; k < tag.nbytes; k++) {
    const c = buf.bytes[tag.dataOff + k];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

/** UTF-16 code units of a char array's data element. */
function readCharUnits(buf: Buf, tag: Tag): number[] {
  if (tag.type === MI_UTF8) {
    const text = new TextDecoder("utf-8").decode(buf.bytes.subarray(tag.dataOff, tag.dataOff + tag.nbytes));
    return Array.from({ length: text.length }, (_, k) => text.charCodeAt(k));
  }
  if (tag.type === MI_UTF32) {
    if (tag.nbytes % 4 !== 0) corrupt(buf, tag.dataOff, "UTF-32 text is not a whole number of characters");
    const units: number[] = [];
    for (let p = tag.dataOff; p < tag.dataOff + tag.nbytes; p += 4) {
      const cp = buf.view.getUint32(p, true);
      if (cp > 0x10ffff) corrupt(buf, p, "invalid UTF-32 code point");
      const s = String.fromCodePoint(cp);
      for (let k = 0; k < s.length; k++) units.push(s.charCodeAt(k));
    }
    return units;
  }
  // MI_UTF16 and every integer type carry code units directly.
  const size = ELEMENT_SIZE[tag.type];
  if (size === undefined) corrupt(buf, tag.dataOff, `unknown data type ${tag.type} for text`);
  const values = tag.type === MI_UTF16 ? readNumbers(buf, { ...tag, type: MI_UINT16 }) : readNumbers(buf, tag);
  return Array.from(values, (x) => x & 0xffff);
}

function unitsToString(units: readonly number[], start: number, step: number, count: number): string {
  const chunk: number[] = [];
  let s = "";
  for (let k = 0; k < count; k++) {
    chunk.push(units[start + k * step]);
    if (chunk.length === 4096) {
      s += String.fromCharCode(...chunk);
      chunk.length = 0;
    }
  }
  return s + String.fromCharCode(...chunk);
}

/** Store `value` under `key` as an own property, even for keys such as "__proto__". */
function setOwn<T>(obj: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

function numelOf(buf: Buf, off: number, dims: readonly number[]): number {
  let n = 1;
  for (const d of dims) {
    if (d < 0) corrupt(buf, off, `negative dimension ${d}`);
    n *= d;
  }
  if (!Number.isSafeInteger(n)) corrupt(buf, off, "the array is too large");
  return n;
}

function emptyDouble(): MatValue {
  return { kind: "numeric", cls: "double", dims: [0, 0], re: new Float64Array(0), logical: false };
}

interface Named {
  readonly name: string;
  readonly value: MatValue;
}

/** Parse one miMATRIX element whose tag is `tag`. */
function readMatrix(buf: Buf, tag: Tag, depth: number): Named {
  if (depth > MAX_DEPTH) corrupt(buf, tag.dataOff, "cells or structs nested too deeply");
  // A miMATRIX of zero bytes is an empty array (MATLAB writes empty cell entries this way).
  if (tag.nbytes === 0) return { name: "", value: emptyDouble() };
  const end = tag.dataOff + tag.nbytes;
  let off = tag.dataOff;

  const flagsTag = readTag(buf, off, end);
  if ((flagsTag.type !== MI_UINT32 && flagsTag.type !== MI_INT32) || flagsTag.nbytes !== 8) {
    corrupt(buf, off, "the array-flags sub-element is missing");
  }
  const flags = buf.view.getUint32(flagsTag.dataOff, true);
  const cls = flags & 0xff;
  const complex = (flags & FLAG_COMPLEX) !== 0;
  const logical = (flags & FLAG_LOGICAL) !== 0;
  off = flagsTag.next;

  if (cls === MX_OPAQUE) {
    // Undocumented layout (flags, name, type system, class, data); keep only the name, skip the rest.
    let name = "";
    try {
      name = readAscii(buf, readTag(buf, off, end), "array name");
    } catch {
      name = "";
    }
    return { name, value: { kind: "opaque", cls: "opaque" } };
  }

  const dimsTag = readTag(buf, off, end);
  const dims = readIntegers(buf, dimsTag, "the dimensions");
  if (dims.length < 2) corrupt(buf, off, `an array with ${dims.length} dimensions`);
  const numel = numelOf(buf, off, dims);
  off = dimsTag.next;

  const nameTag = readTag(buf, off, end);
  const name = readAscii(buf, nameTag, "the array name");
  off = nameTag.next;

  if (cls === MX_FUNCTION) return { name, value: { kind: "opaque", cls: "function_handle" } };

  if (cls === MX_OBJECT) {
    // Class name, then the object's fields as a struct. Objects are skipped as opaque values.
    const classTag = readTag(buf, off, end);
    return { name, value: { kind: "opaque", cls: readAscii(buf, classTag, "the class name") } };
  }

  if (cls === MX_CHAR) {
    let units: number[] = [];
    if (off < end) {
      const dataTag = readTag(buf, off, end);
      units = readCharUnits(buf, dataTag);
    }
    const rowsN = dims[0];
    if (units.length !== numel) {
      // A UTF-8 element may hold fewer code units than the declared size; accept it for one row.
      if (rowsN !== 1 || numel === 0) corrupt(buf, off, `a char array of ${numel} characters holds ${units.length}`);
      return { name, value: { kind: "char", dims, rows: [unitsToString(units, 0, 1, units.length)] } };
    }
    const cols = rowsN === 0 ? 0 : numel / rowsN;
    const rows: string[] = [];
    for (let i = 0; i < rowsN; i++) rows.push(unitsToString(units, i, rowsN, cols));
    return { name, value: { kind: "char", dims, rows } };
  }

  const numericCls = NUMERIC_CLASS[cls];
  if (numericCls !== undefined) {
    let re: Float64Array;
    let im: Float64Array | undefined;
    if (off >= end && numel === 0) {
      re = new Float64Array(0);
      if (complex) im = new Float64Array(0);
    } else {
      const reTag = readTag(buf, off, end);
      re = readNumbers(buf, reTag);
      off = reTag.next;
      if (re.length !== numel) corrupt(buf, reTag.dataOff, `an array of ${numel} elements holds ${re.length} real values`);
      if (complex) {
        const imTag = readTag(buf, off, end);
        im = readNumbers(buf, imTag);
        if (im.length !== numel) corrupt(buf, imTag.dataOff, `an array of ${numel} elements holds ${im.length} imaginary values`);
      }
    }
    const value: MatValue = im
      ? { kind: "numeric", cls: numericCls, dims, re, im, logical }
      : { kind: "numeric", cls: numericCls, dims, re, logical };
    return { name, value };
  }

  if (cls === MX_SPARSE) return { name, value: readSparse(buf, off, end, dims, complex, logical) };

  if (cls === MX_CELL) {
    if (numel * 8 > end - off) corrupt(buf, off, `a cell of ${numel} items does not fit`);
    const items: MatValue[] = [];
    for (let k = 0; k < numel; k++) {
      const itemTag = readTag(buf, off, end);
      if (itemTag.type !== MI_MATRIX) corrupt(buf, off, `cell item of data type ${itemTag.type}`);
      items.push(readMatrix(buf, itemTag, depth + 1).value);
      off = itemTag.next;
    }
    return { name, value: { kind: "cell", dims, items } };
  }

  if (cls === MX_STRUCT) return { name, value: readStruct(buf, off, end, dims, numel, depth) };

  corrupt(buf, tag.dataOff, `unknown array class ${cls}`);
}

function readSparse(buf: Buf, off: number, end: number, dims: readonly number[], complex: boolean, logical: boolean): MatValue {
  if (dims.length !== 2) corrupt(buf, off, "a sparse array that is not 2-D");
  const [rows, cols] = dims;
  const irTag = readTag(buf, off, end);
  const irAll = readIntegers(buf, irTag, "sparse row indices");
  off = irTag.next;
  const jcTag = readTag(buf, off, end);
  const jcAll = readIntegers(buf, jcTag, "sparse column starts");
  off = jcTag.next;
  if (jcAll.length < cols + 1) corrupt(buf, jcTag.dataOff, `a sparse array with ${cols} columns has ${jcAll.length} column starts`);
  const jc = Int32Array.from(jcAll.slice(0, cols + 1));
  const nnz = jc[cols];
  if (jc[0] !== 0) corrupt(buf, jcTag.dataOff, "sparse column starts do not begin at 0");
  for (let j = 0; j < cols; j++) if (jc[j + 1] < jc[j]) corrupt(buf, jcTag.dataOff, "sparse column starts decrease");
  if (irAll.length < nnz) corrupt(buf, irTag.dataOff, `a sparse array with ${nnz} entries has ${irAll.length} row indices`);
  const ir = Int32Array.from(irAll.slice(0, nnz));
  for (const r of ir) if (r < 0 || r >= rows) corrupt(buf, irTag.dataOff, `sparse row index ${r} outside 0..${rows - 1}`);

  let re: Float64Array;
  let im: Float64Array | undefined;
  if (off < end) {
    const reTag = readTag(buf, off, end);
    const reAll = readNumbers(buf, reTag);
    off = reTag.next;
    if (reAll.length < nnz) corrupt(buf, reTag.dataOff, `a sparse array with ${nnz} entries has ${reAll.length} values`);
    re = reAll.slice(0, nnz);
    if (complex) {
      const imTag = readTag(buf, off, end);
      const imAll = readNumbers(buf, imTag);
      if (imAll.length < nnz) corrupt(buf, imTag.dataOff, `a sparse array with ${nnz} entries has ${imAll.length} imaginary values`);
      im = imAll.slice(0, nnz);
    }
  } else if (logical || nnz === 0) {
    // Some writers leave out the values of a logical sparse array: every stored entry is true.
    re = new Float64Array(nnz).fill(1);
    if (complex) im = new Float64Array(nnz);
  } else {
    corrupt(buf, off, "a sparse array without values");
  }
  const sparseDims: readonly [number, number] = [rows, cols];
  return im
    ? { kind: "sparse", dims: sparseDims, ir, jc, re, im, logical }
    : { kind: "sparse", dims: sparseDims, ir, jc, re, logical };
}

function readStruct(buf: Buf, off: number, end: number, dims: readonly number[], numel: number, depth: number): MatValue {
  const lenTag = readTag(buf, off, end);
  const lenValues = readIntegers(buf, lenTag, "the field-name length");
  if (lenValues.length !== 1 || lenValues[0] < 0) corrupt(buf, off, "a bad field-name length");
  const len = lenValues[0];
  off = lenTag.next;
  const namesTag = readTag(buf, off, end);
  if (namesTag.type !== MI_INT8 && namesTag.type !== MI_UINT8) corrupt(buf, off, `field names of data type ${namesTag.type}`);
  off = namesTag.next;
  if (len === 0 ? namesTag.nbytes !== 0 : namesTag.nbytes % len !== 0) {
    corrupt(buf, namesTag.dataOff, `${namesTag.nbytes} bytes of field names with length ${len}`);
  }
  const nFields = len === 0 ? 0 : namesTag.nbytes / len;
  const fields: string[] = [];
  for (let k = 0; k < nFields; k++) {
    const sub = { ...namesTag, dataOff: namesTag.dataOff + k * len, nbytes: len };
    fields.push(readAscii(buf, sub, "a field name"));
  }
  if (numel * nFields * 8 > end - off) corrupt(buf, off, `a struct of ${numel} x ${nFields} values does not fit`);
  // A struct array without fields takes no bytes; bound it so a damaged size cannot exhaust memory.
  if (nFields === 0 && numel > MAX_EMPTY_STRUCT_ELEMENTS) corrupt(buf, off, `a struct array of ${numel} elements without fields`);
  const items: Record<string, MatValue>[] = [];
  for (let e = 0; e < numel; e++) {
    const item: Record<string, MatValue> = {};
    for (const fieldName of fields) {
      const valueTag = readTag(buf, off, end);
      if (valueTag.type !== MI_MATRIX) corrupt(buf, off, `struct field "${fieldName}" of data type ${valueTag.type}`);
      setOwn(item, fieldName, readMatrix(buf, valueTag, depth + 1).value);
      off = valueTag.next;
    }
    items.push(item);
  }
  return { kind: "struct", dims, fields, items };
}

function inflate(buf: Buf, tag: Tag): Buf {
  let out: Uint8Array;
  try {
    out = unzlibSync(buf.bytes.subarray(tag.dataOff, tag.dataOff + tag.nbytes));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    corrupt(buf, tag.dataOff, `the compressed element does not inflate (${why})`);
  }
  return makeBuf(out, ` of the data inflated from the compressed element at byte ${tag.dataOff - 8}${buf.label}`);
}

/** Parse a sequence of top-level elements into `out`. */
function readSequence(buf: Buf, start: number, out: Record<string, MatValue>, compression: number): void {
  const end = buf.bytes.length;
  let off = start;
  while (off < end) {
    const tag = readTag(buf, off, end);
    if (tag.type === MI_MATRIX) {
      const { name, value } = readMatrix(buf, tag, 0);
      // An unnamed top-level array is MATLAB's subsystem data, not a variable.
      if (name !== "") setOwn(out, name, value);
    } else if (tag.type === MI_COMPRESSED) {
      if (compression >= MAX_COMPRESSION_DEPTH) corrupt(buf, off, "compressed elements nested too deeply");
      readSequence(inflate(buf, tag), 0, out, compression + 1);
    } else {
      corrupt(buf, off, `a top-level element of data type ${tag.type}`);
    }
    off = tag.next;
  }
}

function headerText(bytes: Uint8Array): string {
  let s = "";
  for (let k = 0; k < Math.min(116, bytes.length); k++) s += String.fromCharCode(bytes[k]);
  return s;
}

function checkHeader(bytes: Uint8Array): void {
  const text = headerText(bytes);
  const hdf5 = bytes.length >= 520 && HDF5_SIGNATURE.every((b, k) => bytes[512 + k] === b);
  if (text.startsWith("MATLAB 7.3 MAT-file") || hdf5) {
    throw new MatError(
      "mat-v73",
      "MAT v7.3 (HDF5) files are not supported. In MATLAB: load the file and save it again with save(name, 'DCM', '-v7') or '-v6'.",
    );
  }
  if (!text.startsWith("MATLAB 5.0 MAT-file")) {
    // A v4 file starts with a 4-byte integer type code MOPT below 5000 (little-endian: high bytes zero).
    if (bytes.length >= 20 && bytes[2] === 0 && bytes[3] === 0 && bytes[0] + 256 * bytes[1] < 5000) {
      throw new MatError(
        "mat-v4",
        "MAT v4 files are not supported. In MATLAB: load the file and save it again with save(name, 'DCM', '-v7') or '-v6'.",
      );
    }
    throw new MatError("mat-not-v5", "Not a MAT v5 file: the header does not start with 'MATLAB 5.0 MAT-file'.");
  }
  if (bytes.length < HEADER_BYTES) {
    throw new MatError("mat-corrupt", `Corrupt or truncated MAT file: the 128-byte header is cut off after ${bytes.length} bytes.`);
  }
  const indicator = String.fromCharCode(bytes[126], bytes[127]);
  if (indicator === "MI") {
    throw new MatError(
      "mat-big-endian",
      "Big-endian MAT files are not supported. Load the file in MATLAB on a little-endian machine and save it again with '-v7' or '-v6'.",
    );
  }
  if (indicator !== "IM") {
    throw new MatError("mat-corrupt", `Corrupt MAT file: the endian indicator at byte 126 is "${indicator}", expected "IM".`);
  }
  const version = bytes[124] | (bytes[125] << 8);
  if (version !== 0x0100) {
    throw new MatError("mat-not-v5", `Not a MAT v5 file: header version 0x${version.toString(16).padStart(4, "0")}, expected 0x0100.`);
  }
}

/**
 * Read every variable of a MAT v5 file. Throws MatError: "mat-v73", "mat-v4", "mat-not-v5",
 * "mat-big-endian" for files it does not read, "mat-corrupt" for truncated or damaged ones.
 */
export function readMat(bytes: Uint8Array): Record<string, MatValue> {
  if (!(bytes instanceof Uint8Array)) throw new MatError("mat-not-v5", "readMat expects the file's bytes as a Uint8Array.");
  checkHeader(bytes);
  const out: Record<string, MatValue> = {};
  readSequence(makeBuf(bytes, ""), HEADER_BYTES, out, 0);
  return out;
}
