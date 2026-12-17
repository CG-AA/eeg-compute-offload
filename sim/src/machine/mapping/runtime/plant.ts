// The analytic plant of a compiled machine (docs/plans/machine.md 4.13, makePlant; conventions 1.3).
//
//   H = prepared(freqs / timeScale).evaluate(gains)     [F, regions, drivers], model units
//   T[f][m][u] = sum_r leadfield[m][r] sum_{drivers d of region u} H[f][r][d]
//   S[f][i][j] = sum_u T[f][i][u] Gu(f, u) conj(T[f][j][u]) + Gn(f) + (i == j ? Gs(f, i) : 0)
// Drivers carry metresPerVolt and sensors 1 / metresPerVolt, so H is in model units. Channel noise is added
// digitally, exactly as units.ts item 6.
import type { CTensor, Contraption, Csd, Plant } from "../../../contracts";
import { prepareResponse } from "../../mechanics";
import type { PreparedResponse } from "../../mechanics";
import { driverRegions, followerGains, internalOf, priorKnobs, resolveKnobs } from "./internal";

/** Most PreparedResponse entries kept per machine (one per frequency list). */
const PREPARED_MAX = 4;

function checkFreqs(freqs: ArrayLike<number>, what: string): Float64Array {
  const f = Float64Array.from(freqs);
  for (let i = 0; i < f.length; i++) {
    if (!Number.isFinite(f[i])) throw new RangeError(`${what}: frequency ${i} is not finite (${f[i]})`);
  }
  return f;
}

/** The prepared response of the machine on a model frequency list, cached per list. */
export function preparedFor(c: Contraption, freqs: Float64Array): PreparedResponse {
  const it = internalOf(c);
  const key = Array.from(freqs).join(",");
  const hit = it.prepared.get(key);
  if (hit) {
    // Most recently used goes last.
    it.prepared.delete(key);
    it.prepared.set(key, hit);
    return hit;
  }
  const ts = c.params.timeScale;
  const pr = prepareResponse(it.asm.system, Float64Array.from(freqs, (f) => f / ts));
  it.prepared.set(key, pr);
  while (it.prepared.size > PREPARED_MAX) {
    const oldest = it.prepared.keys().next().value as string;
    it.prepared.delete(oldest);
  }
  return pr;
}

/** Transfer [F, M, U] in model units at model frequencies, for follower gains g. */
export function machineTransfer(c: Contraption, freqs: Float64Array, gains: Float64Array): CTensor {
  const H = preparedFor(c, freqs).evaluate(gains);
  const F = freqs.length;
  const L = c.dynamics.leadfield;
  const M = L.length;
  const U = c.dynamics.regions.length;
  const ns = H.shape[1];
  const nd = H.shape[2];
  const reg = driverRegions(c);
  // Region read-out per drive region: Hr [F, ns, U].
  const hr = new Float64Array(F * ns * U);
  const hi = new Float64Array(F * ns * U);
  for (let f = 0; f < F; f++) {
    for (let s = 0; s < ns; s++) {
      for (let d = 0; d < nd; d++) {
        const u = reg[d];
        if (u < 0 || u >= U) continue;
        hr[(f * ns + s) * U + u] += H.re[(f * ns + s) * nd + d];
        hi[(f * ns + s) * U + u] += H.im[(f * ns + s) * nd + d];
      }
    }
  }
  const re = new Float64Array(F * M * U);
  const im = new Float64Array(F * M * U);
  for (let f = 0; f < F; f++) {
    for (let m = 0; m < M; m++) {
      const Lm = L[m];
      for (let s = 0; s < ns && s < Lm.length; s++) {
        const w = Lm[s];
        if (w === 0) continue;
        for (let u = 0; u < U; u++) {
          re[(f * M + m) * U + u] += w * hr[(f * ns + s) * U + u];
          im[(f * M + m) * U + u] += w * hi[(f * ns + s) * U + u];
        }
      }
    }
  }
  return { shape: [F, M, U], re, im };
}

/** Cross-spectrum from a transfer [F, M, U] and the model spectra (units.ts item 6). Hermitian by construction. */
export function csdFromTransfer(c: Contraption, freqs: Float64Array, T: CTensor): Csd {
  const F = freqs.length;
  const M = T.shape[1];
  const U = T.shape[2];
  const sp = c.dynamics.spectra;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  const gu = new Float64Array(U);
  for (let f = 0; f < F; f++) {
    const fz = freqs[f];
    for (let u = 0; u < U; u++) gu[u] = sp.innovation(fz, u);
    const gn = sp.noiseCommon(fz);
    const o = f * M * U;
    for (let i = 0; i < M; i++) {
      for (let j = i; j < M; j++) {
        let ar = 0;
        let ai = 0;
        for (let u = 0; u < U; u++) {
          const xr = T.re[o + i * U + u];
          const xi = T.im[o + i * U + u];
          const yr = T.re[o + j * U + u];
          const yi = T.im[o + j * U + u];
          // x conj(y) Gu
          ar += (xr * yr + xi * yi) * gu[u];
          ai += (xi * yr - xr * yi) * gu[u];
        }
        ar += gn;
        if (i === j) {
          ar += sp.noiseSpecific(fz, i);
          ai = 0;
        }
        const a = f * M * M + i * M + j;
        const b = f * M * M + j * M + i;
        re[b] = ar;
        im[b] = -ai;
        re[a] = ar;
        im[a] = ai;
      }
    }
  }
  return { freqs: Float64Array.from(freqs), data: { shape: [F, M, M], re, im } };
}

/** Analytic plant: exact frequency response of the compiled machine. Starts at the knobs' prior means. */
export function makePlant(c: Contraption): Plant {
  internalOf(c); // fails early on a foreign object
  let knobs = priorKnobs(c.knobs);
  let gains = followerGains(c, knobs);
  const transfer = (freqs: ArrayLike<number>): CTensor => machineTransfer(c, checkFreqs(freqs, "transfer"), gains);
  return {
    name: `machine (${c.params.variant}, ${c.params.idealised ? "idealised" : "realistic"})`,
    knobs: c.knobs,
    outputs: c.dynamics.leadfield.length,
    getKnobs: () => Float64Array.from(knobs),
    setKnobs: (values: ArrayLike<number>) => {
      knobs = resolveKnobs(c, values, "setKnobs");
      gains = followerGains(c, knobs);
    },
    transfer,
    csd: (freqs: ArrayLike<number>): Promise<Csd> => {
      try {
        const f = checkFreqs(freqs, "csd");
        return Promise.resolve(csdFromTransfer(c, f, machineTransfer(c, f, gains)));
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
  };
}
