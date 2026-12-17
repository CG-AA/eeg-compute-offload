// Regression test (review finding, unit experiment, round 1): E5 must pass the run seed to its rigs (plan 4.1:
// scenario code passes seed + i to rigs). Before the fix both rigs were built from defaultRig() and always used seed 1,
// so `run("e5-coupling-off", { seed })` returned the seed-1 numbers under any seed. Smoke runs take about 1 s each.
import { describe, expect, it } from "vitest";
import type { Report } from "../../contracts";
import { runScenario } from "./registry";

const value = (r: Report, id: string): number => {
  const m = r.metrics.find((x) => x.id === id);
  if (!m) throw new Error(`metric ${id} missing`);
  return m.value;
};

describe("e5-coupling-off seed", () => {
  it("different run seeds change the noise draws; the same seed repeats them", async () => {
    const r1 = await runScenario("e5-coupling-off", { seed: 1, smoke: true });
    const r2 = await runScenario("e5-coupling-off", { seed: 2, smoke: true });
    const r1b = await runScenario("e5-coupling-off", { seed: 1, smoke: true });
    // Noise rig (Welch record) and multisine rig (sensor noise) both depend on the seed.
    expect(value(r2, "e5.off.max-coherence")).not.toBe(value(r1, "e5.off.max-coherence"));
    expect(value(r2, "e5.off.max-coherence-multisine")).not.toBe(value(r1, "e5.off.max-coherence-multisine"));
    // Determinism (rule 5): the same seed gives the same numbers.
    expect(value(r1b, "e5.off.max-coherence")).toBe(value(r1, "e5.off.max-coherence"));
    expect(value(r1b, "e5.off.max-coherence-multisine")).toBe(value(r1, "e5.off.max-coherence-multisine"));
    // The report names the rig seeds it used.
    expect(r2.notes.some((n) => n.includes("Rig seeds: multisine 2, noise record 3"))).toBe(true);
  }, 120_000);
});
