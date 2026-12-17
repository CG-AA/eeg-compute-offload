// Required dynamics of the default table (plan 4.5) and the lag state space (plan 4.9).
import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import { linearise } from "./jacobian";
import { requiredDynamics } from "./links";
import { referencePlant } from "./plant";
import { stability, stateSpace } from "./statespace";
import { defaultTable } from "./table";

describe("requiredDynamics", () => {
  it("default table: the rate0 values of plan 4.5", () => {
    const rd = requiredDynamics(defaultTable());
    const region1 = [-133.33, -266.67, -133.33, 133.33, -133.33, 133.33, 66.667, -133.33, -33.333, -66.667];
    rd.links.slice(0, 10).forEach((l, i) => expect(Math.abs(l.rate0 - region1[i])).toBeLessThan(0.005));
    const ext = rd.links.filter((l) => l.kind === "extrinsic");
    const perClass = [33.333, 16.667, -33.333, -16.667];
    ext.forEach((l, k) => expect(Math.abs(l.rate0 - perClass[Math.floor(k / 3)])).toBeLessThan(0.001));
    expect(rd.links.length).toBe(52);
    expect(rd.knobValues).toEqual(new Array<number>(12).fill(0));
  });

  it("is independent of later changes to the table (spectra included)", () => {
    const t = defaultTable();
    const rd = requiredDynamics(t);
    const g = rd.spectra.innovation(10, 0);
    t.a[0][0] = 1;
    t.L[0][0] = 3;
    expect(rd.spectra.innovation(10, 0)).toBe(g);
    expect(rd.leadfield[0][0]).toBe(10);
  });

  it("throws unsupported-delay-model for spm and readout-not-voltage for a current weight", () => {
    expect(() => requiredDynamics({ ...defaultTable(), delayModel: "spm" })).toThrow(expect.objectContaining({ code: "unsupported-delay-model" }));
    const t = defaultTable();
    t.J[2][3] = 0.1;
    expect(() => requiredDynamics(t)).toThrow(expect.objectContaining({ code: "readout-not-voltage" }));
  });
});

describe("state spaces", () => {
  it("none is (J0, B, C); lag has one state per delayed link; labels name every state", () => {
    const t = defaultTable({ regions: 3, preset: "full" });
    const none = stateSpace({ ...t, delayModel: "none" });
    expect(none.A).toEqual(linearise(t).J);
    expect(none.stateLabels.slice(0, 4)).toEqual(["r1.ss.v", "r2.ss.v", "r3.ss.v", "r1.ss.i"]);
    const lag = stateSpace(t);
    // 3 regions: 24 SPM states, 18 intrinsic + 24 extrinsic delayed links.
    expect(lag.n).toBe(24 + 18 + 24);
    expect(lag.stateLabels[24]).toBe("lag:1");
    expect(() => stateSpace({ ...t, delayModel: "pure" })).toThrow(expect.objectContaining({ code: "unsupported-delay-model" }));
  });

  it("stability of the default table matches the plan's numbers", () => {
    const t = defaultTable();
    expect(stability({ ...t, delayModel: "none" }).maxRealEig).toBeCloseTo(-32.5969, 3);
    expect(stability(t).maxRealEig).toBeCloseTo(-31.6043, 3);
    expect(stability({ ...t, delayModel: "spm" }).maxRealEig).toBeCloseTo(-30.5991, 3);
    const s = stability(t);
    expect(s.stable).toBe(true);
    expect(s.zeta! > 0 && s.zeta! <= 1).toBe(true);
  });

  it("reference plant: spm transfer is cached per knob vector and getKnobs starts at the table's values", async () => {
    const t = { ...defaultTable(), delayModel: "spm" as const };
    const p = referencePlant(t);
    const a = p.transfer(PAPER_FREQS_HZ);
    const b = p.transfer(PAPER_FREQS_HZ);
    expect(b).toEqual(a);
    expect(b.re).not.toBe(a.re);
    const S = await p.csd(PAPER_FREQS_HZ);
    expect(S.data.shape).toEqual([42, 4, 4]);
    await expect(p.csd([0])).rejects.toMatchObject({ code: "bad-frequency" });
  });
});
