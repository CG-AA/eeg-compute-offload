import { describe, expect, it } from "vitest";
import { hexToRgb, theme } from "../theme/theme";
import {
  BOX_EDGES,
  bounds,
  buildSceneModel,
  fieldPosition,
  massSize,
  maxAmplitude,
  motionCaption,
  motionScale,
  needsReframe,
  niceLength,
  partColours,
  poseNodes,
  referencePhases,
  regionCentroids,
  segmentMatrix,
  stickRadius,
  viewHashOf,
} from "./model";
import type { ColourField, Motion, SceneInput } from "./types";

function apply(m: Float32Array, v: [number, number, number, number]): number[] {
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) out[i] += m[j * 4 + i] * v[j];
  return out;
}

/** Two regions; every part kind once or more; links of both signs. */
function fixture(): SceneInput {
  const nodes: number[] = [];
  const add = (x: number, y: number, z: number) => (nodes.push(x, y, z), nodes.length / 3 - 1);
  const m0 = add(0, 0.1, 0);
  const m1 = add(0.2, 0.1, 0);
  const sMid = add(0.05, 0.12, 0);
  const sEnd = add(0.1, 0.1, 0);
  const stage0 = add(0.15, 0.1, 0.02);
  const mount0 = add(0.15, 0.1, 0.05);
  const stage1 = add(0.05, 0.1, 0.02);
  const lev = add(0.1, 0.13, 0);
  const box: number[] = [];
  for (let i = 0; i < 8; i++) box.push(add(((i >> 2) & 1) * 0.3 - 0.05, ((i >> 1) & 1) * 0.2, (i & 1) * 0.1 - 0.05));
  const d0 = add(0, 0.07, 0);
  return {
    nodes: Float32Array.from(nodes),
    parts: [
      { id: "m0", kind: "mass", nodes: [m0], population: 0, region: 0, mass: 0.02 },
      { id: "m1", kind: "mass", nodes: [m1], population: 1, region: 1 },
      { id: "sus", kind: "stick", nodes: [m0, sMid, sEnd], population: 0, stickClass: "suspension", diameter: 0.001 },
      { id: "f0", kind: "follower", nodes: [stage0, mount0, m0], link: 0 },
      { id: "f1", kind: "follower", nodes: [stage1], link: 1 },
      { id: "f2", kind: "follower", nodes: [stage1] },
      { id: "l0", kind: "stick", nodes: [stage0, m1], link: 0, stickClass: "extrinsic" },
      { id: "lev", kind: "lever", nodes: [m0, lev, stage0] },
      { id: "frame", kind: "frame", nodes: box },
      { id: "post", kind: "frame", nodes: [box[0], box[2]] },
      { id: "foot", kind: "frame", nodes: [box[1]] },
      { id: "dmp", kind: "damper", nodes: [m0, d0] },
      { id: "dmp1", kind: "damper", nodes: [m1] },
      { id: "sen", kind: "sensor", nodes: [m1] },
      { id: "drv", kind: "driver", nodes: [d0, m0] },
      { id: "drv1", kind: "driver", nodes: [m1] },
      { id: "empty", kind: "stick", nodes: [] },
    ],
    regions: ["R1", "R2"],
    populations: [
      { id: "r1.sp", region: 0, kind: "sp" },
      { id: "r2.ss", region: 1, kind: "ss" },
    ],
    links: [
      { index: 0, sourcePop: 0, targetPop: 1, kind: "extrinsic", sign: 1 },
      { index: 1, sourcePop: 1, targetPop: 0, kind: "extrinsic", sign: -1 },
    ],
  };
}

describe("buildSceneModel", () => {
  const input = fixture();
  const m = buildSceneModel(input);

  it("box edges are the 12 pairs differing in one bit", () => {
    expect(BOX_EDGES).toHaveLength(12);
    for (const [i, j] of BOX_EDGES) expect([1, 2, 4]).toContain(i ^ j);
  });

  it("draws each kind by its rule", () => {
    expect(m.segments.stick.filter((s) => s.part === 2)).toHaveLength(2);
    expect(m.segments.stick.filter((s) => s.part === 6)).toHaveLength(1);
    expect(m.segments.frame.filter((s) => s.part === 8)).toHaveLength(12);
    expect(m.segments.frame.filter((s) => s.part === 9)).toHaveLength(1);
    expect(m.points.frame).toEqual([{ part: 10, node: input.parts[10].nodes[0], size: 0.01 }]);
    expect(m.segments.lever).toHaveLength(2);
    expect(m.points.lever.map((p) => p.node)).toEqual([input.parts[7].nodes[1]]);
    expect(m.segments.damper).toHaveLength(1);
    expect(m.points.damper).toHaveLength(1);
    expect(m.segments.driver).toHaveLength(1);
    expect(m.points.driver).toHaveLength(1);
    expect(m.points.sensor).toHaveLength(1);
    expect(m.points.follower.map((p) => p.node)).toEqual([input.parts[3].nodes[0], input.parts[4].nodes[0], input.parts[5].nodes[0]]);
    expect(m.points.mass.map((p) => p.size)).toEqual([massSize(0.02), 0.014]);
  });

  it("signal paths run from the source mass to the follower stage, one per linked follower", () => {
    expect(m.signalPaths).toEqual([
      { link: 0, from: 0, to: input.parts[3].nodes[0], sign: 1 },
      { link: 1, from: 1, to: input.parts[4].nodes[0], sign: -1 },
    ]);
  });

  it("sizes follow section 4.5", () => {
    expect(massSize(0.02)).toBeCloseTo(Math.cbrt(0.02 / 7850), 12);
    expect(massSize(1e-6)).toBe(0.006);
    expect(massSize(100)).toBe(0.04);
    expect(stickRadius(0.002)).toBe(0.001);
    expect(stickRadius(0.0002)).toBe(0.0004);
    expect(stickRadius(undefined)).toBe(0.0005);
  });

  it("bounds", () => {
    const b = bounds(Float32Array.of(0, 0, 0, 3, 4, 0));
    expect(b.diag).toBeCloseTo(5, 6);
    expect(b.centre).toEqual([1.5, 2, 0]);
    expect(bounds(new Float32Array(0)).diag).toBe(0);
  });
});

describe("motion", () => {
  it("motionScale makes the largest motion exaggeration * 4 % of the diagonal", () => {
    const re = Float32Array.of(0.003, 0.004, 0, 0, 0, 0);
    const im = new Float32Array(6);
    const mo: Motion = { kind: "phasor", re, im, label: "x" };
    expect(maxAmplitude(mo)).toBeCloseTo(0.005, 9);
    // re is float32, so the amplitude carries float32 rounding
    expect(motionScale(2, mo, 1) * maxAmplitude(mo)).toBeCloseTo(0.08, 12);
    expect(motionScale(2, { kind: "phasor", re: new Float32Array(6), im: new Float32Array(6), label: "z" }, 1)).toBe(0);
  });

  it("poseNodes wraps frame positions and copies rest for no motion", () => {
    const rest = Float32Array.of(1, 2, 3);
    const frames: Motion = { kind: "frames", data: Float32Array.of(0, 0, 0, 1, 0, 0), count: 2, label: "t" };
    const out = new Float32Array(3);
    expect(Array.from(poseNodes(rest, frames, 1.5, 1, out))).toEqual([1.5, 2, 3]);
    expect(Array.from(poseNodes(rest, frames, -0.5, 1, out))).toEqual([1.5, 2, 3]);
    expect(Array.from(poseNodes(rest, { kind: "none" }, 0, 1, out))).toEqual([1, 2, 3]);
    expect(referencePhases(frames)).toEqual([0, 1]);
  });

  it("captions state the truth", () => {
    const mo: Motion = { kind: "phasor", re: Float32Array.of(2.3e-6, 0, 0), im: new Float32Array(3), label: "Harmonic at 10 Hz" };
    expect(motionCaption(mo, 12400, String, (m) => `${m * 1e6} um`)).toContain("12400");
    expect(motionCaption({ ...mo, label: "mode 2" }, 5, String, String)).toContain("arbitrary amplitude");
    expect(motionCaption({ kind: "none" }, 0, String, String)).toBe("No motion shown");
    // a machine that does not move (zero stand-in) is not "hidden by exaggeration 0" (acceptance finding)
    const still: Motion = { kind: "phasor", re: new Float32Array(3), im: new Float32Array(3), label: "harmonic" };
    expect(motionCaption(still, 0, String, String)).toBe("harmonic: no motion (every displacement is zero)");
    expect(motionCaption(mo, 0, String, String)).toBe("Harmonic at 10 Hz: motion hidden (exaggeration 0)");
  });
});

describe("segmentMatrix", () => {
  it("maps the unit cylinder onto the segment for many directions", () => {
    const out = new Float32Array(16);
    for (let k = 0; k < 50; k++) {
      const a: [number, number, number] = [Math.sin(k), Math.cos(3 * k), Math.sin(7 * k) * 0.5];
      const b: [number, number, number] = [Math.cos(k * 1.3), Math.sin(k * 0.7), Math.cos(5 * k)];
      if (k === 10) b.splice(0, 3, a[0], a[1] - 0.3, a[2]); // straight down
      segmentMatrix(a, b, 0.01, out);
      const pa = apply(out, [0, -0.5, 0, 1]);
      const pb = apply(out, [0, 0.5, 0, 1]);
      for (let i = 0; i < 3; i++) {
        expect(pa[i]).toBeCloseTo(a[i], 5);
        expect(pb[i]).toBeCloseTo(b[i], 5);
      }
      const ex = apply(out, [1, 0, 0, 0]);
      const ey = apply(out, [0, 1, 0, 0]);
      const ez = apply(out, [0, 0, 1, 0]);
      expect(Math.hypot(...ex)).toBeCloseTo(0.01, 6);
      expect(Math.hypot(...ez)).toBeCloseTo(0.01, 6);
      // orthogonal axes, right-handed
      expect(ex[0] * ey[0] + ex[1] * ey[1] + ex[2] * ey[2]).toBeCloseTo(0, 6);
      expect(ex[0] * ez[0] + ex[1] * ez[1] + ex[2] * ez[2]).toBeCloseTo(0, 6);
      const cross = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]];
      expect(cross[0] * ez[0] + cross[1] * ez[1] + cross[2] * ez[2]).toBeGreaterThan(0);
    }
  });

  it("a zero-length segment has scale 0 along Y", () => {
    const out = segmentMatrix([1, 2, 3], [1, 2, 3], 0.5, new Float32Array(16));
    expect([out[4], out[5], out[6]]).toEqual([0, 0, 0]);
    expect([out[12], out[13], out[14]]).toEqual([1, 2, 3]);
  });
});

describe("colours and probes", () => {
  const input = fixture();

  it("kind colours: masses by population kind, sticks by class, followers by link sign", () => {
    const c = partColours(input, null, null);
    const at = (k: number) => Array.from(c.slice(3 * k, 3 * k + 3));
    const near = (a: number[], hex: string) => hexToRgb(hex).forEach((v, i) => expect(a[i]).toBeCloseTo(v, 5));
    near(at(0), theme.popKind.sp);
    near(at(1), theme.popKind.ss);
    near(at(2), theme.stickClass.suspension);
    near(at(3), theme.linkSign.excitatory);
    near(at(4), theme.linkSign.inhibitory);
    near(at(5), theme.partKind.follower);
    near(at(11), theme.partKind.damper);
    const sel = partColours(input, null, "m1");
    near(Array.from(sel.slice(3, 6)), theme.selection);
  });

  it("colour fields: ramp ends, no data and alarm", () => {
    const values = new Float64Array(input.parts.length).fill(NaN);
    values[0] = 0;
    values[1] = 10;
    values[2] = 20;
    const field: ColourField = { label: "Stress", unit: "MPa", values, min: 0, max: 10, scale: "linear", alarmAbove: 15 };
    const c = partColours(input, field, null);
    const near = (k: number, hex: string) => hexToRgb(hex).forEach((v, i) => expect(c[3 * k + i]).toBeCloseTo(v, 5));
    near(0, theme.rampSequential[0]);
    near(1, theme.rampSequential[theme.rampSequential.length - 1]);
    near(2, theme.alarm);
    near(3, theme.noData);
    expect(fieldPosition({ ...field, scale: "log", min: 1, max: 100 }, 10)).toBeCloseTo(0.5, 12);
    expect(fieldPosition({ ...field, scale: "log", min: 1, max: 100 }, 0)).toBeNaN();
  });

  it("view hash changes with every input it covers", () => {
    const base = {
      motionLabel: "a",
      exaggeration: 1,
      show: { frame: true, signalPaths: true, labels: true },
      colourLabel: "kind",
      colours: [1, 2],
      poseA: [0],
      poseB: [1],
    };
    const h = viewHashOf(base);
    expect(viewHashOf({ ...base })).toBe(h);
    expect(viewHashOf({ ...base, exaggeration: 2 })).not.toBe(h);
    expect(viewHashOf({ ...base, show: { ...base.show, labels: false } })).not.toBe(h);
    expect(viewHashOf({ ...base, colourLabel: "Stress" })).not.toBe(h);
    expect(viewHashOf({ ...base, poseB: [2] })).not.toBe(h);
  });

  it("region centroids and nice lengths", () => {
    const c = regionCentroids(input, input.nodes);
    expect(c[0][0]).toBeCloseTo(0, 6);
    expect(c[1][0]).toBeCloseTo(0.2, 6);
    expect(niceLength(0.07)).toBeCloseTo(0.05, 12);
    expect(niceLength(0.0031)).toBeCloseTo(0.002, 12);
    expect(niceLength(1)).toBe(1);
    expect(niceLength(0)).toBe(0);
  });
});

describe("camera re-framing (needsReframe)", () => {
  const box = (sx: number, sy: number, sz: number, c: [number, number, number] = [0, 0, 0]) =>
    Float32Array.from([c[0] - sx / 2, c[1] - sy / 2, c[2] - sz / 2, c[0] + sx / 2, c[1] + sy / 2, c[2] + sz / 2, c[0], c[1], c[2]]);
  it("frames the first input and any change of node count", () => {
    expect(needsReframe(null, box(1, 1, 1))).toBe(true);
    expect(needsReframe(box(1, 1, 1), box(1, 1, 1).subarray(0, 6))).toBe(true);
  });
  it("keeps the orbit for small changes", () => {
    expect(needsReframe(box(1.31, 1.05, 1), box(1.31, 1.05, 1))).toBe(false);
    expect(needsReframe(box(1.31, 1.05, 1), box(1.4, 1.1, 1))).toBe(false);
    expect(needsReframe(box(1, 1, 1), box(1, 1, 1, [0.1, 0, 0]))).toBe(false);
  });
  it("re-frames when the real machine rescales its geometry (same node count)", () => {
    // stick diameter 0.8 to 1.6 mm on the real backend: x span 1.31 to 3.39 m, y span 1.05 to 4.11 m
    expect(needsReframe(box(1.31, 1.05, 1), box(3.39, 4.11, 1))).toBe(true);
    // a large shift of the centre with the same size
    expect(needsReframe(box(1, 1, 1), box(1, 1, 1, [1, 0, 0]))).toBe(true);
  });
});
