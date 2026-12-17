// Pure scene model: how each part kind is drawn, motion scaling and posing, instance matrices.
// No WebGL; runs in Node for the locked tests (docs/plans/viewer.md 4.4, 4.5; addendum G2).
import type { PartKind } from "../../contracts";
import { hashFloats, hashString } from "../kit/hash";
import { hexToRgb, rampAt, theme } from "../theme/theme";
import type { ColourField, Motion, SceneInput, ScenePart } from "./types";

export interface Segment {
  part: number;
  a: number;
  b: number;
  radius: number;
} // node indices, display radius in metres
export interface SceneModel {
  segments: Record<PartKind, Segment[]>;
  points: Record<PartKind, { part: number; node: number; size: number }[]>;
  signalPaths: { link: number; from: number; to: number; sign: 1 | -1 }[];
  diag: number;
  centre: [number, number, number];
}

export const PART_KINDS: readonly PartKind[] = ["frame", "mass", "stick", "damper", "follower", "sensor", "driver", "lever"];

/** Display sizes in metres (section 4.5). */
export const SIZES = {
  frameRadius: 0.003,
  frameCube: 0.01,
  massDefault: 0.014,
  massMin: 0.006,
  massMax: 0.04,
  steelDensity: 7850,
  stickMinRadius: 0.0004,
  stickDefaultRadius: 0.0005,
  damperBody: 0.005,
  damperRod: 0.0015,
  damperBodyShare: 0.6,
  follower: [0.016, 0.01, 0.01] as const,
  sensor: 0.004,
  driver: 0.008,
  leverRadius: 0.0015,
  leverPivot: 0.003,
} as const;

function byKind<T>(): Record<PartKind, T[]> {
  return { frame: [], mass: [], stick: [], damper: [], follower: [], sensor: [], driver: [], lever: [] };
}

/** The 12 edges of a box whose corner i = 4*ix + 2*iy + iz (contract comment on Part.nodes). */
export const BOX_EDGES: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if ([1, 2, 4].includes(i ^ j)) out.push([i, j]);
  return out;
})();

export function massSize(mass: number | undefined): number {
  if (mass === undefined || !Number.isFinite(mass) || mass <= 0) return SIZES.massDefault;
  return Math.min(SIZES.massMax, Math.max(SIZES.massMin, Math.cbrt(mass / SIZES.steelDensity)));
}

export function stickRadius(diameter: number | undefined): number {
  if (diameter === undefined || !Number.isFinite(diameter) || diameter <= 0) return SIZES.stickDefaultRadius;
  return Math.max(diameter / 2, SIZES.stickMinRadius);
}

function chain(out: Segment[], k: number, nodes: number[], radius: number): void {
  for (let i = 0; i + 1 < nodes.length; i++) out.push({ part: k, a: nodes[i], b: nodes[i + 1], radius });
}

export function buildSceneModel(input: SceneInput): SceneModel {
  const segments = byKind<Segment>();
  const points = byKind<{ part: number; node: number; size: number }>();
  const signalPaths: SceneModel["signalPaths"] = [];

  input.parts.forEach((p: ScenePart, k: number) => {
    const n = p.nodes;
    if (n.length === 0) return;
    switch (p.kind) {
      case "frame":
        if (n.length === 8) for (const [i, j] of BOX_EDGES) segments.frame.push({ part: k, a: n[i], b: n[j], radius: SIZES.frameRadius });
        else if (n.length === 1) points.frame.push({ part: k, node: n[0], size: SIZES.frameCube });
        else chain(segments.frame, k, n, SIZES.frameRadius);
        break;
      case "mass":
        points.mass.push({ part: k, node: n[0], size: massSize(p.mass) });
        break;
      case "stick":
        chain(segments.stick, k, n, stickRadius(p.diameter));
        break;
      case "damper":
        if (n.length === 1) points.damper.push({ part: k, node: n[0], size: SIZES.damperBody });
        else chain(segments.damper, k, n, SIZES.damperBody);
        break;
      case "follower":
        points.follower.push({ part: k, node: n[0], size: SIZES.follower[0] });
        break;
      case "sensor":
        points.sensor.push({ part: k, node: n[0], size: SIZES.sensor });
        break;
      case "driver":
        if (n.length === 1) points.driver.push({ part: k, node: n[0], size: SIZES.driver });
        else chain(segments.driver, k, n, SIZES.driver);
        break;
      case "lever":
        if (n.length === 1) points.lever.push({ part: k, node: n[0], size: SIZES.leverPivot });
        chain(segments.lever, k, n, SIZES.leverRadius);
        for (let i = 1; i + 1 < n.length; i++) points.lever.push({ part: k, node: n[i], size: SIZES.leverPivot });
        break;
    }
  });

  // Signal paths (G2): from the source population's mass to the follower's stage (its first node).
  const massOfPop = new Map<number, number>();
  for (const p of input.parts) if (p.kind === "mass" && p.population !== undefined && p.nodes.length > 0 && !massOfPop.has(p.population)) massOfPop.set(p.population, p.nodes[0]);
  const linkByIndex = new Map(input.links.map((l) => [l.index, l]));
  for (const p of input.parts) {
    if (p.kind !== "follower" || p.link === undefined || p.nodes.length === 0) continue;
    const link = linkByIndex.get(p.link);
    if (!link) continue;
    const from = massOfPop.get(link.sourcePop);
    if (from === undefined) continue;
    signalPaths.push({ link: p.link, from, to: p.nodes[0], sign: link.sign });
  }

  const { diag, centre } = bounds(input.nodes);
  return { segments, points, signalPaths, diag, centre };
}

/** Diagonal and centre of the bounding box of [N * 3] positions. Empty: 0 and the origin. */
export function bounds(nodes: ArrayLike<number>): { diag: number; centre: [number, number, number]; min: [number, number, number]; max: [number, number, number] } {
  const N = Math.floor(nodes.length / 3);
  if (N === 0) return { diag: 0, centre: [0, 0, 0], min: [0, 0, 0], max: [0, 0, 0] };
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < N; i++) {
    for (let d = 0; d < 3; d++) {
      const v = nodes[3 * i + d];
      if (!Number.isFinite(v)) continue;
      if (v < lo[d]) lo[d] = v;
      if (v > hi[d]) hi[d] = v;
    }
  }
  for (let d = 0; d < 3; d++) if (lo[d] > hi[d]) lo[d] = hi[d] = 0;
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  return { diag, centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], min: lo, max: hi };
}

/**
 * Should the camera be framed again for `next`? Yes when the node count changed, or when the bounding box's
 * diagonal or centre moved by more than `tol` times the diagonal of the box that was framed last (`framed`).
 * Small changes keep the user's orbit.
 */
export function needsReframe(framed: ArrayLike<number> | null, next: ArrayLike<number>, tol = 0.25): boolean {
  if (!framed || framed.length !== next.length) return true;
  const a = bounds(framed);
  const b = bounds(next);
  const ref = Math.max(a.diag, 1e-9);
  if (Math.abs(b.diag - a.diag) > tol * ref) return true;
  const shift = Math.hypot(b.centre[0] - a.centre[0], b.centre[1] - a.centre[1], b.centre[2] - a.centre[2]);
  return shift > tol * ref;
}

/** Largest node displacement in metres: complex magnitude for a phasor, over all frames for frames. */
export function maxAmplitude(motion: Motion): number {
  let best = 0;
  if (motion.kind === "phasor") {
    const n = Math.min(motion.re.length, motion.im.length);
    for (let i = 0; i + 2 < n; i += 3) {
      const s = motion.re[i] ** 2 + motion.re[i + 1] ** 2 + motion.re[i + 2] ** 2 + motion.im[i] ** 2 + motion.im[i + 1] ** 2 + motion.im[i + 2] ** 2;
      if (s > best) best = s;
    }
  } else if (motion.kind === "frames") {
    const d = motion.data;
    for (let i = 0; i + 2 < d.length; i += 3) {
      const s = d[i] ** 2 + d[i + 1] ** 2 + d[i + 2] ** 2;
      if (s > best) best = s;
    }
  }
  return Math.sqrt(best);
}

/** Displayed metres per real metre: exaggeration * 0.04 * diag / A; 0 for no motion (section 4.4). */
export function motionScale(diag: number, motion: Motion, exaggeration: number): number {
  if (motion.kind === "none") return 0;
  const A = maxAmplitude(motion);
  if (!(A > 0) || !Number.isFinite(A)) return 0;
  const s = (exaggeration * 0.04 * diag) / A;
  return Number.isFinite(s) && s !== 0 ? s : 0;
}

/**
 * Phasor: phase in radians, pose = rest + scale * (re cos(phase) - im sin(phase)).
 * Frames: `phase` is the frame position in [0, count) (wrapped); linear blend of frames floor(x) and floor(x) + 1 mod count.
 * Writes rest + scale * displacement into `out` and returns it.
 */
export function poseNodes(rest: Float32Array, motion: Motion, phase: number, scale: number, out: Float32Array): Float32Array {
  const n = Math.min(rest.length, out.length);
  if (motion.kind === "phasor" && scale !== 0) {
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    const m = Math.min(n, motion.re.length, motion.im.length);
    for (let i = 0; i < m; i++) out[i] = rest[i] + scale * (motion.re[i] * c - motion.im[i] * s);
    for (let i = m; i < n; i++) out[i] = rest[i];
    return out;
  }
  if (motion.kind === "frames" && scale !== 0 && motion.count > 0) {
    const count = motion.count;
    const per = Math.floor(motion.data.length / count);
    let x = Number.isFinite(phase) ? phase % count : 0;
    if (x < 0) x += count;
    const i0 = Math.floor(x);
    const f = x - i0;
    const i1 = (i0 + 1) % count;
    const o0 = i0 * per;
    const o1 = i1 * per;
    const m = Math.min(n, per);
    for (let i = 0; i < m; i++) out[i] = rest[i] + scale * ((1 - f) * motion.data[o0 + i] + f * motion.data[o1 + i]);
    for (let i = m; i < n; i++) out[i] = rest[i];
    return out;
  }
  for (let i = 0; i < n; i++) out[i] = rest[i];
  return out;
}

/**
 * Column-major 4x4 that maps the unit cylinder (axis +Y, height 1, radius 1, centred) onto the segment a to b:
 * translation (a + b) / 2, rotation taking +Y to (b - a) / |b - a| (shortest arc), scale (r, |b - a|, r).
 */
export function segmentMatrix(a: ArrayLike<number>, b: ArrayLike<number>, radius: number, out: Float32Array): Float32Array {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const L = Math.hypot(dx, dy, dz);
  // Rotation R with R * (0, 1, 0) = d. Columns are R's images of X, Y, Z.
  let r00 = 1;
  let r01 = 0;
  let r02 = 0;
  let r10 = 0;
  let r11 = 1;
  let r12 = 0;
  let r20 = 0;
  let r21 = 0;
  let r22 = 1;
  if (L > 0) {
    const ux = dx / L;
    const uy = dy / L;
    const uz = dz / L;
    if (uy < -1 + 1e-9) {
      // Half turn about X.
      r11 = -1;
      r22 = -1;
    } else {
      // v = Y x d = (uz, 0, -ux); R = I + [v]x + [v]x^2 / (1 + c), c = uy.
      const vx = uz;
      const vz = -ux;
      const k = 1 / (1 + uy);
      r00 = 1 - vz * vz * k;
      r01 = -vz;
      r02 = vx * vz * k;
      r10 = vz;
      r11 = 1 - (vx * vx + vz * vz) * k;
      r12 = -vx;
      r20 = vx * vz * k;
      r21 = vx;
      r22 = 1 - vx * vx * k;
    }
  }
  // column 0 = R[:,0] * r, column 1 = R[:,1] * L, column 2 = R[:,2] * r, column 3 = midpoint.
  out[0] = r00 * radius;
  out[1] = r10 * radius;
  out[2] = r20 * radius;
  out[3] = 0;
  out[4] = r01 * L;
  out[5] = r11 * L;
  out[6] = r21 * L;
  out[7] = 0;
  out[8] = r02 * radius;
  out[9] = r12 * radius;
  out[10] = r22 * radius;
  out[11] = 0;
  out[12] = (a[0] + b[0]) / 2;
  out[13] = (a[1] + b[1]) / 2;
  out[14] = (a[2] + b[2]) / 2;
  out[15] = 1;
  return out;
}

// ------------------------------------------------------------------ colours

/** Kind colour of one part with no colour field: masses by population kind, sticks by class, followers by link sign. */
export function kindColour(input: SceneInput, part: ScenePart): string {
  if (part.kind === "mass" && part.population !== undefined) {
    const pop = input.populations[part.population];
    if (pop) return theme.popKind[pop.kind];
  }
  if (part.kind === "stick" && part.stickClass) return theme.stickClass[part.stickClass];
  if (part.kind === "follower" && part.link !== undefined) {
    const link = input.links.find((l) => l.index === part.link);
    if (link) return link.sign < 0 ? theme.linkSign.inhibitory : theme.linkSign.excitatory;
  }
  return theme.partKind[part.kind];
}

/** Position of a value on a colour field's scale, in [0, 1]; NaN when the value has no place on it. */
export function fieldPosition(field: ColourField, v: number): number {
  if (!Number.isFinite(v)) return NaN;
  if (field.scale === "log") {
    if (v <= 0 || !(field.min > 0) || !(field.max > 0)) return NaN;
    const lo = Math.log(field.min);
    const hi = Math.log(field.max);
    return hi > lo ? Math.min(1, Math.max(0, (Math.log(v) - lo) / (hi - lo))) : 1;
  }
  return field.max > field.min ? Math.min(1, Math.max(0, (v - field.min) / (field.max - field.min))) : 1;
}

/** One RGB triple per part, [P * 3] in [0, 1]. The selected part takes the selection colour. */
export function partColours(input: SceneInput, field: ColourField | null, selected: string | null): Float32Array {
  const out = new Float32Array(input.parts.length * 3);
  const noData = hexToRgb(theme.noData);
  const alarm = hexToRgb(theme.alarm);
  const sel = hexToRgb(theme.selection);
  const usable = field !== null && field.values.length === input.parts.length;
  input.parts.forEach((p, k) => {
    let c: [number, number, number];
    if (selected !== null && p.id === selected) c = sel;
    else if (usable) {
      const v = field.values[k];
      if (!Number.isFinite(v)) c = noData;
      else if (field.alarmAbove !== undefined && v > field.alarmAbove) c = alarm;
      else {
        const t = fieldPosition(field, v);
        c = Number.isNaN(t) ? noData : rampAt(theme.rampSequential, t);
      }
    } else c = hexToRgb(kindColour(input, p));
    out[3 * k] = c[0];
    out[3 * k + 1] = c[1];
    out[3 * k + 2] = c[2];
  });
  return out;
}

// ------------------------------------------------------------------ probes and helpers

/** The view hash of section 4.5. Does not depend on the running animation time. */
export function viewHashOf(p: {
  motionLabel: string;
  exaggeration: number;
  show: { frame: boolean; signalPaths: boolean; labels: boolean };
  colourLabel: string;
  colours: ArrayLike<number>;
  poseA: ArrayLike<number>;
  poseB: ArrayLike<number>;
}): string {
  return hashString(
    [
      p.motionLabel,
      String(p.exaggeration),
      `${p.show.frame ? 1 : 0}${p.show.signalPaths ? 1 : 0}${p.show.labels ? 1 : 0}`,
      p.colourLabel,
      hashFloats(p.colours),
      hashFloats(p.poseA),
      hashFloats(p.poseB),
    ].join("|"),
  );
}

/** The two reference phases of the view hash: 0 and pi/2 for a phasor; the first and the middle frame for frames. */
export function referencePhases(motion: Motion): [number, number] {
  if (motion.kind === "frames") return [0, Math.floor(motion.count / 2)];
  return [0, Math.PI / 2];
}

/** Largest round length (1, 2 or 5 times a power of ten) not above `target`. */
export function niceLength(target: number): number {
  if (!(target > 0) || !Number.isFinite(target)) return 0;
  const p = 10 ** Math.floor(Math.log10(target));
  const m = target / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

/** Centroid of each region's mass nodes in `pose` (falls back to every part of the region). NaN when none. */
export function regionCentroids(input: SceneInput, pose: ArrayLike<number>): [number, number, number][] {
  const sums = input.regions.map(() => [0, 0, 0, 0]);
  const add = (r: number, node: number) => {
    const s = sums[r];
    if (!s || 3 * node + 2 >= pose.length) return;
    s[0] += pose[3 * node];
    s[1] += pose[3 * node + 1];
    s[2] += pose[3 * node + 2];
    s[3] += 1;
  };
  for (const p of input.parts) {
    if (p.kind !== "mass" || p.nodes.length === 0) continue;
    const r = p.region ?? (p.population !== undefined ? input.populations[p.population]?.region : undefined);
    if (r !== undefined) add(r, p.nodes[0]);
  }
  for (let r = 0; r < sums.length; r++) {
    if (sums[r][3] > 0) continue;
    for (const p of input.parts) if (p.region === r) for (const n of p.nodes) add(r, n);
  }
  return sums.map((s) => (s[3] > 0 ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : [NaN, NaN, NaN]));
}

/** Short caption for the motion shown, with the real amplitude (section 4.4). */
export function motionCaption(motion: Motion, scale: number, formatScale: (s: number) => string, formatTravel: (m: number) => string): string {
  if (motion.kind === "none") return "No motion shown";
  if (/^mode/i.test(motion.label)) return `${motion.label}: mode shape, arbitrary amplitude`;
  const A = maxAmplitude(motion);
  // scale 0 has two causes: nothing moves (for example a machine that could not be built), or exaggeration 0
  if (!(A > 0) || !Number.isFinite(A)) return `${motion.label}: no motion (every displacement is zero)`;
  if (scale === 0) return `${motion.label}: motion hidden (exaggeration 0)`;
  return `${motion.label}: motion x ${formatScale(scale)} (real travel at most ${formatTravel(A)})`;
}
