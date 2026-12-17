// Scenario 3, `e1-record-convergence` (docs/plans/experiment.md, section 4.9 and 4.4; addendum F5): criterion E1.
// The measured CSD of a noise-driven rig converges to the analytic CSD with the square root of the averages.
import type { CTensor, Csd, Plant, RigConfig, SpectralModel } from "../../contracts";
import { linearFit, relativeError } from "../../foundation";
import { target } from "../deps";
import { defaultRig } from "../rig";
import { FREQS } from "./constants";
import { compileMachine, machinePlant, makeRig, meanOf, priorMeans, stdTable } from "./lab";
import type { ScenarioDef } from "./types";

/** Predicted relative error with K effective averages (plan 4.4): sqrt(sum_f (tr S_n(f))^2 / K) / |S_total|_F. */
function predictedError(neural: CTensor, total: CTensor, K: number): number {
  const [F, M] = neural.shape;
  let num = 0;
  for (let f = 0; f < F; f++) {
    let tr = 0;
    for (let i = 0; i < M; i++) tr += neural.re[f * M * M + i * M + i];
    num += tr * tr;
  }
  let den = 0;
  for (let q = 0; q < total.re.length; q++) den += total.re[q] ** 2 + total.im[q] ** 2;
  return Math.sqrt(num / K) / Math.sqrt(den);
}

export const e1RecordConvergence: ScenarioDef = {
  id: "e1-record-convergence",
  title: "E1: measured spectra converge as the record grows",
  description:
    "Noise-driven rig on the idealised machine, Welch estimate at record lengths 16 to 1024 s, two seeds each: the error against the analytic CSD must fall with the square root of the number of averages (criterion E1). MAR estimates of the same records are reported.",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const table = stdTable();
    const c = compileMachine(table, { idealised: true });
    const analytic = machinePlant(c);
    const prior = priorMeans(analytic);
    analytic.setKnobs(prior);
    const sAn: Csd = await analytic.csd(FREQS);
    const durations = ctx.smoke ? [8, 32] : [16, 64, 256, 1024];
    const seeds = ctx.smoke ? [ctx.seed] : [ctx.seed, ctx.seed + 1];
    const base: RigConfig = { ...defaultRig(), fs: 125, sensorNoise: 0, driveLevel: 1, estimator: "welch" };

    const welchErr: number[] = [];
    const marErr: number[] = [];
    const Ks: number[] = [];
    let simulated = 0;
    let runs = 0;
    let step = 0;
    const total = durations.length * seeds.length;
    for (const d of durations) {
      const ew: number[] = [];
      const em: number[] = [];
      let K = NaN;
      for (const s of seeds) {
        const rigW = makeRig(c, { ...base, duration: d, seed: s }, { drive: "noise" });
        rigW.setKnobs(prior);
        ew.push(relativeError((await rigW.csd(FREQS)).data, sAn.data));
        K = rigW.diagnostics.last?.effectiveAverages ?? NaN;
        // The same records (same seed: same drive) through the pipeline's MAR estimator.
        const rigM = makeRig(c, { ...base, duration: d, seed: s, estimator: "mar" }, { drive: "noise" });
        rigM.setKnobs(prior);
        em.push(relativeError((await rigM.csd(FREQS)).data, sAn.data));
        simulated += rigW.diagnostics.simulatedSeconds + rigM.diagnostics.simulatedSeconds;
        runs += rigW.diagnostics.evaluations + rigM.diagnostics.evaluations;
        ctx.progress((++step / total) * 0.95, `record ${d} s, seed ${s}`);
      }
      welchErr.push(meanOf(ew));
      marErr.push(meanOf(em));
      Ks.push(K);
      rep.metric(`e1.error.${d}`, `Welch error against the analytic CSD, ${d} s record (mean of ${seeds.length})`, meanOf(ew), "");
      rep.metric(`e1.mar.error.${d}`, `MAR(8) error against the analytic CSD, ${d} s record (mean of ${seeds.length})`, meanOf(em), "");
    }
    const lnK = Ks.map(Math.log);
    const fitW = linearFit(lnK, welchErr.map(Math.log));
    rep.metric("e1.slope", "Slope of ln(error) against ln(effective averages)", fitW.slope, "");
    rep.metric("e1.slope-deviation", "|slope + 0.5|", Math.abs(fitW.slope + 0.5), "", { op: "<=", value: 0.1 });
    const last = durations.length - 1;
    rep.metric("e1.error-longest", `Welch error at the longest record (${durations[last]} s)`, welchErr[last], "", { op: "<=", value: 0.08 });
    rep.metric("e1.effective-averages-longest", `Effective averages at the longest record (${durations[last]} s)`, Ks[last], "count");

    // Prediction of plan 4.4 from the analytic neural CSD (lead field applied, no channel noise).
    const spectra = c.dynamics.spectra;
    const silent: SpectralModel = { innovation: (f, r) => spectra.innovation(f, r), noiseCommon: () => 0, noiseSpecific: () => 0 };
    const T = (analytic as Required<Plant>).transfer(FREQS);
    const neural = target.extras.csdFromTransfer(T, FREQS, silent).data;
    rep.metric("e1.measured-over-predicted", `Measured over predicted Welch error at ${durations[last]} s`, welchErr[last] / predictedError(neural, sAn.data, Ks[last]), "");
    rep.metric("e1.mar.error-longest", `MAR(8) error at the longest record (${durations[last]} s): bias, not noise`, marErr[last], "");

    // Extra criterion: the multisine rig against the analytic plant.
    const ms = makeRig(c, { ...defaultRig(), duration: 12, sensorNoise: 0 }, { drive: "multisine" });
    ms.setKnobs(prior);
    rep.metric("e1.multisine-floor", "Multisine rig (12 s, no sensor noise) against the analytic CSD", relativeError((await ms.csd(FREQS)).data, sAn.data), "", { op: "<=", value: 2e-3 });
    simulated += ms.diagnostics.simulatedSeconds;
    runs += ms.diagnostics.evaluations;

    const common = { plot: "e1.convergence", xLabel: "effective averages K", yLabel: "relative CSD error", yScale: "log" as const };
    rep.series({ id: "e1.welch", label: "Welch", x: Ks, y: welchErr, ...common });
    rep.series({ id: "e1.mar", label: "MAR(8), pipeline", x: Ks, y: marErr, ...common });
    rep.series({ id: "e1.sqrt-law", label: "K^-1/2 through the first point", x: Ks, y: Ks.map((k) => welchErr[0] * Math.sqrt(Ks[0] / k)), ...common });
    rep.note(`Rig runs: ${runs}; simulated ${simulated.toFixed(0)} s of model time; analytic plant evaluations: 1.`);
    rep.note("MAR is the EEG pipeline's estimator (order 8, 2 s windows); its error is a bias of the method and does not fall with the record length.");
    ctx.progress(1, "done");
  },
};
