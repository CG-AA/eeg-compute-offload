// Identifiability: singular values of the sensitivity of the CSD to the knobs
// (docs/plans/experiment.md, section 4.7; grand plan criterion E6).
import type { Plant } from "../../contracts";
import { cholesky, choleskySolve, eye, rmat, svd } from "../../foundation";
import { hvec } from "./hvec";
import type { Sensitivity } from "./types";

async function evalHvec(plant: Plant, theta: Float64Array, freqs: Float64Array): Promise<Float64Array> {
  plant.setKnobs(theta);
  const g = await plant.csd(freqs);
  const h = hvec(g.data);
  for (let i = 0; i < h.length; i++) {
    if (!Number.isFinite(h[i])) throw new Error(`experiment.sensitivity: the plant returned a non-finite CSD at [${Array.from(theta).join(", ")}]`);
  }
  return h;
}

/**
 * d hvec(csd) / d knob at `at` (default: prior means), divided by |hvec(csd(at))|, by central differences with
 * `step` (2K evaluations, default) or forward differences (K + 1). Its SVD gives the singular values, the knob
 * directions (rows of rightVectors) and the condition number. The plant's knobs are restored at the end.
 */
export async function sensitivity(
  plant: Plant,
  freqs: ArrayLike<number>,
  opts: { at?: ArrayLike<number>; step?: number; central?: boolean } = {},
): Promise<Sensitivity> {
  const K = plant.knobs.length;
  if (K === 0) throw new Error("experiment.sensitivity: the plant has no knobs");
  const step = opts.step ?? 1e-4;
  if (!(step > 0) || !Number.isFinite(step)) throw new Error(`experiment.sensitivity: step must be finite and > 0, got ${step}`);
  const central = opts.central ?? true;
  const at = opts.at !== undefined ? Float64Array.from(opts.at) : Float64Array.from(plant.knobs, (k) => k.priorMean);
  if (at.length !== K) throw new Error(`experiment.sensitivity: at has length ${at.length}, expected ${K}`);
  const fq = Float64Array.from(freqs);
  const prev = plant.getKnobs();
  let evaluations = 0;
  try {
    const y0 = await evalHvec(plant, at, fq);
    evaluations += 1;
    const n = y0.length;
    let n2 = 0;
    for (let i = 0; i < n; i++) n2 += y0[i] * y0[i];
    const ny = Math.sqrt(n2);
    if (!(ny > 0)) throw new Error("experiment.sensitivity: the CSD at the evaluation point is zero");
    const jac = new Float64Array(n * K);
    for (let k = 0; k < K; k++) {
      const xp = Float64Array.from(at);
      xp[k] = at[k] + step;
      const hp = xp[k] - at[k];
      const yp = await evalHvec(plant, xp, fq);
      evaluations += 1;
      if (central) {
        const xm = Float64Array.from(at);
        xm[k] = at[k] - step;
        const hm = at[k] - xm[k];
        const ym = await evalHvec(plant, xm, fq);
        evaluations += 1;
        for (let i = 0; i < n; i++) jac[i * K + k] = (yp[i] - ym[i]) / ((hp + hm) * ny);
      } else {
        for (let i = 0; i < n; i++) jac[i * K + k] = (yp[i] - y0[i]) / (hp * ny);
      }
    }
    const d = svd(rmat(n, K, jac));
    const kk = d.s.length;
    const singularValues = new Float64Array(K);
    singularValues.set(d.s.subarray(0, Math.min(K, kk)));
    const rightVectors = new Float64Array(K * K);
    for (let i = 0; i < Math.min(K, kk); i++) for (let j = 0; j < K; j++) rightVectors[i * K + j] = d.v.data[j * d.v.cols + i];
    const last = singularValues[K - 1];
    const conditionNumber = last === 0 ? Infinity : singularValues[0] / last;
    return { n, K, jacobian: jac, singularValues, rightVectors, conditionNumber, evaluations };
  } finally {
    plant.setKnobs(prev);
  }
}

/** sqrt(diag(inv(J^T J * n / noiseLevel^2 + P0))) with the normalised J of `s` and P0 = diag(1 / priorVar). */
export function posteriorSd(s: Sensitivity, noiseLevel: number, priorVar: ArrayLike<number>): Float64Array {
  const { n, K, jacobian } = s;
  if (priorVar.length !== K) throw new Error(`experiment.posteriorSd: priorVar has length ${priorVar.length}, expected ${K}`);
  if (!(noiseLevel > 0)) throw new Error(`experiment.posteriorSd: noiseLevel must be > 0, got ${noiseLevel}`);
  const scale = n / (noiseLevel * noiseLevel);
  const h = new Float64Array(K * K);
  for (let i = 0; i < n; i++) {
    for (let p = 0; p < K; p++) {
      const jp = jacobian[i * K + p];
      if (jp === 0) continue;
      for (let q = 0; q < K; q++) h[p * K + q] += jp * jacobian[i * K + q] * scale;
    }
  }
  for (let p = 0; p < K; p++) h[p * K + p] += 1 / priorVar[p];
  const c = choleskySolve(cholesky(rmat(K, K, h)), eye(K)).data;
  return Float64Array.from({ length: K }, (_, k) => Math.sqrt(c[k * K + k]));
}
