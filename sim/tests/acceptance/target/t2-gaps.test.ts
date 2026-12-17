// Locked acceptance tests, unit "target": criterion T2 (the oracle reproduces the spike) and the
// contract-model delay gaps. Plan docs/plans/target.md section 6: T2-oracle, T2-ts, T2-contract-gaps;
// numbers as amended by docs/plans/ADDENDUM.md D1 (lag vs spm 0.379, lag vs pure 0.021, lag vs none 0.196).
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import { manifest } from "./helpers";

/** Spike numbers of GRAND_PLAN section 8, T2. */
const SPIKE = { maxRealEigSpm: -30.6, gapNoneVsSpm: 0.289, gapSpmFirstOrderVsSpm: 0.188, gapAllDelayedVsSpm: 0.174 };

describe("T2: delay gaps", () => {
  it("T2-oracle: manifest.spikeReproduction reproduces the spike", () => {
    const r = manifest().spikeReproduction;
    expect(Math.abs(r.maxRealEigSpm - SPIKE.maxRealEigSpm), `maxRealEigSpm ${r.maxRealEigSpm}`).toBeLessThanOrEqual(0.05);
    expect(Math.abs(r.gapNoneVsSpm - SPIKE.gapNoneVsSpm), `gapNoneVsSpm ${r.gapNoneVsSpm}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(r.gapSpmFirstOrderVsSpm - SPIKE.gapSpmFirstOrderVsSpm), `gapSpmFirstOrderVsSpm ${r.gapSpmFirstOrderVsSpm}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(r.gapAllDelayedVsSpm - SPIKE.gapAllDelayedVsSpm), `gapAllDelayedVsSpm ${r.gapAllDelayedVsSpm}`).toBeLessThanOrEqual(0.005);
  });

  it("T2-ts: the same four bounds from TypeScript, each within 1e-6 of the manifest value", () => {
    const t = target.defaultTable();
    const g = target.extras.delayGaps(t);
    const st = target.extras.stability({ ...t, delayModel: "spm" });
    expect(st.maxRealEig).toBeTypeOf("number");
    const eig = st.maxRealEig as number;
    expect(Math.abs(eig - SPIKE.maxRealEigSpm), `maxRealEig spm ${eig}`).toBeLessThanOrEqual(0.05);
    expect(Math.abs(g.noneVsSpm - SPIKE.gapNoneVsSpm), `noneVsSpm ${g.noneVsSpm}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(g.spmFirstOrderVsSpm - SPIKE.gapSpmFirstOrderVsSpm), `spmFirstOrderVsSpm ${g.spmFirstOrderVsSpm}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(g.allDelayedVsSpm - SPIKE.gapAllDelayedVsSpm), `allDelayedVsSpm ${g.allDelayedVsSpm}`).toBeLessThanOrEqual(0.005);

    const r = manifest().spikeReproduction;
    expect(Math.abs(eig - r.maxRealEigSpm), `maxRealEig spm ${eig} vs manifest ${r.maxRealEigSpm}`).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(g.noneVsSpm - r.gapNoneVsSpm), "noneVsSpm vs manifest").toBeLessThanOrEqual(1e-6);
    expect(Math.abs(g.spmFirstOrderVsSpm - r.gapSpmFirstOrderVsSpm), "spmFirstOrderVsSpm vs manifest").toBeLessThanOrEqual(1e-6);
    expect(Math.abs(g.allDelayedVsSpm - r.gapAllDelayedVsSpm), "allDelayedVsSpm vs manifest").toBeLessThanOrEqual(1e-6);
  });

  it("T2-contract-gaps: lag vs spm 0.379, pure vs spm 0.372, lag vs pure 0.0210, lag vs none 0.196", () => {
    const g = target.extras.delayGaps(target.defaultTable());
    console.log(`T2-contract-gaps: lagVsSpm ${g.lagVsSpm}, pureVsSpm ${g.pureVsSpm}, lagVsPure ${g.lagVsPure}, lagVsNone ${g.lagVsNone}`);
    expect(Math.abs(g.lagVsSpm - 0.379), `lagVsSpm ${g.lagVsSpm}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(g.pureVsSpm - 0.372), `pureVsSpm ${g.pureVsSpm}`).toBeLessThanOrEqual(0.005);
    expect(Math.abs(g.lagVsPure - 0.021), `lagVsPure ${g.lagVsPure}`).toBeLessThanOrEqual(0.002);
    expect(Math.abs(g.lagVsNone - 0.196), `lagVsNone ${g.lagVsNone}`).toBeLessThanOrEqual(0.005);
  });
});
