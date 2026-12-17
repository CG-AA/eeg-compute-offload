// The project's one error metric and small helpers for plain arrays (docs/plans/viewer.md 3.4 and 4.1).
import type { CTensor } from "../../contracts";
import type { CArr } from "./protocol";

interface Cx {
  readonly shape: readonly number[];
  readonly re: ArrayLike<number>;
  readonly im: ArrayLike<number>;
}

/** |a - b|_F / |b|_F over all entries, complex. b is the reference. 0 when both are zero, Infinity when only b is. */
export function relFrobenius(a: Cx, b: Cx): number {
  if (a.shape.length !== b.shape.length || a.shape.some((d, i) => d !== b.shape[i])) {
    throw new RangeError(`relFrobenius: shape [${a.shape.join(", ")}] differs from [${b.shape.join(", ")}].`);
  }
  let num = 0;
  let den = 0;
  for (let k = 0; k < b.re.length; k++) {
    const dr = a.re[k] - b.re[k];
    const di = a.im[k] - b.im[k];
    num += dr * dr + di * di;
    den += b.re[k] * b.re[k] + b.im[k] * b.im[k];
  }
  if (den === 0) return num === 0 ? 0 : Infinity;
  return Math.sqrt(num) / Math.sqrt(den);
}

/** Copy of a contract tensor as plain data. */
export function toCArr(t: CTensor): CArr {
  return { shape: [...t.shape], re: Float64Array.from(t.re), im: Float64Array.from(t.im) };
}

export function copyCArr(a: CArr): CArr {
  return { shape: [...a.shape], re: a.re.slice(), im: a.im.slice() };
}

function canonical(x: unknown): unknown {
  if (typeof x === "number") return Number.isFinite(x) ? x : Number.isNaN(x) ? "NaN" : x > 0 ? "Infinity" : "-Infinity";
  if (x === null || typeof x !== "object") return x;
  if (ArrayBuffer.isView(x) && !(x instanceof DataView)) return Array.from(x as unknown as ArrayLike<number>, canonical);
  if (Array.isArray(x)) return x.map(canonical);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(x).sort()) {
    const v = (x as Record<string, unknown>)[k];
    if (v === undefined || typeof v === "function") continue;
    out[k] = canonical(v);
  }
  return out;
}

/** JSON with sorted keys; Infinity written as "Infinity"; typed arrays as lists. Used for cache keys. */
export function stableKey(x: unknown): string {
  return JSON.stringify(canonical(x));
}
