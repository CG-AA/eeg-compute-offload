// Craig-Bampton stick superelement (docs/plans/machine.md 4.5). Everything here is in the beam's LOCAL axes.
// A chain of nEl equal sub-elements; boundary dofs are the end dofs that are not released, interior dofs are the
// interior nodes (6 each) plus the released end dofs. With no kept mode this is static (Guyan) condensation.
import { MechanicsError } from "../errors";
import { cholSolve, symEigGen } from "../num";
import type { DofMask, Vec3 } from "../types";
import { elementLoad, elementMatrices } from "./beam";
import type { ElementProps } from "./beam";
import { congruence, subMatrix, transposeApply } from "./dense";

export interface SuperElementSpec {
  readonly id: string;
  readonly props: ElementProps;
  readonly L: number;
  readonly nEl: number;
  readonly releaseA?: DofMask;
  readonly releaseB?: DofMask;
  /** Axial tension for the geometric stiffness of every sub-element (0 = none). */
  readonly N: number;
  /** Uniform load per length in local axes (gravity); omitted = none. */
  readonly qLocal?: Vec3;
  /** Material damping: C = dampingFactor * K_elastic. */
  readonly dampingFactor: number;
  /** Keep internal modes below this frequency [Hz]; at most maxModes, lowest first. */
  readonly keepBelowHz: number;
  readonly maxModes: number;
  /** false: skip the internal eigenproblem (no kept mode, firstResonanceHz NaN). Used by the static gravity pass. Default true. */
  readonly modes?: boolean;
}

export interface SuperElement {
  /** Number of kept internal modes; the element size is 12 + nModes. */
  readonly nModes: number;
  readonly size: number;
  /** Over [end a (6 local), end b (6 local), kept mode amplitudes]. Released end dofs have zero rows and columns. */
  readonly K: Float64Array;
  readonly M: Float64Array;
  readonly C: Float64Array;
  /** Load vector (gravity) over the same coordinates. */
  readonly f: Float64Array;
  /** Interior display nodes: nEl - 1. */
  readonly nDisp: number;
  /** Local translations of the interior nodes, [3 nDisp x size]. */
  readonly display: Float64Array;
  /** Frequencies of the kept modes [Hz]. */
  readonly modeFreqHz: Float64Array;
  /** Lowest internal (ends held) frequency [Hz]. Infinity when rho = 0. */
  readonly firstResonanceHz: number;
  /** Local translations of the interior nodes in the lowest internal mode, length 3 nDisp; null when there is none. */
  readonly firstModeDisplay: Float64Array | null;
}

const NO_RELEASE: DofMask = [false, false, false, false, false, false];

export function buildSuperElement(spec: SuperElementSpec): SuperElement {
  const nEl = spec.nEl;
  if (!Number.isInteger(nEl) || nEl < 1) throw new MechanicsError("bad-beam", `beam ${spec.id}: nEl must be a positive integer, got ${nEl}`);
  const h = spec.L / nEl;
  const nC = 6 * (nEl + 1);
  const Kc = new Float64Array(nC * nC);
  const Kec = new Float64Array(nC * nC);
  const Mc = new Float64Array(nC * nC);
  const fc = new Float64Array(nC);
  const el = elementMatrices(spec.props, h, spec.N);
  const fe = spec.qLocal ? elementLoad(spec.qLocal, h) : null;
  for (let s = 0; s < nEl; s++) {
    const o = 6 * s;
    for (let i = 0; i < 12; i++) {
      const row = (o + i) * nC + o;
      for (let j = 0; j < 12; j++) {
        const k = el.K[i * 12 + j];
        Kec[row + j] += k;
        Kc[row + j] += k + el.Kg[i * 12 + j];
        Mc[row + j] += el.M[i * 12 + j];
      }
      if (fe) fc[o + i] += fe[i];
    }
  }

  // Boundary (chain index, local end index) and interior chain indices.
  const relA = spec.releaseA ?? NO_RELEASE;
  const relB = spec.releaseB ?? NO_RELEASE;
  const bIdx: number[] = [];
  const bEnd: number[] = [];
  const iIdx: number[] = [];
  for (let d = 0; d < 6; d++) (relA[d] ? iIdx : bIdx).push(d);
  for (let d = 0; d < 6; d++) if (!relA[d]) bEnd.push(d);
  for (let c = 6; c < 6 * nEl; c++) iIdx.push(c);
  for (let d = 0; d < 6; d++) {
    if (relB[d]) iIdx.push(6 * nEl + d);
    else {
      bIdx.push(6 * nEl + d);
      bEnd.push(6 + d);
    }
  }
  const nb = bIdx.length;
  const ni = iIdx.length;

  let Psi: Float64Array = new Float64Array(0); // [ni x nb]
  let values: Float64Array = new Float64Array(0);
  let vectors: Float64Array = new Float64Array(0); // [ni x ni], columns
  let firstResonanceHz = Infinity;
  if (ni > 0) {
    const Kii = subMatrix(Kc, nC, iIdx, iIdx);
    const Kib = subMatrix(Kc, nC, iIdx, bIdx);
    try {
      Psi = cholSolve(Kii, ni, Kib, nb);
    } catch (e) {
      if (e instanceof MechanicsError && e.code === "not-positive-definite") {
        throw new MechanicsError("mechanism", `beam ${spec.id}: the interior of the stick is not stable (released dofs without stiffness, or buckled)`);
      }
      throw e;
    }
    for (let k = 0; k < Psi.length; k++) Psi[k] = -Psi[k];
    if (spec.props.rho > 0 && spec.modes !== false) {
      const Mii = subMatrix(Mc, nC, iIdx, iIdx);
      ({ values, vectors } = symEigGen(Kii, Mii, ni));
    }
  }
  if (spec.modes === false) firstResonanceHz = NaN;
  else if (spec.props.rho > 0) {
    if (nEl >= 2 && values.length > 0) firstResonanceHz = Math.sqrt(Math.max(values[0], 0)) / (2 * Math.PI);
    else {
      // No interior node to resolve a stick mode: use a four-element chain with the same ends for the frequency.
      firstResonanceHz = buildSuperElement({ ...spec, nEl: 4, qLocal: undefined, dampingFactor: 0, keepBelowHz: 0 }).firstResonanceHz;
    }
  }

  // Kept modes: lowest first, below keepBelowHz, at most maxModes.
  const wMax = 2 * Math.PI * spec.keepBelowHz;
  const kept: number[] = [];
  for (let j = 0; j < values.length && kept.length < spec.maxModes; j++) {
    if (values[j] < wMax * wMax) kept.push(j);
  }
  const nm = kept.length;
  const size = 12 + nm;

  // T12: chain dofs from [end a (6), end b (6), kept modes]; released end columns stay zero.
  const T = new Float64Array(nC * size);
  for (let p = 0; p < nb; p++) T[bIdx[p] * size + bEnd[p]] = 1;
  for (let p = 0; p < ni; p++) {
    const row = iIdx[p] * size;
    for (let q = 0; q < nb; q++) T[row + bEnd[q]] = Psi[p * nb + q];
    for (let j = 0; j < nm; j++) T[row + 12 + j] = vectors[p * ni + kept[j]];
  }

  const K = congruence(T, nC, size, Kc);
  const M = congruence(T, nC, size, Mc);
  const C = spec.dampingFactor > 0 ? congruence(T, nC, size, Kec) : new Float64Array(size * size);
  if (spec.dampingFactor > 0) for (let k = 0; k < C.length; k++) C[k] *= spec.dampingFactor;
  // Exact Craig-Bampton form of the mode block: K = w^2, M = 1, no stiffness coupling.
  for (let j = 0; j < nm; j++) {
    const r = 12 + j;
    for (let c = 0; c < size; c++) {
      K[r * size + c] = 0;
      K[c * size + r] = 0;
      if (c >= 12) {
        M[r * size + c] = c === r ? 1 : 0;
        M[c * size + r] = c === r ? 1 : 0;
      }
    }
    K[r * size + r] = values[kept[j]];
  }
  const f = transposeApply(T, nC, size, fc);

  const nDisp = nEl - 1;
  const display = new Float64Array(3 * nDisp * size);
  for (let k = 0; k < nDisp; k++) {
    for (let c = 0; c < 3; c++) {
      const src = (6 * (k + 1) + c) * size;
      display.set(T.subarray(src, src + size), (3 * k + c) * size);
    }
  }
  let firstModeDisplay: Float64Array | null = null;
  if (values.length > 0 && nDisp > 0) {
    firstModeDisplay = new Float64Array(3 * nDisp);
    // Interior node k+1 has chain dofs 6 (k+1) .. 6 (k+1) + 5; they sit in iIdx right after the released dofs of end a.
    const offset = iIdx.indexOf(6);
    for (let k = 0; k < nDisp; k++) {
      for (let c = 0; c < 3; c++) firstModeDisplay[3 * k + c] = vectors[(offset + 6 * k + c) * ni];
    }
  }
  return {
    nModes: nm,
    size,
    K,
    M,
    C,
    f,
    nDisp,
    display,
    modeFreqHz: Float64Array.from(kept, (j) => Math.sqrt(Math.max(values[j], 0)) / (2 * Math.PI)),
    firstResonanceHz,
    firstModeDisplay,
  };
}
