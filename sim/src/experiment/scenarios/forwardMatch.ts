// Scenario 1, `forward-match` (docs/plans/experiment.md, section 4.9; addendum F6): reference, idealised machine and
// realistic machine played at the same knobs; transfer and CSD errors against the digital reference.
import type { CTensor, Csd, DelayModel, Plant, SpectralModel } from "../../contracts";
import { target } from "../deps";
import { FREQS } from "./constants";
import { Tally, compileMachine, csdError, errorByFrequency, machinePlant, priorMeans, refPlant, stdTable, transferError, truthVector } from "./lab";
import type { ScenarioDef } from "./types";

function frob(t: CTensor): number {
  let s = 0;
  for (let i = 0; i < t.re.length; i++) s += t.re[i] ** 2 + t.im[i] ** 2;
  return Math.sqrt(s);
}

/** |S_MM(f)|, the last mode's auto-spectrum. */
function lastAuto(s: Csd): number[] {
  const [F, M] = s.data.shape;
  return Array.from({ length: F }, (_, f) => Math.hypot(s.data.re[f * M * M + (M - 1) * M + (M - 1)], s.data.im[f * M * M + (M - 1) * M + (M - 1)]));
}

export const forwardMatch: ScenarioDef = {
  id: "forward-match",
  title: "Forward match: reference, idealised machine, realistic machine",
  description:
    "Plays the default 4-region H1 table through the digital reference, the idealised machine and the realistic default design, and reports their transfer and CSD errors (criteria M2 and M3).",
  cost: "seconds",
  async run(ctx) {
    const rep = ctx.report;
    const tally = new Tally();
    const models: Exclude<DelayModel, "spm" | "pure">[] = ["lag", "none"];
    let step = 0;
    for (const dm of models) {
      const table = stdTable(dm);
      const ref = tally.wrap(refPlant(table));
      const ideal = tally.wrap(machinePlant(compileMachine(table, { idealised: true })));
      const settings = [priorMeans(ref), truthVector(ctx.seed, ref), truthVector(ctx.seed + 1, ref)];
      let worst = 0;
      for (const k of settings) {
        ref.setKnobs(k);
        ideal.setKnobs(k);
        worst = Math.max(worst, transferError(ideal, ref));
      }
      rep.metric(`fm.idealised.transfer-error.${dm}`, `Idealised machine against the reference, transfer, ${dm} (largest of 3 knob settings)`, worst, "", { op: "<=", value: 1e-6 });
      ctx.progress(++step / 4, `idealised machine, ${dm}`);
    }

    const table = stdTable("lag");
    const ref = tally.wrap(refPlant(table));
    const c = compileMachine(table);
    const real = tally.wrap(machinePlant(c));
    const ideal = tally.wrap(machinePlant(compileMachine(table, { idealised: true })));
    const prior = priorMeans(ref);
    for (const p of [ref, real, ideal]) p.setKnobs(prior);
    rep.metric("fm.realistic.transfer-error.lag", "Realistic machine against the reference, transfer, lag, prior means", transferError(real, ref), "", { op: "<=", value: 0.01 });
    const failed = c.checks.filter((x) => !x.ok);
    rep.metric("fm.realistic.failed-checks", "Limit checks of the realistic machine that fail", failed.length, "count", { op: "<=", value: 0 });
    for (const x of failed) rep.note(`Failed check ${x.id}${x.partId ? ` (${x.partId})` : ""}: ${x.message}`);
    ctx.progress(3 / 4, "realistic machine");

    const sRef = await ref.csd(FREQS);
    const sReal = await real.csd(FREQS);
    const sIdeal = await ideal.csd(FREQS);
    rep.metric("fm.realistic.csd-error.lag", "Realistic machine against the reference, CSD, prior means", await csdError(real, ref), "");
    rep.metric("fm.idealised.csd-error.lag", "Idealised machine against the reference, CSD, prior means", await csdError(ideal, ref), "");

    // Addendum F6: |T diag(Gu) T^H|_F / |S|_F from the reference plant's transfer and the model spectra.
    const spectra = target.requiredDynamics(table).spectra;
    const T = (ref as Required<Plant>).transfer(FREQS);
    const S = target.extras.csdFromTransfer(T, FREQS, spectra);
    const silent: SpectralModel = { innovation: (f, r) => spectra.innovation(f, r), noiseCommon: () => 0, noiseSpecific: () => 0 };
    const neural = target.extras.csdFromTransfer(T, FREQS, silent);
    rep.metric("fm.signal-share", "Signal share of the CSD norm, |T diag(Gu) T^H| / |S|, reference at prior means", frob(neural.data) / frob(S.data), "");

    const x = [...FREQS];
    const common = { plot: "fm.spectrum", xLabel: "frequency [Hz, model]", yLabel: "|S_44| [model units^2 / Hz]", yScale: "log" as const };
    rep.series({ id: "fm.spectrum.reference", label: "reference", x, y: lastAuto(sRef), ...common });
    rep.series({ id: "fm.spectrum.idealised", label: "idealised machine", x, y: lastAuto(sIdeal), ...common });
    rep.series({ id: "fm.spectrum.realistic", label: "realistic machine", x, y: lastAuto(sReal), ...common });
    rep.series({
      id: "fm.error-by-frequency",
      label: "realistic machine, relative transfer error",
      x,
      y: errorByFrequency((real as Required<Plant>).transfer(FREQS), T),
      plot: "fm.error-by-frequency",
      xLabel: "frequency [Hz, model]",
      yLabel: "relative transfer error",
      yScale: "log",
    });
    rep.note(`Plant evaluations (CSD runs): ${tally.count}.`);
    ctx.progress(1, "done");
  },
};
