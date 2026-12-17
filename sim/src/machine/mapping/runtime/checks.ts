// Dynamic limit checks (docs/plans/machine.md 4.12, rows with source "dynamic"): stability, travel,
// follower-stroke, stress, buckling, guide-resonance. Loads come from physicalLoads at drive level 1 and prior knobs.
import type { Contraption, LimitCheck, PartLoad } from "../../../contracts";
import { poles, stateSpace } from "../../mechanics";
import { BAND_TOP_HZ, BUCKLING_MARGIN_MIN, FOLLOWER_STROKE_MAX, RES_RATIO, TRAVEL_STIFFENING_MAX } from "../constants";
import type { ParasiticMode } from "../types";
import { fmt, followerGains, internalOf, priorKnobs } from "./internal";

/** Largest real part of a pole of the operating system [1/s, machine time]. */
export function largestPoleReal(c: Contraption, knobs?: Float64Array): number {
  const it = internalOf(c);
  const ss = stateSpace(it.asm.system, followerGains(c, knobs ?? priorKnobs(c.knobs)));
  const p = poles(ss, false);
  let mx = -Infinity;
  for (let i = 0; i < p.re.length; i++) mx = Math.max(mx, p.re[i]);
  return mx;
}

export function dynamicChecks(c: Contraption, loads: readonly PartLoad[], parasitic: readonly ParasiticMode[]): LimitCheck[] {
  const it = internalOf(c);
  const ts = c.params.timeScale;
  const out: LimitCheck[] = [];
  const partOf = new Map(c.parts.map((q) => [q.id, q]));

  // Stability, reported in model time.
  const re = largestPoleReal(c) * ts;
  out.push({
    id: "stability",
    ok: re < 0,
    value: re,
    limit: 0,
    unit: "1/s (model)",
    message:
      re < 0
        ? `largest real part of a pole ${fmt(re)} 1/s (model time): the machine is stable at the prior knobs.`
        : `a pole has real part ${fmt(re)} 1/s (model time), not below 0: the machine is unstable at the prior knobs.`,
  });

  // Travel of every mass: stretch stiffening 0.96 (delta / d)^2 of its clamped rods stays below the limit.
  const unitOfNode = new Map<number, number>();
  it.layout.massNode.forEach((node, i) => unitOfNode.set(node, i));
  const factor = Math.sqrt(TRAVEL_STIFFENING_MAX / 0.96);
  for (const l of loads) {
    const q = partOf.get(l.partId);
    if (!q) continue;
    if (q.kind === "mass") {
      const u = unitOfNode.get(q.nodes[0]);
      const ds = u === undefined ? Number.NaN : (it.sizing.units[u]?.built.rodDiameter[0] ?? Number.NaN);
      const limit = factor * ds;
      const value = 3 * l.rmsDisplacement;
      const ok = value <= limit;
      out.push({
        id: "travel",
        partId: q.id,
        ok,
        value,
        limit,
        unit: "m",
        message: ok
          ? `${q.id}: 3 sigma motion ${fmt(value * 1e6)} micrometres, limit ${fmt(limit * 1e6)} micrometres (stretch stiffening of the rods below ${100 * TRAVEL_STIFFENING_MAX} %).`
          : `${q.id}: 3 sigma motion ${fmt(value * 1e6)} micrometres exceeds ${fmt(limit * 1e6)} micrometres: the clamped rods stiffen by more than ${100 * TRAVEL_STIFFENING_MAX} % and the linear model no longer holds. A smaller metresPerVolt helps.`,
      });
    } else if (q.kind === "follower") {
      const value = 3 * l.rmsDisplacement;
      const ok = value <= FOLLOWER_STROKE_MAX;
      out.push({
        id: "follower-stroke",
        partId: q.id,
        ok,
        value,
        limit: FOLLOWER_STROKE_MAX,
        unit: "m",
        message: ok
          ? `${q.id}: 3 sigma stage stroke ${fmt(value * 1e6)} micrometres, limit ${fmt(FOLLOWER_STROKE_MAX * 1e6)} micrometres.`
          : `${q.id}: 3 sigma stage stroke ${fmt(value * 1e6)} micrometres exceeds ${fmt(FOLLOWER_STROKE_MAX * 1e6)} micrometres (piezo stage): a smaller metresPerVolt or a smaller follower gain (thicker link sticks) helps.`,
      });
    } else if (q.kind === "stick") {
      const allow = it.sizing.material.yield;
      const okS = l.peakStress <= allow;
      out.push({
        id: "stress",
        partId: q.id,
        ok: okS,
        value: l.peakStress,
        limit: allow,
        unit: "Pa",
        message: okS
          ? `${q.id}: peak stress ${fmt(l.peakStress / 1e6)} MPa (static plus 3 sigma), allowable ${fmt(allow / 1e6)} MPa.`
          : `${q.id}: peak stress ${fmt(l.peakStress / 1e6)} MPa (static plus 3 sigma) exceeds the allowable ${fmt(allow / 1e6)} MPa of ${it.sizing.material.name}.`,
      });
      if (Number.isFinite(l.bucklingMargin)) {
        const okB = l.bucklingMargin >= BUCKLING_MARGIN_MIN;
        out.push({
          id: "buckling",
          partId: q.id,
          ok: okB,
          value: l.bucklingMargin,
          limit: BUCKLING_MARGIN_MIN,
          unit: "-",
          message: okB
            ? `${q.id}: Euler load over compression (static plus 3 sigma) ${fmt(l.bucklingMargin)}, at least ${BUCKLING_MARGIN_MIN} needed.`
            : `${q.id}: Euler load over compression (static plus 3 sigma) is only ${fmt(l.bucklingMargin)} (at least ${BUCKLING_MARGIN_MIN} needed): the rod may buckle under the weight. A smaller time scale (stiffer, shorter rods) or a lighter mass helps.`,
        });
      }
    }
  }

  // Lowest guide mode (frame mode only).
  if (it.sizing.mode === "frame") {
    const limit = (RES_RATIO * BAND_TOP_HZ) / ts;
    let lowest = Infinity;
    for (const m of parasitic) if (m.kind === "guide") lowest = Math.min(lowest, m.freqHz);
    const ok = lowest >= limit;
    out.push({
      id: "guide-resonance",
      ok,
      value: lowest,
      limit,
      unit: "Hz (machine)",
      message: !Number.isFinite(lowest)
        ? "no guide mode was found (the condensed guide degrees of freedom carry no mass)."
        : ok
          ? `lowest guide mode ${fmt(lowest)} Hz (machine), limit ${fmt(limit)} Hz.`
          : `a guide mode at ${fmt(lowest)} Hz (machine) is below ${fmt(limit)} Hz (${RES_RATIO} times the band top over the time scale): the masses rock or twist inside the band.`,
    });
  }
  return out;
}
