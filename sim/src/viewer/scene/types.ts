// Narrow, generic inputs of the 3D scene (docs/plans/viewer.md 3.7, verbatim). Imports nothing from the app.
import type { PartKind, PopulationKind } from "../../contracts";

export interface ScenePart {
  id: string;
  kind: PartKind;
  nodes: number[];
  population?: number;
  link?: number;
  region?: number;
  stickClass?: "suspension" | "intrinsic" | "extrinsic";
  diameter?: number;
  length?: number;
  mass?: number; // metres, metres, kg
}
export interface SceneLink {
  index: number;
  sourcePop: number;
  targetPop: number;
  kind: "self" | "intrinsic" | "extrinsic";
  sign: 1 | -1;
}
export interface SceneInput {
  nodes: Float32Array; // [N * 3] rest positions, metres
  parts: ScenePart[];
  regions: string[];
  populations: { id: string; region: number; kind: PopulationKind }[];
  links: SceneLink[];
}
export type Motion =
  | { kind: "none" }
  | { kind: "phasor"; re: Float32Array; im: Float32Array; label: string } // [N * 3]
  | { kind: "frames"; data: Float32Array; count: number; label: string }; // [count * N * 3]
export interface ColourField {
  label: string;
  unit: string;
  values: Float64Array; // one per part, same order as SceneInput.parts; NaN = no data
  min: number;
  max: number;
  scale: "linear" | "log";
  alarmAbove?: number; // parts above this get the alarm colour
}
export interface SceneProbe {
  nodes: number;
  parts: number;
  instances: Record<PartKind, number>;
  motion: string;
  exaggeration: number;
  motionScale: number; // displayed metres per real metre
  colourLabel: string;
  viewHash: string;
  playing: boolean;
  frame: number;
  cyclesPerSecond: number;
  frameMsAvg: number;
  pixelRatio: number;
}
export interface SceneView {
  setInput(input: SceneInput): void;
  setMotion(motion: Motion): void;
  setColour(field: ColourField | null): void; // null = colour by part kind
  setExaggeration(e: number): void;
  setPlayback(p: { playing: boolean; cyclesPerSecond: number }): void;
  setShow(show: { frame: boolean; signalPaths: boolean; labels: boolean }): void;
  setSelection(partId: string | null): void;
  setInteractive(on: boolean): void; // orbit on or off (phone: off until unlocked)
  onSelect(cb: (partId: string | null) => void): void;
  onHover(cb: (partId: string | null, clientX: number, clientY: number) => void): void;
  resetCamera(): void;
  resize(): void;
  probe(): SceneProbe;
  dispose(): void;
}
