// Static limit checks (docs/plans/machine.md 4.12, rows with source "static" except params/material, which come
// from sanitiseParams). All of them are made here, once: negative-stiffness and mass-trim per unit, slenderness
// and stick-resonance per stick part, damper per damper part, delay-model per machine.
//
// stick-resonance: the part's closed form (props.firstResonanceHz) holds no axial load. In frame mode, after the
// assembly, the caller passes the kernel's first internal frequency of each beam (with the gravity axial load in
// its geometric stiffness), and the check uses the lower of the two (beamResonances). Gravity compression lowers
// the resonance of the lower suspension rods by about 9 to 18 %.
import type { LimitCheck } from "../../../contracts";
import { BAND_TOP_HZ, DAMPER, MASS_TRIM_MIN, MIN_SUSP_SHARE, RES_RATIO, SLENDERNESS_MIN } from "../constants";
import type { NetworkSpec, Part, Sizing } from "../types";
import { trimmedMassRaw } from "./sizing";

function fmt(x: number): string {
  return Number.isFinite(x) ? String(Number(x.toPrecision(3))) : String(x);
}

/**
 * First resonance of every part [Hz, machine]: min(closed form, assembled beam) for a stick that is a beam, the
 * closed form for any other stick, NaN for a part that is not a stick.
 */
export function beamResonances(parts: readonly Part[], beamOfPart: ArrayLike<number>, beams: readonly { readonly firstResonanceHz: number }[]): Float64Array {
  return Float64Array.from(parts, (q, k) => {
    if (q.kind !== "stick") return Number.NaN;
    const closed = q.props.firstResonanceHz;
    const b = beamOfPart[k];
    const kernel = b >= 0 && b < beams.length ? beams[b].firstResonanceHz : Infinity;
    return Number.isNaN(kernel) ? closed : Math.min(closed, kernel);
  });
}

/**
 * `resonanceHz` (optional, per part index): first resonance to judge each stick by, from beamResonances after the
 * assembly. Without it the closed form of the part props is used (lumped mode, or before or without an assembly).
 */
export function staticChecks(net: NetworkSpec, sizing: Sizing, parts: readonly Part[], resonanceHz?: ArrayLike<number>): LimitCheck[] {
  const p = sizing.params;
  const out: LimitCheck[] = [];

  net.units.forEach((u, i) => {
    const us = sizing.units[i];
    const ok = us.share >= MIN_SUSP_SHARE;
    out.push({
      id: "negative-stiffness",
      partId: `mass:${u.id}`,
      ok,
      value: us.share,
      limit: MIN_SUSP_SHARE,
      unit: "-",
      message: ok
        ? `${u.id}: the suspension carries ${fmt(100 * us.share)} % of the total stiffness ${fmt(us.kTot)} N/m.`
        : `${u.id}: the suspension would need ${fmt(us.kSusp)} N/m, a share of ${fmt(us.share)} of the total ${fmt(us.kTot)} N/m (at least ${MIN_SUSP_SHARE} needed): the link sticks on this mass are too stiff for the follower gain. Thinner or longer link sticks, a larger mass or a smaller time scale raise the gain.`,
    });
  });

  net.units.forEach((u, i) => {
    const raw = trimmedMassRaw(net, sizing, i);
    const share = raw / p.mass;
    const ok = share >= MASS_TRIM_MIN;
    out.push({
      id: "mass-trim",
      partId: `mass:${u.id}`,
      ok,
      value: share,
      limit: MASS_TRIM_MIN,
      unit: "-",
      message: ok
        ? `${u.id}: the steel body is ${fmt(100 * share)} % of the moving mass after removing the stick mass that rides on it and the damper vane.`
        : `${u.id}: the sticks riding on the mass and the damper vane leave only ${fmt(100 * share)} % of the moving mass for the body (at least ${100 * MASS_TRIM_MIN} % needed): use thinner or shorter sticks, a larger time scale or a larger mass.`,
    });
  });

  const resLimit = (RES_RATIO * BAND_TOP_HZ) / p.timeScale;
  parts.forEach((q, k) => {
    if (q.kind !== "stick") return;
    const slender = q.props.length / q.props.diameter;
    out.push({
      id: "slenderness",
      partId: q.id,
      ok: slender >= SLENDERNESS_MIN,
      value: slender,
      limit: SLENDERNESS_MIN,
      unit: "-",
      message:
        slender >= SLENDERNESS_MIN
          ? `${q.id}: length over diameter ${fmt(slender)}.`
          : `${q.id}: length over diameter ${fmt(slender)} is below ${SLENDERNESS_MIN}; beam theory does not hold for so stubby a stick.`,
    });
    const given = resonanceHz === undefined ? Number.NaN : resonanceHz[k];
    const f1 = Number.isNaN(given) ? q.props.firstResonanceHz : given;
    const loaded = f1 < q.props.firstResonanceHz ? " with its gravity load" : "";
    out.push({
      id: "stick-resonance",
      partId: q.id,
      ok: f1 >= resLimit,
      value: f1,
      limit: resLimit,
      unit: "Hz (machine)",
      message:
        f1 >= resLimit
          ? `${q.id}: first resonance${loaded} ${fmt(f1)} Hz (machine), limit ${fmt(resLimit)} Hz.`
          : `${q.id}: first resonance${loaded} ${fmt(f1)} Hz (machine) is below ${fmt(resLimit)} Hz (${RES_RATIO} times the band top ${BAND_TOP_HZ} Hz model over the time scale); the stick will show in the spectra.`,
    });
  });

  for (const q of parts) {
    if (q.kind !== "damper") continue;
    const frac = q.props.conductorMassFraction;
    out.push({
      id: "damper",
      partId: q.id,
      ok: frac <= DAMPER.maxFraction,
      value: frac,
      limit: DAMPER.maxFraction,
      unit: "-",
      message:
        frac <= DAMPER.maxFraction
          ? `${q.id}: eddy-current vane of ${fmt(100 * frac)} % of the moving mass (${DAMPER.B} T, aluminium, geometry factor ${DAMPER.geometry}).`
          : `${q.id}: the eddy-current vane would be ${fmt(100 * frac)} % of the moving mass (at most ${100 * DAMPER.maxFraction} %; ${DAMPER.B} T, aluminium, geometry factor ${DAMPER.geometry}): a larger time scale or a smaller damping need helps.`,
    });
  }

  let maxDelay = 0;
  for (const l of net.links) maxDelay = Math.max(maxDelay, l.delay);
  const pure = net.delayModel === "pure";
  out.push({
    id: "delay-model",
    ok: !pure,
    value: maxDelay,
    limit: 0,
    unit: "s (model)",
    message: pure
      ? `delay model "pure" was requested; the machine plays every link delay as a first-order lag (largest ${fmt(maxDelay * 1000)} ms). Owner decision D1: the machine is judged against its own lag model.`
      : `delay model "${net.delayModel}": the followers realise the link delays as first-order lags (largest ${fmt(maxDelay * 1000)} ms model).`,
  });
  return out;
}
