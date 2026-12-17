// Component sheet (docs/plans/viewer.md 5.2 item 5): every rendering component on a hand-made fixture.
// Reached at /?demo (main.ts loads this file by glob). Imports only the render package.
import "../theme/tokens.css";
import "./demo.css";
import { el } from "../kit/dom";
import { formatNum } from "../kit/format";
import { GLOSSARY, helpLine } from "../kit/glossary";
import { createGainPlot, createLinePlot } from "../plots/index";
import { createLegend, createSceneView } from "../scene/index";
import type { SceneProbe } from "../scene/types";
import { createTableEditor } from "../table/index";
import type { TableEdit } from "../table/index";
import type { DcmTable } from "../../contracts";
import { demoGains, demoScene, demoSpectra, demoTable } from "./fixture";

declare global {
  interface Window {
    __demo?: { scene(): SceneProbe; table(): DcmTable; edits: TableEdit[] };
  }
}

function applyEdit(t: DcmTable, e: TableEdit): DcmTable {
  const next: DcmTable = JSON.parse(JSON.stringify(t)) as DcmTable;
  if (e.type === "gain") next.A[e.cls][e.target][e.source] = e.value;
  else {
    (e.dir === "forward" ? next.mask.forward : next.mask.backward)[e.target][e.source] = e.on;
    if (e.on) for (const c of e.dir === "forward" ? [0, 1] : [2, 3]) next.A[c][e.target][e.source] = 0;
  }
  return next;
}

function toggle(testid: string, label: string, pressed: boolean, onChange: (on: boolean) => void): HTMLButtonElement {
  const b = el("button", { type: "button", class: "sm-demo-toggle", testid, "aria-pressed": String(pressed), text: label });
  b.addEventListener("click", () => {
    const on = b.getAttribute("aria-pressed") !== "true";
    b.setAttribute("aria-pressed", String(on));
    onChange(on);
  });
  return b;
}

export function startDemo(root: HTMLElement): void {
  document.title = "Component sheet: stick machine viewer";
  root.replaceChildren();
  const fx = demoScene();
  const sp = demoSpectra();
  let table = demoTable();
  const edits: TableEdit[] = [];

  // ------------------------------------------------------------ title block
  const titleBlock = el("dl", { class: "sm-demo-block", "aria-label": "Sheet details" }, [
    el("dt", { text: "Sheet" }),
    el("dd", { text: "Rendering components" }),
    el("dt", { text: "Fixture" }),
    el("dd", { text: `2 regions, 8 masses, ${fx.input.parts.length} parts` }),
    el("dt", { text: "Data" }),
    el("dd", { text: "Hand-made shapes, not physics" }),
  ]);
  const header = el("header", { class: "sm-demo-head" }, [
    el("div", {}, [
      el("h1", { text: "Stick machine viewer: component sheet" }),
      el("p", { class: "sm-demo-sub", text: "The 3D view, the plots and the DCM table editor, each on fixed sample data, so their look and behaviour can be checked on their own." }),
    ]),
    titleBlock,
  ]);

  // ------------------------------------------------------------ scene
  const sceneBox = el("div", { class: "sm-demo-scene", testid: "demo-scene" });
  const legendBox = el("div", { class: "sm-demo-legend" });
  const view = createSceneView(sceneBox);
  const legend = createLegend(legendBox);
  view.setInput(fx.input);
  view.setMotion(fx.motion);
  view.setExaggeration(1);
  const reduceMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  view.setPlayback({ playing: !reduceMotion, cyclesPerSecond: 1 });
  view.setShow({ frame: true, signalPaths: true, labels: true });
  const show = { frame: true, signalPaths: true, labels: true };

  const picked = el("p", { class: "sm-demo-readout", testid: "demo-picked", text: "Click a part to select it." });
  view.onSelect((id) => {
    view.setSelection(id);
    picked.textContent = id ? `Selected part: ${id}` : "Nothing selected. Click a part to select it.";
  });

  let colourOn = false;
  const exag = el("input", { type: "range", min: "0", max: "4", step: "0.05", value: "1", testid: "demo-exaggeration", "aria-label": "Motion exaggeration" });
  const exagOut = el("output", { text: "x 1" });
  exag.addEventListener("input", () => {
    view.setExaggeration(Number(exag.value));
    exagOut.textContent = `x ${formatNum(Number(exag.value))}`;
  });
  const sceneTools = el("div", { class: "sm-demo-tools" }, [
    toggle("demo-play-toggle", "Play", !reduceMotion, (on) => view.setPlayback({ playing: on, cyclesPerSecond: 1 })),
    toggle("demo-colour-toggle", "Colour by stress", false, (on) => {
      colourOn = on;
      view.setColour(colourOn ? fx.stress : null);
      legend.set(colourOn ? fx.stress : null);
    }),
    toggle("demo-frame-toggle", "Frame", true, (on) => view.setShow({ ...show, frame: (show.frame = on) })),
    toggle("demo-paths-toggle", "Signal paths", true, (on) => view.setShow({ ...show, signalPaths: (show.signalPaths = on) })),
    toggle("demo-labels-toggle", "Region labels", true, (on) => view.setShow({ ...show, labels: (show.labels = on) })),
    el("label", { class: "sm-demo-range" }, ["Exaggeration ", exag, exagOut]),
    el("button", { type: "button", class: "sm-demo-toggle", testid: "demo-reset-view", text: "Reset view" }),
  ]);
  sceneTools.querySelector<HTMLButtonElement>("[data-testid=demo-reset-view]")?.addEventListener("click", () => view.resetCamera());

  const sceneSection = el("section", { class: "sm-demo-card sm-demo-scene-card", "aria-labelledby": "demo-scene-h" }, [
    el("h2", { id: "demo-scene-h", text: "3D view" }),
    sceneTools,
    el("div", { class: "sm-demo-scene-wrap" }, [sceneBox, legendBox]),
    picked,
  ]);

  // ------------------------------------------------------------ plots
  const plotHost = el("div", { class: "sm-demo-plots" });
  const plotsSection = el("section", { class: "sm-demo-card sm-demo-plots-card", "aria-labelledby": "demo-plots-h" }, [el("h2", { id: "demo-plots-h", text: "Plots" }), helpLine("csd"), plotHost]);
  const mag = createLinePlot(plotHost, {
    testid: "demo-plot-mag",
    title: "Cross-spectrum, channel 1 with itself",
    xLabel: "Frequency (Hz, model time)",
    yLabel: "Cross-spectrum magnitude (model V^2/Hz, two-sided)",
    yScale: "log",
    syncKey: "demo",
  });
  const phase = createLinePlot(plotHost, {
    testid: "demo-plot-phase",
    title: "Transfer phase, region 1 drive to channel 1",
    xLabel: "Frequency (Hz, model time)",
    yLabel: "Phase (degrees)",
    yRange: [-180, 180],
    height: 160,
    syncKey: "demo",
  });
  const gains = createGainPlot(plotHost, { testid: "demo-plot-gains", title: "True against recovered log-gains", yLabel: "Log-gain (natural log)" });
  mag.setData(sp.freqs, [
    { id: "reference", label: "Reference (lag)", role: "reference", y: sp.reference },
    { id: "machine", label: "Machine, exact", role: "machine", y: sp.machine },
    { id: "measured", label: "Rig measurement", role: "measured", y: sp.measured },
  ]);
  phase.setData(sp.freqs, [
    { id: "reference", label: "Reference (lag)", role: "reference", y: sp.refPhase },
    { id: "machine", label: "Machine, exact", role: "machine", y: sp.machPhase },
  ]);
  gains.setData(demoGains());
  let draws = 0;
  const drawCount = el("p", { class: "sm-demo-readout", testid: "demo-draws", text: "" });
  mag.onDraw(() => {
    draws++;
    drawCount.textContent = `Magnitude plot drawn ${draws} times.`;
  });
  const redraw = el("button", { type: "button", class: "sm-demo-toggle", testid: "demo-replot", text: "New measurement" });
  let gen = 0;
  redraw.addEventListener("click", () => {
    gen++;
    mag.setData(sp.freqs, [
      { id: "reference", label: "Reference (lag)", role: "reference", y: sp.reference },
      { id: "machine", label: "Machine, exact", role: "machine", y: sp.machine },
      { id: "measured", label: "Rig measurement", role: "measured", y: sp.measured.map((v, i) => v * (1 + 0.2 * Math.sin(gen + i))) },
    ]);
  });
  plotHost.append(el("div", { class: "sm-demo-tools" }, [redraw, drawCount]));

  // ------------------------------------------------------------ table editor
  const tableHost = el("div", { class: "sm-demo-table" });
  const lastEdit = el("pre", { class: "sm-demo-edit", testid: "demo-last-edit", text: "No edit yet." });
  const editor = createTableEditor(tableHost);
  editor.setLimits(-2, 2);
  editor.setTable(table);
  editor.setHighlight({ cls: 1, target: 2, source: 3 });
  editor.onEdit((e) => {
    edits.push(e);
    lastEdit.textContent = JSON.stringify(e);
    table = applyEdit(table, e);
    editor.setTable(table);
  });
  const tableSection = el("section", { class: "sm-demo-card sm-demo-table-card", "aria-labelledby": "demo-table-h" }, [
    el("h2", { id: "demo-table-h", text: "DCM table editor" }),
    el("p", { class: "sm-help", text: `${GLOSSARY.logGain} Limits here are -2 to 2; the outlined cell is the planted A{2} 4 -> 3.` }),
    el("div", { class: "sm-demo-tools" }, [toggle("demo-mask-toggle", "Edit links", false, (on) => editor.setMaskEdit(on))]),
    tableHost,
    el("p", { class: "sm-demo-readout", text: "Last edit event:" }),
    lastEdit,
  ]);

  const main = el("main", { class: "sm-demo-grid" }, [sceneSection, plotsSection, tableSection]);
  const page = el("div", { class: "sm-demo", testid: "demo-root" }, [header, main]);
  root.append(page);
  view.resize();
  view.resetCamera();

  window.__demo = { scene: () => view.probe(), table: () => table, edits };
}
