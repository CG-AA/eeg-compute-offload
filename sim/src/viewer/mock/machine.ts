// Mock MachineApi (docs/plans/viewer.md 4.9, addendum G2): toy physics with real geometry and part shapes.
import type {
  BuildSheet,
  Contraption,
  CTensor,
  DesignParams,
  LimitCheck,
  MachineApi,
  Material,
  Mode,
  Part,
  PartKind,
  PartLoad,
  Plant,
  PopulationKind,
  RequiredDynamics,
  Trajectory,
} from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { gaussian } from "../state/random";
import type { MockContext } from "./context";
import { KnobBox, remember } from "./context";
import type { ToySpec } from "./toy";
import { CLASS_COEF, CLASS_KINDS, F0, FOLLOWER_GAIN, PHI, ZETA, csdFromTransfer, outputTransfer, sourceTransfer, staticCoupling } from "./toy";

type Vec = [number, number, number];
type StickClass = "suspension" | "intrinsic" | "extrinsic";

export const MATERIALS: Readonly<Record<string, Material>> = {
  steel: { name: "steel", E: 200e9, rho: 7850, yield: 400e6, lossFactor: 0.001 },
  aluminium: { name: "aluminium", E: 69e9, rho: 2700, yield: 240e6, lossFactor: 0.002 },
  cfrp: { name: "cfrp", E: 130e9, rho: 1600, yield: 600e6, lossFactor: 0.005 },
};

const G_ACC = 9.81;
const HEIGHT: Record<PopulationKind, number> = { dp: 0.05, ii: 0.12, ss: 0.19, sp: 0.26 };

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const Y: Vec = [0, 1, 0];

interface ClassData {
  d: number;
  I: number;
  k: number;
  f1: number; // machine Hz
}

interface Unit {
  pop: number; // population index in the dynamics
  region: number;
  kind: PopulationKind;
  popId: string;
  tau: number; // model seconds (full); for reduced the region resonance is used instead
  w: number; // rad/s machine time
  k: number; // suspension stiffness N/m (may be negative)
  c: number; // damper N s/m
  node: number;
  eR: Vec;
  susMid: number[]; // interior nodes of its two suspension sticks
  nInt: number;
  nExt: number;
}

interface LinkGeom {
  j: number; // index into dynamics.links
  cls: "intrinsic" | "extrinsic";
  target: number; // unit index
  source: number; // unit index
  stage: number; // node
  stickMid: number; // node
  rate0: number;
}

interface Internal {
  kind: "mock-machine";
  spec: ToySpec;
  units: Unit[];
  links: LinkGeom[];
  classes: Partial<Record<StickClass, ClassData>>;
  material: Material;
  unitOfRegion: number[]; // unit holding the ss drive of each region
  regionUnits: number[][];
  nodeCount: number;
}

function internalOf(c: Contraption): Internal {
  const i = c.internal as Internal | undefined;
  if (!i || i.kind !== "mock-machine") throw new Error("This contraption was not compiled by the mock machine.");
  return i;
}

function classData(params: DesignParams, mat: Material, cls: StickClass): ClassData {
  const d = params.stick.diameter * params.stickDiameterScale[cls];
  const L = params.stick.length;
  const I = (Math.PI * d ** 4) / 64;
  const k = (3 * mat.E * I) / L ** 3;
  const f1 = ((4.73 ** 2) / (2 * Math.PI * L * L)) * (d / 4) * Math.sqrt(mat.E / mat.rho);
  return { d, I, k, f1 };
}

/** Region signal size v_r = sqrt(2 driveLevel sum_f (X diag(Gu) X^H)_rr * 1 Hz) over the 42 bins. */
function regionRms(c: Contraption, knobs: ArrayLike<number>, driveLevel: number): number[] {
  const it = internalOf(c);
  const n = it.spec.n;
  const X = sourceTransfer(it.spec, knobs, PAPER_FREQS_HZ);
  const out = new Array<number>(n).fill(0);
  PAPER_FREQS_HZ.forEach((f, k) => {
    for (let r = 0; r < n; r++)
      for (let s = 0; s < n; s++) {
        const o = (k * n + r) * n + s;
        out[r] += (X.re[o] ** 2 + X.im[o] ** 2) * c.dynamics.spectra.innovation(f, s);
      }
  });
  return out.map((v) => Math.sqrt(2 * driveLevel * v));
}

function loadsOf(c: Contraption, knobs: ArrayLike<number>, driveLevel: number): PartLoad[] {
  const it = internalOf(c);
  const p = c.params;
  const mat = it.material;
  const L = p.stick.length;
  const v = regionRms(c, knobs, driveLevel);
  const x = it.units.map((u) => p.metresPerVolt * PHI[u.kind] * v[u.region]);
  const wc = (2 * Math.PI * 10) / p.timeScale;
  const G = FOLLOWER_GAIN;
  const unitByPart = new Map<string, number>();
  it.units.forEach((u, i) => unitByPart.set(u.popId, i));
  const linkByJ = new Map<number, LinkGeom>();
  for (const l of it.links) linkByJ.set(l.j, l);
  const stress = (d: number, defl: number) => (3 * 3 * mat.E * d * defl) / (2 * L * L);
  const margin = (s: number) => (s > 0 ? mat.yield / s : Infinity);
  const out: PartLoad[] = [];
  const base = { peakStress: 0, stressMargin: Infinity, bucklingMargin: Infinity, firstResonanceHz: Infinity, powerW: 0 };
  for (const part of c.parts) {
    if (part.kind === "mass" || part.kind === "damper" || (part.kind === "stick" && part.link === undefined)) {
      const ui = it.units.findIndex((u) => u.pop === part.population);
      const u = it.units[ui];
      const xp = x[ui];
      if (part.kind === "mass") out.push({ partId: part.id, ...base, rmsDisplacement: xp, rmsForce: p.mass * u.w * u.w * xp });
      else if (part.kind === "damper") out.push({ partId: part.id, ...base, rmsDisplacement: xp, rmsForce: u.c * wc * xp, powerW: u.c * (wc * xp) ** 2 });
      else {
        const cd = it.classes.suspension as ClassData;
        const ps = stress(cd.d, xp);
        out.push({
          partId: part.id,
          rmsDisplacement: xp,
          rmsForce: (Math.abs(u.k) * xp) / 2,
          peakStress: ps,
          stressMargin: margin(ps),
          bucklingMargin: p.gravity ? ((Math.PI ** 2 * mat.E * cd.I) / (L * L)) / ((p.mass * G_ACC) / 2) : Infinity,
          firstResonanceHz: cd.f1,
          powerW: 0,
        });
      }
    } else if (part.kind === "stick" || part.kind === "follower") {
      const l = linkByJ.get(part.link as number) as LinkGeom;
      const cd = it.classes[l.cls] as ClassData;
      const xt = x[l.target];
      const xs = x[l.source];
      const dl = Math.sqrt((G * xs) ** 2 + xt ** 2);
      if (part.kind === "stick") {
        const ps = stress(cd.d, dl);
        out.push({ partId: part.id, rmsDisplacement: dl, rmsForce: cd.k * dl, peakStress: ps, stressMargin: margin(ps), bucklingMargin: Infinity, firstResonanceHz: cd.f1, powerW: 0 });
      } else {
        const force = cd.k * dl;
        out.push({ partId: part.id, ...base, rmsDisplacement: G * xs, rmsForce: force, powerW: force * wc * G * xs });
      }
    } else if (part.kind === "driver") {
      const ui = it.unitOfRegion[part.region as number];
      const u = it.units[ui];
      const tauSs = u.kind === "ss" ? u.tau : 1 / (u.w * p.timeScale);
      const force = ((p.mass * p.metresPerVolt * 512) / (tauSs * p.timeScale ** 2)) * Math.sqrt(driveLevel);
      out.push({ partId: part.id, ...base, rmsDisplacement: x[ui], rmsForce: force, powerW: force * wc * x[ui] });
    }
  }
  return out;
}

function buildSheetOf(parts: readonly Part[], mat: Material, classOf: (p: Part) => StickClass | undefined): BuildSheet {
  const groups = new Map<string, { partId: string; kind: PartKind; description: string; quantity: number; props: Record<string, number | string> }>();
  const r3 = (v: number) => Number(v.toPrecision(3));
  for (const p of parts) {
    let key: string = p.kind;
    let description: string;
    const props: Record<string, number | string> = {};
    switch (p.kind) {
      case "stick": {
        const cls = classOf(p) ?? "suspension";
        const d = p.props.diameter ?? 0;
        const len = p.props.length ?? 0;
        key += `|${cls}|${r3(d)}|${r3(len)}|${r3(p.props.stiffness ?? 0)}`;
        description = `Round rod, ${mat.name}, ${r3(d * 1000)} mm x ${r3(len * 1000)} mm (${cls})`;
        Object.assign(props, { diameter_mm: r3(d * 1000), length_mm: r3(len * 1000), material: mat.name, stiffness_N_per_m: r3(p.props.stiffness ?? 0) });
        break;
      }
      case "mass":
        key += `|${r3(p.props.mass ?? 0)}`;
        description = `Moving mass on a guided carriage, ${r3((p.props.mass ?? 0) * 1000)} g`;
        props.mass_g = r3((p.props.mass ?? 0) * 1000);
        break;
      case "damper":
        key += `|${r3(p.props.damping ?? 0)}`;
        description = `Eddy-current damper, ${r3(p.props.damping ?? 0)} N s/m`;
        props.damping_Ns_per_m = r3(p.props.damping ?? 0);
        break;
      case "follower":
        key += `|${r3(Math.abs(p.props.gain ?? 0))}`;
        description = `Powered follower stage, gain ${r3(Math.abs(p.props.gain ?? 0))}`;
        props.gain = r3(Math.abs(p.props.gain ?? 0));
        break;
      case "sensor":
        description = "Contactless displacement sensor";
        break;
      case "driver":
        description = "Voice-coil force actuator (region drive)";
        break;
      case "lever":
        description = "Passive lever (partial isolation)";
        break;
      case "frame":
        description = p.nodes.length === 8 ? "Base plate" : "Frame post";
        key += `|${p.nodes.length}`;
        break;
    }
    const g = groups.get(key);
    if (g) g.quantity++;
    else groups.set(key, { partId: p.id, kind: p.kind, description, quantity: 1, props });
  }
  const count = (k: PartKind) => parts.filter((p) => p.kind === k).length;
  return {
    rows: [...groups.values()],
    totals: { masses: count("mass"), sticks: count("stick"), dampers: count("damper"), followers: count("follower"), sensors: count("sensor"), drivers: count("driver") },
  };
}

function compile(dyn: RequiredDynamics, params: DesignParams): Contraption {
  const p = structuredClone(params);
  const n = dyn.regions.length;
  const full = p.variant !== "reduced";
  const mat = MATERIALS[p.stick.material] ?? MATERIALS.steel;
  const pops = dyn.populations;
  const spOf = (r: number) => pops.findIndex((q) => q.region === r && q.kind === "sp");
  const ssOf = (r: number) => pops.findIndex((q) => q.region === r && q.kind === "ss");

  // --- toy spec read from the dynamics, then changed by the design
  const baseF = Array.from({ length: n }, (_v, r) => (F0(r) * 0.002) / pops[spOf(r)].tau);
  const spec: ToySpec = {
    n,
    L: dyn.leadfield.map((row) => row.slice()),
    f: baseF.slice(),
    z: new Array<number>(n).fill(ZETA),
    links: [],
    delayModel: dyn.delayModel,
    isolation: p.isolation,
  };
  for (const l of dyn.links) {
    if (l.kind !== "extrinsic" || l.knob === undefined) continue;
    const tk = pops[l.target].kind;
    const sk = pops[l.source].kind;
    const cls = CLASS_KINDS.findIndex(([a, b]) => a === tk && b === sk);
    spec.links.push({ t: pops[l.target].region, s: pops[l.source].region, coef: CLASS_COEF[cls < 0 ? 0 : cls], knob: l.knob, delay: l.delay });
  }
  const classes: Partial<Record<StickClass, ClassData>> = { suspension: classData(p, mat, "suspension"), extrinsic: classData(p, mat, "extrinsic") };
  if (full) classes.intrinsic = classData(p, mat, "intrinsic");
  const hasExt = dyn.links.some((l) => l.kind === "extrinsic");
  const presentClasses: StickClass[] = ["suspension", ...(full ? (["intrinsic"] as const) : []), ...(hasExt ? (["extrinsic"] as const) : [])];
  if (!p.idealised) {
    const g = gaussian(p.tolerance.seed);
    for (let r = 0; r < n; r++) {
      const z1 = g();
      const z2 = g();
      const z3 = g();
      const arg = 1 + 4 * (p.tolerance.diameterPct / 100) * z1 - (p.tolerance.massPct / 100) * z2 + (p.gravity ? 0.002 : 0);
      spec.f[r] *= Math.sqrt(Math.max(arg, 1e-6));
      spec.z[r] *= 1 + (p.tolerance.damperPct / 100) * z3;
    }
    spec.followerBandwidthHz = p.followerBandwidthHz;
    spec.timeScale = p.timeScale;
    spec.f1Model = p.timeScale * Math.min(...presentClasses.map((c) => (classes[c] as ClassData).f1));
  }
  if (!full) {
    for (let r = 0; r < n; r++) {
      spec.f[r] *= 0.97;
      spec.z[r] *= 1.15;
    }
  }

  // --- geometry
  const nodes: Vec[] = [];
  const addNode = (v: Vec) => nodes.push(v) - 1;
  const parts: Part[] = [];
  const Ls = p.stick.length;
  const R = 0.12 + 0.03 * n;
  const centre: Vec[] = [];
  const eRs: Vec[] = [];
  const eTs: Vec[] = [];
  for (let r = 0; r < n; r++) {
    const th = (2 * Math.PI * r) / n;
    centre.push([R * Math.cos(th), 0, R * Math.sin(th)]);
    eRs.push([Math.cos(th), 0, Math.sin(th)]);
    eTs.push([-Math.sin(th), 0, Math.cos(th)]);
  }
  const units: Unit[] = [];
  const regionUnits: number[][] = Array.from({ length: n }, () => []);
  const unitOfPop = new Map<number, number>();
  const nonSelf = dyn.links.map((l, j) => ({ l, j })).filter(({ l }) => l.kind !== "self" && (full || l.kind === "extrinsic"));
  const unitList = full ? pops.map((_q, i) => i) : Array.from({ length: n }, (_v, r) => spOf(r));
  for (const pi of unitList) {
    const q = pops[pi];
    const r = q.region;
    const h = full ? HEIGHT[q.kind] : 0.15;
    const P: Vec = add(centre[r], scale(Y, h));
    const node = addNode(P);
    const w = full ? 1 / q.tau / p.timeScale : (2 * Math.PI * baseF[r]) / p.timeScale;
    const nInt = full ? nonSelf.filter(({ l }) => l.kind === "intrinsic" && l.target === pi).length : 0;
    const nExt = nonSelf.filter(({ l }) => l.kind === "extrinsic" && (full ? l.target === pi : pops[l.target].region === r)).length;
    const kNeed = p.mass * w * w;
    const kSusp = kNeed - nInt * (classes.intrinsic?.k ?? 0) - nExt * (classes.extrinsic?.k ?? 0);
    const u: Unit = {
      pop: pi,
      region: r,
      kind: full ? q.kind : "sp",
      popId: q.id,
      tau: q.tau,
      w,
      k: kSusp,
      c: full ? 2 * p.mass * w : 2 * ZETA * p.mass * w,
      node,
      eR: eRs[r],
      susMid: [],
      nInt,
      nExt,
    };
    unitOfPop.set(pi, units.length);
    regionUnits[r].push(units.length);
    units.push(u);
    parts.push({ id: `m.${q.id}`, kind: "mass", nodes: [node], population: pi, region: r, props: { mass: p.mass } });
    for (const side of ["a", "b"] as const) {
      const anchor = addNode(add(P, scale(eTs[r], side === "a" ? Ls : -Ls)));
      const m = addNode(mid(nodes[anchor], P));
      u.susMid.push(m);
      parts.push({
        id: `sus.${q.id}.${side}`,
        kind: "stick",
        nodes: [anchor, node],
        population: pi,
        region: r,
        props: { diameter: (classes.suspension as ClassData).d, length: Ls, stiffness: kSusp / 2, interiorStart: m, interiorCount: 1 },
        material: mat.name,
      });
    }
    parts.push({ id: `dmp.${q.id}`, kind: "damper", nodes: [node, addNode(add(P, scale(eRs[r], -0.03)))], population: pi, region: r, props: { damping: u.c } });
    parts.push({ id: `sen.${q.id}`, kind: "sensor", nodes: [addNode(add(P, scale(eRs[r], 0.025)))], population: pi, region: r, props: {} });
  }
  const unitOfRegion = Array.from({ length: n }, (_v, r) => unitOfPop.get(full ? ssOf(r) : spOf(r)) as number);
  for (let r = 0; r < n; r++) {
    const u = units[unitOfRegion[r]];
    const P = nodes[u.node];
    parts.push({ id: `drv.${r + 1}`, kind: "driver", nodes: [addNode(add(P, scale(eRs[r], -0.045))), u.node], region: r, props: {} });
  }
  const links: LinkGeom[] = [];
  const running = new Map<string, number>();
  for (const { l, j } of nonSelf) {
    const cls = l.kind === "intrinsic" ? "intrinsic" : "extrinsic";
    const ti = full ? (unitOfPop.get(l.target) as number) : (unitOfPop.get(spOf(pops[l.target].region)) as number);
    const si = full ? (unitOfPop.get(l.source) as number) : (unitOfPop.get(spOf(pops[l.source].region)) as number);
    const ut = units[ti];
    const us = units[si];
    const key = `${ti}|${cls}`;
    const i = running.get(key) ?? 0;
    running.set(key, i + 1);
    const Pt = nodes[ut.node];
    const r = ut.region;
    const q: Vec = cls === "intrinsic" ? add(add(Pt, scale(eRs[r], 0.05)), scale(eTs[r], 0.015 * i)) : add(add(Pt, scale(eRs[r], -0.05)), scale(Y, 0.012 * i));
    const stage = addNode(q);
    const mount = addNode(add(q, [0, -0.015, 0]));
    const cd = classes[cls] as ClassData;
    parts.push({ id: `fol.${j}`, kind: "follower", nodes: [stage, mount, us.node], link: j, region: r, population: ut.pop, props: { gain: FOLLOWER_GAIN * Math.sign(l.rate0) } });
    const m = addNode(mid(q, Pt));
    parts.push({
      id: `lnk.${j}`,
      kind: "stick",
      nodes: [stage, ut.node],
      link: j,
      region: r,
      population: ut.pop,
      props: { diameter: cd.d, length: Ls, stiffness: cd.k, interiorStart: m, interiorCount: 1 },
      material: mat.name,
    });
    if (p.isolation < 1) {
      const Ps = nodes[us.node];
      const pivot = addNode(add(mid(Ps, q), [0, 0.02, 0]));
      parts.push({ id: `lev.${j}`, kind: "lever", nodes: [us.node, pivot, stage], link: j, region: r, props: {} });
    }
    links.push({ j, cls, target: ti, source: si, stage, stickMid: m, rate0: l.rate0 });
  }
  // frame: two posts per region and one base plate (an 8-node box, corner i = 4 ix + 2 iy + iz)
  const feet: Vec[] = [];
  for (let r = 0; r < n; r++) {
    for (const side of ["a", "b"] as const) {
      const foot = add(centre[r], scale(eTs[r], side === "a" ? Ls : -Ls));
      feet.push(foot);
      parts.push({ id: `frm.${r + 1}.${side}`, kind: "frame", nodes: [addNode(foot), addNode(add(foot, [0, 0.31, 0]))], region: r, props: {} });
    }
  }
  const lo: Vec = [Math.min(...feet.map((f) => f[0])) - 0.03, -0.02, Math.min(...feet.map((f) => f[2])) - 0.03];
  const hi: Vec = [Math.max(...feet.map((f) => f[0])) + 0.03, 0, Math.max(...feet.map((f) => f[2])) + 0.03];
  const box: number[] = [];
  for (let i = 0; i < 8; i++) box.push(addNode([(i >> 2) & 1 ? hi[0] : lo[0], (i >> 1) & 1 ? hi[1] : lo[1], i & 1 ? hi[2] : lo[2]]));
  parts.push({ id: "frm.base", kind: "frame", nodes: box, props: {} });

  const internal: Internal = { kind: "mock-machine", spec, units, links, classes, material: mat, unitOfRegion, regionUnits, nodeCount: nodes.length };
  const linkCls = new Map(links.map((l) => [l.j, l.cls]));
  const classOf = (pt: Part): StickClass | undefined => (pt.kind !== "stick" ? undefined : pt.link === undefined ? "suspension" : linkCls.get(pt.link));
  const draft: Contraption = {
    params: p,
    dynamics: dyn,
    nodes,
    parts,
    knobs: dyn.knobs.slice(),
    checks: [],
    buildSheet: buildSheetOf(parts, mat, classOf),
    internal,
  };

  // --- limit checks at the prior knobs and drive level 1
  const loads = loadsOf(draft, dyn.knobs.map((k) => k.priorMean), 1);
  const checks: LimitCheck[] = [];
  const limitF = (5 * 45) / p.timeScale;
  for (const cls of presentClasses) {
    const cd = classes[cls] as ClassData;
    const first = parts.find((pt) => classOf(pt) === cls);
    checks.push({
      id: "stick-resonance",
      partId: first?.id,
      ok: cd.f1 >= limitF,
      value: cd.f1,
      limit: limitF,
      unit: "Hz",
      message: `First bending resonance of the ${cls} sticks (machine Hz) against 5 x the band top.`,
    });
  }
  const stickLoads = loads.filter((l) => l.partId.startsWith("sus.") || l.partId.startsWith("lnk."));
  const worst = (f: (l: PartLoad) => number) => stickLoads.reduce((a, l) => (f(l) < f(a) ? l : a), stickLoads[0]);
  const ws = worst((l) => l.stressMargin);
  checks.push({ id: "stress", partId: ws?.partId, ok: (ws?.stressMargin ?? Infinity) >= 2, value: ws?.stressMargin ?? Infinity, limit: 2, unit: "x", message: "Smallest stress margin of any stick (allowable over peak at 3 sigma)." });
  const wb = worst((l) => l.bucklingMargin);
  checks.push({ id: "buckling", partId: wb?.partId, ok: (wb?.bucklingMargin ?? Infinity) >= 3, value: wb?.bucklingMargin ?? Infinity, limit: 3, unit: "x", message: "Smallest buckling margin of a suspension stick under the weight of its mass." });
  const massLoads = loads.filter((l) => l.partId.startsWith("m."));
  const wt = massLoads.reduce((a, l) => (l.rmsDisplacement > a.rmsDisplacement ? l : a), massLoads[0]);
  checks.push({ id: "travel", partId: wt?.partId, ok: 3 * (wt?.rmsDisplacement ?? 0) <= 1e-3, value: 3 * (wt?.rmsDisplacement ?? 0), limit: 1e-3, unit: "m", message: "Largest travel of a mass at 3 sigma under the model's drive." });
  const negative = units.filter((u) => u.k < 0);
  if (negative.length) {
    for (const u of negative) checks.push({ id: "negative-stiffness", partId: `sus.${u.popId}.a`, ok: false, value: u.k, limit: 0, unit: "N/m", message: `Suspension of ${u.popId} must be negative to leave room for its link sticks.` });
  } else {
    const u = units.reduce((a, b) => (b.k < a.k ? b : a), units[0]);
    checks.push({ id: "negative-stiffness", partId: `sus.${u.popId}.a`, ok: true, value: u.k, limit: 0, unit: "N/m", message: "Smallest suspension stiffness left after the link sticks." });
  }
  const bwLimit = 160 / p.timeScale;
  checks.push({ id: "follower-bandwidth", ok: p.followerBandwidthHz >= bwLimit, value: p.followerBandwidthHz, limit: bwLimit, unit: "Hz", message: "Follower bandwidth (machine Hz) against the 1 ms link lag." });
  return { ...draft, checks };
}

function shapeTensor(N: number): CTensor {
  return { shape: [N, 3], re: new Float64Array(N * 3), im: new Float64Array(N * 3) };
}

function addAlong(t: CTensor, node: number, dir: Vec, re: number, im: number): void {
  for (let d = 0; d < 3; d++) {
    t.re[node * 3 + d] += dir[d] * re;
    t.im[node * 3 + d] += dir[d] * im;
  }
}

/** Fill node displacements from complex region values X[r] (the harmonic rule of 4.9). */
function fillNodes(c: Contraption, t: CTensor, xr: ArrayLike<number>, xi: ArrayLike<number>): void {
  const it = internalOf(c);
  const mpv = c.params.metresPerVolt;
  const val = it.units.map((u) => [mpv * PHI[u.kind] * xr[u.region], mpv * PHI[u.kind] * xi[u.region]]);
  it.units.forEach((u, i) => {
    addAlong(t, u.node, u.eR, val[i][0], val[i][1]);
    for (const m of u.susMid) addAlong(t, m, u.eR, val[i][0] / 2, val[i][1] / 2);
  });
  for (const l of it.links) {
    const dir = it.units[l.target].eR;
    const [sr, si] = val[l.source];
    addAlong(t, l.stage, dir, FOLLOWER_GAIN * sr, FOLLOWER_GAIN * si);
    const tn = it.units[l.target].node;
    for (let d = 0; d < 3; d++) {
      t.re[l.stickMid * 3 + d] = (t.re[l.stage * 3 + d] + t.re[tn * 3 + d]) / 2;
      t.im[l.stickMid * 3 + d] = (t.im[l.stage * 3 + d] + t.im[tn * 3 + d]) / 2;
    }
  }
}

export function createMockMachine(ctx: MockContext): MachineApi {
  return {
    materials: MATERIALS,
    defaultParams(): DesignParams {
      return {
        variant: "full",
        isolation: 1,
        timeScale: 1,
        metresPerVolt: 1e-4,
        mass: 0.02,
        stick: { diameter: 1e-3, length: 0.1, material: "steel" },
        stickDiameterScale: { suspension: 1, intrinsic: 0.6, extrinsic: 0.6 },
        followerBandwidthHz: 2000,
        gravity: true,
        tolerance: { diameterPct: 0, massPct: 0, damperPct: 0, seed: 1 },
        idealised: false,
      };
    },
    compile,
    plant(c): Plant {
      const it = internalOf(c);
      const box = new KnobBox(c.knobs);
      const sp = c.dynamics.spectra;
      return {
        name: "mock machine",
        knobs: c.knobs,
        outputs: it.spec.L.length,
        getKnobs: () => box.get(),
        setKnobs: (v) => box.set(v),
        transfer: (freqs) => outputTransfer(it.spec.L, sourceTransfer(it.spec, box.peek(), freqs)),
        csd: async (freqs) => {
          const T = outputTransfer(it.spec.L, sourceTransfer(it.spec, box.peek(), freqs));
          return remember(ctx, { freqs: Float64Array.from(freqs), data: csdFromTransfer(T, freqs, { innovation: sp.innovation, noiseCommon: sp.noiseCommon, noiseSpecific: sp.noiseSpecific }) }, box.peek());
        },
      };
    },
    modes(c): Mode[] {
      const it = internalOf(c);
      const N = it.nodeCount;
      const ts = c.params.timeScale;
      const modes: Mode[] = [];
      for (const u of it.units) {
        const shape = shapeTensor(N);
        addAlong(shape, u.node, u.eR, 1, 0);
        for (const m of u.susMid) addAlong(shape, m, u.eR, 0.5, 0);
        const freqHz = c.params.variant === "reduced" ? u.w / (2 * Math.PI) : 1 / (2 * Math.PI * u.tau * ts);
        modes.push({ freqHz, zeta: c.params.variant === "reduced" ? ZETA : 1, shape, kind: "population" });
      }
      const linkCls = new Map(it.links.map((l) => [l.j, l.cls]));
      for (const cls of ["suspension", "intrinsic", "extrinsic"] as const) {
        const cd = it.classes[cls];
        const sticks = c.parts.filter((p) => p.kind === "stick" && (p.link === undefined ? "suspension" : linkCls.get(p.link)) === cls);
        if (!cd || sticks.length === 0) continue;
        const shape = shapeTensor(N);
        sticks.forEach((s, i) => addAlong(shape, s.props.interiorStart, Y, i % 2 === 0 ? 1 : -1, 0));
        modes.push({ freqHz: cd.f1, zeta: it.material.lossFactor / 2, shape, kind: "parasitic" });
      }
      return modes.sort((a, b) => a.freqHz - b.freqHz);
    },
    harmonic(c, freqHz, driveRegion, knobs) {
      const it = internalOf(c);
      const kv = knobs ?? c.knobs.map((k) => k.priorMean);
      const X = sourceTransfer(it.spec, kv, [freqHz]);
      const n = it.spec.n;
      const s = Math.max(0, Math.min(n - 1, Math.round(driveRegion)));
      const xr = Array.from({ length: n }, (_v, r) => X.re[r * n + s]);
      const xi = Array.from({ length: n }, (_v, r) => X.im[r * n + s]);
      const t = shapeTensor(it.nodeCount);
      fillNodes(c, t, xr, xi);
      return t;
    },
    physical(c, opts) {
      return loadsOf(c, opts.knobs ?? c.knobs.map((k) => k.priorMean), opts.driveLevel);
    },
    simulate(c, opts): Trajectory {
      const it = internalOf(c);
      const spec = it.spec;
      const n = spec.n;
      const kv = opts.knobs ?? c.knobs.map((k) => k.priorMean);
      const W = staticCoupling(spec, kv);
      const w = spec.f.map((f) => 2 * Math.PI * f);
      const sub = Math.max(1, Math.ceil((opts.dt * Math.max(...w)) / 0.1));
      const h = opts.dt / sub;
      const x = new Float64Array(n);
      const v = new Float64Array(n);
      const readout = Array.from({ length: n }, () => new Float64Array(opts.steps));
      const N = it.nodeCount;
      const nodeDisp = opts.recordNodes ? new Float64Array(opts.steps * N * 3) : undefined;
      const zero = new Float64Array(n);
      const frame = shapeTensor(N);
      const u = new Float64Array(n);
      for (let k = 0; k < opts.steps; k++) {
        for (let r = 0; r < n; r++) readout[r][k] = x[r];
        if (nodeDisp) {
          frame.re.fill(0);
          frame.im.fill(0);
          fillNodes(c, frame, x, zero);
          nodeDisp.set(frame.re, k * N * 3);
        }
        for (let i = 0; i < sub; i++) {
          const frac = i / sub;
          for (let r = 0; r < n; r++) {
            const d = opts.drive[r];
            const a0 = d ? d[k] : 0;
            const a1 = d ? d[Math.min(k + 1, opts.steps - 1)] : 0;
            u[r] = a0 + (a1 - a0) * frac;
          }
          for (let r = 0; r < n; r++) {
            let coupled = 0;
            for (let s = 0; s < n; s++) coupled += W[r][s] * x[s];
            const acc = w[r] * w[r] * (u[r] + coupled - x[r]) - 2 * spec.z[r] * w[r] * v[r];
            v[r] += acc * h;
          }
          for (let r = 0; r < n; r++) x[r] += v[r] * h;
        }
      }
      return { dt: opts.dt, steps: opts.steps, readout, nodeDisp };
    },
  };
}
