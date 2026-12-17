// Scenario 5, `e3-planted-difference` (docs/plans/experiment.md, section 4.9, D9, D10; addendum F1 to F3): criterion E3.
// (a) No scatter: the realistic machine, uncalibrated, recovers a planted +0.338 within 0.05.
// (b) 1% stiffness scatter, 8 seeds: the machine calibrated once against the digital reference at the default table
//     recovers it within 0.12; the uncalibrated result for the same seeds is reported beside it.
import type { Contraption, Csd, Plant } from "../../contracts";
import { referencePointCalibration } from "../fit";
import { E3B_JUDGED, FIT_ANALYTIC, FREQS, PLANTED_DELTA, SCATTER_1PCT } from "./constants";
import {
  Tally,
  assertCalibrationAwayFromTruth,
  compileMachine,
  fitPair,
  lowDampingNote,
  machinePlant,
  meanOf,
  plantedTargets,
  priorMeans,
  refPlant,
  sdOf,
  stdTable,
  tableKnobs,
  transferError,
  truthVector,
} from "./lab";
import type { FitOpts } from "./lab";
import type { ScenarioDef } from "./types";

type Pair = Awaited<ReturnType<typeof fitPair>>;

/** Summed suspension stiffness of each population unit [N/m]; parts "susp:*" are the suspension rods. */
export function unitSuspensionStiffness(c: Contraption): Map<number, number> {
  const out = new Map<number, number>();
  for (const p of c.parts) {
    if (p.kind !== "stick" || !p.id.startsWith("susp:") || p.population === undefined) continue;
    const k = p.props.stiffness;
    if (!Number.isFinite(k)) continue;
    out.set(p.population, (out.get(p.population) ?? 0) + k);
  }
  return out;
}

/** Relative deviation of each unit's suspension stiffness from the nominal machine. */
function unitStiffnessDeviations(c: Contraption, nominal: Map<number, number>): number[] {
  const out: number[] = [];
  for (const [pop, k] of unitSuspensionStiffness(c)) {
    const k0 = nominal.get(pop);
    if (k0 !== undefined && k0 > 0) out.push(k / k0 - 1);
  }
  return out;
}

/** Fit phase: raw and calibrated pairs on one plant. No truth argument (plan D10). */
async function rawAndCalibrated(
  plant: Plant,
  refCsd0: Csd,
  targetsRaw: { base: Csd; planted: Csd },
  targetsCal: { base: Csd; planted: Csd },
  opts: FitOpts,
): Promise<{ raw: Pair; cal: Pair; correctionNorm: number }> {
  const raw = await fitPair(plant, targetsRaw, opts);
  const calPlant = await referencePointCalibration(plant, refCsd0);
  // The calibration adds a constant, so the raw plant's start Jacobian at the prior means is also the calibrated one's.
  const cal = await fitPair(calPlant, targetsCal, { ...opts, startJacobian: raw.base.startJacobian });
  return { raw, cal, correctionNorm: calPlant.correctionNorm };
}

export const e3PlantedDifference: ScenarioDef = {
  id: "e3-planted-difference",
  title: "E3: a planted +0.338 on A{2} 4→3 is recovered",
  description:
    "Two lag-reference targets that differ by +0.338 on A2[3<-4] are fitted with the realistic machine in the loop: (a) without scatter, uncalibrated; (b) with 1% stiffness scatter over 8 seeds, judged calibrated once against the digital reference at the default table, with the uncalibrated result beside it (criterion E3).",
  cost: "minutes",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const spec = tableKnobs(table);
    const prior = priorMeans(spec);
    const refCsd0 = await (async () => {
      const r = refPlant(table);
      r.setKnobs(prior);
      return r.csd(FREQS);
    })();
    const reference = refPlant(table);
    reference.setKnobs(prior);

    // ── Part a ──
    // Make targets: base at the prior means (judged, uncalibrated); the calibrated companion uses truthVector(seed)
    // targets, because the calibration point (prior means) must differ from every target's truth (addendum F1).
    const targetsA = await plantedTargets(table, prior);
    const baseAc = truthVector(ctx.seed, spec);
    assertCalibrationAwayFromTruth(prior, [baseAc]);
    const targetsAc = await plantedTargets(table, baseAc);
    const cA = compileMachine(table);
    const mA = tally.wrap(machinePlant(cA));
    const a = await rawAndCalibrated(mA, refCsd0, targetsA, targetsAc, FIT_ANALYTIC);
    mA.setKnobs(prior);
    rep.metric("e3a.deviation", "|recovered difference - 0.338|, realistic machine, uncalibrated", Math.abs(a.raw.difference - PLANTED_DELTA), "log units", { op: "<=", value: 0.05 });
    rep.metric("e3a.recovered-difference", "Recovered difference, realistic machine, uncalibrated", a.raw.difference, "log units");
    rep.metric("e3a.calibrated.deviation", "|recovered difference - 0.338|, realistic machine, calibrated (targets at truthVector(seed))", Math.abs(a.cal.difference - PLANTED_DELTA), "log units");
    rep.metric("e3a.calibrated.recovered-difference", "Recovered difference, realistic machine, calibrated", a.cal.difference, "log units");
    rep.metric("e3a.transfer-error", "Realistic machine against the reference, transfer, prior means", transferError(mA, reference), "");
    rep.metric("e3a.residual", "Relative residual of the uncalibrated base fit", a.raw.base.residual, "");
    const zNote = lowDampingNote(cA, a.raw.planted.knobs, "e3a");
    if (zNote) rep.note(zNote);
    ctx.progress(0.1, "part a");
    if (!ctx.smoke) {
      for (const [noise, id] of [
        [0.01, "e3a.deviation.noise-0.01"],
        [0.001, "e3a.deviation.noise-0.001"],
      ] as const) {
        const p = await fitPair(mA, targetsA, { ...FIT_ANALYTIC, noise });
        rep.metric(id, `|recovered difference - 0.338|, uncalibrated, fit noise ${noise}`, Math.abs(p.difference - PLANTED_DELTA), "log units");
      }
    }
    ctx.progress(0.2, "part a, noise levels");

    // ── Part b ──
    const nominal = unitSuspensionStiffness(cA);
    const nSeeds = ctx.smoke ? 2 : 8;
    const seeds: number[] = [];
    const rawDiff: number[] = [];
    const calDiff: number[] = [];
    const tErr: number[] = [];
    const corr: number[] = [];
    const unitDev: number[] = [];
    for (let i = 0; i < nSeeds; i++) {
      const s = ctx.seed + i;
      seeds.push(s);
      // Make targets (truth only here): base = truthVector(s).
      const base = truthVector(s, spec);
      assertCalibrationAwayFromTruth(prior, [base]);
      const targets = await plantedTargets(table, base);
      // Fit with the scattered machine compiled from the default table.
      const c = compileMachine(table, { tolerance: { ...SCATTER_1PCT, seed: s } });
      const m = tally.wrap(machinePlant(c));
      const r = await rawAndCalibrated(m, refCsd0, targets, targets, FIT_ANALYTIC);
      rawDiff.push(r.raw.difference);
      calDiff.push(r.cal.difference);
      corr.push(r.correctionNorm);
      m.setKnobs(prior);
      tErr.push(transferError(m, reference));
      unitDev.push(...unitStiffnessDeviations(c, nominal));
      ctx.progress(0.2 + (0.78 * (i + 1)) / nSeeds, `part b, seed ${s}`);
    }

    // Score.
    const dev = (v: number[]) => v.map((d) => Math.abs(d - PLANTED_DELTA));
    const judged = E3B_JUDGED === "calibrated" ? calDiff : rawDiff;
    const other = E3B_JUDGED === "calibrated" ? rawDiff : calDiff;
    const otherKey = E3B_JUDGED === "calibrated" ? "raw" : "calibrated";
    rep.metric("e3b.max-deviation", `Largest |recovered difference - 0.338| over ${nSeeds} seeds, 1% scatter, ${E3B_JUDGED}`, Math.max(...dev(judged)), "log units", { op: "<=", value: 0.12 });
    rep.metric("e3b.mean-difference", `Mean recovered difference, ${E3B_JUDGED}`, meanOf(judged), "log units");
    rep.metric("e3b.sd-difference", `Sd of the recovered difference, ${E3B_JUDGED}`, sdOf(judged), "log units");
    rep.metric(`e3b.${otherKey}.max-deviation`, `Largest |recovered difference - 0.338|, same seeds, ${otherKey}`, Math.max(...dev(other)), "log units");
    rep.metric(`e3b.${otherKey}.mean-difference`, `Mean recovered difference, ${otherKey}`, meanOf(other), "log units");
    rep.metric(`e3b.${otherKey}.sd-difference`, `Sd of the recovered difference, ${otherKey}`, sdOf(other), "log units");
    rep.metric(`e3b.${otherKey}.in-band-count`, `Seeds within 0.338 +- 0.12, ${otherKey}`, dev(other).filter((d) => d <= 0.12).length, "count");
    rep.metric("e3b.transfer-error-mean", "Scattered machine against the reference, transfer, prior means (mean over seeds)", meanOf(tErr), "");
    rep.metric("e3b.correction-norm-mean", "Calibration correction |Delta| / |reference| (mean over seeds)", meanOf(corr), "");
    if (unitDev.length > 0) {
      const rms = Math.sqrt(unitDev.reduce((s, d) => s + d * d, 0) / unitDev.length);
      rep.metric("e3b.unit-stiffness-scatter", `Effective per-unit suspension stiffness scatter (RMS over ${unitDev.length} units)`, rms, "relative");
    } else {
      rep.note("e3b.unit-stiffness-scatter: no suspension parts ('susp:*' sticks with a stiffness) were found in the compiled machine.");
    }
    rep.metric("e3.evaluations", "Plant evaluations (CSD runs) in total", tally.count, "count");

    const common = { plot: "e3b.differences", xLabel: "tolerance seed", yLabel: "recovered difference [log units]", yScale: "linear" as const };
    rep.series({ id: "e3b.raw", label: "uncalibrated", x: seeds, y: rawDiff, ...common });
    rep.series({ id: "e3b.calibrated", label: "calibrated at the default table", x: seeds, y: calDiff, ...common });
    rep.series({ id: "e3b.band.low", label: "0.338 - 0.12", x: seeds, y: seeds.map(() => PLANTED_DELTA - 0.12), ...common });
    rep.series({ id: "e3b.band.high", label: "0.338 + 0.12", x: seeds, y: seeds.map(() => PLANTED_DELTA + 0.12), ...common });
    rep.note(
      `Part (b) is judged ${E3B_JUDGED} (owner decision D2, 2026-12-17); the ${otherKey} numbers for the same seeds are reported beside it. ` +
        "The calibration measures each machine once at the default table (prior means), which differs from every target's truth.",
    );
    rep.note(`"1% stiffness scatter" = rod diameter 0.25% (one draw per unit and per link stick), damper 1%, exact masses.`);
    rep.note(`Plant evaluations (CSD runs): ${tally.count}; plus ${1 + 4 + 2 * nSeeds} reference evaluations for the calibration reference and the targets.`);
    ctx.progress(1, "done");
  },
};
