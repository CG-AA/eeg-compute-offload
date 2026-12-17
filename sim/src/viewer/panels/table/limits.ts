// Gain limits of the table editor (addendum G4): taken from the knobs' `min` and `max` as the backend states them.
import type { KnobSpec } from "../../../contracts";

/** The editor's default limits until the first spectra arrive (viewer.md 3.7 `setLimits`). */
export const DEFAULT_GAIN_LIMITS = { min: -3, max: 3 } as const;

/** Smallest knob `min` and largest knob `max`; null when there are no knobs or the bounds are not usable. */
export function knobLimits(knobs: readonly Pick<KnobSpec, "min" | "max">[]): { min: number; max: number } | null {
  const mins = knobs.map((k) => k.min).filter(Number.isFinite);
  const maxs = knobs.map((k) => k.max).filter(Number.isFinite);
  if (!mins.length || !maxs.length) return null;
  const min = Math.min(...mins);
  const max = Math.max(...maxs);
  return min < max ? { min, max } : null;
}

/** Clamps a typed gain to the limits. */
export function clampGain(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
