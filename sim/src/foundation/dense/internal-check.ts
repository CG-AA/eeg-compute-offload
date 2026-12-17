// Shared validation for the dense package. Not re-exported by index.ts.
import type { CTensor } from "../../contracts";
import type { RMatrix } from "./types";

/** Throw an error whose message starts "foundation.<fn>: ". */
export function fail(fn: string, msg: string): never {
  throw new Error(`foundation.${fn}: ${msg}`);
}

export function isDim(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

export function checkDim(fn: string, n: number, what: string): void {
  if (!isDim(n)) fail(fn, `${what} must be a non-negative integer, got ${String(n)}`);
}

export function checkRMatrix(fn: string, a: RMatrix, name = "matrix"): void {
  if (a === null || typeof a !== "object") fail(fn, `${name} is not a matrix`);
  if (!isDim(a.rows) || !isDim(a.cols)) fail(fn, `${name} has invalid dimensions ${String(a.rows)} x ${String(a.cols)}`);
  if (!(a.data instanceof Float64Array)) fail(fn, `${name}.data must be a Float64Array`);
  if (a.data.length !== a.rows * a.cols)
    fail(fn, `${name}.data has length ${a.data.length}, expected ${a.rows} x ${a.cols} = ${a.rows * a.cols}`);
}

export function checkSquare(fn: string, a: RMatrix, name = "matrix"): void {
  checkRMatrix(fn, a, name);
  if (a.rows !== a.cols) fail(fn, `${name} must be square, got ${a.rows} x ${a.cols}`);
}

export function checkFinite(fn: string, data: ArrayLike<number>, name = "matrix"): void {
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) fail(fn, `${name} has a non-finite entry at ${i}`);
}

export function shapeSize(fn: string, shape: readonly number[]): number {
  if (!Array.isArray(shape)) fail(fn, "shape must be an array");
  let size = 1;
  for (const s of shape) {
    if (!isDim(s)) fail(fn, `shape entries must be non-negative integers, got [${shape.join(", ")}]`);
    size *= s;
  }
  return size;
}

export function checkCTensor(fn: string, t: CTensor, name = "tensor"): number {
  if (t === null || typeof t !== "object") fail(fn, `${name} is not a tensor`);
  const size = shapeSize(fn, t.shape);
  if (!(t.re instanceof Float64Array) || !(t.im instanceof Float64Array)) fail(fn, `${name}.re and .im must be Float64Arrays`);
  if (t.re.length !== size || t.im.length !== size)
    fail(fn, `${name} has re/im lengths ${t.re.length}/${t.im.length}, expected ${size} for shape [${t.shape.join(", ")}]`);
  return size;
}

export function sameShape(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
