// Locked acceptance tests, unit "target": criterion T1 (TypeScript reference equals the numpy oracle
// to 1e-8 on Jacobian, transfer and CSD for all four delay models over every golden case).
// Plan docs/plans/target.md section 6: T1-base, T1-transfer, T1-csd, T1-spm-jacobian,
// T1-lag-statespace, T1-eig, T1-links. T1-count is in fixtures.test.ts.
// Slow (8-region tables under "spm" take seconds each): runs only with SIM_SLOW=1 (addendum A2).
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import type { DelayModel } from "../../../src/contracts";
import { asTensor, loadCase, relErr, tableOf, tryManifest } from "./helpers";
import type { CaseFile, ManifestCase } from "./helpers";

const TOL = 1e-8;
const MODELS: readonly DelayModel[] = ["none", "lag", "pure", "spm"];
const EIG_MODELS = ["none", "lag", "spm"] as const;

const m = tryManifest();
const cases: ManifestCase[] = m ? m.cases : [];

type Plant = ReturnType<typeof target.referencePlant>;
const plants = new Map<string, Plant>();
/** "Same plants" for T1-transfer and T1-csd: one reference plant per case and model. */
function plantFor(c: CaseFile, model: DelayModel): Plant {
  const key = `${c.id}/${model}`;
  let p = plants.get(key);
  if (!p) {
    p = target.referencePlant(tableOf(c, model));
    plants.set(key, p);
  }
  return p;
}

function relClose(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol * Math.abs(b);
}

describe.skipIf(!process.env.SIM_SLOW)("T1: TypeScript reference equals the numpy oracle", () => {
  it("golden manifest exists (written by target-oracle)", () => {
    expect(m, "fixtures/target/golden/manifest.json").not.toBeNull();
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const entry of cases) {
    describe(entry.id, () => {
      it(`T1-base ${entry.id}: stateSpace(none) equals base J, B, C to ${TOL}`, () => {
        const c = loadCase(entry);
        const ss = target.extras.stateSpace(tableOf(c, "none"));
        expect(ss.n).toBe(c.base.n);
        expect(ss.A.length).toBe(c.base.J.re.length);
        expect(ss.B.length).toBe(c.base.B.re.length);
        expect(ss.C.length).toBe(c.base.C.re.length);
        expect(relErr({ re: ss.A }, c.base.J)).toBeLessThanOrEqual(TOL);
        expect(relErr({ re: ss.B }, c.base.B)).toBeLessThanOrEqual(TOL);
        expect(relErr({ re: ss.C }, c.base.C)).toBeLessThanOrEqual(TOL);
      });

      for (const model of MODELS) {
        it(`T1-transfer ${entry.id} ${model}: shape [F, M, N]; relErr <= ${TOL}`, () => {
          const c = loadCase(entry);
          const T = plantFor(c, model).transfer(c.freqs);
          const F = c.freqs.length;
          const M = c.table.L.length;
          const N = c.table.regions.length;
          expect([...T.shape]).toEqual([F, M, N]);
          const err = relErr(T, c.models[model].transfer);
          expect(err, `${entry.id} ${model} transfer relErr`).toBeLessThanOrEqual(TOL);
        });

        it(`T1-csd ${entry.id} ${model}: relErr <= ${TOL}; freqs echoed`, async () => {
          const c = loadCase(entry);
          const S = await plantFor(c, model).csd(c.freqs);
          const F = c.freqs.length;
          const M = c.table.L.length;
          expect(Array.from(S.freqs)).toEqual(c.freqs);
          expect([...S.data.shape]).toEqual([F, M, M]);
          const err = relErr(S.data, asTensor(c.models[model].csd));
          expect(err, `${entry.id} ${model} csd relErr`).toBeLessThanOrEqual(TOL);
        });
      }

      it(`T1-spm-jacobian ${entry.id}: delayed J and B to ${TOL}; Robbins-Monro counts equal; converged`, () => {
        const c = loadCase(entry);
        const spm = c.models.spm;
        expect(spm.delayedJ, "fixture models.spm.delayedJ").toBeDefined();
        expect(spm.delayedB, "fixture models.spm.delayedB").toBeDefined();
        expect(spm.rm, "fixture models.spm.rm").toBeDefined();
        const ss = target.extras.stateSpace(tableOf(c, "spm"));
        expect(relErr({ re: ss.A }, spm.delayedJ!)).toBeLessThanOrEqual(TOL);
        expect(relErr({ re: ss.B }, spm.delayedB!)).toBeLessThanOrEqual(TOL);
        const info = target.extras.spmDelayInfo(c.table);
        expect(info.outerIterations).toBe(spm.rm!.outerIterations);
        expect(info.innerMax).toBe(spm.rm!.innerMax);
        expect(info.converged).toBe(true);
      });

      it(`T1-lag-statespace ${entry.id}: n equal; A, B, C to ${TOL} (cases with lag.stateSpace)`, () => {
        const c = loadCase(entry);
        const ref = c.models.lag.stateSpace;
        if (!ref) return; // the oracle writes lag.stateSpace only up to 110 states (plan 4.18)
        const ss = target.extras.stateSpace(tableOf(c, "lag"));
        expect(ss.n).toBe(ref.n);
        expect(relErr({ re: ss.A }, ref.A)).toBeLessThanOrEqual(TOL);
        expect(relErr({ re: ss.B }, ref.B)).toBeLessThanOrEqual(TOL);
        expect(relErr({ re: ss.C }, ref.C)).toBeLessThanOrEqual(TOL);
      });

      it(`T1-eig ${entry.id}: largest real eigenvalue for none, lag, spm within 1e-6 (1 + |ref|)`, () => {
        const c = loadCase(entry);
        for (const model of EIG_MODELS) {
          const ref = c.models[model].maxRealEig;
          expect(ref, `fixture models.${model}.maxRealEig`).toBeTypeOf("number");
          const st = target.extras.stability(tableOf(c, model));
          expect(st.maxRealEig, `${model} maxRealEig`).toBeTypeOf("number");
          const got = st.maxRealEig as number;
          expect(Math.abs(got - ref!), `${model}: ${got} vs ${ref}`).toBeLessThanOrEqual(1e-6 * (1 + Math.abs(ref!)));
        }
      });

      it(`T1-links ${entry.id}: requiredDynamics(lag) populations, links, knobs equal the fixture`, () => {
        const c = loadCase(entry);
        const rd = target.requiredDynamics(tableOf(c, "lag"));
        expect(rd.populations.length).toBe(c.populations.length);
        rd.populations.forEach((p, i) => {
          const q = c.populations[i];
          expect(p.id, `population ${i} id`).toBe(q.id);
          expect(p.region, `population ${i} region`).toBe(q.region);
          expect(p.kind, `population ${i} kind`).toBe(q.kind);
          expect(relClose(p.tau, q.tau, 1e-12), `population ${i} tau ${p.tau} vs ${q.tau}`).toBe(true);
        });
        expect(rd.links.length).toBe(c.links.length);
        rd.links.forEach((l, i) => {
          const q = c.links[i];
          expect(l.target, `link ${i} target`).toBe(q.target);
          expect(l.source, `link ${i} source`).toBe(q.source);
          expect(l.kind, `link ${i} kind`).toBe(q.kind);
          expect(l.knob, `link ${i} knob`).toBe(q.knob);
          expect(relClose(l.rate0, q.rate0, 1e-12), `link ${i} rate0 ${l.rate0} vs ${q.rate0}`).toBe(true);
          expect(relClose(l.delay, q.delay, 1e-12), `link ${i} delay ${l.delay} vs ${q.delay}`).toBe(true);
        });
        expect(rd.knobs.map((k) => k.id)).toEqual(c.knobIds);
        expect(rd.knobValues.length).toBe(c.knobValues.length);
        rd.knobValues.forEach((v, i) => {
          expect(Math.abs(v - c.knobValues[i]), `knobValues[${i}]`).toBeLessThanOrEqual(1e-15);
        });
      });
    });
  }
});
