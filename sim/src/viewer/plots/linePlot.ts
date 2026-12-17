// Line plot on uPlot (docs/plans/viewer.md 3.7): axis labels with units, legend with toggling, cursor read-out,
// optional cursor sync, log or linear axes, resize, and the data attributes the tests read.
import uPlot from "uplot";
import { el, watchSize } from "../kit/dom";
import { formatNum } from "../kit/format";
import { chrome, theme } from "../theme/theme";
import type { SeriesRole } from "../theme/theme";
import { linearRange, logRange, plotAttributes, prepareData, tickLabel } from "./data";

export interface PlotSeries {
  id: string;
  label: string;
  role: SeriesRole;
  y: ArrayLike<number>;
}
export interface LinePlotSpec {
  testid: string;
  title?: string;
  xLabel: string;
  yLabel: string;
  xScale?: "linear" | "log";
  yScale?: "linear" | "log";
  yRange?: [number, number];
  height?: number;
  syncKey?: string;
}
export interface LinePlot {
  readonly el: HTMLElement;
  setData(x: ArrayLike<number>, series: PlotSeries[]): void;
  setSpec(patch: Partial<LinePlotSpec>): void;
  onDraw(cb: () => void): void; // after uPlot has drawn the data to its canvas
  resize(): void;
  dispose(): void;
}

const LOG = 3 as uPlot.Scale.Distr;
const LIN = 1 as uPlot.Scale.Distr;

/** Axis styling shared by the line and gain plots. */
export function axisStyle(label: string): uPlot.Axis {
  return {
    label,
    stroke: theme.axis,
    font: chrome.fontUi,
    labelFont: chrome.fontAxisLabel,
    grid: { stroke: chrome.gridLine, width: 1 },
    ticks: { stroke: theme.grid, width: 1, size: 4 },
  };
}

/** "Frequency (Hz, model time)" -> "Frequency": the legend's name for the cursor's x value. */
export function shortLabel(label: string): string {
  const i = label.indexOf(" (");
  return i > 0 ? label.slice(0, i) : label;
}

/** n + 1 evenly spaced ticks from lo to hi (fixed ranges such as phase, -180 to 180). */
export function evenSplits(lo: number, hi: number, n: number): number[] {
  return Array.from({ length: n + 1 }, (_v, i) => lo + ((hi - lo) * i) / n);
}

export function plotWidth(host: HTMLElement): number {
  const w = host.clientWidth;
  return w > 0 ? w : 600;
}

export function createLinePlot(container: HTMLElement, initial: LinePlotSpec): LinePlot {
  let spec: LinePlotSpec = { ...initial };
  const title = el("h4", { class: "sm-plot-title" });
  // The y label sits above the plot in HTML: the plan's labels are long, and rotated canvas text clips them.
  const yLabel = el("p", { class: "sm-plot-ylabel" });
  const host = el("div", { class: "sm-plot-host" });
  const root = el("figure", { class: "sm-plot sm-plot-lines", testid: spec.testid, "data-rev": "0", "data-hash": "", "data-series": "", "data-points": "0" }, [title, yLabel, host]);
  container.append(root);

  let u: uPlot | null = null;
  let layoutKey = "";
  let rev = 0;
  let x: ArrayLike<number> = [];
  let series: PlotSeries[] = [];
  const drawCbs: (() => void)[] = [];

  function applyTitle(): void {
    title.textContent = spec.title ?? "";
    title.hidden = !spec.title;
    yLabel.textContent = spec.yLabel;
    root.setAttribute("aria-label", spec.title ?? spec.yLabel);
  }

  function data(): uPlot.AlignedData {
    const p = prepareData(
      x,
      series.map((s) => s.y),
      spec.xScale === "log",
      spec.yScale === "log",
    );
    return [p.x, ...p.ys] as unknown as uPlot.AlignedData;
  }

  function build(): void {
    u?.destroy();
    const yLog = spec.yScale === "log";
    const fixed = spec.yRange;
    const opts: uPlot.Options = {
      width: plotWidth(host),
      height: spec.height ?? 220,
      scales: {
        x: { time: false, distr: spec.xScale === "log" ? LOG : LIN, log: 10 },
        y: {
          distr: yLog ? LOG : LIN,
          log: 10,
          range: fixed ? () => [fixed[0], fixed[1]] : yLog ? (_u, min, max) => logRange(min, max) : (_u, min, max) => linearRange(min, max),
        },
      },
      series: [
        { label: shortLabel(spec.xLabel), value: (_u, v) => (v === null || v === undefined ? "–" : formatNum(v)) },
        ...series.map((s): uPlot.Series => {
          const st = theme.series[s.role];
          return {
            label: s.label,
            stroke: st.stroke,
            width: st.width,
            dash: st.dash,
            spanGaps: false,
            points: { show: st.points ?? false, size: 6, fill: st.stroke, stroke: st.stroke },
            value: (_u, v) => (v === null || v === undefined ? "–" : formatNum(v)),
          };
        }),
      ],
      axes: [
        // compact x axis: tick labels directly under the ticks, the axis label right under them
        { ...axisStyle(spec.xLabel), size: 26, labelSize: 18, labelGap: 0, values: (_u, splits) => splits.map((v) => (v === null ? "" : tickLabel(v))) },
        {
          ...axisStyle(""),
          labelSize: 0,
          size: 56,
          splits: fixed ? () => evenSplits(fixed[0], fixed[1], 4) : undefined,
          values: (_u, splits) => splits.map((v) => (v === null ? "" : tickLabel(v))),
        },
      ],
      cursor: spec.syncKey ? { sync: { key: spec.syncKey } } : {},
      legend: { live: true },
      hooks: { draw: [() => drawCbs.forEach((cb) => cb())] },
    };
    u = new uPlot(opts, data(), host);
    layoutKey = key();
  }

  function key(): string {
    return series.map((s) => `${s.id}:${s.role}:${s.label}`).join("|");
  }

  function setAttributes(): void {
    const a = plotAttributes(x, series);
    root.dataset.rev = String(rev);
    root.dataset.hash = a.hash;
    root.dataset.series = a.series;
    root.dataset.points = a.points;
  }

  const stopWatch = watchSize(host, () => resize());

  function resize(): void {
    const w = host.clientWidth;
    if (u && w > 0 && w !== u.width) u.setSize({ width: w, height: spec.height ?? 220 });
  }

  applyTitle();
  build();

  return {
    el: root,
    setData(nx, ns) {
      x = nx;
      series = ns.slice();
      rev++;
      setAttributes();
      if (!u || key() !== layoutKey) build();
      else u.setData(data());
    },
    setSpec(patch) {
      spec = { ...spec, ...patch };
      if (patch.testid) root.dataset.testid = patch.testid;
      applyTitle();
      build();
    },
    onDraw(cb) {
      drawCbs.push(cb);
    },
    resize,
    dispose() {
      stopWatch();
      u?.destroy();
      u = null;
      root.remove();
    },
  };
}
