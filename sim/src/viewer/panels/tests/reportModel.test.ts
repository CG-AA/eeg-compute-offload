import { describe, expect, it } from "vitest";
import type { Metric, Report } from "../../../contracts";
import { createMockBackend } from "../../mock/index";
import { applyGainPreset } from "../../state/tableOps";
import {
  fallbackGroup,
  fallbackXLabel,
  fitOutcome,
  gainsAreDefault,
  groupReport,
  knobLabelsFromNotes,
  mergeX,
  metricVerdict,
  runAllIds,
  thresholdText,
  verdictOf,
  welchPredictedError,
} from "./reportModel";

function report(series: Report["series"], notes: string[] = []): Report {
  return { scenario: "x", title: "X", pass: null, metrics: [], series, notes, seconds: 0 };
}

describe("verdicts", () => {
  it("maps pass to the three chips", () => {
    expect(verdictOf(true)).toEqual({ status: "pass", text: "PASS" });
    expect(verdictOf(false)).toEqual({ status: "fail", text: "FAIL" });
    expect(verdictOf(null)).toEqual({ status: "report", text: "REPORT ONLY" });
  });
  it("judges metrics and writes thresholds", () => {
    const judged: Metric = { id: "a", label: "A", value: 0.02, unit: "", threshold: { op: "<=", value: 0.01 } };
    expect(thresholdText(judged)).toBe("<= 0.01");
    expect(metricVerdict(judged)).toBe("fail");
    expect(metricVerdict({ ...judged, pass: true })).toBe("pass");
    expect(metricVerdict({ ...judged, threshold: { op: ">=", value: 0.01 } })).toBe("pass");
    expect(metricVerdict({ id: "b", label: "B", value: 1, unit: "" })).toBe("reported");
    expect(thresholdText({ id: "b", label: "B", value: 1, unit: "" })).toBe("");
  });
  it("Run all skips minutes unless asked", () => {
    const s = [
      { id: "a", title: "", description: "", cost: "instant" as const },
      { id: "b", title: "", description: "", cost: "minutes" as const },
      { id: "c", title: "", description: "", cost: "seconds" as const },
    ];
    expect(runAllIds(s, false)).toEqual(["a", "c"]);
    expect(runAllIds(s, true)).toEqual(["a", "b", "c"]);
  });
});

describe("plot groups (4.14)", () => {
  it("fallbacks: group by id prefix, frequency label only for frequency-like x", () => {
    expect(fallbackGroup("csd.reference")).toBe("csd");
    expect(fallbackGroup("a:b/c")).toBe("a:b");
    expect(fallbackGroup("plain")).toBe("plain");
    const f = Array.from({ length: 42 }, (_v, i) => 4 + i);
    expect(fallbackXLabel(f)).toBe("Frequency (Hz, model time)");
    expect(fallbackXLabel([1, 2, 3])).toBe("x");
    expect(fallbackXLabel([...f].reverse())).toBe("x");
    expect(fallbackXLabel(f.map((v) => v * 10))).toBe("x");
  });

  it("mergeX keeps a shared ascending x and unions the rest", () => {
    expect(mergeX([{ x: [1, 2], y: [3, 4] }, { x: [1, 2], y: [5, 6] }])).toEqual({ x: [1, 2], ys: [[3, 4], [5, 6]] });
    const m = mergeX([{ x: [1, 0.5, 0], y: [10, 5, 0] }, { x: [0.25], y: [7] }]);
    expect(m.x).toEqual([0, 0.25, 0.5, 1]);
    expect(m.ys[0]).toEqual([0, NaN, 5, 10]);
    expect(m.ys[1]).toEqual([NaN, 7, NaN, NaN]);
  });

  it("series fields win; hints add roles; unhinted series take aux roles in order", () => {
    const x = Array.from({ length: 42 }, (_v, i) => 4 + i);
    const y = x.map((v) => 1 / v);
    const g = groupReport(
      report([
        { id: "fm.spectrum.reference", label: "reference", x, y, plot: "fm.spectrum", xLabel: "frequency [Hz, model]", yLabel: "|S|", yScale: "log" },
        { id: "fm.spectrum.realistic", label: "realistic", x, y, plot: "fm.spectrum", xLabel: "frequency [Hz, model]", yLabel: "|S|", yScale: "log" },
        { id: "zz.one", label: "one", x, y },
        { id: "zz.two", label: "two", x, y },
      ]),
    );
    expect(g.map((p) => p.key)).toEqual(["fm.spectrum", "zz"]);
    const fm = g[0];
    if (fm.kind !== "line") throw new Error("line expected");
    expect(fm.xLabel).toBe("frequency [Hz, model]");
    expect(fm.yScale).toBe("log");
    expect(fm.series.map((s) => s.role)).toEqual(["reference", "measured"]);
    const zz = g[1];
    if (zz.kind !== "line") throw new Error("line expected");
    expect(zz.xLabel).toBe("Frequency (Hz, model time)");
    expect(zz.yLabel).toBe("one");
    expect(zz.series.map((s) => s.role)).toEqual(["aux1", "aux2"]);
  });

  it("gains groups: one truth, several recovered, knob names from the notes, sd from the -sd group", () => {
    const x = [1, 2, 3];
    const g = groupReport(
      report(
        [
          { id: "e2.gains.true", label: "true", x, y: [0, 0.338, 0], plot: "e2.gains" },
          { id: "e2.gains.recovered.reference", label: "rec ref", x, y: [0, 0.3, 0], plot: "e2.gains" },
          { id: "e2.gains.recovered.machine", label: "rec mach", x, y: [0, 0.31, 0], plot: "e2.gains" },
          { id: "e2.gains.sd", label: "sd", x, y: [0.1, 0.1, 0.1], plot: "e2.gains-sd", yScale: "log" },
        ],
        ["Knobs in order: A1[4<-1], A2[3<-4], A3[1<-4]."],
      ),
    );
    expect(g.map((p) => `${p.key}:${p.kind}`)).toEqual(["e2.gains:gains", "e2.gains-sd:line"]);
    const gg = g[0];
    if (gg.kind !== "gains") throw new Error("gains expected");
    expect(gg.labels).toEqual(["A1[4<-1]", "A2[3<-4]", "A3[1<-4]"]);
    expect(gg.recovered.map((r) => r.id)).toEqual(["e2.gains.recovered.reference", "e2.gains.recovered.machine"]);
    expect(gg.sd).toEqual([0.1, 0.1, 0.1]);
    expect(g[1].title).toBe("Sd");
  });

  it("the mock's mock-fit report gives a csd-free trio: gains plot and cost trace", async () => {
    const b = createMockBackend({ delayScale: 0 });
    const rep = await b.experiment.run("mock-fit");
    const g = groupReport(rep);
    expect(g.find((p) => p.key === "gains")?.kind).toBe("gains");
    const tr = g.find((p) => p.key === "trace");
    expect(tr?.kind).toBe("line");
    expect(tr?.yScale).toBe("log");
    const inst = groupReport(await b.experiment.run("mock-instant"));
    expect(inst.map((p) => p.key)).toEqual(["csd"]);
    if (inst[0].kind !== "line") throw new Error("line expected");
    expect(inst[0].series.map((s) => s.role)).toEqual(["reference", "machine"]);
  });

  it("reads knob names only from the knob note", () => {
    expect(knobLabelsFromNotes(["other", "Knobs in order: a, b"])).toEqual(["a", "b"]);
    expect(knobLabelsFromNotes(["nothing"])).toBeNull();
  });
});

describe("fit helpers", () => {
  it("gainsAreDefault is true exactly when every masked-in gain is 0", () => {
    const t = createMockBackend({ delayScale: 0 }).target.defaultTable();
    expect(gainsAreDefault(t)).toBe(true);
    expect(gainsAreDefault(applyGainPreset(t, "planted"))).toBe(false);
  });
  it("welchPredictedError: 1/sqrt(effective averages) for 2 s Hann segments at 50 % overlap", () => {
    // 120 s at 125 Hz: L = 250, step 125, segments = (15000 - 250) / 125 + 1 = 119
    const segs = 119;
    const eff = segs / (1 + 2 * (1 - 1 / segs) / 36);
    expect(welchPredictedError({ fs: 125, duration: 120, estimator: "welch" })).toBeCloseTo(1 / Math.sqrt(eff), 12);
    expect(welchPredictedError({ fs: 125, duration: 120, estimator: "mar" })).toBeNull();
    expect(welchPredictedError({ fs: 125, duration: 1, estimator: "welch" })).toBeNull();
  });
});

describe("fitOutcome (acceptance finding: 'Converged yes' with knobs at their bounds)", () => {
  it("knobs at a bound: not reported as converged, with a warning that names them", () => {
    const o = fitOutcome({ converged: true, atBound: ["A1[4<-1]", "A4[2<-4]"], iterations: 12 });
    expect(o.ok).toBe(false);
    expect(o.converged).toBe("no: 2 knobs at a bound");
    expect(o.warning).toContain("A1[4<-1], A4[2<-4]");
    expect(o.warning).toContain("not recovered");
  });
  it("converged with no knob at a bound: yes, no warning", () => {
    expect(fitOutcome({ converged: true, atBound: [], iterations: 9 })).toEqual({ converged: "yes", ok: true, warning: null });
  });
  it("not converged: says so with the iteration count", () => {
    const o = fitOutcome({ converged: false, atBound: [], iterations: 40 });
    expect(o.ok).toBe(false);
    expect(o.converged).toBe("no (stopped after 40 iterations)");
    expect(o.warning).not.toBeNull();
  });
});
