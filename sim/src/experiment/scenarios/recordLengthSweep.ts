// Scenario 12, `record-length-sweep` (docs/plans/experiment.md, section 4.9, D3; addendum F1), report only:
// what record length a fit would need with a random drive, and the bias of the pipeline's MAR estimator.
import type { CTensor, Csd, Plant, RigConfig } from "../../contracts";
import { relativeError } from "../../foundation";
import { bandWeight, defaultRig, defaultRigExtras, sampledDrivePlant } from "../rig";
import type { RigDeps } from "../rig";
import { marCsd, marProjection } from "../spectral";
import { FIT_ANALYTIC, FREQS, PLANTED_DELTA } from "./constants";
import { RIG_DEPS, Tally, compileMachine, fitPair, lagTargets, machinePlant, makeRig, meanOf, priorMeans, stdTable } from "./lab";
import type { ScenarioDef } from "./types";

/** Seconds of record for K Welch averages of 2 s segments at 50% overlap (plan 4.9 item 12). */
const SECONDS_PER_AVERAGE = 1.056;
const PROJECTION_GRID = 4000;

/** Adds Gn to every entry and Gs to the diagonal, as the rig does after estimating (plan D1). */
function withModelNoise(s: CTensor, freqs: readonly number[], spectra: { noiseCommon(f: number): number; noiseSpecific(f: number, m: number): number }): CTensor {
  const [F, M] = s.shape;
  const re = Float64Array.from(s.re);
  const im = Float64Array.from(s.im);
  for (let f = 0; f < F; f++) {
    const gn = spectra.noiseCommon(freqs[f]);
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) re[f * M * M + i * M + j] += gn;
      re[f * M * M + i * M + i] += spectra.noiseSpecific(freqs[f], i);
    }
  }
  return { shape: [F, M, M], re, im };
}

export const recordLengthSweep: ScenarioDef = {
  id: "record-length-sweep",
  title: "Record length sweep: what a fit would need with a random drive",
  description:
    "A surrogate rig with K-average random-drive estimates (K = 64 to 16384) in the fit loop; time-domain Welch and MAR estimates against the analytic CSD; the MAR model-order bias with infinite data; the multisine rig for comparison. Report only.",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const c = compileMachine(table, { idealised: true });
    const analytic = machinePlant(c);
    const prior = priorMeans(analytic);
    analytic.setKnobs(prior);
    const sAn: Csd = await analytic.csd(FREQS);
    const spectra = c.dynamics.spectra;

    // ── a. Surrogate rig in the fit loop ──
    const Ks = ctx.smoke ? [64, 256] : [64, 256, 1024, 4096, 16384];
    const seeds = ctx.smoke ? [ctx.seed] : [ctx.seed, ctx.seed + 1, ctx.seed + 2, ctx.seed + 3];
    const targets = await lagTargets(ctx.seed);
    const surErr: number[] = [];
    const surDev: number[] = [];
    let step = 0;
    const totalA = Ks.length * seeds.length;
    for (const K of Ks) {
      const errs: number[] = [];
      const devs: number[] = [];
      for (const s of seeds) {
        const p: Plant = tally.wrap(sampledDrivePlant(machinePlant(c), spectra, { averages: K, seed: s }));
        p.setKnobs(prior);
        errs.push(relativeError((await p.csd(FREQS)).data, sAn.data));
        const pair = await fitPair(p, targets, FIT_ANALYTIC);
        devs.push(Math.abs(pair.difference - PLANTED_DELTA));
        ctx.progress((++step / totalA) * 0.6, `surrogate K = ${K}, seed ${s}`);
      }
      surErr.push(meanOf(errs));
      surDev.push(meanOf(devs));
      rep.metric(`rl.surrogate.${K}.csd-error`, `Surrogate rig with ${K} averages against the analytic CSD (mean of ${seeds.length})`, meanOf(errs), "");
      rep.metric(`rl.surrogate.${K}.deviation-mean-abs`, `Mean |recovered difference - 0.338|, surrogate rig with ${K} averages in the loop`, meanOf(devs), "log units");
      rep.metric(`rl.surrogate.${K}.record-seconds`, `Record per evaluation for ${K} averages (2 s segments, 50% overlap)`, K * SECONDS_PER_AVERAGE, "s (model)");
    }
    const secs = Ks.map((K) => K * SECONDS_PER_AVERAGE);
    rep.series({ id: "rl.surrogate.csd-error", label: "surrogate rig, CSD error", x: secs, y: surErr, plot: "rl.surrogate", xLabel: "record per evaluation [s, model]", yLabel: "relative CSD error / |deviation|", yScale: "log" });
    rep.series({ id: "rl.surrogate.deviation", label: "surrogate rig in the loop, mean |deviation| of the planted difference", x: secs, y: surDev, plot: "rl.surrogate", xLabel: "record per evaluation [s, model]", yLabel: "relative CSD error / |deviation|", yScale: "log" });

    // ── b. Time domain: Welch, MAR (pipeline), MAR (pooled) on the same records ──
    const durations = ctx.smoke ? [16] : [16, 64, 256];
    const pooledDeps: RigDeps = { simulate: RIG_DEPS.simulate, estimate: (z, fs, fq, o) => marCsd(z, fs, fq, { order: o.marOrder, mode: "pooled" }) };
    const errs = { welch: [] as number[], pipe: [] as number[], pooled: [] as number[] };
    let pooled256: Csd | null = null;
    let simulated = 0;
    let rigRuns = 0;
    for (const d of durations) {
      const cfg: RigConfig = { ...defaultRig(), duration: d, seed: ctx.seed };
      const rw = makeRig(c, { ...cfg, estimator: "welch" }, { drive: "noise" });
      const rp = makeRig(c, { ...cfg, estimator: "mar" }, { drive: "noise" });
      const rq = makeRig(c, { ...cfg, estimator: "mar" }, { drive: "noise" }, pooledDeps);
      const out: Csd[] = [];
      for (const r of [rw, rp, rq]) {
        r.setKnobs(prior);
        out.push(await r.csd(FREQS));
        simulated += r.diagnostics.simulatedSeconds;
        rigRuns += r.diagnostics.evaluations;
      }
      errs.welch.push(relativeError(out[0].data, sAn.data));
      errs.pipe.push(relativeError(out[1].data, sAn.data));
      errs.pooled.push(relativeError(out[2].data, sAn.data));
      if (d === 256) pooled256 = out[2];
      rep.metric(`rl.welch.${d}.error`, `Welch against the analytic CSD, ${d} s record`, errs.welch[errs.welch.length - 1], "");
      rep.metric(`rl.mar-pipeline.${d}.error`, `MAR(8), pipeline windows, against the analytic CSD, ${d} s record`, errs.pipe[errs.pipe.length - 1], "");
      rep.metric(`rl.mar-pooled.${d}.error`, `MAR(8), one model on the whole record, against the analytic CSD, ${d} s record`, errs.pooled[errs.pooled.length - 1], "");
      ctx.progress(0.6 + (0.3 * (durations.indexOf(d) + 1)) / durations.length, `time-domain record ${d} s`);
    }
    const common = { plot: "rl.time-domain", xLabel: "record [s, model]", yLabel: "relative CSD error", yScale: "log" as const };
    rep.series({ id: "rl.welch", label: "Welch", x: durations, y: errs.welch, ...common });
    rep.series({ id: "rl.mar-pipeline", label: "MAR(8), pipeline", x: durations, y: errs.pipe, ...common });
    rep.series({ id: "rl.mar-pooled", label: "MAR(8), pooled", x: durations, y: errs.pooled, ...common });

    // MAR with infinite data: projection of the spectrum of the measured signals (drive band, sensor floor, lead field).
    const fs = defaultRig().fs;
    const sensor = defaultRig().sensorNoise;
    const band = defaultRigExtras(defaultRig()).band;
    const df = fs / (2 * PROJECTION_GRID);
    const grid = Array.from({ length: PROJECTION_GRID }, (_, g) => (g + 0.5) * df);
    const T = (analytic as Required<Plant>).transfer(grid); // [G, M, R]
    const [, M, R] = T.shape;
    const L = c.dynamics.leadfield;
    const floor = new Float64Array(M * M);
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) for (let r = 0; r < R; r++) floor[i * M + j] += (L[i][r] * L[j][r] * sensor * sensor) / fs;
    const spectrumAt = (f: number): CTensor => {
      const g = Math.min(PROJECTION_GRID - 1, Math.max(0, Math.round(f / df - 0.5)));
      const w = bandWeight(f, band);
      const gu = Array.from({ length: R }, (_, r) => (w > 0 ? w * spectra.innovation(f, r) : 0));
      const re = Float64Array.from(floor);
      const im = new Float64Array(M * M);
      for (let i = 0; i < M; i++)
        for (let j = 0; j < M; j++)
          for (let r = 0; r < R; r++) {
            if (gu[r] === 0) continue;
            const a = g * M * R + i * R + r;
            const b = g * M * R + j * R + r;
            re[i * M + j] += gu[r] * (T.re[a] * T.re[b] + T.im[a] * T.im[b]);
            im[i * M + j] += gu[r] * (T.im[a] * T.re[b] - T.re[a] * T.im[b]);
          }
      return { shape: [M, M], re, im };
    };
    const proj = marProjection(spectrumAt, fs, defaultRig().marOrder, FREQS, { grid: PROJECTION_GRID });
    const projTotal = withModelNoise(proj.data, FREQS, spectra);
    rep.metric("rl.mar.projection-bias", "MAR(8) with infinite data (projection of the measured spectrum) against the analytic CSD", relativeError(projTotal, sAn.data), "");
    if (pooled256) rep.metric("rl.mar-pooled.256.error-vs-projection", "Pooled MAR(8) on 256 s against the infinite-data projection", relativeError(pooled256.data, projTotal), "");
    else rep.note("rl.mar-pooled.256.error-vs-projection: no 256 s record in this run (smoke); left out.");

    // ── c. Multisine rig for comparison ──
    const ms = makeRig(c, { ...defaultRig(), duration: 12, seed: ctx.seed }, { drive: "multisine" });
    ms.setKnobs(prior);
    const sMs = await ms.csd(FREQS);
    rep.metric("rl.multisine.record-seconds", "Multisine rig: simulated model time per evaluation", ms.diagnostics.simulatedSeconds, "s (model)");
    rep.metric("rl.multisine.csd-error", "Multisine rig (12 s, default sensor noise) against the analytic CSD", relativeError(sMs.data, sAn.data), "");
    simulated += ms.diagnostics.simulatedSeconds;
    rigRuns += ms.diagnostics.evaluations;

    rep.note(
      "Conclusion (plan D3): a CSD estimated from a random drive has a relative error of about 2 / sqrt(K) for K averages, while a fit needs about 0.05% " +
        "(the planted +0.338 moves the CSD by 0.13%); that is more than 10^7 averages per evaluation. Fits with a measured rig therefore use the multisine drive. " +
        "The pipeline's MAR(8) is biased (model order and short windows); it is reported, never used inside a fit against an analytic target.",
    );
    rep.note("Surrogate targets: lag reference at truthVector(seed + 100) and the same plus 0.338 (addendum F1).");
    rep.note(`Surrogate plant evaluations: ${tally.count}; rig runs: ${rigRuns}; simulated ${simulated.toFixed(0)} s of model time.`);
    ctx.progress(1, "done");
  },
};
