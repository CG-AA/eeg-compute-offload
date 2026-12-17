// VA10 (criterion V1): table operations, table and session files. docs/plans/viewer.md 3.1, 4.12 and 6.1.
import { describe, expect, it } from "vitest";
import type { DcmTable } from "../../../src/contracts";
import { defaultState, installTable } from "../../../src/viewer/state/defaults";
import { exportSession, importSession } from "../../../src/viewer/state/session";
import {
  applyGainPreset,
  exportTable,
  importTable,
  knobCells,
  machineDelayModel,
  plantedAvailable,
  setGain,
  toggleMask,
} from "../../../src/viewer/state/tableOps";
import { clone, deepFreeze, defaultsOf, mock } from "./util";

const b = mock();
const h1 = deepFreeze(b.target.defaultTable({ regions: 4, preset: "H1" }));
const h1Snapshot = clone(h1);

/** List of [cls, target, source] cells where two tables' A entries differ. */
function diffA(x: DcmTable, y: DcmTable): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let c = 0; c < 4; c++)
    for (let t = 0; t < x.A[c].length; t++) for (let s = 0; s < x.A[c][t].length; s++) if (x.A[c][t][s] !== y.A[c][t][s]) out.push([c, t, s]);
  return out;
}

function withoutA(t: DcmTable): unknown {
  const { A: _A, ...rest } = t;
  return rest;
}

describe("VA10 table operations (V1)", () => {
  it("planted: only A[1][2][3] differs from spm-default, value 0.338", () => {
    const random = applyGainPreset(h1, "random", 9);
    const def = applyGainPreset(random, "spm-default");
    const planted = applyGainPreset(random, "planted");
    expect(diffA(planted, def)).toEqual([[1, 2, 3]]);
    expect(planted.A[1][2][3]).toBe(0.338);
    expect(withoutA(planted)).toEqual(withoutA(def));
    for (const cell of knobCells(def)) expect(def.A[cell.cls][cell.target][cell.source]).toBe(0);
    expect(h1).toEqual(h1Snapshot);
  });

  it("random: repeatable per seed, different across seeds, only knob cells change, within [-1, 1], not all zero", () => {
    const r3 = applyGainPreset(h1, "random", 3);
    expect(applyGainPreset(h1, "random", 3)).toEqual(r3);
    const r4 = applyGainPreset(h1, "random", 4);
    expect(r4).not.toEqual(r3);
    const def = applyGainPreset(h1, "spm-default");
    const cells = new Set(knobCells(h1).map((c) => `${c.cls},${c.target},${c.source}`));
    const changed = diffA(r3, def);
    expect(changed.length).toBeGreaterThan(0);
    for (const [c, t, s] of changed) expect(cells.has(`${c},${t},${s}`), `cell ${c},${t},${s} is a knob cell`).toBe(true);
    for (const cell of knobCells(h1)) {
      const v = r3.A[cell.cls][cell.target][cell.source];
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(withoutA(r3)).toEqual(withoutA(def));
  });

  it("plantedAvailable: false for chain at 3 regions, true for H1 at 4", () => {
    expect(plantedAvailable(b.target.defaultTable({ regions: 3, preset: "chain" }))).toBe(false);
    expect(plantedAvailable(h1)).toBe(true);
  });

  it("toggleMask forward 0<-1 adds two knob cells; a diagonal toggle throws or changes nothing", () => {
    expect(h1.mask.forward[0][1]).toBe(false);
    const t = toggleMask(h1, "forward", 0, 1, true);
    expect(t.mask.forward[0][1]).toBe(true);
    expect(knobCells(t).length).toBe(knobCells(h1).length + 2);
    const added = knobCells(t).filter((c) => c.target === 0 && c.source === 1);
    expect(added.map((c) => c.cls).sort()).toEqual([0, 1]);
    expect(t.A[0][0][1]).toBe(0);
    expect(t.A[1][0][1]).toBe(0);
    expect(h1).toEqual(h1Snapshot);
    let diag: DcmTable | undefined;
    let threw = false;
    try {
      diag = toggleMask(h1, "forward", 2, 2, true);
    } catch {
      threw = true;
    }
    if (!threw) expect(diag).toEqual(h1Snapshot);
  });

  it("setGain does not mutate", () => {
    const t = setGain(h1, { cls: 1, target: 2, source: 3 }, 0.5);
    expect(t.A[1][2][3]).toBe(0.5);
    expect(h1).toEqual(h1Snapshot);
  });

  it("exportTable then importTable gives the same table, also with -32 entries", () => {
    for (const t of [h1, applyGainPreset(h1, "random", 5)]) {
      const r = importTable(exportTable(t));
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.table).toEqual(t);
    }
    const masked = clone(h1) as DcmTable;
    masked.A[0][0][1] = -32;
    masked.A[3][1][0] = -32;
    const r = importTable(exportTable(masked));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.table).toEqual(masked);
    const parsed = JSON.parse(exportTable(h1)) as { format: string; version: number; table: unknown };
    expect(parsed.format).toBe("stick-sim/dcm-table");
    expect(parsed.version).toBe(1);
    expect(importTable(JSON.stringify(h1)).ok, "a bare DcmTable is accepted").toBe(true);
  });

  it("importTable of a table with a 3 x 4 A[0] fails with a message naming A", () => {
    const bad = clone(h1) as DcmTable;
    (bad.A as unknown as number[][][])[0] = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    const r = importTable(JSON.stringify({ format: "stick-sim/dcm-table", version: 1, table: bad }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.length).toBeGreaterThan(0);
      expect(r.errors.some((m) => /(^|[^A-Za-z])A([^A-Za-z]|$)/.test(m)), r.errors.join("; ")).toBe(true);
    }
  });

  it("machineDelayModel: none -> none; lag, pure, spm -> lag", () => {
    expect(machineDelayModel("none")).toBe("none");
    expect(machineDelayModel("lag")).toBe("lag");
    expect(machineDelayModel("pure")).toBe("lag");
    expect(machineDelayModel("spm")).toBe("lag");
  });

  it("session round trip keeps followerBandwidthHz = Infinity", async () => {
    const s = defaultState(await defaultsOf(mock()));
    s.design = { ...s.design, followerBandwidthHz: Infinity };
    const r = importSession(exportSession(s));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state).toEqual(s);
      expect(r.state.design.followerBandwidthHz).toBe(Infinity);
    }
    const parsed = JSON.parse(exportSession(s)) as { format: string; version: number };
    expect(parsed.format).toBe("stick-sim/session");
    expect(parsed.version).toBe(1);
  });

  it("installTable clamps the drive region and the spectra row and column for a 2-region table", async () => {
    const s = defaultState(await defaultsOf(mock()));
    s.view = { ...s.view, anim: { ...s.view.anim, driveRegion: 3 }, spectra: { ...s.view.spectra, row: 3, col: 3 } };
    const two = b.target.defaultTable({ regions: 2, preset: "chain" });
    const out = installTable(s, two);
    expect(out.view.anim.driveRegion).toBe(1);
    expect(out.view.spectra.row).toBeLessThanOrEqual(1);
    expect(out.view.spectra.col).toBeLessThanOrEqual(1);
    expect(out.tableMeta.regions).toBe(2);
    expect(out.tableMeta.baseL).toEqual(two.L);
    expect(out.tableMeta.signalScale).toBe(1);
    expect(out.table).toEqual(two);
    expect(s.view.anim.driveRegion, "installTable does not mutate").toBe(3);
  });
});
