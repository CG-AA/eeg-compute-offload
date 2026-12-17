// The real backend loads in Node with no DOM, and the viewer's assumptions Q1 to Q6 about the real categories
// hold (docs/plans/viewer.md 7.1). The worker run in the built app is checked by e2e/lab.
import { describe, expect, it } from "vitest";
import { PAPER_FREQS_HZ } from "../../contracts";
import { applyGainPreset, parseKnobId } from "../state/tableOps";
import { Engine } from "../worker/engine";
import type { FromWorker } from "../worker/protocol";
import { realBackend } from "./backend";
import { SERIES_HINTS } from "./hints";

const FREQS = Float64Array.from(PAPER_FREQS_HZ);

describe("real backend", () => {
  it("is the real kind and offers at least two materials", async () => {
    const b = await realBackend();
    expect(b.kind).toBe("real");
    expect(Object.keys(b.machine.materials).length).toBeGreaterThanOrEqual(2);
    expect(b.experiment.scenarios.some((s) => s.cost === "instant")).toBe(true);
  });

  it("Q1, Q6: the reference reports the table's gains; rate0 does not contain them; knob orders agree", async () => {
    const b = await realBackend();
    const t = applyGainPreset(b.target.defaultTable(), "planted");
    const ref = b.target.referencePlant(t);
    const kv = ref.getKnobs();
    ref.knobs.forEach((k, i) => {
      const c = parseKnobId(k.id);
      expect(c, k.id).not.toBeNull();
      if (c) expect(kv[i]).toBe(t.A[c.cls][c.target][c.source]);
    });
    const d0 = b.target.requiredDynamics(b.target.defaultTable());
    const d1 = b.target.requiredDynamics(t);
    expect(JSON.stringify(d1.links)).toBe(JSON.stringify(d0.links));
    const c = b.machine.compile(d1, b.machine.defaultParams());
    const p = b.machine.plant(c);
    expect(p.knobs.map((k) => k.id)).toEqual(ref.knobs.map((k) => k.id));
    expect(Array.from(p.getKnobs())).toEqual(p.knobs.map((k) => k.priorMean));
  });

  it("Q3, Q4: node indices are in range, loads name parts, standard property names are present", async () => {
    const b = await realBackend();
    const t = b.target.defaultTable();
    const c = b.machine.compile(b.target.requiredDynamics(t), b.machine.defaultParams());
    const N = c.nodes.length;
    for (const part of c.parts) {
      for (const n of part.nodes) expect(n).toBeLessThan(N);
      const s = part.props.interiorStart;
      const k = part.props.interiorCount;
      if (k) expect(s + k - 1).toBeLessThan(N);
      if (part.kind === "stick") for (const key of ["diameter", "length", "stiffness"]) expect(typeof part.props[key], `${part.id}.${key}`).toBe("number");
      if (part.kind === "mass") expect(typeof part.props.mass).toBe("number");
      if (part.kind === "damper") expect(typeof part.props.damping).toBe("number");
      if (part.kind === "follower") expect(typeof part.props.gain).toBe("number");
    }
    expect(b.machine.harmonic(c, 10, 0).shape).toEqual([N, 3]);
    const ids = new Set(c.parts.map((x) => x.id));
    for (const l of b.machine.physical(c, { driveLevel: 1 })) expect(ids.has(l.partId), l.partId).toBe(true);
  });

  it("runs the live pipeline: every stage, machine within 1 % of the reference, gap present", async () => {
    const b = await realBackend();
    const msgs: FromWorker[] = [];
    const eng = new Engine(b, (m) => msgs.push(m));
    const d = b.machine.defaultParams();
    eng.handle({ t: "live", id: 1, input: { rev: 1, table: b.target.defaultTable(), design: d, driveLevel: 1, anim: { source: "harmonic", freqHz: 10, driveRegion: 0, modeIndex: 0 } } });
    await eng.idle();
    expect(msgs.filter((m) => m.t === "error")).toEqual([]);
    expect(msgs.filter((m) => m.t === "warning")).toEqual([]);
    const stages = msgs.flatMap((m) => (m.t === "stage" ? [m.stage] : []));
    expect(stages).toEqual(["spectra", "machine", "anim", "physical", "modes", "gap"]);
    const sp = msgs.find((m) => m.t === "stage" && m.stage === "spectra");
    if (!sp || sp.t !== "stage" || sp.stage !== "spectra") throw new Error("no spectra");
    expect(sp.payload.freqs).toEqual(FREQS);
    expect(sp.payload.error.transfer).not.toBeNull();
    expect(sp.payload.error.transfer as number).toBeLessThan(0.01);
    const gap = msgs.find((m) => m.t === "stage" && m.stage === "gap");
    if (!gap || gap.t !== "stage" || gap.stage !== "gap") throw new Error("no gap");
    expect(gap.payload.vsSpmTransfer as number).toBeGreaterThan(0);
    expect(gap.payload.vsSpmTransfer as number).toBeLessThan(1.5);
  });
});

describe("series hints", () => {
  it("every hint carries the plan's required fields and the gains hints pair truth with recovered", () => {
    for (const h of SERIES_HINTS) {
      expect(h.group.length).toBeGreaterThan(0);
      expect(h.xLabel.length).toBeGreaterThan(0);
      expect(h.yLabel.length).toBeGreaterThan(0);
    }
    const gains = SERIES_HINTS.filter((h) => h.plot === "gains");
    for (const g of new Set(gains.map((h) => h.group))) {
      expect(gains.some((h) => h.group === g && h.role === "truth"), g).toBe(true);
      expect(gains.some((h) => h.group === g && h.role === "recovered"), g).toBe(true);
    }
  });
});
