// Locked acceptance tests, unit "target": the reference plant, spectra, lead field, state space.
// Plan docs/plans/target.md section 6: X-plant, X-csd, X-spectra, X-noise, X-leadfield,
// X-statespace, X-spm-diverge, X-planted, X-speed (X-speed as amended by ADDENDUM D2).
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import type { DcmTable } from "../../../src/contracts";
import { allFinite, eye, frob, median, relErr, signalCsd, stateSpaceTransfer, thrown } from "./helpers";
import type { CodedError } from "./helpers";

const FREQS = PAPER_FREQS_HZ;
const V = [0.3, -0.2, 0.25, 0.1, -0.15, 0.338, 0.2, -0.3, 0.15, -0.1, 0.05, 0.12];

function expectTargetError(fn: () => unknown, codes: readonly string[]): void {
  const e = thrown(fn) as CodedError | undefined;
  expect(e, `expected TargetError ${codes.join(" or ")}`).toBeDefined();
  expect(e!.name).toBe("TargetError");
  expect(codes).toContain(e!.code);
}

function relClose(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol * Math.abs(b);
}

describe("target reference plant", () => {
  it("X-plant: knobs, currentTable, copy semantics, errors", async () => {
    const t = target.defaultTable();
    const p = target.referencePlant(t);
    expect(p.outputs).toBe(4);
    expect(p.knobs.map((k) => k.id)).toEqual(target.knobsOf(t).map((k) => k.id));
    expect([...p.getKnobs()]).toEqual(new Array<number>(12).fill(0));
    const T0 = p.transfer(FREQS);

    p.setKnobs(V);
    expect([...p.getKnobs()]).toEqual(V);
    const k = p.getKnobs();
    k[0] = 99;
    expect(p.getKnobs()[0], "getKnobs returns a copy").toBe(V[0]);
    const T1 = p.transfer(FREQS);
    expect(relErr(T1, T0), "transfer changes after setKnobs").toBeGreaterThan(1e-4);
    expect(p.currentTable().A[1][2][3]).toBe(V[5]);

    const S1 = await p.csd(FREQS);
    const q = target.referencePlant(target.extras.withKnobs(t, V));
    for (let i = 0; i < V.length; i++) expect(Math.abs(q.getKnobs()[i] - V[i])).toBeLessThanOrEqual(1e-15);
    const S2 = await q.csd(FREQS);
    expect(relErr(S2.data, S1.data), "plant from withKnobs(t, v) gives the same CSD").toBeLessThanOrEqual(1e-13);

    // Mutating the caller's table afterwards changes nothing.
    t.A[1][2][3] = 1.7;
    t.A[0][3][0] = -1.1;
    t.G[0][0] = 0.5;
    t.L[0][0] = 3;
    t.J[1][2] = 0.4;
    const S3 = await p.csd(FREQS);
    expect(relErr(S3.data, S1.data), "plant unaffected by later changes to the table").toBe(0);

    // No clamping: values outside [min, max], and -32 (link off), are used as given.
    const out = [...V];
    out[0] = 3.5;
    out[1] = -32;
    p.setKnobs(out);
    expect([...p.getKnobs()]).toEqual(out);

    expect(thrown(() => p.setKnobs(V.slice(0, 11))), "setKnobs of the wrong length throws").toBeDefined();
    expect(thrown(() => p.setKnobs([...V, 0])), "setKnobs of the wrong length throws").toBeDefined();
    const nan = [...V];
    nan[3] = Number.NaN;
    expect(thrown(() => p.setKnobs(nan)), "setKnobs with a non-finite value throws").toBeDefined();
    expectTargetError(() => p.transfer([0]), ["bad-frequency"]);
  });

  it("X-csd: Hermitian slices; csd equals csdFromTransfer(transfer, spectra) to 1e-13", async () => {
    const t = target.defaultTable();
    const p = target.referencePlant(t);
    const S = await p.csd(FREQS);
    expect(Array.from(S.freqs)).toEqual([...FREQS]);
    expect([...S.data.shape]).toEqual([42, 4, 4]);
    const M = 4;
    for (let f = 0; f < 42; f++) {
      let maxAbs = 0;
      let maxDev = 0;
      for (let i = 0; i < M; i++) {
        for (let j = 0; j < M; j++) {
          const a = (f * M + i) * M + j;
          const b = (f * M + j) * M + i;
          maxAbs = Math.max(maxAbs, Math.hypot(S.data.re[a], S.data.im[a]));
          maxDev = Math.max(maxDev, Math.hypot(S.data.re[a] - S.data.re[b], S.data.im[a] + S.data.im[b]));
        }
      }
      expect(maxDev, `slice ${f} Hermitian`).toBeLessThanOrEqual(1e-12 * maxAbs);
    }
    const viaBuilder = target.extras.csdFromTransfer(p.transfer(FREQS), FREQS, target.extras.spectra(t));
    expect(relErr(S.data, viaBuilder.data)).toBeLessThanOrEqual(1e-13);
  });

  it("X-spectra: innovation, common and channel noise follow spm_csd_mtf_gu (exponent of channel 0)", () => {
    const base = target.defaultTable();
    const a = base.a.map((r) => [...r] as [number, number]);
    a[1] = [0.3, -0.2];
    const t: DcmTable = { ...base, a, b: [0.1, 0.2], c: [[0.4, 0.1], [0.2, 0.9], [-0.3, 0.5], [0.1, -0.4]] };
    const sp = target.extras.spectra(t);
    const tol = 1e-13;
    expect(relClose(sp.innovation(10, 1), Math.exp(0.3) * Math.pow(10, -Math.exp(-0.2)), tol)).toBe(true);
    expect(relClose(sp.innovation(10, 0), 1 * Math.pow(10, -1), tol)).toBe(true);
    expect(relClose(sp.noiseCommon(10), Math.exp(0.1 - 2) * Math.pow(10, -Math.exp(0.2)), tol)).toBe(true);
    expect(relClose(sp.noiseSpecific(10, 1), Math.exp(0.2 - 2) * Math.pow(10, -Math.exp(0.1)), tol)).toBe(true);
    expect(relClose(sp.noiseSpecific(10, 3), Math.exp(0.1 - 2) * Math.pow(10, -Math.exp(0.1)), tol)).toBe(true);
  });

  it("X-noise: noise share <= 0.20 at the default lead field, >= 0.90 with L = I", () => {
    const t = target.defaultTable();
    const share = target.extras.noiseShare(t);
    const shareUnit = target.extras.noiseShare({ ...t, L: eye(4) });
    console.log(`X-noise: noise share ${share} (L = 10 I), ${shareUnit} (L = I)`);
    expect(share).toBeLessThanOrEqual(0.2);
    expect(shareUnit).toBeGreaterThanOrEqual(0.9);
  });

  it("X-leadfield: synthetic 8 x 4 lead field is orthonormal times 10 and keeps the signal norm", async () => {
    const t = target.defaultTable();
    const L = target.extras.syntheticLeadfield(8, 4);
    expect(L.length).toBe(8);
    for (let m = 0; m < 8; m++) {
      expect(L[m].length).toBe(4);
      for (let r = 0; r < 4; r++) {
        const want = 10 * Math.sqrt(2 / 8) * Math.cos((Math.PI * (2 * m + 1) * (r + 1)) / (2 * 8));
        expect(Math.abs(L[m][r] - want), `L[${m}][${r}]`).toBeLessThanOrEqual(1e-12);
      }
    }
    for (let i = 0; i < 4; i++) {
      let colSum = 0;
      for (let m = 0; m < 8; m++) colSum += L[m][i];
      expect(Math.abs(colSum), `column ${i} sum`).toBeLessThanOrEqual(1e-12);
      for (let j = 0; j < 4; j++) {
        let dot = 0;
        for (let m = 0; m < 8; m++) dot += L[m][i] * L[m][j];
        expect(Math.abs(dot - (i === j ? 100 : 0)), `(L^T L)[${i}][${j}]`).toBeLessThanOrEqual(1e-12);
      }
    }
    const t8 = target.extras.withLeadfield(t, L);
    expect(t8.L).toEqual(L);
    expect(t8.c.length).toBe(8);
    for (const row of t8.c) expect(row).toEqual(t.c[0]);
    const p4 = target.referencePlant(t);
    const p8 = target.referencePlant(t8);
    expect(p8.outputs).toBe(8);
    const T4 = p4.transfer(FREQS);
    const T8 = p8.transfer(FREQS);
    expect([...T8.shape]).toEqual([42, 8, 4]);
    const sp = target.extras.spectra(t);
    const n4 = frob(signalCsd(T4, FREQS, (f, r) => sp.innovation(f, r)));
    const n8 = frob(signalCsd(T8, FREQS, (f, r) => sp.innovation(f, r)));
    expect(Math.abs(n8 - n4) / n4, `signal norm ${n8} vs ${n4}`).toBeLessThanOrEqual(1e-10);
    const S8 = await p8.csd(FREQS);
    expect([...S8.data.shape]).toEqual([42, 8, 8]);
    expect(allFinite(S8.data)).toBe(true);
  });

  it("X-statespace: augmented lag state space reproduces the transfer; eigenvalues; pure throws", () => {
    const t = target.defaultTable();
    const ss = target.extras.stateSpace(t);
    expect(ss.n).toBe(68);
    expect(ss.inputs).toBe(4);
    expect(ss.outputs).toBe(4);
    expect(ss.A.length).toBe(68 * 68);
    expect(ss.B.length).toBe(68 * 4);
    expect(ss.C.length).toBe(4 * 68);
    expect(ss.stateLabels.length).toBe(68);
    const Tss = stateSpaceTransfer(ss, FREQS);
    const Tp = target.referencePlant(t).transfer(FREQS);
    expect(relErr(Tss, Tp)).toBeLessThanOrEqual(1e-10);

    expectTargetError(() => target.extras.stateSpace({ ...t, delayModel: "pure" }), ["unsupported-delay-model"]);

    const want = { none: -32.597, lag: -31.604, spm: -30.599 } as const;
    for (const model of ["none", "lag", "spm"] as const) {
      const st = target.extras.stability({ ...t, delayModel: model });
      expect(st.maxRealEig, `${model} maxRealEig`).toBeTypeOf("number");
      expect(Math.abs((st.maxRealEig as number) - want[model]), `${model}: ${st.maxRealEig}`).toBeLessThanOrEqual(0.01);
      expect(st.stable).toBe(true);
    }
    const sp = target.extras.stability({ ...t, delayModel: "pure" });
    expect(sp.maxRealEig).toBeNull();
    expect(sp.freqHz).toBeNull();
    expect(sp.zeta).toBeNull();
    expect(sp.stable).toBeNull();
  });

  it("X-spm-diverge: all knobs at +1.5 under spm does not converge and the plant refuses it", () => {
    const base = target.defaultTable();
    const t = target.extras.withKnobs({ ...base, delayModel: "spm" }, new Array<number>(12).fill(1.5));
    expect(t.delayModel).toBe("spm");
    expect(target.extras.spmDelayInfo(t).converged).toBe(false);
    const p = target.referencePlant(t);
    expectTargetError(() => p.transfer([10]), ["spm-delay-not-converged", "spm-delay-not-finite"]);
    const lag = target.referencePlant({ ...t, delayModel: "lag" });
    expect(thrown(() => lag.transfer([10])), "the same table under lag does not throw").toBeUndefined();
  });

  it("X-planted: +0.338 on A{2} 4->3 moves the lag CSD by between 5e-4 and 5e-3", async () => {
    const t = target.defaultTable();
    const v = new Array<number>(12).fill(0);
    v[5] = 0.338;
    const a = await target.referencePlant(t).csd(FREQS);
    const b = await target.referencePlant(target.extras.withKnobs(t, v)).csd(FREQS);
    const err = relErr(b.data, a.data);
    console.log(`X-planted: CSD relErr ${err}`);
    expect(err).toBeGreaterThanOrEqual(5e-4);
    expect(err).toBeLessThanOrEqual(5e-3);
  });

  it("X-speed: referencePlant construction + transfer + csd on 42 bins, median of 5, <= 30 ms (lag, 4 regions)", async () => {
    const t = target.defaultTable();
    expect(t.delayModel).toBe("lag");
    // Six different knob vectors (one warm-up, five timed), so no result can come from a cache.
    const tables = Array.from({ length: 6 }, (_, i) => {
      const v = new Array<number>(12).fill(0);
      v[i % 12] = 0.01 * (i + 1);
      return target.extras.withKnobs(t, v);
    });
    const run = async (tab: DcmTable): Promise<number> => {
      const t0 = performance.now();
      const p = target.referencePlant(tab);
      p.transfer(FREQS);
      await p.csd(FREQS);
      return performance.now() - t0;
    };
    await run(tables[0]);
    const times: number[] = [];
    for (let i = 1; i < 6; i++) times.push(await run(tables[i]));
    const med = median(times);
    console.log(`X-speed: median ${med.toFixed(2)} ms (${times.map((x) => x.toFixed(2)).join(", ")})`);
    expect(med).toBeLessThanOrEqual(30);
  });
});

