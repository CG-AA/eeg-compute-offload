// Scenario 2, `spm-gap` (docs/plans/experiment.md, section 4.9; addendum D1): the standing gap between the frozen
// lag model and SPM's dense delay operator, as numbers. Report only.
import { relativeError } from "../../foundation";
import { target } from "../deps";
import { FREQS } from "./constants";
import { Tally, errorByFrequency, priorMeans, refPlant, stdTable } from "./lab";
import type { ScenarioDef } from "./types";

export const spmGap: ScenarioDef = {
  id: "spm-gap",
  title: "Standing gap to SPM's delay operator",
  description:
    "Relative transfer and CSD gaps between the delay models of the reference (none, lag, pure) and SPM's dense delay operator at the default table. Report only.",
  cost: "instant",
  async run(ctx) {
    const rep = ctx.report;
    const g = target.extras.delayGaps(stdTable(), FREQS);
    ctx.progress(0.5, "delay gaps");
    rep.metric("gap.lag-vs-spm", "Transfer gap, lag model against SPM's operator", g.lagVsSpm, "");
    rep.metric("gap.none-vs-spm", "Transfer gap, no delays against SPM's operator", g.noneVsSpm, "");
    rep.metric("gap.pure-vs-spm", "Transfer gap, pure delays against SPM's operator", g.pureVsSpm, "");
    rep.metric("gap.lag-vs-pure", "Transfer gap, lag model against pure delays", g.lagVsPure, "");
    rep.metric("gap.lag-vs-none", "Transfer gap, lag model against no delays", g.lagVsNone, "");
    rep.metric("gap.spm-first-order-vs-spm", "Transfer gap, SPM's operator to first order against the full operator", g.spmFirstOrderVsSpm, "");
    rep.metric("gap.all-delayed-vs-spm", "Transfer gap, every term delayed (self terms too) against SPM's operator", g.allDelayedVsSpm, "");

    const tally = new Tally();
    const lag = tally.wrap(refPlant(stdTable("lag")));
    const spm = tally.wrap(refPlant(stdTable("spm")));
    lag.setKnobs(priorMeans(lag));
    spm.setKnobs(priorMeans(spm));
    const sLag = await lag.csd(FREQS);
    const sSpm = await spm.csd(FREQS);
    rep.metric("gap.csd.lag-vs-spm", "CSD gap, lag model against SPM's operator, prior means", relativeError(sLag.data, sSpm.data), "");
    if (lag.transfer && spm.transfer) {
      rep.series({
        id: "gap.by-frequency",
        label: "|T_lag - T_spm| / |T_spm| per frequency",
        x: [...FREQS],
        y: errorByFrequency(lag.transfer(FREQS), spm.transfer(FREQS)),
        plot: "gap.by-frequency",
        xLabel: "frequency [Hz, model]",
        yLabel: "relative transfer gap",
        yScale: "log",
      });
    }
    rep.note(
      "The frozen lag model has instant self terms; under it the machine is about 38% from SPM's delay operator and about 2% from pure delays. " +
        "The spike's earlier 18% was for a machine with lighter dampers that imitate SPM's 1 ms delay on each population's own term; " +
        "the diagnostic variants gap.spm-first-order-vs-spm and gap.all-delayed-vs-spm (self terms delayed too) show gaps of that size. " +
        "Results are not comparable with the paper's SPM gains.",
    );
    rep.note(`Plant evaluations (CSD runs): ${tally.count}.`);
    ctx.progress(1, "done");
  },
};
