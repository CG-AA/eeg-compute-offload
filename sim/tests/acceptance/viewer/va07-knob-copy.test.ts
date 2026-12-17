// VA7: the engine copies the reference plant's knob vector onto the machine (decision K6) and warns on a
// knob-convention mismatch. docs/plans/viewer.md 4.7 and 6.1.
import { describe, expect, it } from "vitest";
import { defaultState } from "../../../src/viewer/state/defaults";
import { applyGainPreset, machineDelayModel } from "../../../src/viewer/state/tableOps";
import { createLiveClient } from "../../../src/viewer/worker/client";
import type { CallLog } from "./util";
import { defaultsOf, instrument, liveInput, loopback, mock, overridePlant, submitAndSettle } from "./util";

function vec(x: unknown): number[] {
  return Array.from(x as ArrayLike<number>);
}

describe("VA7 knob vector copy", () => {
  it("the machine plant, physical, modes and harmonic all get referencePlant(table).getKnobs()", async () => {
    const inst = instrument(mock());
    const state = defaultState(await defaultsOf(inst.backend));
    state.table = applyGainPreset(state.table, "planted");
    const plain = mock();
    const kv = vec(plain.target.referencePlant(state.table).getKnobs());
    expect(kv.some((v) => v !== 0), "planted table has a non-zero knob").toBe(true);

    // premise of the test: a fresh mock machine plant starts at zero
    const fresh = plain.machine.plant(
      plain.machine.compile(plain.target.requiredDynamics({ ...state.table, delayModel: machineDelayModel(state.table.delayModel) }), state.design),
    );
    expect(vec(fresh.getKnobs()).every((v) => v === 0)).toBe(true);

    const rec = loopback(inst.backend, "live");
    const client = createLiveClient(() => rec.transport);
    try {
      const run = await submitAndSettle(client, rec, liveInput(state, 1));
      expect(run.errors).toEqual([]);
      expect(run.settled.outcome).toBe("complete");

      const plantCalls = inst.log.filter((c) => c.name.startsWith("machinePlant."));
      const csdAt = plantCalls.map((c, i) => (c.name === "machinePlant.csd" ? i : -1)).filter((i) => i >= 0);
      expect(csdAt.length, "machine plant csd called").toBeGreaterThan(0);
      for (const i of csdAt) {
        let last: CallLog | undefined;
        for (let k = i - 1; k >= 0; k--) {
          if (plantCalls[k].name === "machinePlant.setKnobs") {
            last = plantCalls[k];
            break;
          }
        }
        expect(last, "setKnobs before csd").toBeDefined();
        expect(vec(last?.args[0])).toEqual(kv);
      }

      const physical = inst.calls("machine.physical");
      expect(physical.length).toBeGreaterThan(0);
      for (const c of physical) expect(vec((c.args[1] as { knobs: unknown }).knobs)).toEqual(kv);
      const modes = inst.calls("machine.modes");
      expect(modes.length).toBeGreaterThan(0);
      for (const c of modes) expect(vec(c.args[1])).toEqual(kv);
      const harmonic = inst.calls("machine.harmonic");
      expect(harmonic.length, "default anim source is harmonic").toBeGreaterThan(0);
      for (const c of harmonic) expect(vec(c.args[3])).toEqual(kv);

      expect(rec.received.some((m) => m.t === "warning" && m.code === "knob-convention")).toBe(false);
    } finally {
      client.dispose();
    }
  });

  it("a reference plant that reports knobs + 0.1 raises a knob-convention warning", async () => {
    const inst = instrument(mock(), (origin, p) =>
      origin === "reference" ? overridePlant(p, { getKnobs: () => Float64Array.from(p.getKnobs(), (v) => v + 0.1) }) : p,
    );
    const state = defaultState(await defaultsOf(inst.backend));
    state.table = applyGainPreset(state.table, "planted");
    const rec = loopback(inst.backend, "live");
    const client = createLiveClient(() => rec.transport);
    try {
      await submitAndSettle(client, rec, liveInput(state, 1));
      expect(rec.received.some((m) => m.t === "warning" && m.code === "knob-convention")).toBe(true);
    } finally {
      client.dispose();
    }
  });
});
