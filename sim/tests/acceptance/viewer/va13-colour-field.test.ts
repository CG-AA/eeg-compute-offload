// VA13 (criterion V1): colour fields from the mock machine and physical data. docs/plans/viewer.md 4.6 and 6.1.
import { beforeAll, describe, expect, it } from "vitest";
import { colourField } from "../../../src/viewer/app/colour";
import { defaultState } from "../../../src/viewer/state/defaults";
import { createLiveClient } from "../../../src/viewer/worker/client";
import type { MachineView, PhysicalView } from "../../../src/viewer/worker/protocol";
import { defaultsOf, liveInput, loopback, mock, payloadOf, relClose, submitAndSettle } from "./util";

let machine: MachineView;
let physical: PhysicalView;

beforeAll(async () => {
  const backend = mock();
  const state = defaultState(await defaultsOf(backend));
  const rec = loopback(backend, "live");
  const client = createLiveClient(() => rec.transport);
  try {
    const run = await submitAndSettle(client, rec, liveInput(state, 1));
    const m = payloadOf(run, "machine");
    const p = payloadOf(run, "physical");
    if (!m || !p) throw new Error("missing machine or physical stage");
    machine = m;
    physical = p;
  } finally {
    client.dispose();
  }
});

function loadOf(partId: string) {
  return physical.loads.find((l) => l.partId === partId);
}

describe("VA13 colour fields (V1)", () => {
  it("stress: MPa, peakStress / 1e6 per stick, NaN for a sensor, max = largest finite value (at least 1)", () => {
    const f = colourField("stress", machine, physical);
    expect(f).not.toBeNull();
    if (!f) return;
    expect(f.unit).toBe("MPa");
    expect(f.scale).toBe("linear");
    expect(f.values.length).toBe(machine.parts.length);
    const stick = machine.parts.findIndex((p) => p.kind === "stick" && loadOf(p.id) !== undefined);
    expect(stick).toBeGreaterThanOrEqual(0);
    const load = loadOf(machine.parts[stick].id);
    expect(relClose(f.values[stick], (load?.peakStress ?? NaN) / 1e6, 1e-12)).toBe(true);
    const sensor = machine.parts.findIndex((p) => p.kind === "sensor");
    expect(sensor, "the mock has sensor parts").toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(f.values[sensor])).toBe(true);
    machine.parts.forEach((p, i) => {
      const l = loadOf(p.id);
      if (!l) expect(Number.isNaN(f.values[i]), `${p.id} without a load`).toBe(true);
      else expect(relClose(f.values[i], l.peakStress / 1e6, 1e-12), p.id).toBe(true);
    });
    const finite = Array.from(f.values).filter((v) => Number.isFinite(v));
    expect(f.max).toBe(Math.max(1, ...finite));
    expect(f.min).toBe(0);
  });

  it("energy: 0.5 * rmsForce * rmsDisplacement * 1e6, log scale, labelled approximate", () => {
    const f = colourField("energy", machine, physical);
    expect(f).not.toBeNull();
    if (!f) return;
    expect(f.scale).toBe("log");
    expect(f.label.toLowerCase()).toContain("approx");
    machine.parts.forEach((p, i) => {
      const l = loadOf(p.id);
      if (!l) expect(Number.isNaN(f.values[i]), `${p.id} without a load`).toBe(true);
      else expect(relClose(f.values[i], 0.5 * l.rmsForce * l.rmsDisplacement * 1e6, 1e-12), p.id).toBe(true);
    });
  });

  it("displacement: rmsDisplacement * 1e6 in um", () => {
    const f = colourField("displacement", machine, physical);
    expect(f).not.toBeNull();
    if (!f) return;
    expect(f.unit).toBe("um");
    expect(f.scale).toBe("linear");
    machine.parts.forEach((p, i) => {
      const l = loadOf(p.id);
      if (!l) expect(Number.isNaN(f.values[i]), `${p.id} without a load`).toBe(true);
      else expect(relClose(f.values[i], l.rmsDisplacement * 1e6, 1e-12), p.id).toBe(true);
    });
    const finite = Array.from(f.values).filter((v) => Number.isFinite(v));
    expect(f.max).toBe(Math.max(...finite));
    expect(f.min).toBe(0);
  });

  it("kind gives null; no physical data gives null", () => {
    expect(colourField("kind", machine, physical)).toBeNull();
    expect(colourField("stress", machine, undefined)).toBeNull();
    expect(colourField("energy", machine, undefined)).toBeNull();
    expect(colourField("displacement", machine, undefined)).toBeNull();
  });
});
