// Pure logic of the Compute tests panel (docs/plans/viewer.md 4.14, 5.3 item 6; addendum G1, F9).
// No DOM: tested in Node.
import type { DcmTable, Metric, Report, Scenario } from "../../../contracts";
import { SERIES_HINTS } from "../../real/hints";
import type { SeriesHint } from "../../real/hints";
import { applyGainPreset } from "../../state/tableOps";
import type { SeriesRole } from "../../theme/theme";
import type { FitView } from "../../worker/protocol";

export type ScenarioStatus = "idle" | "queued" | "running" | "pass" | "fail" | "report" | "cancelled" | "error";
export type FitStatus = "idle" | "running" | "done" | "cancelled" | "error";

export interface Verdict {
  status: "pass" | "fail" | "report";
  text: "PASS" | "FAIL" | "REPORT ONLY";
}

/** pass true "PASS", false "FAIL", null "REPORT ONLY" (4.14). */
export function verdictOf(pass: boolean | null): Verdict {
  if (pass === true) return { status: "pass", text: "PASS" };
  if (pass === false) return { status: "fail", text: "FAIL" };
  return { status: "report", text: "REPORT ONLY" };
}

/** "<= 0.01", or "" for a report-only metric. */
export function thresholdText(m: Metric): string {
  return m.threshold ? `${m.threshold.op} ${String(m.threshold.value)}` : "";
}

/** Verdict of one metric: judged metrics pass or fail, the rest are "reported". */
export function metricVerdict(m: Metric): "pass" | "fail" | "reported" {
  if (!m.threshold) return "reported";
  if (m.pass !== undefined) return m.pass ? "pass" : "fail";
  const ok = m.threshold.op === "<=" ? m.value <= m.threshold.value : m.value >= m.threshold.value;
  return ok ? "pass" : "fail";
}

/** The ids of the scenarios "Run all" starts: every scenario, minus the `minutes` ones unless asked for. */
export function runAllIds(scenarios: readonly Scenario[], includeLong: boolean): string[] {
  return scenarios.filter((s) => includeLong || s.cost !== "minutes").map((s) => s.id);
}

// ------------------------------------------------------------------------------------------------ plot groups

export interface LineGroupSeries {
  id: string;
  label: string;
  role: SeriesRole;
  y: number[];
}

interface GroupBase {
  key: string;
  title: string;
  xLabel: string;
  yLabel: string;
  xScale: "linear" | "log";
  yScale: "linear" | "log";
}
export interface LineGroup extends GroupBase {
  kind: "line";
  x: number[];
  series: LineGroupSeries[];
}
export interface GainsGroup extends GroupBase {
  kind: "gains";
  labels: string[];
  truth: number[];
  truthLabel: string;
  recovered: { id: string; label: string; y: number[] }[];
  sd?: number[];
}
export type PlotGroup = LineGroup | GainsGroup;

type RawSeries = Report["series"][number];

const AUX: readonly SeriesRole[] = ["aux1", "aux2", "aux3", "aux4"];

/** Group of a series without `plot` and without a hint: the id up to its last ".", ":" or "/" (4.14). */
export function fallbackGroup(id: string): string {
  const i = Math.max(id.lastIndexOf("."), id.lastIndexOf(":"), id.lastIndexOf("/"));
  return i > 0 ? id.slice(0, i) : id;
}

/** "Frequency (Hz, model time)" when x is ascending, has at least 10 points and lies within 1 to 100; else "x". */
export function fallbackXLabel(x: readonly number[]): string {
  if (x.length < 10) return "x";
  for (let i = 0; i < x.length; i++) {
    if (!(x[i] >= 1 && x[i] <= 100)) return "x";
    if (i > 0 && !(x[i] > x[i - 1])) return "x";
  }
  return "Frequency (Hz, model time)";
}

export function hintFor(id: string, hints: readonly SeriesHint[] = SERIES_HINTS): SeriesHint | undefined {
  return hints.find((h) => h.match.test(id));
}

const TRUE_RE = /(^|[.:/_-])true([.:/_-]|$)/i;
const RECOVERED_RE = /recovered/i;

/**
 * Joins the x of several series: the sorted union of their x values, each y placed at its own x and NaN (a gap)
 * elsewhere. When all series share one ascending x, that x and the y arrays are used as they are.
 */
export function mergeX(series: readonly { x: readonly number[]; y: readonly number[] }[]): { x: number[]; ys: number[][] } {
  if (series.length === 0) return { x: [], ys: [] };
  const first = series[0].x;
  const ascending = first.every((v, i) => i === 0 || v > first[i - 1]);
  const same = series.every((s) => s.x.length === first.length && s.x.every((v, i) => v === first[i]));
  if (ascending && same) return { x: [...first], ys: series.map((s) => Array.from({ length: first.length }, (_v, i) => (i < s.y.length ? s.y[i] : NaN))) };
  const xs = [...new Set(series.flatMap((s) => s.x.filter((v) => Number.isFinite(v))))].sort((a, b) => a - b);
  const pos = new Map(xs.map((v, i) => [v, i]));
  const ys = series.map((s) => {
    const y = new Array<number>(xs.length).fill(NaN);
    s.x.forEach((v, i) => {
      const k = pos.get(v);
      if (k !== undefined && i < s.y.length) y[k] = s.y[i];
    });
    return y;
  });
  return { x: xs, ys };
}

/** Knob names from a note such as "Knobs in order: A1[4<-1], A1[4<-2], ...", else null. */
export function knobLabelsFromNotes(notes: readonly string[]): string[] | null {
  for (const n of notes) {
    const m = /^Knobs in order:\s*(.+?)\.?\s*$/.exec(n);
    if (m) return m[1].split(/,\s*/).filter((s) => s.length > 0);
  }
  return null;
}

/**
 * Turns a report's series into plot groups (4.14). Group, labels and scales come from the series' own fields
 * (addendum F9) where present, then from the first matching hint, then from the fallback rules. A group whose
 * hint says "gains", or whose ids say "true" and "recovered", is a gains plot (one truth, one or more recovered).
 */
export function groupReport(report: Report, hints: readonly SeriesHint[] = SERIES_HINTS): PlotGroup[] {
  interface Member { s: RawSeries; hint?: SeriesHint }
  const order: string[] = [];
  const members = new Map<string, Member[]>();
  for (const s of report.series) {
    if (!s.x.length) continue;
    const hint = hintFor(s.id, hints);
    const key = s.plot ?? hint?.group ?? fallbackGroup(s.id);
    if (!members.has(key)) {
      members.set(key, []);
      order.push(key);
    }
    members.get(key)?.push({ s, hint });
  }
  const knobLabels = knobLabelsFromNotes(report.notes);
  const out: PlotGroup[] = [];
  for (const key of order) {
    const ms = members.get(key) ?? [];
    const first = ms[0];
    const xLabel = first.s.xLabel ?? first.hint?.xLabel ?? fallbackXLabel(first.s.x);
    const yLabel = first.s.yLabel ?? first.hint?.yLabel ?? first.s.label;
    const yScale = first.s.yScale ?? first.hint?.yScale ?? "linear";
    const xScale = ms.every((m) => m.s.x.every((v) => v > 0)) ? (first.hint?.xScale ?? "linear") : "linear";
    const title = ms.length === 1 && first.s.label ? first.s.label.charAt(0).toUpperCase() + first.s.label.slice(1) : titleOf(key);
    const base = { key, title, xLabel, yLabel, xScale, yScale } as const;

    const truth = ms.find((m) => m.hint?.role === "truth" || TRUE_RE.test(m.s.id));
    const rec = ms.filter((m) => m !== truth && (m.hint?.role === "recovered" || RECOVERED_RE.test(m.s.id)));
    const gainsWanted = ms.some((m) => m.hint?.plot === "gains") || (truth !== undefined && rec.length > 0);
    if (gainsWanted && truth && rec.length > 0 && rec.every((r) => r.s.y.length === truth.s.y.length)) {
      const K = truth.s.y.length;
      const sdSeries = report.series.filter((s) => (s.plot ?? hintFor(s.id, hints)?.group) === `${key}-sd` && s.y.length === K);
      const labels = knobLabels && knobLabels.length === K ? knobLabels : Array.from({ length: K }, (_v, i) => String(truth.s.x[i] ?? i + 1));
      out.push({
        ...base,
        kind: "gains",
        labels,
        truth: [...truth.s.y],
        truthLabel: truth.s.label,
        recovered: rec.map((r) => ({ id: r.s.id, label: r.s.label, y: [...r.s.y] })),
        ...(sdSeries.length === 1 ? { sd: [...sdSeries[0].y] } : {}),
      });
      continue;
    }

    // line group: hint roles first, the rest take aux1 to aux4 in fixed order, never cycled; a 5th gets the grey
    const used = new Set(ms.map((m) => m.hint?.role).filter((r): r is SeriesRole => r !== undefined));
    const free = AUX.filter((r) => !used.has(r));
    let next = 0;
    const merged = mergeX(ms.map((m) => ({ x: m.s.x, y: m.s.y })));
    out.push({
      ...base,
      kind: "line",
      x: merged.x,
      series: ms.map((m, i) => ({
        id: m.s.id,
        label: m.s.label,
        role: m.hint?.role ?? free[next++] ?? "start",
        y: merged.ys[i],
      })),
    });
  }
  return out;
}

/** "e2.gains-sd" -> "e2 gains sd": a readable fallback title for a group key. */
export function titleOf(key: string): string {
  return key.replace(/[._:/-]+/g, " ").trim();
}

// ------------------------------------------------------------------------------------------------ fit helpers

/** true when the table's gains are the prior (all masked-in gains 0): the rig calibration point is the truth (G1). */
export function gainsAreDefault(table: DcmTable): boolean {
  return JSON.stringify(applyGainPreset(table, "spm-default").A) === JSON.stringify(table.A);
}

/** Predicted relative error of the noise rig's Welch estimate (shared with the engine's fit noise level). */
export { welchPredictedError } from "../../worker/fitNoise";

/**
 * What the panel says about a finished fit. A knob that ended at its min or max was stopped by the bound, not by
 * the data: the optimiser may report convergence (its cost stopped falling), but the fit has not found an answer
 * there, so the panel does not say "Converged: yes" and shows a warning beside the result.
 */
export function fitOutcome(v: Pick<FitView, "converged" | "atBound" | "iterations">): { converged: string; ok: boolean; warning: string | null } {
  const n = v.atBound.length;
  if (n > 0) {
    const which = v.atBound.join(", ");
    return {
      converged: `no: ${n} ${n === 1 ? "knob" : "knobs"} at a bound`,
      ok: false,
      warning: `${n === 1 ? "Knob" : "Knobs"} ${which} ended at the edge of the allowed range: the bound stopped the fit there, not the data. Treat the recovered gains as not recovered.`,
    };
  }
  if (!v.converged) return { converged: `no (stopped after ${v.iterations} iterations)`, ok: false, warning: "The fit stopped before it converged. Treat the recovered gains with care." };
  return { converged: "yes", ok: true, warning: null };
}
