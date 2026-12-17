import { describe, expect, it } from "vitest";
import { symEigGen } from "../num";
import { elementLoad, elementMatrices, endTransform, rotation } from "./beam";
import { apply, congruence } from "./dense";
import { exactBeamDynamicStiffness } from "./exact";
import { rodSection } from "./section";

const E = 200e9;
const rho = 7850;
const d = 2e-3;
const L = 0.2;
const { A, I, J } = rodSection(d);
const props = { E, G: E / 2.6, rho, A, I, J };

function maxAbsAsym(K: Float64Array, n: number): number {
  let w = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) w = Math.max(w, Math.abs(K[i * n + j] - K[j * n + i]));
  return w;
}

describe("rodSection", () => {
  it("gives the closed forms", () => {
    expect(A).toBeCloseTo((Math.PI * d * d) / 4, 20);
    expect(I).toBeCloseTo((Math.PI * d ** 4) / 64, 25);
    expect(J).toBeCloseTo(2 * I, 25);
  });
});

describe("beam element (plan 4.4)", () => {
  const { K, M, Kg } = elementMatrices(props, L, 3.5);

  it("K, M and Kg are symmetric", () => {
    const scale = (E * A) / L;
    expect(maxAbsAsym(K, 12)).toBeLessThanOrEqual(1e-12 * scale);
    expect(maxAbsAsym(M, 12)).toBeLessThanOrEqual(1e-18);
    expect(maxAbsAsym(Kg, 12)).toBeLessThanOrEqual(1e-14);
  });

  it("K has exactly six zero eigenvalues (rigid body)", () => {
    const { values } = symEigGen(K, M, 12);
    const top = values[11];
    const zero = Array.from(values).filter((v) => Math.abs(v) <= 1e-9 * top).length;
    expect(zero).toBe(6);
    expect(values[6]).toBeGreaterThan(1e-6 * top);
  });

  it("M gives the total mass rho A L for a unit translation along each axis", () => {
    for (let ax = 0; ax < 3; ax++) {
      const u = new Float64Array(12);
      u[ax] = 1;
      u[6 + ax] = 1;
      const m = apply(M, 12, 12, u).reduce((s, v, i) => s + v * u[i], 0);
      expect(Math.abs(m - rho * A * L)).toBeLessThanOrEqual(1e-12 * rho * A * L);
    }
  });

  it("a rigid rotation produces no elastic end force", () => {
    // Rotation about local z: v = x theta, rz = theta.
    const u = new Float64Array(12);
    u[5] = 1;
    u[7] = L;
    u[11] = 1;
    const f = apply(K, 12, 12, u);
    for (const v of f) expect(Math.abs(v)).toBeLessThanOrEqual(1e-9 * ((E * I) / L ** 2));
  });

  it("the consistent load of a uniform transverse load sums to q L and gives the fixed-end moments", () => {
    const q = 3;
    const f = elementLoad([0, q, 0], L);
    expect(f[1] + f[7]).toBeCloseTo(q * L, 14);
    expect(f[5]).toBeCloseTo((q * L * L) / 12, 14);
    expect(f[11]).toBeCloseTo((-q * L * L) / 12, 14);
    const g = elementLoad([0, 0, q], L);
    expect(g[4]).toBeCloseTo((-q * L * L) / 12, 14);
    expect(g[10]).toBeCloseTo((q * L * L) / 12, 14);
  });

  it("rotation: local axes are orthonormal and follow the reference rule", () => {
    const R = rotation([0, 0, 0], [1, 0, 0]);
    expect(Array.from(R)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const Rv = rotation([0, 0, 1], [0, 0, 0]); // along -Z: reference is global X
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const dot = Rv[3 * i] * Rv[3 * j] + Rv[3 * i + 1] * Rv[3 * j + 1] + Rv[3 * i + 2] * Rv[3 * j + 2];
        expect(dot).toBeCloseTo(i === j ? 1 : 0, 14);
      }
    }
    expect(Array.from(Rv.subarray(0, 3))).toEqual([0, 0, -1]);
  });

  it("rotation invariance: the tip stiffness of a beam along Y equals that along X", () => {
    const tipStiffness = (pb: [number, number, number], dir: number): number => {
      const R = rotation([0, 0, 0], pb);
      const Kg12 = congruence(endTransform(R, undefined, undefined), 12, 12, K);
      // Condense end-b rotations (end a clamped): K_tt - K_tr K_rr^-1 K_rt for translation `dir`.
      const t = 6 + dir;
      const r = [9, 10, 11];
      const Krr = r.map((i) => r.map((j) => Kg12[i * 12 + j]));
      const Krt = r.map((i) => Kg12[i * 12 + t]);
      // Solve 3 x 3 by Cramer's rule.
      const det = (m: number[][]): number =>
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(Krr);
      const x = [0, 1, 2].map((c) => det(Krr.map((row, i) => row.map((v, j) => (j === c ? Krt[i] : v)))) / D);
      return Kg12[t * 12 + t] - x.reduce((s, v, i) => s + v * Krt[i], 0);
    };
    const kx = tipStiffness([L, 0, 0], 1); // transverse Y for a beam along X
    const ky = tipStiffness([0, L, 0], 0); // transverse X for a beam along Y
    const kz = tipStiffness([0, 0, L], 1); // transverse Y for a beam along Z
    const k3 = (3 * E * I) / L ** 3;
    expect(Math.abs(kx - k3) / k3).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(ky - kx) / kx).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(kz - kx) / kx).toBeLessThanOrEqual(1e-9);
  });
});

describe("exactBeamDynamicStiffness", () => {
  const EI = E * I;
  const rhoA = rho * A;
  const Kxy = (): Float64Array => {
    const k = EI / L ** 3;
    return Float64Array.from([12, 6 * L, -12, 6 * L, 6 * L, 4 * L * L, -6 * L, 2 * L * L, -12, -6 * L, 12, -6 * L, 6 * L, 2 * L * L, -6 * L, 4 * L * L], (v) => v * k);
  };
  const Mxy = (): Float64Array => {
    const m = (rhoA * L) / 420;
    return Float64Array.from([156, 22 * L, 54, -13 * L, 22 * L, 4 * L * L, 13 * L, -3 * L * L, 54, 13 * L, 156, -22 * L, -13 * L, -3 * L * L, -22 * L, 4 * L * L], (v) => v * m);
  };
  const relDiff = (a: Float64Array, b: Float64Array): number => {
    let num = 0;
    let den = 0;
    for (let i = 0; i < 16; i++) {
      num += (a[i] - b[i]) ** 2;
      den += b[i] ** 2;
    }
    return Math.sqrt(num / den);
  };
  const omegaFor = (betaL: number): number => Math.sqrt(EI / rhoA) * (betaL / L) ** 2;

  it("equals the static stiffness at omega = 0 and tends to it at low frequency", () => {
    expect(relDiff(exactBeamDynamicStiffness(EI, rhoA, L, 0), Kxy())).toBe(0);
    expect(relDiff(exactBeamDynamicStiffness(EI, rhoA, L, omegaFor(0.05)), Kxy())).toBeLessThanOrEqual(1e-5);
  });

  it("equals K - w^2 M to 1e-4 at beta L = 0.3", () => {
    const w = omegaFor(0.3);
    const K = Kxy();
    const M = Mxy();
    const approx = K.map((k, i) => k - w * w * M[i]);
    const e = relDiff(exactBeamDynamicStiffness(EI, rhoA, L, w), approx);
    expect(e).toBeLessThanOrEqual(1e-4);
  });
});
