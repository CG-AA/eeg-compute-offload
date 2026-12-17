// Toy plants for the unit tests of the fit package (docs/plans/experiment.md, WP exp-fit).
// csd(theta) = S0 + sum_k g(theta_k) D_k with fixed random Hermitian S0 (+ 3 I) and D_k.
import type { CTensor, Csd, KnobSpec, Plant } from "../../../contracts";
import { createRng } from "../../../foundation";

export interface ToySize {
  F: number;
  M: number;
  K: number;
}

export interface ToyPlant extends Plant {
  /** The toy's grid: 4, 5, ..., 3 + F Hz. */
  readonly freqs: Float64Array;
  readonly S0: CTensor;
  readonly D: readonly CTensor[];
  /** csd calls since the last reset(). */
  readonly calls: number;
  /** Knob vector at each csd call since the last reset(). */
  readonly evaluatedAt: readonly Float64Array[];
  /** Argument of each setKnobs call since the last reset(). */
  readonly setCalls: readonly Float64Array[];
  /** The CSD at the given knobs on the whole grid; not counted, leaves the knobs alone. */
  csdAt(theta: ArrayLike<number>): Csd;
  reset(): void;
}

/** (X + X^H) / 2 with X complex standard normal [F, M, M] (re, then im, per entry). */
export function randomHermitian(rng: { normal(): number }, F: number, M: number): CTensor {
  const n = F * M * M;
  const xr = new Float64Array(n);
  const xi = new Float64Array(n);
  for (let q = 0; q < n; q++) {
    xr[q] = rng.normal();
    xi[q] = rng.normal();
  }
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let f = 0; f < F; f++) {
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        const a = f * M * M + i * M + j;
        const b = f * M * M + j * M + i;
        re[a] = (xr[a] + xr[b]) / 2;
        im[a] = (xi[a] - xi[b]) / 2;
      }
    }
  }
  return { shape: [F, M, M], re, im };
}

function makeToy(
  name: string,
  seed: number,
  size: Partial<ToySize>,
  g: (x: number) => number,
  guard?: (theta: Float64Array) => void,
): ToyPlant {
  const rng = createRng(seed);
  const F = size.F ?? 3;
  const M = size.M ?? 2;
  const K = size.K ?? 3;
  const freqs = Float64Array.from({ length: F }, (_, i) => 4 + i);
  const S0 = randomHermitian(rng, F, M);
  for (let f = 0; f < F; f++) for (let i = 0; i < M; i++) S0.re[f * M * M + i * M + i] += 3;
  const D: CTensor[] = [];
  for (let k = 0; k < K; k++) D.push(randomHermitian(rng, F, M));
  const knobs: KnobSpec[] = Array.from({ length: K }, (_, k) => ({
    id: `k${k + 1}`,
    label: `toy knob ${k + 1}`,
    priorMean: 0,
    priorVar: 1 / 16,
    min: -2,
    max: 2,
  }));
  let current = new Float64Array(K);
  let calls = 0;
  let evaluatedAt: Float64Array[] = [];
  let setCalls: Float64Array[] = [];

  const csdAt = (theta: ArrayLike<number>): Csd => {
    if (theta.length !== K) throw new Error("toy: wrong knob count");
    const n = F * M * M;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const w = Array.from(theta, g);
    for (let q = 0; q < n; q++) {
      let r = S0.re[q];
      let i = S0.im[q];
      for (let k = 0; k < K; k++) {
        r += w[k] * D[k].re[q];
        i += w[k] * D[k].im[q];
      }
      re[q] = r;
      im[q] = i;
    }
    return { freqs: Float64Array.from(freqs), data: { shape: [F, M, M], re, im } };
  };

  return {
    name,
    knobs,
    outputs: M,
    freqs,
    S0,
    D,
    get calls() {
      return calls;
    },
    get evaluatedAt() {
      return evaluatedAt;
    },
    get setCalls() {
      return setCalls;
    },
    getKnobs: () => Float64Array.from(current),
    setKnobs(values: ArrayLike<number>) {
      if (values.length !== K) throw new Error("toy: wrong knob count");
      setCalls.push(Float64Array.from(values));
      current = Float64Array.from(values);
    },
    async csd(fq: ArrayLike<number>): Promise<Csd> {
      const idx: number[] = [];
      for (let i = 0; i < fq.length; i++) {
        const j = freqs.findIndex((x) => Math.abs(x - fq[i]) <= 1e-9);
        if (j < 0) throw new Error(`toy: frequency ${fq[i]} is not on the toy grid`);
        idx.push(j);
      }
      calls += 1;
      evaluatedAt.push(Float64Array.from(current));
      guard?.(current);
      const full = csdAt(current);
      const MM = M * M;
      const re = new Float64Array(idx.length * MM);
      const im = new Float64Array(idx.length * MM);
      idx.forEach((j, r) => {
        for (let q = 0; q < MM; q++) {
          re[r * MM + q] = full.data.re[j * MM + q];
          im[r * MM + q] = full.data.im[j * MM + q];
        }
      });
      return { freqs: Float64Array.from(idx.map((j) => freqs[j])), data: { shape: [idx.length, M, M], re, im } };
    },
    csdAt,
    reset() {
      calls = 0;
      evaluatedAt = [];
      setCalls = [];
    },
  };
}

/** csd(theta) = S0 + sum_k theta_k D_k. Prior mean 0, variance 1/16, bounds +-2. Same draws as the acceptance helper. */
export function linearToy(seed: number, size: Partial<ToySize> = {}): ToyPlant {
  return makeToy("linear-toy", seed, size, (x) => x);
}

/** csd(theta) = S0 + sum_k (exp(theta_k) - 1) D_k. */
export function curvedToy(seed: number, size: Partial<ToySize> = {}): ToyPlant {
  return makeToy("curved-toy", seed, size, (x) => Math.exp(x) - 1);
}

/** The linear toy, but csd throws when any knob exceeds 1. */
export function failingToy(seed: number, size: Partial<ToySize> = {}): ToyPlant {
  return makeToy("failing-toy", seed, size, (x) => x, (theta) => {
    for (let k = 0; k < theta.length; k++) if (theta[k] > 1) throw new Error(`toy: knob ${k} = ${theta[k]} exceeds 1`);
  });
}
