// Spectra panel (docs/plans/viewer.md 5.1 item 6, 4.2, 4.3, 4.15): reference against machine, one entry at a time.
import "./spectra.css";
import { buildState } from "../../app/buildable";
import type { AppContext, PanelDef, PanelHandle } from "../../app/panelApi";
import { coherence, entrySeries } from "../../app/derive";
import { REDUCED_HEAD, reducedDetail, variantInfo } from "../../app/health";
import { measuredIsStale, STALE_LABEL, STALE_NOTE, tagMeasured } from "../../app/measuredInput";
import { watchSize } from "../../kit/dom";
import { el, formatNum, helpLine } from "../../kit/index";
import type { LinePlot, PlotSeries } from "../../plots/index";
import { createLinePlot } from "../../plots/index";
import type { AppState, SpectraQuantity } from "../../state/types";
import { CancelledError } from "../../worker/client";
import type { CArr, GapView, MeasuredView, SpectraSet, SpectraView } from "../../worker/protocol";
import { fitPlotHeight, PLOT_HEIGHT } from "./fit";

const X_LABEL = "Frequency (Hz, model time)";
const MAG_LABEL: Record<Exclude<SpectraQuantity, "coherence">, string> = {
  csd: "Cross-spectrum magnitude (model V^2/Hz, two-sided)",
  transfer: "Transfer magnitude (model V per unit drive)",
};
const QUANTITIES: { value: SpectraQuantity; text: string }[] = [
  { value: "csd", text: "Cross-spectrum (CSD)" },
  { value: "transfer", text: "Transfer function" },
  { value: "coherence", text: "Coherence" },
];

function pct(x: number | null): string {
  return x === null ? "not available" : `${formatNum(x * 100, 3)} %`;
}

function pick(set: SpectraSet | null | undefined, q: SpectraQuantity): CArr | null {
  if (!set) return null;
  return q === "transfer" ? set.transfer : set.csd;
}

function fits(a: CArr | null, F: number, i: number, j: number): a is CArr {
  return !!a && a.shape[0] === F && i < a.shape[1] && j < a.shape[2];
}

export function mountSpectra(host: HTMLElement, ctx: AppContext): PanelHandle {
  const { store, results, latency } = ctx;

  const select = (testid: string, label: string) => {
    const s = el("select", { testid, "aria-label": label });
    return { s, wrap: el("label", { class: "sm-sp-field" }, [el("span", { text: label }), s]) };
  };
  const qSel = select("spectra-quantity", "Show");
  for (const q of QUANTITIES) qSel.s.append(el("option", { value: q.value, text: q.text }));
  const rowSel = select("spectra-row", "Row");
  const colSel = select("spectra-col", "Column");
  const check = (testid: string, label: string, title: string) => {
    const c = el("input", { type: "checkbox", testid });
    return { c, wrap: el("label", { class: "sm-sp-check", title }, [c, el("span", { text: label })]) };
  };
  const oMeasured = check("overlay-measured", "Rig measurement", "Draw the last rig measurement (cross-spectrum and coherence only).");
  const oSpm = check("overlay-spm", "Reference under SPM delays", "Draw the reference computed with SPM's delay operator.");
  const oPure = check("overlay-pure", "Reference under pure delays", "Draw the reference computed with exact time delays.");

  const mTransfer = el("span", { class: "sm-sp-metric-v", testid: "metric-transfer-error", text: "–" });
  const mCsd = el("span", { class: "sm-sp-metric-v", testid: "metric-csd-error", text: "–" });
  const btnMeasure = el("button", { type: "button", class: "sm-btn sm-btn-primary", testid: "btn-measure", text: "Measure on the rig" });
  const measureStatus = el("span", { class: "sm-sp-status", testid: "measure-status", "data-status": "idle", role: "status", text: "No measurement yet." });
  const rigReadout = el("p", { class: "sm-sp-rig", testid: "rig-readout" });
  const blockNote = el("p", { class: "sm-sp-blocked", testid: "spectra-blocked", role: "alert", hidden: true });
  const reducedNote = el("p", { class: "sm-sp-blocked sm-sp-reduced", testid: "spectra-reduced", role: "note", hidden: true });

  const plots = el("div", { class: "sm-sp-plots" });
  const magBox = el("div", { class: "sm-sp-plot" });
  const phaseBox = el("div", { class: "sm-sp-plot" });
  const cohBox = el("div", { class: "sm-sp-plot", hidden: true });
  plots.append(el("div", { class: "sm-sp-pair" }, [magBox, phaseBox]), cohBox);

  const helps = el("div", { class: "sm-sp-help" }, [helpLine("csd"), helpLine("transfer"), helpLine("coherence"), helpLine("phase"), helpLine("density"), helpLine("relError")]);
  const rigHelps = el("div", { class: "sm-sp-help" }, [helpLine("welch"), helpLine("mar")]);

  host.append(
    el("div", { class: "sm-sp" }, [
      el("div", { class: "sm-sp-bar" }, [
        qSel.wrap,
        rowSel.wrap,
        colSel.wrap,
        el("fieldset", { class: "sm-sp-overlays" }, [el("legend", { text: "Also draw" }), oMeasured.wrap, oSpm.wrap, oPure.wrap]),
      ]),
      el("div", { class: "sm-sp-metrics" }, [
        el("span", { class: "sm-sp-metric" }, [el("span", { class: "sm-sp-metric-l", text: "Transfer error" }), mTransfer]),
        el("span", { class: "sm-sp-metric" }, [el("span", { class: "sm-sp-metric-l", text: "Cross-spectrum error" }), mCsd]),
        el("span", { class: "sm-sp-measure" }, [btnMeasure, measureStatus]),
      ]),
      blockNote,
      reducedNote,
      plots,
      rigReadout,
      el("details", { class: "sm-sp-terms" }, [el("summary", { text: "What these words mean" }), helps, rigHelps]),
    ]),
  );

  let plotHeight: number = PLOT_HEIGHT.initial;
  const mag: LinePlot = createLinePlot(magBox, { testid: "plot-spectra-mag", xLabel: X_LABEL, yLabel: MAG_LABEL.csd, xScale: "linear", yScale: "log", height: plotHeight, syncKey: "spectra" });
  const phase: LinePlot = createLinePlot(phaseBox, { testid: "plot-spectra-phase", xLabel: X_LABEL, yLabel: "Phase (degrees)", yRange: [-180, 180], height: plotHeight, syncKey: "spectra" });
  const coh: LinePlot = createLinePlot(cohBox, { testid: "plot-spectra-coh", xLabel: X_LABEL, yLabel: "Coherence (0 to 1)", yRange: [0, 1], height: plotHeight, syncKey: "spectra" });

  // Desktop: size the plots so that one plot with its title, axis labels and legend fits the dock without
  // scrolling inside it. Narrow screens scroll the page and keep the initial height.
  const desktop = matchMedia("(min-width: 900px)");
  const fitPlots = () => {
    const shown = store.get().view.spectra.quantity === "coherence" ? coh : mag;
    const canvas = shown.el.querySelector("canvas");
    if (!canvas || host.clientHeight <= 0) return;
    let next: number = PLOT_HEIGHT.initial;
    if (desktop.matches) {
      const padBottom = parseFloat(getComputedStyle(host).paddingBottom) || 0;
      const top = shown.el.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
      const chrome = shown.el.getBoundingClientRect().height - canvas.getBoundingClientRect().height;
      next = fitPlotHeight(host.clientHeight - padBottom - top - 2, chrome);
    }
    if (Math.abs(next - plotHeight) < 4) return;
    plotHeight = next;
    for (const p of [mag, phase, coh]) p.setSpec({ height: plotHeight });
  };
  const stopFit = watchSize(host, fitPlots);
  desktop.addEventListener("change", fitPlots);

  // latency: the first draw after new spectra of revision `rev`
  let pendingRev: number | null = null;
  const onDrawn = (which: "mag" | "coh") => () => {
    const q = store.get().view.spectra.quantity;
    if ((which === "coh") !== (q === "coherence") || pendingRev === null) return;
    latency.drawn(pendingRev, performance.now());
    pendingRev = null;
  };
  mag.onDraw(onDrawn("mag"));
  coh.onDraw(onDrawn("coh"));

  // ------------------------------------------------------------ option lists
  let optKey = "";
  const fillOptions = (s: AppState, sp: SpectraView | undefined) => {
    const M = sp?.outputs ?? s.table.L.length;
    const n = sp?.inputs ?? s.table.regions.length;
    const q = s.view.spectra.quantity;
    const cols = q === "transfer" ? n : M;
    const key = `${M}|${cols}|${q}|${s.table.regions.join(",")}`;
    if (key === optKey) return;
    optKey = key;
    const chan = (i: number) => `Channel ${i + 1}`;
    rowSel.s.replaceChildren(...Array.from({ length: M }, (_v, i) => el("option", { value: String(i), text: chan(i) })));
    colSel.s.replaceChildren(
      ...Array.from({ length: cols }, (_v, j) => el("option", { value: String(j), text: q === "transfer" ? `Drive ${j + 1}: ${s.table.regions[j] ?? ""}` : chan(j) })),
    );
  };

  // ------------------------------------------------------------ draw
  const draw = () => {
    const s = store.get();
    const v = s.view.spectra;
    const sp = results.get("spectra");
    fillOptions(s, sp);
    qSel.s.value = v.quantity;
    const M = sp?.outputs ?? s.table.L.length;
    const cols = v.quantity === "transfer" ? (sp?.inputs ?? s.table.regions.length) : M;
    const row = Math.min(v.row, M - 1);
    const col = Math.min(v.col, cols - 1);
    rowSel.s.value = String(row);
    colSel.s.value = String(col);
    oMeasured.c.checked = v.overlayMeasured;
    oSpm.c.checked = v.overlaySpm;
    oPure.c.checked = v.overlayPure;
    oMeasured.c.disabled = v.quantity === "transfer";

    const isCoh = v.quantity === "coherence";
    magBox.hidden = isCoh;
    phaseBox.hidden = isCoh;
    cohBox.hidden = !isCoh;
    if (!sp) return;
    // an unbuildable design: no machine curve and no error figure that would look like a result
    const block = buildState(sp, results.get("machine"));
    blockNote.hidden = block.buildable;
    blockNote.textContent = block.buildable ? "" : `${block.summary} The machine curve is not drawn${block.zero ? ": the machine could not be assembled, so every machine figure would be zero" : ": the machine that can be built is not this design"}.`;
    mTransfer.textContent = block.buildable ? pct(sp.error.transfer) : "cannot be built";
    mCsd.textContent = block.buildable ? pct(sp.error.csd) : "cannot be built";
    mTransfer.dataset.state = block.buildable ? "" : "fail";
    mCsd.dataset.state = block.buildable ? "" : "fail";
    // the reduced variant: the error figures above must not read as a working machine
    const info = variantInfo(s.design.variant, results.get("machine"));
    reducedNote.hidden = !info.reduced;
    reducedNote.dataset.between = info.betweenRegions === null ? "" : String(info.betweenRegions);
    if (info.reduced) {
      reducedNote.replaceChildren(el("strong", { text: REDUCED_HEAD }), " ", reducedDetail(info));
      if (block.buildable) {
        mTransfer.dataset.state = "fail";
        mCsd.dataset.state = "fail";
      }
    }

    const F = sp.freqs.length;
    const gap: GapView | undefined = results.get("gap");
    const measured: MeasuredView | undefined = results.get("measured");
    const sources: { id: string; label: string; role: PlotSeries["role"]; set: SpectraSet | null | undefined; arr?: CArr | null }[] = [
      { id: "reference", label: `Reference (${sp.referenceModel})`, role: "reference", set: sp.reference },
    ];
    if (block.buildable) sources.push({ id: "machine", label: "Machine, exact", role: "machine", set: sp.machine });
    if (v.overlayMeasured && v.quantity !== "transfer" && measured && measured.freqs.length === F) {
      // a measurement of an earlier design is marked as such, never drawn as if it were current
      if (measuredIsStale(measured, ctx.labInput())) sources.push({ id: "measured-stale", label: STALE_LABEL, role: "measuredStale", set: null, arr: measured.csd });
      else sources.push({ id: "measured", label: "Rig measurement", role: "measured", set: null, arr: measured.csd });
    }
    if (v.overlaySpm) sources.push({ id: "spm", label: "Reference (spm)", role: "spm", set: gap?.spm });
    if (v.overlayPure) sources.push({ id: "pure", label: "Reference (pure)", role: "pure", set: gap?.pure });

    if (isCoh) {
      const series: PlotSeries[] = [];
      for (const src of sources) {
        const a = src.arr ?? pick(src.set, "csd");
        if (fits(a, F, row, col) && a.shape[1] === a.shape[2]) series.push({ id: src.id, label: src.label, role: src.role, y: coherence(a, row, col) });
      }
      coh.setSpec({ title: `Coherence, channel ${row + 1} with channel ${col + 1}` });
      coh.setData(sp.freqs, series);
    } else {
      const magS: PlotSeries[] = [];
      const phS: PlotSeries[] = [];
      for (const src of sources) {
        const a = src.arr ?? pick(src.set, v.quantity);
        if (!fits(a, F, row, col)) continue;
        const e = entrySeries(a, row, col);
        magS.push({ id: src.id, label: src.label, role: src.role, y: e.mag });
        phS.push({ id: src.id, label: src.label, role: src.role, y: e.phaseDeg });
      }
      const what = v.quantity === "transfer" ? `Transfer, channel ${row + 1} from drive ${col + 1}` : `Cross-spectrum, channel ${row + 1} with channel ${col + 1}`;
      const yLabel = MAG_LABEL[v.quantity === "transfer" ? "transfer" : "csd"];
      if (lastMagSpec !== `${what}|${yLabel}`) {
        lastMagSpec = `${what}|${yLabel}`;
        mag.setSpec({ title: what, yLabel });
        phase.setSpec({ title: `${what}: phase` });
      }
      mag.setData(sp.freqs, magS);
      phase.setData(sp.freqs, phS);
    }
  };
  let lastMagSpec = "";

  const rigText = (s: AppState) => {
    const r = s.rig;
    const samples = Math.round(r.fs * r.duration);
    const machineS = r.duration * s.design.timeScale;
    const noiseUm = r.sensorNoise * s.design.metresPerVolt * 1e6;
    const est = r.estimator === "mar" ? `MAR estimate, order ${r.marOrder}` : "Welch estimate";
    rigReadout.textContent = `Rig record: ${samples} samples at ${formatNum(r.fs)} Hz (model), ${formatNum(r.duration)} s model time = ${formatNum(machineS)} s on the machine. Sensor noise ${formatNum(noiseUm)} um of travel. ${est}, seed ${r.seed}.`;
  };

  // ------------------------------------------------------------ events
  qSel.s.addEventListener("change", () => store.set("view.spectra.quantity", qSel.s.value as SpectraQuantity, "spectra-panel"));
  rowSel.s.addEventListener("change", () => store.set("view.spectra.row", Number(rowSel.s.value), "spectra-panel"));
  colSel.s.addEventListener("change", () => store.set("view.spectra.col", Number(colSel.s.value), "spectra-panel"));
  oMeasured.c.addEventListener("change", () => store.set("view.spectra.overlayMeasured", oMeasured.c.checked, "spectra-panel"));
  oSpm.c.addEventListener("change", () => store.set("view.spectra.overlaySpm", oSpm.c.checked, "spectra-panel"));
  oPure.c.addEventListener("change", () => store.set("view.spectra.overlayPure", oPure.c.checked, "spectra-panel"));

  const setMeasure = (status: "idle" | "running" | "done" | "error", text: string) => {
    measureStatus.dataset.status = status;
    measureStatus.textContent = text;
  };
  // stale: the shown measurement belongs to other table, design or rig settings than the current ones
  let measuredStale = false;
  const measuredText = (m: MeasuredView) => `Measured in ${Math.round(m.ms)} ms on "${m.plantName}" (${m.rig.estimator}, seed ${m.rig.seed}).`;
  const renderMeasureStale = () => {
    const m = results.get("measured");
    const stale = !!m && measuredIsStale(m, ctx.labInput());
    if (stale === measuredStale && measureStatus.dataset.stale === String(stale)) return false;
    measuredStale = stale;
    measureStatus.dataset.stale = String(stale);
    if (m && measureStatus.dataset.status === "done") measureStatus.textContent = stale ? `${measuredText(m)} ${STALE_NOTE}` : measuredText(m);
    return true;
  };
  btnMeasure.addEventListener("click", () => {
    setMeasure("running", "Measuring on the rig ...");
    btnMeasure.disabled = true;
    const input = ctx.labInput();
    ctx.lab.measure(input).promise.then(
      (m) => {
        results.set("measured", tagMeasured(m, input));
        btnMeasure.disabled = false;
      },
      (e: unknown) => {
        btnMeasure.disabled = false;
        if (e instanceof CancelledError) setMeasure("idle", "Measurement cancelled.");
        else setMeasure("error", `Measurement failed: ${e instanceof Error ? e.message : String(e)}`);
      },
    );
  });

  const offs: (() => void)[] = [];
  offs.push(
    results.on("spectra", (sp) => {
      pendingRev = sp.rev;
      draw();
    }),
  );
  offs.push(results.on("gap", () => draw()));
  // the machine stage brings the limit checks that decide whether the design can be built
  let blockKey = "";
  offs.push(
    results.on("machine", () => {
      const b = buildState(results.get("spectra"), results.get("machine"));
      // the reduced variant's between-region figure also arrives with the machine stage
      const info = variantInfo(store.get().design.variant, results.get("machine"));
      const k = `${b.buildable}|${b.summary}|${info.reduced}|${info.betweenRegions}`;
      if (k !== blockKey) {
        blockKey = k;
        draw();
      }
    }),
  );
  offs.push(
    results.on("measured", (m) => {
      setMeasure("done", measuredText(m));
      measureStatus.dataset.stale = "";
      renderMeasureStale();
      draw();
    }),
  );
  offs.push(
    results.onStale((k, stale) => {
      if (k === "spectra") plots.classList.toggle("sm-stale", stale);
    }),
  );
  let viewKey = "";
  offs.push(
    store.subscribe((s, change) => {
      rigText(s);
      const k = JSON.stringify(s.view.spectra);
      // a change of table, design or rig can make the shown measurement stale (or current again)
      const staleFlip = (change.domains.has("table") || change.domains.has("design") || change.domains.has("rig")) && renderMeasureStale();
      if (k !== viewKey || staleFlip || change.paths.some((p) => p.startsWith("design.variant"))) {
        viewKey = k;
        draw();
        requestAnimationFrame(fitPlots);
      }
    }),
  );
  rigText(store.get());
  viewKey = JSON.stringify(store.get().view.spectra);
  draw();
  requestAnimationFrame(fitPlots);

  return {
    onShow() {
      mag.resize();
      phase.resize();
      coh.resize();
      fitPlots();
    },
    dispose() {
      stopFit();
      desktop.removeEventListener("change", fitPlots);
      for (const o of offs) o();
      mag.dispose();
      phase.dispose();
      coh.dispose();
    },
  };
}

export const panel: PanelDef = { id: "spectra", title: "Spectra", order: 10, mount: mountSpectra };
