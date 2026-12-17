// VA1 (criterion V1): the control registry. docs/plans/viewer.md 3.2 and 6.1, addendum G3 and G4.
import { describe, expect, it } from "vitest";
import { CONTROLS, CONTROL_IDS } from "../../../src/viewer/controls/registry";
import { defaultState } from "../../../src/viewer/state/defaults";
import { defaultsOf, getPath, mock } from "./util";

type Kind = "slider" | "int" | "select" | "toggle";
type Folder = "model" | "machine" | "sticks" | "followers" | "tolerance" | "rig" | "view";

interface Row {
  id: string;
  folder: Folder;
  kind: Kind;
  path: string;
  factor?: number;
  log?: boolean;
  min?: number;
  max?: number;
  options?: readonly (string | number)[] | "materials" | "regions";
  special?: "regions" | "maskPreset" | "signalScale" | "followerIdeal";
  zeroAtMin?: boolean;
}

/** The 42 rows of the registry table in section 3.2, with addendum G4 (stick-diameter log 0.1 to 3 mm, rig-mar-order 2 to 12). */
const TABLE: readonly Row[] = [
  { id: "regions", folder: "model", kind: "int", path: "tableMeta.regions", factor: 1, min: 2, max: 8, special: "regions" },
  { id: "mask-preset", folder: "model", kind: "select", path: "tableMeta.maskPreset", options: ["H1", "chain", "hub", "full"], special: "maskPreset" },
  { id: "delay-model", folder: "model", kind: "select", path: "table.delayModel", options: ["lag", "none", "pure", "spm"] },
  { id: "signal-scale", folder: "model", kind: "slider", path: "tableMeta.signalScale", factor: 1, log: true, min: 0.1, max: 1000, special: "signalScale" },
  { id: "variant", folder: "machine", kind: "select", path: "design.variant", options: ["full", "reduced"] },
  { id: "idealised", folder: "machine", kind: "toggle", path: "design.idealised" },
  { id: "isolation", folder: "machine", kind: "slider", path: "design.isolation", factor: 1, min: 0, max: 1 },
  { id: "mass", folder: "machine", kind: "slider", path: "design.mass", factor: 1000, log: true, min: 1, max: 200 },
  { id: "time-scale", folder: "machine", kind: "slider", path: "design.timeScale", factor: 1, log: true, min: 0.1, max: 100 },
  { id: "metres-per-volt", folder: "machine", kind: "slider", path: "design.metresPerVolt", factor: 1e6, log: true, min: 1, max: 10000 },
  { id: "gravity", folder: "machine", kind: "toggle", path: "design.gravity" },
  { id: "stick-diameter", folder: "sticks", kind: "slider", path: "design.stick.diameter", factor: 1000, log: true, min: 0.1, max: 3 },
  { id: "stick-scale-suspension", folder: "sticks", kind: "slider", path: "design.stickDiameterScale.suspension", factor: 1, log: true, min: 0.25, max: 4 },
  { id: "stick-scale-intrinsic", folder: "sticks", kind: "slider", path: "design.stickDiameterScale.intrinsic", factor: 1, log: true, min: 0.25, max: 4 },
  { id: "stick-scale-extrinsic", folder: "sticks", kind: "slider", path: "design.stickDiameterScale.extrinsic", factor: 1, log: true, min: 0.25, max: 4 },
  { id: "stick-length", folder: "sticks", kind: "slider", path: "design.stick.length", factor: 1000, min: 20, max: 300 },
  { id: "material", folder: "sticks", kind: "select", path: "design.stick.material", options: "materials" },
  { id: "follower-bandwidth", folder: "followers", kind: "slider", path: "design.followerBandwidthHz", factor: 1, log: true, min: 20, max: 20000 },
  { id: "follower-ideal", folder: "followers", kind: "toggle", path: "design.followerBandwidthHz", special: "followerIdeal" },
  { id: "tol-diameter", folder: "tolerance", kind: "slider", path: "design.tolerance.diameterPct", factor: 1, min: 0, max: 2 },
  { id: "tol-mass", folder: "tolerance", kind: "slider", path: "design.tolerance.massPct", factor: 1, min: 0, max: 5 },
  { id: "tol-damper", folder: "tolerance", kind: "slider", path: "design.tolerance.damperPct", factor: 1, min: 0, max: 10 },
  { id: "tol-seed", folder: "tolerance", kind: "int", path: "design.tolerance.seed", factor: 1, min: 0, max: 9999 },
  { id: "rig-duration", folder: "rig", kind: "slider", path: "rig.duration", factor: 1, log: true, min: 1, max: 600 },
  { id: "rig-fs", folder: "rig", kind: "select", path: "rig.fs", options: [125, 250, 500, 1000, 2000] },
  { id: "rig-sensor-noise", folder: "rig", kind: "slider", path: "rig.sensorNoise", factor: 1, log: true, min: 1e-6, max: 1, zeroAtMin: true },
  { id: "rig-drive-level", folder: "rig", kind: "slider", path: "rig.driveLevel", factor: 1, log: true, min: 0.01, max: 100 },
  { id: "rig-estimator", folder: "rig", kind: "select", path: "rig.estimator", options: ["welch", "mar"] },
  { id: "rig-mar-order", folder: "rig", kind: "int", path: "rig.marOrder", factor: 1, min: 2, max: 12 },
  { id: "rig-seed", folder: "rig", kind: "int", path: "rig.seed", factor: 1, min: 0, max: 9999 },
  { id: "rig-auto-measure", folder: "rig", kind: "toggle", path: "view.autoMeasure" },
  { id: "anim-source", folder: "view", kind: "select", path: "view.anim.source", options: ["harmonic", "mode", "trajectory", "off"] },
  { id: "anim-freq", folder: "view", kind: "slider", path: "view.anim.freqHz", factor: 1, min: 1, max: 100 },
  { id: "anim-drive-region", folder: "view", kind: "select", path: "view.anim.driveRegion", options: "regions" },
  { id: "anim-mode", folder: "view", kind: "int", path: "view.anim.modeIndex", factor: 1, min: 0 },
  { id: "anim-playing", folder: "view", kind: "toggle", path: "view.anim.playing" },
  { id: "anim-speed", folder: "view", kind: "slider", path: "view.anim.cyclesPerSecond", factor: 1, min: 0.1, max: 4 },
  { id: "exaggeration", folder: "view", kind: "slider", path: "view.exaggeration", factor: 1, min: 0, max: 4 },
  { id: "colour-by", folder: "view", kind: "select", path: "view.colourBy", options: ["kind", "stress", "energy", "displacement"] },
  { id: "show-frame", folder: "view", kind: "toggle", path: "view.show.frame" },
  { id: "show-signal-paths", folder: "view", kind: "toggle", path: "view.show.signalPaths" },
  { id: "show-labels", folder: "view", kind: "toggle", path: "view.show.labels" },
];

function domainOf(path: string): string {
  const head = path.split(".")[0];
  return head === "tableMeta" ? "table" : head;
}

describe("VA1 control registry (V1)", () => {
  it("lists exactly the 42 ids of section 3.2, in order, unique", () => {
    expect(TABLE.length).toBe(42);
    expect(CONTROLS.map((c) => c.id)).toEqual(TABLE.map((r) => r.id));
    expect([...CONTROL_IDS]).toEqual(TABLE.map((r) => r.id));
    expect(new Set(CONTROL_IDS).size).toBe(42);
  });

  it("every help text is one line of 20 to 140 characters", () => {
    for (const c of CONTROLS) {
      expect(c.help.length, `help of ${c.id}`).toBeGreaterThanOrEqual(20);
      expect(c.help.length, `help of ${c.id}`).toBeLessThanOrEqual(140);
      expect(c.help.includes("\n"), `help of ${c.id} is one line`).toBe(false);
      expect(c.label.length, `label of ${c.id}`).toBeGreaterThan(0);
    }
  });

  it("ids, folders, kinds, paths, domains, factors, scales, ranges and options follow the table (with G4)", () => {
    for (const row of TABLE) {
      const c = CONTROLS.find((d) => d.id === row.id);
      expect(c, row.id).toBeDefined();
      if (!c) continue;
      expect(c.folder, `${row.id} folder`).toBe(row.folder);
      expect(c.kind, `${row.id} kind`).toBe(row.kind);
      expect(c.path, `${row.id} path`).toBe(row.path);
      expect(c.domain, `${row.id} domain`).toBe(domainOf(row.path));
      if (row.factor !== undefined) expect(c.factor ?? 1, `${row.id} factor`).toBe(row.factor);
      if (row.log) expect(c.scale, `${row.id} scale`).toBe("log");
      else expect(c.scale === undefined || c.scale === "linear", `${row.id} scale is linear`).toBe(true);
      if (row.min !== undefined) expect(c.min, `${row.id} min`).toBe(row.min);
      if (row.max !== undefined) expect(c.max, `${row.id} max`).toBe(row.max);
      expect(Boolean(c.zeroAtMin), `${row.id} zeroAtMin`).toBe(Boolean(row.zeroAtMin));
      expect(c.special, `${row.id} special`).toBe(row.special);
      if (row.options !== undefined) {
        if (typeof row.options === "string") expect(c.options, `${row.id} options`).toBe(row.options);
        else {
          expect(Array.isArray(c.options), `${row.id} options is a list`).toBe(true);
          expect((c.options as readonly (string | number)[]).map(String), `${row.id} options`).toEqual(row.options.map(String));
        }
      }
    }
  });

  it("sliders have min < max and log sliders have min > 0", () => {
    for (const c of CONTROLS) {
      if (c.kind === "slider") {
        expect(typeof c.min, `${c.id} min`).toBe("number");
        expect(typeof c.max, `${c.id} max`).toBe("number");
        expect(c.min as number, c.id).toBeLessThan(c.max as number);
      }
      if (c.scale === "log") expect(c.min as number, `${c.id} log min`).toBeGreaterThan(0);
    }
  });

  it("every path resolves to a defined value in defaultState(mock defaults)", async () => {
    const state = defaultState(await defaultsOf(mock()));
    for (const c of CONTROLS) {
      expect(getPath(state, c.path), `${c.id} -> ${c.path}`).toBeDefined();
    }
  });
});
