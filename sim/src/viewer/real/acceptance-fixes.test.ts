// Regression tests for the findings of the end-to-end acceptance (docs/ACCEPTANCE.md), on the real backend:
// (1) an unbuildable design must be marked as such in the spectra and machine stages, not look normal;
// (2) Fit back on a rig measurement must not chase the estimation noise into the knob bounds;
// (3) the build sheet for download carries the unit in every column name that has one.
import { describe, expect, it } from "vitest";
import type { DesignParams } from "../../contracts";
import { PLAIN_COLUMNS, SHOP_UNITS, buildSheetShopCsv, shopSheet } from "../panels/build/csv";
import { applyGainPreset } from "../state/tableOps";
import { Engine } from "../worker/engine";
import type { FitView, FromWorker, LabInput, StagePayloads } from "../worker/protocol";
import { realBackend } from "./backend";

async function live(design: (d: DesignParams) => DesignParams): Promise<{ spectra: StagePayloads["spectra"]; machine: StagePayloads["machine"]; physical: StagePayloads["physical"]; msgs: FromWorker[] }> {
  const b = await realBackend();
  const msgs: FromWorker[] = [];
  const eng = new Engine(b, (m) => msgs.push(m));
  eng.handle({ t: "live", id: 1, input: { rev: 1, table: b.target.defaultTable(), design: design(b.machine.defaultParams()), driveLevel: 1, anim: { source: "harmonic", freqHz: 10, driveRegion: 0, modeIndex: 0 } } });
  await eng.idle();
  const stage = <S extends keyof StagePayloads>(s: S): StagePayloads[S] => {
    const m = msgs.find((x) => x.t === "stage" && x.stage === s);
    if (!m || m.t !== "stage") throw new Error(`no ${s} stage`);
    return m.payload as StagePayloads[S];
  };
  return { spectra: stage("spectra"), machine: stage("machine"), physical: stage("physical"), msgs };
}

describe("finding: an unbuildable design looked normal", () => {
  it("default design: buildable in both stages", async () => {
    const r = await live((d) => d);
    expect(r.spectra.block).toEqual({ zero: false, reasons: [] });
    expect(r.machine.block).toEqual({ zero: false, reasons: [] });
  });

  it("stick thickness 1.2 mm: the machine is the zero stand-in and the reason is the negative suspension", async () => {
    const r = await live((d) => ({ ...d, stick: { ...d.stick, diameter: 1.2e-3 } }));
    // the acceptance run saw exactly 100 % error: the machine's transfer is all zero (its CSD keeps channel noise)
    expect(r.spectra.error.transfer).toBe(1);
    expect(r.spectra.block.zero).toBe(true);
    expect(r.spectra.block.reasons[0]?.id).toBe("negative-stiffness");
    expect(r.spectra.block.reasons.some((x) => x.id === "assembly")).toBe(true);
    expect(r.machine.block.zero).toBe(true);
    expect(r.machine.block.reasons.map((x) => x.id)).toEqual(r.spectra.block.reasons.map((x) => x.id));
    expect(r.msgs.filter((m) => m.t === "error")).toEqual([]);
  });

  it("stick thickness 1.5 mm: the machine is built (not zero) but the negative-stiffness check still blocks it", async () => {
    const r = await live((d) => ({ ...d, stick: { ...d.stick, diameter: 1.5e-3 } }));
    expect(r.spectra.block.zero).toBe(false);
    expect(r.spectra.block.reasons).toEqual([]); // the spectra stage does not compute the slow checks
    expect(r.machine.block.zero).toBe(false);
    expect(r.machine.block.reasons.length).toBeGreaterThan(0);
    expect(r.machine.block.reasons[0].id).toBe("negative-stiffness");
  });
});

describe("finding: Fit back on the rig measurement drove knobs to their bounds", () => {
  it("planted table, rig data (120 s Welch, seed 1), exact machine in the loop: no knob at a bound", async () => {
    const b = await realBackend();
    const msgs: FromWorker[] = [];
    const eng = new Engine(b, (m) => msgs.push(m));
    const input: LabInput = { table: applyGainPreset(b.target.defaultTable(), "planted"), design: b.machine.defaultParams(), rig: { ...b.experiment.defaultRig(), duration: 120, estimator: "welch", seed: 1 } };
    eng.handle({ t: "fit", id: 7, input, spec: { plant: "machine", data: "rig" } });
    await eng.idle();
    expect(msgs.filter((m) => m.t === "error")).toEqual([]);
    const res = msgs.find((m) => m.t === "result");
    if (!res || res.t !== "result" || res.result.kind !== "fit") throw new Error("no fit result");
    const v: FitView = res.result.payload;
    // before the fix: noise 0.003, A1[4<-1] and A4[2<-4] at -2, largest error 2.00, "converged"
    expect(v.noise).not.toBe(0.003);
    expect(typeof v.noise === "number" && v.noise > 0.05).toBe(true);
    expect(v.atBound).toEqual([]);
    const lo = Math.min(...v.recovered);
    const hi = Math.max(...v.recovered);
    expect(lo).toBeGreaterThan(-1);
    expect(hi).toBeLessThan(1);
    // measured on 2026-12-17: 0.326 log units (the 120 s noise record cannot resolve the planted 0.338)
    expect(v.maxAbsError).toBeLessThan(0.5);
  });

  it("an explicit noise level still wins, and the fit then reports the knobs it left at a bound", async () => {
    const b = await realBackend();
    const msgs: FromWorker[] = [];
    const eng = new Engine(b, (m) => msgs.push(m));
    const input: LabInput = { table: applyGainPreset(b.target.defaultTable(), "planted"), design: b.machine.defaultParams(), rig: { ...b.experiment.defaultRig(), duration: 120, estimator: "welch", seed: 1 } };
    eng.handle({ t: "fit", id: 8, input, spec: { plant: "machine", data: "rig", options: { noise: 0.003 } } });
    await eng.idle();
    const res = msgs.find((m) => m.t === "result");
    if (!res || res.t !== "result" || res.result.kind !== "fit") throw new Error("no fit result");
    const v = res.result.payload;
    expect(v.noise).toBe(0.003);
    // the acceptance run's failure, now visible in the result: the bound stopped these knobs
    expect(v.atBound.length).toBeGreaterThan(0);
    for (const id of v.atBound) {
      const i = v.ids.indexOf(id);
      expect(Math.abs(Math.abs(v.recovered[i]) - 2)).toBeLessThan(1e-6);
    }
  });
});

describe("finding: build-sheet columns were raw SI keys without units", () => {
  it("every numeric prop of the real default sheet has a shop unit or is a plain ratio", async () => {
    const b = await realBackend();
    const c = b.machine.compile(b.target.requiredDynamics(b.target.defaultTable()), b.machine.defaultParams());
    for (const r of c.buildSheet.rows) {
      for (const k of Object.keys(r.props)) expect(k in SHOP_UNITS || PLAIN_COLUMNS.includes(k), `${r.partId}.${k}`).toBe(true);
    }
    const shop = shopSheet(c.buildSheet);
    for (const r of shop.rows) {
      for (const k of Object.keys(r.props)) {
        const unitless = PLAIN_COLUMNS.includes(k);
        expect(unitless || /_(mm|g|ms|deg|Hz|N|N_per_m|Ns_per_m|pct|V_per_m)$/.test(k), `${r.partId}.${k} names its unit`).toBe(true);
      }
    }
    const header = buildSheetShopCsv(c.buildSheet).split("\r\n")[0];
    expect(header.startsWith("part_id,kind,description,quantity,")).toBe(true);
    for (const raw of ["diameter", "length", "mass", "bodyMass", "stiffness"]) expect(header.split(",")).not.toContain(raw);
    for (const named of ["diameter_mm", "length_mm", "mass_g", "bodyMass_g", "stiffness_N_per_m"]) expect(header.split(",")).toContain(named);
    // values converted, not only renamed: a stick diameter in mm equals 1000 x the SI value
    const row = c.buildSheet.rows.find((r) => typeof r.props.diameter === "number");
    if (!row) throw new Error("no stick row");
    const shopRow = shop.rows.find((r) => r.partId === row.partId);
    expect(shopRow?.props.diameter_mm).toBeCloseTo((row.props.diameter as number) * 1000, 9);
    expect(shopRow?.props.class).toMatch(/^(suspension|intrinsic|extrinsic)$/);
  });
});
