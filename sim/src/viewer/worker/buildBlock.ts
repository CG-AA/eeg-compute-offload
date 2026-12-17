// Buildability of a compiled design, from its limit checks (acceptance finding: an unbuildable design looked normal).
// Pure: no DOM, used by the engine in the worker and tested in Node.
import type { LimitCheck } from "../../contracts";
import type { BuildBlock } from "./protocol";

/**
 * Failing checks that mean the design cannot be built as specified, most basic cause first. Other failing checks
 * (stress, buckling, resonance, travel, ...) are limits a built machine exceeds; they stay ordinary limit failures.
 * "assembly" counts only when the machine was replaced by its zero stand-in: the same id also reports dynamic
 * checks that could not be computed for a machine that was built.
 */
export const BLOCKING_CHECK_IDS: readonly string[] = ["negative-stiffness", "sizing", "stability", "assembly"];

/** Reason given when the machine is zero but no check says why. */
export const ZERO_REASON = "the machine model could not be assembled; every transfer it gives is zero.";

/** true when every entry is exactly 0 (the zero stand-in of a machine that could not be assembled). */
export function allZero(...arrays: readonly ArrayLike<number>[]): boolean {
  let n = 0;
  for (const a of arrays) {
    for (let i = 0; i < a.length; i++) if (a[i] !== 0) return false;
    n += a.length;
  }
  return n > 0;
}

export function buildBlockOf(checks: readonly LimitCheck[], zero: boolean): BuildBlock {
  const rank = (id: string) => BLOCKING_CHECK_IDS.indexOf(id);
  const failing = checks.filter((c) => !c.ok && rank(c.id) >= 0 && (c.id !== "assembly" || zero));
  failing.sort((a, b) => rank(a.id) - rank(b.id));
  const reasons: BuildBlock["reasons"] = failing.map((c) => ({ id: c.id, ...(c.partId !== undefined ? { partId: c.partId } : {}), message: c.message }));
  if (zero && reasons.length === 0) reasons.push({ id: "assembly", message: ZERO_REASON });
  return { zero, reasons };
}

/** A buildable design. */
export const BUILDABLE: BuildBlock = Object.freeze({ zero: false, reasons: [] }) as BuildBlock;
