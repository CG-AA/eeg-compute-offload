// VA4 (criterion V1): the mock machine against the mock reference, and every design control moves the mock.
// docs/plans/viewer.md 4.9 and 6.1.
import { describe, expect, it } from "vitest";
import type { DcmTable, DesignParams } from "../../../src/contracts";
import { machineDelayModel } from "../../../src/viewer/state/tableOps";
import { FREQS, fingerprint, mock, relErr } from "./util";

const b = mock();
const base = b.machine.defaultParams();

function machineTable(t: DcmTable): DcmTable {
  return { ...t, delayModel: machineDelayModel(t.delayModel) };
}

/** Transfer error of the mock machine (at the reference's knob vector) against the mock reference. */
function transferError(t: DcmTable, design: DesignParams): number {
  const ref = b.target.referencePlant(t);
  const kv = ref.getKnobs();
  const c = b.machine.compile(b.target.requiredDynamics(machineTable(t)), design);
  const p = b.machine.plant(c);
  p.setKnobs(kv);
  const mT = p.transfer?.(FREQS);
  const rT = ref.transfer?.(FREQS);
  if (!mT || !rT) throw new Error("mock plants must have transfer()");
  return relErr(mT, rT);
}

/** Everything a design control may change: transfer, physical loads, checks, parts, nodes. */
function observe(t: DcmTable, design: DesignParams): string {
  const ref = b.target.referencePlant(t);
  const kv = ref.getKnobs();
  const c = b.machine.compile(b.target.requiredDynamics(machineTable(t)), design);
  const p = b.machine.plant(c);
  p.setKnobs(kv);
  return fingerprint({
    transfer: p.transfer?.(FREQS),
    loads: b.machine.physical(c, { driveLevel: 1, knobs: kv }),
    checks: c.checks,
    parts: c.parts,
    nodes: c.nodes,
  });
}

function design(patch: (d: DesignParams) => void): DesignParams {
  const d = structuredClone(base);
  patch(d);
  return d;
}

describe("VA4 mock machine against mock reference (V1)", () => {
  const lag = b.target.defaultTable({ delayModel: "lag" });
  const none = b.target.defaultTable({ delayModel: "none" });

  it("idealised with isolation 1 equals the reference to 1e-12 for lag and none", () => {
    const d = design((x) => {
      x.idealised = true;
      x.isolation = 1;
    });
    expect(transferError(lag, d)).toBeLessThanOrEqual(1e-12);
    expect(transferError(none, d)).toBeLessThanOrEqual(1e-12);
  });

  it("defaults: error between 1e-4 and 0.02", () => {
    const e = transferError(lag, base);
    expect(e).toBeGreaterThanOrEqual(1e-4);
    expect(e).toBeLessThanOrEqual(0.02);
  });

  it("isolation sweep (idealised): 0.9 > 0.03, 0 > 0.5, strictly rising along 1, 0.99, 0.9, 0.5, 0", () => {
    const errs = [1, 0.99, 0.9, 0.5, 0].map((q) =>
      transferError(
        lag,
        design((x) => {
          x.idealised = true;
          x.isolation = q;
        }),
      ),
    );
    expect(errs[2]).toBeGreaterThan(0.03);
    expect(errs[4]).toBeGreaterThan(0.5);
    for (let i = 1; i < errs.length; i++) expect(errs[i], `error at step ${i}: ${errs.join(", ")}`).toBeGreaterThan(errs[i - 1]);
  });

  it("every design control changes the transfer, the loads, the checks, or the parts or nodes", () => {
    const other = Object.keys(b.machine.materials).find((m) => m !== base.stick.material);
    expect(other, "the mock offers at least two materials").toBeDefined();
    expect(base.followerBandwidthHz).toBe(2000);
    expect(base.tolerance.diameterPct).toBe(0);
    expect(base.tolerance.massPct).toBe(0);
    expect(base.tolerance.damperPct).toBe(0);
    const cases: [string, DesignParams, DesignParams][] = [
      ["variant", base, design((x) => (x.variant = x.variant === "full" ? "reduced" : "full"))],
      ["idealised", base, design((x) => (x.idealised = !x.idealised))],
      ["isolation", base, design((x) => (x.isolation = 0.5))],
      ["mass", base, design((x) => (x.mass *= 2))],
      ["timeScale", base, design((x) => (x.timeScale = 4))],
      ["metresPerVolt", base, design((x) => (x.metresPerVolt *= 2))],
      ["gravity", base, design((x) => (x.gravity = !x.gravity))],
      ["stick diameter", base, design((x) => (x.stick.diameter *= 1.5))],
      ["scale suspension", base, design((x) => (x.stickDiameterScale.suspension *= 1.5))],
      ["scale intrinsic", base, design((x) => (x.stickDiameterScale.intrinsic *= 1.5))],
      ["scale extrinsic", base, design((x) => (x.stickDiameterScale.extrinsic *= 1.5))],
      ["stick length", base, design((x) => (x.stick.length *= 1.2))],
      ["material", base, design((x) => (x.stick.material = other ?? x.stick.material))],
      ["followerBandwidthHz 2000 -> 200", base, design((x) => (x.followerBandwidthHz = 200))],
      ["diameterPct 0 -> 1", base, design((x) => (x.tolerance.diameterPct = 1))],
      ["massPct 0 -> 1", base, design((x) => (x.tolerance.massPct = 1))],
      ["damperPct 0 -> 1", base, design((x) => (x.tolerance.damperPct = 1))],
      [
        "tolerance seed (diameterPct 1)",
        design((x) => (x.tolerance.diameterPct = 1)),
        design((x) => {
          x.tolerance.diameterPct = 1;
          x.tolerance.seed += 1;
        }),
      ],
    ];
    for (const [name, before, after] of cases) {
      expect(observe(lag, after), `${name} must change something`).not.toBe(observe(lag, before));
    }
  });

  it("stick-scale-intrinsic = 1 makes a negative-stiffness check fail", () => {
    const c = b.machine.compile(
      b.target.requiredDynamics(lag),
      design((x) => (x.stickDiameterScale.intrinsic = 1)),
    );
    expect(c.checks.some((x) => x.id === "negative-stiffness" && !x.ok)).toBe(true);
  });
});
