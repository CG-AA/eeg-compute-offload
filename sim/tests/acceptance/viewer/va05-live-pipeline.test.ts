// VA5: one live run through the loopback transport and the live client. docs/plans/viewer.md 3.4, 4.7 and 6.1.
import { describe, expect, it } from "vitest";
import { defaultState } from "../../../src/viewer/state/defaults";
import { machineDelayModel } from "../../../src/viewer/state/tableOps";
import { createLiveClient } from "../../../src/viewer/worker/client";
import { defaultsOf, liveInput, loopback, mock, payloadOf, relErr, stageNames, submitAndSettle } from "./util";

describe("VA5 live pipeline", () => {
  it("posts spectra, machine, anim, physical, modes, gap in order, then settles complete", async () => {
    const backend = mock();
    const defaults = await defaultsOf(backend);
    const state = defaultState(defaults);
    const rec = loopback(backend, "live");
    const client = createLiveClient(() => rec.transport);
    try {
      const input = liveInput(state, 7);
      const run = await submitAndSettle(client, rec, input);
      expect(run.errors).toEqual([]);
      expect(stageNames(run)).toEqual(["spectra", "machine", "anim", "physical", "modes", "gap"]);
      expect(run.settled.outcome).toBe("complete");

      const spectra = payloadOf(run, "spectra");
      expect(spectra).toBeDefined();
      if (!spectra) return;
      expect(spectra.rev).toBe(7);
      expect(spectra.knobValues.length).toBe(12);
      expect(spectra.knobs.length).toBe(12);
      expect(spectra.machine.transfer).not.toBeNull();
      expect(spectra.reference.transfer).not.toBeNull();
      if (spectra.machine.transfer && spectra.reference.transfer) {
        const e = relErr(spectra.machine.transfer, spectra.reference.transfer);
        expect(spectra.error.transfer).not.toBeNull();
        expect(Math.abs((spectra.error.transfer ?? NaN) - e)).toBeLessThanOrEqual(1e-12);
      }
      expect(Math.abs(spectra.error.csd - relErr(spectra.machine.csd, spectra.reference.csd))).toBeLessThanOrEqual(1e-12);

      const machine = payloadOf(run, "machine");
      expect(machine).toBeDefined();
      if (!machine) return;
      const t = state.table;
      const c = backend.machine.compile(backend.target.requiredDynamics({ ...t, delayModel: machineDelayModel(t.delayModel) }), state.design);
      const N = c.nodes.length;
      expect(machine.nodes.length).toBe(3 * N);
      const sticks = machine.parts.filter((p) => p.kind === "stick");
      expect(sticks.length).toBeGreaterThan(0);
      for (const s of sticks) {
        expect(["suspension", "intrinsic", "extrinsic"], `${s.id} stickClass`).toContain(s.stickClass);
        expect(Number.isFinite(s.geom.diameter) && (s.geom.diameter as number) > 0, `${s.id} geom.diameter`).toBe(true);
      }

      const gap = payloadOf(run, "gap");
      expect(gap).toBeDefined();
      if (!gap) return;
      expect(gap.error).toBeUndefined();
      expect(gap.vsSpmTransfer).not.toBeNull();
      expect(gap.vsSpmTransfer as number).toBeGreaterThanOrEqual(0.05);
      expect(gap.vsSpmTransfer as number).toBeLessThanOrEqual(0.3);
    } finally {
      client.dispose();
    }
  });
});
