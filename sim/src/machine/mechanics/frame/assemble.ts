// Assembly and reduction of a frame model to the operating system (docs/plans/machine.md 4.6).
//
// Spaces used here:
//   full    6 dofs per node (index 6 node + dof);
//   ind     the independent dofs: free and prescribed (follower stage) dofs, in full order; a tied dof is a
//           combination of ind dofs, a fixed dof is zero;
//   G       ind dofs followed by the kept internal-mode coordinates of the beams;
//   master  kept dofs (keep order), mode coordinates, prescribed dofs (follower order); the remaining free dofs
//           are condensed (Guyan): u_c = X u_master, X = -Kcc^-1 Kcm.
import { MechanicsError } from "../errors";
import { cholSolve } from "../num";
import type {
  Assembly,
  BeamInfo,
  Dof,
  FollowerTerm,
  FrameModel,
  LinearSystem,
  NodeDof,
  Vec3,
} from "../types";
import { endTransform, rotation } from "./beam";
import type { ElementProps } from "./beam";
import { apply, congruence, matMul, subMatrix, symmetrise, transposeApply } from "./dense";
import { rodSection } from "./section";
import { buildSuperElement } from "./superelement";
import type { SuperElement } from "./superelement";

/** Per-beam data kept for recovery (frame/recover.ts). All arrays are owned by the assembly. */
export interface BeamInternal {
  readonly a: number;
  readonly b: number;
  readonly diameter: number;
  /** Global to local rotation, rows are the local axes. */
  readonly R: Float64Array;
  /** 12 x 12: global dofs of nodes [a, b] to local end dofs. */
  readonly G12: Float64Array;
  /** 12 x 12 local condensed stiffness (elastic plus geometric) for force recovery. */
  readonly Kloc: Float64Array;
  /** End forces under gravity alone, local, 12. */
  readonly staticEnd: Float64Array;
  readonly nDisp: number;
  /** Index of this beam's first display point in Assembly.displayPoints. */
  readonly displayStart: number;
  /** Global translations of the display points, [3 nDisp x (12 + nModes)] over [node a (6), node b (6), modes]. */
  readonly displayGlobal: Float64Array;
  readonly nModes: number;
  /** Coordinate index in the operating system of each kept mode, -1 if it was dropped. */
  readonly modeQ: Int32Array;
  readonly firstResonanceHz: number;
  /** Global translations of the display points in the lowest internal mode, 3 nDisp; null if none. */
  readonly firstModeGlobal: Float64Array | null;
}

export interface AssemblyInternal {
  readonly beams: readonly BeamInternal[];
  /** Full dof -> ind terms (CSR): u_full[d] = sum termCoef[t] u_ind[termInd[t]], t in [termStart[d], termStart[d+1]). */
  readonly termStart: Int32Array;
  readonly termInd: Int32Array;
  readonly termCoef: Float64Array;
  readonly nInd: number;
  /** Ind indices of the condensed dofs, and their stiffness and mass blocks (modes of the guide). */
  readonly condensed: Int32Array;
  readonly Kcc: Float64Array;
  readonly Mcc: Float64Array;
}

const FREE = 0;
const FIXED = 1;
const PRESCRIBED = 2;
const TIED = 3;

function fail(code: string, message: string): never {
  throw new MechanicsError(code, message);
}

function rethrowMechanism(e: unknown, what: string): never {
  if (e instanceof MechanicsError && e.code === "not-positive-definite") fail("mechanism", `${what} is not positive definite: the model has a mechanism (${e.message})`);
  throw e;
}

/** Builds the operating system. Throws MechanicsError on an ill-posed model (4.6). */
export function assemble(model: FrameModel): Assembly {
  const nNodes = model.nodes.length;
  const nFull = 6 * nNodes;
  const dofIndex = (nd: NodeDof, what: string): number => {
    if (!Number.isInteger(nd.node) || nd.node < 0 || nd.node >= nNodes) fail("bad-index", `${what}: node ${nd.node} is out of range (0 .. ${nNodes - 1})`);
    if (!Number.isInteger(nd.dof) || nd.dof < 0 || nd.dof > 5) fail("bad-index", `${what}: dof ${nd.dof} is out of range (0 .. 5)`);
    return 6 * nd.node + nd.dof;
  };
  const nodeIndex = (i: number, what: string): number => {
    if (!Number.isInteger(i) || i < 0 || i >= nNodes) fail("bad-index", `${what}: node ${i} is out of range (0 .. ${nNodes - 1})`);
    return i;
  };
  model.nodes.forEach((n, i) => {
    if (!n.pos.every(Number.isFinite)) fail("bad-model", `node ${i}: position is not finite`);
  });

  // ---- Indices, damping reference, beam geometry.
  const anyLoss = model.beams.some((b) => b.material.lossFactor > 0);
  if (anyLoss && !(model.dampingRefHz !== undefined && model.dampingRefHz > 0 && Number.isFinite(model.dampingRefHz))) {
    fail("damping-reference", "a beam material has a positive loss factor but dampingRefHz is missing or not positive");
  }
  const geo = model.beams.map((bm, k) => {
    const what = `beam ${k} (${bm.id})`;
    nodeIndex(bm.a, what);
    nodeIndex(bm.b, what);
    if (!(bm.diameter > 0) || !Number.isFinite(bm.diameter)) fail("bad-beam", `${what}: diameter must be finite and > 0`);
    if (!(bm.material.E > 0) || !(bm.material.rho >= 0)) fail("bad-beam", `${what}: E must be > 0 and rho >= 0`);
    const pa = model.nodes[bm.a].pos;
    const pb = model.nodes[bm.b].pos;
    const oa = bm.offsetA ?? [0, 0, 0];
    const ob = bm.offsetB ?? [0, 0, 0];
    const ea: Vec3 = [pa[0] + oa[0], pa[1] + oa[1], pa[2] + oa[2]];
    const eb: Vec3 = [pb[0] + ob[0], pb[1] + ob[1], pb[2] + ob[2]];
    const L = Math.hypot(eb[0] - ea[0], eb[1] - ea[1], eb[2] - ea[2]);
    if (!(L >= 1e-9)) fail("zero-length", `${what} is shorter than 1e-9 m (${L})`);
    return { ea, eb, L, R: rotation(ea, eb) };
  });
  model.masses.forEach((m, k) => nodeIndex(m.node, `mass ${k}`));
  model.springs.forEach((s, k) => {
    dofIndex(s.a, `spring ${k}`);
    if (s.b) dofIndex(s.b, `spring ${k}`);
  });
  model.dampers.forEach((s, k) => {
    dofIndex(s.a, `damper ${k}`);
    if (s.b) dofIndex(s.b, `damper ${k}`);
  });
  model.drivers.forEach((d, k) => dofIndex(d.at, `driver ${k}`));
  model.sensors.forEach((s, k) => s.terms.forEach((t) => dofIndex(t.at, `sensor ${k}`)));

  // ---- Classes of dofs.
  const status = new Uint8Array(nFull);
  model.nodes.forEach((n, i) => {
    if (n.fixed) for (let d = 0; d < 6; d++) if (n.fixed[d]) status[6 * i + d] = FIXED;
  });
  const stageDof = model.followers.map((f, k) => {
    const what = `follower ${k} (${f.id})`;
    const s = dofIndex(f.stage, what);
    dofIndex(f.source, what);
    if (status[s] === FIXED) fail("stage-conflict", `${what}: the stage dof is fixed`);
    if (status[s] === PRESCRIBED) fail("stage-conflict", `${what}: the stage dof is already the stage of another follower`);
    status[s] = PRESCRIBED;
    return s;
  });
  const tieSlave = model.ties.map((t, k) => {
    const s = dofIndex(t.slave, `tie ${k}`);
    if (status[s] === FIXED) fail("tie-conflict", `tie ${k}: the slave dof is fixed`);
    if (status[s] === PRESCRIBED) fail("stage-conflict", `tie ${k}: the slave dof is a follower stage`);
    if (status[s] === TIED) fail("tie-conflict", `tie ${k}: the slave dof is already tied`);
    status[s] = TIED;
    return s;
  });
  model.ties.forEach((t, k) => {
    for (const term of t.terms) {
      const m = dofIndex(term.master, `tie ${k}`);
      if (status[m] === TIED) fail("tie-conflict", `tie ${k}: a master dof is the slave of a tie`);
      if (status[m] === FIXED) fail("tie-conflict", `tie ${k}: a master dof is fixed (a master must be free or prescribed)`);
    }
  });
  let keepDofs: number[];
  if (model.keep === "all") {
    keepDofs = [];
    for (let d = 0; d < nFull; d++) if (status[d] === FREE) keepDofs.push(d);
  } else {
    const seen = new Set<number>();
    keepDofs = model.keep.map((nd, k) => {
      const d = dofIndex(nd, `keep ${k}`);
      if (status[d] === PRESCRIBED) fail("stage-conflict", `keep ${k}: dof ${nd.dof} of node ${nd.node} is a follower stage`);
      if (status[d] !== FREE) fail("keep-conflict", `keep ${k}: dof ${nd.dof} of node ${nd.node} is not free`);
      if (seen.has(d)) fail("keep-conflict", `keep ${k}: dof ${nd.dof} of node ${nd.node} is listed twice`);
      seen.add(d);
      return d;
    });
  }

  // ---- Ind numbering and full -> ind terms.
  const indOf = new Int32Array(nFull).fill(-1);
  const indDof: number[] = [];
  for (let d = 0; d < nFull; d++) {
    if (status[d] === FREE || status[d] === PRESCRIBED) {
      indOf[d] = indDof.length;
      indDof.push(d);
    }
  }
  const nInd = indDof.length;
  const slaveTerms = new Map<number, { ind: number; coef: number }[]>();
  model.ties.forEach((t, k) => {
    slaveTerms.set(
      tieSlave[k],
      t.terms.map((term) => ({ ind: indOf[6 * term.master.node + term.master.dof], coef: term.coef })),
    );
  });
  const termStart = new Int32Array(nFull + 1);
  const termIndList: number[] = [];
  const termCoefList: number[] = [];
  for (let d = 0; d < nFull; d++) {
    termStart[d] = termIndList.length;
    if (indOf[d] >= 0) {
      termIndList.push(indOf[d]);
      termCoefList.push(1);
    } else if (status[d] === TIED) {
      for (const t of slaveTerms.get(d) ?? []) {
        termIndList.push(t.ind);
        termCoefList.push(t.coef);
      }
    }
  }
  termStart[nFull] = termIndList.length;
  const termInd = Int32Array.from(termIndList);
  const termCoef = Float64Array.from(termCoefList);

  /** Scatter a square element matrix Ke [s x s] whose local index e lives on global (G) terms of `map(e)`. */
  const scatter = (target: Float64Array, nG: number, Ke: Float64Array, s: number, gIdx: Int32Array[], gCoef: Float64Array[]): void => {
    for (let i = 0; i < s; i++) {
      const gi = gIdx[i];
      const ci = gCoef[i];
      if (gi.length === 0) continue;
      for (let j = 0; j < s; j++) {
        const k = Ke[i * s + j];
        if (k === 0) continue;
        const gj = gIdx[j];
        const cj = gCoef[j];
        for (let p = 0; p < gi.length; p++) {
          const row = gi[p] * nG;
          const v = ci[p] * k;
          for (let q = 0; q < gj.length; q++) target[row + gj[q]] += v * cj[q];
        }
      }
    }
  };
  const dofTerms = (d: number): [Int32Array, Float64Array] => [termInd.subarray(termStart[d], termStart[d + 1]), termCoef.subarray(termStart[d], termStart[d + 1])];
  const scatterVec = (target: Float64Array, f: ArrayLike<number>, gIdx: Int32Array[], gCoef: Float64Array[]): void => {
    for (let i = 0; i < f.length; i++) {
      if (f[i] === 0) continue;
      for (let p = 0; p < gIdx[i].length; p++) target[gIdx[i][p]] += gCoef[i][p] * f[i];
    }
  };
  const beamMap = (a: number, b: number, modeG0: number, nModes: number): [Int32Array[], Float64Array[]] => {
    const idx: Int32Array[] = [];
    const coef: Float64Array[] = [];
    for (let e = 0; e < 12; e++) {
      const [ti, tc] = dofTerms(e < 6 ? 6 * a + e : 6 * b + e - 6);
      idx.push(ti);
      coef.push(tc);
    }
    for (let j = 0; j < nModes; j++) {
      idx.push(Int32Array.of(modeG0 + j));
      coef.push(Float64Array.of(1));
    }
    return [idx, coef];
  };
  /** Global element: Gx^T S Gx with Gx = blockdiag(G12, I). */
  const globalBlock = (G12: Float64Array, S: Float64Array, size: number): Float64Array => {
    const Gx = new Float64Array(size * size);
    for (let i = 0; i < 12; i++) Gx.set(G12.subarray(12 * i, 12 * i + 12), i * size);
    for (let j = 12; j < size; j++) Gx[j * size + j] = 1;
    return congruence(Gx, size, size, S);
  };
  const globalLoad = (G12: Float64Array, f: Float64Array): Float64Array => {
    const out = new Float64Array(f.length);
    out.set(transposeApply(G12, 12, 12, f.subarray(0, 12)));
    out.set(f.subarray(12), 12);
    return out;
  };
  const springPair = (target: Float64Array, nG: number, a: NodeDof, b: NodeDof | undefined, k: number): void => {
    const da = 6 * a.node + a.dof;
    if (b) {
      const db = 6 * b.node + b.dof;
      const [ia, ca] = dofTerms(da);
      const [ib, cb] = dofTerms(db);
      scatter(target, nG, Float64Array.of(k, -k, -k, k), 2, [ia, ib], [ca, cb]);
    } else {
      const [ia, ca] = dofTerms(da);
      scatter(target, nG, Float64Array.of(k), 1, [ia], [ca]);
    }
  };
  const propsOf = (k: number): ElementProps => {
    const bm = model.beams[k];
    const { A, I, J } = rodSection(bm.diameter);
    const nu = bm.material.nu ?? 0.3;
    return { E: bm.material.E, G: bm.material.E / (2 * (1 + nu)), rho: bm.material.rho, A, I, J };
  };

  // ---- Gravity: first pass with one element per beam, prescribed dofs at zero.
  const staticU = new Float64Array(nFull);
  const staticAxial = new Float64Array(model.beams.length);
  const staticEnd: Float64Array[] = model.beams.map(() => new Float64Array(12));
  const G12s = model.beams.map((bm, k) => endTransform(geo[k].R, bm.offsetA, bm.offsetB));
  const g = model.gravity;
  if (g) {
    const Ks = new Float64Array(nInd * nInd);
    const fs = new Float64Array(nInd);
    const se0: SuperElement[] = model.beams.map((bm, k) => {
      const p = propsOf(k);
      const R = geo[k].R;
      const w = p.rho * p.A;
      const q: Vec3 = [
        w * (R[0] * g[0] + R[1] * g[1] + R[2] * g[2]),
        w * (R[3] * g[0] + R[4] * g[1] + R[5] * g[2]),
        w * (R[6] * g[0] + R[7] * g[1] + R[8] * g[2]),
      ];
      const se = buildSuperElement({
        id: bm.id,
        props: p,
        L: geo[k].L,
        nEl: 1,
        releaseA: bm.releaseA,
        releaseB: bm.releaseB,
        N: 0,
        qLocal: q,
        dampingFactor: 0,
        keepBelowHz: 0,
        maxModes: 0,
        modes: false,
      });
      const [idx, coef] = beamMap(bm.a, bm.b, 0, 0);
      scatter(Ks, nInd, globalBlock(G12s[k], se.K, 12), 12, idx, coef);
      scatterVec(fs, globalLoad(G12s[k], se.f), idx, coef);
      return se;
    });
    for (const s of model.springs) springPair(Ks, nInd, s.a, s.b, s.k);
    for (const m of model.masses) {
      for (let d = 0; d < 3; d++) {
        const [ti, tc] = dofTerms(6 * m.node + d);
        scatterVec(fs, [m.mass * g[d]], [ti], [tc]);
      }
    }
    const freeInd: number[] = [];
    for (let i = 0; i < nInd; i++) if (status[indDof[i]] === FREE) freeInd.push(i);
    const nf = freeInd.length;
    let uf: Float64Array;
    try {
      uf = cholSolve(subMatrix(Ks, nInd, freeInd, freeInd), nf, Float64Array.from(freeInd, (i) => fs[i]), 1);
    } catch (e) {
      rethrowMechanism(e, "the static stiffness under gravity");
    }
    const uInd = new Float64Array(nInd);
    freeInd.forEach((i, k) => (uInd[i] = uf[k]));
    for (let d = 0; d < nFull; d++) {
      let s = 0;
      for (let t = termStart[d]; t < termStart[d + 1]; t++) s += termCoef[t] * uInd[termInd[t]];
      staticU[d] = s;
    }
    model.beams.forEach((bm, k) => {
      const u12 = new Float64Array(12);
      u12.set(staticU.subarray(6 * bm.a, 6 * bm.a + 6));
      u12.set(staticU.subarray(6 * bm.b, 6 * bm.b + 6), 6);
      const ul = apply(G12s[k], 12, 12, u12);
      const f = apply(se0[k].K, 12, 12, ul);
      for (let i = 0; i < 12; i++) f[i] -= se0[k].f[i];
      staticEnd[k] = f;
      staticAxial[k] = (-f[0] + f[6]) / 2;
    });
  }

  // ---- Superelements of the operating model.
  const dampingRefHz = model.dampingRefHz ?? 0;
  const ses = model.beams.map((bm, k) => {
    const p = propsOf(k);
    return buildSuperElement({
      id: bm.id,
      props: p,
      L: geo[k].L,
      nEl: bm.nEl ?? 4,
      releaseA: bm.releaseA,
      releaseB: bm.releaseB,
      N: g ? staticAxial[k] : 0,
      dampingFactor: bm.material.lossFactor > 0 ? bm.material.lossFactor / (2 * Math.PI * dampingRefHz) : 0,
      keepBelowHz: model.keepModesBelowHz ?? 0,
      maxModes: model.maxModesPerBeam ?? 4,
    });
  });
  const modeG0: number[] = [];
  let nG = nInd;
  for (const se of ses) {
    modeG0.push(nG);
    nG += se.nModes;
  }
  const nModesAll = nG - nInd;

  const KG = new Float64Array(nG * nG);
  const MG = new Float64Array(nG * nG);
  const CG = new Float64Array(nG * nG);
  model.beams.forEach((bm, k) => {
    const se = ses[k];
    const [idx, coef] = beamMap(bm.a, bm.b, modeG0[k], se.nModes);
    scatter(KG, nG, globalBlock(G12s[k], se.K, se.size), se.size, idx, coef);
    scatter(MG, nG, globalBlock(G12s[k], se.M, se.size), se.size, idx, coef);
    scatter(CG, nG, globalBlock(G12s[k], se.C, se.size), se.size, idx, coef);
  });
  for (const m of model.masses) {
    const inertia = m.inertia ?? [0, 0, 0];
    for (let d = 0; d < 6; d++) {
      const v = d < 3 ? m.mass : inertia[d - 3];
      if (v === 0) continue;
      const [ti, tc] = dofTerms(6 * m.node + d);
      scatter(MG, nG, Float64Array.of(v), 1, [ti], [tc]);
    }
  }
  for (const s of model.springs) springPair(KG, nG, s.a, s.b, s.k);
  for (const s of model.dampers) springPair(CG, nG, s.a, s.b, s.c);

  // ---- Partition: masters = kept dofs, mode coordinates, prescribed dofs; the other free dofs are condensed.
  const keptG = keepDofs.map((d) => indOf[d]);
  const modeG = Array.from({ length: nModesAll }, (_, j) => nInd + j);
  const presG = stageDof.map((d) => indOf[d]);
  const masters = [...keptG, ...modeG, ...presG];
  const nk = keptG.length;
  const nMast = masters.length;
  const isMaster = new Uint8Array(nG);
  for (const m of masters) isMaster[m] = 1;
  const condensed: number[] = [];
  for (let i = 0; i < nInd; i++) if (!isMaster[i]) condensed.push(i);
  const nc = condensed.length;
  const masterPos = new Int32Array(nG).fill(-1);
  masters.forEach((m, i) => (masterPos[m] = i));
  const condPos = new Int32Array(nG).fill(-1);
  condensed.forEach((c, i) => (condPos[c] = i));

  const Kcc = subMatrix(KG, nG, condensed, condensed);
  const Mcc = subMatrix(MG, nG, condensed, condensed);
  let X: Float64Array = new Float64Array(0); // [nc x nMast]
  if (nc > 0) {
    try {
      X = cholSolve(Kcc, nc, subMatrix(KG, nG, condensed, masters), nMast);
    } catch (e) {
      rethrowMechanism(e, "the stiffness of the condensed dofs");
    }
    for (let i = 0; i < X.length; i++) X[i] = -X[i];
  }
  const reduce = (A: Float64Array, withXtAX: boolean): Float64Array => {
    const out = subMatrix(A, nG, masters, masters);
    if (nc === 0) return out;
    const AmcX = matMul(subMatrix(A, nG, masters, condensed), nMast, nc, X, nMast);
    if (!withXtAX) {
      for (let i = 0; i < out.length; i++) out[i] += AmcX[i];
    } else {
      const AccX = matMul(subMatrix(A, nG, condensed, condensed), nc, nc, X, nMast);
      // X^T (Acc X)
      const XtAX = new Float64Array(nMast * nMast);
      for (let p = 0; p < nc; p++) {
        for (let i = 0; i < nMast; i++) {
          const x = X[p * nMast + i];
          if (x === 0) continue;
          for (let j = 0; j < nMast; j++) XtAX[i * nMast + j] += x * AccX[p * nMast + j];
        }
      }
      for (let i = 0; i < nMast; i++) {
        for (let j = 0; j < nMast; j++) out[i * nMast + j] += AmcX[i * nMast + j] + AmcX[j * nMast + i] + XtAX[i * nMast + j];
      }
    }
    symmetrise(out, nMast);
    return out;
  };
  // K: Kmm + Kmc X is the exact Guyan reduction because Kcc X = -Kcm.
  const Km = reduce(KG, false);
  const Mm = reduce(MG, true);
  const Cm = reduce(CG, true);

  // ---- Drop mode coordinates whose coupling mass to the kept and prescribed dofs is negligible.
  let mKeptMax = 0;
  for (let i = 0; i < nk; i++) mKeptMax = Math.max(mKeptMax, Mm[i * nMast + i]);
  const dropTol = 1e-9 * Math.sqrt(mKeptMax);
  const qMasters: number[] = []; // master positions that become q
  for (let i = 0; i < nk; i++) qMasters.push(i);
  const modeKept = new Uint8Array(nModesAll);
  for (let j = 0; j < nModesAll; j++) {
    const col = nk + j;
    let s = 0;
    for (let r = 0; r < nMast; r++) {
      if (r >= nk && r < nk + nModesAll) continue;
      s += Mm[r * nMast + col] ** 2;
    }
    if (Math.sqrt(s) >= dropTol) {
      modeKept[j] = 1;
      qMasters.push(col);
    }
  }
  const yMasters = presG.map((_, k) => nk + nModesAll + k);
  const n = qMasters.length;
  const nfol = yMasters.length;
  const qOfMaster = new Int32Array(nMast).fill(-1);
  qMasters.forEach((m, i) => (qOfMaster[m] = i));

  const K = subMatrix(Km, nMast, qMasters, qMasters);
  const M = subMatrix(Mm, nMast, qMasters, qMasters);
  const C = subMatrix(Cm, nMast, qMasters, qMasters);

  // ---- Rows over masters for any full dof: u_full[d] = row . u_master.
  const masterRow = (d: number, out: Float64Array, scale: number): void => {
    for (let t = termStart[d]; t < termStart[d + 1]; t++) {
      const gi = termInd[t];
      const c = termCoef[t] * scale;
      if (masterPos[gi] >= 0) out[masterPos[gi]] += c;
      else {
        const p = condPos[gi] * nMast;
        for (let j = 0; j < nMast; j++) out[j] += c * X[p + j];
      }
    }
  };
  const splitRow = (row: Float64Array): { q: Float64Array; y: Float64Array } => ({
    q: Float64Array.from(qMasters, (m) => row[m]),
    y: Float64Array.from(yMasters, (m) => row[m]),
  });
  const rowNorm = (v: Float64Array): number => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

  // Sources: one per distinct follower source dof.
  const sourceOfDof = new Map<number, number>();
  const sources: Float64Array[] = [];
  const followers: FollowerTerm[] = model.followers.map((f, k) => {
    const d = 6 * f.source.node + f.source.dof;
    let s = sourceOfDof.get(d);
    if (s === undefined) {
      const row = new Float64Array(nMast);
      masterRow(d, row, 1);
      const { q, y } = splitRow(row);
      if (rowNorm(y) > 1e-9 * (rowNorm(q) + rowNorm(y))) {
        fail("source-conflict", `follower ${k} (${f.id}): its source moves with a follower stage, which the operating system cannot express`);
      }
      s = sources.length;
      sources.push(q);
      sourceOfDof.set(d, s);
    }
    if (!f.lags.every((t) => t > 0 && Number.isFinite(t))) fail("bad-follower", `follower ${k} (${f.id}): lag time constants must be finite and > 0`);
    const col = yMasters[k];
    return {
      source: s,
      gain: f.gain,
      lags: [...f.lags],
      kq: Float64Array.from(qMasters, (m) => Km[m * nMast + col]),
      cq: Float64Array.from(qMasters, (m) => Cm[m * nMast + col]),
      mq: Float64Array.from(qMasters, (m) => Mm[m * nMast + col]),
    };
  });

  // Drivers: force through the transposed transforms.
  const drivers = model.drivers.map((dr) => {
    const row = new Float64Array(nMast);
    masterRow(6 * dr.at.node + dr.at.dof, row, dr.forcePerUnit);
    return splitRow(row).q;
  });
  const sensors = model.sensors.map((sn, k) => {
    const row = new Float64Array(nMast);
    for (const t of sn.terms) masterRow(6 * t.at.node + t.at.dof, row, t.coef);
    const { q, y } = splitRow(row);
    if (rowNorm(y) > 1e-9 * (rowNorm(q) + rowNorm(y))) {
      fail("sensor-conflict", `sensor ${k}: it reads motion of a follower stage, which the operating system cannot express`);
    }
    return q;
  });

  const coordKind: ("primary" | "modal")[] = qMasters.map((m) => (m < nk ? "primary" : "modal"));
  const system: LinearSystem = { n, M, C, K, sources, followers, drivers, sensors, coordKind };

  // ---- Full nodal vector from the state.
  const Uq = new Float64Array(nFull * n);
  const Uy = new Float64Array(nFull * nfol);
  const row = new Float64Array(nMast);
  for (let d = 0; d < nFull; d++) {
    if (termStart[d] === termStart[d + 1]) continue;
    row.fill(0);
    masterRow(d, row, 1);
    for (let i = 0; i < n; i++) Uq[d * n + i] = row[qMasters[i]];
    for (let k = 0; k < nfol; k++) Uy[d * nfol + k] = row[yMasters[k]];
  }

  // ---- Coordinates, beams, display points.
  const modeOwner: { beam: number; mode: number }[] = [];
  ses.forEach((se, k) => {
    for (let j = 0; j < se.nModes; j++) modeOwner.push({ beam: k, mode: j });
  });
  const keptCoords: Assembly["keptCoords"] = qMasters.map((m) => {
    if (m < nk) {
      const d = keepDofs[m];
      return { kind: "primary" as const, at: { node: Math.floor(d / 6), dof: (d % 6) as Dof } };
    }
    const o = modeOwner[m - nk];
    return { kind: "modal" as const, beam: o.beam, mode: o.mode };
  });

  const displayPoints: Vec3[] = [];
  const beamInternals: BeamInternal[] = [];
  const beams: BeamInfo[] = model.beams.map((bm, k) => {
    const se = ses[k];
    const p = propsOf(k);
    const { ea, eb, L, R } = geo[k];
    const displayStart = displayPoints.length;
    for (let j = 1; j < se.nDisp + 1; j++) {
      const xi = j / (se.nDisp + 1);
      displayPoints.push([ea[0] + xi * (eb[0] - ea[0]), ea[1] + xi * (eb[1] - ea[1]), ea[2] + xi * (eb[2] - ea[2])]);
    }
    // Display rows: local -> global (R^T), node dofs through G12.
    const size = se.size;
    const rot = new Float64Array(3 * se.nDisp * size);
    for (let pnt = 0; pnt < se.nDisp; pnt++) {
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const r = R[j * 3 + i];
          if (r === 0) continue;
          const src = (3 * pnt + j) * size;
          const dst = (3 * pnt + i) * size;
          for (let c = 0; c < size; c++) rot[dst + c] += r * se.display[src + c];
        }
      }
    }
    const displayGlobal = new Float64Array(3 * se.nDisp * size);
    for (let r = 0; r < 3 * se.nDisp; r++) {
      for (let c = 0; c < 12; c++) {
        let s = 0;
        for (let e = 0; e < 12; e++) s += rot[r * size + e] * G12s[k][e * 12 + c];
        displayGlobal[r * size + c] = s;
      }
      for (let c = 12; c < size; c++) displayGlobal[r * size + c] = rot[r * size + c];
    }
    let firstModeGlobal: Float64Array | null = null;
    if (se.firstModeDisplay) {
      firstModeGlobal = new Float64Array(3 * se.nDisp);
      for (let pnt = 0; pnt < se.nDisp; pnt++) {
        for (let i = 0; i < 3; i++) {
          let s = 0;
          for (let j = 0; j < 3; j++) s += R[j * 3 + i] * se.firstModeDisplay[3 * pnt + j];
          firstModeGlobal[3 * pnt + i] = s;
        }
      }
    }
    const Kloc = new Float64Array(144);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) Kloc[i * 12 + j] = se.K[i * size + j];
    const modeQ = new Int32Array(se.nModes);
    for (let j = 0; j < se.nModes; j++) {
      const mpos = nk + (modeG0[k] - nInd) + j;
      modeQ[j] = modeKept[mpos - nk] ? qOfMaster[mpos] : -1;
    }
    beamInternals.push({
      a: bm.a,
      b: bm.b,
      diameter: bm.diameter,
      R,
      G12: G12s[k],
      Kloc,
      staticEnd: staticEnd[k],
      nDisp: se.nDisp,
      displayStart,
      displayGlobal,
      nModes: se.nModes,
      modeQ,
      firstResonanceHz: se.firstResonanceHz,
      firstModeGlobal,
    });
    const rel = (m: typeof bm.releaseA): boolean => !!m && (m[4] || m[5]);
    const nRel = (rel(bm.releaseA) ? 1 : 0) + (rel(bm.releaseB) ? 1 : 0);
    const kEff = nRel === 0 ? 0.5 : nRel === 1 ? 0.699 : 1;
    const EI = p.E * p.I;
    return {
      id: bm.id,
      length: L,
      EI,
      EA: p.E * p.A,
      mass: p.rho * p.A * L,
      firstResonanceHz: se.firstResonanceHz,
      eulerLoad: (Math.PI * Math.PI * EI) / (kEff * L) ** 2,
      staticAxial: staticAxial[k],
    };
  });

  const internal: AssemblyInternal = {
    beams: beamInternals,
    termStart,
    termInd,
    termCoef,
    nInd,
    condensed: Int32Array.from(condensed),
    Kcc,
    Mcc,
  };
  return { model, system, nFull, Uq, Uy, staticU, beams, keptCoords, displayPoints, internal };
}
