// A small hand-made fixture for the component sheet: two regions, eight masses, about forty parts,
// a phasor motion, a stress field, spectra-like series and a four-region table. Not physics: shapes only.
import type { DcmTable, PopulationKind } from "../../contracts";
import type { ColourField, Motion, SceneInput, SceneLink, ScenePart } from "../scene/types";

const KINDS: PopulationKind[] = ["ss", "sp", "ii", "dp"];
const HEIGHT: Record<PopulationKind, number> = { dp: 0.05, ii: 0.12, ss: 0.19, sp: 0.26 };
const L = 0.06; // suspension stick length

type V3 = [number, number, number];
const add3 = (a: V3, b: V3, s = 1): V3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];

export interface DemoScene {
  input: SceneInput;
  motion: Motion;
  stress: ColourField;
}

export function demoScene(): DemoScene {
  const nodes: number[] = [];
  const node = (p: V3) => (nodes.push(p[0], p[1], p[2]), nodes.length / 3 - 1);
  const parts: ScenePart[] = [];
  const populations: SceneInput["populations"] = [];
  const massNode: number[] = [];
  const radial: V3[] = [];
  const pos: V3[] = [];
  const suspMid: number[] = [];

  for (let r = 0; r < 2; r++) {
    const c: V3 = [r === 0 ? -0.12 : 0.12, 0, 0];
    const er: V3 = [r === 0 ? -1 : 1, 0, 0];
    const et: V3 = [0, 0, 1];
    KINDS.forEach((kind, k) => {
      const pop = 4 * r + k;
      const p: V3 = [c[0], HEIGHT[kind], c[2]];
      pos[pop] = p;
      radial[pop] = er;
      populations.push({ id: `r${r + 1}.${kind}`, region: r, kind });
      const m = node(p);
      massNode[pop] = m;
      parts.push({ id: `m.r${r + 1}.${kind}`, kind: "mass", nodes: [m], population: pop, region: r, mass: 0.02 });
      const anchor = node(add3(p, et, -L));
      const mid = node(add3(add3(p, et, -L / 2), [0, -0.002, 0]));
      suspMid[pop] = mid;
      parts.push({ id: `sus.r${r + 1}.${kind}`, kind: "stick", nodes: [anchor, mid, m], population: pop, region: r, stickClass: "suspension", diameter: 0.001, length: L });
      parts.push({ id: `dmp.r${r + 1}.${kind}`, kind: "damper", nodes: [m, node(add3(p, er, -0.03))], population: pop, region: r });
      if (kind === "sp") parts.push({ id: `sen.r${r + 1}.sp`, kind: "sensor", nodes: [node(add3(p, er, 0.025))], population: pop, region: r });
      if (kind === "ss") parts.push({ id: `drv.r${r + 1}`, kind: "driver", nodes: [node(add3(p, er, -0.045)), m], region: r });
    });
    for (const side of [-1, 1]) parts.push({ id: `post.r${r + 1}.${side > 0 ? "b" : "a"}`, kind: "frame", nodes: [node([c[0], 0, side * L]), node([c[0], 0.31, side * L])], region: r });
  }
  const box: number[] = [];
  for (let i = 0; i < 8; i++) box.push(node([((i >> 2) & 1) * 0.44 - 0.22, ((i >> 1) & 1) * 0.31, (i & 1) * 0.18 - 0.09]));
  parts.push({ id: "frame.box", kind: "frame", nodes: box });

  // links: [source pop, target pop, kind, sign]
  const linkDefs: [number, number, SceneLink["kind"], 1 | -1][] = [
    [0, 1, "intrinsic", 1], // r1 sp <- ss
    [6, 4, "intrinsic", -1], // r2 ss <- ii
    [1, 4, "extrinsic", 1], // r2 ss <- r1 sp (forward)
    [7, 1, "extrinsic", -1], // r1 sp <- r2 dp (backward)
  ];
  const links: SceneLink[] = linkDefs.map(([s, t, kind, sign], index) => ({ index, sourcePop: s, targetPop: t, kind, sign }));
  const stageNode: number[] = [];
  linkDefs.forEach(([s, t, kind], j) => {
    const q = add3(add3(pos[t], radial[t], kind === "extrinsic" ? -0.05 : 0.05), [0, 0.012 * (j % 2), 0.02]);
    const stage = node(q);
    const mount = node(add3(q, [0, 0, 0.025]));
    stageNode[j] = stage;
    parts.push({ id: `fol.${j}`, kind: "follower", nodes: [stage, mount, massNode[s]], link: j });
    parts.push({ id: `lnk.${j}`, kind: "stick", nodes: [stage, massNode[t]], link: j, stickClass: kind === "extrinsic" ? "extrinsic" : "intrinsic", diameter: 0.0006, length: 0.05 });
  });
  {
    const ps = pos[7];
    const q = [nodes[3 * stageNode[3]], nodes[3 * stageNode[3] + 1], nodes[3 * stageNode[3] + 2]] as V3;
    const pivot = node([(ps[0] + q[0]) / 2, (ps[1] + q[1]) / 2 + 0.02, (ps[2] + q[2]) / 2]);
    parts.push({ id: "lev.3", kind: "lever", nodes: [massNode[7], pivot, stageNode[3]], link: 3 });
  }

  const input: SceneInput = { nodes: Float32Array.from(nodes), parts, regions: ["Occipital", "Auditory"], populations, links };

  // Harmonic-like phasor: masses move radially with a phase lag per population; stages follow their source.
  const N = nodes.length / 3;
  const re = new Float32Array(3 * N);
  const im = new Float32Array(3 * N);
  const setAlong = (n: number, dir: V3, aRe: number, aIm: number) => {
    for (let d = 0; d < 3; d++) {
      re[3 * n + d] += dir[d] * aRe;
      im[3 * n + d] += dir[d] * aIm;
    }
  };
  const amp = [1, 0.8, 0.5, 0.65, 0.4, 0.35, 0.2, 0.3].map((a) => a * 5e-6);
  for (let p = 0; p < 8; p++) {
    const phi = 0.6 * p;
    setAlong(massNode[p], radial[p], amp[p] * Math.cos(phi), amp[p] * Math.sin(phi));
    setAlong(suspMid[p], radial[p], 0.5 * amp[p] * Math.cos(phi), 0.5 * amp[p] * Math.sin(phi));
  }
  linkDefs.forEach(([s, t], j) => {
    const phi = 0.6 * s;
    setAlong(stageNode[j], radial[t], 2 * amp[s] * Math.cos(phi), 2 * amp[s] * Math.sin(phi));
  });
  const motion: Motion = { kind: "phasor", re, im, label: "Harmonic at 10 Hz (model), region 1 driven" };

  // Stress field: sticks carry a value, everything else has no data; one link stick is over the limit.
  const values = new Float64Array(parts.length).fill(NaN);
  let k = 0;
  parts.forEach((p, i) => {
    if (p.kind !== "stick") return;
    values[i] = p.stickClass === "suspension" ? 4 + 3 * Math.sin(1.7 * k) : 14 + 9 * Math.cos(k);
    k++;
  });
  let max = 1;
  for (const v of values) if (Number.isFinite(v) && v > max) max = v;
  const stress: ColourField = { label: "Peak stress (3 sigma) under random drive", unit: "MPa", values, min: 0, max, scale: "linear", alarmAbove: 20 };

  return { input, motion, stress };
}

export interface DemoSpectra {
  freqs: number[];
  reference: number[];
  machine: number[];
  measured: number[];
  refPhase: number[];
  machPhase: number[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spectra-shaped curves on the paper's 42 bins: a resonance at 10 Hz on a 1/f slope. */
export function demoSpectra(): DemoSpectra {
  const rnd = mulberry32(11);
  const freqs = Array.from({ length: 42 }, (_v, i) => 4 + i);
  const H = (f: number, f0: number, z: number) => {
    const x = f / f0;
    return { mag: 1 / Math.hypot(1 - x * x, 2 * z * x), ph: (-Math.atan2(2 * z * x, 1 - x * x) * 180) / Math.PI };
  };
  const reference = freqs.map((f) => (H(f, 10, 0.25).mag ** 2 * 3e-3) / f);
  const machine = freqs.map((f, i) => reference[i] * (1 + 0.03 * Math.sin(f / 3)));
  const measured = reference.map((v) => v * Math.exp(0.25 * (rnd() + rnd() + rnd() - 1.5)));
  const refPhase = freqs.map((f) => H(f, 10, 0.25).ph);
  const machPhase = freqs.map((f) => H(f, 10.2, 0.26).ph);
  return { freqs, reference, machine, measured, refPhase, machPhase };
}

export function demoGains(): { labels: string[]; truth: number[]; recovered: number[]; sd: number[]; start: number[] } {
  const labels: string[] = [];
  const pairs: [number, number][] = [
    [4, 1],
    [4, 2],
    [3, 4],
  ];
  for (let c = 1; c <= 4; c++) for (const [t, s] of c <= 2 ? pairs : pairs.map(([a, b]) => [b, a] as [number, number])) labels.push(`A{${c}} ${s}->${t}`);
  const truth = labels.map((_l, i) => (i === 5 ? 0.338 : 0.15 * Math.sin(2.3 * i)));
  const recovered = truth.map((v, i) => v + 0.02 * Math.cos(5 * i));
  const sd = labels.map((_l, i) => 0.03 + 0.02 * ((i * 7) % 3));
  return { labels, truth, recovered, sd, start: labels.map(() => 0) };
}

/** Four regions, H1 link pattern, every gain 0 except the planted A{2} 4 -> 3 = 0.338. */
export function demoTable(): DcmTable {
  const n = 4;
  const z = () => Array.from({ length: n }, () => Array<number>(n).fill(0));
  const forward = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  forward[3][0] = true;
  forward[3][1] = true;
  forward[2][3] = true;
  const backward = forward.map((row, t) => row.map((_v, s) => forward[s][t]));
  const A: DcmTable["A"] = [z(), z(), z(), z()];
  A[1][2][3] = 0.338;
  return {
    regions: ["Occipital", "Auditory", "Medial temporal", "Precuneus"],
    mask: { forward, backward },
    A,
    G: Array.from({ length: n }, () => [0, 0, 0, 0]),
    T: [0, 0, 0, 0],
    S: 0,
    D: z(),
    a: Array.from({ length: n }, () => [0, 0] as [number, number]),
    b: [0, 0],
    c: Array.from({ length: n }, () => [0, 0] as [number, number]),
    J: Array.from({ length: n }, () => [0, 0, 1, 0, 0, 0, 0, 0]),
    L: Array.from({ length: n }, (_r, i) => Array.from({ length: n }, (_c, j) => (i === j ? 10 : 0))),
    delayModel: "lag",
  };
}
