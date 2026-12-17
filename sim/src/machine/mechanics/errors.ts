// Error type of the mechanics kernel (docs/plans/machine.md section 5, package mech-solve).

/**
 * Every error the kernel raises on purpose. `code` is a stable machine-readable tag, for example
 * "singular", "not-positive-definite", "stage-conflict", "mechanism" (plan 4.6).
 */
export class MechanicsError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MechanicsError";
    this.code = code;
  }
}
