// Seeded standard normal draws for the tolerance (docs/plans/machine.md 4.11), from foundation's generator.
import { createRng } from "../../../foundation";

/** A stream of standard normal draws. The seed is made a valid non-negative integer first. */
export function normalStream(seed: number): () => number {
  const s = Number.isFinite(seed) ? Math.min(Number.MAX_SAFE_INTEGER, Math.abs(Math.round(seed))) : 1;
  const rng = createRng(s);
  return () => rng.normal();
}
