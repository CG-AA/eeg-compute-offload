// The app shell and page controller (docs/plans/viewer.md 3.6, 3.8, 3.10, 3.11 and 4.7).
import "../theme/tokens.css";
import "./shell.css";
import { applyControl } from "../controls/apply";
import type { ControlPane } from "../controls/pane";
import { buildControlPane } from "../controls/pane";
import { CONTROL_IDS } from "../controls/registry";
import { el, formatNum, helpLine } from "../kit/index";
import { createLegend, createSceneView } from "../scene/index";
import type { Motion, SceneInput, SceneView } from "../scene/types";
import { defaultState, installTable } from "../state/defaults";
import { exportSession, importSession, SESSION_KEY } from "../state/session";
import type { Store } from "../state/store";
import { createStore } from "../state/store";
import type { AppState } from "../state/types";
import type { BackendKind } from "../worker/backend";
import type { LabClient, LiveClient } from "../worker/client";
import { CancelledError, createLabClient, createLiveClient } from "../worker/client";
import { stableKey } from "../worker/numeric";
import type { DefaultsView, LabInput, LiveInput, StageName } from "../worker/protocol";
import { workerTransport } from "../worker/transport";
import { createAutoTrace, traceFits } from "./autoTrace";
import type { BuildState } from "./buildable";
import { BUILDABLE_STATE, buildState } from "./buildable";
import { colourField } from "./colour";
import { installDebugHook } from "./debugHook";
import { download, pickFile } from "./files";
import { betweenText, limitsKpi, readyStatus, REDUCED_HEAD, reducedDetail, reducedSentence, variantInfo } from "./health";
import { LatencyMeter } from "./latency";
import { tagMeasured } from "./measuredInput";
import { measuredHash, modelHash } from "./modelHash";
import type { AppContext, PanelDef, PanelHandle, ResultsMap } from "./panelApi";
import { createResultsStore } from "./results";
import type { ShellResults } from "./results";
import { toSceneInput } from "./sceneInput";

const LIVE_KEYS: readonly StageName[] = ["spectra", "machine", "anim", "physical", "modes", "gap"];

const PANELS = import.meta.glob<{ panel: PanelDef }>("../panels/*/index.ts", { eager: true });

/** The permanent note (3.10). */
export function delayNoteText(model: string): { head: string; body: string } {
  switch (model) {
    case "lag":
      return {
        head: "Judged against the machine's own delay model, not SPM's.",
        body: "Each link carries a first-order lag (1 ms inside a region, 8 ms between regions). Gains fitted here are not comparable with the paper's archived SPM gains unless the recordings are refitted under this model.",
      };
    case "none":
      return {
        head: "Delays are switched off.",
        body: "Machine and reference both ignore link delays. Gains fitted here are not comparable with the paper's archived SPM gains.",
      };
    default:
      return {
        head: `Reference set to "${model}" for comparison only.`,
        body: "The machine cannot realise this delay model; it still runs its own lag model. The error shown is the delay-model gap, not a build fault. Gains are not comparable with the paper's archived SPM gains.",
      };
  }
}

function boldNotComparable(body: string): (Node | string)[] {
  const i = body.indexOf("not comparable");
  if (i < 0) return [body];
  return [body.slice(0, i), el("strong", { text: "not comparable" }), body.slice(i + "not comparable".length)];
}

function pct(x: number): string {
  return `${formatNum(x * 100, 3)} %`;
}

function sameKeys(a: object, b: object): boolean {
  return stableKey(Object.keys(a).sort()) === stableKey(Object.keys(b).sort());
}

function liveInputOf(s: AppState, rev: number): LiveInput {
  const a = s.view.anim;
  return { rev, table: s.table, design: s.design, driveLevel: s.rig.driveLevel, anim: { source: a.source, freqHz: a.freqHz, driveRegion: a.driveRegion, modeIndex: a.modeIndex } };
}

function restoreSession(defaults: DefaultsView, reset: boolean): { state: AppState; note?: string } {
  const fresh = defaultState(defaults);
  try {
    if (reset) {
      localStorage.removeItem(SESSION_KEY);
      return { state: fresh };
    }
    const text = localStorage.getItem(SESSION_KEY);
    if (!text) return { state: fresh };
    const r = importSession(text);
    if (!r.ok) return { state: fresh, note: "The saved session could not be read; starting from the defaults." };
    if (!sameKeys(r.state.design, fresh.design) || !sameKeys(r.state.rig, fresh.rig)) {
      return { state: fresh, note: "The saved session belongs to another backend; starting from the defaults." };
    }
    return { state: r.state };
  } catch {
    return { state: fresh };
  }
}

export async function startApp(root: HTMLElement, opts?: { backend?: BackendKind | "auto" }): Promise<void> {
  const want = opts?.backend ?? "auto";
  const params = new URLSearchParams(location.search);

  // ---------------------------------------------------------------- DOM skeleton
  root.classList.add("sm-app");
  root.dataset.testid = "app";
  const attrs = { ready: "false", busy: "true", labBusy: "false", backend: "", rev: "0", knobs: "0", modelHash: "", measuredHash: "", error: "", buildable: "true", buildBlock: "" };
  Object.assign(root.dataset, attrs);

  const statusEl = el("div", { class: "sm-status", testid: "status", role: "status", "aria-live": "polite", "data-state": "busy", text: "Starting the compute worker ..." });
  const chip = el("span", { class: "sm-chip", testid: "backend-chip", text: "backend ..." });
  const kpi = (testid: string, label: string, button = false) => {
    const value = el("span", { class: "sm-kpi-value", text: "–" });
    const node = button
      ? el("button", { type: "button", class: "sm-kpi", testid }, [el("span", { class: "sm-kpi-label", text: label }), value])
      : el("div", { class: "sm-kpi", testid }, [el("span", { class: "sm-kpi-label", text: label }), value]);
    return { node, value };
  };
  const kError = kpi("kpi-error", "Machine vs reference");
  const kParts = kpi("kpi-parts", "Parts");
  const kLimits = kpi("kpi-limits", "Limits", true);
  const kLatency = kpi("kpi-latency", "Update");
  kError.node.title = helpLine("relError").textContent ?? "";
  const kpis = el("div", { class: "sm-kpis", role: "group", "aria-label": "Key read-outs" }, [kError.node, kParts.node, kLimits.node, kLatency.node]);

  const noteHead = el("span", { class: "sm-note-head" });
  const noteMore = el("span", { class: "sm-note-more", text: "more" });
  const noteBody = el("span", { class: "sm-note-body" });
  const gapEl = el("span", { class: "sm-gap", testid: "gap-value", "data-gap": "" });
  const note = el("aside", { class: "sm-note", testid: "delay-note", "aria-label": "Delay model note", "data-open": "false" }, [
    el("p", { class: "sm-note-text", style: "margin:0" }, [noteHead, noteMore, " ", noteBody]),
    gapEl,
  ]);
  note.addEventListener("click", () => {
    if (matchMedia("(max-width: 899.98px)").matches) note.dataset.open = note.dataset.open === "true" ? "false" : "true";
  });
  // the reduced variant does not carry the links between regions: said in the header whenever it is selected
  const variantNote = el("aside", { class: "sm-variant-note", testid: "variant-note", role: "note", "aria-label": "Machine variant note", hidden: true });
  const head = el("header", { class: "sm-head" }, [
    el("div", { class: "sm-head-row" }, [el("h1", { class: "sm-title" }, ["Stick machine simulator", chip]), kpis, statusEl]),
    variantNote,
    note,
  ]);

  const stage = el("section", { class: "sm-stage", testid: "scene", "aria-label": "3D view" });
  const stageView = el("div", { class: "sm-stage-view" });
  const partInfo = el("div", { class: "sm-part-info", testid: "part-info", hidden: true, "aria-live": "polite" });
  const resetView = el("button", { type: "button", class: "sm-btn", testid: "scene-reset-view", text: "Reset view", title: "Put the camera back to its start position." });
  const touchToggle = el("button", { type: "button", class: "sm-btn sm-touch-toggle", testid: "scene-touch-toggle", "aria-pressed": "false", text: "Unlock 3D" });
  const legendBox = el("div", { class: "sm-stage-legend" });
  const blockedEl = el("div", { class: "sm-stage-blocked", testid: "scene-blocked", role: "alert", hidden: true });
  stage.append(stageView, partInfo, el("div", { class: "sm-stage-tools" }, [touchToggle, resetView]), legendBox, blockedEl);

  const grip = el("div", { class: "sm-grip", role: "separator", "aria-orientation": "horizontal", "aria-label": "Resize the lower panel", tabindex: 0 });
  const tabs = el("div", { class: "sm-tabs", role: "tablist" });
  const panelsBox = el("div", { class: "sm-panels" });
  const dock = el("section", { class: "sm-dock", testid: "dock", "aria-label": "Panels" }, [tabs, panelsBox]);

  const btnReset = el("button", { type: "button", class: "sm-btn", testid: "btn-reset-design", text: "Reset machine", title: "Put every machine, stick, follower and tolerance setting back to its default. The table and the rig stay." });
  const btnExport = el("button", { type: "button", class: "sm-btn", testid: "btn-export-session", text: "Save session", title: "Download every setting as a session file." });
  const btnImport = el("button", { type: "button", class: "sm-btn", testid: "btn-import-session", text: "Load session", title: "Load a session file saved earlier." });
  const paneBox = el("div", { class: "sm-controls-pane" });
  const controls = el("aside", { class: "sm-controls", testid: "controls", "aria-label": "Controls" }, [el("div", { class: "sm-controls-actions" }, [btnReset, btnExport, btnImport]), paneBox]);

  const toastEl = el("div", { class: "sm-toast", testid: "toast", role: "status", hidden: true });
  root.replaceChildren(head, stage, grip, dock, controls, toastEl);

  let toastTimer = 0;
  const toast = (kind: "info" | "warn" | "error", text: string) => {
    toastEl.textContent = text;
    toastEl.dataset.kind = kind;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toastEl.hidden = true), kind === "error" ? 8000 : 4000);
  };
  const setStatus = (state: "busy" | "ready" | "warn" | "error" | "blocked", text: string, title = text) => {
    statusEl.dataset.state = state;
    statusEl.textContent = text;
    statusEl.title = title;
  };

  // ---------------------------------------------------------------- workers
  // two live workers: spectra first in one, the slow stages after them in the other (V2, plan K3 and K13)
  const live: LiveClient = createLiveClient(() => workerTransport("live", want, "spectra"), { makeSecondary: () => workerTransport("live", want, "secondary") });
  const lab: LabClient = createLabClient(() => workerTransport("lab", want));
  let lastError = "";
  live.onWarning((w) => {
    if (w.code === "backend-load" || w.code === "worker-error") {
      lastError = w.message;
      root.dataset.error = w.message;
      setStatus("error", w.message);
    } else toast("warn", w.message);
  });

  let defaults: DefaultsView;
  try {
    defaults = await live.defaults();
  } catch (e) {
    const msg = `The compute backend did not start: ${e instanceof Error ? e.message : String(e)}`;
    root.dataset.error = msg;
    root.dataset.busy = "false";
    setStatus("error", msg);
    return;
  }
  const backend = defaults.backend;
  root.dataset.backend = backend;
  chip.textContent = backend === "mock" ? "mock backend" : "real backend";
  chip.dataset.kind = backend;
  chip.title = backend === "mock" ? "Toy formulas with the right shapes. No number here says anything about the real machine." : "The project's target, machine and experiment code.";

  const restored = restoreSession(defaults, params.has("reset"));
  const store: Store = createStore(restored.state);
  const results: ShellResults = createResultsStore();
  results.set("defaults", defaults);
  const latency = new LatencyMeter();
  // kLatency is filled by the probe loop below

  // ---------------------------------------------------------------- scene
  const scene: SceneView = createSceneView(stageView);
  const legend = createLegend(legendBox);
  const narrow = matchMedia("(max-width: 899.98px)");
  let touchUnlocked = false;
  const applyInteractive = () => {
    const on = !narrow.matches || touchUnlocked;
    scene.setInteractive(on);
    touchToggle.setAttribute("aria-pressed", String(touchUnlocked));
    touchToggle.textContent = touchUnlocked ? "Lock 3D" : "Unlock 3D";
    touchToggle.title = touchUnlocked ? "Let a finger scroll the page again." : "Let a finger turn and zoom the 3D view.";
  };
  touchToggle.addEventListener("click", () => {
    touchUnlocked = !touchUnlocked;
    applyInteractive();
  });
  narrow.addEventListener("change", () => {
    applyInteractive();
    scene.resize();
  });
  applyInteractive();
  resetView.addEventListener("click", () => scene.resetCamera());

  let sceneRev = 0;
  let sceneInput: SceneInput | null = null;
  const bumpScene = () => {
    sceneRev++;
    stage.dataset.rev = String(sceneRev);
  };
  const sceneProbe = () => {
    const p = scene.probe();
    const d = stage.dataset;
    const set = (k: string, v: string) => {
      if (d[k] !== v) d[k] = v;
    };
    set("viewHash", p.viewHash);
    set("motion", p.motion);
    set("playing", String(p.playing));
    set("frame", String(p.frame));
    set("cps", String(p.cyclesPerSecond));
    set("parts", String(p.parts));
    set("nodes", String(p.nodes));
  };
  stage.dataset.rev = "0";
  let latencySeen: unknown = null;
  const latencyProbe = () => {
    const l = latency.last;
    if (l === latencySeen) return;
    latencySeen = l;
    if (!l) return;
    kLatency.value.textContent = `spectra in ${Math.round(l.ms)} ms`;
    kLatency.node.title = `From the change of "${l.controlId}" to the spectra drawn with it.`;
    kLatency.node.dataset.state = l.ms <= 300 ? "" : "fail";
  };
  window.setInterval(() => {
    sceneProbe();
    latencyProbe();
  }, 100);

  const motionFor = (s: AppState): Motion => {
    const src = s.view.anim.source;
    if (src === "off") return { kind: "none" };
    if (src === "trajectory") {
      const tr = results.get("trace");
      if (tr?.frames && traceFits(tr, results.get("machine"))) {
        return { kind: "frames", data: tr.frames.data, count: tr.frames.count, label: `trajectory: ${tr.spec.signal} drive, ${tr.steps} steps` };
      }
      return { kind: "none" };
    }
    const a = results.get("anim");
    const m = results.get("machine");
    if (!a || a.source !== src || !m || a.re.length !== m.nodes.length) return { kind: "none" };
    return { kind: "phasor", re: a.re, im: a.im, label: a.label };
  };
  let motionKey = "";
  const updateMotion = () => {
    const m = motionFor(store.get());
    const key = m.kind === "none" ? "none" : m.kind === "phasor" ? `p:${m.label}:${m.re.length}:${String(results.get("anim") !== undefined)}` : `f:${m.label}:${m.count}`;
    const obj = m.kind === "phasor" ? results.get("anim") : m.kind === "frames" ? results.get("trace") : null;
    const full = `${key}|${obj ? objectId(obj) : ""}`;
    if (full === motionKey) return;
    motionKey = full;
    scene.setMotion(m);
    bumpScene();
  };
  const ids = new WeakMap<object, number>();
  let nextObj = 1;
  function objectId(o: object): number {
    let v = ids.get(o);
    if (!v) {
      v = nextObj++;
      ids.set(o, v);
    }
    return v;
  }
  const updateColour = () => {
    const m = results.get("machine");
    const f = m ? colourField(store.get().view.colourBy, m, results.get("physical")) : null;
    scene.setColour(f);
    legend.set(f);
    bumpScene();
  };
  const applyView = (s: AppState) => {
    scene.setExaggeration(s.view.exaggeration);
    scene.setPlayback({ playing: s.view.anim.playing, cyclesPerSecond: s.view.anim.cyclesPerSecond });
    scene.setShow({ ...s.view.show });
    bumpScene();
  };
  const renderPartInfo = (id: string | null) => {
    const m = results.get("machine");
    const p = id && m ? m.parts.find((q) => q.id === id) : undefined;
    if (!p || !m) {
      partInfo.hidden = true;
      partInfo.replaceChildren();
      return;
    }
    const rows: [string, string][] = [["Kind", p.kind]];
    if (p.stickClass) rows.push(["Stick class", p.stickClass]);
    if (p.region !== undefined) rows.push(["Region", `${p.region + 1}: ${m.regions[p.region] ?? ""}`]);
    if (p.population !== undefined) rows.push(["Population", m.populations[p.population]?.id ?? String(p.population)]);
    if (p.material) rows.push(["Material", p.material]);
    if (p.geom.diameter !== undefined) rows.push(["Diameter", `${formatNum(p.geom.diameter * 1e3)} mm`]);
    if (p.geom.length !== undefined) rows.push(["Length", `${formatNum(p.geom.length * 1e3)} mm`]);
    if (p.geom.mass !== undefined) rows.push(["Mass", `${formatNum(p.geom.mass * 1e3)} g`]);
    if (p.geom.stiffness !== undefined) rows.push(["Stiffness", `${formatNum(p.geom.stiffness)} N/m`]);
    const load = results.get("physical")?.loads.find((l) => l.partId === p.id);
    if (load) {
      rows.push(["Travel (rms)", `${formatNum(load.rmsDisplacement * 1e6)} um`]);
      if (load.peakStress > 0) rows.push(["Peak stress", `${formatNum(load.peakStress / 1e6)} MPa`]);
      if (Number.isFinite(load.firstResonanceHz)) rows.push(["First resonance", `${formatNum(load.firstResonanceHz)} Hz`]);
    }
    partInfo.replaceChildren(
      el("h3", { text: p.id }),
      el(
        "dl",
        {},
        rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]),
      ),
    );
    partInfo.hidden = false;
  };
  const select = (partId: string | null) => {
    store.set("view.selectedPart", partId, "select");
  };
  scene.onSelect((id) => select(id));

  // ---------------------------------------------------------------- results to header and scene
  const updateHash = () => {
    root.dataset.modelHash = modelHash({ spectra: results.get("spectra"), machine: results.get("machine"), physical: results.get("physical"), modes: results.get("modes") });
  };
  // ---------------------------------------------------------------- buildability (an unbuildable design never looks normal)
  let block: BuildState = BUILDABLE_STATE;
  const currentVariant = () => variantInfo(store.get().design.variant, results.get("machine"));
  const renderVariant = () => {
    const info = currentVariant();
    const hidden = !info.reduced;
    if (variantNote.hidden !== hidden) {
      variantNote.hidden = hidden;
      scene.resize();
    }
    variantNote.dataset.between = info.betweenRegions === null ? "" : String(info.betweenRegions);
    if (info.reduced) variantNote.replaceChildren(el("strong", { text: REDUCED_HEAD }), " ", reducedDetail(info));
    const m = results.get("machine");
    if (m) {
      const k = limitsKpi(m.checks, info);
      kLimits.value.textContent = k.text;
      kLimits.node.dataset.state = k.state;
      kLimits.node.title = k.title;
    }
  };
  const renderErrorKpi = () => {
    const s = results.get("spectra");
    if (!s) return;
    const e = s.error.transfer ?? s.error.csd;
    const numbers = `Transfer: ${s.error.transfer === null ? "n/a" : pct(s.error.transfer)}; cross-spectrum: ${pct(s.error.csd)}.`;
    if (!block.buildable) {
      kError.value.textContent = "cannot be built";
      kError.node.dataset.state = "fail";
      kError.node.title = `${block.summary} ${block.zero ? "The machine could not be assembled, so there is no machine to compare." : `Error of the machine as it would be built: ${numbers}`}`;
      return;
    }
    kError.value.textContent = `${pct(e)}${s.error.transfer === null ? " (CSD)" : ""}`;
    delete kError.node.dataset.state;
    kError.node.title = `${helpLine("relError").textContent ?? ""} ${numbers}`;
    const info = currentVariant();
    if (info.reduced) {
      kError.value.textContent = `${pct(e)} overall; ${betweenText(info)} between regions`;
      kError.node.dataset.state = "fail";
      kError.node.title = `${kError.node.title} ${reducedSentence(info)}`;
    }
  };
  const updateBlock = () => {
    const next = buildState(results.get("spectra"), results.get("machine"));
    const changed = next.summary !== block.summary || next.zero !== block.zero;
    block = next;
    root.dataset.buildable = String(block.buildable);
    root.dataset.buildBlock = block.summary;
    blockedEl.hidden = block.buildable;
    if (!block.buildable) {
      blockedEl.replaceChildren(
        el("strong", { text: "This design cannot be built." }),
        block.reasons[0]?.message ?? "",
        block.zero ? " No machine curve, motion, loads or margins are shown for it." : " The machine shown is not the design you asked for.",
      );
    }
    renderErrorKpi();
    if (changed) updateBusy();
  };

  results.on("spectra", (s) => {
    root.dataset.knobs = String(s.knobs.length);
    updateBlock();
    renderErrorKpi();
    updateHash();
  });
  results.on("machine", (m) => {
    updateBlock();
    const t = m.buildSheet.totals;
    kParts.value.textContent = `${t.masses} masses, ${t.sticks} sticks, ${t.followers} followers`;
    renderVariant();
    renderErrorKpi();
    sceneInput = toSceneInput(m);
    scene.setInput(sceneInput);
    motionKey = "";
    updateMotion();
    updateColour();
    renderPartInfo(store.get().view.selectedPart);
    updateHash();
  });
  results.on("physical", () => {
    updateColour();
    renderPartInfo(store.get().view.selectedPart);
    updateHash();
  });
  results.on("modes", (mv) => {
    pane?.setRange("anim-mode", 0, Math.max(1, mv.modes.length - 1));
    updateHash();
  });
  results.on("anim", () => updateMotion());
  results.on("trace", () => updateMotion());
  results.on("measured", (m) => (root.dataset.measuredHash = measuredHash(m)));

  const renderNote = () => {
    const s = store.get();
    const t = delayNoteText(s.table.delayModel);
    noteHead.textContent = t.head;
    noteBody.replaceChildren(...boldNotComparable(t.body));
    const g = results.get("gap");
    const mock = backend === "mock" ? " (mock data)" : "";
    if (!g || results.isStale("gap")) {
      gapEl.dataset.gap = g && g.vsSpmTransfer !== null ? String(g.vsSpmTransfer) : "";
      gapEl.replaceChildren(`Gap to SPM's delay operator: computing${mock}`);
    } else if (g.vsSpmTransfer === null) {
      gapEl.dataset.gap = "";
      gapEl.replaceChildren(`Gap to SPM's delay operator: not available (${g.error ?? "no transfer function"})${mock}`);
    } else {
      gapEl.dataset.gap = String(g.vsSpmTransfer);
      gapEl.replaceChildren("Gap to SPM's delay operator for this table: ", el("span", { class: "sm-gap-num", text: pct(g.vsSpmTransfer) }), ` of the transfer, 4 to 45 Hz${mock}`);
    }
  };
  results.on("gap", renderNote);
  results.onStale((k) => {
    if (k === "gap") renderNote();
  });

  // ---------------------------------------------------------------- live flow
  let pendingTables = 0;
  let submittedKey = "";
  let submittedRev = 0;
  let ready = false;
  const idleWaiters: (() => void)[] = [];
  const isBusy = () => live.busy || pendingTables > 0;
  const updateBusy = () => {
    const b = isBusy();
    root.dataset.busy = String(b);
    if (b) setStatus("busy", "computing ...");
    else {
      root.dataset.rev = String(submittedRev);
      if (lastError) setStatus("error", lastError);
      else if (!block.buildable) setStatus("blocked", block.summary);
      else {
        // "ready" only when no limit failed and the variant carries the model; otherwise say what qualifies it
        const r = readyStatus(results.get("machine")?.checks ?? [], currentVariant());
        setStatus(r.state, r.text, r.title);
      }
      for (const w of idleWaiters.splice(0)) w();
    }
  };
  const submitIfNeeded = () => {
    const s = store.get();
    const input = liveInputOf(s, store.rev);
    const { rev: _r, ...rest } = input;
    const key = stableKey(rest);
    if (key === submittedKey) return;
    submittedKey = key;
    submittedRev = store.rev;
    results.markStale([...LIVE_KEYS]);
    lastError = "";
    root.dataset.error = "";
    live.submit(input);
  };
  live.onBusy(() => updateBusy());
  for (const k of LIVE_KEYS) {
    live.onStage(k, (payload) => results.set(k, payload as never));
  }
  live.onSettled((info) => {
    if (info.outcome === "complete" && !live.busy) {
      results.markFresh([...LIVE_KEYS]);
      if (!ready) {
        ready = true;
        root.dataset.ready = "true";
      }
    }
    updateBusy();
  });
  live.onError((e) => {
    lastError = e.stage ? `${e.stage}: ${e.message}` : e.message;
    root.dataset.error = lastError;
    setStatus("error", lastError);
  });
  lab.onBusy((b) => (root.dataset.labBusy = String(b)));

  // ---------------------------------------------------------------- table requests and auto-measure
  const installRequested = async (req: NonNullable<ReturnType<typeof applyControl>["tableRequest"]>) => {
    pendingTables++;
    updateBusy();
    try {
      const table = await live.defaultTable(req.regions, req.preset, req.delayModel);
      const s = store.get();
      // a later request wins: install only if the state still asks for this shape
      if (s.tableMeta.regions === req.regions && s.tableMeta.maskPreset === req.preset) {
        const next = installTable(s, table, { maskPreset: req.preset, gainPreset: "spm-default" });
        store.replace(next, "table-request");
      }
    } catch (e) {
      toast("error", `The table could not be built: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      pendingTables--;
      updateBusy();
    }
  };

  let measureTimer = 0;
  const labInput = (): LabInput => {
    const s = store.get();
    return { table: s.table, design: s.design, rig: s.rig };
  };
  const autoMeasure = () => {
    clearTimeout(measureTimer);
    measureTimer = window.setTimeout(() => {
      const input = labInput();
      lab.measure(input).promise.then(
        (m) => results.set("measured", tagMeasured(m, input)),
        (e: unknown) => {
          if (!(e instanceof CancelledError)) toast("error", `Measurement failed: ${e instanceof Error ? e.message : String(e)}`);
        },
      );
    }, 400);
  };

  // default trace for the trajectory motion (5.4 item 5), whatever dock tab has been opened
  const autoTrace = createAutoTrace({
    state: () => store.get(),
    machine: () => results.get("machine"),
    trace: () => results.get("trace"),
    run: (spec) => lab.trace(labInput(), spec).promise,
    onResult: (t) => results.set("trace", t),
    onError: (e) => {
      if (!(e instanceof CancelledError)) toast("error", `The default trace for the 3D view failed: ${e instanceof Error ? e.message : String(e)}`);
    },
  });
  results.on("machine", () => autoTrace.check());

  // ---------------------------------------------------------------- controls
  let pane: ControlPane | null = null;
  const onControl = (id: string, shown: number | string | boolean) => {
    const t0 = performance.now();
    let res: ReturnType<typeof applyControl>;
    try {
      res = applyControl(store.get(), id, shown);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
      pane?.refresh();
      return;
    }
    const revBefore = store.rev;
    store.replace(res.state, `control:${id}`);
    // only an event that changed the state starts a V2 measurement (a no-op mouseup must not restart it)
    if (store.rev !== revBefore) latency.mark(store.rev, id, t0);
    if (res.tableRequest) void installRequested(res.tableRequest);
  };
  pane = buildControlPane(paneBox, { store, defaults, onControl: (id, shown) => onControl(id, shown) });

  // ---------------------------------------------------------------- store subscription
  let saveTimer = 0;
  store.subscribe((s, change) => {
    submitIfNeeded();
    updateBusy();
    pane?.refresh();
    if (change.domains.has("view")) {
      applyView(s);
      if (change.paths.some((p) => p.startsWith("view.colourBy"))) updateColour();
      if (change.paths.some((p) => p.startsWith("view.anim"))) updateMotion();
      if (change.paths.some((p) => p.startsWith("view.selectedPart"))) {
        scene.setSelection(s.view.selectedPart);
        renderPartInfo(s.view.selectedPart);
      }
    }
    if (change.paths.some((p) => p.startsWith("table"))) renderNote();
    if (change.paths.some((p) => p.startsWith("design.variant"))) {
      renderVariant();
      renderErrorKpi();
    }
    if (change.paths.some((p) => p.startsWith("view.anim"))) autoTrace.check();
    if (s.view.autoMeasure && (change.domains.has("table") || change.domains.has("design") || change.domains.has("rig") || change.paths.includes("view.autoMeasure"))) autoMeasure();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(SESSION_KEY, exportSession(store.get()));
      } catch {
        // storage full or blocked: the session simply is not kept
      }
    }, 500);
  });

  // ---------------------------------------------------------------- header buttons
  kLimits.node.addEventListener("click", () => showPanel("physical"));
  btnReset.addEventListener("click", () => {
    const s = store.get();
    store.replace({ ...s, design: structuredClone(defaults.design), view: { ...s.view, lastFiniteBandwidthHz: s.view.lastFiniteBandwidthHz } }, "reset-design");
    toast("info", "Machine settings reset to the defaults.");
  });
  btnExport.addEventListener("click", () => download("stick-sim-session.json", exportSession(store.get()), "application/json"));
  btnImport.addEventListener("click", () => {
    void pickFile(".json,application/json").then(async (f) => {
      if (!f) return;
      const r = importSession(await f.text());
      if (!r.ok) {
        toast("error", `The session was not loaded: ${r.errors.slice(0, 3).join(" ")}`);
        return;
      }
      store.replace(r.state, "import-session");
      toast("info", `Session loaded from ${f.name}.`);
    });
  });

  // ---------------------------------------------------------------- dock
  const ctx: AppContext = { store, results, live, lab, scene, latency, backend, labInput, select, toast };
  const defs = Object.values(PANELS)
    .map((m) => m.panel)
    .filter((p): p is PanelDef => !!p && typeof p.id === "string")
    .sort((a, b) => a.order - b.order);
  const docked = new Map<string, { def: PanelDef; tab: HTMLButtonElement; host: HTMLElement; handle: PanelHandle | null; mounted: boolean }>();
  let active = "";
  const mount = (id: string) => {
    const d = docked.get(id);
    if (!d || d.mounted) return;
    d.mounted = true;
    try {
      d.handle = d.def.mount(d.host, ctx) ?? null;
    } catch (e) {
      d.host.append(el("p", { class: "sm-help", text: `This panel failed to open: ${e instanceof Error ? e.message : String(e)}` }));
    }
  };
  function showPanel(id: string): void {
    if (!docked.has(id)) return;
    if (active === id) return;
    const prev = docked.get(active);
    if (prev) {
      prev.host.hidden = true;
      prev.tab.setAttribute("aria-selected", "false");
      prev.tab.tabIndex = -1;
      prev.handle?.onHide?.();
    }
    active = id;
    const d = docked.get(id);
    if (!d) return;
    mount(id);
    d.host.hidden = false;
    d.tab.setAttribute("aria-selected", "true");
    d.tab.tabIndex = 0;
    d.handle?.onShow?.();
    if (store.get().view.activePanel !== id) store.set("view.activePanel", id, "dock");
  }
  for (const def of defs) {
    const tab = el("button", { type: "button", class: "sm-tab", role: "tab", testid: `tab-${def.id}`, id: `tab-${def.id}`, "aria-selected": "false", "aria-controls": `panel-${def.id}`, tabindex: -1, text: def.title });
    const host = el("div", { class: "sm-panel", role: "tabpanel", testid: `panel-${def.id}`, id: `panel-${def.id}`, "aria-labelledby": `tab-${def.id}`, hidden: true });
    tab.addEventListener("click", () => showPanel(def.id));
    tabs.append(tab);
    panelsBox.append(host);
    docked.set(def.id, { def, tab, host, handle: null, mounted: false });
  }
  tabs.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
    const order = defs.map((d) => d.id);
    const i = order.indexOf(active);
    const next = order[(i + (ev.key === "ArrowRight" ? 1 : order.length - 1)) % order.length];
    showPanel(next);
    docked.get(next)?.tab.focus();
  });
  // the spectra panel drives the latency meter: it is mounted at once, whatever tab is shown
  mount("spectra");
  const first = store.get().view.activePanel;
  showPanel(docked.has(first) ? first : (defs[0]?.id ?? ""));

  // dock resize: drag the grip
  grip.addEventListener("pointerdown", (ev) => {
    const startY = ev.clientY;
    const startH = dock.getBoundingClientRect().height;
    const total = root.getBoundingClientRect().height;
    grip.setPointerCapture(ev.pointerId);
    const move = (e: PointerEvent) => {
      const h = Math.max(120, Math.min(total - 220, startH - (e.clientY - startY)));
      root.style.setProperty("--sm-shell-dock", `${h}px`);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      scene.resize();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  grip.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
    const h = dock.getBoundingClientRect().height + (ev.key === "ArrowUp" ? 24 : -24);
    root.style.setProperty("--sm-shell-dock", `${Math.max(120, h)}px`);
    scene.resize();
    ev.preventDefault();
  });

  // ---------------------------------------------------------------- debug hook and start
  installDebugHook({
    backend,
    getState: () => store.get(),
    setControl: (id, shown) => {
      if (!CONTROL_IDS.includes(id)) throw new Error(`Unknown control "${id}".`);
      onControl(id, shown);
    },
    results: <K extends keyof ResultsMap>(key: K) => results.get(key),
    latency,
    scene: () => scene.probe(),
    idle: () => (isBusy() ? new Promise<void>((r) => idleWaiters.push(r)) : Promise.resolve()),
  });

  applyView(store.get());
  renderNote();
  if (restored.note) toast("warn", restored.note);
  // a restored session with another table shape: install the stored table as it is
  submitIfNeeded();
  updateBusy();
}
