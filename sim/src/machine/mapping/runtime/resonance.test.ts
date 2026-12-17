// Regression (review finding, machine-mapping round 1, buildability): the stick-resonance check and
// PartLoad.firstResonanceHz must include the gravity axial load. The closed form of the part props holds no axial
// load; gravity compression lowers the resonance of the lower suspension rods, so checks could pass while the
// machine's own mode list showed a rod resonance below the limit 5 * 45 / timeScale.
import { describe, expect, it } from "vitest";
import type { Contraption } from "../../../contracts";
import { BAND_TOP_HZ, RES_RATIO } from "../constants";
import { defaultParams } from "../defaults";
import { cmcDynamics } from "../testing/cmc";
import { createMachineApi } from "./api";
import { internalOf } from "./internal";

const api = createMachineApi();
const d = cmcDynamics();

/** Kernel first resonance of the beam of every stick part, by part id. */
function kernelResonances(c: Contraption): Map<string, number> {
  const it = internalOf(c);
  const out = new Map<string, number>();
  c.parts.forEach((q, k) => {
    const b = it.build.beamOfPart[k];
    if (q.kind === "stick" && b >= 0) out.set(q.id, it.asm.beams[b].firstResonanceHz);
  });
  return out;
}

describe("stick resonance with the gravity load", () => {
  it("default: every stick-resonance check uses min(closed form, assembled beam); the compressed rods are lower", () => {
    const c = api.compile(d, defaultParams());
    const kern = kernelResonances(c);
    const checks = c.checks.filter((k) => k.id === "stick-resonance");
    expect(checks.length).toBe(kern.size);
    for (const k of checks) {
      const q = c.parts.find((x) => x.id === k.partId)!;
      expect(k.value).toBe(Math.min(q.props.firstResonanceHz, kern.get(q.id)!));
    }
    // A lower rod (direction -Z) of the slowest unit: the gravity compression lowers it well below the closed form.
    const low = checks.find((k) => k.partId === "susp:r4.dp:3")!;
    const closed = c.parts.find((x) => x.id === "susp:r4.dp:3")!.props.firstResonanceHz;
    expect(low.value).toBeLessThan(0.95 * closed);
    expect(low.value).toBe(kern.get("susp:r4.dp:3"));
    expect(c.checks.every((k) => k.ok)).toBe(true);
  });

  it("default: PartLoad.firstResonanceHz equals the check value", () => {
    const c = api.compile(d, defaultParams());
    const byId = new Map(c.checks.filter((k) => k.id === "stick-resonance").map((k) => [k.partId!, k.value]));
    for (const l of api.physical(c, { driveLevel: 1 })) {
      if (byId.has(l.partId)) expect(l.firstResonanceHz).toBe(byId.get(l.partId));
    }
  });

  for (const timeScale of [2.25, 2.3]) {
    it(`time scale ${timeScale}: a beam below the limit makes its stick-resonance check fail`, () => {
      const c = api.compile(d, { ...defaultParams(), timeScale });
      const limit = (RES_RATIO * BAND_TOP_HZ) / timeScale;
      const kern = kernelResonances(c);
      const below = [...kern].filter(([, f]) => f < limit).map(([id]) => id);
      expect(below.length).toBeGreaterThan(0); // the finding: 95.0 Hz at 2.25 (limit 100), 88.3 Hz at 2.3 (97.8)
      const failing = new Set(c.checks.filter((k) => k.id === "stick-resonance" && !k.ok).map((k) => k.partId));
      for (const id of below) expect(failing.has(id), id).toBe(true);
      // and no stick-resonance check passes with a value above any kernel beam resonance of that stick
      for (const k of c.checks.filter((x) => x.id === "stick-resonance")) expect(k.value).toBeLessThanOrEqual(kern.get(k.partId!)!);
    });
  }

  it("idealised (lumped) machine keeps the closed form", () => {
    const c = api.compile(d, { ...defaultParams(), idealised: true });
    for (const k of c.checks.filter((x) => x.id === "stick-resonance")) {
      expect(k.value).toBe(c.parts.find((x) => x.id === k.partId)!.props.firstResonanceHz);
    }
  });
});
