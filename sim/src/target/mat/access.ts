// Navigation and conversion helpers for values read by readMat (plan section 3.4).
import { MatError } from "./types";
import type { MatValue } from "./types";

/** A short description of a value for error messages, for example "double 3x4" or "cell 1x2". */
export function describe(v: MatValue): string {
  switch (v.kind) {
    case "numeric":
      return `${v.logical ? "logical" : v.cls}${v.im ? " complex" : ""} ${v.dims.join("x")}`;
    case "sparse":
      return `sparse ${v.dims.join("x")}`;
    case "char":
    case "cell":
    case "struct":
      return `${v.kind} ${v.dims.join("x")}`;
    case "opaque":
      return `opaque object of class ${v.cls}`;
  }
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Follow a dotted path of struct fields, for example "M.dipfit.type". Struct arrays are entered
 * at element 0. Returns undefined if any step is not a struct or lacks the field.
 */
export function field(v: MatValue, path: string): MatValue | undefined {
  let cur: MatValue = v;
  for (const part of path.split(".")) {
    if (part === "") continue;
    if (cur.kind !== "struct" || cur.items.length === 0 || !hasOwn(cur.items[0], part)) return undefined;
    cur = cur.items[0][part];
  }
  return cur;
}

/** Item `i` (0-based, column-major) of a cell array. */
export function cellItem(v: MatValue, i: number): MatValue {
  if (v.kind !== "cell") throw new MatError("spm-unsupported", `Expected a cell array, found ${describe(v)}.`);
  if (!Number.isInteger(i) || i < 0 || i >= v.items.length) {
    throw new MatError("spm-missing-field", `Cell item ${i + 1} is missing: the cell has ${v.items.length} items.`);
  }
  return v.items[i];
}

/**
 * Dense column-major data of a numeric or sparse array (logical arrays give 0 and 1). The arrays
 * of a numeric value are returned as they are: do not modify them. A sparse array with more than
 * `maxElements` entries in dense form is refused.
 */
export function toDense(v: MatValue, maxElements = 1e6): { dims: readonly number[]; re: Float64Array; im?: Float64Array } {
  if (v.kind === "numeric") return v.im ? { dims: v.dims, re: v.re, im: v.im } : { dims: v.dims, re: v.re };
  if (v.kind === "sparse") {
    const [rows, cols] = v.dims;
    if (rows * cols > maxElements) {
      throw new MatError("spm-unsupported", `A sparse array of ${rows}x${cols} is too large to make dense (limit ${maxElements} elements).`);
    }
    const re = new Float64Array(rows * cols);
    const im = v.im ? new Float64Array(rows * cols) : undefined;
    for (let j = 0; j < cols; j++) {
      for (let k = v.jc[j]; k < v.jc[j + 1]; k++) {
        const at = v.ir[k] + rows * j;
        re[at] += v.re[k];
        if (im && v.im) im[at] += v.im[k];
      }
    }
    return im ? { dims: v.dims, re, im } : { dims: v.dims, re };
  }
  throw new MatError("spm-unsupported", `Expected a numeric array, found ${describe(v)}.`);
}

/** A real 2-D numeric or sparse array as [row][col]. Trailing singleton dimensions are allowed. */
export function toMatrix(v: MatValue): number[][] {
  const d = toDense(v);
  if (d.dims.slice(2).some((n) => n !== 1)) {
    throw new MatError("spm-unsupported", `Expected a 2-D array, found ${describe(v)}.`);
  }
  if (d.im && d.im.some((x) => x !== 0)) {
    throw new MatError("spm-unsupported", `Expected a real array, found ${describe(v)}.`);
  }
  const [rows, cols] = d.dims;
  const out: number[][] = [];
  for (let i = 0; i < rows; i++) {
    const row = new Array<number>(cols);
    for (let j = 0; j < cols; j++) row[j] = d.re[i + rows * j];
    out.push(row);
  }
  return out;
}

/**
 * The text of a char array. One row is returned as it is; several rows (a padded char matrix)
 * lose their trailing blanks and are joined with "\n". An empty numeric array gives "".
 */
export function toText(v: MatValue): string {
  if (v.kind === "char") return v.rows.length === 1 ? v.rows[0] : v.rows.map((r) => r.trimEnd()).join("\n");
  if ((v.kind === "numeric" || v.kind === "sparse") && v.dims.some((n) => n === 0)) return "";
  throw new MatError("spm-unsupported", `Expected text, found ${describe(v)}.`);
}
