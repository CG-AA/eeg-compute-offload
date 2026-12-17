import { describe, expect, it } from "vitest";
import { defaultState } from "../state/defaults";
import { getPath } from "../state/store";
import { mockDefaults } from "../state/testFixture";
import type { AppState } from "../state/types";
import { applyControl, shownValue } from "./apply";
import { CONTROLS, controlDef } from "./registry";

function otherValue(state: AppState, id: string, materials: string[]): number | string | boolean {
  const def = controlDef(id);
  const cur = shownValue(state, id);
  if (def.kind === "toggle") return !(cur as boolean);
  if (def.kind === "select") {
    const opts = def.options === "materials" ? materials : def.options === "regions" ? state.table.regions.map((_n, i) => i) : [...(def.options ?? [])];
    const o = opts.find((v) => v !== cur);
    if (o === undefined) throw new Error(id);
    return o;
  }
  const lo = def.min ?? 0;
  const hi = def.max ?? lo + 10;
  let v = def.kind === "int" ? Math.round((lo + hi) / 2) : (lo + hi) / 2;
  if (def.scale === "log") v = Math.sqrt(lo * hi);
  if (v === cur) v = def.kind === "int" ? Math.min(hi, (cur as number) + 1) : (v + hi) / 2;
  return v;
}

describe("applyControl", () => {
  const d = mockDefaults();
  const materials = Object.keys(d.materials);

  for (const def of CONTROLS) {
    it(`${def.id} changes its stored value and shownValue reads it back`, () => {
      const s = defaultState(d);
      const v = otherValue(s, def.id, materials);
      const r = applyControl(s, def.id, v);
      expect(r.state).not.toBe(s);
      expect(getPath(s, def.path)).toEqual(getPath(defaultState(d), def.path)); // input not mutated
      if (def.special === "followerIdeal") {
        expect(Number.isFinite(r.state.design.followerBandwidthHz)).toBe(!(v as boolean));
      } else if (def.special === "signalScale") {
        expect(r.state.tableMeta.signalScale).toBe(v);
        expect(r.state.table.L[0][0]).toBeCloseTo(s.tableMeta.baseL[0][0] * (v as number), 12);
      } else {
        const shown = shownValue(r.state, def.id);
        if (typeof v === "number") expect(shown as number).toBeCloseTo(v, 9);
        else expect(shown).toBe(v);
      }
      if (def.special === "regions" || def.special === "maskPreset") expect(r.tableRequest).toBeDefined();
      else expect(r.tableRequest).toBeUndefined();
    });
  }

  it("regions keeps H1 and asks for that table; mask presets use the current regions", () => {
    const s = defaultState(d);
    const r = applyControl(s, "regions", 5);
    expect(r.tableRequest).toEqual({ regions: 5, preset: "H1", delayModel: s.table.delayModel });
    expect(applyControl(s, "regions", 20).state.tableMeta.regions).toBe(8);
    const m = applyControl(r.state, "mask-preset", "chain");
    expect(m.tableRequest).toEqual({ regions: 5, preset: "chain", delayModel: s.table.delayModel });
  });

  it("follower-ideal remembers the last finite bandwidth", () => {
    const s = defaultState(d);
    const on = applyControl(s, "follower-ideal", true).state;
    expect(on.design.followerBandwidthHz).toBe(Infinity);
    const off = applyControl(on, "follower-ideal", false).state;
    expect(off.design.followerBandwidthHz).toBe(s.design.followerBandwidthHz);
  });

  it("numeric selects store numbers; bad numbers and unknown ids throw", () => {
    const s = defaultState(d);
    expect(applyControl(s, "rig-fs", "500").state.rig.fs).toBe(500);
    expect(() => applyControl(s, "isolation", "abc")).toThrow();
    expect(() => applyControl(s, "nope", 1)).toThrow();
  });
});
