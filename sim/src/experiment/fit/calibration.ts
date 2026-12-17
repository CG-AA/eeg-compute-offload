// Reference-point calibration (docs/plans/experiment.md, D9 and section 4.7).
// Measure the plant once at one table, keep Delta = S_ref - S_plant there, and add Delta to every later
// measurement. The caller supplies the reference CSD; it must be taken at a table that differs from every
// target's truth (addendum F1), so no truth reaches a fit through the calibration.
import type { CTensor, Csd, Plant } from "../../contracts";
import type { CalibratedPlant } from "./types";

const FREQ_TOL = 1e-9;

function frobenius(t: CTensor): number {
  let s = 0;
  for (let i = 0; i < t.re.length; i++) s += t.re[i] * t.re[i] + t.im[i] * t.im[i];
  return Math.sqrt(s);
}

function sameShape(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export async function referencePointCalibration(plant: Plant, reference: Csd, opts: { at?: ArrayLike<number> } = {}): Promise<CalibratedPlant> {
  const K = plant.knobs.length;
  const refFreqs = Float64Array.from(reference.freqs);
  const refShape = [...reference.data.shape];
  if (refShape.length !== 3 || refShape[1] !== refShape[2] || refShape[0] !== refFreqs.length) {
    throw new Error(`experiment.calibrate: reference must have shape [F, M, M] with F = ${refFreqs.length}, got [${refShape.join(", ")}]`);
  }
  if (refShape[1] !== plant.outputs) {
    throw new Error(`experiment.calibrate: reference has ${refShape[1]} modes but the plant has ${plant.outputs} outputs`);
  }
  const at = opts.at !== undefined ? Float64Array.from(opts.at) : Float64Array.from(plant.knobs, (k) => k.priorMean);
  if (at.length !== K) throw new Error(`experiment.calibrate: at has length ${at.length}, expected ${K}`);

  const prev = plant.getKnobs();
  let m0: Csd;
  try {
    plant.setKnobs(at);
    m0 = await plant.csd(refFreqs);
  } finally {
    plant.setKnobs(prev);
  }
  if (!sameShape(m0.data.shape, refShape)) {
    throw new Error(`experiment.calibrate: the plant returned shape [${m0.data.shape.join(", ")}], expected [${refShape.join(", ")}]`);
  }
  const size = reference.data.re.length;
  const dRe = new Float64Array(size);
  const dIm = new Float64Array(size);
  for (let q = 0; q < size; q++) {
    dRe[q] = reference.data.re[q] - m0.data.re[q];
    dIm[q] = reference.data.im[q] - m0.data.im[q];
  }
  const correction: Csd = { freqs: Float64Array.from(refFreqs), data: { shape: [...refShape], re: dRe, im: dIm } };
  const refNorm = frobenius(reference.data);
  const correctionNorm = refNorm > 0 ? frobenius(correction.data) / refNorm : Infinity;

  const checkFreqs = (freqs: ArrayLike<number>): void => {
    if (freqs.length !== refFreqs.length) {
      throw new Error(`experiment.calibrate: the calibrated plant works only on the reference's ${refFreqs.length} frequencies, got ${freqs.length}`);
    }
    for (let i = 0; i < refFreqs.length; i++) {
      if (!(Math.abs(freqs[i] - refFreqs[i]) <= FREQ_TOL)) {
        throw new Error(`experiment.calibrate: frequency ${i} is ${freqs[i]} Hz, the reference has ${refFreqs[i]} Hz`);
      }
    }
  };

  return {
    name: `${plant.name}+refcal`,
    knobs: plant.knobs,
    outputs: plant.outputs,
    inner: plant,
    correction,
    correctionNorm,
    at: Float64Array.from(at),
    getKnobs: () => plant.getKnobs(),
    setKnobs: (values: ArrayLike<number>) => plant.setKnobs(values),
    async csd(freqs: ArrayLike<number>): Promise<Csd> {
      checkFreqs(freqs);
      const m = await plant.csd(freqs);
      if (!sameShape(m.data.shape, refShape)) {
        throw new Error(`experiment.calibrate: the plant returned shape [${m.data.shape.join(", ")}], expected [${refShape.join(", ")}]`);
      }
      const re = new Float64Array(size);
      const im = new Float64Array(size);
      for (let q = 0; q < size; q++) {
        re[q] = m.data.re[q] + dRe[q];
        im[q] = m.data.im[q] + dIm[q];
      }
      return { freqs: Float64Array.from(refFreqs), data: { shape: [...refShape], re, im } };
    },
  };
}
