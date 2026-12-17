// Scenario 7, `e5-coupling-off` (docs/plans/experiment.md, section 4.9, D11; addendum F4): criterion E5.
// With all extrinsic gains at +2 the regions are coherent (>= 0.2); with the extrinsic followers off (knobs at -32)
// they are not (<= 0.05). Measured on the rig in region space, without lead field and channel noise.
import type { CTensor, Csd } from "../../contracts";
import { defaultRig } from "../rig";
import { coherence, maxOffDiagonalCoherence } from "../spectral";
import { FREQS, KNOB_OFF } from "./constants";
import { compileMachine, machinePlant, makeRig, priorMeans, stdTable } from "./lab";
import type { ScenarioDef } from "./types";

/** Largest off-diagonal magnitude-squared coherence per frequency. */
function maxCoherenceByFrequency(csd: Csd): number[] {
  const [F, M] = csd.data.shape;
  const coh = coherence(csd);
  return Array.from({ length: F }, (_, f) => {
    let m = 0;
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) if (i !== j) m = Math.max(m, coh[f * M * M + i * M + j]);
    return m;
  });
}

/** max_{i != j, f} |T_ij| / max_{i, f} |T_ii| of a measured transfer [F, R, R]. */
function crosstalk(T: CTensor): number {
  const [F, R] = T.shape;
  let off = 0;
  let diag = 0;
  for (let f = 0; f < F; f++)
    for (let i = 0; i < R; i++)
      for (let j = 0; j < R; j++) {
        const q = f * R * R + i * R + j;
        const a = Math.hypot(T.re[q], T.im[q]);
        if (i === j) diag = Math.max(diag, a);
        else off = Math.max(off, a);
      }
  return off / diag;
}

export const e5CouplingOff: ScenarioDef = {
  id: "e5-coupling-off",
  title: "E5: with the extrinsic followers off, regions are not coherent",
  description:
    "Rig measurements on the realistic machine in region space: with all extrinsic gains at +2 the largest coherence between regions must be at least 0.2; with the extrinsic followers off (knobs at -32) at most 0.05, by a noise-driven Welch record and by the multisine rig (criterion E5).",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const c = compileMachine(stdTable());
    const analytic = machinePlant(c);
    const K = analytic.knobs.length;
    const on = new Float64Array(K).fill(2);
    const off = new Float64Array(K).fill(KNOB_OFF);
    const prior = priorMeans(analytic);
    const x = { applyLeadfield: false, addModelNoise: false };

    // A silent clamp would turn the off state into a weak "on" state: make it visible.
    analytic.setKnobs(off);
    const clamped = Array.from(analytic.getKnobs()).some((v) => v > -30) ? 1 : 0;
    rep.metric("e5.knobs-clamped", "Machine plant clamps -32 (1) or stores it (0)", clamped, "", { op: "<=", value: 0 });

    const ms = makeRig(c, { ...defaultRig(), duration: 12, seed: ctx.seed }, { ...x, drive: "multisine" });
    const measure = async (k: Float64Array): Promise<Csd> => {
      ms.setKnobs(k);
      return ms.regionCsd(FREQS);
    };
    const sOn = await measure(on);
    ctx.progress(0.1, "multisine, on");
    const sOffMs = await measure(off);
    ms.setKnobs(off);
    const Toff = await ms.measuredTransfer(FREQS);
    ctx.progress(0.2, "multisine, off");
    const sPrior = await measure(prior);
    ctx.progress(0.3, "multisine, prior");

    const noiseSeconds = ctx.smoke ? 40 : 400;
    const nr = makeRig(c, { ...defaultRig(), duration: noiseSeconds, estimator: "welch", seed: ctx.seed + 1 }, { ...x, drive: "noise" });
    nr.setKnobs(off);
    const sOffNoise = await nr.regionCsd(FREQS);
    ctx.progress(0.95, "noise record, off");

    rep.metric("e5.off.max-coherence", `Largest coherence between regions, extrinsic followers off, noise drive ${noiseSeconds} s, Welch`, maxOffDiagonalCoherence(sOffNoise), "", { op: "<=", value: 0.05 });
    rep.metric("e5.off.max-coherence-multisine", "Largest coherence between regions, extrinsic followers off, multisine rig", maxOffDiagonalCoherence(sOffMs), "", { op: "<=", value: 0.05 });
    rep.metric("e5.on.max-coherence", "Largest coherence between regions, all extrinsic gains at +2, multisine rig", maxOffDiagonalCoherence(sOn), "", { op: ">=", value: 0.2 });
    rep.metric("e5.prior.max-coherence", "Largest coherence between regions, prior gains, multisine rig", maxOffDiagonalCoherence(sPrior), "");
    rep.metric("e5.off.crosstalk", "Largest cross-region transfer over largest own-region transfer, followers off", crosstalk(Toff), "");
    const w = nr.diagnostics.last;
    if (w?.effectiveAverages !== undefined) rep.metric("e5.off.effective-averages", "Effective Welch averages of the off-state noise record", w.effectiveAverages, "count");

    const common = { plot: "e5.coherence", xLabel: "frequency [Hz, model]", yLabel: "largest coherence between regions", yScale: "linear" as const };
    const fx = [...FREQS];
    rep.series({ id: "e5.coherence.on", label: "gains +2 (multisine)", x: fx, y: maxCoherenceByFrequency(sOn), ...common });
    rep.series({ id: "e5.coherence.off", label: "followers off (noise drive, Welch)", x: fx, y: maxCoherenceByFrequency(sOffNoise), ...common });
    rep.series({ id: "e5.coherence.off-multisine", label: "followers off (multisine)", x: fx, y: maxCoherenceByFrequency(sOffMs), ...common });
    rep.series({ id: "e5.coherence.prior", label: "prior gains (multisine)", x: fx, y: maxCoherenceByFrequency(sPrior), ...common });

    rep.note("The on state has all extrinsic gains at +2: at prior gains the regions are already nearly incoherent, so the criterion as first worded would pass trivially (plan D11).");
    rep.note("Followers off means the extrinsic followers (knobs at -32, SPM's 'absent'); the intrinsic followers stay on, or no drive would reach the output populations.");
    rep.note(`Rig seeds: multisine ${ctx.seed}, noise record ${ctx.seed + 1} (run seed ${ctx.seed}).`);
    rep.note(`Sensor noise ${defaultRig().sensorNoise} model volts RMS = ${(defaultRig().sensorNoise * c.params.metresPerVolt * 1e12).toPrecision(3)} pm at ${c.params.metresPerVolt} m per model volt.`);
    const runs = ms.diagnostics.evaluations + nr.diagnostics.evaluations;
    const sim = ms.diagnostics.simulatedSeconds + nr.diagnostics.simulatedSeconds;
    rep.note(`Rig runs: ${runs}; simulated ${sim.toFixed(0)} s of model time; analytic plant evaluations: 0.`);
    ctx.progress(1, "done");
  },
};
