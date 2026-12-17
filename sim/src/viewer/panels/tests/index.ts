// Compute tests panel (docs/plans/viewer.md 5.3 item 6, 3.10, 3.11, 4.14, K14; addendum G1, G5).
// Scenarios at their own built-in conditions, the standing gap to SPM's delay operator, and fit back on the
// design on screen. All compute runs in the lab worker; this file only draws what comes back.
import "./tests.css";
import type { Report, Scenario } from "../../../contracts";
import type { AppContext, PanelDef, PanelHandle } from "../../app/panelApi";
import { el, formatNum, formatPct, helpLine } from "../../kit/index";
import type { GainPlot, LinePlot } from "../../plots/index";
import { createGainPlot, createLinePlot } from "../../plots/index";
import { CancelledError } from "../../worker/client";
import type { FitSpec, FitView, GapView } from "../../worker/protocol";
import type { FitStatus, PlotGroup, ScenarioStatus } from "./reportModel";
import { fitOutcome, gainsAreDefault, groupReport, metricVerdict, runAllIds, thresholdText, verdictOf, welchPredictedError } from "./reportModel";

/** Fixed texts (addendum G5, plan 3.10). No hard-coded gap numbers besides this owner-approved sentence. */
export const GAP_SENTENCE =
  "At SPM default values the lag model is about 38% from SPM's delay operator and about 2% from pure delays. Results are not comparable with the paper's SPM gains.";
export const T4_SENTENCE = "SPM's operator here is this project's port of spm_dcm_delay; it has not been checked against SPM25 output (criterion T4).";
export const K14_SENTENCE = "Scenarios run at fixed built-in conditions, not at the sliders. Use \"Fit back on the current design\" below, or Measure in the Spectra panel, for the design on screen.";
export const RIG_DRIVE_SENTENCE = "The rig fit uses a known periodic test drive, one region at a time.";
export const CALIBRATION_SAME = "calibration point equals the table being fitted: this run cannot show an error";

const STATUS_TEXT: Record<ScenarioStatus, string> = {
  idle: "not run",
  queued: "queued",
  running: "running",
  pass: "✓ PASS",
  fail: "✗ FAIL",
  report: "○ REPORT ONLY",
  cancelled: "cancelled",
  error: "error",
};
const COST_TEXT: Record<Scenario["cost"], string> = { instant: "instant", seconds: "seconds", minutes: "minutes" };

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface Row {
  scenario: Scenario;
  root: HTMLElement;
  chip: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  note: HTMLElement;
  metrics: HTMLElement;
  plots: HTMLElement;
  report: HTMLElement;
  head: HTMLElement;
  notes: HTMLElement;
  handles: (LinePlot | GainPlot)[];
}

export function mountTests(host: HTMLElement, ctx: AppContext): PanelHandle {
  const { results, lab, store } = ctx;
  const mockTag = ctx.backend === "mock" ? " (mock data)" : "";

  // ------------------------------------------------------------------------------------------ scenarios
  const btnRunAll = el("button", { type: "button", class: "sm-btn sm-btn-primary", testid: "btn-run-all", text: "Run all" });
  const chkLong = el("input", { type: "checkbox", testid: "chk-include-long" });
  const btnCancel = el("button", { type: "button", class: "sm-btn", testid: "btn-cancel-lab", text: "Cancel", title: "Stop every running or queued lab job (scenarios, fit, rig measurement)." });
  const list = el("div", { class: "sm-ts-list", role: "list" });

  const scenSection = el("section", { class: "sm-ts-section", "aria-label": "Scenarios" }, [
    el("h3", { text: "Scenarios" }),
    el("p", { class: "sm-ts-k14", text: K14_SENTENCE }),
    el("div", { class: "sm-ts-bar" }, [
      btnRunAll,
      el("label", { class: "sm-ts-check", title: "Also run the scenarios marked \"minutes\"." }, [chkLong, el("span", { text: "Include long runs (minutes)" })]),
      btnCancel,
    ]),
    list,
    helpLine("identifiability"),
  ]);

  // ------------------------------------------------------------------------------------------ gap block
  const gapBody = el("div", { class: "sm-ts-gap-body" });
  const gapSection = el("section", { class: "sm-ts-section sm-ts-gap", testid: "gap-panel", "aria-label": "Gap to SPM's delay operator" }, [
    el("h3", { text: "Standing gap to SPM's delay operator" }),
    gapBody,
    el("p", { class: "sm-ts-fixed", text: GAP_SENTENCE }),
    el("p", { class: "sm-ts-fixed", text: T4_SENTENCE }),
    helpLine("relError"),
  ]);

  // ------------------------------------------------------------------------------------------ fit block
  const fitPlant = el("select", { testid: "fit-plant", "aria-label": "What sits in the fit loop" }, [
    el("option", { value: "reference", text: "Digital reference" }),
    el("option", { value: "machine", text: "Machine, exact" }),
    el("option", { value: "rig", text: "Machine on the rig" }),
  ]);
  fitPlant.value = "machine";
  const fitData = el("select", { testid: "fit-data", "aria-label": "Where the target spectra come from" }, [
    el("option", { value: "reference", text: "Reference spectra" }),
    el("option", { value: "rig", text: "Rig measurement" }),
  ]);
  const btnFit = el("button", { type: "button", class: "sm-btn sm-btn-primary", testid: "btn-fit-run", text: "Run fit" });
  const fitStatus = el("span", { class: "sm-ts-status", testid: "fit-status", "data-status": "idle", role: "status", text: "Not run yet." });
  const fitCal = el("p", { class: "sm-ts-warn", testid: "fit-calibration-note", hidden: true, text: CALIBRATION_SAME });
  const fitPred = el("p", { class: "sm-ts-pred", testid: "fit-predicted-error", hidden: true });
  const fitMax = el("span", { class: "sm-ts-num", testid: "fit-max-error", text: "–" });
  const fitWarn = el("p", { class: "sm-ts-warn", testid: "fit-warning", role: "alert", hidden: true });
  const fitFacts = el("dl", { class: "sm-ts-facts" });
  const traceBox = el("div", { class: "sm-ts-plot" });
  const gainsBox = el("div", { class: "sm-ts-plot" });
  const field = (label: string, input: HTMLElement) => el("label", { class: "sm-ts-field" }, [el("span", { text: label }), input]);

  const fitSection = el("section", { class: "sm-ts-section", "aria-label": "Fit back on the current design" }, [
    el("h3", { text: "Fit back on the current design" }),
    helpLine("fitBack"),
    el("div", { class: "sm-ts-bar" }, [field("In the loop", fitPlant), field("Target spectra", fitData), btnFit, fitStatus]),
    el("p", { class: "sm-ts-fixed", text: `${RIG_DRIVE_SENTENCE} Rig in the loop: calibrated once against the digital reference at the default table (all gains 0).` }),
    fitCal,
    el("div", { class: "sm-ts-fit-result" }, [
      el("p", { class: "sm-ts-headline" }, [el("span", { class: "sm-ts-headline-l", text: "Largest error against the true gains: " }), fitMax]),
      fitWarn,
      fitPred,
      fitFacts,
    ]),
    el("div", { class: "sm-ts-plots" }, [traceBox, gainsBox]),
    helpLine("logGain"),
  ]);

  host.append(el("div", { class: "sm-ts" }, [scenSection, gapSection, fitSection]));

  const tracePlot = createLinePlot(traceBox, { testid: "plot-fit-trace", title: "Fit progress", xLabel: "Iteration", yLabel: "Cost", yScale: "log", height: 200 });
  const gainsPlot = createGainPlot(gainsBox, { testid: "plot-fit-gains", title: "True against recovered gains (+-1 sd)", yLabel: "Log-gain (natural log)" });

  // ------------------------------------------------------------------------------------------ scenario rows
  const rows = new Map<string, Row>();
  const queue: string[] = [];
  let running: string | null = null;

  const setStatus = (r: Row, s: ScenarioStatus) => {
    r.root.dataset.status = s;
    r.chip.dataset.status = s;
    r.chip.textContent = STATUS_TEXT[s];
  };
  const setProgress = (r: Row, fraction: number, note: string) => {
    const pct = Math.max(0, Math.min(100, Math.round(fraction * 1000) / 10));
    r.bar.setAttribute("aria-valuenow", String(pct));
    r.fill.style.width = `${pct}%`;
    r.note.textContent = note;
  };

  const renderReport = (r: Row, rep: Report) => {
    for (const h of r.handles) h.dispose();
    r.handles = [];
    const v = verdictOf(rep.pass);
    r.head.replaceChildren(
      el("span", { class: "sm-ts-verdict", "data-verdict": v.status, text: `${v.status === "pass" ? "✓" : v.status === "fail" ? "✗" : "○"} ${v.text}` }),
      el("span", { class: "sm-ts-title", text: rep.title }),
      el("span", { class: "sm-ts-dim", text: `ran in ${formatNum(rep.seconds)} s` }),
    );
    const table = el("table", { class: "sm-ts-metrics" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Metric" }), el("th", { text: "Value" }), el("th", { text: "Threshold" }), el("th", { text: "Verdict" })])]),
      el(
        "tbody",
        {},
        rep.metrics.map((m) => {
          const mv = metricVerdict(m);
          return el("tr", { "data-verdict": mv, title: m.id }, [
            el("td", { text: m.label }),
            el("td", { class: "sm-ts-num", text: `${formatNum(m.value, 4)}${m.unit ? ` ${m.unit}` : ""}` }),
            el("td", { class: "sm-ts-num", text: thresholdText(m) }),
            el("td", { class: "sm-ts-mv", "data-verdict": mv, text: mv === "pass" ? "✓ pass" : mv === "fail" ? "✗ fail" : "reported" }),
          ]);
        }),
      ),
    ]);
    r.metrics.replaceChildren(rep.metrics.length ? table : el("p", { class: "sm-ts-dim", text: "This scenario reports no metrics." }));
    r.plots.replaceChildren();
    groupReport(rep).forEach((g: PlotGroup, i) => {
      const box = el("div", { class: "sm-ts-plot" });
      r.plots.append(box);
      const tid = `scenario-plot-${r.scenario.id}-${i}`;
      if (g.kind === "gains") {
        g.recovered.forEach((rec, j) => {
          const b = j === 0 ? box : r.plots.appendChild(el("div", { class: "sm-ts-plot" }));
          const p = createGainPlot(b, { testid: j === 0 ? tid : `${tid}-${j}`, title: `${g.truthLabel} against ${rec.label}`, yLabel: g.yLabel });
          p.setData({ labels: g.labels, truth: g.truth, recovered: rec.y, ...(g.sd ? { sd: g.sd } : {}) });
          r.handles.push(p);
        });
      } else {
        const p = createLinePlot(box, { testid: tid, title: g.title, xLabel: g.xLabel, yLabel: g.yLabel, xScale: g.xScale, yScale: g.yScale, height: 200 });
        p.setData(g.x, g.series);
        r.handles.push(p);
      }
    });
    r.notes.replaceChildren(...rep.notes.map((n) => el("li", { text: n })));
    r.report.hidden = false;
  };

  const pump = () => {
    if (running !== null || queue.length === 0) return;
    const id = queue.shift() as string;
    const r = rows.get(id);
    if (!r) return pump();
    running = id;
    setStatus(r, "running");
    setProgress(r, 0, "starting");
    const job = lab.scenario(id, undefined, (f, note) => setProgress(r, f, note));
    job.promise
      .then(
        (rep) => {
          setProgress(r, 1, "done");
          setStatus(r, verdictOf(rep.pass).status);
          renderReport(r, rep);
          results.set("reports", { ...(results.get("reports") ?? {}), [id]: rep });
        },
        (e: unknown) => {
          if (e instanceof CancelledError) {
            setStatus(r, "cancelled");
            r.note.textContent = "cancelled";
          } else {
            setStatus(r, "error");
            r.note.textContent = `failed: ${message(e)}`;
          }
        },
      )
      .finally(() => {
        running = null;
        pump();
      });
  };
  const enqueue = (id: string) => {
    const r = rows.get(id);
    if (!r || running === id || queue.includes(id)) return;
    queue.push(id);
    setStatus(r, "queued");
    pump();
  };

  const buildRows = (scenarios: readonly Scenario[]) => {
    const key = scenarios.map((s) => s.id).join(",");
    if (key === [...rows.keys()].join(",")) return;
    for (const r of rows.values()) for (const h of r.handles) h.dispose();
    rows.clear();
    list.replaceChildren();
    for (const s of scenarios) {
      const chip = el("span", { class: "sm-ts-chip" });
      const fill = el("span", { class: "sm-ts-fill" });
      const bar = el("div", { class: "sm-ts-progress", role: "progressbar", testid: `scenario-progress-${s.id}`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 0, "aria-label": `Progress of ${s.title}` }, [fill]);
      const note = el("span", { class: "sm-ts-note" });
      const run = el("button", { type: "button", class: "sm-btn", testid: `scenario-run-${s.id}`, text: "Run" });
      const head = el("div", { class: "sm-ts-report-head" });
      const metrics = el("div", { class: "sm-ts-metrics-box", testid: `scenario-metrics-${s.id}` });
      const plots = el("div", { class: "sm-ts-plots", testid: `scenario-plots-${s.id}` });
      const notes = el("ul", { class: "sm-ts-notes" });
      const hide = el("button", { type: "button", class: "sm-btn sm-ts-hide", text: "Hide report" });
      const report = el("div", { class: "sm-ts-report", hidden: true }, [el("div", { class: "sm-ts-report-top" }, [head, hide]), metrics, plots, notes]);
      const root = el("div", { class: "sm-ts-row", role: "listitem", testid: `scenario-row-${s.id}`, "data-cost": s.cost, "data-status": "idle" }, [
        el("div", { class: "sm-ts-row-main" }, [
          el("div", { class: "sm-ts-row-text" }, [el("span", { class: "sm-ts-title", text: s.title }), el("span", { class: "sm-ts-desc", text: s.description })]),
          el("span", { class: "sm-ts-cost", "data-cost": s.cost, title: s.cost === "minutes" ? "Takes minutes. Run all skips it unless long runs are included." : `Run time: ${COST_TEXT[s.cost]}`, text: COST_TEXT[s.cost] }),
          chip,
          run,
        ]),
        el("div", { class: "sm-ts-row-progress" }, [bar, note]),
        report,
      ]);
      const r: Row = { scenario: s, root, chip, bar, fill, note, metrics, plots, report, head, notes, handles: [] };
      setStatus(r, "idle");
      run.addEventListener("click", () => enqueue(s.id));
      hide.addEventListener("click", () => {
        r.report.hidden = true;
      });
      rows.set(s.id, r);
      list.append(root);
      const prev = results.get("reports")?.[s.id];
      if (prev) {
        setStatus(r, verdictOf(prev.pass).status);
        setProgress(r, 1, "done");
        renderReport(r, prev);
      }
    }
  };

  btnRunAll.addEventListener("click", () => {
    for (const id of runAllIds([...rows.values()].map((r) => r.scenario), chkLong.checked)) enqueue(id);
  });

  // ------------------------------------------------------------------------------------------ cancel
  let fitRunning = false;
  btnCancel.addEventListener("click", () => {
    for (const id of queue.splice(0)) {
      const r = rows.get(id);
      if (r) setStatus(r, "cancelled");
    }
    lab.cancelAll();
  });

  // ------------------------------------------------------------------------------------------ gap
  const renderGap = () => {
    const g: GapView | undefined = results.get("gap");
    const stale = results.isStale("gap");
    gapSection.classList.toggle("sm-stale", stale);
    if (!g) {
      gapBody.replaceChildren(el("p", { class: "sm-ts-dim", text: `Gap to SPM's delay operator: computing${mockTag}` }));
      return;
    }
    const pctOr = (x: number | null) => (x === null ? "not available" : formatPct(x));
    const m = g.machineModel === "lag" ? "lag model" : "no-delay model";
    const rowsEl = el("dl", { class: "sm-ts-facts" }, [
      el("dt", { text: `Transfer, ${m} against SPM's operator` }),
      el("dd", { class: "sm-ts-num", text: pctOr(g.vsSpmTransfer) }),
      el("dt", { text: `Cross-spectrum, ${m} against SPM's operator` }),
      el("dd", { class: "sm-ts-num", text: pctOr(g.vsSpmCsd) }),
      el("dt", { text: `Transfer, ${m} against pure delays` }),
      el("dd", { class: "sm-ts-num", text: pctOr(g.vsPureTransfer) }),
    ]);
    const parts: HTMLElement[] = [el("p", { class: "sm-ts-dim", text: `For the table on screen, 4 to 45 Hz${mockTag}.` }), rowsEl];
    if (g.error) parts.push(el("p", { class: "sm-ts-warn", text: `Not available: ${g.error}` }));
    gapBody.replaceChildren(...parts);
  };

  // ------------------------------------------------------------------------------------------ fit
  const setFit = (s: FitStatus, text: string) => {
    fitStatus.dataset.status = s;
    fitStatus.textContent = text;
  };
  const updateFitNotes = () => {
    const s = store.get();
    fitCal.hidden = !(fitPlant.value === "rig" && gainsAreDefault(s.table));
    if (fitData.value === "rig") {
      const e = welchPredictedError(s.rig);
      fitPred.hidden = false;
      fitPred.textContent =
        e === null
          ? `Target spectra from the noise rig (${s.rig.estimator} estimate): no predicted error is available for this estimator.`
          : `Target spectra from the noise rig: the Welch estimate's predicted error is about ${formatPct(e)} per bin (1 / sqrt of the effective averages, ${formatNum(s.rig.duration)} s record). The fit assumes this noise level.`;
    } else fitPred.hidden = true;
  };
  const renderFit = (v: FitView) => {
    fitMax.textContent = `${formatNum(v.maxAbsError, 3)} log units`;
    const out = fitOutcome(v);
    fitWarn.hidden = out.warning === null;
    fitWarn.textContent = out.warning ?? "";
    const fact = (k: string, val: string, testid?: string) => [el("dt", { text: k }), el("dd", { class: "sm-ts-num", text: val, ...(testid ? { testid } : {}) })];
    const noiseText = v.noise === "estimate" ? "estimated from the residual" : Number.isFinite(v.noise) ? `${formatPct(v.noise)} of the target's norm` : "the fit's default";
    fitFacts.replaceChildren(
      ...fact("In the loop / target", `${v.spec.plant} / ${v.spec.data}`),
      ...fact("Converged", out.converged, "fit-converged"),
      ...fact("Knobs at a bound", v.atBound.length ? v.atBound.join(", ") : "none"),
      ...fact("Noise level assumed", `${noiseText}. ${v.noiseNote}`),
      ...fact("Iterations", String(v.iterations)),
      ...fact("Plant evaluations (measurement runs on hardware)", String(v.evaluations)),
      ...fact("Residual (relative CSD error at the solution)", formatPct(v.residual)),
      ...fact("Log evidence (Laplace)", formatNum(v.logEvidence, 4)),
      ...fact("Run time", `${formatNum(v.ms / 1000)} s`),
    );
    const it = v.trace.map((t) => t.iteration);
    const cost = v.trace.map((t) => t.cost);
    if (it.length >= traceIt.length) tracePlot.setData(it, [{ id: "cost", label: "Cost", role: "aux1", y: cost }]);
    gainsPlot.setData({ labels: v.ids, truth: v.truth, recovered: v.recovered, sd: v.sd, start: v.start });
  };
  let traceIt: number[] = [];
  let traceCost: number[] = [];
  btnFit.addEventListener("click", () => {
    if (fitRunning) return;
    const spec: FitSpec = { plant: fitPlant.value as FitSpec["plant"], data: fitData.value as FitSpec["data"] };
    fitRunning = true;
    btnFit.disabled = true;
    traceIt = [];
    traceCost = [];
    tracePlot.setData([], [{ id: "cost", label: "Cost", role: "aux1", y: [] }]);
    setFit("running", spec.plant === "rig" ? "Fitting with the rig in the loop (slow: every step is a measurement) ..." : "Fitting ...");
    const job = lab.fit(ctx.labInput(), spec, (it) => {
      traceIt.push(it.iteration);
      traceCost.push(it.cost);
      tracePlot.setData(traceIt, [{ id: "cost", label: "Cost", role: "aux1", y: traceCost }]);
      setFit("running", `Fitting ... iteration ${it.iteration}, cost ${formatNum(it.cost, 4)}`);
    });
    job.promise
      .then(
        (v) => {
          results.set("fit", v);
          setFit("done", `Done in ${formatNum(v.ms / 1000)} s.`);
        },
        (e: unknown) => {
          if (e instanceof CancelledError) setFit("cancelled", "Fit cancelled.");
          else setFit("error", `Fit failed: ${message(e)}`);
        },
      )
      .finally(() => {
        fitRunning = false;
        btnFit.disabled = false;
      });
  });
  fitPlant.addEventListener("change", updateFitNotes);
  fitData.addEventListener("change", updateFitNotes);

  // ------------------------------------------------------------------------------------------ subscriptions
  const offs: (() => void)[] = [];
  offs.push(results.on("defaults", (d) => buildRows(d.scenarios)));
  offs.push(results.on("gap", renderGap));
  offs.push(
    results.onStale((k) => {
      if (k === "gap") renderGap();
    }),
  );
  offs.push(results.on("fit", renderFit));
  offs.push(store.subscribe(() => updateFitNotes()));
  renderGap();
  updateFitNotes();

  const allPlots = () => [tracePlot, gainsPlot, ...[...rows.values()].flatMap((r) => r.handles)];
  return {
    onShow() {
      for (const p of allPlots()) p.resize();
    },
    dispose() {
      for (const o of offs) o();
      for (const p of allPlots()) p.dispose();
    },
  };
}

export const panel: PanelDef = { id: "tests", title: "Compute tests", order: 30, mount: mountTests };
