// Unit tests of the scenario wiring (docs/plans/experiment.md, WP exp-scenarios; addendum F1).
import { describe, expect, it } from "vitest";
import type { KnobSpec, Plant } from "../../contracts";
import { linearToy } from "../fit/testing/toyPlant";
import { E3B_JUDGED, PLANTED_DELTA, PLANTED_KNOB_ID } from "./constants";
import { crossing } from "./followerBandwidthSweep";
import { Tally, assertCalibrationAwayFromTruth, fitPair, lagTargetBase, priorMeans, stdTable, tableKnobs, truthVector } from "./lab";
import { SCENARIOS, runScenario } from "./registry";

const IDS = [
  "forward-match",
  "spm-gap",
  "e1-record-convergence",
  "e2-fit-parity",
  "e3-planted-difference",
  "e4-negative-controls",
  "e5-coupling-off",
  "e6-identifiability",
  "isolation-sweep",
  "follower-bandwidth-sweep",
  "tolerance-monte-carlo",
  "record-length-sweep",
  "reduced-variant",
  "calibration",
  "rig-in-the-loop",
];

/** A linear toy whose second knob carries the planted knob's id, so fitPair can find it. */
function plantedToy(seed: number) {
  const toy = linearToy(seed);
  const knobs: KnobSpec[] = toy.knobs.map((k, i) => (i === 1 ? { ...k, id: PLANTED_KNOB_ID } : k));
  const plant: Plant = {
    name: "planted-toy",
    knobs,
    outputs: toy.outputs,
    getKnobs: () => toy.getKnobs(),
    setKnobs: (v) => toy.setKnobs(v),
    csd: (f) => toy.csd(f),
  };
  return { toy, plant };
}

describe("scenario registry", () => {
  it("has the 15 ids of plan section 4.9 in order, unique, with cost classes", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual(IDS);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(15);
    for (const s of SCENARIOS) {
      expect(["instant", "seconds", "minutes"]).toContain(s.cost);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.description.length).toBeGreaterThan(0);
      expect(typeof s.run).toBe("function");
    }
  });

  it("runScenario rejects an unknown id, listing the known ids, and a bad seed", async () => {
    await expect(runScenario("nope")).rejects.toThrow(/unknown scenario 'nope'.*forward-match.*rig-in-the-loop/);
    await expect(runScenario("spm-gap", { seed: -1 })).rejects.toThrow(/seed/);
    await expect(runScenario("spm-gap", { seed: 1.5 })).rejects.toThrow(/seed/);
  });

  it("judges E3 part (b) on the calibrated machine (owner decision D2, addendum F2)", () => {
    expect(E3B_JUDGED).toBe("calibrated");
  });
});

describe("lab helpers", () => {
  it("truthVector is reproducible, depends on the seed and respects the clip", () => {
    const spec = { knobs: [0, 1, 2, 3, 4, 5].map((i) => ({ id: `k${i}`, label: "", priorMean: 0, priorVar: 1, min: -0.3, max: 0.3 })) };
    const a = truthVector(5, spec, 10);
    const b = truthVector(5, spec, 10);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(truthVector(6, spec, 10))).not.toEqual(Array.from(a));
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(-0.25 - 1e-15);
      expect(v).toBeLessThanOrEqual(0.25 + 1e-15);
    }
    // With a large sd every value sits on a clip edge.
    for (const v of a) expect(Math.abs(Math.abs(v) - 0.25)).toBeLessThan(1e-12);
    const small = truthVector(5, spec, 1e-3);
    for (const v of small) expect(Math.abs(v)).toBeLessThan(0.01);
  });

  it("fitPair returns the knob difference and passes the start Jacobian on (K evaluations saved)", async () => {
    const { toy, plant } = plantedToy(7);
    const truth = [0.1, -0.05, 0.2];
    const planted = [0.1, -0.05 + PLANTED_DELTA, 0.2];
    const targets = { base: toy.csdAt(truth), planted: toy.csdAt(planted) };
    toy.reset();
    const pair = await fitPair(plant, targets, { noise: 1e-4 });
    expect(pair.evaluations).toBe(toy.calls);
    expect(pair.evaluations).toBe(pair.base.evaluations + pair.planted.evaluations);
    // The linear toy is exact: the difference is the planted one, up to the prior pull at noise 1e-4.
    expect(Math.abs(pair.difference - PLANTED_DELTA)).toBeLessThan(1e-3);
    expect(pair.difference).toBeCloseTo(pair.planted.knobs[1] - pair.base.knobs[1], 15);

    // Without the shared Jacobian the second fit makes exactly K more evaluations.
    const { toy: toy2, plant: plant2 } = plantedToy(7);
    toy2.reset();
    const { fit } = await import("../fit");
    const a = await fit(plant2, targets.base, { noise: 1e-4 });
    const b = await fit(plant2, targets.planted, { noise: 1e-4 });
    expect(b.evaluations - pair.planted.evaluations).toBe(plant2.knobs.length);
    expect(a.evaluations).toBe(pair.base.evaluations);
  });

  it("Tally counts csd calls and keeps transfer only where the plant has one", async () => {
    const { toy, plant } = plantedToy(3);
    const t = new Tally();
    const w = t.wrap(plant);
    expect(w.transfer).toBeUndefined();
    w.setKnobs([0, 0, 0]);
    await w.csd(toy.freqs);
    await w.csd(toy.freqs);
    expect(t.count).toBe(2);
    expect(Array.from(w.getKnobs())).toEqual([0, 0, 0]);
  });

  it("addendum F1: the calibration point (prior means) differs from every target base the scenarios use", () => {
    const spec = tableKnobs(stdTable());
    const prior = priorMeans(spec);
    const bases: Float64Array[] = [];
    for (let seed = 0; seed < 20; seed++) {
      bases.push(lagTargetBase(seed)); // rig-in-the-loop, isolation, bandwidth, record-length, reduced
      bases.push(truthVector(seed, spec)); // e3 (a) calibrated companion, e3 (b), tolerance Monte Carlo
    }
    expect(() => assertCalibrationAwayFromTruth(prior, bases)).not.toThrow();
    for (const b of bases) expect(Math.max(...Array.from(b, (v, k) => Math.abs(v - prior[k])))).toBeGreaterThan(1e-3);
    // The guard itself throws when a base equals the calibration point.
    expect(() => assertCalibrationAwayFromTruth(prior, [prior])).toThrow(/addendum F1/);
    // lagTargetBase is truthVector at seed + 100, so it differs from the truthVector(seed) bases.
    expect(Array.from(lagTargetBase(1))).toEqual(Array.from(truthVector(101, spec)));
  });

  it("crossing gives the bandwidth above which the error stays at or below 1%", () => {
    const bw = [50, 100, 200, 500, 1000, Infinity];
    // Falls through at 100, rises above at 200, falls through for good between 200 and 500.
    const err = [0.1, 0.008, 0.012, 0.007, 0.005, 0.002];
    const c = crossing(bw, err) as number;
    expect(c).toBeGreaterThan(200);
    expect(c).toBeLessThan(500);
    const t = (Math.log(0.01) - Math.log(0.012)) / (Math.log(0.007) - Math.log(0.012));
    expect(c).toBeCloseTo(Math.exp(Math.log(200) + t * Math.log(2.5)), 9);
    expect(crossing(bw, [0.005, 0.004, 0.003, 0.002, 0.001, 0.0005])).toBeNull();
    expect(crossing(bw, [0.5, 0.4, 0.3, 0.2, 0.1, 0.001])).toBeNull();
  });
});
