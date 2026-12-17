// A line plot with a second scale that is an exact unit conversion of one of its own axes
// (docs/plans/viewer.md 5.4 items 5 and 6): travel in um beside model volts, machine Hz beside model Hz.
// It is one measure on one scale with two sets of tick labels, not two measures on two scales: the
// secondary ticks sit at primary positions computed by `secondarySplits`, so the alignment is exact.
// Same data attributes as the shared line plot (data-rev, data-hash, data-series, data-points).
import uPlot from "uplot";
import "../../plots/index";
import { el, watchSize } from "../../kit/dom";
import { formatNum } from "../../kit/format";
import { linearRange, logRange, plotAttributes, prepareData, tickLabel } from "../../plots/data";
import type { PlotSeries } from "../../plots/index";
import { axisStyle, plotWidth, shortLabel } from "../../plots/linePlot";
import { chrome, theme } from "../../theme/theme";
import { keepAllSplits, logTicks, secondarySplits } from "./ticks";

export interface DualPlotSpec {
  testid: string;
  title?: string;
  xLabel: string;
  yLabel: string;
  xScale?: "linear" | "log";
  yScale?: "linear" | "log";
  height?: number;
  /** secondary value = primary value x factor, on the axis named. */
  secondary: { axis: "x" | "y"; label: string; factor: number };
  /** A shaded x range (for example the judged band 4 to 45 Hz); say what it means in the text beside the plot. */
  band?: { from: number; to: number };
}

export interface DualPlot {
  readonly el: HTMLElement;
  setData(x: ArrayLike<number>, series: PlotSeries[]): void;
  setSecondary(factor: number): void;
  /** Dashed vertical markers with a short label each (x in primary units). */
  setMarkers(markers: { x: number; label: string }[]): void;
  resize(): void;
  dispose(): void;
}

const LOG = 3 as uPlot.Scale.Distr;
const LIN = 1 as uPlot.Scale.Distr;
/** A faint tint of the accent: marks a range without hiding the grid. */
const BAND_FILL = "rgba(27, 100, 190, 0.07)";
const logSplits = (_u: uPlot, _i: number, min: number, max: number) => logTicks(min, max);

export function createDualPlot(container: HTMLElement, spec: DualPlotSpec): DualPlot {
  const title = el("h4", { class: "sm-plot-title" });
  const yLabel = el("p", { class: "sm-plot-ylabel sm-pd-ylabels" });
  const host = el("div", { class: "sm-plot-host" });
  const root = el("figure", { class: "sm-plot sm-plot-lines", testid: spec.testid, "data-rev": "0", "data-hash": "", "data-series": "", "data-points": "0" }, [title, yLabel, host]);
  container.append(root);
  title.textContent = spec.title ?? "";
  title.hidden = !spec.title;
  root.setAttribute("aria-label", spec.title ?? spec.yLabel);
  if (spec.secondary.axis === "y") {
    yLabel.append(el("span", { text: `Left: ${spec.yLabel}` }), el("span", { class: "sm-pd-ylabel-r", text: `Right: ${spec.secondary.label}` }));
  } else yLabel.textContent = spec.yLabel;

  let factor = spec.secondary.factor;
  let markers: { x: number; label: string }[] = [];
  let x: ArrayLike<number> = [];
  let series: PlotSeries[] = [];
  let rev = 0;
  let u: uPlot | null = null;
  let layoutKey = "";
  const xLog = spec.xScale === "log";
  const yLog = spec.yScale === "log";

  const data = (): uPlot.AlignedData => {
    const p = prepareData(
      x,
      series.map((s) => s.y),
      xLog,
      yLog,
    );
    return [p.x, ...p.ys] as unknown as uPlot.AlignedData;
  };
  const fmt = (_u: uPlot, v: number | null | undefined) => (v === null || v === undefined ? "–" : formatNum(v));
  const ticks = (_u: uPlot, splits: (number | null)[]) => splits.map((v) => (v === null ? "" : tickLabel(v)));

  const drawBand = (pu: uPlot) => {
    if (!spec.band) return;
    const ctx = pu.ctx;
    const a = pu.valToPos(spec.band.from, "x", true);
    const b = pu.valToPos(spec.band.to, "x", true);
    const { top, height, left, width } = pu.bbox;
    const x0 = Math.max(left, Math.min(a, b));
    const x1 = Math.min(left + width, Math.max(a, b));
    if (!(x1 > x0)) return;
    ctx.save();
    ctx.fillStyle = BAND_FILL;
    ctx.fillRect(x0, top, x1 - x0, height);
    ctx.restore();
  };
  const drawMarkers = (pu: uPlot) => {
    if (!markers.length) return;
    const ctx = pu.ctx;
    const { top, height, left, width } = pu.bbox;
    const dpr = devicePixelRatio;
    ctx.save();
    ctx.strokeStyle = theme.axis;
    ctx.fillStyle = theme.text;
    ctx.lineWidth = dpr;
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.font = chrome.fontUi.replace(/^\d+px/, `${Math.round(11 * dpr)}px`);
    ctx.textBaseline = "top";
    markers.forEach((m, i) => {
      const px = pu.valToPos(m.x, "x", true);
      if (!(px >= left && px <= left + width)) return;
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.lineTo(px, top + height);
      ctx.stroke();
      const w = ctx.measureText(m.label).width;
      const tx = px + 3 * dpr + w > left + width ? px - 3 * dpr - w : px + 3 * dpr;
      const ty = top + (4 + 15 * (i % 4)) * dpr;
      ctx.fillText(m.label, tx, ty);
    });
    ctx.restore();
  };

  const build = () => {
    u?.destroy();
    const sec = spec.secondary;
    const secAxis: uPlot.Axis = {
      ...axisStyle(sec.axis === "x" ? sec.label : ""),
      scale: sec.axis,
      side: sec.axis === "x" ? 0 : 1,
      grid: { show: false },
      splits: (_u, _i, min, max) => secondarySplits(min, max, factor, sec.axis === "x" ? xLog : yLog),
      // keep every computed split: on a log scale uPlot's default filter keeps only 1-2-5 mantissas of the
      // primary scale, which drops the primary positions of round secondary ticks (machine Hz labels vanish)
      filter: keepAllSplits,
      values: (_u, splits) => {
        const labels = splits.map((v) => (v === null ? "" : tickLabel(v * factor)));
        // the labels actually drawn on the secondary axis, for tests and debugging
        root.dataset.secondaryTicks = labels.filter((l) => l !== "").join(",");
        return labels;
      },
      ...(sec.axis === "y" ? { labelSize: 0, size: 60 } : {}),
    };
    const opts: uPlot.Options = {
      width: plotWidth(host),
      height: spec.height ?? 240,
      scales: {
        x: { time: false, distr: xLog ? LOG : LIN, log: 10 },
        y: { distr: yLog ? LOG : LIN, log: 10, range: yLog ? (_u, min, max) => logRange(min, max) : (_u, min, max) => linearRange(min, max) },
      },
      series: [
        { label: shortLabel(spec.xLabel), value: fmt },
        ...series.map((s): uPlot.Series => {
          const st = theme.series[s.role];
          return { label: s.label, stroke: st.stroke, width: st.width, dash: st.dash, spanGaps: false, points: { show: st.points ?? false, size: 6, fill: st.stroke, stroke: st.stroke }, value: fmt };
        }),
      ],
      axes: [
        { ...axisStyle(spec.xLabel), values: ticks, ...(xLog ? { splits: logSplits } : {}) },
        { ...axisStyle(""), labelSize: 0, size: 56, values: ticks, ...(yLog ? { splits: logSplits } : {}) },
        secAxis,
      ],
      legend: { live: true },
      hooks: { drawClear: [drawBand], draw: [drawMarkers] },
    };
    u = new uPlot(opts, data(), host);
    layoutKey = series.map((s) => `${s.id}:${s.role}:${s.label}`).join("|");
  };

  const resize = () => {
    const w = host.clientWidth;
    if (u && w > 0 && w !== u.width) u.setSize({ width: w, height: spec.height ?? 240 });
  };
  const stopWatch = watchSize(host, resize);
  build();

  return {
    el: root,
    setData(nx, ns) {
      x = nx;
      series = ns.slice();
      rev++;
      const a = plotAttributes(x, series);
      root.dataset.rev = String(rev);
      root.dataset.hash = a.hash;
      root.dataset.series = a.series;
      root.dataset.points = a.points;
      const key = series.map((s) => `${s.id}:${s.role}:${s.label}`).join("|");
      if (!u || key !== layoutKey) build();
      else u.setData(data());
    },
    setSecondary(f) {
      if (f === factor) return;
      factor = f;
      u?.redraw(false, true);
    },
    setMarkers(ms) {
      markers = ms.slice();
      u?.redraw(false, false);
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
