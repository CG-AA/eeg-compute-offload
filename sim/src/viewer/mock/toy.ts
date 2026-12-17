// The mock's toy model (docs/plans/viewer.md 4.9): one resonator per region, first-order coupling.
// It is NOT the SPM model; it only has the right shapes and answers every control.
import type { CTensor, DelayModel, PopulationKind } from "../../contracts";

export const ZETA = 0.3;
export const KAPPA = 0.35;
export const D_EXT = 0.008;
export const D_INT = 0.001;
export const TAU: Record<PopulationKind, number> = { ss: 0.002, sp: 0.002, ii: 0.016, dp: 0.028 };
export const PHI: Record<PopulationKind, number> = { ss: 0.6, sp: 1.0, ii: 0.4, dp: 0.8 };
export const KINDS: readonly PopulationKind[] = ["ss", "sp", "ii", "dp"];
export const FOLLOWER_GAIN = 2;
/** Coupling coefficient per class A1..A4. */
export const CLASS_COEF = [0.6, 0.4, -0.7, -0.3] as const;
/** Extrinsic rate0 per class, and the (target kind, source kind) of each class. */
export const CLASS_RATE0 = [33.3, 16.7, -33.3, -16.7] as const;
export const CLASS_KINDS: readonly [PopulationKind, PopulationKind][] = [
  ["ss", "sp"],
  ["dp", "sp"],
  ["sp", "dp"],
  ["ii", "dp"],
];

export function F0(r: number): number {
  return 7 + 2.5 * r;
}

export interface ToyLink {
  t: number; // target region
  s: number; // source region
  coef: number;
  knob: number; // index into the knob vector
  delay: number; // model seconds
}

export interface ToySpec {
  n: number;
  L: number[][];
  f: number[]; // resonance per region, model Hz
  z: number[]; // damping ratio per region
  links: ToyLink[];
  delayModel: DelayModel;
  /** Machine only. */
  followerBandwidthHz?: number; // machine Hz; Infinity or undefined = none
  timeScale?: number;
  f1Model?: number; // first stick resonance in model Hz; undefined = none
  isolation?: number; // 1 = no change
}

/** Delay factor Del(f, delay) of a link, as [re, im]. */
export function delayFactor(model: DelayModel, f: number, delay: number): [number, number] {
  const th = 2 * Math.PI * f * delay;
  switch (model) {
    case "none":
      return [1, 0];
    case "lag": {
      const d = 1 + th * th;
      return [1 / d, -th / d];
    }
    case "pure":
      return [Math.cos(th), -Math.sin(th)];
    case "spm": {
      // (1 - 0.25 i th) / (1 - 0.5 th^2 + i th)
      const nr = 1;
      const ni = -0.25 * th;
      const dr = 1 - 0.5 * th * th;
      const di = th;
      const den = dr * dr + di * di;
      return [(nr * dr + ni * di) / den, (ni * dr - nr * di) / den];
    }
  }
}

/** Static coupling C0[t][s] at Del = 1 and the given knobs (real). */
export function staticCoupling(spec: ToySpec, knobs: ArrayLike<number>): number[][] {
  const C = Array.from({ length: spec.n }, () => new Array<number>(spec.n).fill(0));
  for (const l of spec.links) C[l.t][l.s] += KAPPA * l.coef * Math.exp(knobs[l.knob] ?? 0);
  return C;
}

/** Source transfer X [F, n, n] (region t per unit drive of region s), and the effective resonances. */
export function sourceTransfer(spec: ToySpec, knobs: ArrayLike<number>, freqs: ArrayLike<number>): CTensor {
  const n = spec.n;
  const F = freqs.length;
  const re = new Float64Array(F * n * n);
  const im = new Float64Array(F * n * n);
  const q = spec.isolation ?? 1;
  let P: number[][] | null = null;
  const fr = spec.f.slice();
  if (q !== 1) {
    const C0 = staticCoupling(spec, knobs);
    P = C0.map((row, t) => row.map((_v, s) => (Math.abs(C0[t][s]) + Math.abs(C0[s][t])) / 2));
    for (let r = 0; r < n; r++) {
      let sum = 0;
      for (let s = 0; s < n; s++) sum += P[r][s];
      fr[r] *= Math.sqrt(1 + 0.3 * (1 - q) * sum);
    }
  }
  const bw = spec.followerBandwidthHz;
  const ts = spec.timeScale ?? 1;
  const Hr = new Float64Array(n);
  const Hi = new Float64Array(n);
  const Cr = new Float64Array(n * n);
  const Ci = new Float64Array(n * n);
  for (let k = 0; k < F; k++) {
    const f = freqs[k];
    for (let r = 0; r < n; r++) {
      const x = f / fr[r];
      const dr = 1 - x * x;
      const di = 2 * spec.z[r] * x;
      const den = dr * dr + di * di;
      Hr[r] = dr / den;
      Hi[r] = -di / den;
    }
    Cr.fill(0);
    Ci.fill(0);
    for (const l of spec.links) {
      let [dr, di] = delayFactor(spec.delayModel, f, l.delay);
      if (bw !== undefined && Number.isFinite(bw)) {
        // times 1 / (1 + i (f / timeScale) / bw)
        const u = f / ts / bw;
        const den = 1 + u * u;
        const er = 1 / den;
        const ei = -u / den;
        const nr = dr * er - di * ei;
        di = dr * ei + di * er;
        dr = nr;
      }
      const g = KAPPA * l.coef * Math.exp(knobs[l.knob] ?? 0);
      Cr[l.t * n + l.s] += g * dr;
      Ci[l.t * n + l.s] += g * di;
    }
    if (P) {
      for (let t = 0; t < n; t++)
        for (let s = 0; s < n; s++) {
          Cr[t * n + s] = q * Cr[t * n + s] + (1 - q) * P[t][s];
          Ci[t * n + s] = q * Ci[t * n + s];
        }
    }
    let gr = 1;
    let gi = 0;
    if (spec.f1Model !== undefined && Number.isFinite(spec.f1Model)) {
      const x = f / spec.f1Model;
      const dr = 1 - x * x;
      const di = 0.02 * x;
      const den = dr * dr + di * di;
      gr = dr / den;
      gi = -di / den;
    }
    // X_ts = delta_ts H_t + H_t C_ts H_s, times the global factor
    for (let t = 0; t < n; t++) {
      for (let s = 0; s < n; s++) {
        // H_t C_ts
        const ar = Hr[t] * Cr[t * n + s] - Hi[t] * Ci[t * n + s];
        const ai = Hr[t] * Ci[t * n + s] + Hi[t] * Cr[t * n + s];
        let xr = ar * Hr[s] - ai * Hi[s];
        let xi = ar * Hi[s] + ai * Hr[s];
        if (t === s) {
          xr += Hr[t];
          xi += Hi[t];
        }
        const o = (k * n + t) * n + s;
        re[o] = xr * gr - xi * gi;
        im[o] = xr * gi + xi * gr;
      }
    }
  }
  return { shape: [F, n, n], re, im };
}

/** Output transfer T = L X, shape [F, M, n]. */
export function outputTransfer(L: number[][], X: CTensor): CTensor {
  const [F, n] = X.shape;
  const M = L.length;
  const re = new Float64Array(F * M * n);
  const im = new Float64Array(F * M * n);
  for (let k = 0; k < F; k++)
    for (let m = 0; m < M; m++)
      for (let s = 0; s < n; s++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < n; r++) {
          const l = L[m][r];
          if (l === 0) continue;
          const o = (k * n + r) * n + s;
          sr += l * X.re[o];
          si += l * X.im[o];
        }
        re[(k * M + m) * n + s] = sr;
        im[(k * M + m) * n + s] = si;
      }
  return { shape: [F, M, n], re, im };
}

export function toyTransfer(spec: ToySpec, knobs: ArrayLike<number>, freqs: ArrayLike<number>): CTensor {
  return outputTransfer(spec.L, sourceTransfer(spec, knobs, freqs));
}

export interface ToySpectra {
  innovation(f: number, r: number): number;
  noiseCommon(f: number): number;
  noiseSpecific(f: number, m: number): number;
}

/** Spectra as spike.py: Gu = exp(a0) f^-exp(a1), Gn = exp(b0 - 2) f^-exp(b1), Gs = exp(c0 - 2) f^-exp(c1). */
export function toySpectra(a: readonly (readonly number[])[], b: readonly number[], c: readonly (readonly number[])[]): ToySpectra {
  return {
    innovation: (f, r) => Math.exp(a[r][0]) * Math.pow(f, -Math.exp(a[r][1])),
    noiseCommon: (f) => Math.exp(b[0] - 2) * Math.pow(f, -Math.exp(b[1])),
    noiseSpecific: (f, m) => Math.exp(c[m][0] - 2) * Math.pow(f, -Math.exp(c[m][1])),
  };
}

/** S(f) = T diag(driveLevel Gu) T^H + Gn ones + diag(Gs) (units.ts rule 6). T has shape [F, M, U]. */
export function csdFromTransfer(T: CTensor, freqs: ArrayLike<number>, sp: ToySpectra, driveLevel = 1): CTensor {
  const [F, M, U] = T.shape;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  const gu = new Float64Array(U);
  for (let k = 0; k < F; k++) {
    const f = freqs[k];
    for (let u = 0; u < U; u++) gu[u] = driveLevel * sp.innovation(f, u);
    const gn = sp.noiseCommon(f);
    for (let i = 0; i < M; i++)
      for (let j = 0; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let u = 0; u < U; u++) {
          const a = (k * M + i) * U + u;
          const b = (k * M + j) * U + u;
          // T_iu conj(T_ju) gu
          sr += gu[u] * (T.re[a] * T.re[b] + T.im[a] * T.im[b]);
          si += gu[u] * (T.im[a] * T.re[b] - T.re[a] * T.im[b]);
        }
        sr += gn;
        if (i === j) {
          sr += sp.noiseSpecific(f, i);
          si = 0;
        }
        re[(k * M + i) * M + j] = sr;
        im[(k * M + i) * M + j] = si;
      }
    // exact Hermitian symmetry
    for (let i = 0; i < M; i++)
      for (let j = i + 1; j < M; j++) {
        re[(k * M + j) * M + i] = re[(k * M + i) * M + j];
        im[(k * M + j) * M + i] = -im[(k * M + i) * M + j];
      }
  }
  return { shape: [F, M, M], re, im };
}

export function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}
