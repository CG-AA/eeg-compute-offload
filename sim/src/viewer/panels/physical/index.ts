// Physical data panel (docs/plans/viewer.md 5.4, 4.3, 4.8; addendum E5, G7): overview with limit list, modes,
// sticks, followers and drivers, time traces, transfer sweep. Draws plain data; the only arithmetic is unit
// conversion and ratios of reported numbers (rows.ts).
import "./physical.css";
import type { LimitCheck } from "../../../contracts";
import { DEFAULT_TRACE } from "../../app/autoTrace";
import { buildState } from "../../app/buildable";
import type { AppContext, PanelDef, PanelHandle } from "../../app/panelApi";
import { el, formatNum, formatQty, helpLine } from "../../kit/index";
import type { PlotSeries } from "../../plots/index";
import type { AppState } from "../../state/types";
import type { SeriesRole } from "../../theme/theme";
import { CancelledError } from "../../worker/client";
import type { MachineView, SweepView, TraceSpec, TraceView } from "../../worker/protocol";
import { createDualPlot } from "./dualPlot";
import { modeNoteText } from "./modeNote";
import { NOT_MODELLED, NOT_MODELLED_NOTE, NOT_MODELLED_TITLE } from "./notModelled";
import type { FollowerRow, MarginLimits, StickRow } from "./rows";
import {
  BAND_TOP_MODEL_HZ,
  driverRows,
  followerRows,
  limitRows,
  marginLimits,
  meterFraction,
  modeRows,
  overview,
  rowTotals,
  sortRows,
  stickResonances,
  stickRows,
  SWEEP_SPEC,
  sweepMagnitude,
  traceSeries,
  usableLoads,
} from "./rows";

type Sub = "overview" | "modes" | "sticks" | "followers" | "traces" | "sweep";
const SUBS: { id: Sub; title: string }[] = [
  { id: "overview", title: "Overview" },
  { id: "modes", title: "Modes" },
  { id: "sticks", title: "Sticks" },
  { id: "followers", title: "Followers" },
  { id: "traces", title: "Time traces" },
  { id: "sweep", title: "Transfer functions" },
];
const TRACE_ROLES: SeriesRole[] = ["aux1", "aux2", "aux3", "aux4"];
const SIGNALS: { value: TraceSpec["signal"]; text: string }[] = [
  { value: "impulse", text: "Tap (impulse)" },
  { value: "step", text: "Step" },
  { value: "sine", text: "Sine" },
  { value: "noise", text: "White noise (flat; the model's own drive falls with frequency)" },
];

const x = (v: number) => (Number.isNaN(v) ? "–" : v === Infinity ? "∞" : `${formatNum(v)}x`);
const n1 = (v: number, scale = 1) => (Number.isNaN(v) ? "–" : formatNum(v * scale));

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A margin as an in-cell meter: log track 0.5x to 1000x, a tick at the limit, value as text. */
function meter(v: number, limit: number, low: boolean): HTMLElement {
  const f = meterFraction(v);
  const lf = meterFraction(limit);
  return el("span", { class: "sm-pd-meter", "data-low": low ? "true" : "false", title: `${x(v)} against a limit of ${x(limit)}` }, [
    el("span", { class: "sm-pd-meter-track" }, [el("span", { class: "sm-pd-meter-fill", style: `width:${(f * 100).toFixed(1)}%` }), el("span", { class: "sm-pd-meter-limit", style: `left:${(lf * 100).toFixed(1)}%` })]),
    el("span", { class: "sm-pd-meter-v", text: low ? `${x(v)} !` : x(v) }),
  ]);
}

export function mountPhysical(host: HTMLElement, ctx: AppContext): PanelHandle {
  const { store, results } = ctx;

  // ------------------------------------------------------------------ skeleton
  const tabs = el("div", { class: "sm-pd-tabs", role: "tablist", "aria-label": "Physical data views" });
  const status = el("p", { class: "sm-pd-status", role: "status", text: "Waiting for the machine ..." });
  const blockNote = el("p", { class: "sm-pd-blocked", testid: "physical-blocked", role: "alert", hidden: true });
  const sections = new Map<Sub, HTMLElement>();
  const buttons = new Map<Sub, HTMLButtonElement>();
  for (const s of SUBS) {
    const b = el("button", { type: "button", class: "sm-pd-tab", role: "tab", testid: `physical-tab-${s.id}`, "aria-selected": "false", text: s.title });
    b.addEventListener("click", () => show(s.id));
    tabs.append(b);
    buttons.set(s.id, b);
    sections.set(s.id, el("section", { class: "sm-pd-sec", "data-sub": s.id, role: "tabpanel", "aria-label": s.title, hidden: true }));
  }
  const body = el("div", { class: "sm-pd-body" }, [...sections.values()]);
  host.append(el("div", { class: "sm-pd" }, [tabs, status, blockNote, body]));
  const sec = (s: Sub) => sections.get(s) as HTMLElement;

  // overview
  const tiles = el("div", { class: "sm-pd-tiles", role: "list" });
  const limitBody = el("tbody");
  const limitTable = el("table", { class: "sm-pd-table sm-pd-limits", testid: "limit-list" }, [
    el("caption", { text: "Limit checks, failed first. Click a row to show the part in 3D." }),
    el("thead", {}, [el("tr", {}, ["", "Check", "Part", "Value", "Limit", "Unit", "What it means"].map((t) => el("th", { scope: "col", text: t })))]),
    limitBody,
  ]);
  // what the simulation leaves out, where a hardware reader sees it first (machine plan, risk table)
  const notModelled = el("section", { class: "sm-pd-unmodelled", testid: "physical-not-modelled", "aria-label": NOT_MODELLED_TITLE }, [
    el("h3", { class: "sm-pd-unmodelled-h", text: NOT_MODELLED_TITLE }),
    el(
      "ul",
      { class: "sm-pd-unmodelled-list" },
      NOT_MODELLED.map((i) => el("li", { "data-item": i.id }, [el("strong", { text: i.what }), `: ${i.instead}.`])),
    ),
    el("p", { class: "sm-pd-unmodelled-note", text: NOT_MODELLED_NOTE }),
  ]);
  sec("overview").append(notModelled, tiles, limitTable);

  // modes
  const modeBody = el("tbody");
  const modeNote = el("p", { class: "sm-pd-note" });
  sec("modes").append(
    el("div", { class: "sm-pd-help" }, [helpLine("mode"), helpLine("dampingRatio"), helpLine("modelTime")]),
    modeNote,
    el("table", { class: "sm-pd-table sm-pd-modes", testid: "mode-list" }, [
      el("caption", { text: "Natural modes. Click a row to show that vibration shape in 3D." }),
      el("thead", {}, [el("tr", {}, ["#", "Frequency (Hz, machine)", "Model-equivalent (Hz, model)", "Damping ratio", "Kind"].map((t) => el("th", { scope: "col", text: t })))]),
      modeBody,
    ]),
  );

  // sticks
  type StickKey = keyof Omit<StickRow, "low" | "flagged">;
  const STICK_COLS: { key: StickKey; label: string; render: (r: StickRow, lim: MarginLimits) => Node | string; num?: boolean }[] = [
    { key: "id", label: "Part", render: (r) => r.id },
    { key: "cls", label: "Class", render: (r) => r.cls },
    { key: "diameter", label: "Diameter (mm)", render: (r) => n1(r.diameter, 1e3), num: true },
    { key: "length", label: "Length (mm)", render: (r) => n1(r.length, 1e3), num: true },
    { key: "stiffness", label: "Stiffness (N/m)", render: (r) => n1(r.stiffness), num: true },
    { key: "rmsDeflection", label: "Deflection rms (um)", render: (r) => n1(r.rmsDeflection, 1e6), num: true },
    { key: "rmsForce", label: "Force rms (N)", render: (r) => n1(r.rmsForce), num: true },
    { key: "peakStress", label: "Peak stress, 3 sigma (MPa)", render: (r) => n1(r.peakStress, 1e-6), num: true },
    { key: "stressMargin", label: "Stress margin", render: (r, l) => meter(r.stressMargin, l.stress, r.low.stress) },
    { key: "bucklingMargin", label: "Buckling margin", render: (r, l) => meter(r.bucklingMargin, l.buckling, r.low.buckling) },
    { key: "firstResonanceHz", label: "First resonance (Hz, machine)", render: (r) => n1(r.firstResonanceHz), num: true },
    { key: "resonanceMargin", label: "Resonance margin (x band top)", render: (r, l) => meter(r.resonanceMargin, l.resonance, r.low.resonance) },
  ];
  let stickSort: { key: StickKey; dir: "asc" | "desc" } | null = null;
  const stickHead = el("tr");
  const stickBody = el("tbody");
  const stickNote = el("p", { class: "sm-pd-note" });
  sec("sticks").append(
    stickNote,
    el("div", { class: "sm-pd-scroll" }, [
      el("table", { class: "sm-pd-table sm-pd-sticks", testid: "stick-table" }, [
        el("caption", { text: "One row per stick. Margins: allowable over actual; the tick marks the limit, \"!\" flags a stick below it. Click a header to sort, a row to show the stick in 3D." }),
        el("thead", {}, [stickHead]),
        stickBody,
      ]),
    ]),
  );
  for (const c of STICK_COLS) {
    const b = el("button", { type: "button", class: "sm-pd-sort", text: c.label });
    b.addEventListener("click", () => {
      stickSort = stickSort && stickSort.key === c.key ? { key: c.key, dir: stickSort.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: "asc" };
      renderSticks();
    });
    stickHead.append(el("th", { scope: "col", "data-key": c.key, class: c.num ? "sm-pd-num" : "" }, [b]));
  }

  // followers and drivers
  const folBody = el("tbody");
  const folFoot = el("tfoot");
  const drvBody = el("tbody");
  const drvFoot = el("tfoot");
  sec("followers").append(
    el("p", { class: "sm-pd-note", text: "Each powered link: a sensor reads the source mass, the follower stage copies it times the gain, a stick carries the force to the target. Stroke and force are rms under the model's random drive; power is the mean mechanical power." }),
    el("div", { class: "sm-pd-scroll" }, [
      el("table", { class: "sm-pd-table", testid: "follower-table" }, [
        el("caption", { text: "Followers (powered links)" }),
        el("thead", {}, [el("tr", {}, ["Part", "Link (source to target)", "Class", "Table entry", "Gain", "Stroke rms", "Force rms", "Mean power"].map((t) => el("th", { scope: "col", text: t })))]),
        folBody,
        folFoot,
      ]),
    ]),
    el("div", { class: "sm-pd-scroll" }, [
      el("table", { class: "sm-pd-table", testid: "driver-table" }, [
        el("caption", { text: "Drive actuators (one per region)" }),
        el("thead", {}, [el("tr", {}, ["Part", "Region", "Stroke rms", "Force rms", "Mean power"].map((t) => el("th", { scope: "col", text: t })))]),
        drvBody,
        drvFoot,
      ]),
    ]),
  );

  // traces
  const trSignal = el("select", { testid: "trace-signal", "aria-label": "Test signal" }, SIGNALS.map((s) => el("option", { value: s.value, text: s.text })));
  const trRegion = el("select", { testid: "trace-region", "aria-label": "Driven region" });
  const trDuration = el("input", { type: "number", testid: "trace-duration", min: 0.05, max: 16, step: 0.05, value: DEFAULT_TRACE.duration, "aria-label": "Duration in model seconds" });
  const trFreq = el("input", { type: "number", testid: "trace-freq", min: 0.5, max: 200, step: 0.5, value: DEFAULT_TRACE.freqHz, "aria-label": "Sine frequency in model Hz" });
  const trRecord = el("input", { type: "checkbox", testid: "trace-record", checked: true });
  const trRun = el("button", { type: "button", class: "sm-btn sm-btn-primary", testid: "btn-trace-run", text: "Run trace" });
  const trShow3d = el("button", { type: "button", class: "sm-btn", testid: "btn-trace-3d", text: "Show in 3D", title: "Play the recorded run as the motion in the 3D view.", disabled: true });
  const trStatus = el("span", { class: "sm-pd-run-status", testid: "trace-status", "data-status": "idle", role: "status", text: "No trace yet." });
  const trFreqWrap = el("label", { class: "sm-pd-field", hidden: true }, [el("span", { text: "Sine frequency (Hz, model)" }), trFreq]);
  const trPlotBox = el("div", { class: "sm-pd-plot" });
  const trNote = el("p", { class: "sm-pd-note" });
  sec("traces").append(
    el("div", { class: "sm-pd-bar" }, [
      el("label", { class: "sm-pd-field" }, [el("span", { text: "Test signal" }), trSignal]),
      el("label", { class: "sm-pd-field" }, [el("span", { text: "Driven region" }), trRegion]),
      el("label", { class: "sm-pd-field" }, [el("span", { text: "Duration (s, model)" }), trDuration]),
      trFreqWrap,
      el("label", { class: "sm-pd-check" }, [trRecord, el("span", { text: "Record the motion for the 3D view" })]),
      el("span", { class: "sm-pd-actions" }, [trRun, trShow3d, trStatus]),
    ]),
    trPlotBox,
    trNote,
  );
  const trPlot = createDualPlot(trPlotBox, {
    testid: "plot-trace",
    title: "Region signals after the test drive",
    xLabel: "Time (s, model)",
    yLabel: "Region signal (model V)",
    secondary: { axis: "y", label: "Equivalent travel (um)", factor: store.get().design.metresPerVolt * 1e6 },
    height: 240,
  });

  // sweep
  const swOut = el("select", { testid: "sweep-out", "aria-label": "Output channel" });
  const swIn = el("select", { testid: "sweep-in", "aria-label": "Drive region" });
  const swRun = el("button", { type: "button", class: "sm-btn sm-btn-primary", testid: "btn-sweep-run", text: "Run sweep" });
  const swStatus = el("span", { class: "sm-pd-run-status", testid: "sweep-status", "data-status": "idle", role: "status", text: "No sweep yet." });
  const swPlotBox = el("div", { class: "sm-pd-plot" });
  const swNote = el("p", { class: "sm-pd-note" });
  sec("sweep").append(
    el("div", { class: "sm-pd-help" }, [helpLine("transfer")]),
    el("div", { class: "sm-pd-bar" }, [
      el("label", { class: "sm-pd-field" }, [el("span", { text: "Output channel" }), swOut]),
      el("label", { class: "sm-pd-field" }, [el("span", { text: "Drive" }), swIn]),
      el("span", { class: "sm-pd-actions" }, [swRun, swStatus]),
    ]),
    swPlotBox,
    swNote,
  );
  const swPlot = createDualPlot(swPlotBox, {
    testid: "plot-sweep",
    title: "Transfer magnitude, 1 Hz to 20 x the band top",
    xLabel: "Frequency (Hz, model time)",
    yLabel: "Transfer magnitude (model V per unit drive)",
    xScale: "log",
    yScale: "log",
    secondary: { axis: "x", label: "Frequency (Hz, machine)", factor: 1 / store.get().design.timeScale },
    band: { from: 4, to: BAND_TOP_MODEL_HZ },
    height: 300,
  });

  // ------------------------------------------------------------------ sub-tab switching
  let active: Sub = "overview";
  function show(s: Sub): void {
    active = s;
    for (const t of SUBS) {
      sec(t.id).hidden = t.id !== s;
      buttons.get(t.id)?.setAttribute("aria-selected", String(t.id === s));
    }
    if (s === "traces") trPlot.resize();
    if (s === "sweep") swPlot.resize();
  }
  show("overview");

  // ------------------------------------------------------------------ renderers
  const selectPart = (id: string | null | undefined) => {
    if (id) ctx.select(id);
  };
  const clickable = (row: HTMLElement, partId: string | undefined) => {
    if (!partId) return;
    row.dataset.part = partId;
    row.tabIndex = 0;
    row.classList.add("sm-pd-click");
    row.addEventListener("click", () => selectPart(partId));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectPart(partId);
      }
    });
  };
  const markSelected = () => {
    const id = store.get().view.selectedPart;
    for (const r of host.querySelectorAll<HTMLElement>("[data-part]")) r.classList.toggle("sm-pd-selected", r.dataset.part === id);
  };

  const tile = (label: string, value: string, sub: string, opts: { partId?: string | null; state?: "ok" | "fail"; stateText?: string } = {}) => {
    const kids: (Node | string)[] = [el("span", { class: "sm-pd-tile-l", text: label }), el("span", { class: "sm-pd-tile-v", text: value })];
    if (opts.state) kids.push(el("span", { class: "sm-pd-chip", "data-state": opts.state, text: `${opts.state === "ok" ? "✓" : "✗"} ${opts.stateText ?? (opts.state === "ok" ? "meets limit" : "below limit")}` }));
    if (sub) kids.push(el("span", { class: "sm-pd-tile-s", text: sub }));
    const t = el(opts.partId ? "button" : "div", { class: "sm-pd-tile", role: "listitem", ...(opts.partId ? { type: "button", title: `Show ${opts.partId} in 3D` } : {}) }, kids);
    if (opts.partId) {
      const id = opts.partId;
      t.addEventListener("click", () => selectPart(id));
    }
    return t;
  };

  const renderOverview = (m: MachineView) => {
    const s = store.get();
    const o = overview(m, results.get("physical")?.loads, s.rig);
    const t = o.totals;
    const none = "no machine: it could not be assembled";
    const marginTile = (label: string, e: { value: number; partId: string | null }, limit: number, low: boolean | null, unit: string) =>
      tile(label, x(e.value), e.partId ? `${e.partId}; limit ${x(limit)}${unit}` : o.noMachine ? none : "no load data yet", {
        partId: e.partId,
        state: Number.isNaN(e.value) || low === null ? undefined : low ? "fail" : "ok",
        stateText: low ? "a stick is below its limit" : undefined,
      });
    tiles.replaceChildren(
      tile("Parts", String(o.parts), `${t.masses} masses, ${t.sticks} sticks, ${t.dampers} dampers, ${t.followers} followers, ${t.sensors} sensors, ${t.drivers} drivers`),
      tile("Stiffest stick", formatQty(o.stiffest.value, "N/m"), o.stiffest.partId ?? "", { partId: o.stiffest.partId }),
      tile("Softest stick", formatQty(o.softest.value, "N/m"), o.softest.partId ?? "", { partId: o.softest.partId }),
      tile("Thickest stick", formatQty(o.thickest.value, "m"), o.thickest.partId ?? "", { partId: o.thickest.partId }),
      tile("Thinnest stick", formatQty(o.thinnest.value, "m"), o.thinnest.partId ?? "", { partId: o.thinnest.partId }),
      tile("Largest travel (rms)", o.noMachine ? "–" : formatQty(o.travel.value, "m"), o.travel.partId ? `${o.travel.partId}; 3 sigma ${formatQty(3 * o.travel.value, "m")}` : o.noMachine ? none : "", { partId: o.travel.partId }),
      marginTile("Smallest stress margin", o.stressMargin, o.limits.stress, o.low.stress, ""),
      marginTile("Smallest buckling margin", o.bucklingMargin, o.limits.buckling, o.low.buckling, ""),
      marginTile("Smallest resonance margin", o.resonanceMargin, o.limits.resonance, o.low.resonance, " of the band top"),
      tile("Follower power (total)", o.noMachine ? "–" : formatQty(o.followerPower, "W"), o.noMachine ? none : `drive actuators ${formatQty(o.driverPower, "W")}`),
      tile("Band top", formatQty(o.bandTopMachineHz, "Hz"), `machine Hz: 45 Hz model / time scale ${formatNum(m.params.timeScale)}`),
      tile("Sensor noise (rms)", formatQty(o.sensorNoiseM, "m"), `${formatNum(o.sensorNoiseV)} model V x ${formatQty(m.params.metresPerVolt, "m")} per V.${o.sensorNoiseM > 0 && o.sensorNoiseM < 1e-9 ? " Below 1 nm this needs high-end capacitive or interferometric sensing." : ""}`),
    );
    const rows = limitRows(m.checks);
    limitBody.replaceChildren(
      ...rows.map(({ n, check }: { n: number; check: LimitCheck }) => {
        const tr = el("tr", { testid: `limit-row-${n}`, "data-ok": String(check.ok), class: check.ok ? "" : "sm-pd-fail" }, [
          el("td", { class: "sm-pd-flag" }, [el("span", { class: "sm-pd-chip", "data-state": check.ok ? "ok" : "fail", text: check.ok ? "✓ ok" : "✗ failed" })]),
          el("td", { text: check.id }),
          el("td", { text: check.partId ?? "–" }),
          el("td", { class: "sm-pd-num", text: formatNum(check.value) }),
          el("td", { class: "sm-pd-num", text: formatNum(check.limit) }),
          el("td", { text: check.unit }),
          el("td", { class: "sm-pd-msg", text: check.message }),
        ]);
        clickable(tr, check.partId);
        return tr;
      }),
    );
  };

  const renderModes = () => {
    const mv = results.get("modes");
    const s = store.get();
    const ts = results.get("machine")?.params.timeScale ?? s.design.timeScale;
    if (!mv) {
      modeBody.replaceChildren(el("tr", {}, [el("td", { colspan: 5, text: "Waiting for the mode list ..." })]));
      return;
    }
    const rows = modeRows(mv, ts);
    modeNote.textContent = modeNoteText(rows, results.get("machine")?.populations.length ?? null, ts);
    const current = s.view.anim.source === "mode" ? s.view.anim.modeIndex : -1;
    modeBody.replaceChildren(
      ...rows.map((r) => {
        const tr = el("tr", { testid: `mode-row-${r.index}`, "data-kind": r.kind, class: `sm-pd-click${r.index === current ? " sm-pd-selected" : ""}`, tabindex: 0, title: "Show this mode in 3D" }, [
          el("td", { class: "sm-pd-num", text: String(r.index) }),
          el("td", { class: "sm-pd-num", text: formatNum(r.freqHz, 4) }),
          el("td", { class: "sm-pd-num", text: formatNum(r.freqHzModel, 4) }),
          el("td", { class: "sm-pd-num", text: formatNum(r.zeta) }),
          el("td", {}, [el("span", { class: "sm-pd-kind", "data-kind": r.kind, text: r.kind === "population" ? "population" : `parasitic${r.aboveBand ? ", above band" : ""}` })]),
        ]);
        const pick = () => {
          const st = store.get();
          store.replace({ ...st, view: { ...st.view, anim: { ...st.view.anim, source: "mode", modeIndex: r.index } } }, "physical-modes");
        };
        tr.addEventListener("click", pick);
        tr.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            pick();
          }
        });
        return tr;
      }),
    );
  };

  let lastStickRows: StickRow[] = [];
  const renderSticks = () => {
    const m = results.get("machine");
    if (!m) return;
    const lim = marginLimits(m.checks, m.params.timeScale);
    lastStickRows = stickRows(m, usableLoads(m, results.get("physical")?.loads), lim);
    const rows = stickSort ? sortRows(lastStickRows, stickSort.key, stickSort.dir) : lastStickRows;
    const flagged = lastStickRows.filter((r) => r.flagged).length;
    stickNote.textContent = `${lastStickRows.length} sticks, ${flagged} below a limit. Limits: stress margin ${x(lim.stress)}, buckling margin ${x(lim.buckling)}, first resonance at least ${x(lim.resonance)} the band top (${formatNum(45 / m.params.timeScale)} Hz, machine).`;
    for (const th of stickHead.children) {
      const k = (th as HTMLElement).dataset.key;
      th.setAttribute("aria-sort", stickSort && stickSort.key === k ? (stickSort.dir === "asc" ? "ascending" : "descending") : "none");
    }
    stickBody.replaceChildren(
      ...rows.map((r) => {
        const tr = el("tr", { class: r.flagged ? "sm-pd-fail" : "" }, STICK_COLS.map((c) => el("td", { class: c.num ? "sm-pd-num" : "" }, [c.render(r, lim)])));
        clickable(tr, r.id);
        return tr;
      }),
    );
    markSelected();
  };

  const renderFollowers = (m: MachineView) => {
    const loads = usableLoads(m, results.get("physical")?.loads);
    const fr = followerRows(m, loads, results.get("spectra")?.knobs);
    const q = (v: number, u: string) => (Number.isNaN(v) ? "–" : formatQty(v, u));
    const folRow = (r: FollowerRow) => {
      const tr = el("tr", {}, [
        el("td", { text: r.id }),
        el("td", { text: `${r.source} to ${r.target}` }),
        el("td", { text: r.kind }),
        el("td", { text: r.knob || "–" }),
        el("td", { class: "sm-pd-num", text: Number.isNaN(r.gain) ? "–" : formatNum(r.gain) }),
        el("td", { class: "sm-pd-num", text: q(r.stroke, "m") }),
        el("td", { class: "sm-pd-num", text: q(r.force, "N") }),
        el("td", { class: "sm-pd-num", text: q(r.power, "W") }),
      ]);
      clickable(tr, r.id);
      return tr;
    };
    folBody.replaceChildren(...fr.map(folRow));
    const ft = rowTotals(fr);
    folFoot.replaceChildren(
      el("tr", {}, [
        el("th", { scope: "row", colspan: 5, text: `All ${fr.length} followers: largest stroke, summed force, summed power` }),
        el("td", { class: "sm-pd-num", text: q(ft.stroke, "m") }),
        el("td", { class: "sm-pd-num", text: q(ft.force, "N") }),
        el("td", { class: "sm-pd-num", text: q(ft.power, "W") }),
      ]),
    );
    const dr = driverRows(m, loads);
    drvBody.replaceChildren(
      ...dr.map((r) => {
        const tr = el("tr", {}, [el("td", { text: r.id }), el("td", { text: r.region }), el("td", { class: "sm-pd-num", text: q(r.stroke, "m") }), el("td", { class: "sm-pd-num", text: q(r.force, "N") }), el("td", { class: "sm-pd-num", text: q(r.power, "W") })]);
        clickable(tr, r.id);
        return tr;
      }),
    );
    const dt = rowTotals(dr);
    drvFoot.replaceChildren(
      el("tr", {}, [
        el("th", { scope: "row", colspan: 2, text: `All ${dr.length} actuators: largest stroke, summed force, summed power` }),
        el("td", { class: "sm-pd-num", text: q(dt.stroke, "m") }),
        el("td", { class: "sm-pd-num", text: q(dt.force, "N") }),
        el("td", { class: "sm-pd-num", text: q(dt.power, "W") }),
      ]),
    );
    markSelected();
  };

  // ------------------------------------------------------------------ region and channel selects
  let selKey = "";
  const fillSelects = (s: AppState) => {
    const regions = s.table.regions;
    const M = results.get("spectra")?.outputs ?? s.table.L.length;
    const key = `${regions.join("|")}#${M}`;
    if (key === selKey) return;
    selKey = key;
    const regionOpts = () => regions.map((name, i) => el("option", { value: String(i), text: `${i + 1}: ${name}` }));
    const keep = (sel: HTMLSelectElement, max: number, fallback: number) => Math.min(max - 1, Math.max(0, sel.value === "" ? fallback : Number(sel.value)));
    const r0 = keep(trRegion, regions.length, DEFAULT_TRACE.region);
    const i0 = keep(swIn, regions.length, s.view.spectra.quantity === "transfer" ? s.view.spectra.col : 0);
    const o0 = keep(swOut, M, s.view.spectra.row);
    trRegion.replaceChildren(...regionOpts());
    swIn.replaceChildren(...regionOpts());
    swOut.replaceChildren(...Array.from({ length: M }, (_v, i) => el("option", { value: String(i), text: `Channel ${i + 1}` })));
    trRegion.value = String(r0);
    swIn.value = String(i0);
    swOut.value = String(o0);
  };

  // ------------------------------------------------------------------ traces
  const setRun = (node: HTMLElement, st: "idle" | "running" | "done" | "error" | "cancelled", text: string) => {
    node.dataset.status = st;
    node.textContent = text;
  };
  const runTrace = (spec: TraceSpec) => {
    trRun.disabled = true;
    setRun(trStatus, "running", "Simulating ...");
    ctx.lab.trace(ctx.labInput(), spec).promise.then(
      (v) => {
        trRun.disabled = false;
        results.set("trace", v);
      },
      (e: unknown) => {
        trRun.disabled = false;
        if (e instanceof CancelledError) setRun(trStatus, "cancelled", "Trace cancelled.");
        else setRun(trStatus, "error", `Trace failed: ${errText(e)}`);
      },
    );
  };
  const traceSpec = (): TraceSpec => {
    const s = store.get();
    const d = Number(trDuration.value);
    const f = Number(trFreq.value);
    return {
      signal: trSignal.value as TraceSpec["signal"],
      region: Number(trRegion.value) || 0,
      amplitude: 1,
      freqHz: f > 0 ? f : DEFAULT_TRACE.freqHz,
      seed: s.rig.seed,
      duration: d > 0 ? Math.min(16, d) : DEFAULT_TRACE.duration,
      fs: s.rig.fs,
      recordNodes: trRecord.checked,
    };
  };
  trSignal.addEventListener("change", () => (trFreqWrap.hidden = trSignal.value !== "sine"));
  trRun.addEventListener("click", () => runTrace(traceSpec()));
  trShow3d.addEventListener("click", () => {
    const st = store.get();
    store.replace({ ...st, view: { ...st.view, anim: { ...st.view.anim, source: "trajectory" } } }, "physical-trace");
  });

  const drawTrace = (t: TraceView) => {
    const s = store.get();
    const ts = traceSeries(t, TRACE_ROLES.length);
    const driven = Math.max(0, Math.min(t.readout.length - 1, Math.round(t.spec.region)));
    const series: PlotSeries[] = ts.series.map((q, i) => ({
      id: `region-${q.region + 1}`,
      label: `Region ${q.region + 1}: ${s.table.regions[q.region] ?? ""}${q.region === driven ? " (driven)" : ""}`,
      role: TRACE_ROLES[i],
      y: q.y,
    }));
    trPlot.setSecondary(ts.travelPerVolt);
    trPlot.setData(ts.x, series);
    trShow3d.disabled = !t.frames;
    const sig = SIGNALS.find((q) => q.value === t.spec.signal)?.text ?? t.spec.signal;
    const machineS = t.steps * t.dt * t.timeScale;
    trNote.textContent =
      `${sig} on region ${driven + 1}, ${t.steps} steps of ${formatQty(t.dt, "s")} model time. ` +
      `Machine time = model time x time scale (${formatNum(t.timeScale)}): this record lasts ${formatQty(machineS, "s")} on the machine. ` +
      `Right scale: travel = signal x ${formatQty(t.metresPerVolt, "m")} per model volt.` +
      (ts.hidden ? ` Showing the driven region and the ${ts.series.length - 1} others with the largest response; ${ts.hidden} more not drawn.` : "") +
      (t.frames ? ` Motion recorded for the 3D view (${t.frames.count} frames).` : "");
    setRun(trStatus, "done", `Done in ${Math.round(t.ms)} ms.`);
  };

  // The default trace for the trajectory motion (5.4 item 5) is started by the app controller (app/autoTrace.ts),
  // so it runs even when this panel was never opened; its result arrives here through results "trace".

  // ------------------------------------------------------------------ sweep
  const drawSweep = () => {
    const v: SweepView | undefined = results.get("sweep");
    if (!v) return;
    const s = store.get();
    const out = Number(swOut.value) || 0;
    const inp = Number(swIn.value) || 0;
    const mY = sweepMagnitude(v.machine, out, inp);
    const rY = sweepMagnitude(v.reference, out, inp);
    const ts = v.freqs.length > 0 && v.freqsMachine.length > 0 ? v.freqs[0] / v.freqsMachine[0] : s.design.timeScale;
    const series: PlotSeries[] = [];
    if (rY) series.push({ id: "reference", label: `Reference (${s.table.delayModel})`, role: "reference", y: rY });
    if (mY) series.push({ id: "machine", label: "Machine, exact", role: "machine", y: mY });
    swPlot.setSecondary(1 / ts);
    swPlot.setMarkers(stickResonances(lastStickRows.length ? lastStickRows : [])
      .slice(0, 4)
      .map((f) => ({ x: f * ts, label: `stick resonance ${formatNum(f)} Hz (machine)` })));
    swPlot.setData(v.freqs, series);
    const missing = !mY || !rY ? ` ${!mY ? "The machine" : "The reference"} reports no transfer function, so it is not drawn.` : "";
    swNote.textContent =
      `Channel ${out + 1} from the drive of region ${inp + 1}, ${v.freqs.length} frequencies. Top scale: machine Hz = model Hz / time scale (${formatNum(ts)}). The shaded range is the judged band, 4 to 45 Hz model time. ` +
      "Dashed lines mark stick resonances. A stick resonance shows as a peak only when it lies below the limit up to which the machine keeps modes in its transfer; above it, it appears in the mode list and the stick table instead." +
      missing;
  };
  swRun.addEventListener("click", () => {
    swRun.disabled = true;
    setRun(swStatus, "running", "Computing the sweep ...");
    ctx.lab.sweep(ctx.labInput(), { ...SWEEP_SPEC }).promise.then(
      (v) => {
        swRun.disabled = false;
        setRun(swStatus, "done", `Done in ${Math.round(v.ms)} ms.`);
        results.set("sweep", v);
      },
      (e: unknown) => {
        swRun.disabled = false;
        if (e instanceof CancelledError) setRun(swStatus, "cancelled", "Sweep cancelled.");
        else setRun(swStatus, "error", `Sweep failed: ${errText(e)}`);
      },
    );
  });
  swOut.addEventListener("change", drawSweep);
  swIn.addEventListener("change", drawSweep);

  // ------------------------------------------------------------------ subscriptions
  const renderMachine = () => {
    const m = results.get("machine");
    if (!m) return;
    status.textContent = "";
    status.hidden = true;
    const b = buildState(undefined, m);
    blockNote.hidden = b.buildable;
    blockNote.textContent = b.buildable ? "" : `${b.summary}${b.zero ? " The machine could not be assembled: travel, force, power and margins are not shown." : " Loads and margins below are for the machine that would be built instead, not for this design."}`;
    renderOverview(m);
    renderSticks();
    renderFollowers(m);
    markSelected();
  };
  const offs: (() => void)[] = [];
  offs.push(results.on("machine", () => {
    renderMachine();
    renderModes();
  }));
  offs.push(results.on("physical", () => renderMachine()));
  offs.push(results.on("modes", () => renderModes()));
  offs.push(results.on("spectra", () => {
    const m = results.get("machine");
    if (m) renderFollowers(m);
    fillSelects(store.get());
  }));
  offs.push(results.on("trace", (t) => drawTrace(t)));
  offs.push(results.on("sweep", () => drawSweep()));
  offs.push(
    results.onStale((k, stale) => {
      if (k === "machine" || k === "physical") {
        for (const s of ["overview", "sticks", "followers"] as const) sec(s).classList.toggle("sm-stale", results.isStale("machine") || results.isStale("physical"));
      }
      if (k === "modes") sec("modes").classList.toggle("sm-stale", stale);
    }),
  );
  let viewKey = "";
  offs.push(
    store.subscribe((s) => {
      fillSelects(s);
      const k = `${s.view.selectedPart}|${s.view.anim.source}|${s.view.anim.modeIndex}|${s.rig.sensorNoise}`;
      if (k !== viewKey) {
        viewKey = k;
        const m = results.get("machine");
        if (m) renderOverview(m);
        renderModes();
        markSelected();
      }
    }),
  );
  fillSelects(store.get());
  viewKey = `${store.get().view.selectedPart}|${store.get().view.anim.source}|${store.get().view.anim.modeIndex}|${store.get().rig.sensorNoise}`;
  if (!results.get("modes")) renderModes();

  return {
    onShow() {
      if (active === "traces") trPlot.resize();
      if (active === "sweep") swPlot.resize();
    },
    dispose() {
      for (const o of offs) o();
      trPlot.dispose();
      swPlot.dispose();
    },
  };
}

export const panel: PanelDef = { id: "physical", title: "Physical data", order: 40, mount: mountPhysical };
