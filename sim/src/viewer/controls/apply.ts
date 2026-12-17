// applyControl and shownValue (docs/plans/viewer.md 3.2, addendum G3). Pure; never mutates the state.
import type { DelayModel } from "../../contracts";
import type { AppState, MaskPreset } from "../state/types";
import { getPath, setPath } from "../state/store";
import { scaleLeadField } from "../state/tableOps";
import { controlDef } from "./registry";

export interface ApplyResult {
  state: AppState;
  /** Set by "regions" and "mask-preset": the controller must fetch this table from the worker and install it. */
  tableRequest?: { regions: number; preset: MaskPreset; delayModel: DelayModel };
}

const MASK_PRESETS: readonly MaskPreset[] = ["H1", "chain", "hub", "full"];

function toNumber(id: string, shown: number | string | boolean): number {
  const v = typeof shown === "number" ? shown : Number(shown);
  if (!Number.isFinite(v)) throw new RangeError(`Control "${id}" needs a number, got "${String(shown)}".`);
  return v;
}

/** Pure. `shown` is in shown units (mm, g, %, ...). Never mutates `state`. Unknown id throws. */
export function applyControl(state: AppState, id: string, shown: number | string | boolean): ApplyResult {
  const def = controlDef(id);
  switch (def.special) {
    case "regions": {
      const n = Math.max(2, Math.min(8, Math.round(toNumber(id, shown))));
      const preset: MaskPreset = state.tableMeta.maskPreset === "custom" ? "H1" : state.tableMeta.maskPreset;
      const next = { ...state, tableMeta: { ...state.tableMeta, regions: n, maskPreset: preset } };
      return { state: next, tableRequest: { regions: n, preset, delayModel: state.table.delayModel } };
    }
    case "maskPreset": {
      const preset = String(shown) as MaskPreset;
      if (!MASK_PRESETS.includes(preset)) throw new RangeError(`Unknown link pattern "${String(shown)}".`);
      const next = { ...state, tableMeta: { ...state.tableMeta, maskPreset: preset } };
      return { state: next, tableRequest: { regions: state.tableMeta.regions, preset, delayModel: state.table.delayModel } };
    }
    case "signalScale": {
      const s = toNumber(id, shown);
      return {
        state: {
          ...state,
          tableMeta: { ...state.tableMeta, signalScale: s },
          table: { ...state.table, L: scaleLeadField(state.tableMeta.baseL, s) },
        },
      };
    }
    case "followerIdeal": {
      const on = Boolean(shown);
      const bw = state.design.followerBandwidthHz;
      if (on) {
        const last = Number.isFinite(bw) ? bw : state.view.lastFiniteBandwidthHz;
        return {
          state: {
            ...state,
            design: { ...state.design, followerBandwidthHz: Infinity },
            view: { ...state.view, lastFiniteBandwidthHz: last },
          },
        };
      }
      const restored = Number.isFinite(bw) ? bw : state.view.lastFiniteBandwidthHz;
      return { state: { ...state, design: { ...state.design, followerBandwidthHz: restored } } };
    }
    default:
      break;
  }
  let stored: unknown;
  if (def.kind === "toggle") stored = Boolean(shown);
  else if (def.kind === "select") {
    const opts = def.options;
    if (opts === "regions") stored = Math.round(toNumber(id, shown));
    else if (Array.isArray(opts) && opts.length > 0 && typeof opts[0] === "number") stored = toNumber(id, shown);
    else stored = String(shown);
  } else {
    let v = toNumber(id, shown);
    if (def.kind === "int") v = Math.round(v);
    stored = v / (def.factor ?? 1);
  }
  return { state: setPath(state, def.path, stored) };
}

/** Stored value converted to shown units. */
export function shownValue(state: AppState, id: string): number | string | boolean {
  const def = controlDef(id);
  const v = getPath(state, def.path);
  if (def.special === "followerIdeal") return !Number.isFinite(v as number);
  if (typeof v === "number" && def.kind !== "select") return v * (def.factor ?? 1);
  return v as number | string | boolean;
}
