// Tick positions for a secondary scale that is an exact unit conversion of a plot's own scale
// (machine Hz = model Hz / time scale; travel = model volts x metres per volt). Pure; tested in Node.

/** Round linear ticks (1, 2, 5 x 10^k steps) covering [lo, hi], about `count` of them. */
export function linearTicks(lo: number, hi: number, count = 5): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (hi < lo) [lo, hi] = [hi, lo];
  if (hi === lo) return [lo];
  const raw = (hi - lo) / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  const step = (m >= Math.sqrt(50) ? 10 : m >= Math.sqrt(10) ? 5 : m >= Math.SQRT2 ? 2 : 1) * p;
  const out: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(Number((k * step).toPrecision(12)));
  return out;
}

/** Log ticks covering [lo, hi] (both > 0): 1, 2, 5 per decade when the span is under 3 decades, else decades. */
export function logTicks(lo: number, hi: number): number[] {
  if (!(lo > 0) || !(hi > 0) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (hi < lo) [lo, hi] = [hi, lo];
  const d0 = Math.floor(Math.log10(lo));
  const d1 = Math.ceil(Math.log10(hi));
  const mants = d1 - d0 <= 3 ? [1, 2, 5] : [1];
  const out: number[] = [];
  for (let d = d0; d <= d1; d++)
    for (const m of mants) {
      const v = Number((m * 10 ** d).toPrecision(12));
      if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v);
    }
  return out;
}

/**
 * Positions on the primary scale of round ticks of the secondary scale, where secondary = primary * factor.
 * `min` and `max` are the primary scale's current range.
 */
export function secondarySplits(min: number, max: number, factor: number, log: boolean): number[] {
  if (!(factor > 0) || !Number.isFinite(factor)) return [];
  const t = log ? logTicks(min * factor, max * factor) : linearTicks(min * factor, max * factor);
  return t.map((v) => v / factor);
}

/** An axis filter that keeps every split (uPlot's `Axis.filter` signature, first two arguments). */
export function keepAllSplits<T extends number | null>(_u: unknown, splits: T[]): T[] {
  return splits;
}
