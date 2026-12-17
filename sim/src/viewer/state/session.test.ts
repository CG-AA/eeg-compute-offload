import { describe, expect, it } from "vitest";
import { defaultState, installTable } from "./defaults";
import { exportSession, importSession, SESSION_KEY } from "./session";
import { mockDefaults } from "./testFixture";

describe("session", () => {
  it("round trip keeps every value, Infinity included", () => {
    const s = defaultState(mockDefaults());
    const t = { ...s, design: { ...s.design, followerBandwidthHz: Infinity, isolation: 0.7 }, view: { ...s.view, exaggeration: 3 } };
    const r = importSession(exportSession(t));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.state).toEqual(t);
  });

  it("region names that read Infinity stay strings", () => {
    const s = defaultState(mockDefaults());
    const t = installTable(s, { ...s.table, regions: ["Infinity", "B", "C", "D"] });
    const r = importSession(exportSession(t));
    expect(r.ok && r.state.table.regions[0]).toBe("Infinity");
  });

  it("missing view fields come from the defaults", () => {
    const s = defaultState(mockDefaults());
    const raw = JSON.parse(exportSession(s)) as { state: { view: Record<string, unknown> } };
    delete raw.state.view.autoMeasure;
    const r = importSession(JSON.stringify(raw));
    expect(r.ok && r.state.view.autoMeasure).toBe(false);
  });

  it("rejects broken files with readable messages", () => {
    expect(importSession("{").ok).toBe(false);
    expect(importSession(JSON.stringify({ format: "x" }))).toEqual({ ok: false, errors: ["Not a stick-sim session file."] });
    const s = defaultState(mockDefaults());
    const bad = JSON.parse(exportSession(s)) as { state: { table: { A: unknown } } };
    bad.state.table.A = [[[0]]];
    const r = importSession(JSON.stringify(bad));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/A/);
    expect(SESSION_KEY).toBe("stick-sim/session/v1");
  });
});
