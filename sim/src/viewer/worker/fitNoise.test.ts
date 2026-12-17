import { describe, expect, it } from "vitest";
import { fitNoiseFor, welchPredictedError } from "./fitNoise";

const rig = { fs: 125, duration: 120, estimator: "welch" as const };

describe("fitNoiseFor", () => {
  it("reference data keep the fit's own default", () => {
    expect(fitNoiseFor("reference", rig).noise).toBeUndefined();
  });

  it("rig data with Welch: the predicted error per bin, far above the analytic 0.003", () => {
    const e = welchPredictedError(rig) as number;
    expect(e).toBeGreaterThan(0.05);
    expect(fitNoiseFor("rig", rig).noise).toBe(e);
  });

  it("rig data with MAR (no prediction): estimated from the residual", () => {
    expect(fitNoiseFor("rig", { ...rig, estimator: "mar" }).noise).toBe("estimate");
  });

  it("an explicit request wins", () => {
    expect(fitNoiseFor("rig", rig, 0.003).noise).toBe(0.003);
    expect(fitNoiseFor("reference", rig, "estimate").noise).toBe("estimate");
  });
});
