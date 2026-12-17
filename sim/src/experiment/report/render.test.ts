import { describe, expect, it } from "vitest";
import type { Scenario } from "../../contracts";
import { DISCLAIMER, ReportBuilder } from "./builder";
import { formatValue, renderJson, renderMarkdown } from "./render";

const A: Scenario = { id: "alpha", title: "Alpha | first", description: "", cost: "instant" };
const B: Scenario = { id: "beta", title: "Beta second", description: "", cost: "seconds" };
const META = { command: "lab all --seed 3", seed: 3, smoke: false };

function reports() {
  const a = new ReportBuilder(A)
    .metric("alpha.err", "Error", 0.0123456, "", { op: "<=", value: 0.05 })
    .metric("alpha.count", "Count", 1900, "runs")
    .series({ id: "alpha.s", label: "s", x: [1, 2, 3], y: [1, 2, 3], plot: "p", xLabel: "x", yLabel: "y", yScale: "log" })
    .note("a note")
    .build(2.25);
  const b = new ReportBuilder(B).metric("beta.v", "V", 0.1, "", { op: ">=", value: 0.2 }).build(0.5);
  return [a, b];
}

describe("renderJson", () => {
  it("round-trips the reports with schema, generator, command, seed, smoke and disclaimer", () => {
    const rs = reports();
    const doc = JSON.parse(renderJson(rs, META));
    expect(doc).toEqual({ schema: 1, generator: "stick-machine-sim lab", command: META.command, seed: 3, smoke: false, disclaimer: DISCLAIMER, reports: rs });
  });
});

describe("renderMarkdown", () => {
  it("contains the heading, the disclaimer, every title, every metric id, statuses and series ids", () => {
    const rs = reports();
    const md = renderMarkdown(rs, META);
    expect(md.startsWith("# Lab report\n")).toBe(true);
    expect(md).toContain(`> ${DISCLAIMER}`);
    for (const r of rs) {
      expect(md).toContain(`## ${r.title}`);
      for (const m of r.metrics) expect(md).toContain(m.id);
    }
    expect(md).toContain("| alpha | Alpha \\| first | PASS |");
    expect(md).toContain("| beta | Beta second | FAIL |");
    expect(md).toContain("| alpha.err | Error | 0.01235 |  | <= 0.05 | yes |");
    expect(md).toContain("| alpha.count | Count | 1900 | runs |  |  |");
    expect(md).toContain("`alpha.s` (3 points)");
    expect(md).toContain("- a note");
  });

  it("labels reports without judged metrics as report only", () => {
    const r = new ReportBuilder(B, { smoke: true }).metric("x", "X", 1, "", { op: "<=", value: 0 }).build(0);
    expect(renderMarkdown([r], { ...META, smoke: true })).toContain("| beta | Beta second | report only |");
  });

  it("formats values with 4 significant digits", () => {
    expect(formatValue(0.0123456)).toBe("0.01235");
    expect(formatValue(3)).toBe("3");
    expect(formatValue(1.5e-9)).toBe("1.5e-9");
    expect(formatValue(0.1)).toBe("0.1");
    expect(formatValue(5.123456e-9)).toBe("5.123e-9");
    expect(formatValue(123456.7)).toBe("123500");
  });
});
