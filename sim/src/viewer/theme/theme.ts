// Colours for canvas and WebGL (docs/plans/viewer.md 3.7). The CSS twins live in tokens.css.
//
// Validated with the dataviz skill's validate_palette.js (2026-12-17):
// - series roles reference, machine, measured, spm, pure (blue, orange, aqua, violet, magenta) on #ffffff:
//   lightness, chroma, adjacent CVD (worst 12.6) and normal-vision (worst 28.1) pass; orange, aqua, magenta sit
//   below 3:1 contrast, so every plot carries a legend with labels (relief rule).
// - scene identity colours (4 population kinds, 2 link stick classes, 2 link signs) on #e9edf0: all pass,
//   worst adjacent CVD 8.3 (green against red, link sign); inhibitory paths are also dashed (secondary encoding).
// - ramps are single-hue and monotone in lightness (blue 100 to 700; the diverging arms red and blue around a
//   grey midpoint). They are continuous scales, so the light end is allowed to recede towards the surface.

import type { PartKind, PopulationKind } from "../../contracts";

export type SeriesRole =
  | "reference"
  | "machine"
  | "measured"
  | "measuredStale"
  | "spm"
  | "pure"
  | "truth"
  | "recovered"
  | "start"
  | "aux1"
  | "aux2"
  | "aux3"
  | "aux4";

export interface SeriesStyle {
  stroke: string;
  width: number;
  dash?: number[];
  points?: boolean;
}

const BLUE = "#257de0";
const ORANGE = "#f47230";
const AQUA = "#00b894";
const YELLOW = "#f2a600";
const MAGENTA = "#ee7fac";
const GREEN = "#008a17";
const VIOLET = "#6a4ce2";
const RED = "#ec4647";

export const theme: {
  series: Record<SeriesRole, SeriesStyle>;
  partKind: Record<PartKind, string>;
  popKind: Record<PopulationKind, string>;
  stickClass: Record<"suspension" | "intrinsic" | "extrinsic", string>;
  linkSign: { excitatory: string; inhibitory: string };
  rampSequential: readonly string[];
  rampDiverging: readonly string[];
  noData: string;
  alarm: string;
  selection: string;
  sceneBackground: string;
  grid: string;
  axis: string;
  text: string;
} = {
  series: {
    reference: { stroke: BLUE, width: 2 },
    machine: { stroke: ORANGE, width: 2, dash: [7, 4] },
    measured: { stroke: AQUA, width: 1.5, points: true },
    // a measurement of an earlier design: grey and dashed, so it never looks like the current one
    measuredStale: { stroke: "#8a949c", width: 1.5, dash: [3, 4] },
    spm: { stroke: VIOLET, width: 1.5, dash: [2, 3] },
    pure: { stroke: MAGENTA, width: 1.5, dash: [9, 3, 2, 3] },
    truth: { stroke: BLUE, width: 2, points: true },
    recovered: { stroke: ORANGE, width: 2, points: true },
    start: { stroke: "#8a949c", width: 1.5, points: true },
    aux1: { stroke: BLUE, width: 2 },
    aux2: { stroke: ORANGE, width: 2 },
    aux3: { stroke: AQUA, width: 2 },
    aux4: { stroke: YELLOW, width: 2 },
  },
  // Materials rather than data: steel greys, copper for the eddy-current damper, brass for the lever.
  partKind: {
    frame: "#a9b2ba",
    mass: "#4c5862",
    stick: "#7d8892",
    damper: "#b5651d",
    follower: "#2370cd",
    sensor: "#00a888",
    driver: "#39424a",
    lever: "#a8842c",
  },
  popKind: { ss: BLUE, sp: ORANGE, ii: AQUA, dp: YELLOW },
  stickClass: { suspension: "#7d8892", intrinsic: VIOLET, extrinsic: MAGENTA },
  linkSign: { excitatory: GREEN, inhibitory: RED },
  rampSequential: ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#257de0", "#1b64be", "#1757ac", "#0f4a96", "#0e3d7e"],
  rampDiverging: ["#a51f24", "#d23537", "#ec6b6b", "#f6aaa9", "#efefef", "#9dc8f7", "#519ced", "#2370cd", "#0f4a96"],
  noData: "#d5dade",
  alarm: "#dc3c3d",
  selection: "#10171d",
  sceneBackground: "#e9edf0",
  grid: "#c5cdd4",
  axis: "#55616c",
  text: "#1a2229",
};

/** Plot chrome that is not a colour role of the plan. */
export const chrome = {
  gridLine: "#e3e7ea",
  surface: "#ffffff",
  fontUi: '12px "IBM Plex Sans", "Source Sans 3", "Segoe UI", system-ui, sans-serif',
  fontAxisLabel: '600 12px "IBM Plex Sans", "Source Sans 3", "Segoe UI", system-ui, sans-serif',
} as const;

// ------------------------------------------------------------------ colour arithmetic

export type Rgb = [number, number, number];

/** "#rrggbb" to [0..1] channels. */
export function hexToRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(c: Rgb): string {
  const b = (x: number) =>
    Math.round(Math.min(1, Math.max(0, x)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${b(c[0])}${b(c[1])}${b(c[2])}`;
}

/** Colour at position t in [0, 1] of a ramp, linear between stops in sRGB. Non-finite t gives the first stop. */
export function rampAt(ramp: readonly string[], t: number): Rgb {
  const x = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  const pos = x * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = hexToRgb(ramp[i]);
  const b = hexToRgb(ramp[i + 1]);
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function relLum(c: Rgb): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/** WCAG contrast ratio of two colours. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Ink or white, whichever reads better on `bg`. */
export function textOn(bg: Rgb): string {
  return contrastRatio(bg, hexToRgb(theme.text)) >= contrastRatio(bg, [1, 1, 1]) ? theme.text : "#ffffff";
}

/** CSS linear-gradient of a ramp, left to right. */
export function rampGradient(ramp: readonly string[]): string {
  return `linear-gradient(to right, ${ramp.map((c, i) => `${c} ${((100 * i) / (ramp.length - 1)).toFixed(1)}%`).join(", ")})`;
}
