// Shared helpers for the locked acceptance tests of review unit "machine-mechanics"
// (docs/plans/machine.md section 6.1). Everything here is independent of the code under test:
// closed forms, model builders made of plain data, and small numeric utilities.
import type { CTensor } from "../../../src/contracts";
import type {
  Dof,
  DofMask,
  FrameMaterial,
  FrameModel,
  FrameNode,
  NodeDof,
  Rows,
  Vec3,
} from "../../../src/machine/mechanics";

/** Test rod of section 6.1: steel, E = 200e9, rho = 7850, lossFactor = 0, d = 2 mm, L = 0.2 m. */
export const STEEL: FrameMaterial = { E: 200e9, rho: 7850, lossFactor: 0 };
export const ROD_D = 2e-3;
export const ROD_L = 0.2;

export const FREE: DofMask = [false, false, false, false, false, false];
export const FIXED: DofMask = [true, true, true, true, true, true];

/** A mask that fixes every dof except the ones listed. */
export function onlyFree(...dofs: Dof[]): DofMask {
  const m = [true, true, true, true, true, true];
  for (const d of dofs) m[d] = false;
  return [m[0], m[1], m[2], m[3], m[4], m[5]];
}

export function at(node: number, dof: Dof): NodeDof {
  return { node, dof };
}

export function node(x: number, y: number, z: number, fixed?: DofMask): FrameNode {
  const pos: Vec3 = [x, y, z];
  return fixed ? { pos, fixed } : { pos };
}

/** Round rod section, closed forms: A = pi d^2/4, I = pi d^4/64, J = pi d^4/32. */
export function section(d: number): { A: number; I: number; J: number } {
  return { A: (Math.PI * d * d) / 4, I: (Math.PI * d ** 4) / 64, J: (Math.PI * d ** 4) / 32 };
}

/** A FrameModel with every list empty unless given. `keep` defaults to "all". */
export function frameModel(p: Partial<FrameModel> & Pick<FrameModel, "nodes">): FrameModel {
  return {
    beams: [],
    masses: [],
    springs: [],
    dampers: [],
    ties: [],
    followers: [],
    drivers: [],
    sensors: [],
    keep: "all",
    ...p,
  };
}

export function logspace(lo: number, hi: number, n: number): number[] {
  const a = Math.log(lo);
  const b = Math.log(hi);
  return Array.from({ length: n }, (_, i) => Math.exp(a + ((b - a) * i) / (n - 1)));
}

// ---------------------------------------------------------------- complex numbers

export interface Cx {
  re: number;
  im: number;
}
export const cx = (re: number, im = 0): Cx => ({ re, im });
export const cadd = (a: Cx, b: Cx): Cx => cx(a.re + b.re, a.im + b.im);
export const csub = (a: Cx, b: Cx): Cx => cx(a.re - b.re, a.im - b.im);
export const cmul = (a: Cx, b: Cx): Cx => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const cdiv = (a: Cx, b: Cx): Cx => {
  const d = b.re * b.re + b.im * b.im;
  return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const cabs = (a: Cx): number => Math.hypot(a.re, a.im);

/** Entry of a row-major CTensor. The number of indices must equal the rank. */
export function entry(t: CTensor, ...idx: number[]): Cx {
  if (idx.length !== t.shape.length) throw new Error(`entry: rank ${t.shape.length}, got ${idx.length} indices`);
  let off = 0;
  for (let k = 0; k < idx.length; k++) {
    if (idx[k] < 0 || idx[k] >= t.shape[k]) throw new Error(`entry: index ${idx[k]} out of range on axis ${k}`);
    off = off * t.shape[k] + idx[k];
  }
  return cx(t.re[off], t.im[off]);
}

/** relErr(a, b) = sqrt(sum |a - b|^2) / sqrt(sum |b|^2) over two lists of complex numbers. */
export function relErrList(a: readonly Cx[], b: readonly Cx[]): number {
  if (a.length !== b.length) throw new Error("relErrList: length mismatch");
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i].re - b[i].re) ** 2 + (a[i].im - b[i].im) ** 2;
    den += b[i].re ** 2 + b[i].im ** 2;
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

/** relErr over all entries of two CTensors of equal shape. */
export function relErrTensor(a: CTensor, b: CTensor): number {
  if (a.shape.length !== b.shape.length || a.shape.some((s, i) => s !== b.shape[i])) {
    throw new Error(`relErrTensor: shape [${a.shape.join(",")}] against [${b.shape.join(",")}]`);
  }
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    num += (a.re[i] - b.re[i]) ** 2 + (a.im[i] - b.im[i]) ** 2;
    den += b.re[i] ** 2 + b.im[i] ** 2;
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

/** Value of read-out row r for coordinates q (length n) and stage displacements y (default none). */
export function rowValue(rows: Rows, n: number, r: number, q: ArrayLike<number>, y?: ArrayLike<number>): number {
  let v = 0;
  for (let j = 0; j < n; j++) v += rows.q[r * n + j] * q[j];
  if (y && y.length > 0) {
    const nf = y.length;
    for (let j = 0; j < nf; j++) v += rows.y[r * nf + j] * y[j];
  }
  return v;
}

/** Solve a small dense real system A x = b (Gaussian elimination, partial pivoting). A is n x n row-major. */
export function denseSolve(A: readonly number[][], b: readonly number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
    [M[k], M[p]] = [M[p], M[k]];
    for (let i = k + 1; i < n; i++) {
      const f = M[i][k] / M[k][k];
      for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

/**
 * Independent port of the exact Euler-Bernoulli dynamic stiffness of Appendix A (dyn_beam),
 * dofs [w1, th1, w2, th2], undamped, omega > 0. Returns 4 x 4 rows.
 */
export function exactDynStiffnessRef(EI: number, rhoA: number, L: number, omega: number): number[][] {
  const b = ((rhoA * omega * omega) / EI) ** 0.25;
  const row = (x: number, d: number): number[] => {
    const c = Math.cos(b * x);
    const s = Math.sin(b * x);
    const ch = Math.cosh(b * x);
    const sh = Math.sinh(b * x);
    const rows = [
      [c, s, ch, sh],
      [-b * s, b * c, b * sh, b * ch],
      [-b * b * c, -b * b * s, b * b * ch, b * b * sh],
      [b ** 3 * s, -(b ** 3) * c, b ** 3 * sh, b ** 3 * ch],
    ];
    return rows[d];
  };
  const Phi = [row(0, 0), row(0, 1), row(L, 0), row(L, 1)];
  const F = [row(0, 3), row(0, 2).map((v) => -v), row(L, 3).map((v) => -v), row(L, 2)].map((r) => r.map((v) => EI * v));
  // D = F Phi^-1  <=>  Phi^T D^T = F^T: solve column by column.
  const PhiT = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => Phi[j][i]));
  const D: number[][] = [[], [], [], []];
  for (let i = 0; i < 4; i++) {
    const di = denseSolve(PhiT, F[i]); // row i of D
    for (let j = 0; j < 4; j++) D[i][j] = di[j];
  }
  return D;
}

/**
 * Least-squares fit of y[k] = a sin(omega k dt) + b cos(omega k dt) over k in [from, to).
 * For an input sin(omega t) the complex gain is a + i b.
 */
export function fitSine(y: ArrayLike<number>, from: number, to: number, omega: number, dt: number): Cx {
  let ss = 0;
  let sc = 0;
  let cc = 0;
  let ys = 0;
  let yc = 0;
  for (let k = from; k < to; k++) {
    const s = Math.sin(omega * k * dt);
    const c = Math.cos(omega * k * dt);
    ss += s * s;
    sc += s * c;
    cc += c * c;
    ys += y[k] * s;
    yc += y[k] * c;
  }
  const det = ss * cc - sc * sc;
  return cx((ys * cc - yc * sc) / det, (yc * ss - ys * sc) / det);
}

// ---------------------------------------------------------------- shared models

/**
 * MECH-06 lumped chain: 4 nodes with dof 0 free (masses 0.02 .. 0.05 kg), springs to ground and between
 * neighbours (50 .. 500 N/m), dampers to ground giving damping ratios 0.1 .. 1 on each diagonal, one follower
 * (source node 0, stage on node 4, spring 40 N/m from the stage to node 2, gain 2.5, lag 4 ms).
 * Driver on node 0; sensors on nodes 0..3; keep dof 0 of nodes 0..3.
 *
 * With `extra` (MECH-08) three more followers are added: one that shares source node 0 and has no lag
 * (its stage also joined by a damper, so cq != 0), one with two lags, and one whose stage reaches node 2
 * through a condensed intermediate node with mass (so mq != 0 after Guyan condensation).
 */
export function chainModel(extra: boolean): FrameModel {
  const masses = [0.02, 0.03, 0.04, 0.05];
  const ground = [300, 150, 500, 80];
  const between = [200, 100, 50]; // 0-1, 1-2, 2-3
  const zeta = [0.1, 0.3, 0.6, 1.0];
  const kStage = 40;
  const kDiag = ground.slice();
  between.forEach((k, i) => {
    kDiag[i] += k;
    kDiag[i + 1] += k;
  });
  kDiag[2] += kStage;

  const nodes: FrameNode[] = [0, 1, 2, 3].map((i) => node(0.05 * i, 0, 0, onlyFree(0)));
  nodes.push(node(0.1, 0.05, 0, onlyFree(0))); // node 4: stage of follower f0
  const m = masses.map((mass, i) => ({ node: i, mass }));
  const springs: { a: NodeDof; b?: NodeDof; k: number }[] = ground.map((k, i) => ({ a: at(i, 0), k }));
  between.forEach((k, i) => springs.push({ a: at(i, 0), b: at(i + 1, 0), k }));
  springs.push({ a: at(4, 0), b: at(2, 0), k: kStage });
  const dampers: { a: NodeDof; b?: NodeDof; c: number }[] = masses.map((mass, i) => ({
    a: at(i, 0),
    c: 2 * zeta[i] * Math.sqrt(kDiag[i] * mass),
  }));
  const followers: { id: string; stage: NodeDof; source: NodeDof; gain: number; lags: number[] }[] = [
    { id: "f0", stage: at(4, 0), source: at(0, 0), gain: 2.5, lags: [4e-3] },
  ];

  if (extra) {
    nodes.push(node(0.15, 0.05, 0, onlyFree(0))); // 5: stage of f1
    nodes.push(node(0.05, 0.05, 0, onlyFree(0))); // 6: stage of f2
    nodes.push(node(0.2, 0.05, 0, onlyFree(0))); // 7: stage of f3
    nodes.push(node(0.2, 0.1, 0, onlyFree(0))); // 8: intermediate node, condensed
    followers.push({ id: "f1", stage: at(5, 0), source: at(0, 0), gain: 1.2, lags: [] });
    springs.push({ a: at(5, 0), b: at(3, 0), k: 30 });
    dampers.push({ a: at(5, 0), b: at(3, 0), c: 0.2 });
    followers.push({ id: "f2", stage: at(6, 0), source: at(1, 0), gain: -0.8, lags: [2e-3, 5e-4] });
    springs.push({ a: at(6, 0), b: at(1, 0), k: 25 });
    followers.push({ id: "f3", stage: at(7, 0), source: at(3, 0), gain: 1.6, lags: [4e-3] });
    springs.push({ a: at(7, 0), b: at(8, 0), k: 20 });
    springs.push({ a: at(8, 0), b: at(2, 0), k: 60 });
    m.push({ node: 8, mass: 0.005 });
  }

  return frameModel({
    nodes,
    masses: m,
    springs,
    dampers,
    followers,
    drivers: [{ at: at(0, 0), forcePerUnit: 1 }],
    sensors: [0, 1, 2, 3].map((i) => ({ terms: [{ at: at(i, 0), coef: 1 }] })),
    keep: [0, 1, 2, 3].map((i) => at(i, 0)),
  });
}
