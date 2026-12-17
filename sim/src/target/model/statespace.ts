// State spaces, stability and diagnostics (plan 4.9, 4.14).
import { PAPER_FREQS_HZ } from "../../contracts";
import type { CTensor, DcmTable } from "../../contracts";
import { KINDS } from "./constants";
import { contractDelayMatrix, spmDelayMatrix } from "./delayMatrix";
import { TargetError } from "./errors";
import { iIdx, lineariseRates, vIdx } from "./jacobian";
import { knobValues } from "./knobs";
import { linksOf } from "./links";
import { eigvalsReal } from "./numerics";
import { rates } from "./rates";
import type { SlopeMode } from "./rates";
import { spmDelayCached } from "./spmDelay";
import type { SpmDelayResult } from "./spmDelay";
import { csdFromTransfer, spectralModel } from "./spectra";
import { validateTable } from "./table";
import { transferElementwise, transferSpm } from "./transfer";
import type { DelayGaps, Lin, SpmDelayInfo, Stability, StateSpace } from "./types";

/** Labels of the 8n SPM states: "r1.ss.v", "r1.ss.i", ... in SPM order (index r + n j). */
function spmStateLabels(n: number): string[] {
  const out = new Array<string>(8 * n);
  for (let j = 0; j < 8; j++) for (let r = 0; r < n; r++) out[r + n * j] = `r${r + 1}.${KINDS[j >> 1]}.${j % 2 === 0 ? "v" : "i"}`;
  return out;
}

/** SPM's delay operator for a table (order 256 by default; 0 = first-order operator). Cached. */
export function spmOperator(table: DcmTable, opts?: { order?: number; slope?: SlopeMode }): { lin: Lin; op: SpmDelayResult } {
  const lin = lineariseRates(table, rates(table, { slope: opts?.slope }));
  const D = spmDelayMatrix(table, lin.J);
  return { lin, op: spmDelayCached(lin, D, opts?.order) };
}

/** Throws unless the operator converged and is finite (plan D12). */
export function requireUsable(op: SpmDelayResult, allowUnconverged = false): void {
  if (!op.info.finite) throw new TargetError("spm-delay-not-finite", `SPM's delay operator is not finite (${op.info.outerIterations} outer iterations)`);
  if (!op.info.converged && !allowUnconverged) {
    throw new TargetError(
      "spm-delay-not-converged",
      `SPM's delay operator did not converge in ${op.info.outerIterations} outer iterations (spm_dcm_delay stops after 256 whether or not it met its tolerance)`,
    );
  }
}

/** Augmented state space for "lag": one lag state per non-self link, in link order (plan 4.9). */
function lagStateSpace(table: DcmTable): StateSpace {
  const R = rates(table);
  const lin = lineariseRates(table, R);
  const links = linksOf(table, R);
  const values = knobValues(table);
  const n = R.n;
  const N8 = lin.n;
  const delayed = links.map((l, i) => ({ l, i })).filter(({ l }) => l.kind !== "self");
  const N = N8 + delayed.length;
  const A = new Float64Array(N * N);
  for (let i = 0; i < N8; i++) for (let j = 0; j < N8; j++) A[i * N + j] = lin.J[i * N8 + j];
  const labels = spmStateLabels(n);
  delayed.forEach(({ l, i }, q) => {
    const tr = Math.floor(l.target / 4);
    const tk = l.target % 4;
    const sr = Math.floor(l.source / 4);
    const sk = l.source % 4;
    const row = iIdx(n, tr, tk);
    const col = vIdx(n, sr, sk);
    const rate = l.knob === undefined ? l.rate0 : l.rate0 * Math.exp(values[l.knob]);
    const g = rate / R.tau[tk];
    const z = N8 + q;
    A[row * N + col] -= g; // remove the instant coupling
    A[row * N + z] += g;
    A[z * N + col] = 1 / l.delay;
    A[z * N + z] = -1 / l.delay;
    labels.push(`lag:${i}`);
  });
  const U = lin.inputs;
  const M = lin.outputs;
  const B = new Float64Array(N * U);
  B.set(lin.B);
  const C = new Float64Array(M * N);
  for (let m = 0; m < M; m++) for (let j = 0; j < N8; j++) C[m * N + j] = lin.C[m * N8 + j];
  return { n: N, inputs: U, outputs: M, A, B, C, stateLabels: labels };
}

/** none: (J0, B, C); lag: augmented; spm: (Jd, Bd, C), throws if not converged unless allowUnconverged; pure: throws. */
export function stateSpace(table: DcmTable, opts?: { allowUnconverged?: boolean }): StateSpace {
  validateTable(table);
  const n = table.regions.length;
  switch (table.delayModel) {
    case "none": {
      const lin = lineariseRates(table, rates(table));
      return { n: lin.n, inputs: lin.inputs, outputs: lin.outputs, A: lin.J, B: lin.B, C: lin.C, stateLabels: spmStateLabels(n) };
    }
    case "lag":
      return lagStateSpace(table);
    case "spm": {
      const { lin, op } = spmOperator(table);
      requireUsable(op, opts?.allowUnconverged === true);
      return { n: lin.n, inputs: lin.inputs, outputs: lin.outputs, A: op.Jd.slice(), B: op.Bd.slice(), C: lin.C, stateLabels: spmStateLabels(n) };
    }
    default:
      throw new TargetError("unsupported-delay-model", 'delay model "pure" has no finite state space');
  }
}

/** Largest real part of the eigenvalues of the state space; all null for "pure". */
export function stability(table: DcmTable): Stability {
  validateTable(table);
  if (table.delayModel === "pure") return { maxRealEig: null, freqHz: null, zeta: null, stable: null };
  // Under "spm" an unconverged operator is still reported (it is what SPM would use); a non-finite one throws.
  const ss = stateSpace(table, { allowUnconverged: true });
  const ev = eigvalsReal(ss.A, ss.n);
  let k = 0;
  for (let i = 1; i < ev.re.length; i++) if (ev.re[i] > ev.re[k]) k = i;
  const re = ev.re[k];
  const im = ev.im[k];
  const mag = Math.hypot(re, im);
  return { maxRealEig: re, freqHz: Math.abs(im) / (2 * Math.PI), zeta: mag > 0 ? -re / mag : 0, stable: re < 0 };
}

/** Iteration counts of SPM's delay operator for this table (ignores table.delayModel). */
export function spmDelayInfo(table: DcmTable): SpmDelayInfo {
  validateTable(table);
  return spmOperator(table).op.info;
}

function rel(a: CTensor, b: CTensor): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    const dr = a.re[i] - b.re[i];
    const di = a.im[i] - b.im[i];
    num += dr * dr + di * di;
    den += b.re[i] * b.re[i] + b.im[i] * b.im[i];
  }
  return Math.sqrt(num) / Math.sqrt(den);
}

/** Transfer of a table under its own delay model (the reference's route). */
export function transferOf(table: DcmTable, freqs: ArrayLike<number>): CTensor {
  if (table.delayModel === "spm") {
    const { lin, op } = spmOperator(table);
    requireUsable(op);
    return transferSpm(lin, op.Jd, op.Bd, freqs);
  }
  const lin = lineariseRates(table, rates(table));
  return transferElementwise(lin, contractDelayMatrix(table), table.delayModel, freqs);
}

/** Relative Frobenius gaps between delay treatments of the same table (plan 4.14). */
export function delayGaps(table: DcmTable, freqs: ArrayLike<number> = PAPER_FREQS_HZ): DelayGaps {
  validateTable(table);
  const lin = lineariseRates(table, rates(table));
  const Dc = contractDelayMatrix(table);
  const Ds = spmDelayMatrix(table, lin.J);
  const tNone = transferElementwise(lin, Dc, "none", freqs);
  const tLag = transferElementwise(lin, Dc, "lag", freqs);
  const tPure = transferElementwise(lin, Dc, "pure", freqs);
  const tAll = transferElementwise(lin, Ds, "pure", freqs);
  const spm = spmDelayCached(lin, Ds);
  requireUsable(spm);
  const spm1 = spmDelayCached(lin, Ds, 0);
  requireUsable(spm1);
  const tSpm = transferSpm(lin, spm.Jd, spm.Bd, freqs);
  const tSpm1 = transferSpm(lin, spm1.Jd, spm1.Bd, freqs);
  return {
    noneVsSpm: rel(tNone, tSpm),
    spmFirstOrderVsSpm: rel(tSpm1, tSpm),
    allDelayedVsSpm: rel(tAll, tSpm),
    lagVsSpm: rel(tLag, tSpm),
    pureVsSpm: rel(tPure, tSpm),
    lagVsPure: rel(tLag, tPure),
    lagVsNone: rel(tLag, tNone),
  };
}

/** |S - T diag(Gu) T^H|_F / |S|_F under the table's own delay model. */
export function noiseShare(table: DcmTable, freqs: ArrayLike<number> = PAPER_FREQS_HZ): number {
  validateTable(table);
  const T = transferOf(table, freqs);
  const sp = spectralModel(table);
  const S = csdFromTransfer(T, freqs, sp);
  const silent = { innovation: sp.innovation, noiseCommon: () => 0, noiseSpecific: () => 0 };
  const sig = csdFromTransfer(T, freqs, silent);
  let num = 0;
  let den = 0;
  for (let i = 0; i < S.data.re.length; i++) {
    const dr = S.data.re[i] - sig.data.re[i];
    const di = S.data.im[i] - sig.data.im[i];
    num += dr * dr + di * di;
    den += S.data.re[i] * S.data.re[i] + S.data.im[i] * S.data.im[i];
  }
  return Math.sqrt(num) / Math.sqrt(den);
}
