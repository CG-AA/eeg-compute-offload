// Scenario 13, `reduced-variant` (docs/plans/experiment.md, section 4.9; grand plan M5; addendum E4, F1), report
// only: the error of the one-resonator-per-region machine. A missing or broken reduced variant is reported as a note.
import type { CTensor, Contraption, Plant } from "../../contracts";
import { relativeError } from "../../foundation";
import { referencePointCalibration } from "../fit";
import { FIT_ANALYTIC, FREQS, PLANTED_DELTA } from "./constants";
import { Tally, compileMachine, errorByFrequency, fitPair, lagTargets, machinePlant, priorMeans, refPlant, stdTable } from "./lab";
import type { ScenarioDef } from "./types";

/** Relative error over the entries [f, m, r] selected by `keep(m, r)`. */
function partError(a: CTensor, b: CTensor, keep: (m: number, r: number) => boolean): number {
  const [F, M, R] = b.shape;
  let num = 0;
  let den = 0;
  for (let f = 0; f < F; f++)
    for (let m = 0; m < M; m++)
      for (let r = 0; r < R; r++) {
        if (!keep(m, r)) continue;
        const q = f * M * R + m * R + r;
        num += (a.re[q] - b.re[q]) ** 2 + (a.im[q] - b.im[q]) ** 2;
        den += b.re[q] ** 2 + b.im[q] ** 2;
      }
  return Math.sqrt(num) / Math.sqrt(den);
}

function isScaledIdentity(L: readonly (readonly number[])[]): boolean {
  if (L.length === 0 || L.length !== L[0].length) return false;
  for (let i = 0; i < L.length; i++) for (let j = 0; j < L.length; j++) if ((i === j) === (L[i][j] === 0)) return false;
  return true;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const reducedVariant: ScenarioDef = {
  id: "reduced-variant",
  title: "Error of the one-resonator-per-region machine",
  description:
    "The reduced variant (one resonator per region) compiled from the default table: transfer and CSD errors against the lag reference, split into own-region and between-region entries, and the planted difference recovered raw and calibrated. Report only (criterion M5).",
  cost: "seconds",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const table = stdTable();
    const reference = refPlant(table);
    const prior = priorMeans(reference);
    reference.setKnobs(prior);

    let c: Contraption;
    let m: Plant;
    try {
      c = compileMachine(table, { variant: "reduced" });
      m = tally.wrap(machinePlant(c));
    } catch (e) {
      rep.note(`The reduced variant could not be compiled or played: ${msg(e)}. Its error is not reported; criterion M5 is report-only.`);
      ctx.progress(1, "done");
      return;
    }
    for (const x of c.checks) if (x.id === "reduced-fit-error" || x.id === "reduced-fit-error-offdiag") rep.note(`Machine check ${x.id}: ${x.value}${x.unit && x.unit !== "-" ? ` ${x.unit}` : ""}. ${x.message}`);
    const failedChecks = c.checks.filter((x) => !x.ok);
    for (const x of failedChecks) rep.note(`Reduced variant: failed check ${x.id}${x.partId ? ` (${x.partId})` : ""}: ${x.message}`);

    const sameKnobs = m.knobs.length === reference.knobs.length && m.knobs.every((k, i) => k.id === reference.knobs[i].id);
    try {
      if (!m.transfer || !reference.transfer) throw new Error("a plant has no transfer");
      m.setKnobs(prior);
      const Tm = m.transfer(FREQS);
      const Tr = reference.transfer(FREQS);
      rep.metric("reduced.transfer-error", "Reduced variant against the lag reference, transfer, all entries", relativeError(Tm, Tr), "");
      rep.series({
        id: "reduced.error-by-frequency",
        label: "reduced variant, relative transfer error",
        x: [...FREQS],
        y: errorByFrequency(Tm, Tr),
        plot: "reduced.error-by-frequency",
        xLabel: "frequency [Hz, model]",
        yLabel: "relative transfer error",
        yScale: "log",
      });
      if (isScaledIdentity(c.dynamics.leadfield)) {
        rep.metric("reduced.transfer-error-own-region", "Reduced variant, transfer entries with output region = drive region", partError(Tm, Tr, (a, r) => a === r), "");
        rep.metric("reduced.transfer-error-between-regions", "Reduced variant, transfer entries between regions", partError(Tm, Tr, (a, r) => a !== r), "");
      } else {
        rep.note("reduced: the lead field is not a scaled identity, so the split into own-region and between-region entries is left out.");
      }
      rep.metric("reduced.csd-error", "Reduced variant against the lag reference, CSD, prior means", relativeError((await m.csd(FREQS)).data, (await reference.csd(FREQS)).data), "");
    } catch (e) {
      rep.note(`The reduced variant's plant failed: ${msg(e)}. Its error is not reported; criterion M5 is report-only.`);
      ctx.progress(1, "done");
      return;
    }
    ctx.progress(0.3, "transfer error");

    if (!sameKnobs) {
      rep.note(`The reduced variant's knobs differ from the reference's (${m.knobs.map((k) => k.id).join(", ")}); the fit metrics are left out.`);
    } else {
      try {
        const refCsd0 = await reference.csd(FREQS);
        const targets = await lagTargets(ctx.seed);
        const raw = await fitPair(m, targets, FIT_ANALYTIC);
        ctx.progress(0.65, "raw fit");
        const cal = await fitPair(await referencePointCalibration(m, refCsd0), targets, { ...FIT_ANALYTIC, startJacobian: raw.base.startJacobian });
        rep.metric("reduced.deviation-raw", "|recovered difference - 0.338|, reduced variant, uncalibrated", Math.abs(raw.difference - PLANTED_DELTA), "log units");
        rep.metric("reduced.deviation-calibrated", "|recovered difference - 0.338|, reduced variant, calibrated at the default table", Math.abs(cal.difference - PLANTED_DELTA), "log units");
        rep.metric("reduced.residual", "Relative residual of the uncalibrated base fit, reduced variant", raw.base.residual, "");
      } catch (e) {
        rep.note(`The reduced variant's fits failed: ${msg(e)}; the fit metrics are left out.`);
      }
    }
    rep.note("Criterion M5: the reduced variant's error is reported, never judged.");
    rep.note(`Plant evaluations (CSD runs): ${tally.count}.`);
    ctx.progress(1, "done");
  },
};
