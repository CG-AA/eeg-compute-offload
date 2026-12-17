// Locked acceptance tests, unit "target": criterion T3 (requiredDynamics integrated directly equals
// referencePlant for none, lag, pure to 1e-8). Plan docs/plans/target.md section 6: T3-transfer,
// T3-csd, T3-spm-throws. The transfer is assembled here from RequiredDynamics alone (plan D4).
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import type { CTensor, DcmTable, RequiredDynamics } from "../../../src/contracts";
import { caseById, complexSolve, loadCase, relErr, tableOf, thrown, tryManifest } from "./helpers";
import type { CaseFile, CodedError } from "./helpers";

const TOL = 1e-8;
const MODELS = ["none", "lag", "pure"] as const;
type Model = (typeof MODELS)[number];

/**
 * Transfer [F, M, U] of the contract equation, from RequiredDynamics only:
 *   Z[p][p] = s^2 + 2 s/tau_p + 1/tau_p^2
 *   Z[target][source] -= (rate/tau_target) * h,  rate = rate0 * exp(knobValues[knob]) if knobbed
 *   h = 1 for self links or model none; 1/(1 + s d) for lag; exp(-s d) for pure
 *   b[drive.target][drive.region] = drive.gain / tau_target
 *   v = Z^-1 b;  y_r = sum weight * v_population;  T = leadfield * y
 */
function transferFromDynamics(rd: RequiredDynamics, model: Model, freqs: readonly number[]): CTensor {
  const P = rd.populations.length;
  const R = rd.regions.length;
  const U = R;
  const M = rd.leadfield.length;
  const F = freqs.length;
  const knobValues = rd.knobValues;
  const re = new Float64Array(F * M * U);
  const im = new Float64Array(F * M * U);
  for (let f = 0; f < F; f++) {
    const w = 2 * Math.PI * freqs[f];
    const Zr = new Float64Array(P * P);
    const Zi = new Float64Array(P * P);
    for (let p = 0; p < P; p++) {
      const tau = rd.populations[p].tau;
      Zr[p * P + p] = -w * w + 1 / (tau * tau);
      Zi[p * P + p] = (2 * w) / tau;
    }
    for (const l of rd.links) {
      let rate = l.rate0;
      if (l.knob !== undefined) {
        if (!knobValues) throw new Error("requiredDynamics returned no knobValues");
        rate *= Math.exp(knobValues[l.knob]);
      }
      const g = rate / rd.populations[l.target].tau;
      let hr = 1;
      let hi = 0;
      if (l.kind !== "self" && model !== "none") {
        const x = w * l.delay;
        if (model === "lag") {
          // 1/(1 + i x)
          const d = 1 + x * x;
          hr = 1 / d;
          hi = -x / d;
        } else {
          // exp(-i x)
          hr = Math.cos(x);
          hi = -Math.sin(x);
        }
      }
      Zr[l.target * P + l.source] -= g * hr;
      Zi[l.target * P + l.source] -= g * hi;
    }
    const br = new Float64Array(P * U);
    for (const d of rd.drives) br[d.target * U + d.region] += d.gain / rd.populations[d.target].tau;
    const v = complexSolve(Zr, Zi, P, br, new Float64Array(P * U), U);
    const yr = new Float64Array(R * U);
    const yi = new Float64Array(R * U);
    for (const o of rd.readout) {
      for (let u = 0; u < U; u++) {
        yr[o.region * U + u] += o.weight * v.re[o.population * U + u];
        yi[o.region * U + u] += o.weight * v.im[o.population * U + u];
      }
    }
    for (let m = 0; m < M; m++) {
      for (let u = 0; u < U; u++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < R; r++) {
          sr += rd.leadfield[m][r] * yr[r * U + u];
          si += rd.leadfield[m][r] * yi[r * U + u];
        }
        re[(f * M + m) * U + u] = sr;
        im[(f * M + m) * U + u] = si;
      }
    }
  }
  return { shape: [F, M, U], re, im };
}

/** S = T diag(Gu) T^H + Gn + diag(Gs), from the dynamics' spectra (units.ts item 6). */
function csdFromDynamics(T: CTensor, rd: RequiredDynamics, freqs: readonly number[]): CTensor {
  const [F, M, U] = T.shape;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  for (let f = 0; f < F; f++) {
    const hz = freqs[f];
    const gu = Array.from({ length: U }, (_, r) => rd.spectra.innovation(hz, r));
    const gn = rd.spectra.noiseCommon(hz);
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < U; r++) {
          const ar = T.re[(f * M + i) * U + r];
          const ai = T.im[(f * M + i) * U + r];
          const cr = T.re[(f * M + j) * U + r];
          const ci = T.im[(f * M + j) * U + r];
          sr += gu[r] * (ar * cr + ai * ci);
          si += gu[r] * (ai * cr - ar * ci);
        }
        sr += gn;
        if (i === j) sr += rd.spectra.noiseSpecific(hz, i);
        re[(f * M + i) * M + j] = sr;
        im[(f * M + i) * M + j] = si;
      }
    }
  }
  return { shape: [F, M, M], re, im };
}

/** Cases 000, 001, 002, 003..007 and the first 6 random cases (plan section 6, T3-transfer). */
function t3Cases(): CaseFile[] {
  const m = tryManifest();
  if (!m) throw new Error("missing fixtures/target/golden/manifest.json (written by target-oracle)");
  const fixed = ["case-000", "case-001", "case-002", "case-003", "case-004", "case-005", "case-006", "case-007"].map(caseById);
  const random = m.cases.filter((e) => e.random).slice(0, 6).map(loadCase);
  if (random.length !== 6) throw new Error(`need 6 random cases, manifest has ${random.length}`);
  return [...fixed, ...random];
}

describe("T3: requiredDynamics integrated directly equals referencePlant", () => {
  it(`T3-transfer: none, lag, pure; relErr <= ${TOL}`, () => {
    const worst: string[] = [];
    for (const c of t3Cases()) {
      for (const model of MODELS) {
        const t: DcmTable = tableOf(c, model);
        const rd = target.requiredDynamics(t);
        expect(rd.delayModel).toBe(model);
        const mine = transferFromDynamics(rd, model, c.freqs);
        const ref = target.referencePlant(t).transfer(c.freqs);
        expect([...ref.shape]).toEqual(mine.shape);
        const err = relErr(mine, ref);
        worst.push(`${c.id} ${model} ${err.toExponential(2)}`);
        expect(err, `${c.id} ${model} transfer relErr`).toBeLessThanOrEqual(TOL);
      }
    }
    console.log(`T3-transfer relErr: ${worst.join("; ")}`);
  });

  it(`T3-csd: S from rd.spectra; relErr <= ${TOL}`, async () => {
    for (const c of t3Cases()) {
      for (const model of MODELS) {
        const t: DcmTable = tableOf(c, model);
        const rd = target.requiredDynamics(t);
        const mine = csdFromDynamics(transferFromDynamics(rd, model, c.freqs), rd, c.freqs);
        const S = await target.referencePlant(t).csd(c.freqs);
        expect([...S.data.shape]).toEqual(mine.shape);
        const err = relErr(mine, S.data);
        expect(err, `${c.id} ${model} csd relErr`).toBeLessThanOrEqual(TOL);
      }
    }
  });

  it("T3-spm-throws: requiredDynamics with delayModel spm throws unsupported-delay-model", () => {
    const t = { ...target.defaultTable(), delayModel: "spm" as const };
    const e = thrown(() => target.requiredDynamics(t)) as CodedError | undefined;
    expect(e, "requiredDynamics(spm) must throw").toBeDefined();
    expect(e!.name).toBe("TargetError");
    expect(e!.code).toBe("unsupported-delay-model");
  });
});
