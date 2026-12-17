// Default state and table installation (docs/plans/viewer.md 3.1).
import type { DcmTable } from "../../contracts";
import type { DefaultsView } from "../worker/protocol";
import type { AppState, TableMeta, ViewState } from "./types";
import { cloneTable } from "./tableOps";

export function defaultView(): ViewState {
  return {
    anim: { source: "harmonic", freqHz: 10, driveRegion: 0, modeIndex: 0, playing: true, cyclesPerSecond: 1 },
    exaggeration: 1,
    colourBy: "kind",
    show: { frame: true, signalPaths: true, labels: true },
    spectra: { quantity: "csd", row: 0, col: 0, overlaySpm: false, overlayPure: false, overlayMeasured: true },
    autoMeasure: false,
    lastFiniteBandwidthHz: 2000,
    activePanel: "spectra",
    selectedPart: null,
  };
}

export function defaultState(d: DefaultsView): AppState {
  const table = cloneTable(d.table);
  return {
    schema: 1,
    table,
    tableMeta: {
      regions: table.regions.length,
      maskPreset: "H1",
      gainPreset: "spm-default",
      baseL: table.L.map((r) => r.slice()),
      signalScale: 1,
      randomSeed: 1,
    },
    design: structuredClone(d.design),
    rig: structuredClone(d.rig),
    view: defaultView(),
  };
}

function clampIndex(i: number, n: number): number {
  return Math.max(0, Math.min(n - 1, Math.round(i)));
}

/** Installs a new table: sets tableMeta.regions, baseL = table.L, signalScale = 1; clamps view.anim.driveRegion, view.spectra.row, view.spectra.col. */
export function installTable(state: AppState, table: DcmTable, meta?: Partial<Pick<TableMeta, "maskPreset" | "gainPreset">>): AppState {
  const t = cloneTable(table);
  const n = t.regions.length;
  const M = t.L.length;
  return {
    ...state,
    table: t,
    tableMeta: {
      ...state.tableMeta,
      regions: n,
      maskPreset: meta?.maskPreset ?? state.tableMeta.maskPreset,
      gainPreset: meta?.gainPreset ?? state.tableMeta.gainPreset,
      baseL: t.L.map((r) => r.slice()),
      signalScale: 1,
    },
    view: {
      ...state.view,
      anim: { ...state.view.anim, driveRegion: clampIndex(state.view.anim.driveRegion, n) },
      spectra: { ...state.view.spectra, row: clampIndex(state.view.spectra.row, M), col: clampIndex(state.view.spectra.col, M) },
    },
  };
}
