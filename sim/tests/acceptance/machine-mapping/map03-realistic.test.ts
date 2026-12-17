// MAP-03 (criterion M3) and MAP-04 (extra): the realistic default design against the lag reference.
import { beforeAll, describe, expect, it } from "vitest";
import type { Contraption, DcmTable, Plant } from "../../../src/contracts";
import { FREQS, MACHINE, TARGET, dyn, normalStream, play, ref, relErr, transferOf } from "./helpers";

// Check ids the plan (machine.md 4.12) defines for a realistic full machine with gravity on.
// "Every check is ok" must not pass vacuously, so each of these must be present.
const REQUIRED_CHECK_IDS = [
  "negative-stiffness",
  "mass-trim",
  "slenderness",
  "stick-resonance",
  "damper",
  "stability",
  "travel",
  "follower-stroke",
  "stress",
  "buckling",
  "guide-resonance",
];

let t: DcmTable;
let r: Plant;
let c: Contraption;

beforeAll(() => {
  t = TARGET.defaultTable(); // 4 regions, H1, delay model lag
  r = ref(t);
  c = MACHINE.compile(dyn(t), MACHINE.defaultParams());
}, 120_000);

describe("MAP-03 (M3): realistic default design", () => {
  it("default table is 4 regions, H1, lag", () => {
    expect(t.regions.length).toBe(4);
    expect(t.delayModel).toBe("lag");
  });

  it("defaultParams() is the realistic default", () => {
    const p = MACHINE.defaultParams();
    expect(p.idealised).toBe(false);
    expect(p.gravity).toBe(true);
    expect(Number.isFinite(p.followerBandwidthHz)).toBe(true);
    expect(p.followerBandwidthHz).toBeGreaterThan(0);
    expect(p.tolerance.diameterPct).toBe(0);
    expect(p.tolerance.massPct).toBe(0);
    expect(p.tolerance.damperPct).toBe(0);
    expect(p.variant).toBe("full");
    expect(p.isolation).toBe(1);
  });

  it("transfer error against the lag reference is at most 0.01", () => {
    const e = relErr(transferOf(play(c, r.getKnobs()), FREQS), transferOf(r, FREQS));
    console.log(`MAP-03 realistic default relErr=${e.toExponential(4)} (plan expects 0.0033)`);
    expect(e).toBeLessThanOrEqual(0.01);
  });

  it("every limit check passes", () => {
    const failing = c.checks.filter((k) => !k.ok);
    for (const k of failing) console.log(`MAP-03 failing check ${k.id} ${k.partId ?? ""}: ${k.value} ${k.unit} (limit ${k.limit}) ${k.message}`);
    const ids = new Set(c.checks.map((k) => k.id));
    for (const id of REQUIRED_CHECK_IDS) expect(ids.has(id), `check "${id}" present`).toBe(true);
    expect(failing.map((k) => `${k.id}:${k.partId ?? ""}`)).toEqual([]);
    expect(c.checks.every((k) => k.ok)).toBe(true);
  });

  it("no negative suspension stiffness", () => {
    const susp = c.parts.filter((q) => q.id.startsWith("susp:"));
    expect(susp.length).toBeGreaterThan(0);
    for (const q of susp) expect(q.props.stiffness, q.id).toBeGreaterThan(0);

    const neg = c.checks.filter((k) => k.id === "negative-stiffness");
    expect(neg.length).toBe(c.dynamics.populations.length);
    for (const k of neg) expect(k.value, `${k.id} ${k.partId ?? ""}`).toBeGreaterThanOrEqual(0.1);
  });
});

describe("MAP-04: realistic default design at perturbed knobs", () => {
  it("relErr <= 0.01 for 5 knob vectors = table knobs + N(0, 0.25)", () => {
    const k0 = r.getKnobs();
    const z = normalStream(4004);
    for (let trial = 0; trial < 5; trial++) {
      const k = Float64Array.from(k0, (v) => v + 0.25 * z());
      const pr = ref(t);
      pr.setKnobs(k);
      const pm = play(c, k);
      const e = relErr(transferOf(pm, FREQS), transferOf(pr, FREQS));
      console.log(`MAP-04 trial=${trial} relErr=${e.toExponential(4)}`);
      expect(e, `trial ${trial}`).toBeLessThanOrEqual(0.01);
    }
  });
});
