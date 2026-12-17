// Mask presets for N regions (plan D7). Masks are [target][source]; backward = transpose of forward.
import type { MaskPreset } from "./types";

const PRESETS: readonly MaskPreset[] = ["H1", "chain", "hub", "full"];

/**
 * Forward links (1-based, source -> target):
 *   H1:    s -> N for s = 1..N-2, and N -> N-1  (N = 4: 1->4, 2->4, 4->3, the paper's)
 *   chain: i -> i+1 for i = 1..N-1
 *   hub:   i -> N for i = 1..N-1
 *   full:  every ordered pair s != t
 */
export function maskPreset(regions: number, preset: MaskPreset): { forward: boolean[][]; backward: boolean[][] } {
  if (!Number.isInteger(regions) || regions < 1) throw new RangeError(`maskPreset: regions must be an integer >= 1, got ${regions}`);
  if (!PRESETS.includes(preset)) throw new RangeError(`maskPreset: unknown preset ${String(preset)}`);
  const n = regions;
  const forward = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  if (preset === "H1") {
    for (let s = 0; s <= n - 3; s++) forward[n - 1][s] = true;
    if (n >= 2) forward[n - 2][n - 1] = true;
  } else if (preset === "chain") {
    for (let i = 0; i <= n - 2; i++) forward[i + 1][i] = true;
  } else if (preset === "hub") {
    for (let i = 0; i <= n - 2; i++) forward[n - 1][i] = true;
  } else {
    for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) forward[t][s] = t !== s;
  }
  const backward = Array.from({ length: n }, (_, t) => Array.from({ length: n }, (_, s) => forward[s][t]));
  return { forward, backward };
}
