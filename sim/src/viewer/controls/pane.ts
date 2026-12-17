// Tweakpane adapter (docs/plans/viewer.md 3.2, 3.9 and 4.10): rows from the registry, test ids, help lines, log rows.
import { formatNum } from "../kit/format";
import type { Store } from "../state/store";
import type { AppState } from "../state/types";
import type { DefaultsView } from "../worker/protocol";
import { shownValue } from "./apply";
import type { ControlDef } from "./registry";
import { CONTROLS } from "./registry";
import type { TpBinding, TpFolder, TpListBinding, TpSliderBinding } from "./tp";
import { createPane } from "./tp";

export interface ControlPane {
  refresh(): void;
  setOptions(id: string, options: readonly (string | number)[]): void;
  setRange(id: string, min: number, max: number): void;
  dispose(): void;
}

const FOLDERS: { id: ControlDef["folder"]; title: string; expanded: boolean }[] = [
  { id: "view", title: "View", expanded: true },
  { id: "model", title: "Model", expanded: true },
  { id: "machine", title: "Machine", expanded: true },
  { id: "sticks", title: "Sticks", expanded: true },
  { id: "followers", title: "Followers", expanded: true },
  { id: "tolerance", title: "Tolerance", expanded: false },
  { id: "rig", title: "Rig", expanded: false },
];

function decimals(step: number): number {
  const s = String(step);
  const i = s.indexOf(".");
  return i < 0 ? 0 : s.length - i - 1;
}

interface Row {
  def: ControlDef;
  obj: { v: number | string | boolean };
  binding: TpBinding;
  log: boolean;
  lmin: number; // log rows: exponent range
  lmax: number;
  options: (string | number)[] | null;
}

function optionList(def: ControlDef, state: AppState, defaults: DefaultsView): (string | number)[] {
  if (def.options === "materials") return Object.keys(defaults.materials);
  if (def.options === "regions") return state.table.regions.map((_n, i) => i);
  return [...(def.options ?? [])];
}

function optionText(def: ControlDef, value: string | number, state: AppState): string {
  if (def.options === "regions") return `${Number(value) + 1}: ${state.table.regions[Number(value)] ?? ""}`;
  return String(value);
}

export function buildControlPane(
  container: HTMLElement,
  ctx: { store: Store; defaults: DefaultsView; onControl(id: string, shown: number | string | boolean, last: boolean): void },
): ControlPane {
  const pane = createPane(container);
  const folders = new Map<ControlDef["folder"], TpFolder>();
  for (const f of FOLDERS) folders.set(f.id, pane.addFolder({ title: f.title, expanded: f.expanded }));
  const rows = new Map<string, Row>();
  let suppress = false;

  const toBinding = (row: Row, shown: number | string | boolean): number | string | boolean => {
    if (!row.log) return shown;
    const v = Number(shown);
    if (!Number.isFinite(v)) return row.lmax;
    if (v <= 0) return row.lmin;
    return Math.min(row.lmax, Math.max(row.lmin, Math.log10(v)));
  };

  const fromBinding = (row: Row, value: unknown): number | string | boolean => {
    const def = row.def;
    if (def.kind === "toggle") return Boolean(value);
    if (def.kind === "select") return value as string | number;
    let v = Number(value);
    if (row.log) {
      if (def.zeroAtMin && v <= row.lmin + 1e-9) return 0;
      v = Number(Math.pow(10, v).toPrecision(10));
    } else if (def.kind === "int") v = Math.round(v);
    else if (def.step) v = Number(v.toFixed(decimals(def.step)));
    return v;
  };

  const patchSelect = (row: Row) => {
    const sel = row.binding.element.querySelector("select");
    if (!sel || !row.options) return;
    Array.from(sel.options).forEach((o, i) => (o.value = String(row.options?.[i] ?? o.value)));
    sel.setAttribute("data-testid", `ctl-${row.def.id}`);
  };

  const state0 = ctx.store.get();
  for (const def of CONTROLS) {
    const folder = folders.get(def.folder) as TpFolder;
    const shown = def.special === "followerIdeal" ? !Number.isFinite(state0.design.followerBandwidthHz) : shownValue(state0, def.id);
    const log = def.scale === "log";
    let lo = def.min ?? 0;
    let hi = def.max ?? 1;
    if (typeof shown === "number" && Number.isFinite(shown) && def.kind !== "select") {
      // widen the range to include a backend default that lies outside it
      if (def.min !== undefined && shown < def.min && !(def.zeroAtMin && shown === 0)) lo = shown;
      if (def.max !== undefined && shown > def.max) hi = shown;
    }
    const row: Row = { def, obj: { v: shown }, binding: null as unknown as TpBinding, log, lmin: log ? Math.log10(lo) : lo, lmax: log ? Math.log10(hi) : hi, options: null };
    const params: Record<string, unknown> = { label: def.label };
    if (def.kind === "select") {
      row.options = optionList(def, state0, ctx.defaults);
      params.options = row.options.map((v) => ({ text: optionText(def, v, state0), value: v }));
    } else if (def.kind === "slider" || def.kind === "int") {
      if (log) {
        params.min = row.lmin;
        params.max = row.lmax;
        params.format = (e: number) => (def.zeroAtMin && e <= row.lmin + 1e-9 ? "0 (off)" : formatNum(Math.pow(10, e), 4));
        row.obj.v = toBinding(row, def.id === "follower-bandwidth" && !Number.isFinite(Number(shown)) ? state0.view.lastFiniteBandwidthHz : shown);
      } else {
        if (def.min !== undefined) params.min = lo;
        if (def.max !== undefined) params.max = hi;
        if (def.kind === "int") params.step = 1;
        else if (def.step !== undefined) params.step = def.step;
      }
    }
    row.binding = folder.addBinding(row.obj, "v", params);
    const el = row.binding.element;
    el.setAttribute("data-testid", `ctl-${def.id}-row`);
    el.title = def.help;
    if (def.kind === "select") patchSelect(row);
    else if (def.kind === "toggle") el.querySelector("input")?.setAttribute("data-testid", `ctl-${def.id}`);
    else {
      el.querySelector("input.tp-txtv_i")?.setAttribute("data-testid", `ctl-${def.id}`);
      el.querySelector(".tp-sldv_t")?.setAttribute("data-testid", `ctl-${def.id}-slider`);
    }
    if (log) {
      // Tweakpane reads input.value in its own change handler; this capture listener runs first (4.10).
      el.addEventListener(
        "change",
        (ev) => {
          const input = ev.target;
          if (!(input instanceof HTMLInputElement) || !input.classList.contains("tp-txtv_i")) return;
          const v = Number(input.value.trim());
          input.value = Number.isFinite(v) && v > 0 ? String(Math.log10(v)) : String(row.lmin);
        },
        true,
      );
    }
    row.binding.on("change", (ev) => {
      if (suppress) return;
      ctx.onControl(def.id, fromBinding(row, ev.value), ev.last);
    });
    rows.set(def.id, row);
  }

  // Help lines go in after every row exists: Tweakpane places a new row by counting its container's children.
  for (const row of rows.values()) {
    const help = document.createElement("div");
    help.className = "sm-help sm-ctl-help";
    help.textContent = row.def.help;
    row.binding.element.after(help);
  }

  const setOptions = (id: string, options: readonly (string | number)[]) => {
    const row = rows.get(id);
    if (!row || row.def.kind !== "select") return;
    const state = ctx.store.get();
    row.options = [...options];
    suppress = true;
    try {
      (row.binding as TpListBinding).options = row.options.map((v) => ({ text: optionText(row.def, v, state), value: v }));
      patchSelect(row);
    } finally {
      suppress = false;
    }
  };

  let regionsKey = "";
  const refresh = () => {
    const state = ctx.store.get();
    const key = state.table.regions.join("\u0000");
    if (key !== regionsKey) {
      regionsKey = key;
      setOptions("anim-drive-region", state.table.regions.map((_n, i) => i));
    }
    suppress = true;
    try {
      for (const row of rows.values()) {
        const def = row.def;
        let shown = shownValue(state, def.id);
        if (def.id === "follower-bandwidth" && !Number.isFinite(Number(shown))) shown = state.view.lastFiniteBandwidthHz;
        const next = toBinding(row, shown);
        if (row.obj.v !== next) {
          row.obj.v = next;
          row.binding.refresh();
        }
      }
      const en = (id: string, on: boolean) => {
        const row = rows.get(id);
        if (row && row.binding.disabled === on) row.binding.disabled = !on;
      };
      en("rig-mar-order", state.rig.estimator === "mar");
      en("anim-freq", state.view.anim.source === "harmonic");
      en("anim-drive-region", state.view.anim.source === "harmonic");
      en("anim-mode", state.view.anim.source === "mode");
      en("follower-bandwidth", Number.isFinite(state.design.followerBandwidthHz));
    } finally {
      suppress = false;
    }
  };

  refresh();

  return {
    refresh,
    setOptions,
    setRange(id, min, max) {
      const row = rows.get(id);
      if (!row) return;
      row.lmin = row.log ? Math.log10(min) : min;
      row.lmax = row.log ? Math.log10(max) : max;
      const b = row.binding as TpSliderBinding;
      if ("min" in b) {
        b.min = row.lmin;
        b.max = row.lmax;
      }
    },
    dispose: () => pane.dispose(),
  };
}
