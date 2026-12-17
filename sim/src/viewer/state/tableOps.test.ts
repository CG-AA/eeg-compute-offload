import { describe, expect, it } from "vitest";
import { createMockBackend } from "../mock/index";
import {
  applyGainPreset,
  cloneTable,
  exportTable,
  importTable,
  knobCells,
  knobId,
  machineDelayModel,
  maskFor,
  parseKnobId,
  plantedAvailable,
  scaleLeadField,
  setGain,
  toggleMask,
  validateTable,
} from "./tableOps";

const table = () => createMockBackend({ delayScale: 0 }).target.defaultTable();

describe("tableOps", () => {
  it("knob cells follow the masks, class then target then source", () => {
    const t = table();
    const cells = knobCells(t);
    expect(cells.length).toBe(12);
    expect(cells[0].cls).toBe(0);
    for (const c of cells) expect(maskFor(t, c.cls)[c.target][c.source]).toBe(true);
    expect(parseKnobId(knobId({ cls: 1, target: 2, source: 3 }))).toEqual({ cls: 1, target: 2, source: 3 });
    expect(knobId({ cls: 1, target: 2, source: 3 })).toBe("A2[3<-4]");
    expect(parseKnobId("B1[1<-2]")).toBeNull();
  });

  it("setGain and cloneTable never mutate", () => {
    const t = table();
    const u = setGain(t, { cls: 1, target: 2, source: 3 }, 0.5);
    expect(u.A[1][2][3]).toBe(0.5);
    expect(t.A[1][2][3]).toBe(0);
    const c = cloneTable(t);
    c.A[0][0][0] = 9;
    expect(t.A[0][0][0]).toBe(0);
  });

  it("toggleMask zeroes both classes and refuses the diagonal", () => {
    let t = setGain(table(), { cls: 0, target: 0, source: 1 }, 0.4);
    t = toggleMask(t, "forward", 0, 1, true);
    expect(t.mask.forward[0][1]).toBe(true);
    expect(t.A[0][0][1]).toBe(0);
    expect(t.A[1][0][1]).toBe(0);
    expect(() => toggleMask(t, "forward", 1, 1, true)).toThrow();
    expect(() => toggleMask(t, "backward", 0, 9, true)).toThrow();
    const off = toggleMask(t, "forward", 0, 1, false);
    expect(off.mask.forward[0][1]).toBe(false);
  });

  it("gain presets", () => {
    const t = table();
    expect(plantedAvailable(t)).toBe(true);
    const p = applyGainPreset(t, "planted");
    expect(p.A[1][2][3]).toBe(0.338);
    const z = applyGainPreset(p, "spm-default");
    expect(z.A[1][2][3]).toBe(0);
    const r1 = applyGainPreset(t, "random", 5);
    const r2 = applyGainPreset(t, "random", 5);
    const r3 = applyGainPreset(t, "random", 6);
    expect(r1).toEqual(r2);
    expect(r1).not.toEqual(r3);
    for (const c of knobCells(t)) expect(Math.abs(r1.A[c.cls][c.target][c.source])).toBeLessThanOrEqual(1);
  });

  it("lead field scale, machine delay model", () => {
    expect(scaleLeadField([[1, 2]], 3)).toEqual([[3, 6]]);
    expect(machineDelayModel("none")).toBe("none");
    expect(machineDelayModel("spm")).toBe("lag");
    expect(machineDelayModel("pure")).toBe("lag");
  });

  it("export and import round trip; bare tables accepted; errors readable", () => {
    const t = applyGainPreset(table(), "random", 3);
    const r = importTable(exportTable(t));
    expect(r.ok && r.table).toEqual(t);
    const bare = importTable(JSON.stringify(t));
    expect(bare.ok).toBe(true);
    const bad = importTable(JSON.stringify({ ...t, A: [[[0]]] }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.some((e) => e.includes("A"))).toBe(true);
    expect(validateTable({ ...t, delayModel: "x" }).ok).toBe(false);
    expect(validateTable({ ...t, b: [0, NaN] }).ok).toBe(false);
    expect(importTable("not json").ok).toBe(false);
  });
});
