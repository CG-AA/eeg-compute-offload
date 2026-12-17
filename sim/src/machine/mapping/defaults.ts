// Default design and the clamping of unusable design values (docs/plans/machine.md 4.2 and 4.13).
import type { DesignParams, LimitCheck } from "../../contracts";
import { MATERIALS } from "./materials";

/** The realistic default design (decision D-M5). A fresh object on every call. */
export function defaultParams(): DesignParams {
  return {
    variant: "full",
    isolation: 1,
    timeScale: 2,
    metresPerVolt: 1e-6,
    mass: 0.02,
    stick: { diameter: 0.8e-3, length: 0.04, material: "steel" },
    stickDiameterScale: { suspension: 0.35, intrinsic: 1, extrinsic: 0.6 },
    followerBandwidthHz: 2000,
    gravity: true,
    tolerance: { diameterPct: 0, massPct: 0, damperPct: 0, seed: 1 },
    idealised: false,
  };
}

function asNumber(v: unknown): number {
  return typeof v === "number" ? v : Number.NaN;
}

function paramsCheck(field: string, given: unknown, used: number, unit: string, why: string): LimitCheck {
  const value = asNumber(given);
  return {
    id: "params",
    ok: false,
    value,
    limit: used,
    unit,
    message: `${field} = ${String(given)} is not usable (${why}); the design uses ${used} instead.`,
  };
}

/**
 * Clamps unusable values (4.2) and reports each replacement as a failing check "params" (or "material" for an
 * unknown stick material). Never throws. The result is a new object; the input is not changed.
 */
export function sanitiseParams(p: DesignParams): { params: DesignParams; checks: LimitCheck[] } {
  const d = defaultParams();
  const checks: LimitCheck[] = [];
  const src = (p ?? {}) as Partial<DesignParams>;

  /** A value that must be finite and > 0; otherwise the default. */
  const positive = (field: string, given: unknown, def: number, unit: string): number => {
    const v = asNumber(given);
    if (Number.isFinite(v) && v > 0) return v;
    checks.push(paramsCheck(field, given, def, unit, "must be finite and > 0"));
    return def;
  };

  let variant: DesignParams["variant"] = d.variant;
  if (src.variant === "full" || src.variant === "reduced") variant = src.variant;
  else checks.push({ id: "params", ok: false, value: Number.NaN, limit: 0, unit: "-", message: `variant = ${String(src.variant)} is not "full" or "reduced"; the design uses "full".` });

  let isolation = asNumber(src.isolation);
  if (!Number.isFinite(isolation)) {
    checks.push(paramsCheck("isolation", src.isolation, d.isolation, "-", "must be finite, in [0, 1]"));
    isolation = d.isolation;
  } else if (isolation < 0 || isolation > 1) {
    const used = Math.min(1, Math.max(0, isolation));
    checks.push(paramsCheck("isolation", src.isolation, used, "-", "must lie in [0, 1]"));
    isolation = used;
  }

  const timeScale = positive("timeScale", src.timeScale, d.timeScale, "-");
  const metresPerVolt = positive("metresPerVolt", src.metresPerVolt, d.metresPerVolt, "m");
  const mass = positive("mass", src.mass, d.mass, "kg");

  const stickIn = (src.stick ?? {}) as Partial<DesignParams["stick"]>;
  const diameter = positive("stick.diameter", stickIn.diameter, d.stick.diameter, "m");
  const length = positive("stick.length", stickIn.length, d.stick.length, "m");
  let material = d.stick.material;
  if (typeof stickIn.material === "string" && Object.prototype.hasOwnProperty.call(MATERIALS, stickIn.material)) {
    material = stickIn.material;
  } else {
    checks.push({
      id: "material",
      ok: false,
      value: Number.NaN,
      limit: 0,
      unit: "-",
      message: `stick.material = "${String(stickIn.material)}" is not a known material (${Object.keys(MATERIALS).join(", ")}); the design uses "steel".`,
    });
  }

  const scaleIn = (src.stickDiameterScale ?? {}) as Partial<DesignParams["stickDiameterScale"]>;
  const scale = {
    suspension: positive("stickDiameterScale.suspension", scaleIn.suspension, d.stickDiameterScale.suspension, "-"),
    intrinsic: positive("stickDiameterScale.intrinsic", scaleIn.intrinsic, d.stickDiameterScale.intrinsic, "-"),
    extrinsic: positive("stickDiameterScale.extrinsic", scaleIn.extrinsic, d.stickDiameterScale.extrinsic, "-"),
  };

  let followerBandwidthHz = asNumber(src.followerBandwidthHz);
  if (!(followerBandwidthHz > 0)) {
    checks.push(paramsCheck("followerBandwidthHz", src.followerBandwidthHz, d.followerBandwidthHz, "Hz", "must be > 0 or Infinity"));
    followerBandwidthHz = d.followerBandwidthHz;
  }

  const tolIn = (src.tolerance ?? {}) as Partial<DesignParams["tolerance"]>;
  const pct = (field: string, given: unknown): number => {
    const v = asNumber(given);
    if (Number.isFinite(v) && v >= 0) return v;
    checks.push(paramsCheck(`tolerance.${field}`, given, 0, "%", "must be finite and >= 0"));
    return 0;
  };
  const diameterPct = pct("diameterPct", tolIn.diameterPct);
  const massPct = pct("massPct", tolIn.massPct);
  const damperPct = pct("damperPct", tolIn.damperPct);
  let seed = asNumber(tolIn.seed);
  if (!(Number.isInteger(seed) && seed >= 0 && seed <= Number.MAX_SAFE_INTEGER)) {
    const used = Number.isFinite(seed) ? Math.min(Number.MAX_SAFE_INTEGER, Math.abs(Math.round(seed))) : d.tolerance.seed;
    checks.push(paramsCheck("tolerance.seed", tolIn.seed, used, "-", "must be an integer >= 0"));
    seed = used;
  }

  const gravity = typeof src.gravity === "boolean" ? src.gravity : d.gravity;
  if (typeof src.gravity !== "boolean") checks.push({ id: "params", ok: false, value: Number.NaN, limit: 0, unit: "-", message: `gravity = ${String(src.gravity)} is not a boolean; the design uses ${d.gravity}.` });
  const idealised = typeof src.idealised === "boolean" ? src.idealised : d.idealised;
  if (typeof src.idealised !== "boolean") checks.push({ id: "params", ok: false, value: Number.NaN, limit: 0, unit: "-", message: `idealised = ${String(src.idealised)} is not a boolean; the design uses ${d.idealised}.` });

  return {
    params: {
      variant,
      isolation,
      timeScale,
      metresPerVolt,
      mass,
      stick: { diameter, length, material },
      stickDiameterScale: scale,
      followerBandwidthHz,
      gravity,
      tolerance: { diameterPct, massPct, damperPct, seed },
      idealised,
    },
    checks,
  };
}
