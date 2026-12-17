// DCM table editor (docs/plans/viewer.md 3.7 and 5.2 item 4): the four gain classes as target x source grids,
// cells outside the mask and on the diagonal disabled, colour by value, mask editing with checkbox grids.
import type { DcmTable } from "../../contracts";
import { clear, el } from "../kit/dom";
import { hexToRgb, textOn, theme } from "../theme/theme";

export type TableEdit =
  | { type: "gain"; cls: 0 | 1 | 2 | 3; target: number; source: number; value: number }
  | { type: "mask"; dir: "forward" | "backward"; target: number; source: number; on: boolean };
/** A typed gain outside the limits: what was typed and the value it was limited to (sent after its edit). */
export interface TableLimited { cls: 0 | 1 | 2 | 3; target: number; source: number; typed: number; value: number }
export interface TableEditor {
  setTable(table: DcmTable): void;
  setMaskEdit(on: boolean): void;
  setLimits(min: number, max: number): void; // default -3, 3
  setHighlight(cell: { cls: number; target: number; source: number } | null): void;
  onEdit(cb: (edit: TableEdit) => void): void;
  /** Called when a typed gain was outside the limits and was limited, so the page can say so. */
  onLimited(cb: (limited: TableLimited) => void): void;
  dispose(): void;
}

export const CLASS_TITLES = ["A{1} forward, sp to ss", "A{2} forward, sp to dp", "A{3} backward, dp to sp", "A{4} backward, dp to ii"] as const;
const CLASS_DIR: readonly ("forward" | "backward")[] = ["forward", "forward", "backward", "backward"];

/** Shown text of a gain: at most 4 decimals, no trailing zeros, no "-0". */
export function formatGain(v: number): string {
  if (!Number.isFinite(v)) return "";
  const r = Number(v.toFixed(4));
  return Object.is(r, -0) ? "0" : String(r);
}

/** A CSS gradient with hard steps, one per stop, to match the classed cell colours. */
function steppedGradient(stops: readonly string[]): string {
  const w = 100 / stops.length;
  return `linear-gradient(to right, ${stops.map((c, i) => `${c} ${(i * w).toFixed(2)}% ${((i + 1) * w).toFixed(2)}%`).join(", ")})`;
}

/** Clamps `v` to [min, max]. */
export function clampGain(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Cell background on the diverging ramp, symmetric around 0 with half-width max(|min|, |max|), snapped to the
 * nearest of the ramp's stops (a classed scale): every stop has been checked to carry ink or white text at 4.5:1,
 * which blends between two stops do not always do.
 */
export function cellColour(v: number, min: number, max: number): { bg: string; fg: string } {
  const lim = Math.max(Math.abs(min), Math.abs(max)) || 1;
  const t = (clampGain(v, -lim, lim) + lim) / (2 * lim);
  const stops = theme.rampDiverging;
  const bg = stops[Math.round(t * (stops.length - 1))];
  return { bg, fg: textOn(hexToRgb(bg)) };
}

/** Whether a cell is an editable knob: off the diagonal and switched on in the class's mask. */
export function cellEnabled(table: DcmTable, cls: number, target: number, source: number): boolean {
  if (target === source) return false;
  const m = CLASS_DIR[cls] === "forward" ? table.mask.forward : table.mask.backward;
  return Boolean(m[target]?.[source]);
}

interface GainCell {
  cls: 0 | 1 | 2 | 3;
  t: number;
  s: number;
  td: HTMLTableCellElement;
  input: HTMLInputElement;
}
interface MaskCell {
  dir: "forward" | "backward";
  t: number;
  s: number;
  input: HTMLInputElement;
}

export function createTableEditor(container: HTMLElement): TableEditor {
  const maskWrap = el("div", { class: "sm-te-masks" });
  const gainWrap = el("div", { class: "sm-te-gains" });
  const keyMin = el("span", { class: "sm-te-key-end" });
  const keyMax = el("span", { class: "sm-te-key-end" });
  const key = el("div", { class: "sm-te-key" }, [
    el("span", { text: "Cell colour = log-gain:" }),
    keyMin,
    el("span", { class: "sm-te-key-bar", style: `background:${steppedGradient(theme.rampDiverging)}`, "aria-hidden": "true" }),
    keyMax,
    el("span", { class: "sm-te-key-note", text: "red weaker than default, grey default, blue stronger; a dash marks a cell with no link" }),
  ]);
  const root = el("div", { class: "sm-te", testid: "table-editor" }, [maskWrap, key, gainWrap]);
  maskWrap.hidden = true;
  container.append(root);

  let table: DcmTable | null = null;
  let signature = "";
  let min = -3;
  let max = 3;
  let gainCells: GainCell[] = [];
  let maskCells: MaskCell[] = [];
  let highlight: { cls: number; target: number; source: number } | null = null;
  const cbs: ((e: TableEdit) => void)[] = [];
  const emit = (e: TableEdit) => {
    for (const cb of cbs) cb(e);
  };
  const limitedCbs: ((e: TableLimited) => void)[] = [];

  function header(regions: readonly string[], corner: string): HTMLTableSectionElement {
    return el("thead", {}, [
      el("tr", {}, [
        el("th", { class: "sm-te-corner", scope: "col", text: corner }),
        ...regions.map((name, s) => el("th", { scope: "col", title: name }, [el("span", { class: "sm-te-num", text: String(s + 1) }), el("span", { class: "sm-te-name", text: name })])),
      ]),
    ]);
  }

  function rowHead(name: string, t: number): HTMLTableCellElement {
    return el("th", { scope: "row", title: name }, [el("span", { class: "sm-te-num", text: String(t + 1) }), el("span", { class: "sm-te-name", text: name })]);
  }

  function grid(title: string, regions: readonly string[], body: HTMLTableSectionElement, extraClass: string): HTMLElement {
    const tbl = el("table", { class: "sm-te-table" }, [el("caption", { class: "sm-te-caption", text: title }), header(regions, "to \\ from"), body]);
    return el("section", { class: `sm-te-grid ${extraClass}` }, [el("div", { class: "sm-te-scroll" }, [tbl])]);
  }

  function build(t: DcmTable): void {
    clear(maskWrap);
    clear(gainWrap);
    gainCells = [];
    maskCells = [];
    const regions = t.regions;
    const n = regions.length;

    for (const dir of ["forward", "backward"] as const) {
      const tbody = el("tbody");
      for (let tt = 0; tt < n; tt++) {
        const tr = el("tr", {}, [rowHead(regions[tt], tt)]);
        for (let s = 0; s < n; s++) {
          const input = el("input", {
            type: "checkbox",
            testid: `mask-${dir === "forward" ? "fwd" : "bwd"}-${tt + 1}-${s + 1}`,
            "aria-label": `${dir} link from ${s + 1} to ${tt + 1}`,
            disabled: tt === s,
          });
          if (tt !== s) {
            const cell: MaskCell = { dir, t: tt, s, input };
            input.addEventListener("change", () => emit({ type: "mask", dir: cell.dir, target: cell.t, source: cell.s, on: input.checked }));
            maskCells.push(cell);
          }
          tr.append(el("td", { class: tt === s ? "sm-te-diag" : "" }, [input]));
        }
        tbody.append(tr);
      }
      maskWrap.append(grid(dir === "forward" ? "Forward links" : "Backward links", regions, tbody, "sm-te-mask"));
    }

    for (const cls of [0, 1, 2, 3] as const) {
      const tbody = el("tbody");
      for (let tt = 0; tt < n; tt++) {
        const tr = el("tr", {}, [rowHead(regions[tt], tt)]);
        for (let s = 0; s < n; s++) {
          const input = el("input", {
            type: "number",
            step: "0.01",
            inputmode: "decimal",
            testid: `cell-A${cls + 1}-${tt + 1}-${s + 1}`,
            "aria-label": `A{${cls + 1}} log-gain from region ${s + 1} to region ${tt + 1}`,
          });
          const td = el("td", {}, [input]);
          const cell: GainCell = { cls, t: tt, s, td, input };
          input.addEventListener("change", () => commit(cell));
          gainCells.push(cell);
          tr.append(td);
        }
        tbody.append(tr);
      }
      gainWrap.append(grid(CLASS_TITLES[cls], regions, tbody, "sm-te-gain"));
    }
  }

  function commit(cell: GainCell): void {
    if (!table) return;
    const current = table.A[cell.cls][cell.t][cell.s];
    const raw = cell.input.value.trim();
    const v = Number(raw);
    if (raw === "" || !Number.isFinite(v)) {
      cell.input.value = formatGain(current);
      return;
    }
    const c = clampGain(v, min, max);
    if (c !== v) cell.input.value = formatGain(c);
    paint(cell, c);
    emit({ type: "gain", cls: cell.cls, target: cell.t, source: cell.s, value: c });
    if (c !== v) for (const cb of limitedCbs) cb({ cls: cell.cls, target: cell.t, source: cell.s, typed: v, value: c });
  }

  function paint(cell: GainCell, v: number): void {
    const enabled = table !== null && cellEnabled(table, cell.cls, cell.t, cell.s);
    if (!enabled) {
      cell.td.style.background = "";
      cell.input.style.color = "";
      return;
    }
    const { bg, fg } = cellColour(v, min, max);
    cell.td.style.background = bg;
    cell.input.style.color = fg;
  }

  function update(): void {
    const lim = Math.max(Math.abs(min), Math.abs(max));
    keyMin.textContent = formatGain(-lim);
    keyMax.textContent = `+${formatGain(lim)}`;
    if (!table) return;
    const t = table;
    for (const cell of gainCells) {
      const enabled = cellEnabled(t, cell.cls, cell.t, cell.s);
      const v = t.A[cell.cls][cell.t]?.[cell.s] ?? NaN;
      cell.input.disabled = !enabled;
      cell.input.min = String(min);
      cell.input.max = String(max);
      cell.td.classList.toggle("sm-te-off", !enabled);
      cell.td.classList.toggle("sm-te-diag", cell.t === cell.s);
      if (!enabled) {
        cell.input.value = "";
        cell.input.placeholder = "–";
        cell.input.title = cell.t === cell.s ? "Self links are not table entries" : "No link here in the current link pattern";
      } else {
        cell.input.placeholder = "";
        cell.input.title = "";
        // Do not overwrite a cell the user is typing in.
        if (document.activeElement !== cell.input) cell.input.value = formatGain(v);
      }
      paint(cell, v);
      cell.td.classList.toggle("sm-te-hl", highlight !== null && highlight.cls === cell.cls && highlight.target === cell.t && highlight.source === cell.s);
    }
    for (const m of maskCells) {
      const mask = m.dir === "forward" ? t.mask.forward : t.mask.backward;
      m.input.checked = Boolean(mask[m.t]?.[m.s]);
    }
  }

  update();

  return {
    setTable(next) {
      const sig = JSON.stringify(next.regions);
      table = next;
      if (sig !== signature) {
        signature = sig;
        build(next);
      }
      update();
    },
    setMaskEdit(on) {
      maskWrap.hidden = !on;
      root.dataset.maskEdit = on ? "true" : "false";
    },
    setLimits(lo, hi) {
      if (Number.isFinite(lo) && Number.isFinite(hi) && lo < hi) {
        min = lo;
        max = hi;
      }
      update();
    },
    setHighlight(cell) {
      highlight = cell;
      for (const c of gainCells) c.td.classList.toggle("sm-te-hl", cell !== null && cell.cls === c.cls && cell.target === c.t && cell.source === c.s);
    },
    onEdit(cb) {
      cbs.push(cb);
    },
    onLimited(cb) {
      limitedCbs.push(cb);
    },
    dispose() {
      cbs.length = 0;
      limitedCbs.length = 0;
      root.remove();
    },
  };
}
