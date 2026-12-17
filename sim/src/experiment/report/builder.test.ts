import { describe, expect, it } from "vitest";
import type { Scenario } from "../../contracts";
import { DISCLAIMER, ReportBuilder, SMOKE_NOTE } from "./builder";
import type { SeriesEx } from "./builder";

const SC: Scenario = { id: "demo", title: "Demo scenario", description: "for tests", cost: "instant" };
const S: SeriesEx = { id: "s1", label: "one", x: [1, 2], y: [3, 4], plot: "p", xLabel: "x", yLabel: "y", yScale: "linear" };

describe("ReportBuilder", () => {
  it("judges <= and >= thresholds and ANDs them", () => {
    const ok = new ReportBuilder(SC).metric("a", "A", 0.01, "", { op: "<=", value: 0.05 }).metric("b", "B", 0.3, "", { op: ">=", value: 0.2 }).build(1.5);
    expect(ok.pass).toBe(true);
    expect(ok.metrics.map((m) => m.pass)).toEqual([true, true]);
    expect(ok.scenario).toBe("demo");
    expect(ok.title).toBe("Demo scenario");
    expect(ok.seconds).toBe(1.5);
    const bad = new ReportBuilder(SC).metric("a", "A", 0.06, "", { op: "<=", value: 0.05 }).metric("b", "B", 0.3, "", { op: ">=", value: 0.2 }).build(0);
    expect(bad.pass).toBe(false);
    expect(bad.metrics[0].pass).toBe(false);
    // boundaries are inclusive
    const edge = new ReportBuilder(SC).metric("a", "A", 0.05, "", { op: "<=", value: 0.05 }).metric("b", "B", 0.2, "", { op: ">=", value: 0.2 }).build(0);
    expect(edge.pass).toBe(true);
  });

  it("has pass null without thresholds; report-only metrics carry neither threshold nor pass", () => {
    const r = new ReportBuilder(SC).metric("a", "A", 2, "s").build(0);
    expect(r.pass).toBeNull();
    expect(r.metrics[0]).toEqual({ id: "a", label: "A", value: 2, unit: "s" });
    expect("pass" in r.metrics[0]).toBe(false);
  });

  it("smoke mode drops thresholds, gives pass null and the smoke note second", () => {
    const r = new ReportBuilder(SC, { smoke: true }).metric("a", "A", 1, "", { op: "<=", value: 0.5 }).note("hello").build(0);
    expect(r.pass).toBeNull();
    expect(r.metrics[0].threshold).toBeUndefined();
    expect(r.metrics[0].pass).toBeUndefined();
    expect(r.notes).toEqual([DISCLAIMER, SMOKE_NOTE, "hello"]);
    expect(r.notes[1]).toContain("Smoke run");
  });

  it("puts the disclaimer first", () => {
    const r = new ReportBuilder(SC).note("x").build(0);
    expect(r.notes[0]).toBe(DISCLAIMER);
    expect(r.notes[1]).toBe("x");
    expect(DISCLAIMER).toBe(
      "Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.",
    );
  });

  it("rejects NaN, infinite values and duplicate ids", () => {
    expect(() => new ReportBuilder(SC).metric("a", "A", NaN, "")).toThrow(/non-finite/);
    expect(() => new ReportBuilder(SC).metric("a", "A", Infinity, "")).toThrow(/non-finite/);
    expect(() => new ReportBuilder(SC).metric("a", "A", 1, "").metric("a", "A", 2, "")).toThrow(/duplicate/);
    expect(() => new ReportBuilder(SC).series(S).series(S)).toThrow(/duplicate/);
  });

  it("copies series into plain arrays and checks lengths and plot hints", () => {
    const x = Float64Array.of(1, 2);
    const b = new ReportBuilder(SC).series({ ...S, x: x as unknown as number[] });
    x[0] = 99;
    const r = b.build(0);
    expect(Array.isArray(r.series[0].x)).toBe(true);
    expect(r.series[0].x).toEqual([1, 2]);
    expect(r.series[0]).toMatchObject({ plot: "p", xLabel: "x", yLabel: "y", yScale: "linear" });
    expect(() => new ReportBuilder(SC).series({ ...S, y: [1] })).toThrow(/length/);
    expect(() => new ReportBuilder(SC).series({ ...S, plot: "" })).toThrow(/plot/);
    expect(() => new ReportBuilder(SC).series({ ...S, yScale: "ln" as "log" })).toThrow(/yScale/);
  });

  it("returns a report that survives structured cloning and JSON", () => {
    const r = new ReportBuilder(SC).metric("a", "A", 1, "", { op: "<=", value: 2 }).series(S).build(0.1);
    expect(structuredClone(r)).toEqual(r);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
});
