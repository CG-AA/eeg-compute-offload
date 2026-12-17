// Scenario 14, `calibration` (docs/plans/experiment.md, section 4.9, D9; addendum B: MachineApi.calibrate refused),
// report only: what the reference-point calibration does to the CSD error at and away from the calibration table.
import type { Plant } from "../../contracts";
import { referencePointCalibration } from "../fit";
import { machine } from "../deps";
import { FREQS, SCATTER_1PCT } from "./constants";
import { Tally, compileMachine, csdError, machinePlant, meanOf, priorMeans, refPlant, stdTable, truthVector } from "./lab";
import type { ScenarioDef } from "./types";

const DISTANCES = [0.1, 0.25, 0.5, 1.0];
/** Seeds of the random knob directions: seed + DIRECTION_SEED_OFFSET + j. */
const DIRECTION_SEED_OFFSET = 1000;

export const calibrationScenario: ScenarioDef = {
  id: "calibration",
  title: "What the reference-point calibration does",
  description:
    "One machine with 1% stiffness scatter, measured once against the digital reference at the default table: CSD error raw and calibrated at that table and at random knob settings 0.1 to 1.0 log units away. Report only.",
  cost: "seconds",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const reference = tally.wrap(refPlant(table));
    const prior = priorMeans(reference);
    reference.setKnobs(prior);
    const refCsd0 = await reference.csd(FREQS);
    const c = compileMachine(table, { tolerance: { ...SCATTER_1PCT, seed: ctx.seed } });
    const raw = tally.wrap(machinePlant(c));
    const cal: Plant = await referencePointCalibration(raw, refCsd0);
    const correctionNorm = (cal as unknown as { correctionNorm: number }).correctionNorm;

    raw.setKnobs(prior);
    rep.metric("cal.raw.csd-error", "Scattered machine against the reference, CSD, at the calibration table", await csdError(raw, reference), "");
    rep.metric("cal.calibrated.csd-error", "Calibrated machine against the reference, CSD, at the calibration table", await csdError(cal, reference), "");
    rep.metric("cal.correction-norm", "Calibration correction |Delta| / |reference|", correctionNorm, "");
    ctx.progress(0.1, "calibration table");

    const nDir = ctx.smoke ? 2 : 4;
    const rawErr: number[] = [];
    const calErr: number[] = [];
    let step = 0;
    for (const d of DISTANCES) {
      const er: number[] = [];
      const ec: number[] = [];
      for (let j = 0; j < nDir; j++) {
        const k = truthVector(ctx.seed + DIRECTION_SEED_OFFSET + j, reference, d);
        reference.setKnobs(k);
        cal.setKnobs(k);
        er.push(await csdError(raw, reference));
        ec.push(await csdError(cal, reference));
        ctx.progress(0.1 + (0.88 * ++step) / (DISTANCES.length * nDir), `distance ${d}, direction ${j + 1}`);
      }
      rawErr.push(meanOf(er));
      calErr.push(meanOf(ec));
      rep.metric(`cal.raw.csd-error.${d}`, `Scattered machine against the reference, CSD, knob distance (sd) ${d} (mean of ${nDir})`, meanOf(er), "");
      rep.metric(`cal.calibrated.csd-error.${d}`, `Calibrated machine against the reference, CSD, knob distance (sd) ${d} (mean of ${nDir})`, meanOf(ec), "");
    }
    const benchAvailable = typeof (machine as unknown as { calibrate?: unknown }).calibrate === "function";
    rep.metric("cal.bench.available", "Bench trim of every unit available from the machine (1) or not (0)", benchAvailable ? 1 : 0, "");
    rep.note(
      benchAvailable
        ? "The machine offers a calibrate function, but the contract refused it (addendum B, MachineApi.calibrate); the bench-trim rows are left out."
        : "The machine offers no bench trim (MachineApi.calibrate was refused, addendum B); only the reference-point calibration is shown.",
    );
    const common = { plot: "cal.distance", xLabel: "knob distance from the calibration table (sd) [log units]", yLabel: "relative CSD error", yScale: "log" as const };
    rep.series({ id: "cal.raw", label: "uncalibrated", x: DISTANCES, y: rawErr, ...common });
    rep.series({ id: "cal.calibrated", label: "calibrated at the default table", x: DISTANCES, y: calErr, ...common });
    rep.note("Calibration: one machine measurement and one digital reference evaluation at the default table; Delta = S_ref - S_machine is added to every later measurement.");
    rep.note(`Plant evaluations (CSD runs, machine and reference): ${tally.count}.`);
    ctx.progress(1, "done");
  },
};
