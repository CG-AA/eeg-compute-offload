// DCM table panel (docs/plans/viewer.md 5.1 item 7, 4.12): the editor, presets, mask edit, files.
import "./table-panel.css";
import type { AppContext, PanelDef, PanelHandle } from "../../app/panelApi";
import { download } from "../../app/files";
import { el, formatNum, helpLine } from "../../kit/index";
import { installTable } from "../../state/defaults";
import { applyGainPreset, exportTable, importTable, plantedAvailable, setGain, toggleMask } from "../../state/tableOps";
import type { AppState, GainPreset } from "../../state/types";
import type { TableEdit, TableLimited } from "../../table/index";
import { createTableEditor } from "../../table/index";
import { clampGain, clampMessage, DEFAULT_GAIN_LIMITS, knobLimits } from "./limits";

function describe(s: AppState): string {
  const t = s.table;
  const n = t.regions.length;
  const M = t.L.length;
  const links = t.mask.forward.flat().filter(Boolean).length + t.mask.backward.flat().filter(Boolean).length;
  return `${n} regions (${t.regions.join(", ")}), ${M} channels, ${links} masked-in links, delay model "${t.delayModel}". Link pattern: ${s.tableMeta.maskPreset}; gains: ${s.tableMeta.gainPreset}; signal scale x ${formatNum(s.tableMeta.signalScale)}.`;
}

export function mountTable(host: HTMLElement, ctx: AppContext): PanelHandle {
  const { store, latency } = ctx;
  const message = el("p", { class: "sm-tp-message", testid: "table-message", role: "status", "aria-live": "polite" });
  const say = (kind: "ok" | "warn" | "error" | "", text: string) => {
    message.dataset.kind = kind;
    message.textContent = text;
  };

  const preset = (id: GainPreset, label: string, title: string) => el("button", { type: "button", class: "sm-btn", testid: `preset-${id}`, text: label, title });
  const bDefault = preset("spm-default", "All gains 0", "Every masked-in link at SPM's default strength (log-gain 0).");
  const bPlanted = preset("planted", "Planted effect", "All gains 0, then A{2} from region 4 to region 3 = 0.338, as in the paper.");
  const bRandom = preset("random", "Random gains", "All gains 0, then every masked-in link drawn at random (sd 0.25) from the seed.");
  const seed = el("input", { type: "number", class: "sm-tp-seed", testid: "table-seed", min: 0, step: 1, "aria-label": "Seed for random gains" });
  const btnMask = el("button", { type: "button", class: "sm-btn", testid: "btn-mask-edit", "aria-pressed": "false", text: "Edit links" });
  const btnExport = el("button", { type: "button", class: "sm-btn", testid: "btn-table-export", text: "Export table" });
  const fileImport = el("input", { type: "file", accept: ".json,application/json", testid: "file-table-import", class: "sm-tp-file-input" });
  const fileMat = el("input", { type: "file", accept: ".mat", testid: "file-spm-mat", class: "sm-tp-file-input" });
  const summary = el("p", { class: "sm-tp-summary" });
  const editorHost = el("div", { class: "sm-tp-editor" });

  host.append(
    el("div", { class: "sm-tp" }, [
      el("div", { class: "sm-tp-bar" }, [
        el("div", { class: "sm-tp-group", role: "group", "aria-label": "Gain presets" }, [bDefault, bPlanted, bRandom, el("label", { class: "sm-tp-seed-l" }, ["Seed ", seed])]),
        el("div", { class: "sm-tp-group" }, [btnMask, btnExport]),
        el("div", { class: "sm-tp-group" }, [
          el("label", { class: "sm-tp-file" }, [el("span", { text: "Import table (.json)" }), fileImport]),
          el("label", { class: "sm-tp-file" }, [el("span", { text: "Import SPM fit (.mat)" }), fileMat]),
        ]),
      ]),
      message,
      helpLine("logGain"),
      editorHost,
      summary,
      helpLine("leadField"),
    ]),
  );

  const editor = createTableEditor(editorHost);
  let maskEdit = false;

  // the editor's limits are the knobs' bounds as the backend states them (addendum G4)
  let limits: { min: number; max: number } = { ...DEFAULT_GAIN_LIMITS };
  const offLimits = ctx.results.on("spectra", (v) => {
    const l = knobLimits(v.knobs);
    if (!l || (l.min === limits.min && l.max === limits.max)) return;
    limits = l;
    editor.setLimits(l.min, l.max);
  });

  const apply = (next: AppState, source: string) => store.replace(next, source);

  // a typed value outside the knob bounds was limited: say so, with the value used (the editor tells after the edit)
  editor.onLimited((l: TableLimited) => {
    const used = clampGain(l.value, limits.min, limits.max);
    // only when the limited value was applied (an edit that failed has already said why)
    if (store.get().table.A[l.cls]?.[l.target]?.[l.source] !== used) return;
    const note = clampMessage(`A{${l.cls + 1}} from region ${l.source + 1} to region ${l.target + 1}`, l.typed, used, limits);
    if (note) say("warn", note);
  });

  editor.onEdit((e: TableEdit) => {
    const t0 = performance.now();
    const s = store.get();
    try {
      if (e.type === "gain") {
        const value = clampGain(e.value, limits.min, limits.max);
        const table = setGain(s.table, { cls: e.cls, target: e.target, source: e.source }, value);
        const revBefore = store.rev;
        apply({ ...s, table, tableMeta: { ...s.tableMeta, gainPreset: "custom" } }, "table-edit");
        // only an edit that changed the table starts a V2 measurement
        if (store.rev !== revBefore) latency.mark(store.rev, `cell-A${e.cls + 1}-${e.target + 1}-${e.source + 1}`, t0);
        if (value !== e.value) editor.setTable(store.get().table);
        say("", "");
      } else {
        const table = toggleMask(s.table, e.dir, e.target, e.source, e.on);
        apply({ ...s, table, tableMeta: { ...s.tableMeta, maskPreset: "custom" } }, "mask-edit");
        say("", "");
      }
    } catch (err) {
      say("error", err instanceof Error ? err.message : String(err));
      editor.setTable(store.get().table);
    }
  });

  const runPreset = (p: GainPreset) => {
    const s = store.get();
    if (p === "planted" && !plantedAvailable(s.table)) {
      say("error", "The planted effect needs region 4 linked to region 3 (A{2}); this table has no such link.");
      return;
    }
    const table = applyGainPreset(s.table, p, s.tableMeta.randomSeed);
    apply({ ...s, table, tableMeta: { ...s.tableMeta, gainPreset: p } }, `preset:${p}`);
    say("ok", p === "random" ? `Random gains from seed ${s.tableMeta.randomSeed}.` : p === "planted" ? "Planted effect: A{2} 4 to 3 = 0.338." : "All gains set to 0.");
  };
  bDefault.addEventListener("click", () => runPreset("spm-default"));
  bPlanted.addEventListener("click", () => runPreset("planted"));
  bRandom.addEventListener("click", () => runPreset("random"));
  seed.addEventListener("change", () => {
    const v = Math.round(Number(seed.value));
    if (!Number.isFinite(v) || v < 0) {
      seed.value = String(store.get().tableMeta.randomSeed);
      return;
    }
    store.set("tableMeta.randomSeed", v, "table-seed");
  });
  btnMask.addEventListener("click", () => {
    maskEdit = !maskEdit;
    editor.setMaskEdit(maskEdit);
    btnMask.setAttribute("aria-pressed", String(maskEdit));
    btnMask.textContent = maskEdit ? "Done editing links" : "Edit links";
  });
  btnExport.addEventListener("click", () => download("dcm-table.json", exportTable(store.get().table), "application/json"));

  fileImport.addEventListener("change", () => {
    const f = fileImport.files?.[0];
    fileImport.value = "";
    if (!f) return;
    void f.text().then((text) => {
      const r = importTable(text);
      if (!r.ok) {
        say("error", `${f.name} was not loaded. ${r.errors.slice(0, 4).join(" ")}${r.errors.length > 4 ? ` (${r.errors.length - 4} more)` : ""}`);
        return;
      }
      apply(installTable(store.get(), r.table, { maskPreset: "custom", gainPreset: "custom" }), "table-import");
      say("ok", `Table loaded from ${f.name}.`);
    });
  });
  fileMat.addEventListener("change", () => {
    const f = fileMat.files?.[0];
    fileMat.value = "";
    if (!f) return;
    say("", `Reading ${f.name} ...`);
    void f
      .arrayBuffer()
      .then((buf) => ctx.live.loadSpm(new Uint8Array(buf)))
      .then(
        (spm) => {
          apply(installTable(store.get(), spm.table, { maskPreset: "custom", gainPreset: "custom" }), "spm-import");
          say("ok", `SPM fit loaded from ${f.name}${spm.freeEnergy !== undefined ? ` (free energy ${formatNum(spm.freeEnergy)})` : ""}.`);
        },
        (e: unknown) => say("error", `${f.name} was not loaded: ${e instanceof Error ? e.message : String(e)}`),
      );
  });

  let tableRef: unknown = null;
  const sync = (s: AppState) => {
    if (s.table !== tableRef) {
      tableRef = s.table;
      editor.setTable(s.table);
      bPlanted.disabled = !plantedAvailable(s.table);
    }
    if (document.activeElement !== seed) seed.value = String(s.tableMeta.randomSeed);
    summary.textContent = describe(s);
  };
  const off = store.subscribe((s) => sync(s));
  sync(store.get());

  return {
    dispose() {
      off();
      offLimits();
      editor.dispose();
    },
  };
}

export const panel: PanelDef = { id: "table", title: "DCM table", order: 20, mount: mountTable };
