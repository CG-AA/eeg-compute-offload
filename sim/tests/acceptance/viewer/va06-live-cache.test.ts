// VA6 (criterion V2): the engine recomputes only what an input change needs. docs/plans/viewer.md 4.7 and 6.1.
import { describe, expect, it } from "vitest";
import type { AppState } from "../../../src/viewer/state/types";
import { defaultState } from "../../../src/viewer/state/defaults";
import { createLiveClient } from "../../../src/viewer/worker/client";
import type { LiveInput } from "../../../src/viewer/worker/protocol";
import { clone, defaultsOf, instrument, liveInput, loopback, mock, payloadOf, stageNames, submitAndSettle } from "./util";

async function setup(patch?: (s: AppState) => void) {
  const inst = instrument(mock());
  const state = defaultState(await defaultsOf(inst.backend));
  if (patch) patch(state);
  const rec = loopback(inst.backend, "live");
  const client = createLiveClient(() => rec.transport);
  return { inst, state, rec, client };
}

describe("VA6 live caches (V2)", () => {
  it("recomputes only the stages an input change needs", async () => {
    const { inst, state, rec, client } = await setup();
    try {
      let rev = 1;
      let input: LiveInput = liveInput(state, rev);
      const first = await submitAndSettle(client, rec, input);
      expect(first.settled.outcome).toBe("complete");
      expect(stageNames(first)).toContain("spectra");

      const next = (change: (x: LiveInput) => void): LiveInput => {
        const x = clone(input);
        x.rev = ++rev;
        change(x);
        input = x;
        return x;
      };

      // (a) only anim.freqHz changes
      let mark = inst.log.length;
      const a = await submitAndSettle(client, rec, next((x) => (x.anim.freqHz = 20)));
      expect(stageNames(a), "(a) only anim").toEqual(["anim"]);
      expect(inst.count("machine.compile", mark), "(a) compile").toBe(0);
      expect(a.settled.outcome).toBe("complete");

      // (b) one gain changes
      mark = inst.log.length;
      const bRun = await submitAndSettle(
        client,
        rec,
        next((x) => {
          x.table.A[1][2][3] = 0.338;
        }),
      );
      const bSpectra = payloadOf(bRun, "spectra");
      expect(bSpectra, "(b) spectra posted").toBeDefined();
      expect(bSpectra?.recompiled, "(b) recompiled").toBe(false);
      expect(inst.count("machine.compile", mark), "(b) compile").toBe(0);
      expect(stageNames(bRun), "(b) no machine stage").not.toContain("machine");

      // (c) design.mass changes
      mark = inst.log.length;
      const cRun = await submitAndSettle(client, rec, next((x) => (x.design.mass = x.design.mass * 2)));
      expect(payloadOf(cRun, "spectra")?.recompiled, "(c) recompiled").toBe(true);
      expect(stageNames(cRun), "(c) machine stage").toContain("machine");
      expect(inst.count("machine.compile", mark), "(c) compile").toBeGreaterThanOrEqual(1);

      // (d) only driveLevel changes
      mark = inst.log.length;
      const dRun = await submitAndSettle(client, rec, next((x) => (x.driveLevel = x.driveLevel * 2)));
      expect(stageNames(dRun), "(d) only physical").toEqual(["physical"]);
      expect(inst.count("machine.compile", mark), "(d) compile").toBe(0);

      // (e) delay model lag -> spm: the reference changes, the machine stays on lag
      expect(input.table.delayModel).toBe("lag");
      mark = inst.log.length;
      const eRun = await submitAndSettle(client, rec, next((x) => (x.table = { ...x.table, delayModel: "spm" })));
      const eSpectra = payloadOf(eRun, "spectra");
      expect(eSpectra, "(e) spectra posted").toBeDefined();
      expect(eSpectra?.machineModel).toBe("lag");
      expect(eSpectra?.referenceModel).toBe("spm");
      expect(inst.count("machine.compile", mark), "(e) compile").toBe(0);
      expect(eSpectra?.error.transfer as number).toBeGreaterThan(0.05);

      // (f) an identical input again (new revision, same content)
      mark = inst.log.length;
      const fRun = await submitAndSettle(client, rec, next(() => undefined));
      expect(stageNames(fRun), "(f) no stage").toEqual([]);
      expect(fRun.settled.outcome).toBe("complete");
      expect(inst.count("machine.compile", mark), "(f) compile").toBe(0);
    } finally {
      client.dispose();
    }
  });

  it("(e) idealised, isolation 1: the error against the spm reference equals the gap of the run before", async () => {
    const { inst, state, rec, client } = await setup((s) => {
      s.design = { ...s.design, idealised: true, isolation: 1 };
    });
    try {
      const lagInput = liveInput(state, 1);
      expect(lagInput.table.delayModel).toBe("lag");
      const lagRun = await submitAndSettle(client, rec, lagInput);
      const gap = payloadOf(lagRun, "gap");
      expect(gap?.vsSpmTransfer).toEqual(expect.any(Number));
      const mark = inst.log.length;
      const spmInput: LiveInput = { ...clone(lagInput), rev: 2 };
      spmInput.table = { ...spmInput.table, delayModel: "spm" };
      const spmRun = await submitAndSettle(client, rec, spmInput);
      const s = payloadOf(spmRun, "spectra");
      expect(s?.machineModel).toBe("lag");
      expect(s?.referenceModel).toBe("spm");
      expect(inst.count("machine.compile", mark)).toBe(0);
      expect(Math.abs((s?.error.transfer ?? NaN) - (gap?.vsSpmTransfer ?? NaN))).toBeLessThanOrEqual(1e-9);
    } finally {
      client.dispose();
    }
  });
});
