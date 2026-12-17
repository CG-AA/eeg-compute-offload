// Scenario 15, `rig-in-the-loop` (docs/plans/experiment.md, section 4.9, D2, D4; addendum F1, F7): a fit with the
// measured multisine rig in the loop, calibrated once at the default table; the same protocol with the analytic plant.
import type { Csd, Plant } from "../../contracts";
import { relativeError } from "../../foundation";
import { posteriorSd, referencePointCalibration, sensitivity } from "../fit";
import { defaultRig } from "../rig";
import { FIT_RIG, FREQS, PLANTED_DELTA, PLANTED_KNOB_ID } from "./constants";
import { Tally, assertCalibrationAwayFromTruth, compileMachine, fitPair, knobIndex, lagTargetBase, lagTargets, lowDampingNote, machinePlant, makeRig, maxKnobDifference, priorMeans, refPlant, stdTable } from "./lab";
import type { FitOpts } from "./lab";
import type { ScenarioDef } from "./types";

/** Noise level (relative) at which the posterior sd of knob `k` reaches `target`, by bisection in log. */
function noiseLevelFor(sdAt: (noise: number) => number, target: number): number {
  let lo = Math.log(1e-12);
  let hi = Math.log(1e3);
  if (sdAt(Math.exp(lo)) >= target || sdAt(Math.exp(hi)) <= target) return NaN;
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (sdAt(Math.exp(mid)) < target) lo = mid;
    else hi = mid;
  }
  return Math.exp(0.5 * (lo + hi));
}

/** Fit phase: calibrate, then the pair of fits. No truth argument (plan D10). */
async function calibratedPair(plant: Plant, refCsd0: Csd, targets: { base: Csd; planted: Csd }, opts: FitOpts) {
  const cal = await referencePointCalibration(plant, refCsd0);
  return fitPair(cal, targets, opts);
}

export const rigInTheLoop: ScenarioDef = {
  id: "rig-in-the-loop",
  title: "A fit with the measured rig in the loop",
  description:
    "The realistic machine measured as a rig with a known periodic drive (multisine, one region at a time, 4 periods per region), calibrated once at the default table, fits the planted +0.338; the same protocol with the analytic plant gives the parity reference. Judged as an extra criterion.",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const table = stdTable();
    const c = compileMachine(table);
    const reference = refPlant(table);
    const prior = priorMeans(reference);
    reference.setKnobs(prior);
    const refCsd0 = await reference.csd(FREQS);
    assertCalibrationAwayFromTruth(prior, [lagTargetBase(ctx.seed)]);
    const targets = await lagTargets(ctx.seed);
    const opts: FitOpts = ctx.smoke ? { ...FIT_RIG, maxIterations: 3 } : { ...FIT_RIG };
    const cfg = { ...defaultRig(), duration: 24, seed: ctx.seed };

    const rig = makeRig(c, cfg, { drive: "multisine" });
    const pair = await calibratedPair(rig, refCsd0, targets, opts);
    ctx.progress(0.6, "rig in the loop");
    const tally = new Tally();
    const analytic = tally.wrap(machinePlant(c));
    const pairA = await calibratedPair(analytic, refCsd0, targets, opts);
    ctx.progress(0.7, "analytic plant in the loop");

    rep.metric("ril.deviation", "|recovered difference - 0.338|, rig in the loop, calibrated", Math.abs(pair.difference - PLANTED_DELTA), "log units", { op: "<=", value: 0.05 });
    rep.metric("ril.parity", "Largest knob difference of the planted fit, rig against analytic plant (same protocol)", maxKnobDifference(pair.planted.knobs, pairA.planted.knobs), "log units", { op: "<=", value: 0.02 });
    rep.metric("ril.recovered-difference", "Recovered difference, rig in the loop", pair.difference, "log units");
    rep.metric("ril.analytic.recovered-difference", "Recovered difference, analytic plant in the loop (same protocol)", pairA.difference, "log units");
    rep.metric("ril.evaluations", "Rig runs (measurements), calibration included", rig.diagnostics.evaluations, "count");
    rep.metric("ril.machine-seconds", "Simulated model time of the rig runs", rig.diagnostics.simulatedSeconds, "s (model)");
    if (pair.base.failedEvaluations + pair.planted.failedEvaluations > 0)
      rep.note(`Rig runs that failed (diverged or non-finite): ${pair.base.failedEvaluations + pair.planted.failedEvaluations}.`);

    // Repeatability: two independent rigs (other seeds: other sensor noise) at the same knobs.
    const probes = [makeRig(c, { ...cfg, seed: ctx.seed + 1 }, { drive: "multisine" }), makeRig(c, { ...cfg, seed: ctx.seed + 2 }, { drive: "multisine" })];
    const m: Csd[] = [];
    for (const p of probes) {
      p.setKnobs(prior);
      m.push(await p.csd(FREQS));
    }
    const repeatability = relativeError(m[0].data, m[1].data) / Math.SQRT2;
    rep.metric("ril.repeatability", "Relative difference of two rig CSDs at the same knobs, divided by sqrt(2)", repeatability, "");
    ctx.progress(0.85, "repeatability");

    // Sensor noise at which the posterior sd of the planted knob reaches 0.05, with the noise level scaled linearly
    // from the measured repeatability at the rig's sensor noise.
    const s = await sensitivity(analytic, FREQS, { at: prior, step: 1e-4, central: true });
    const ip = knobIndex(analytic, PLANTED_KNOB_ID);
    const pv = analytic.knobs.map((k) => k.priorVar);
    const level = noiseLevelFor((n) => posteriorSd(s, n, pv)[ip], 0.05);
    const mpv = c.params.metresPerVolt;
    rep.metric("ril.sensor-noise", "Sensor noise of the rig, RMS", cfg.sensorNoise, "model volts");
    rep.metric("ril.sensor-noise-m", "Sensor noise of the rig, RMS, in metres", cfg.sensorNoise * mpv, "m");
    if (Number.isFinite(level) && repeatability > 0) {
      const limit = (cfg.sensorNoise * level) / repeatability;
      rep.metric("ril.sensor-noise-limit", "Sensor noise at which the posterior sd of A2[3<-4] reaches 0.05", limit, "model volts");
      rep.metric("ril.sensor-noise-limit-m", "Sensor noise at which the posterior sd of A2[3<-4] reaches 0.05, in metres", limit * mpv, "m");
    } else {
      rep.note("ril.sensor-noise-limit: the posterior sd does not cross 0.05 in the searched range, or the repeatability is zero; left out.");
    }
    const zNote = lowDampingNote(c, pair.planted.knobs, "rig-in-the-loop");
    if (zNote) rep.note(zNote);

    const K = prior.length;
    const x = Array.from({ length: K }, (_, k) => k + 1);
    const common = { plot: "ril.gains", xLabel: "knob index", yLabel: "log-gain", yScale: "linear" as const };
    rep.series({ id: "ril.gains.recovered.rig", label: "recovered, planted target, rig in the loop", x, y: Array.from(pair.planted.knobs), ...common });
    rep.series({ id: "ril.gains.recovered.analytic", label: "recovered, planted target, analytic plant in the loop", x, y: Array.from(pairA.planted.knobs), ...common });

    rep.note(
      "The rig is driven with a known periodic test drive (multisine), one region at a time; the cross-spectrum is built from the measured transfer. " +
        "Jacobian measured once with step 0.2 and shared by the two fits; calibration once at the default table, which differs from the targets' truth (addendum F1).",
    );
    rep.note(
      `Sensor noise ${cfg.sensorNoise} model volts RMS = ${(cfg.sensorNoise * mpv * 1e12).toPrecision(3)} pm at ${mpv} m per model volt. ` +
        "Reaching this needs high-end capacitive or interferometric displacement sensing.",
    );
    rep.note(
      `Rig runs: ${rig.diagnostics.evaluations} (plus ${probes.length} for the repeatability probes); simulated ${rig.diagnostics.simulatedSeconds.toFixed(0)} s of model time; ` +
        `analytic plant evaluations: ${tally.count}.`,
    );
    ctx.progress(1, "done");
  },
};
