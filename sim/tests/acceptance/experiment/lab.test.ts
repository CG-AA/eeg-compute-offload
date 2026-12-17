// LAB-registry, LAB-gap, LAB-progress (experiment plan section 6), and the exported constants (plan 3.1, addendum F3, F8).
import { describe, expect, it } from "vitest";
import type { Plant, Report, Scenario } from "../../../src/contracts";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import { target } from "../../../src/target";
import { experiment } from "../../../src/experiment";
import { DISCLAIMER_TEXT, SCENARIO_COST, SCENARIO_IDS, checkShape, relErr, value } from "./helpers";

describe("experiment lab", () => {
  it("LAB-registry: the 15 scenarios in order, plain data, cost classes; unknown id rejects listing the ids", async () => {
    const list = experiment.scenarios as readonly Scenario[];
    expect(list.map((s) => s.id)).toEqual([...SCENARIO_IDS]);
    for (const s of list) {
      expect(["instant", "seconds", "minutes"]).toContain(s.cost);
      expect(s.cost, `cost of ${s.id}`).toBe(SCENARIO_COST[s.id as (typeof SCENARIO_IDS)[number]]);
      expect(typeof s.title === "string" && s.title.length > 0).toBe(true);
      expect(typeof s.description === "string" && s.description.length > 0).toBe(true);
      for (const v of Object.values(s)) expect(typeof v, `${s.id} carries no function`).not.toBe("function");
    }
    expect(structuredClone(list)).toEqual(list);

    let message = "";
    await experiment.run("nope").then(
      () => {
        throw new Error("run('nope') resolved");
      },
      (e: unknown) => {
        message = e instanceof Error ? e.message : String(e);
      },
    );
    for (const id of SCENARIO_IDS) expect(message, `message lists '${id}'`).toContain(id);
  });

  it("LAB-gap: spm-gap is report only; gap.lag-vs-spm equals the transfer gap of the two reference plants", async () => {
    const rep = (await experiment.run("spm-gap")) as Report;
    checkShape(rep, "spm-gap");
    expect(rep.pass).toBeNull();
    expect(rep.notes[0]).toBe(experiment.extras.DISCLAIMER);

    const lag = target.referencePlant(target.defaultTable({ regions: 4, preset: "H1", delayModel: "lag" })) as Plant;
    const spm = target.referencePlant(target.defaultTable({ regions: 4, preset: "H1", delayModel: "spm" })) as Plant;
    for (const p of [lag, spm]) p.setKnobs(p.knobs.map((k) => k.priorMean));
    if (!lag.transfer || !spm.transfer) throw new Error("reference plants must have transfer");
    const gap = relErr(lag.transfer(PAPER_FREQS_HZ), spm.transfer(PAPER_FREQS_HZ));
    console.log(`LAB-gap: gap.lag-vs-spm ${value(rep, "gap.lag-vs-spm")}, recomputed ${gap}`);
    expect(Math.abs(value(rep, "gap.lag-vs-spm") - gap)).toBeLessThanOrEqual(1e-9);
  });

  it("LAB-progress: onProgress starts at 0, ends at 1, never decreases", async () => {
    const fractions: number[] = [];
    const rep = (await experiment.run("spm-gap", { onProgress: (f: number) => fractions.push(f) })) as Report;
    checkShape(rep, "spm-gap");
    expect(fractions.length).toBeGreaterThanOrEqual(2);
    expect(fractions[0]).toBe(0);
    expect(fractions[fractions.length - 1]).toBe(1);
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
  });

  it("LAB-constants: disclaimer verbatim; planted knob, fit settings and 1% scatter as planned", () => {
    expect(experiment.extras.DISCLAIMER).toBe(DISCLAIMER_TEXT);
    const c = experiment.extras.constants;
    expect(c.plantedKnobId).toBe("A2[3<-4]");
    expect(c.plantedDelta).toBe(0.338);
    expect(c.fitNoise).toBe(0.003);
    expect(c.truthSd).toBe(0.25);
    expect({ ...c.scatter1pct }).toEqual({ diameterPct: 0.25, massPct: 0, damperPct: 1 });
    expect({ ...c.FIT_ANALYTIC }).toEqual({ noise: 0.003, fdStep: 1e-3, maxIterations: 40 });
    expect({ ...c.FIT_RIG }).toEqual({ noise: 0.003, fdStep: 0.2, maxIterations: 12, jacobianRefresh: Infinity, tolCost: 1e-4 });
  });
});
