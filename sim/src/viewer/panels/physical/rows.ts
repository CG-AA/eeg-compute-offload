// Pure row builders of the Physical data panel (docs/plans/viewer.md 5.4, 4.3, addendum G7). No DOM; tested in Node.
// Only unit conversion and ratios of reported numbers happen here: no physics.
import type { KnobSpec, LimitCheck, PartLoad } from "../../../contracts";
import type { MachineView, ModesView, PartView, SweepView, TraceView } from "../../worker/protocol";

/** Top of the judged band in model Hz (PAPER_FREQS_HZ ends at 45). */
export const BAND_TOP_MODEL_HZ = 45;

/** Band top in machine Hz = 45 / timeScale (4.3). */
export function bandTopMachineHz(timeScale: number): number {
  return BAND_TOP_MODEL_HZ / timeScale;
}

/** Resonance margin of a stick = firstResonanceHz / (45 / timeScale) (4.3). */
export function resonanceMargin(firstResonanceHz: number, timeScale: number): number {
  return firstResonanceHz / bandTopMachineHz(timeScale);
}

export interface MarginLimits {
  stress: number;
  buckling: number;
  /** In units of the band top (resonance margin). */
  resonance: number;
}

/** A dimensionless check (a margin or ratio), as opposed to one stated in physical units such as Pa. */
export function isRatioUnit(unit: string): boolean {
  const u = unit.trim();
  return u === "x" || u === "-" || u === "";
}

/**
 * Margin limits as the machine states them in its checks: the `stress` and `buckling` check limits, and the
 * smallest `stick-resonance` limit divided by the band top. Missing checks fall back to 2, 3 and 5.
 * A stress or buckling check given in physical units (for example `stress` with value = peak stress and
 * limit = allowable stress, both in Pa) is not a margin: it means allowable / peak >= 1, so its margin limit is 1.
 */
export function marginLimits(checks: readonly LimitCheck[], timeScale: number): MarginLimits {
  const marginLim = (id: string) => {
    const xs = checks.filter((c) => c.id === id && Number.isFinite(c.limit)).map((c) => (isRatioUnit(c.unit) ? c.limit : 1));
    return xs.length ? Math.min(...xs) : NaN;
  };
  const stress = marginLim("stress");
  const buckling = marginLim("buckling");
  const resHz = Math.min(...checks.filter((c) => c.id === "stick-resonance" && Number.isFinite(c.limit)).map((c) => c.limit));
  return {
    stress: Number.isFinite(stress) ? stress : 2,
    buckling: Number.isFinite(buckling) ? buckling : 3,
    resonance: Number.isFinite(resHz) ? resHz / bandTopMachineHz(timeScale) : 5,
  };
}

/** Which margin a check id judges. */
const MARGIN_OF_CHECK: Readonly<Record<string, keyof MarginLimits>> = { stress: "stress", buckling: "buckling", "stick-resonance": "resonance" };

/** Per-part verdicts: true = met, false = failed. Present only for parts the machine checks one by one. */
export type PartVerdicts = Map<string, Partial<Record<keyof MarginLimits, boolean>>>;

/** The machine's own per-part verdicts from the checks that carry a `partId` (all checks of one kind must pass). */
export function partVerdicts(checks: readonly LimitCheck[]): PartVerdicts {
  const out: PartVerdicts = new Map();
  for (const c of checks) {
    const k = MARGIN_OF_CHECK[c.id];
    if (!k || !c.partId) continue;
    const v = out.get(c.partId) ?? {};
    v[k] = (v[k] ?? true) && c.ok;
    out.set(c.partId, v);
  }
  return out;
}

/**
 * Is a part below its limit for margin `k`? The machine's own per-part check decides when there is one;
 * otherwise the reported margin is compared with the numeric limit.
 */
export function marginLow(verdicts: PartVerdicts, partId: string | null, k: keyof MarginLimits, value: number, limit: number): boolean {
  const own = partId ? verdicts.get(partId)?.[k] : undefined;
  if (own !== undefined) return !own;
  return below(value, limit);
}

function loadMap(loads: readonly PartLoad[] | undefined): Map<string, PartLoad> {
  return new Map((loads ?? []).map((l) => [l.partId, l]));
}

const num = (v: number | undefined): number => (typeof v === "number" ? v : NaN);

// ------------------------------------------------------------------------------------------ limits

export interface LimitRow {
  /** Position in the shown list (failed checks first, then in the machine's order). */
  n: number;
  check: LimitCheck;
}

/** Failed checks first; within each group the machine's order is kept. */
export function limitRows(checks: readonly LimitCheck[]): LimitRow[] {
  const failed = checks.filter((c) => !c.ok);
  const passed = checks.filter((c) => c.ok);
  return [...failed, ...passed].map((check, n) => ({ n, check }));
}

// ------------------------------------------------------------------------------------------ sticks

export type StickClass = "suspension" | "intrinsic" | "extrinsic";

export interface StickRow {
  id: string;
  cls: StickClass | "?";
  diameter: number; // m
  length: number; // m
  stiffness: number; // N/m
  rmsDeflection: number; // m
  rmsForce: number; // N
  peakStress: number; // Pa
  stressMargin: number;
  bucklingMargin: number;
  firstResonanceHz: number; // machine Hz
  resonanceMargin: number;
  /** Which margins are below their limit. */
  low: { stress: boolean; buckling: boolean; resonance: boolean };
  flagged: boolean;
}

function below(v: number, limit: number): boolean {
  return Number.isFinite(limit) && !Number.isNaN(v) && v < limit;
}

export function stickRows(m: MachineView, loads: readonly PartLoad[] | undefined, limits?: MarginLimits): StickRow[] {
  const L = loadMap(loads);
  const ts = m.params.timeScale;
  const lim = limits ?? marginLimits(m.checks, ts);
  const own = partVerdicts(m.checks);
  return m.parts
    .filter((p) => p.kind === "stick")
    .map((p) => {
      const l = L.get(p.id);
      const f1 = l ? l.firstResonanceHz : NaN;
      const row: StickRow = {
        id: p.id,
        cls: p.stickClass ?? "?",
        diameter: num(p.geom.diameter),
        length: num(p.geom.length),
        stiffness: num(p.geom.stiffness),
        rmsDeflection: l ? l.rmsDisplacement : NaN,
        rmsForce: l ? l.rmsForce : NaN,
        peakStress: l ? l.peakStress : NaN,
        stressMargin: l ? l.stressMargin : NaN,
        bucklingMargin: l ? l.bucklingMargin : NaN,
        firstResonanceHz: f1,
        resonanceMargin: resonanceMargin(f1, ts),
        low: { stress: false, buckling: false, resonance: false },
        flagged: false,
      };
      row.low = {
        stress: marginLow(own, p.id, "stress", row.stressMargin, lim.stress),
        buckling: marginLow(own, p.id, "buckling", row.bucklingMargin, lim.buckling),
        resonance: marginLow(own, p.id, "resonance", row.resonanceMargin, lim.resonance),
      };
      row.flagged = row.low.stress || row.low.buckling || row.low.resonance;
      return row;
    });
}

/**
 * Sorted copy. Strings compare by locale-free code units; numbers ascending with NaN always last
 * (whatever the direction) and Infinity above every finite value. Ties keep the input order.
 */
export function sortRows<T, K extends keyof T>(rows: readonly T[], key: K, dir: "asc" | "desc"): T[] {
  const s = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = a.r[key];
      const y = b.r[key];
      if (typeof x === "number" && typeof y === "number") {
        const xn = Number.isNaN(x);
        const yn = Number.isNaN(y);
        if (xn || yn) return xn === yn ? a.i - b.i : xn ? 1 : -1;
        if (x !== y) return x < y ? -s : s;
        return a.i - b.i;
      }
      const xs = String(x);
      const ys = String(y);
      if (xs !== ys) return xs < ys ? -s : s;
      return a.i - b.i;
    })
    .map((e) => e.r);
}

// ------------------------------------------------------------------------------------------ followers and drivers

export interface FollowerRow {
  id: string;
  link: number;
  source: string; // population id
  target: string;
  kind: "self" | "intrinsic" | "extrinsic" | "?";
  /** The knob label of the link, e.g. "A{2} 4->3", when the link is a knob. */
  knob: string;
  gain: number;
  stroke: number; // m rms
  force: number; // N rms
  power: number; // W mean
}

export function followerRows(m: MachineView, loads: readonly PartLoad[] | undefined, knobs?: readonly KnobSpec[]): FollowerRow[] {
  const L = loadMap(loads);
  return m.parts
    .filter((p) => p.kind === "follower")
    .map((p) => {
      const l = L.get(p.id);
      const j = p.link ?? -1;
      const link = m.links[j];
      const pop = (i: number | undefined) => (i === undefined ? "?" : (m.populations[i]?.id ?? String(i)));
      return {
        id: p.id,
        link: j,
        source: pop(link?.source),
        target: pop(link?.target),
        kind: link?.kind ?? "?",
        knob: link?.knob !== undefined ? (knobs?.[link.knob]?.label ?? `knob ${link.knob + 1}`) : "",
        gain: num(p.geom.gain),
        stroke: l ? l.rmsDisplacement : NaN,
        force: l ? l.rmsForce : NaN,
        power: l ? l.powerW : NaN,
      };
    });
}

export interface DriverRow {
  id: string;
  region: string;
  stroke: number;
  force: number;
  power: number;
}

export function driverRows(m: MachineView, loads: readonly PartLoad[] | undefined): DriverRow[] {
  const L = loadMap(loads);
  return m.parts
    .filter((p) => p.kind === "driver")
    .map((p) => {
      const l = L.get(p.id);
      const r = p.region;
      return {
        id: p.id,
        region: r === undefined ? "?" : `${r + 1}: ${m.regions[r] ?? ""}`,
        stroke: l ? l.rmsDisplacement : NaN,
        force: l ? l.rmsForce : NaN,
        power: l ? l.powerW : NaN,
      };
    });
}

/** Sum of finite values (NaN entries are skipped); NaN when none is finite. */
export function finiteSum(xs: readonly number[]): number {
  let s = 0;
  let any = false;
  for (const x of xs)
    if (Number.isFinite(x)) {
      s += x;
      any = true;
    }
  return any ? s : NaN;
}

/** Largest finite value, or NaN. */
export function finiteMax(xs: readonly number[]): number {
  let best = NaN;
  for (const x of xs) if (Number.isFinite(x) && !(x <= best)) best = x;
  return best;
}

/** Smallest value that is not NaN (Infinity counts), or NaN. */
export function smallest(xs: readonly number[]): { value: number; index: number } {
  let value = NaN;
  let index = -1;
  xs.forEach((x, i) => {
    if (!Number.isNaN(x) && (index < 0 || x < value)) {
      value = x;
      index = i;
    }
  });
  return { value, index };
}

export function rowTotals(rows: readonly { stroke: number; force: number; power: number }[]): { stroke: number; force: number; power: number } {
  return { stroke: finiteMax(rows.map((r) => r.stroke)), force: finiteSum(rows.map((r) => r.force)), power: finiteSum(rows.map((r) => r.power)) };
}

// ------------------------------------------------------------------------------------------ overview

export interface Extreme {
  value: number;
  partId: string | null;
}

export interface Overview {
  parts: number;
  totals: MachineView["buildSheet"]["totals"];
  stiffest: Extreme;
  softest: Extreme;
  thickest: Extreme;
  thinnest: Extreme;
  /** Largest rms travel of a mass [m]. */
  travel: Extreme;
  stressMargin: Extreme;
  bucklingMargin: Extreme;
  resonanceMargin: Extreme;
  limits: MarginLimits;
  /**
   * Verdict per margin over all sticks: true = some stick is below its limit (the machine's own per-part
   * check decides where there is one), false = none is, null = no load data yet.
   */
  low: Record<keyof MarginLimits, boolean | null>;
  followerPower: number; // W
  driverPower: number; // W
  bandTopMachineHz: number;
  failedChecks: number;
  /** Sensor noise as model volts rms and as travel [m] (addendum G7, F7). */
  sensorNoiseV: number;
  sensorNoiseM: number;
  /** The machine could not be assembled (zero stand-in): every load figure is left out, not shown as 0 or infinity. */
  noMachine: boolean;
}

/**
 * Loads that describe a real machine. The zero stand-in of a machine that could not be assembled reports zero
 * travel, force and power, so its margins come out as infinity: those are not results and are dropped.
 */
export function usableLoads(m: Pick<MachineView, "block">, loads: readonly PartLoad[] | undefined): readonly PartLoad[] | undefined {
  return m.block?.zero ? undefined : loads;
}

function extreme(parts: readonly PartView[], values: readonly number[], pick: "max" | "min"): Extreme {
  let best = NaN;
  let id: string | null = null;
  values.forEach((v, i) => {
    if (Number.isNaN(v)) return;
    if (id === null || (pick === "max" ? v > best : v < best)) {
      best = v;
      id = parts[i].id;
    }
  });
  return { value: best, partId: id };
}

export function overview(m: MachineView, allLoads: readonly PartLoad[] | undefined, rig: { sensorNoise: number }): Overview {
  const loads = usableLoads(m, allLoads);
  const noMachine = Boolean(m.block?.zero);
  const L = loadMap(loads);
  const ts = m.params.timeScale;
  const limits = marginLimits(m.checks, ts);
  const sticks = m.parts.filter((p) => p.kind === "stick");
  const masses = m.parts.filter((p) => p.kind === "mass");
  const sl = sticks.map((p) => L.get(p.id));
  const stiff = sticks.map((p) => num(p.geom.stiffness));
  const dia = sticks.map((p) => num(p.geom.diameter));
  const loadOf = (k: keyof PartLoad) => (l: PartLoad | undefined) => (l ? (l[k] as number) : NaN);
  const rows = stickRows(m, loads, limits);
  const anyLow = (k: keyof MarginLimits, value: (r: StickRow) => number): boolean | null =>
    rows.some((r) => !Number.isNaN(value(r))) ? rows.some((r) => r.low[k]) : null;
  return {
    parts: m.parts.length,
    totals: m.buildSheet.totals,
    stiffest: extreme(sticks, stiff, "max"),
    softest: extreme(sticks, stiff, "min"),
    thickest: extreme(sticks, dia, "max"),
    thinnest: extreme(sticks, dia, "min"),
    travel: extreme(masses, masses.map((p) => loadOf("rmsDisplacement")(L.get(p.id))), "max"),
    stressMargin: extreme(sticks, sl.map(loadOf("stressMargin")), "min"),
    bucklingMargin: extreme(sticks, sl.map(loadOf("bucklingMargin")), "min"),
    resonanceMargin: extreme(
      sticks,
      sl.map((l) => (l ? resonanceMargin(l.firstResonanceHz, ts) : NaN)),
      "min",
    ),
    limits,
    low: {
      stress: anyLow("stress", (r) => r.stressMargin),
      buckling: anyLow("buckling", (r) => r.bucklingMargin),
      resonance: anyLow("resonance", (r) => r.resonanceMargin),
    },
    followerPower: noMachine ? NaN : finiteSum(m.parts.filter((p) => p.kind === "follower").map((p) => loadOf("powerW")(L.get(p.id)))),
    driverPower: noMachine ? NaN : finiteSum(m.parts.filter((p) => p.kind === "driver").map((p) => loadOf("powerW")(L.get(p.id)))),
    bandTopMachineHz: bandTopMachineHz(ts),
    failedChecks: m.checks.filter((c) => !c.ok).length,
    sensorNoiseV: rig.sensorNoise,
    sensorNoiseM: rig.sensorNoise * m.params.metresPerVolt,
    noMachine,
  };
}

// ------------------------------------------------------------------------------------------ modes

export interface ModeRow {
  index: number;
  freqHz: number; // machine
  freqHzModel: number;
  zeta: number;
  kind: "population" | "parasitic";
  /** Above the band top (in machine Hz): a parasitic mode that is out of the judged band. */
  aboveBand: boolean;
}

export function modeRows(v: ModesView, timeScale: number): ModeRow[] {
  const top = bandTopMachineHz(timeScale);
  return v.modes.map((q) => ({ index: q.index, freqHz: q.freqHz, freqHzModel: q.freqHzModel, zeta: q.zeta, kind: q.kind, aboveBand: q.freqHz > top }));
}

// ------------------------------------------------------------------------------------------ meter scale

/** Log meter position in [0, 1] of a margin over [lo, hi]; Infinity gives 1, NaN or <= 0 gives 0. */
export function meterFraction(v: number, lo = 0.5, hi = 1000): number {
  if (v === Infinity) return 1;
  if (!(v > 0)) return 0;
  const t = (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo));
  return Math.min(1, Math.max(0, t));
}

// ------------------------------------------------------------------------------------------ plots

export interface TraceSeries {
  x: Float64Array; // model seconds
  series: { region: number; y: Float32Array; rms: number }[];
  /** um of travel per model volt: metresPerVolt * 1e6. */
  travelPerVolt: number;
  /** Regions not drawn (more than `max`). */
  hidden: number;
}

function rmsOf(y: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < y.length; i++) s += y[i] * y[i];
  return y.length ? Math.sqrt(s / y.length) : 0;
}

/**
 * Region read-outs against model time. With more than `max` regions the driven region and the
 * `max - 1` others with the largest rms response are kept, in region order.
 */
export function traceSeries(t: TraceView, max = 4): TraceSeries {
  const x = Float64Array.from({ length: t.steps }, (_v, k) => k * t.dt);
  const all = t.readout.map((y, region) => ({ region, y, rms: rmsOf(y) }));
  let keep = all;
  if (all.length > max) {
    const driven = Math.max(0, Math.min(all.length - 1, Math.round(t.spec.region)));
    const others = all
      .filter((s) => s.region !== driven)
      .sort((a, b) => b.rms - a.rms || a.region - b.region)
      .slice(0, max - 1)
      .map((s) => s.region);
    const set = new Set([driven, ...others]);
    keep = all.filter((s) => set.has(s.region));
  }
  return { x, series: keep, travelPerVolt: t.metresPerVolt * 1e6, hidden: all.length - keep.length };
}

/** |T| of entry (out, inp) of a [F, M, U] array, or null when the array is absent or too small. */
export function sweepMagnitude(a: SweepView["machine"], out: number, inp: number): Float64Array | null {
  if (!a || a.shape.length !== 3) return null;
  const [F, M, U] = a.shape;
  if (out < 0 || out >= M || inp < 0 || inp >= U) return null;
  const y = new Float64Array(F);
  for (let f = 0; f < F; f++) {
    const k = (f * M + out) * U + inp;
    y[f] = Math.hypot(a.re[k], a.im[k]);
  }
  return y;
}

/** Default sweep: 1 Hz to 20 x the band top (model Hz), log spaced. */
export const SWEEP_SPEC = { fMin: 1, fMax: 20 * BAND_TOP_MODEL_HZ, points: 240 } as const;

/** Distinct stick resonances [machine Hz], ascending, merged when within 0.5 % of each other. */
export function stickResonances(rows: readonly StickRow[]): number[] {
  const fs = rows
    .map((r) => r.firstResonanceHz)
    .filter((f) => Number.isFinite(f) && f > 0)
    .sort((a, b) => a - b);
  const out: number[] = [];
  for (const f of fs) if (!out.length || f > out[out.length - 1] * 1.005) out.push(f);
  return out;
}
