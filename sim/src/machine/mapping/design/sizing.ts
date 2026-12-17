// Physical sizing of the machine from the network (docs/plans/machine.md 4.2, decisions D-M4, D-M7, D-M8).
//
//   m x'' + c_i x' + kTot_i x = sum_l kc_l Lag_l{ x_source } + F_i
//   kTot_i = m a0_i / ts^2,  c_i = m a1_i / ts,  kc_l = m coef_l factor_l / ts^2,  lag = delay_l ts,
//   F_i = (m beta mpv / ts^2) u,  sensor = x / mpv.
// A link is a follower of gain g and a stick of stiffness kLink: kLink g = kc, kLink = |kc0| / G, g0 = sign(kc0) G.
import type { DesignParams, LimitCheck } from "../../../contracts";
import { rodSection } from "../../mechanics";
import {
  BAND_BOTTOM_HZ,
  BAND_TOP_HZ,
  BUILD_FLOOR_SHARE,
  DAMPER,
  MASS_TRIM_MIN,
  RODS,
  TRIM_FRACTION_LINK,
  TRIM_FRACTION_SUSPENSION,
} from "../constants";
import { materialOf } from "../materials";
import type { LinkSizing, NetworkSpec, Sizing, UnitSizing } from "../types";
import { designFactors } from "./network";

/** Cantilever stiffness of a stick clamped in the stage with a force-only tip joint: 3 E I / L^3. */
export function linkStickStiffness(E: number, diameter: number, length: number): number {
  return (3 * E * rodSection(diameter).I) / (length * length * length);
}

/** Fixed-guided rod stiffness: 12 E I / L^3. */
export function rodStiffness(E: number, diameter: number, length: number): number {
  return (12 * E * rodSection(diameter).I) / (length * length * length);
}

/** Follower lags in machine seconds (4.2): t1 = delay ts, tb = 1 / (2 pi bandwidth), first lag shortened by tb. */
export function followerLags(delay: number, timeScale: number, bandwidthHz: number, idealised: boolean): number[] {
  const t1 = delay * timeScale;
  const tb = idealised || !Number.isFinite(bandwidthHz) ? 0 : 1 / (2 * Math.PI * bandwidthHz);
  if (tb === 0) return t1 > 0 ? [t1] : [];
  return t1 > tb ? [t1 - tb, tb] : [tb];
}

/**
 * Mass of the aluminium vane of an eddy-current damper of constant c [kg]: c = geometry sigma B^2 volume, so
 * vane = c rho / (geometry sigma B^2). The vane moves with the population mass and is part of the moving mass.
 */
export function vaneMass(c: number): number {
  return (Math.max(c, 0) * DAMPER.rho) / (DAMPER.geometry * DAMPER.sigma * DAMPER.B * DAMPER.B);
}

/**
 * Steel body mass of unit i after the trim, before the floor: the moving mass less the stick mass that rides on the
 * unit (frame mode only) and less the damper vane, which also moves with the unit:
 * m - 8 (13/35) rho A(d_s) L_i - sum over incoming links (33/140) rho (A(powered) + A(passive)) stick.length
 *   - vaneMass(damper_i).
 * Design values (no tolerance); `sizing.units[i].damper` must already be the design damper (after its trim).
 */
export function trimmedMassRaw(net: NetworkSpec, sizing: Sizing, i: number): number {
  const p = sizing.params;
  const u = sizing.units[i];
  let m = p.mass - vaneMass(u.damper);
  if (sizing.mode === "lumped") return m;
  const rho = sizing.material.rho;
  m -= RODS * TRIM_FRACTION_SUSPENSION * rho * rodSection(u.rodDiameter).A * u.rodLength;
  net.links.forEach((l, k) => {
    if (l.target !== i) return;
    const s = sizing.links[k];
    m -= TRIM_FRACTION_LINK * rho * (rodSection(s.poweredDiameter).A + rodSection(s.passiveDiameter).A) * s.length;
  });
  return m;
}

/**
 * Steel body mass of unit i [kg] as designed: the lumped mass at the mass node (body plus vane) less the vane.
 * Floored at MASS_TRIM_MIN * m, so the geometry stays finite when the design is infeasible (check mass-trim fails).
 */
export function bodyMass(sizing: Sizing, i: number): number {
  const u = sizing.units[i];
  return Math.max(u.lumpedMass - vaneMass(u.damper), MASS_TRIM_MIN * sizing.params.mass);
}

/**
 * Sizes every unit and link at the design point (knob = priorMean). `params` should be sanitised.
 * Returns the sizing and the checks only sizing can see (`sizing`: a unit whose total stiffness is not positive).
 * The static limit checks of 4.12 (negative-stiffness, mass-trim, slenderness, ...) are made by `staticChecks`,
 * not here, so the two lists never repeat a check.
 */
export function sizeMachine(net: NetworkSpec, params: DesignParams): { sizing: Sizing; checks: LimitCheck[] } {
  const checks: LimitCheck[] = [];
  const material = materialOf(params.stick.material);
  const E = material.E;
  const ts = params.timeScale;
  const m = params.mass;
  const mpv = params.metresPerVolt;
  const L = params.stick.length;
  const iota = params.isolation;
  const mode: Sizing["mode"] = params.idealised ? "lumped" : "frame";
  const fac0 = designFactors(net);

  // ---- Links: coupling at the design point, class gain, stick diameters.
  const kc0 = net.links.map((l, k) => (m * l.coef * fac0[k]) / (ts * ts));
  const classes = ["intrinsic", "extrinsic"] as const;
  const dNom = { intrinsic: params.stick.diameter * params.stickDiameterScale.intrinsic, extrinsic: params.stick.diameter * params.stickDiameterScale.extrinsic };
  const maxKc = { intrinsic: 0, extrinsic: 0 };
  net.links.forEach((l, k) => {
    const a = Math.abs(kc0[k]);
    if (Number.isFinite(a) && a > maxKc[l.class]) maxKc[l.class] = a;
  });
  const G = { intrinsic: Number.NaN, extrinsic: Number.NaN };
  for (const c of classes) {
    if (maxKc[c] > 0) G[c] = maxKc[c] / linkStickStiffness(E, dNom[c], L);
  }
  const links: LinkSizing[] = net.links.map((l, k) => {
    const lags = followerLags(l.delay, ts, params.followerBandwidthHz, params.idealised);
    const a = Math.abs(kc0[k]);
    const g = G[l.class];
    if (!(a > 0) || !Number.isFinite(g) || !Number.isFinite(a)) {
      return { kc0: kc0[k], kLink: 0, gain0: 0, lags, diameter: 0, length: L, poweredDiameter: 0, passiveDiameter: 0, built: { poweredDiameter: 0, passiveDiameter: 0 } };
    }
    const diameter = dNom[l.class] * Math.pow(a / maxKc[l.class], 0.25);
    const poweredDiameter = iota > 0 ? diameter * Math.pow(iota, 0.25) : 0;
    const passiveDiameter = iota < 1 ? diameter * Math.pow(1 - iota, 0.25) : 0;
    return {
      kc0: kc0[k],
      kLink: a / g,
      gain0: Math.sign(kc0[k]) * g,
      lags,
      diameter,
      length: L,
      poweredDiameter,
      passiveDiameter,
      built: { poweredDiameter, passiveDiameter },
    };
  });

  // ---- Units: total stiffness, damping, suspension, rods, trim.
  const dampingRefHz = Math.sqrt(BAND_BOTTOM_HZ * BAND_TOP_HZ) / ts;
  const ds = params.stick.diameter * params.stickDiameterScale.suspension;
  const Is = rodSection(ds).I;
  const kIn = new Float64Array(net.units.length);
  net.links.forEach((l, k) => (kIn[l.target] += links[k].kLink));

  const units0 = net.units.map((u, i) => {
    const kTot = (m * u.a0) / (ts * ts);
    const cNeed = (m * u.a1) / ts;
    const kSusp = kTot - kIn[i];
    const share = kTot > 0 ? kSusp / kTot : -1;
    const naturalHz = kTot > 0 ? Math.sqrt(kTot / m) / (2 * Math.PI) : 0;
    const zeta = kTot > 0 ? cNeed / (2 * Math.sqrt(kTot * m)) : 0;
    let kSuspBuilt = Math.max(kSusp, BUILD_FLOOR_SHARE * Math.abs(kTot));
    if (!(kSuspBuilt > 0) || !Number.isFinite(kSuspBuilt)) {
      // Geometry only: the design is infeasible and is reported by the checks.
      kSuspBuilt = BUILD_FLOOR_SHARE * m * Math.pow((2 * Math.PI * BAND_TOP_HZ) / ts, 2);
    }
    if (!(kTot > 0)) {
      checks.push({
        id: "sizing",
        partId: `mass:${u.id}`,
        ok: false,
        value: kTot,
        limit: 0,
        unit: "N/m",
        message: `population ${u.id} needs a total stiffness of ${kTot.toPrecision(3)} N/m, which is not positive: it is unstable on its own and cannot be built.`,
      });
    }
    const rodLength = Math.cbrt((RODS * 12 * E * Is) / kSuspBuilt);
    return { kTot, cNeed, kIn: kIn[i], kSusp, share, naturalHz, zeta, kSuspBuilt, rodLength };
  });

  const draft: Sizing = {
    params,
    material,
    G,
    units: units0.map((u) => ({
      kTot: u.kTot,
      cNeed: u.cNeed,
      kIn: u.kIn,
      kSusp: u.kSusp,
      share: u.share,
      naturalHz: u.naturalHz,
      zeta: u.zeta,
      rodDiameter: ds,
      rodLength: u.rodLength,
      lumpedMass: m,
      damper: u.cNeed,
      built: { rodDiameter: new Array<number>(RODS).fill(ds), lumpedMass: m, damper: u.cNeed },
    })),
    links,
    drives: net.drives.map((d) => ({ region: d.region, unit: d.unit, forcePerUnit: (m * d.beta * mpv) / (ts * ts) })),
    sensorScale: 1 / mpv,
    dampingRefHz,
    mode,
  };
  if (mode === "lumped") return { sizing: draft, checks };

  // ---- Frame mode: trim the lumped parts by the stick mass that rides on them and by the material damping.
  // The lumped mass at the node is the steel body plus the damper vane; the body is what remains of m after the
  // riding stick mass and the vane are taken off (floored at MASS_TRIM_MIN m), so the moving mass stays m.
  const eta = material.lossFactor;
  const trimmed: Sizing = {
    ...draft,
    units: draft.units.map((u, i) => ({ ...u, damper: Math.max(0, u.cNeed - (eta / (2 * Math.PI * dampingRefHz)) * (units0[i].kSuspBuilt + u.kIn)) })),
  };
  const units: UnitSizing[] = trimmed.units.map((u, i) => {
    const body = Math.max(trimmedMassRaw(net, trimmed, i), MASS_TRIM_MIN * m);
    const lumpedMass = body + vaneMass(u.damper);
    return { ...u, lumpedMass, built: { rodDiameter: new Array<number>(RODS).fill(ds), lumpedMass, damper: u.damper } };
  });
  return { sizing: { ...trimmed, units }, checks };
}

/** Suspension stiffness of the eight design rods, max(kSusp, BUILD_FLOOR_SHARE |kTot|) by construction (4.2). */
export function suspensionBuilt(sizing: Sizing, i: number): number {
  const u = sizing.units[i];
  return rodStiffness(sizing.material.E, u.rodDiameter, u.rodLength) * RODS;
}
