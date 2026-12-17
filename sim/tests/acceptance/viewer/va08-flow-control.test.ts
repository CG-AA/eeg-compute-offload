// VA8 (criterion V2): client flow control, newest input wins; superseded runs stop after spectra.
// docs/plans/viewer.md 4.7 and 6.1.
import { describe, expect, it } from "vitest";
import type { Csd } from "../../../src/contracts";
import { defaultState } from "../../../src/viewer/state/defaults";
import { createLiveClient } from "../../../src/viewer/worker/client";
import type { LiveInput } from "../../../src/viewer/worker/protocol";
import { clone, defaultsOf, instrument, liveInput, loopback, mock, overridePlant, sleep, waitFor } from "./util";

describe("VA8 flow control (V2)", () => {
  it("five quick submits send one request, then only the newest; the first run is superseded", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const gated = (p: { csd(f: ArrayLike<number>): Promise<Csd> }) => async (f: ArrayLike<number>) => {
      await gate;
      return p.csd(f);
    };
    const inst = instrument(mock(), (_origin, p) => overridePlant(p, { csd: gated(p) }));
    const state = defaultState(await defaultsOf(mock()));
    const rec = loopback(inst.backend, "live", { yieldFn: () => sleep(20) });
    const client = createLiveClient(() => rec.transport);
    client.onBusy((busy) => rec.events.push(`busy:${busy}`));
    try {
      const inputs: LiveInput[] = [1, 2, 3, 4, 5].map((rev) => {
        const x = clone(liveInput(state, rev));
        x.table.A[1][2][3] = 0.05 * rev;
        return x;
      });
      for (const x of inputs) {
        client.submit(x);
        expect(client.busy, `busy right after submit ${x.rev}`).toBe(true);
      }
      await sleep(50);
      const live = () => rec.sent.filter((m): m is Extract<typeof m, { t: "live" }> => m.t === "live");
      expect(live().length, "one live message before the first spectra").toBe(1);
      expect(live()[0].input.rev).toBe(1);
      expect(client.busy).toBe(true);

      open();
      const firstId = live()[0].id;
      await waitFor(() => rec.received.some((m) => m.t === "stage" && m.stage === "spectra" && m.id === firstId), "first spectra");
      await waitFor(() => live().length >= 2, "second live message");
      const secondId = live()[1].id;
      await waitFor(() => rec.received.some((m) => m.t === "settled" && m.id === secondId), "second settled");
      await sleep(50);

      expect(live().length, "exactly two live messages in all").toBe(2);
      expect(live()[1].input.rev, "the second carries the fifth input").toBe(5);
      expect(live().map((m) => m.input.rev)).toEqual([1, 5]);

      const settled = rec.received.filter((m): m is Extract<typeof m, { t: "settled" }> => m.t === "settled");
      const s1 = settled.find((m) => m.id === firstId);
      const s2 = settled.find((m) => m.id === secondId);
      expect(s1?.outcome).toBe("superseded");
      expect(s2?.outcome).toBe("complete");
      const stagesOf = (id: number) => rec.received.filter((m) => m.t === "stage" && m.id === id).map((m) => (m.t === "stage" ? m.stage : ""));
      expect(stagesOf(firstId)[0]).toBe("spectra");
      expect(stagesOf(firstId), "the superseded run skips at least the gap stage").not.toContain("gap");
      const spectra2 = rec.received.find((m) => m.t === "stage" && m.id === secondId && m.stage === "spectra");
      expect(spectra2 && spectra2.t === "stage" && spectra2.stage === "spectra" ? spectra2.payload.rev : undefined).toBe(5);

      // busy stays true from the first submit until the last settled
      const lastSettled = rec.events.lastIndexOf(`settled:${secondId}:complete`);
      const firstFalse = rec.events.indexOf("busy:false");
      expect(lastSettled).toBeGreaterThanOrEqual(0);
      expect(firstFalse, `busy fell before the last settled: ${rec.events.join(" ")}`).toBeGreaterThan(lastSettled);
      expect(client.busy).toBe(false);
    } finally {
      client.dispose();
    }
  });
});
