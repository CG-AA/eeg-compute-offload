// VA9 (criterion V3): lab jobs through the loopback transport and the lab client: scenarios, fit, measure,
// trace, sweep, cancel. docs/plans/viewer.md 3.4, 4.7, 4.8, 4.9 and 6.1; addendum G6 for the impulse.
import { describe, expect, it } from "vitest";
import { defaultState } from "../../../src/viewer/state/defaults";
import { applyGainPreset } from "../../../src/viewer/state/tableOps";
import { createLabClient } from "../../../src/viewer/worker/client";
import { makeDrive } from "../../../src/viewer/worker/drive";
import type { LabInput, TraceSpec } from "../../../src/viewer/worker/protocol";
import { loopbackTransport } from "../../../src/viewer/worker/transport";
import type { Backend } from "../../../src/viewer/worker/backend";
import { defaultsOf, fingerprint, hermitianDefect, mock, sleep } from "./util";

function labClient(backend: Backend) {
  return createLabClient(() => loopbackTransport(backend, "lab").transport);
}

async function labInput(backend: Backend, planted = false): Promise<LabInput> {
  const s = defaultState(await defaultsOf(backend));
  return { table: planted ? applyGainPreset(s.table, "planted") : s.table, design: s.design, rig: s.rig };
}

describe("VA9 lab client (V3)", () => {
  it("scenarios: progress, verdicts, unknown id", async () => {
    const lab = labClient(mock());
    try {
      const progress: number[] = [];
      const fit = await lab.scenario("mock-fit", undefined, (f) => progress.push(f)).promise;
      expect(progress.length).toBeGreaterThan(0);
      for (let i = 0; i < progress.length; i++) {
        expect(progress[i]).toBeGreaterThanOrEqual(0);
        expect(progress[i]).toBeLessThanOrEqual(1);
        if (i > 0) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
      }
      expect(fit.pass).toBe(true);
      const ids = fit.series.map((s) => s.id);
      for (const id of ["gains.true", "gains.recovered", "trace.cost"]) expect(ids).toContain(id);

      expect((await lab.scenario("mock-fail").promise).pass).toBe(false);
      expect((await lab.scenario("mock-report").promise).pass).toBeNull();
      const err = await lab.scenario("no-such-scenario").promise.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, "unknown id rejects").not.toBeNull();
      expect(String(err instanceof Error ? err.message : err).length).toBeGreaterThan(0);
    } finally {
      lab.dispose();
    }
  });

  it("fit with the machine in the loop on reference data recovers the planted table", async () => {
    const backend = mock();
    const lab = labClient(backend);
    try {
      const input = await labInput(backend, true);
      const its: number[] = [];
      const v = await lab.fit(input, { plant: "machine", data: "reference" }, (it) => its.push(it.iteration)).promise;
      expect(its.length).toBeGreaterThanOrEqual(1);
      const k = v.ids.indexOf("A2[3<-4]");
      expect(k).toBeGreaterThanOrEqual(0);
      expect(Math.abs(v.truth[k] - 0.338)).toBeLessThanOrEqual(1e-12);
      expect(v.maxAbsError).toBeLessThan(0.05);
      expect(v.sd.length).toBe(v.ids.length);
      for (const sd of v.sd) expect(sd).toBeGreaterThan(0);
      for (let i = 1; i < v.trace.length; i++) expect(v.trace[i].cost).toBeLessThanOrEqual(v.trace[i - 1].cost);
    } finally {
      lab.dispose();
    }
  });

  it("measure: [42, M, M], Hermitian, seed-dependent", async () => {
    const backend = mock();
    const lab = labClient(backend);
    try {
      const input = await labInput(backend);
      const M = input.table.L.length;
      const m1 = await lab.measure(input).promise;
      expect([...m1.csd.shape]).toEqual([42, M, M]);
      expect(hermitianDefect(m1.csd)).toBeLessThanOrEqual(1e-12);
      const m2 = await lab.measure({ ...input, rig: { ...input.rig, seed: input.rig.seed + 1 } }).promise;
      expect(fingerprint(m2.csd)).not.toBe(fingerprint(m1.csd));
    } finally {
      lab.dispose();
    }
  });

  it("trace: impulse with recorded nodes", async () => {
    const backend = mock();
    const lab = labClient(backend);
    try {
      const input = await labInput(backend);
      const spec: TraceSpec = { signal: "impulse", region: 0, amplitude: 1, freqHz: 10, seed: 1, duration: 0.5, fs: 250, recordNodes: true };
      const v = await lab.trace(input, spec).promise;
      expect(v.steps).toBe(125);
      expect(v.readout.length).toBe(input.table.regions.length);
      for (const r of v.readout) expect(r.length).toBe(v.steps);
      expect(v.frames).toBeDefined();
      expect(v.frames?.count as number).toBeGreaterThan(0);
      expect(v.frames?.count as number).toBeLessThanOrEqual(400);
    } finally {
      lab.dispose();
    }
  });

  it("sweep: 50 log-spaced points", async () => {
    const backend = mock();
    const lab = labClient(backend);
    try {
      const input = await labInput(backend);
      const v = await lab.sweep(input, { fMin: 1, fMax: 100, points: 50 }).promise;
      expect(v.freqs.length).toBe(50);
      expect(Math.abs(v.freqs[0] - 1)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(v.freqs[49] - 100)).toBeLessThanOrEqual(1e-9 * 100);
      const r0 = v.freqs[1] / v.freqs[0];
      for (let i = 1; i < 50; i++) {
        expect(v.freqs[i]).toBeGreaterThan(v.freqs[i - 1]);
        expect(Math.abs(v.freqs[i] / v.freqs[i - 1] - r0)).toBeLessThanOrEqual(1e-9);
      }
      const M = input.table.L.length;
      const n = input.table.regions.length;
      expect(v.machine && [...v.machine.shape]).toEqual([50, M, n]);
      expect(v.reference && [...v.reference.shape]).toEqual([50, M, n]);
    } finally {
      lab.dispose();
    }
  });

  it("cancelAll rejects the open job with CancelledError; the next job runs", async () => {
    const lab = labClient(mock(0.01));
    try {
      const long = lab.scenario("mock-long");
      const outcome = long.promise.then(
        () => null,
        (e: unknown) => e,
      );
      await sleep(30);
      lab.cancelAll();
      const e = await outcome;
      expect(e, "mock-long must not complete").not.toBeNull();
      expect((e as { name?: string }).name).toBe("CancelledError");
      const r = await lab.scenario("mock-instant").promise;
      expect(r.pass).toBe(true);
    } finally {
      lab.dispose();
    }
  });
});

describe("VA9 test drive signals (addendum G6)", () => {
  it("impulse: sample 1 is a / dt, every other sample and every other region 0", () => {
    const spec: TraceSpec = { signal: "impulse", region: 1, amplitude: 2, freqHz: 10, seed: 1, duration: 0.5, fs: 250, recordNodes: false };
    const d = makeDrive(spec, 3);
    expect(d.length).toBe(3);
    expect(d[1].length).toBeGreaterThan(2);
    expect(d[1][1]).toBe(2 * 250);
    d.forEach((arr, r) =>
      arr.forEach((v, k) => {
        if (!(r === 1 && k === 1)) expect(v, `region ${r} sample ${k}`).toBe(0);
      }),
    );
  });
});
