// Round rod section properties (docs/plans/machine.md 3.4).

/** Area pi d^2/4, second moment pi d^4/64, polar moment pi d^4/32. */
export function rodSection(diameter: number): { A: number; I: number; J: number } {
  const d2 = diameter * diameter;
  return { A: (Math.PI * d2) / 4, I: (Math.PI * d2 * d2) / 64, J: (Math.PI * d2 * d2) / 32 };
}
