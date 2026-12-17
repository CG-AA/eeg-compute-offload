import { describe, expect, it } from "vitest";
import type { BuildSheet } from "../../../contracts";
import { createMockBackend } from "../../mock/index";
import { BUILD_NOTE, buildSheetCsv, buildSheetJson, csvField, propColumns, propsText, totalsText } from "./csv";

const sheet: BuildSheet = {
  rows: [
    { partId: "a", kind: "stick", description: "plain", quantity: 2, props: { length: 0.1, diameter: 0.001 } },
    { partId: "b", kind: "mass", description: "line\nbreak", quantity: 1, props: { mass: 0.02, note: 'say "hi"' } },
  ],
  totals: { masses: 1, sticks: 2, dampers: 0, followers: 0, sensors: 0, drivers: 0 },
};

describe("csvField", () => {
  it("quotes only when needed and doubles quotes", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('x "y"')).toBe('"x ""y"""');
    expect(csvField("l\r\nm")).toBe('"l\r\nm"');
    expect(csvField(1e-7)).toBe("1e-7");
    expect(csvField(undefined)).toBe("");
  });
});

describe("buildSheetCsv", () => {
  it("writes the union of prop keys alphabetically and leaves missing fields empty", () => {
    expect(propColumns(sheet)).toEqual(["diameter", "length", "mass", "note"]);
    const csv = buildSheetCsv(sheet);
    expect(csv.endsWith("\r\n")).toBe(true);
    const lines = csv.slice(0, -2).split("\r\n");
    expect(lines[0]).toBe("part_id,kind,description,quantity,diameter,length,mass,note");
    expect(lines[1]).toBe("a,stick,plain,2,0.001,0.1,,");
    // the quoted line break stays inside one record: split on \r\n keeps it whole
    expect(lines[2]).toBe('b,mass,"line\nbreak",1,,,0.02,"say ""hi"""');
    expect(lines.length).toBe(3);
  });

  it("an empty sheet gives the header only", () => {
    expect(buildSheetCsv({ rows: [], totals: sheet.totals })).toBe("part_id,kind,description,quantity\r\n");
  });

  it("mock sheet: one line per row plus the header", () => {
    const b = createMockBackend({ delayScale: 0 });
    const c = b.machine.compile(b.target.requiredDynamics(b.target.defaultTable()), b.machine.defaultParams());
    const csv = buildSheetCsv(c.buildSheet);
    expect(csv.split("\r\n").length - 1).toBe(c.buildSheet.rows.length + 1);
  });
});

describe("buildSheetJson", () => {
  it("has the plan's format, note and an Infinity bandwidth as a string", () => {
    const b = createMockBackend({ delayScale: 0 });
    const table = b.target.defaultTable();
    const design = { ...b.machine.defaultParams(), followerBandwidthHz: Infinity };
    const c = b.machine.compile(b.target.requiredDynamics(table), design);
    const parsed = JSON.parse(buildSheetJson(design, table, c.buildSheet, c.checks)) as Record<string, unknown>;
    expect(parsed.format).toBe("stick-sim/build-sheet");
    expect(parsed.version).toBe(1);
    expect(parsed.note).toBe(BUILD_NOTE);
    expect((parsed.design as { followerBandwidthHz: unknown }).followerBandwidthHz).toBe("Infinity");
    expect((parsed.buildSheet as BuildSheet).rows.length).toBe(c.buildSheet.rows.length);
    expect((parsed.checks as unknown[]).length).toBe(c.checks.length);
    expect(parsed.table).toEqual(JSON.parse(JSON.stringify(table)));
  });
});

describe("text helpers", () => {
  it("totals and props", () => {
    expect(totalsText(sheet.totals)).toBe("1 mass, 2 sticks, 0 dampers, 0 followers, 0 sensors, 0 drivers");
    expect(propsText({ b: 2, a: "x" })).toBe("a x, b 2");
  });
});
