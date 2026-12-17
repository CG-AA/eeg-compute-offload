// Laplace covariance, log evidence and the evidence-framework noise update
// (docs/plans/experiment.md, section 4.6).
import { cholesky, choleskySolve, eye, rmat } from "../../foundation";

/**
 * H = J^T J / sigma^2 + P0 with P0 = diag(1 / priorVar); covariance = inv(H);
 * logEvidence = -(n/2) ln(2 pi sigma^2) - |r|^2 / (2 sigma^2) - 0.5 sum (theta - mu)^2 / v - 0.5 sum ln v - 0.5 ln det H;
 * gamma = K - trace(C P0), the number of well-determined knobs.
 * For a plant linear in the knobs, evaluated at the MAP, logEvidence is the exact Gaussian marginal
 * ln N(y; s0 + A mu, sigma^2 I + A V A^T) (matrix determinant lemma).
 *
 * jRaw is the raw Jacobian [n * K] row-major (d hvec(csd) / d knob), rawResidual = hvec(csd) - hvec(target).
 */
export function laplace(
  jRaw: Float64Array,
  n: number,
  K: number,
  rawResidual: Float64Array,
  sigma: number,
  knobs: ArrayLike<number>,
  priorMean: ArrayLike<number>,
  priorVar: ArrayLike<number>,
): { covariance: Float64Array; logEvidence: number; gamma: number } {
  if (jRaw.length !== n * K) throw new Error(`experiment.laplace: Jacobian has length ${jRaw.length}, expected ${n * K}`);
  if (rawResidual.length !== n) throw new Error(`experiment.laplace: residual has length ${rawResidual.length}, expected ${n}`);
  if (knobs.length !== K || priorMean.length !== K || priorVar.length !== K) {
    throw new Error(`experiment.laplace: knobs, priorMean and priorVar must have length ${K}`);
  }
  if (!(sigma > 0) || !Number.isFinite(sigma)) throw new Error(`experiment.laplace: sigma must be finite and > 0, got ${sigma}`);
  const s2 = sigma * sigma;
  const h = new Float64Array(K * K);
  for (let i = 0; i < n; i++) {
    const row = i * K;
    for (let p = 0; p < K; p++) {
      const jp = jRaw[row + p];
      if (jp === 0) continue;
      for (let q = p; q < K; q++) h[p * K + q] += jp * jRaw[row + q];
    }
  }
  for (let p = 0; p < K; p++) {
    for (let q = p; q < K; q++) {
      const v = h[p * K + q] / s2;
      h[p * K + q] = v;
      h[q * K + p] = v;
    }
    const v = priorVar[p];
    if (!(v > 0)) throw new Error(`experiment.laplace: priorVar[${p}] must be > 0, got ${v}`);
    h[p * K + p] += 1 / v;
  }
  const l = cholesky(rmat(K, K, h));
  let logDetH = 0;
  for (let p = 0; p < K; p++) logDetH += 2 * Math.log(l.data[p * K + p]);
  const c = choleskySolve(l, eye(K)).data;
  const covariance = new Float64Array(K * K);
  for (let p = 0; p < K; p++) {
    for (let q = 0; q < K; q++) covariance[p * K + q] = 0.5 * (c[p * K + q] + c[q * K + p]);
  }

  let r2 = 0;
  for (let i = 0; i < n; i++) r2 += rawResidual[i] * rawResidual[i];
  let priorQuad = 0;
  let logDetV = 0;
  let traceCP0 = 0;
  for (let k = 0; k < K; k++) {
    const d = knobs[k] - priorMean[k];
    priorQuad += (d * d) / priorVar[k];
    logDetV += Math.log(priorVar[k]);
    traceCP0 += covariance[k * K + k] / priorVar[k];
  }
  const logEvidence = -(n / 2) * Math.log(2 * Math.PI * s2) - r2 / (2 * s2) - 0.5 * priorQuad - 0.5 * logDetV - 0.5 * logDetH;
  return { covariance, logEvidence, gamma: K - traceCP0 };
}

/**
 * Evidence-framework update of one noise level (MacKay, Neural Computation 4, 1992, eq. 2.21 to 2.22):
 * sigma^2 = |r|^2 / (n - gamma), returned relative to the target's norm as sigma * sqrt(n) / |y|, at least `floor`.
 */
export function updateNoise(rawResidualNorm2: number, n: number, gamma: number, targetNorm: number, floor: number): number {
  if (!(targetNorm > 0)) throw new Error(`experiment.updateNoise: targetNorm must be > 0, got ${targetNorm}`);
  const s = Math.sqrt(rawResidualNorm2 / Math.max(n - gamma, 1)) * Math.sqrt(n) / targetNorm;
  return Math.max(floor, s);
}
