import { describe, expect, it } from "vitest";
import { defaultState, defaultView, installTable } from "./defaults";
import { mockDefaults } from "./testFixture";

describe("defaults", () => {
  it("default view as in plan 3.1", () => {
    const v = defaultView();
    expect(v.anim).toEqual({ source: "harmonic", freqHz: 10, driveRegion: 0, modeIndex: 0, playing: true, cyclesPerSecond: 1 });
    expect(v.spectra).toEqual({ quantity: "csd", row: 0, col: 0, overlaySpm: false, overlayPure: false, overlayMeasured: true });
    expect(v.activePanel).toBe("spectra");
    expect(v.lastFiniteBandwidthHz).toBe(2000);
  });

  it("defaultState copies the defaults", () => {
    const d = mockDefaults();
    const s = defaultState(d);
    expect(s.schema).toBe(1);
    expect(s.tableMeta).toMatchObject({ regions: 4, maskPreset: "H1", gainPreset: "spm-default", signalScale: 1, randomSeed: 1 });
    expect(s.tableMeta.baseL).toEqual(d.table.L);
    s.design.isolation = 0.1;
    expect(d.design.isolation).not.toBe(0.1);
  });

  it("installTable clamps view indices and resets the signal scale", () => {
    const s0 = defaultState(mockDefaults());
    const s = { ...s0, tableMeta: { ...s0.tableMeta, signalScale: 5 }, view: { ...s0.view, anim: { ...s0.view.anim, driveRegion: 3 }, spectra: { ...s0.view.spectra, row: 3, col: 3 } } };
    const small = { ...s.table, regions: ["a", "b"], L: [[1, 0], [0, 1]] };
    const r = installTable(s, small as typeof s.table, { maskPreset: "custom" });
    expect(r.tableMeta.regions).toBe(2);
    expect(r.tableMeta.signalScale).toBe(1);
    expect(r.tableMeta.maskPreset).toBe("custom");
    expect(r.view.anim.driveRegion).toBe(1);
    expect(r.view.spectra.row).toBe(1);
    expect(r.view.spectra.col).toBe(1);
  });
});
