// True against recovered log-gains (docs/plans/viewer.md 3.7): one column per knob, a hollow ring for the truth,
// a filled dot for the recovered value with a +-1 sd whisker, a small grey dot for the start point.
import uPlot from "uplot";
import { el, watchSize } from "../kit/dom";
import { formatNum } from "../kit/format";
import { chrome, theme } from "../theme/theme";
import { linearRange, plotAttributes, tickLabel, whiskers } from "./data";
import { axisStyle, plotWidth } from "./linePlot";

export interface GainPlot {
  readonly el: HTMLElement;
  setData(d: { labels: string[]; truth: ArrayLike<number>; recovered: ArrayLike<number>; sd?: ArrayLike<number>; start?: ArrayLike<number> }): void;
  resize(): void;
  dispose(): void;
}

type GainData = Parameters<GainPlot["setData"]>[0];

const HEIGHT = 240;

function finiteOrNull(a: ArrayLike<number> | undefined, n: number): (number | null)[] {
  return Array.from({ length: n }, (_v, i) => (a && i < a.length && Number.isFinite(a[i]) ? a[i] : null));
}

export function createGainPlot(container: HTMLElement, spec: { testid: string; title?: string; yLabel?: string }): GainPlot {
  const title = el("h4", { class: "sm-plot-title", text: spec.title ?? "" });
  title.hidden = !spec.title;
  const yLabel = el("p", { class: "sm-plot-ylabel", text: spec.yLabel ?? "Log-gain (natural log)" });
  const host = el("div", { class: "sm-plot-host" });
  const root = el("figure", { class: "sm-plot sm-plot-gains", testid: spec.testid, "data-rev": "0", "data-hash": "", "data-series": "", "data-points": "0", "aria-label": spec.title ?? "True against recovered gains" }, [title, yLabel, host]);
  container.append(root);

  let u: uPlot | null = null;
  let rev = 0;
  let d: GainData = { labels: [], truth: [], recovered: [] };
  let whisk: ([number, number] | null)[] = [];
  let layoutKey = "";

  function aligned(): uPlot.AlignedData {
    const n = d.labels.length;
    const cols: (number | null)[][] = [Array.from({ length: n }, (_v, i) => i + 1), finiteOrNull(d.truth, n), finiteOrNull(d.recovered, n)];
    if (d.start) cols.push(finiteOrNull(d.start, n));
    return cols as unknown as uPlot.AlignedData;
  }

  function drawWhiskers(self: uPlot): void {
    const ctx = self.ctx;
    const st = theme.series.recovered;
    ctx.save();
    ctx.strokeStyle = st.stroke;
    ctx.lineWidth = 1.5 * devicePixelRatio;
    const cap = 4 * devicePixelRatio;
    whisk.forEach((w, i) => {
      if (!w) return;
      const xp = self.valToPos(i + 1, "x", true);
      const y0 = self.valToPos(w[0], "y", true);
      const y1 = self.valToPos(w[1], "y", true);
      ctx.beginPath();
      ctx.moveTo(xp, y0);
      ctx.lineTo(xp, y1);
      ctx.moveTo(xp - cap, y0);
      ctx.lineTo(xp + cap, y0);
      ctx.moveTo(xp - cap, y1);
      ctx.lineTo(xp + cap, y1);
      ctx.stroke();
    });
    ctx.restore();
  }

  function build(): void {
    u?.destroy();
    const n = d.labels.length;
    const width = plotWidth(host);
    const noLine = () => null;
    const val = (_u: uPlot, v: number | null) => (v === null || v === undefined ? "–" : formatNum(v));
    const series: uPlot.Series[] = [
      { label: "Knob", value: (_u, v) => (v === null || v === undefined ? "–" : (d.labels[v - 1] ?? "")) },
      { label: "true", stroke: theme.series.truth.stroke, paths: noLine, points: { show: true, size: 11, width: 2, stroke: theme.series.truth.stroke, fill: chrome.surface }, value: val },
      { label: "recovered (±1 sd)", stroke: theme.series.recovered.stroke, paths: noLine, points: { show: true, size: 7, width: 1, stroke: theme.series.recovered.stroke, fill: theme.series.recovered.stroke }, value: val },
    ];
    if (d.start) series.push({ label: "start", stroke: theme.series.start.stroke, paths: noLine, points: { show: true, size: 5, width: 1, stroke: theme.series.start.stroke, fill: theme.series.start.stroke }, value: val });
    const opts: uPlot.Options = {
      width,
      height: HEIGHT,
      scales: {
        x: { time: false, range: () => [0.5, Math.max(1, n) + 0.5] },
        y: {
          range: (_u, min, max) => {
            let lo = min;
            let hi = max;
            for (const w of whisk) {
              if (!w) continue;
              lo = lo === null ? w[0] : Math.min(lo, w[0]);
              hi = hi === null ? w[1] : Math.max(hi, w[1]);
            }
            return linearRange(lo, hi);
          },
        },
      },
      series,
      axes: [
        {
          ...axisStyle("Knob"),
          splits: () => Array.from({ length: n }, (_v, i) => i + 1),
          values: (_u, splits) => splits.map((v) => d.labels[v - 1] ?? ""),
          rotate: n * 72 > width ? -40 : 0,
          size: n * 72 > width ? 70 : 40,
        },
        { ...axisStyle(""), labelSize: 0, size: 56, values: (_u, splits) => splits.map((v) => (v === null ? "" : tickLabel(v))) },
      ],
      legend: { live: true },
      hooks: { draw: [drawWhiskers] },
    };
    u = new uPlot(opts, aligned(), host);
    layoutKey = `${n}|${d.start ? 1 : 0}|${n * 72 > width ? 1 : 0}`;
  }

  const stopWatch = watchSize(host, () => resize());
  function resize(): void {
    const w = host.clientWidth;
    if (!u || w <= 0 || w === u.width) return;
    const rotateNow = d.labels.length * 72 > w;
    if (layoutKey.endsWith(rotateNow ? "|1" : "|0")) u.setSize({ width: w, height: HEIGHT });
    else build();
  }

  build();

  return {
    el: root,
    setData(next) {
      d = { ...next, labels: next.labels.slice() };
      whisk = whiskers(next.recovered, next.sd);
      rev++;
      const ser = [
        { id: "truth", y: next.truth },
        { id: "recovered", y: next.recovered },
      ];
      if (next.sd) ser.push({ id: "sd", y: next.sd });
      if (next.start) ser.push({ id: "start", y: next.start });
      const x = Array.from({ length: next.labels.length }, (_v, i) => i + 1);
      const a = plotAttributes(x, ser);
      root.dataset.rev = String(rev);
      root.dataset.hash = a.hash;
      root.dataset.series = a.series;
      root.dataset.points = a.points;
      const k = `${next.labels.length}|${next.start ? 1 : 0}|${next.labels.length * 72 > plotWidth(host) ? 1 : 0}`;
      if (!u || k !== layoutKey) build();
      else u.setData(aligned());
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
