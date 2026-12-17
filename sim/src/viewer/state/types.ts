import type { DcmTable, DesignParams, RigConfig } from "../../contracts";

export type MaskPreset = "H1" | "chain" | "hub" | "full";
export type GainPreset = "spm-default" | "planted" | "random";
export type AnimSource = "harmonic" | "mode" | "trajectory" | "off";
export type ColourBy = "kind" | "stress" | "energy" | "displacement";
export type SpectraQuantity = "csd" | "transfer" | "coherence";

export interface TableMeta {
  regions: number;
  maskPreset: MaskPreset | "custom";
  gainPreset: GainPreset | "custom";
  /** Lead field of the table as delivered by defaultTable or an import, before the signal-scale slider. */
  baseL: number[][];
  signalScale: number;
  randomSeed: number;
}

export interface ViewState {
  anim: { source: AnimSource; freqHz: number; driveRegion: number; modeIndex: number; playing: boolean; cyclesPerSecond: number };
  exaggeration: number;
  colourBy: ColourBy;
  show: { frame: boolean; signalPaths: boolean; labels: boolean };
  spectra: { quantity: SpectraQuantity; row: number; col: number; overlaySpm: boolean; overlayPure: boolean; overlayMeasured: boolean };
  autoMeasure: boolean;
  lastFiniteBandwidthHz: number;
  activePanel: string;
  selectedPart: string | null;
}

/** The single state object. Everything the user can set lives here and nowhere else. */
export interface AppState {
  schema: 1;
  table: DcmTable;
  tableMeta: TableMeta;
  design: DesignParams;
  rig: RigConfig;
  view: ViewState;
}

export type Domain = "table" | "design" | "rig" | "view";
