// Report builder for the scenarios. See docs/plans/experiment.md, section 3.3, and addendum F9.
import type { Metric, Report, Scenario } from "../../contracts";

/** The standing note (grand plan section 2), verbatim from the top of the experiment plan. notes[0] of every report. */
export const DISCLAIMER =
  "Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.";

/** notes[1] of every smoke report. */
export const SMOKE_NOTE = "Smoke run at reduced size: not judged.";

/**
 * A series as scenarios emit it. Addendum F9: every series fills `plot`, `xLabel`, `yLabel` and `yScale`,
 * so they are required here (the contract's `Report.series` keeps them optional).
 */
export interface SeriesEx {
  id: string;
  label: string;
  x: number[];
  y: number[];
  /** Series with the same `plot` id are drawn in one chart. */
  plot: string;
  xLabel: string;
  yLabel: string;
  yScale: "linear" | "log";
}

type Threshold = { op: "<=" | ">="; value: number };

function fail(fn: string, msg: string): never {
  throw new Error(`experiment.ReportBuilder.${fn}: ${msg}`);
}

/** Collects metrics, series and notes of one scenario run and builds its `Report`. */
export class ReportBuilder {
  private readonly scenario: Scenario;
  private readonly smoke: boolean;
  private readonly metrics: Metric[] = [];
  private readonly metricIds = new Set<string>();
  private readonly seriesList: SeriesEx[] = [];
  private readonly seriesIds = new Set<string>();
  private readonly notes: string[] = [];

  constructor(scenario: Scenario, opts?: { smoke?: boolean }) {
    if (!scenario || typeof scenario.id !== "string" || typeof scenario.title !== "string") fail("constructor", "a scenario with id and title is needed");
    this.scenario = scenario;
    this.smoke = opts?.smoke === true;
  }

  get isSmoke(): boolean {
    return this.smoke;
  }

  /**
   * Adds a metric. A threshold makes it judged: pass = value <= threshold.value (or >=).
   * In smoke mode the threshold is not stored and the metric is report-only.
   * Throws on a non-finite value (leave the metric out and add a note instead) and on a duplicate id.
   */
  metric(id: string, label: string, value: number, unit: string, threshold?: Threshold): this {
    if (typeof id !== "string" || id.length === 0) fail("metric", "id must be a non-empty string");
    if (this.metricIds.has(id)) fail("metric", `duplicate metric id '${id}'`);
    if (typeof value !== "number" || !Number.isFinite(value)) fail("metric", `metric '${id}' has a non-finite value (${value})`);
    if (threshold !== undefined) {
      if (threshold.op !== "<=" && threshold.op !== ">=") fail("metric", `metric '${id}' has an unknown threshold operator '${String(threshold.op)}'`);
      if (!Number.isFinite(threshold.value)) fail("metric", `metric '${id}' has a non-finite threshold`);
    }
    this.metricIds.add(id);
    if (threshold === undefined || this.smoke) {
      this.metrics.push({ id, label, value, unit });
    } else {
      const pass = threshold.op === "<=" ? value <= threshold.value : value >= threshold.value;
      this.metrics.push({ id, label, value, unit, threshold: { op: threshold.op, value: threshold.value }, pass });
    }
    return this;
  }

  /** Adds a series; `x` and `y` are copied into plain arrays and must have the same length. */
  series(s: SeriesEx): this {
    if (!s || typeof s.id !== "string" || s.id.length === 0) fail("series", "id must be a non-empty string");
    if (this.seriesIds.has(s.id)) fail("series", `duplicate series id '${s.id}'`);
    if (s.x.length !== s.y.length) fail("series", `series '${s.id}' has x of length ${s.x.length} and y of length ${s.y.length}`);
    for (const k of ["plot", "xLabel", "yLabel"] as const)
      if (typeof s[k] !== "string" || s[k].length === 0) fail("series", `series '${s.id}' needs a non-empty ${k} (addendum F9)`);
    if (s.yScale !== "linear" && s.yScale !== "log") fail("series", `series '${s.id}' needs yScale "linear" or "log"`);
    this.seriesIds.add(s.id);
    this.seriesList.push({
      id: s.id,
      label: s.label,
      x: Array.from(s.x, Number),
      y: Array.from(s.y, Number),
      plot: s.plot,
      xLabel: s.xLabel,
      yLabel: s.yLabel,
      yScale: s.yScale,
    });
    return this;
  }

  note(text: string): this {
    this.notes.push(String(text));
    return this;
  }

  /**
   * The report. notes[0] is DISCLAIMER; in smoke mode notes[1] is SMOKE_NOTE. pass is null when no metric
   * is judged (always in smoke mode), else the AND of all judged metrics.
   */
  build(seconds: number): Report {
    if (!(Number.isFinite(seconds) && seconds >= 0)) fail("build", `seconds must be finite and >= 0, got ${seconds}`);
    const metrics = this.metrics.map((m) => ({ ...m, ...(m.threshold ? { threshold: { ...m.threshold } } : {}) }));
    const judged = metrics.filter((m) => m.threshold !== undefined);
    const pass = judged.length === 0 ? null : judged.every((m) => m.pass === true);
    const notes = [DISCLAIMER, ...(this.smoke ? [SMOKE_NOTE] : []), ...this.notes];
    const series = this.seriesList.map((s) => ({ ...s, x: s.x.slice(), y: s.y.slice() }));
    return { scenario: this.scenario.id, title: this.scenario.title, pass, metrics, series, notes, seconds };
  }
}
