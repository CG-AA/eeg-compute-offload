// VA2 (criterion V1): applyControl and shownValue on the mock default state.
// docs/plans/viewer.md 3.2 and 6.1, as amended by addendum G3 (H1 exists for any number of regions,
// so neither `regions` nor `mask-preset` forces 4 regions or switches the preset away from H1).
import { beforeAll, describe, expect, it } from "vitest";
import { CONTROLS, CONTROL_IDS } from "../../../src/viewer/controls/registry";
import { applyControl, shownValue } from "../../../src/viewer/controls/apply";
import { defaultState } from "../../../src/viewer/state/defaults";
import type { AppState } from "../../../src/viewer/state/types";
import type { DefaultsView } from "../../../src/viewer/worker/protocol";
import { clone, deepFreeze, defaultsOf, getPath, mock, relClose, setPath } from "./util";

const SPECIAL = new Set(["regions", "mask-preset", "signal-scale", "follower-ideal"]);

/** A second valid value per control, in shown units, inside the ranges of section 3.2 (G4 for stick-diameter). */
const SECOND: Record<string, number | string | boolean> = {
  regions: 5,
  "mask-preset": "chain",
  "delay-model": "none",
  "signal-scale": 3,
  variant: "reduced",
  idealised: true,
  isolation: 0.5,
  mass: 35,
  "time-scale": 4,
  "metres-per-volt": 250,
  gravity: false,
  "stick-diameter": 2.5,
  "stick-scale-suspension": 1.5,
  "stick-scale-intrinsic": 0.8,
  "stick-scale-extrinsic": 0.8,
  "stick-length": 150,
  material: "", // filled in from the backend's materials: any one other than the default
  "follower-bandwidth": 200,
  "follower-ideal": true,
  "tol-diameter": 1,
  "tol-mass": 1,
  "tol-damper": 1,
  "tol-seed": 7,
  "rig-duration": 30,
  "rig-fs": 500,
  "rig-sensor-noise": 0.01,
  "rig-drive-level": 2,
  "rig-estimator": "mar",
  "rig-mar-order": 4,
  "rig-seed": 2,
  "rig-auto-measure": true,
  "anim-source": "mode",
  "anim-freq": 20,
  "anim-drive-region": 1,
  "anim-mode": 1,
  "anim-playing": false,
  "anim-speed": 2,
  exaggeration: 2,
  "colour-by": "stress",
  "show-frame": false,
  "show-signal-paths": false,
  "show-labels": false,
};

let defaults: DefaultsView;
let state: AppState;
let snapshot: AppState;

beforeAll(async () => {
  defaults = await defaultsOf(mock());
  const s = defaultState(defaults);
  snapshot = clone(s);
  state = deepFreeze(s);
  const other = Object.keys(defaults.materials).find((m) => m !== state.design.stick.material);
  if (!other) throw new Error("the mock must offer at least two materials");
  SECOND.material = other;
});

function factorOf(id: string): number {
  const c = CONTROLS.find((d) => d.id === id);
  if (!c) throw new Error(`unknown control ${id}`);
  return c.factor ?? 1;
}

describe("VA2 applyControl (V1)", () => {
  it("has a second value for every control id", () => {
    expect(Object.keys(SECOND).sort()).toEqual([...CONTROL_IDS].sort());
  });

  it("every control changes the state, never mutates the input, and non-special ids change only their path", () => {
    for (const id of CONTROL_IDS) {
      const c = CONTROLS.find((d) => d.id === id);
      if (!c) throw new Error(id);
      const shown = SECOND[id];
      const out = applyControl(state, id, shown);
      expect(out.state, `${id} returns a new state`).not.toEqual(state);
      expect(state, `${id} leaves the input unchanged`).toEqual(snapshot);
      if (SPECIAL.has(id)) continue;
      const stored = getPath(out.state, c.path);
      const expected = clone(snapshot);
      setPath(expected, c.path, stored);
      expect(out.state, `${id} changes only ${c.path}`).toEqual(expected);
      expect(out.tableRequest, `${id} asks for no table`).toBeUndefined();
      if (typeof shown === "number") {
        expect(typeof stored, `${id} stores a number`).toBe("number");
        const want = shown / factorOf(id);
        expect(relClose(stored as number, want, 1e-12), `${id}: stored ${String(stored)} = ${shown} / ${factorOf(id)}`).toBe(true);
      } else {
        expect(stored, `${id} stores the shown value`).toBe(shown);
      }
    }
  });

  it("unknown id throws", () => {
    expect(() => applyControl(state, "no-such-control", 1)).toThrow();
  });

  it("spot values: stick-diameter, mass, metres-per-volt", () => {
    expect(Math.abs(applyControl(state, "stick-diameter", 2.5).state.design.stick.diameter - 0.0025)).toBeLessThanOrEqual(1e-15);
    expect(Math.abs(applyControl(state, "mass", 35).state.design.mass - 0.035)).toBeLessThanOrEqual(1e-15);
    expect(relClose(applyControl(state, "metres-per-volt", 250).state.design.metresPerVolt, 2.5e-4, 1e-12)).toBe(true);
  });

  it("follower-ideal stores the finite bandwidth and restores it", () => {
    expect(state.design.followerBandwidthHz).toBe(2000);
    const on = applyControl(state, "follower-ideal", true).state;
    expect(on.design.followerBandwidthHz).toBe(Infinity);
    expect(on.view.lastFiniteBandwidthHz).toBe(2000);
    const off = applyControl(on, "follower-ideal", false).state;
    expect(off.design.followerBandwidthHz).toBe(2000);
    // and with a non-default finite bandwidth
    const s500 = applyControl(state, "follower-bandwidth", 500).state;
    const on500 = applyControl(s500, "follower-ideal", true).state;
    expect(on500.design.followerBandwidthHz).toBe(Infinity);
    expect(on500.view.lastFiniteBandwidthHz).toBe(500);
    expect(applyControl(on500, "follower-ideal", false).state.design.followerBandwidthHz).toBe(500);
  });

  it("regions 5 from H1 asks for a 5-region H1 table (G3: H1 exists for any N)", () => {
    expect(state.tableMeta.maskPreset).toBe("H1");
    const out = applyControl(state, "regions", 5);
    expect(out.state.tableMeta.regions).toBe(5);
    expect(out.state.tableMeta.maskPreset).toBe("H1");
    expect(out.tableRequest).toEqual({ regions: 5, preset: "H1", delayModel: state.table.delayModel });
  });

  it("mask-preset asks for a table at the current number of regions (G3: H1 does not force 4)", () => {
    const chain4 = applyControl(state, "mask-preset", "chain");
    expect(chain4.state.tableMeta.maskPreset).toBe("chain");
    expect(chain4.tableRequest).toEqual({ regions: 4, preset: "chain", delayModel: state.table.delayModel });
    const six = applyControl(chain4.state, "regions", 6);
    expect(six.tableRequest?.regions).toBe(6);
    expect(six.tableRequest?.preset).toBe("chain");
    const h1six = applyControl(six.state, "mask-preset", "H1");
    expect(h1six.state.tableMeta.maskPreset).toBe("H1");
    expect(h1six.tableRequest?.regions).toBe(6);
    expect(h1six.tableRequest?.preset).toBe("H1");
  });

  it("signal-scale 3 gives L = 3 x baseL", () => {
    const out = applyControl(state, "signal-scale", 3).state;
    expect(out.tableMeta.signalScale).toBe(3);
    const base = state.tableMeta.baseL;
    expect(out.table.L.length).toBe(base.length);
    base.forEach((row, m) => {
      expect(out.table.L[m].length).toBe(row.length);
      row.forEach((v, r) => {
        expect(Math.abs(out.table.L[m][r] - 3 * v)).toBeLessThanOrEqual(1e-12 * Math.max(1, Math.abs(3 * v)));
      });
    });
  });

  it("shownValue inverts applyControl for every non-special id", () => {
    for (const id of CONTROL_IDS) {
      if (SPECIAL.has(id)) continue;
      const shown = SECOND[id];
      const back = shownValue(applyControl(state, id, shown).state, id);
      if (typeof shown === "number") {
        expect(typeof back, id).toBe("number");
        expect(relClose(back as number, shown, 1e-9), `${id}: ${String(back)} vs ${shown}`).toBe(true);
      } else {
        expect(back, id).toBe(shown);
      }
    }
  });
});
