// Pure data preparation for the uPlot components (no DOM; tested in Node).
// Rules (docs/plans/viewer.md 3.7): non-finite y values are gaps; a log axis ignores values <= 0.
import { hashFloats } from "../kit/hash";

export interface PreparedData {
  x: number[];
  ys: (number | null)[][];
}

/**
 * Converts x and the y arrays to uPlot's aligned data. Points with a non-finite x, or x <= 0 on a log x axis,
 * are dropped (uPlot cannot place them). y values that are non-finite, or <= 0 on a log y axis, become null (gap).
 */
export function prepareData(x: ArrayLike<number>, ys: ArrayLike<number>[], xLog: boolean, yLog: boolean): PreparedData {
  const keep: number[] = [];
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (Number.isFinite(v) && (!xLog || v > 0)) keep.push(i);
  }
  return {
    x: keep.map((i) => x[i]),
    ys: ys.map((y) =>
      keep.map((i) => {
        const v = i < y.length ? y[i] : NaN;
        return Number.isFinite(v) && (!yLog || v > 0) ? v : null;
      }),
    ),
  };
}

/** The data attributes every plot root carries (except data-rev, which counts setData calls). */
export function plotAttributes(x: ArrayLike<number>, series: { id: string; y: ArrayLike<number> }[]): { hash: string; series: string; points: string } {
  return {
    hash: hashFloats(x, ...series.map((s) => s.y)),
    series: series.map((s) => s.id).join(","),
    points: String(x.length),
  };
}

/** Smallest and largest usable value over several arrays (for a log axis: positive values only). */
export function extent(ys: ArrayLike<number | null>[], log: boolean): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const y of ys)
    for (let i = 0; i < y.length; i++) {
      const v = y[i];
      if (v === null || !Number.isFinite(v) || (log && v <= 0)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  return lo <= hi ? [lo, hi] : null;
}

/** Range of a log axis: whole decades around the data; one decade [1, 10] when there is nothing to show. */
export function logRange(min: number | null | undefined, max: number | null | undefined): [number, number] {
  if (min === null || min === undefined || max === null || max === undefined || !(min > 0) || !(max > 0)) return [1, 10];
  let lo = 10 ** Math.floor(Math.log10(min));
  let hi = 10 ** Math.ceil(Math.log10(max));
  if (hi <= lo) {
    lo /= 10;
    hi *= 10;
  }
  return [lo, hi];
}

/** Range of a linear axis with 5 % padding; a flat series gets a symmetric band. */
export function linearRange(min: number | null | undefined, max: number | null | undefined): [number, number] {
  if (min === null || min === undefined || max === null || max === undefined || !Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (max === min) {
    const d = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
    return [min - d, max + d];
  }
  const pad = (max - min) * 0.05;
  return [min - pad, max + pad];
}

/** Whisker ends of a gains plot: recovered +- sd; null where either is not finite. */
export function whiskers(recovered: ArrayLike<number>, sd: ArrayLike<number> | undefined): ([number, number] | null)[] {
  const out: ([number, number] | null)[] = [];
  for (let i = 0; i < recovered.length; i++) {
    const r = recovered[i];
    const s = sd && i < sd.length ? sd[i] : NaN;
    out.push(Number.isFinite(r) && Number.isFinite(s) ? [r - Math.abs(s), r + Math.abs(s)] : null);
  }
  return out;
}

/** Compact tick label: plain digits between 1e-3 and 1e4, else mantissa-e-exponent with trailing zeros cut. */
export function tickLabel(v: number): string {
  if (!Number.isFinite(v)) return "";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e4 || a < 1e-3) {
    const [m, e] = v.toExponential(2).split("e");
    return `${String(Number(m))}e${Number(e)}`;
  }
  return String(Number(v.toPrecision(4)));
}
