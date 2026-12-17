// VA12 (criterion V1): the pure scene model. docs/plans/viewer.md 3.7, 4.4, 4.5 and 6.1, with addendum G2
// (sticks with interior nodes are polylines; a follower is drawn at its first node and its signal path runs
// from the source mass, its third node; a frame with 8 nodes is the 12 edges of a box; the mock has all three).
import { beforeAll, describe, expect, it } from "vitest";
import type { PartKind } from "../../../src/contracts";
import { toSceneInput } from "../../../src/viewer/app/sceneInput";
import { buildSceneModel, maxAmplitude, motionScale, poseNodes, segmentMatrix } from "../../../src/viewer/scene/model";
import type { Motion, SceneInput, ScenePart } from "../../../src/viewer/scene/types";
import { defaultState } from "../../../src/viewer/state/defaults";
import { createLiveClient } from "../../../src/viewer/worker/client";
import type { MachineView } from "../../../src/viewer/worker/protocol";
import { defaultsOf, liveInput, loopback, mock, payloadOf, submitAndSettle } from "./util";

/** The 12 edges of a box whose corner i = 4*ix + 2*iy + iz (contract comment on Part.nodes, addendum E3). */
function boxEdges(): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if ([1, 2, 4].includes(i ^ j)) out.push([i, j]);
  return out;
}

function pairKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function expectedSegments(p: ScenePart): string[] {
  if (p.kind === "frame" && p.nodes.length === 8) return boxEdges().map(([i, j]) => pairKey(p.nodes[i], p.nodes[j])).sort();
  const out: string[] = [];
  for (let k = 0; k + 1 < p.nodes.length; k++) out.push(pairKey(p.nodes[k], p.nodes[k + 1]));
  return out.sort();
}

function segmentsOf(model: ReturnType<typeof buildSceneModel>, kind: PartKind, part: number): string[] {
  return model.segments[kind]
    .filter((s) => s.part === part)
    .map((s) => pairKey(s.a, s.b))
    .sort();
}

/** Checks every rule of 4.5 (as amended by G2) that a scene model must satisfy for `input`. */
function checkModel(input: SceneInput): void {
  const model = buildSceneModel(input);
  const parts = input.parts;
  for (const kind of ["stick", "frame", "lever"] as const) {
    let total = 0;
    parts.forEach((p, k) => {
      if (p.kind !== kind) return;
      if (kind === "frame" && p.nodes.length < 2) return;
      const want = expectedSegments(p);
      total += want.length;
      expect(segmentsOf(model, kind, k), `${kind} ${p.id} segments`).toEqual(want);
    });
    expect(model.segments[kind].length, `${kind} segment total`).toBe(total);
  }
  const drivers2 = parts.map((p, k) => [p, k] as const).filter(([p]) => p.kind === "driver" && p.nodes.length === 2);
  for (const [p, k] of drivers2) expect(segmentsOf(model, "driver", k), `driver ${p.id}`).toEqual([pairKey(p.nodes[0], p.nodes[1])]);

  for (const kind of ["mass", "follower", "sensor"] as const) {
    const want = parts
      .map((p, k) => [p, k] as const)
      .filter(([p]) => p.kind === kind)
      .map(([p, k]) => `${k}@${p.nodes[0]}`)
      .sort();
    const got = model.points[kind].map((q) => `${q.part}@${q.node}`).sort();
    expect(got, `${kind} points at the first node (G2 for followers)`).toEqual(want);
  }

  const expectedPaths: string[] = [];
  for (const p of parts) {
    if (p.kind !== "follower" || p.link === undefined) continue;
    const link = input.links.find((l) => l.index === p.link);
    if (!link) continue;
    const mass = parts.find((q) => q.kind === "mass" && q.population === link.sourcePop);
    if (!mass) continue;
    if (p.nodes.length === 3) expect(p.nodes[2], `follower ${p.id}: third node is the source mass (G2)`).toBe(mass.nodes[0]);
    expectedPaths.push(`${p.link}:${mass.nodes[0]}->${p.nodes[0]}:${link.sign}`);
  }
  const gotPaths = model.signalPaths.map((s) => `${s.link}:${s.from}->${s.to}:${s.sign}`);
  expect(gotPaths.sort(), "one signal path per follower with a link, source mass to stage").toEqual(expectedPaths.sort());
}

let machine: MachineView;

beforeAll(async () => {
  const backend = mock();
  const state = defaultState(await defaultsOf(backend));
  const rec = loopback(backend, "live");
  const client = createLiveClient(() => rec.transport);
  try {
    const run = await submitAndSettle(client, rec, liveInput(state, 1));
    const m = payloadOf(run, "machine");
    if (!m) throw new Error("no machine stage");
    machine = m;
  } finally {
    client.dispose();
  }
});

describe("VA12 scene model on the mock machine (V1)", () => {
  it("the mock has the G2 shapes: a stick with interior nodes, a 3-node follower, an 8-node frame", () => {
    expect(machine.parts.some((p) => p.kind === "stick" && (p.props.interiorCount ?? 0) > 0)).toBe(true);
    expect(machine.parts.some((p) => p.kind === "follower" && p.nodes.length === 3)).toBe(true);
    expect(machine.parts.some((p) => p.kind === "frame" && p.nodes.length === 8)).toBe(true);
    for (const p of machine.parts) if (p.kind === "stick") expect(p.nodes.length, `${p.id}: a stick lists its two ends`).toBe(2);
  });

  it("toSceneInput keeps the part order and expands stick interior nodes into a polyline", () => {
    const si = toSceneInput(machine);
    expect(si.nodes.length).toBe(machine.nodes.length);
    expect(si.parts.map((p) => p.id)).toEqual(machine.parts.map((p) => p.id));
    expect(si.regions).toEqual(machine.regions);
    machine.parts.forEach((p, k) => {
      const sp = si.parts[k];
      expect(sp.kind).toBe(p.kind);
      if (p.kind === "stick") {
        const ic = p.props.interiorCount ?? 0;
        const s = p.props.interiorStart ?? 0;
        const want = [p.nodes[0], ...Array.from({ length: ic }, (_v, i) => s + i), p.nodes[1]];
        expect(sp.nodes, `${p.id} polyline`).toEqual(want);
        expect(sp.stickClass).toBe(p.stickClass);
      } else {
        expect(sp.nodes).toEqual(p.nodes);
      }
    });
    for (const p of machine.parts) {
      if (p.kind === "follower" && p.link !== undefined) expect(si.links.some((l) => l.index === p.link), `link ${p.link} of ${p.id}`).toBe(true);
    }
    si.links.forEach((l) => {
      const src = machine.links[l.index];
      expect(src, `link index ${l.index}`).toBeDefined();
      expect(l.sourcePop).toBe(src.source);
      expect(l.targetPop).toBe(src.target);
      expect(l.sign).toBe(src.rate0 < 0 ? -1 : 1);
    });
  });

  it("segment, point and signal-path rules hold for every part", () => {
    const si = toSceneInput(machine);
    checkModel(si);
    const followersWithLink = si.parts.filter((p) => p.kind === "follower" && p.link !== undefined).length;
    expect(buildSceneModel(si).signalPaths.length).toBe(followersWithLink);
  });
});

describe("VA12 scene model on hand fixtures (V1)", () => {
  it("a stick with 3 nodes gives 2 segments", () => {
    const input: SceneInput = {
      nodes: Float32Array.of(0, 0, 0, 0.05, 0.01, 0, 0.1, 0, 0),
      parts: [{ id: "s", kind: "stick", nodes: [0, 1, 2], diameter: 0.001 }],
      regions: ["R1"],
      populations: [],
      links: [],
    };
    const m = buildSceneModel(input);
    expect(m.segments.stick.length).toBe(2);
    checkModel(input);
  });

  it("an 8-node frame is a box of 12 edges; a 3-node follower sits at its stage with a path from the source mass", () => {
    const corners: number[] = [];
    for (let i = 0; i < 8; i++) corners.push(((i >> 2) & 1) * 0.4, ((i >> 1) & 1) * 0.3, (i & 1) * 0.2);
    // node 8: source mass, node 9: target mass, node 10: stage, node 11: stage mount
    const nodes = Float32Array.from([...corners, 0.1, 0.1, 0.1, 0.3, 0.1, 0.1, 0.25, 0.15, 0.1, 0.25, 0.2, 0.1]);
    const input: SceneInput = {
      nodes,
      parts: [
        { id: "frame", kind: "frame", nodes: [0, 1, 2, 3, 4, 5, 6, 7] },
        { id: "m.src", kind: "mass", nodes: [8], population: 0, region: 0, mass: 0.02 },
        { id: "m.tgt", kind: "mass", nodes: [9], population: 1, region: 1, mass: 0.02 },
        { id: "fol.0", kind: "follower", nodes: [10, 11, 8], link: 0 },
        { id: "lnk.0", kind: "stick", nodes: [10, 9], link: 0, stickClass: "extrinsic", diameter: 0.0006 },
      ],
      regions: ["R1", "R2"],
      populations: [
        { id: "r1.sp", region: 0, kind: "sp" },
        { id: "r2.ss", region: 1, kind: "ss" },
      ],
      links: [{ index: 0, sourcePop: 0, targetPop: 1, kind: "extrinsic", sign: -1 }],
    };
    const m = buildSceneModel(input);
    expect(m.segments.frame.length).toBe(12);
    expect(m.signalPaths).toEqual([{ link: 0, from: 8, to: 10, sign: -1 }]);
    expect(m.points.follower.map((p) => p.node)).toEqual([10]);
    checkModel(input);
  });
});

describe("VA12 motion", () => {
  const N = 3;
  const re = Float32Array.of(0.001, 0, 0, 0, 0.002, 0, 0, 0, 0.0005);
  const im = Float32Array.of(0, 0.001, 0, 0, 0.0015, 0, 0.003, 0, 0);
  const phasor: Motion = { kind: "phasor", re, im, label: "test" };
  let A = 0;
  for (let n = 0; n < N; n++) {
    let s = 0;
    for (let d = 0; d < 3; d++) s += re[3 * n + d] ** 2 + im[3 * n + d] ** 2;
    A = Math.max(A, Math.sqrt(s));
  }

  it("motionScale * A = exaggeration * 0.04 * diag; 0 for none and for exaggeration 0", () => {
    expect(Math.abs(maxAmplitude(phasor) - A) / A).toBeLessThanOrEqual(1e-6);
    const diag = 0.5;
    const e = 1.7;
    const s = motionScale(diag, phasor, e);
    expect(Math.abs(s * A - e * 0.04 * diag) / (e * 0.04 * diag)).toBeLessThanOrEqual(1e-6);
    expect(motionScale(diag, { kind: "none" }, e)).toBe(0);
    expect(motionScale(diag, phasor, 0)).toBe(0);
  });

  it("frames: maxAmplitude is the largest node displacement over all frames", () => {
    const data = Float32Array.of(0, 0, 0, 0.001, 0, 0, 0, 0, 0, 0, 0.003, 0.004, 0, 0, 0, 0, 0, 0);
    const frames: Motion = { kind: "frames", data, count: 2, label: "trace" };
    expect(Math.abs(maxAmplitude(frames) - 0.005) / 0.005).toBeLessThanOrEqual(1e-6);
  });

  it("poseNodes phasor: phase 0 gives rest + s re, phase pi/2 gives rest - s im", () => {
    const rest = Float32Array.of(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9);
    const s = 25;
    const p0 = poseNodes(rest, phasor, 0, s, new Float32Array(9));
    const p90 = poseNodes(rest, phasor, Math.PI / 2, s, new Float32Array(9));
    for (let k = 0; k < 9; k++) {
      expect(Math.abs(p0[k] - (rest[k] + s * re[k]))).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(p90[k] - (rest[k] - s * im[k]))).toBeLessThanOrEqual(1e-6);
    }
  });

  it("poseNodes frames: position 0.5 is the mean of frames 0 and 1", () => {
    const rest = Float32Array.of(0.1, 0.2, 0.3, 0.4, 0.5, 0.6);
    const data = Float32Array.of(0.01, 0, 0, 0, 0.02, 0, 0.03, 0.01, 0, 0, 0, 0.04, -0.02, 0, 0, 0, 0, 0);
    const frames: Motion = { kind: "frames", data, count: 3, label: "trace" };
    const s = 2;
    const p = poseNodes(rest, frames, 0.5, s, new Float32Array(6));
    for (let k = 0; k < 6; k++) {
      const mean = (data[k] + data[6 + k]) / 2;
      expect(Math.abs(p[k] - (rest[k] + s * mean))).toBeLessThanOrEqual(1e-6);
    }
  });
});

describe("VA12 segmentMatrix", () => {
  function apply(m: Float32Array, v: [number, number, number, number]): [number, number, number] {
    const out: number[] = [0, 0, 0];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) out[i] += m[j * 4 + i] * v[j];
    return out as [number, number, number];
  }
  const cases: [string, [number, number, number], [number, number, number]][] = [
    ["axis-parallel (x)", [0.1, 0.2, 0.3], [0.6, 0.2, 0.3]],
    ["axis-parallel (+y)", [0, 0, 0], [0, 0.25, 0]],
    ["axis-parallel (-y)", [0, 0.25, 0], [0, 0, 0]],
    ["oblique", [0.1, -0.2, 0.3], [0.5, 0.4, -0.1]],
  ];
  for (const [name, a, b] of cases) {
    it(`maps (0, -0.5, 0) to a and (0, 0.5, 0) to b; radius scales x and z: ${name}`, () => {
      const r = 0.003;
      const m = segmentMatrix(a, b, r, new Float32Array(16));
      const pa = apply(m, [0, -0.5, 0, 1]);
      const pb = apply(m, [0, 0.5, 0, 1]);
      for (let i = 0; i < 3; i++) {
        expect(Math.abs(pa[i] - a[i])).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(pb[i] - b[i])).toBeLessThanOrEqual(1e-6);
      }
      const ex = apply(m, [1, 0, 0, 0]);
      const ez = apply(m, [0, 0, 1, 0]);
      expect(Math.abs(Math.hypot(...ex) - r)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(Math.hypot(...ez) - r)).toBeLessThanOrEqual(1e-6);
    });
  }
});
