// Undamped modes and static solves of symmetric systems (docs/plans/machine.md 3.3).
import { MechanicsError } from "../errors";
import { luSolve, symEigGen } from "../num";

/**
 * Undamped modes of a symmetric pair. freqHz ascending; shapes in columns, mass-normalised.
 * An eigenvalue lambda < 0 (negative stiffness) is reported as the negative frequency -sqrt(-lambda) / (2 pi),
 * so the list stays ascending and an unstable mode stays visible.
 */
export function undampedModes(K: Float64Array, M: Float64Array, n: number): { freqHz: Float64Array; shapes: Float64Array } {
  const { values, vectors } = symEigGen(K, M, n);
  const freqHz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const lam = values[i];
    freqHz[i] = (Math.sign(lam) * Math.sqrt(Math.abs(lam))) / (2 * Math.PI);
  }
  return { freqHz, shapes: vectors };
}

/** Solve K u = f (one right-hand side). K need not be definite. Throws MechanicsError("singular"). */
export function staticSolve(K: Float64Array, f: Float64Array, n: number): Float64Array {
  if (f.length !== n) throw new MechanicsError("bad-size", `staticSolve: f has length ${f.length}, expected ${n}`);
  return luSolve(K, n, f, 1);
}
