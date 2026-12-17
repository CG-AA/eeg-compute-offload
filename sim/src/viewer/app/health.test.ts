// docs/FINAL_REVIEW.md 4, items 1 and 4: the header must not call the reduced variant healthy, nor a design with
// failed limits "ready".
import { describe, expect, it } from "vitest";
import type { LimitCheck } from "../../contracts";
import { betweenText, limitsKpi, readyStatus, REDUCED_CHECK_BETWEEN, REDUCED_CHECK_OVERALL, reducedSentence, variantInfo } from "./health";

const ok = (id: string, value = 1): LimitCheck => ({ id, ok: true, value, limit: 0, unit: "-", message: `${id} ok` });
const bad = (id: string): LimitCheck => ({ id, ok: false, value: 0, limit: 1, unit: "-", message: `${id} failed` });
// the report-only checks of the reduced variant, as src/machine/mapping/reduced/index.ts writes them
const reducedChecks = (between: number, overall: number): LimitCheck[] => [
  ok("stress"),
  { id: REDUCED_CHECK_OVERALL, ok: true, value: overall, limit: Infinity, unit: "-", message: "reported, not judged" },
  { id: REDUCED_CHECK_BETWEEN, ok: true, value: between, limit: Infinity, unit: "-", message: "reported, not judged" },
];

describe("variantInfo", () => {
  it("full variant: nothing to say", () => {
    expect(variantInfo("full", { params: { variant: "full" }, checks: [ok("stress")] })).toEqual({ reduced: false, betweenRegions: null, overall: null });
    expect(reducedSentence(variantInfo("full"))).toBe("");
  });

  it("reduced: the figures come from the machine's own checks, whatever their value", () => {
    for (const [between, overall] of [
      [0.971, 0.116],
      [0.42, 0.3],
    ]) {
      const info = variantInfo("reduced", { params: { variant: "reduced" }, checks: reducedChecks(between, overall) });
      expect(info).toEqual({ reduced: true, betweenRegions: between, overall });
      expect(reducedSentence(info)).toContain("does not carry the links between regions");
      expect(reducedSentence(info)).toContain(`${(between * 100).toPrecision(3)} %`);
    }
  });

  it("reduced selected but the machine view is still the full one: reduced, figure not known yet", () => {
    const info = variantInfo("reduced", { params: { variant: "full" }, checks: [ok("stress")] });
    expect(info.reduced).toBe(true);
    expect(info.betweenRegions).toBeNull();
    expect(betweenText(info)).toBe("not reported yet");
    expect(reducedSentence(info)).toContain("does not carry the links between regions");
  });
});

describe("limitsKpi", () => {
  it("'all met' only for the full variant with no failed check", () => {
    expect(limitsKpi([ok("a"), ok("b")], variantInfo("full"))).toMatchObject({ text: "0 failed, all met", state: "ok" });
    const r = limitsKpi(reducedChecks(0.971, 0.116), variantInfo("reduced", { params: { variant: "reduced" }, checks: reducedChecks(0.971, 0.116) }));
    expect(r.text).not.toContain("all met");
    expect(r.text).toMatch(/(^|\D)0(\D|$)/);
    expect(r.state).toBe("warn");
    expect(r.title).toContain("97.1 %");
  });

  it("failed checks: the count, in red", () => {
    expect(limitsKpi([ok("a"), bad("b"), bad("c")], variantInfo("full"))).toMatchObject({ text: "2 failed", state: "fail" });
  });
});

describe("readyStatus", () => {
  it("'ready' only when no limit failed and the full variant is selected", () => {
    expect(readyStatus([ok("a")], variantInfo("full"))).toEqual({ state: "ready", text: "ready", title: "ready" });
  });

  it("limits failed: says so and how many", () => {
    const r = readyStatus([ok("a"), bad("stick-resonance"), bad("stick-resonance"), ok("d")], variantInfo("full"));
    expect(r.state).toBe("warn");
    expect(r.text).toBe("Limits failed: 2 of 4 checks");
    expect(r.text).not.toBe("ready");
  });

  it("reduced variant: not 'ready', names the missing links and the live figure", () => {
    const checks = reducedChecks(0.5, 0.2);
    const r = readyStatus(checks, variantInfo("reduced", { params: { variant: "reduced" }, checks }));
    expect(r.state).toBe("warn");
    expect(r.text).toContain("no links between regions");
    expect(r.text).toContain("50.0 %");
  });

  it("both: both are said", () => {
    const checks = [...reducedChecks(0.971, 0.116), bad("stress")];
    const r = readyStatus(checks, variantInfo("reduced", { params: { variant: "reduced" }, checks }));
    expect(r.text).toContain("Limits failed: 1 of 4 checks");
    expect(r.text).toContain("Reduced variant");
  });
});
