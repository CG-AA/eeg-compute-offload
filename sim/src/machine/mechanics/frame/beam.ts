// Euler-Bernoulli 3D beam element: local K, M, Kg, consistent gravity load, rotation and rigid end offsets
// (docs/plans/machine.md 4.4). Local dof order per end: u, v, w, rx, ry, rz; element vector [end a (6), end b (6)].
import type { Vec3 } from "../types";
import { cross, norm3 } from "./dense";

export interface ElementMatrices {
  /** Elastic stiffness, 12 x 12 local. */
  readonly K: Float64Array;
  /** Geometric stiffness for the given axial tension, 12 x 12 local (zero when N = 0). */
  readonly Kg: Float64Array;
  /** Consistent mass, 12 x 12 local. */
  readonly M: Float64Array;
}

/** Section and material data of a round rod element. */
export interface ElementProps {
  readonly E: number;
  /** Shear modulus E / (2 (1 + nu)). */
  readonly G: number;
  readonly rho: number;
  readonly A: number;
  readonly I: number;
  readonly J: number;
}

const BEND_XY = [1, 5, 7, 11] as const; // v_a, rz_a, v_b, rz_b
const BEND_XZ = [2, 4, 8, 10] as const; // w_a, ry_a, w_b, ry_b
const SIGN_XZ = [1, -1, 1, -1] as const; // reverses every entry with an odd power of L

function put2(out: Float64Array, i: number, j: number, k11: number, k12: number): void {
  out[i * 12 + i] += k11;
  out[j * 12 + j] += k11;
  out[i * 12 + j] += k12;
  out[j * 12 + i] += k12;
}

function put4(out: Float64Array, idx: readonly number[], sign: readonly number[], m: readonly number[][], s: number): void {
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) out[idx[r] * 12 + idx[c]] += s * sign[r] * sign[c] * m[r][c];
  }
}

/** Local element matrices of a sub-element of length h with axial tension N (positive = tension). */
export function elementMatrices(p: ElementProps, h: number, N: number): ElementMatrices {
  const K = new Float64Array(144);
  const M = new Float64Array(144);
  const Kg = new Float64Array(144);
  const one = [1, 1, 1, 1] as const;
  // Axial and torsion.
  put2(K, 0, 6, (p.E * p.A) / h, -(p.E * p.A) / h);
  put2(K, 3, 9, (p.G * p.J) / h, -(p.G * p.J) / h);
  const ma = (p.rho * p.A * h) / 6;
  put2(M, 0, 6, 2 * ma, ma);
  const mt = (p.rho * p.J * h) / 6;
  put2(M, 3, 9, 2 * mt, mt);
  // Bending.
  const L = h;
  const L2 = h * h;
  const kb = [
    [12, 6 * L, -12, 6 * L],
    [6 * L, 4 * L2, -6 * L, 2 * L2],
    [-12, -6 * L, 12, -6 * L],
    [6 * L, 2 * L2, -6 * L, 4 * L2],
  ];
  const mb = [
    [156, 22 * L, 54, -13 * L],
    [22 * L, 4 * L2, 13 * L, -3 * L2],
    [54, 13 * L, 156, -22 * L],
    [-13 * L, -3 * L2, -22 * L, 4 * L2],
  ];
  const gb = [
    [36, 3 * L, -36, 3 * L],
    [3 * L, 4 * L2, -3 * L, -L2],
    [-36, -3 * L, 36, -3 * L],
    [3 * L, -L2, -3 * L, 4 * L2],
  ];
  const sk = (p.E * p.I) / (L2 * L);
  const sm = (p.rho * p.A * L) / 420;
  put4(K, BEND_XY, one, kb, sk);
  put4(K, BEND_XZ, SIGN_XZ, kb, sk);
  put4(M, BEND_XY, one, mb, sm);
  put4(M, BEND_XZ, SIGN_XZ, mb, sm);
  if (N !== 0) {
    const sg = N / (30 * L);
    put4(Kg, BEND_XY, one, gb, sg);
    put4(Kg, BEND_XZ, SIGN_XZ, gb, sg);
  }
  return { K, Kg, M };
}

/**
 * Consistent load of a sub-element of length h under a uniform load per length q (local vector):
 * q h / 2 at each end, end moments +- q_perp h^2 / 12.
 */
export function elementLoad(q: Vec3, h: number): Float64Array {
  const f = new Float64Array(12);
  const half = h / 2;
  const mom = (h * h) / 12;
  f[0] = q[0] * half;
  f[6] = q[0] * half;
  // x-y plane (v, rz): [q h/2, q h^2/12, q h/2, -q h^2/12].
  f[1] = q[1] * half;
  f[5] = q[1] * mom;
  f[7] = q[1] * half;
  f[11] = -q[1] * mom;
  // x-z plane (w, ry): signs of the odd powers reversed.
  f[2] = q[2] * half;
  f[4] = -q[2] * mom;
  f[8] = q[2] * half;
  f[10] = q[2] * mom;
  return f;
}

/**
 * Rotation from global to local axes for a beam from pa to pb: local x = unit a -> b; ref = global Z
 * (global X if |x . Z| > 0.99); y = normalise(ref x x); z = x x y. Rows of the 3 x 3 result are the local axes.
 */
export function rotation(pa: Vec3, pb: Vec3): Float64Array {
  const d = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
  const L = norm3(d);
  const x = [d[0] / L, d[1] / L, d[2] / L];
  const ref = Math.abs(x[2]) > 0.99 ? [1, 0, 0] : [0, 0, 1];
  const yRaw = cross(ref, x);
  const ny = norm3(yRaw);
  const y = [yRaw[0] / ny, yRaw[1] / ny, yRaw[2] / ny];
  const z = cross(x, y);
  return Float64Array.of(x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]);
}

/**
 * 12 x 12 map from the global dofs of the two nodes [a (6), b (6)] to the local end dofs of the beam:
 * per end [[R, -R skew(o)], [0, R]] (the end moves by u + theta x o; rotations equal).
 */
export function endTransform(R: Float64Array, offsetA: Vec3 | undefined, offsetB: Vec3 | undefined): Float64Array {
  const T = new Float64Array(144);
  const block = (base: number, o: Vec3 | undefined): void => {
    // R into the translation and rotation diagonal blocks.
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        T[(base + i) * 12 + base + j] = R[i * 3 + j];
        T[(base + 3 + i) * 12 + base + 3 + j] = R[i * 3 + j];
      }
    }
    if (!o) return;
    // -R skew(o), skew(o) v = o x v.
    const S = [0, -o[2], o[1], o[2], 0, -o[0], -o[1], o[0], 0];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let s = 0;
        for (let k = 0; k < 3; k++) s += R[i * 3 + k] * S[k * 3 + j];
        T[(base + i) * 12 + base + 3 + j] = -s;
      }
    }
  };
  block(0, offsetA);
  block(6, offsetB);
  return T;
}
