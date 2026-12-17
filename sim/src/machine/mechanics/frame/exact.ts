// Exact Euler-Bernoulli dynamic stiffness of a uniform beam in one bending plane (test oracle; plan Appendix A).
import { luSolve } from "../num";

/**
 * Exact Euler-Bernoulli dynamic stiffness for dofs [w1, th1, w2, th2], 4 x 4 real (row-major), undamped.
 * Same sign convention as the local x-y bending matrices of frame/beam.ts. At omega = 0 it is the static stiffness.
 */
export function exactBeamDynamicStiffness(EI: number, rhoA: number, L: number, omega: number): Float64Array {
  if (omega === 0 || rhoA === 0) {
    const k = EI / L ** 3;
    const L2 = L * L;
    return Float64Array.from([12, 6 * L, -12, 6 * L, 6 * L, 4 * L2, -6 * L, 2 * L2, -12, -6 * L, 12, -6 * L, 6 * L, 2 * L2, -6 * L, 4 * L2], (v) => v * k);
  }
  const b = ((rhoA * omega * omega) / EI) ** 0.25;
  // Shape w(x) = c1 cos bx + c2 sin bx + c3 cosh bx + c4 sinh bx; row d is the d-th derivative at x.
  const row = (x: number, d: number): number[] => {
    const c = Math.cos(b * x);
    const s = Math.sin(b * x);
    const ch = Math.cosh(b * x);
    const sh = Math.sinh(b * x);
    switch (d) {
      case 0:
        return [c, s, ch, sh];
      case 1:
        return [-b * s, b * c, b * sh, b * ch];
      case 2:
        return [-b * b * c, -b * b * s, b * b * ch, b * b * sh];
      default:
        return [b ** 3 * s, -(b ** 3) * c, b ** 3 * sh, b ** 3 * ch];
    }
  };
  // Displacements [w(0), w'(0), w(L), w'(L)] and end forces [EI w'''(0), -EI w''(0), -EI w'''(L), EI w''(L)].
  const Phi = [row(0, 0), row(0, 1), row(L, 0), row(L, 1)];
  const F = [row(0, 3), row(0, 2).map((v) => -v), row(L, 3).map((v) => -v), row(L, 2)].map((r) => r.map((v) => EI * v));
  // D = F Phi^-1  <=>  Phi^T D^T = F^T.
  const PhiT = new Float64Array(16);
  const FT = new Float64Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      PhiT[i * 4 + j] = Phi[j][i];
      FT[i * 4 + j] = F[j][i];
    }
  }
  const Dt = luSolve(PhiT, 4, FT, 4);
  const D = new Float64Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) D[i * 4 + j] = Dt[j * 4 + i];
  return D;
}
