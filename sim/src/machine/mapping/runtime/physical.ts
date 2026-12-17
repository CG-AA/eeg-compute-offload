// Per-part loads under random drive (docs/plans/machine.md 4.13, physicalLoads; 1.3 item 6).
//
// Model frequency grid f_j: `gridPoints` log-spaced points over PHYSICAL_BAND_HZ. For two read-outs a, b of the
// state (rows over q and y) with region responses Ha, Hb (per unit model drive of each region):
//   E[a b] = 2 * integral Re( sum_r Ha(f, r) conj(Hb(f, r)) ) Gu(f, r) driveLevel df     (two-sided spectrum)
// by the trapezoid rule in ln f (df = f d ln f). A velocity is i w times the displacement, w = 2 pi f / timeScale
// (machine rad/s), so velocities, accelerations and powers are in machine time. Variances do not depend on the
// time scale.
import type { Contraption, PartLoad } from "../../../contracts";
import { beamEndForceRows, beamStaticEndForces, beamStress, responseRows } from "../../mechanics";
import type { Rows } from "../../mechanics";
import { PHYSICAL_BAND_HZ, PHYSICAL_GRID } from "../constants";
import type { Part } from "../types";
import type { Row } from "./internal";
import { combine, driverRegions, followerGains, internalOf, isFailed, packRows, resolveKnobs, rowOf } from "./internal";

/** Log-spaced model frequencies over the band and their trapezoid weights for integral g(f) df. */
export function physicalGrid(points: number, band: readonly [number, number] = PHYSICAL_BAND_HZ): { f: Float64Array; w: Float64Array } {
  const n = Math.max(2, Math.floor(points));
  const lo = Math.log(band[0]);
  const hi = Math.log(band[1]);
  const u = Float64Array.from({ length: n }, (_, j) => lo + ((hi - lo) * j) / (n - 1));
  const f = Float64Array.from(u, Math.exp);
  const w = new Float64Array(n);
  for (let j = 0; j + 1 < n; j++) {
    const h = 0.5 * (u[j + 1] - u[j]);
    w[j] += h;
    w[j + 1] += h;
  }
  for (let j = 0; j < n; j++) w[j] *= f[j];
  return { f, w };
}

function zeroLoad(q: Part): PartLoad {
  const f1 = q.props.firstResonanceHz;
  return {
    partId: q.id,
    rmsDisplacement: 0,
    rmsForce: 0,
    peakStress: 0,
    stressMargin: Infinity,
    bucklingMargin: Infinity,
    firstResonanceHz: q.kind === "stick" && f1 !== undefined ? f1 : Infinity,
    powerW: 0,
  };
}

/** A registry of read-out rows, so that a row used by several parts is solved once. */
class RowSet {
  readonly list: Row[] = [];
  private readonly index = new Map<string, number>();
  add(key: string, make: () => Row): number {
    const hit = this.index.get(key);
    if (hit !== undefined) return hit;
    this.list.push(make());
    this.index.set(key, this.list.length - 1);
    return this.list.length - 1;
  }
}

export function physicalLoads(c: Contraption, opts: { driveLevel: number; knobs?: ArrayLike<number> }, gridPoints: number = PHYSICAL_GRID): PartLoad[] {
  const level = opts.driveLevel;
  if (!(level >= 0) || !Number.isFinite(level)) throw new RangeError(`physical: driveLevel must be finite and >= 0, got ${level}`);
  const parts = c.parts.filter((q) => q.kind !== "frame");
  if (isFailed(c)) return parts.map(zeroLoad);

  const it = internalOf(c);
  const knobs = resolveKnobs(c, opts.knobs, "physical");
  const gains = followerGains(c, knobs);
  const asm = it.asm;
  const sys = asm.system;
  const n = sys.n;
  const nf = sys.followers.length;
  const frame = it.sizing.mode === "frame";
  const ts = c.params.timeScale;
  const E = it.sizing.material.E;
  const allow = it.sizing.material.yield;
  const R = c.dynamics.regions.length;
  const partIndex = new Map<string, number>();
  c.parts.forEach((q, i) => partIndex.set(q.id, i));

  // ---- Rows.
  const set = new RowSet();
  const nodeX = (node: number): number => set.add(`x${node}`, () => rowOf(it.nodeRows, 3 * node, n, nf));
  const beamRows = new Map<number, { local: Rows; global: Rows }>();
  const beamOf = (partId: string): number => {
    const k = partIndex.get(partId);
    return k === undefined ? -1 : it.build.beamOfPart[k];
  };
  const forceRows = (b: number): { local: Rows; global: Rows } => {
    let fr = beamRows.get(b);
    if (!fr) {
      fr = { local: beamEndForceRows(asm, b, "local"), global: beamEndForceRows(asm, b, "global") };
      beamRows.set(b, fr);
    }
    return fr;
  };
  const beamRow = (b: number, which: "local" | "global", r: number): number => set.add(`b${b}${which[0]}${r}`, () => rowOf(forceRows(b)[which], r, n, nf));
  const rel = (a: number, b: number): number =>
    set.add(`rel${a}:${b}`, () => combine([{ row: set.list[nodeX(b)], coef: 1 }, { row: set.list[nodeX(a)], coef: -1 }], n, nf));
  /** Force of a lumped stick, k (x_b - x_a). */
  const spring = (a: number, b: number, k: number, tag: string): number =>
    set.add(`k${tag}`, () => combine([{ row: set.list[nodeX(b)], coef: k }, { row: set.list[nodeX(a)], coef: -k }], n, nf));

  interface Plan {
    part: Part;
    disp: number;
    force?: number;
    forceKind?: "accel" | "vel" | "direct" | "drive";
    stick?: { beam: number; local?: number[]; axial?: number; stress?: number };
    power?: { force: number; disp: number } | { driveRegion: number; disp: number; fpu: number };
  }
  const plans: Plan[] = parts.map((q) => {
    switch (q.kind) {
      case "mass":
        return { part: q, disp: nodeX(q.nodes[0]), forceKind: "accel" };
      case "damper":
        return { part: q, disp: nodeX(q.nodes[0]), forceKind: "vel" };
      case "sensor":
        return { part: q, disp: nodeX(q.nodes[0]) };
      case "driver": {
        const disp = nodeX(q.nodes[0]);
        return { part: q, disp, forceKind: "drive", power: { driveRegion: q.region ?? -1, disp, fpu: q.props.forcePerUnit } };
      }
      case "follower":
      case "lever": {
        const stickId = q.kind === "follower" ? q.id.replace(/^follower:/, "stick:") : q.id.replace(/^lever:/, "pstick:");
        const stick = c.parts[partIndex.get(stickId) ?? -1];
        // A follower moves its stage (first node); a lever is reported at its source mass (first node).
        const disp = nodeX(q.nodes[0]);
        let force: number | undefined;
        if (stick) {
          const b = beamOf(stickId);
          force = frame && b >= 0 ? beamRow(b, "global", 0) : spring(stick.nodes[1], stick.nodes[0], stick.props.stiffness, stickId);
        }
        const plan: Plan = { part: q, disp, force, forceKind: "direct" };
        if (q.kind === "follower" && force !== undefined) plan.power = { force, disp };
        return plan;
      }
      case "stick": {
        const disp = rel(q.nodes[0], q.nodes[1]);
        const b = frame ? beamOf(q.id) : -1;
        if (b >= 0) {
          const local = [0, 4, 5, 6, 10, 11].map((r) => beamRow(b, "local", r));
          const axial = set.add(`ax${b}`, () => combine([{ row: set.list[local[0]], coef: -0.5 }, { row: set.list[local[3]], coef: 0.5 }], n, nf));
          return { part: q, disp, force: beamRow(b, "global", 6), forceKind: "direct", stick: { beam: b, local, axial } };
        }
        const k = q.props.stiffness;
        const force = spring(q.nodes[0], q.nodes[1], k, q.id);
        const factor = (q.id.startsWith("susp:") ? 3 : 1.5) * E * q.props.diameter / (q.props.length * q.props.length);
        const stress = set.add(`s${q.id}`, () => combine([{ row: set.list[disp], coef: factor }], n, nf));
        return { part: q, disp, force, forceKind: "direct", stick: { beam: -1, stress } };
      }
      default:
        return { part: q, disp: nodeX(q.nodes[0]) };
    }
  });

  // ---- Responses on the grid, drivers folded into their regions: H [F, rows, R].
  const { f, w } = physicalGrid(gridPoints);
  const F = f.length;
  const rows = packRows(set.list, n, nf);
  const count = rows.count;
  const Hd = responseRows(sys, Float64Array.from(f, (x) => x / ts), rows, gains);
  const nd = Hd.shape[2];
  const reg = driverRegions(c);
  const Hre = new Float64Array(F * count * R);
  const Him = new Float64Array(F * count * R);
  for (let j = 0; j < F; j++) {
    for (let r = 0; r < count; r++) {
      for (let d = 0; d < nd; d++) {
        const g = reg[d];
        if (g < 0 || g >= R) continue;
        Hre[(j * count + r) * R + g] += Hd.re[(j * count + r) * nd + d];
        Him[(j * count + r) * R + g] += Hd.im[(j * count + r) * nd + d];
      }
    }
  }
  const om = Float64Array.from(f, (x) => (2 * Math.PI * x) / ts);
  const Gu = new Float64Array(F * R);
  for (let j = 0; j < F; j++) for (let r = 0; r < R; r++) Gu[j * R + r] = c.dynamics.spectra.innovation(f[j], r) * level;

  /** Variance of the p-th time derivative of row a. */
  const variance = (a: number, p = 0): number => {
    let s = 0;
    for (let j = 0; j < F; j++) {
      let t = 0;
      const o = (j * count + a) * R;
      for (let r = 0; r < R; r++) t += (Hre[o + r] * Hre[o + r] + Him[o + r] * Him[o + r]) * Gu[j * R + r];
      s += w[j] * Math.pow(om[j], 2 * p) * t;
    }
    return 2 * s;
  };
  const rms = (a: number, p = 0): number => Math.sqrt(variance(a, p));
  /** E[a b'] = 2 integral w Im(Ha conj(Hb)) Gu df. */
  const powerOf = (a: number, b: number): number => {
    let s = 0;
    for (let j = 0; j < F; j++) {
      let t = 0;
      const oa = (j * count + a) * R;
      const ob = (j * count + b) * R;
      for (let r = 0; r < R; r++) t += (Him[oa + r] * Hre[ob + r] - Hre[oa + r] * Him[ob + r]) * Gu[j * R + r];
      s += w[j] * om[j] * t;
    }
    return 2 * s;
  };
  const driveRms = (g: number): number => {
    let s = 0;
    for (let j = 0; j < F; j++) s += w[j] * Gu[j * R + g];
    return Math.sqrt(2 * s);
  };
  /** E[F x'] for F = fpu u_g. */
  const drivePower = (g: number, b: number, fpu: number): number => {
    let s = 0;
    for (let j = 0; j < F; j++) s += w[j] * om[j] * -Him[(j * count + b) * R + g] * Gu[j * R + g];
    return 2 * fpu * s;
  };

  return plans.map((pl): PartLoad => {
    const q = pl.part;
    const out = { ...zeroLoad(q), rmsDisplacement: rms(pl.disp) };
    switch (pl.forceKind) {
      case "accel":
        out.rmsForce = q.props.lumpedMass * rms(pl.disp, 2);
        break;
      case "vel":
        out.rmsForce = q.props.damping * rms(pl.disp, 1);
        break;
      case "drive": {
        const g = q.region ?? -1;
        out.rmsForce = g >= 0 && g < R ? Math.abs(q.props.forcePerUnit) * driveRms(g) : 0;
        break;
      }
      case "direct":
        out.rmsForce = pl.force === undefined ? 0 : rms(pl.force);
        break;
      default:
        break;
    }
    if (pl.power) {
      if ("force" in pl.power) out.powerW = powerOf(pl.power.force, pl.power.disp);
      else out.powerW = pl.power.driveRegion >= 0 && pl.power.driveRegion < R ? drivePower(pl.power.driveRegion, pl.power.disp, pl.power.fpu) : 0;
    }
    if (pl.stick) {
      const d = q.props.diameter;
      if (pl.stick.beam >= 0 && pl.stick.local && pl.stick.axial !== undefined) {
        const b = pl.stick.beam;
        const st = beamStaticEndForces(asm, b);
        const [na, mya, mza, nb, myb, mzb] = pl.stick.local.map((r) => rms(r));
        const peak = [
          Math.abs(st[0]) + 3 * na, 0, 0, 0, Math.hypot(st[4], st[5]) + 3 * Math.hypot(mya, mza), 0,
          Math.abs(st[6]) + 3 * nb, 0, 0, 0, Math.hypot(st[10], st[11]) + 3 * Math.hypot(myb, mzb), 0,
        ];
        const s = beamStress(peak, d);
        out.peakStress = Math.max(s.a, s.b);
        const info = asm.beams[b];
        // The closed form of the part holds no axial load; the assembled beam has the gravity load in it.
        if (!Number.isNaN(info.firstResonanceHz)) out.firstResonanceHz = Math.min(out.firstResonanceHz, info.firstResonanceHz);
        if (info.staticAxial < 0) out.bucklingMargin = info.eulerLoad / (-info.staticAxial + 3 * rms(pl.stick.axial));
      } else if (pl.stick.stress !== undefined) {
        out.peakStress = 3 * rms(pl.stick.stress);
      }
      out.stressMargin = out.peakStress > 0 ? allow / out.peakStress : Infinity;
      if (!(d > 0)) out.stressMargin = Infinity;
    }
    return out;
  });
}
