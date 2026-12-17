// VA15: build-sheet CSV (RFC 4180). docs/plans/viewer.md 4.13 and 6.1.
import { describe, expect, it } from "vitest";
import type { BuildSheet } from "../../../src/contracts";
import { buildSheetCsv } from "../../../src/viewer/panels/build/csv";
import { mock } from "./util";

function lines(csv: string): string[] {
  const body = csv.endsWith("\r\n") ? csv.slice(0, -2) : csv;
  return body.split("\r\n");
}

describe("VA15 build-sheet CSV", () => {
  it("mock build sheet: header, one line per row, CRLF, prop columns alphabetical", () => {
    const b = mock();
    const c = b.machine.compile(b.target.requiredDynamics(b.target.defaultTable()), b.machine.defaultParams());
    const sheet = c.buildSheet;
    expect(sheet.rows.length).toBeGreaterThan(0);
    const csv = buildSheetCsv(sheet);
    expect(/(^|[^\r])\n/.test(csv), "every line ends with \\r\\n").toBe(false);
    const ls = lines(csv);
    expect(ls[0].startsWith("part_id,kind,description,quantity")).toBe(true);
    expect(ls.length).toBe(sheet.rows.length + 1);
    const keys = [...new Set(sheet.rows.flatMap((r) => Object.keys(r.props)))].sort();
    expect(ls[0]).toBe(["part_id", "kind", "description", "quantity", ...keys].join(","));
  });

  it("quotes a field with a comma and quotes, doubling the quotes", () => {
    const sheet: BuildSheet = {
      rows: [{ partId: "rod-1", kind: "stick", description: 'rod, "spring" steel', quantity: 3, props: { length: 0.1, diameter: 0.001, material: "steel" } }],
      totals: { masses: 0, sticks: 3, dampers: 0, followers: 0, sensors: 0, drivers: 0 },
    };
    const csv = buildSheetCsv(sheet);
    expect(csv).toContain('"rod, ""spring"" steel"');
    const ls = lines(csv);
    expect(ls.length).toBe(2);
    expect(ls[0]).toBe("part_id,kind,description,quantity,diameter,length,material");
    expect(ls[1]).toBe('rod-1,stick,"rod, ""spring"" steel",3,0.001,0.1,steel');
    expect(/(^|[^\r])\n/.test(csv)).toBe(false);
  });
});
