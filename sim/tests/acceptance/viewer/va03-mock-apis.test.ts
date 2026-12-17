// VA3: the mock TargetApi, MachineApi and ExperimentApi have the right shapes.
// docs/plans/viewer.md 4.9, 4.12 and 6.1, as amended by addendum G2 and G3
// (mock knob order class, source, target; hub into region N; H1 for any N).
import { describe, expect, it } from "vitest";
import type { Contraption, DcmTable, DesignParams, PartKind } from "../../../src/contracts";
import { applyGainPreset, parseKnobId, validateTable } from "../../../src/viewer/state/tableOps";
import type { Backend } from "../../../src/viewer/worker/backend";
import { FREQS, diagonalReal, fingerprint, hermitianDefect, mock } from "./util";

type Preset = "H1" | "chain" | "hub" | "full";
const PRESETS: readonly Preset[] = ["H1", "chain", "hub", "full"];

/** Forward mask [target][source] of each preset (target plan section D7 and addendum G3). */
function expectedForward(preset: Preset, n: number): boolean[][] {
  const f = Array.from({ length: n }, () => Array.from({ length: n }, () => false));
  if (preset === "H1") {
    for (let s = 0; s <= n - 3; s++) f[n - 1][s] = true; // s -> N for s = 1..N-2 (1-based)
    f[n - 2][n - 1] = true; // N -> N-1
  } else if (preset === "chain") {
    for (let i = 0; i < n - 1; i++) f[i + 1][i] = true;
  } else if (preset === "hub") {
    for (let i = 0; i < n - 1; i++) f[n - 1][i] = true;
  } else {
    for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) f[t][s] = t !== s;
  }
  return f;
}

function transpose(m: boolean[][]): boolean[][] {
  return m.map((row, i) => row.map((_v, j) => m[j][i]));
}

/** Knob ids in the order of addendum G3: class, then source ascending, then target ascending. */
function expectedKnobIds(t: DcmTable): string[] {
  const n = t.regions.length;
  const ids: string[] = [];
  for (let c = 0; c < 4; c++) {
    const mask = c < 2 ? t.mask.forward : t.mask.backward;
    for (let s = 0; s < n; s++) for (let tt = 0; tt < n; tt++) if (tt !== s && mask[tt][s]) ids.push(`A${c + 1}[${tt + 1}<-${s + 1}]`);
  }
  return ids;
}

function isMatrix(x: unknown, rows: number, cols: number): boolean {
  return Array.isArray(x) && x.length === rows && x.every((r) => Array.isArray(r) && r.length === cols);
}

function allFinite(x: unknown): boolean {
  if (typeof x === "number") return Number.isFinite(x);
  if (Array.isArray(x)) return x.every(allFinite);
  return true;
}

/** Dimension rules of section 4.12. */
function checkDims(t: DcmTable): void {
  const n = t.regions.length;
  const M = t.L.length;
  expect(n).toBeGreaterThanOrEqual(2);
  expect(n).toBeLessThanOrEqual(8);
  expect(isMatrix(t.mask.forward, n, n), "mask.forward n x n").toBe(true);
  expect(isMatrix(t.mask.backward, n, n), "mask.backward n x n").toBe(true);
  expect(t.A.length).toBe(4);
  for (let k = 0; k < 4; k++) expect(isMatrix(t.A[k], n, n), `A[${k}] n x n`).toBe(true);
  expect(isMatrix(t.D, n, n), "D n x n").toBe(true);
  expect(isMatrix(t.G, n, 4), "G n x 4").toBe(true);
  expect(t.T.length).toBe(4);
  expect(isMatrix(t.a, n, 2), "a n x 2").toBe(true);
  expect(t.b.length).toBe(2);
  expect(M).toBeGreaterThanOrEqual(1);
  expect(isMatrix(t.L, M, n), "L M x n").toBe(true);
  expect(isMatrix(t.c, M, 2), "c M x 2").toBe(true);
  expect(isMatrix(t.J, n, 8), "J n x 8").toBe(true);
  expect(["none", "lag", "pure", "spm"]).toContain(t.delayModel);
  for (const x of [t.A, t.G, t.T, [t.S], t.D, t.a, t.b, t.c, t.J, t.L]) expect(allFinite(x), "every number finite").toBe(true);
}

function countKinds(c: Contraption): Record<PartKind, number> {
  const out: Record<PartKind, number> = { frame: 0, mass: 0, stick: 0, damper: 0, follower: 0, sensor: 0, driver: 0, lever: 0 };
  for (const p of c.parts) out[p.kind]++;
  return out;
}

function compileDefault(b: Backend, patch: Partial<DesignParams> = {}, table?: DcmTable): Contraption {
  const t = table ?? b.target.defaultTable();
  return b.machine.compile(b.target.requiredDynamics(t), { ...b.machine.defaultParams(), ...patch });
}

describe("VA3 mock target", () => {
  const b = mock();

  it("defaultTable for 2 to 8 regions and every preset has the dimensions of 4.12, the G3 masks, and validates", () => {
    for (let n = 2; n <= 8; n++) {
      for (const preset of PRESETS) {
        const t = b.target.defaultTable({ regions: n, preset });
        expect(t.regions.length, `${preset} ${n}`).toBe(n);
        checkDims(t);
        expect(t.mask.forward, `${preset} ${n} forward mask`).toEqual(expectedForward(preset, n));
        expect(t.mask.backward, `${preset} ${n} backward = transpose of forward`).toEqual(transpose(expectedForward(preset, n)));
        expect(t.delayModel).toBe("lag");
        const v = validateTable(t);
        expect(v.ok, `${preset} ${n}: ${v.ok ? "" : v.errors.join("; ")}`).toBe(true);
        const knobs = b.target.knobsOf(t);
        expect(knobs.map((k) => k.id), `${preset} ${n} knob order (G3)`).toEqual(expectedKnobIds(t));
        if (preset !== "full") expect(knobs.length).toBe(4 * (n - 1));
      }
    }
  });

  it("H1 at 4 regions is the paper's pattern and has 12 knobs, A2[3<-4] at index 5", () => {
    const t = b.target.defaultTable({ regions: 4, preset: "H1" });
    const knobs = b.target.knobsOf(t);
    expect(knobs.length).toBe(12);
    for (const k of knobs) {
      expect(k.id).toMatch(/^A[1-4]\[\d+<-\d+\]$/);
      expect(k.priorMean).toBe(0);
      expect(k.priorVar).toBe(1 / 16);
      expect(k.min).toBe(-2);
      expect(k.max).toBe(2);
    }
    expect(knobs[5].id).toBe("A2[3<-4]");
    expect(parseKnobId("A2[3<-4]")).toEqual({ cls: 1, target: 2, source: 3 });
  });

  it("referencePlant(t).getKnobs() equals the table entries addressed by parseKnobId", () => {
    for (const [n, preset] of [[4, "H1"], [5, "hub"], [3, "full"]] as const) {
      const t = applyGainPreset(b.target.defaultTable({ regions: n, preset }), "random", 11);
      const knobs = b.target.knobsOf(t);
      const kv = b.target.referencePlant(t).getKnobs();
      expect(kv.length).toBe(knobs.length);
      knobs.forEach((k, i) => {
        const cell = parseKnobId(k.id);
        expect(cell, k.id).not.toBeNull();
        if (!cell) return;
        expect(kv[i], k.id).toBe(t.A[cell.cls][cell.target][cell.source]);
      });
      expect(kv.some((v) => v !== 0), "random table has non-zero gains").toBe(true);
    }
  });

  it("CSD is [42, M, M], Hermitian, with a real positive diagonal; transfer is [42, M, n]", async () => {
    for (const [n, preset] of [[4, "H1"], [3, "chain"], [6, "full"]] as const) {
      for (const delayModel of ["lag", "none", "pure", "spm"] as const) {
        const t = b.target.defaultTable({ regions: n, preset, delayModel });
        const p = b.target.referencePlant(t);
        const M = t.L.length;
        expect(p.outputs).toBe(M);
        const s = await p.csd(FREQS);
        expect(Array.from(s.freqs)).toEqual(Array.from(FREQS));
        expect([...s.data.shape]).toEqual([42, M, M]);
        expect(hermitianDefect(s.data), `${preset} ${n} ${delayModel}`).toBeLessThanOrEqual(1e-12);
        for (let f = 0; f < 42; f++) {
          for (let i = 0; i < M; i++) {
            const d = diagonalReal(s.data, f, i);
            expect(d.re).toBeGreaterThan(0);
            expect(Math.abs(d.im)).toBeLessThanOrEqual(1e-12 * d.re);
          }
        }
        expect(p.transfer, "mock reference has transfer").toBeDefined();
        const T = p.transfer?.(FREQS);
        expect(T && [...T.shape]).toEqual([42, M, n]);
      }
    }
  });

  it("requiredDynamics throws for spm and gives 4n populations, n drives, n read-outs", () => {
    expect(() => b.target.requiredDynamics(b.target.defaultTable({ delayModel: "spm" }))).toThrow();
    for (let n = 2; n <= 8; n++) {
      const d = b.target.requiredDynamics(b.target.defaultTable({ regions: n, preset: "chain" }));
      expect(d.populations.length).toBe(4 * n);
      expect(d.drives.length).toBe(n);
      expect(d.readout.length).toBe(n);
    }
  });
});

describe("VA3 mock machine", () => {
  const b = mock();

  it("compile (full, defaults, H1): 16 masses, 68 sticks, 36 followers; geometry consistent; totals match; checks pass", () => {
    const c = compileDefault(b);
    const k = countKinds(c);
    expect(k.mass).toBe(16);
    expect(k.stick).toBe(68);
    expect(k.follower).toBe(36);
    const N = c.nodes.length;
    for (const node of c.nodes) {
      expect(node.length).toBe(3);
      for (const x of node) expect(Number.isFinite(x)).toBe(true);
    }
    for (const p of c.parts) {
      for (const i of p.nodes) {
        expect(Number.isInteger(i) && i >= 0 && i < N, `${p.id} node ${i} < ${N}`).toBe(true);
      }
      const ic = p.props.interiorCount ?? 0;
      if (ic > 0) {
        const s = p.props.interiorStart;
        expect(Number.isInteger(s) && s >= 0 && s + ic - 1 < N, `${p.id} interior nodes inside the node list`).toBe(true);
      }
    }
    expect(c.buildSheet.totals).toEqual({
      masses: k.mass,
      sticks: k.stick,
      dampers: k.damper,
      followers: k.follower,
      sensors: k.sensor,
      drivers: k.driver,
    });
    const failed = c.checks.filter((x) => !x.ok).map((x) => `${x.id} ${x.value} ${x.limit}`);
    expect(failed, "all checks ok at defaults").toEqual([]);
  });

  it("compile (reduced): 4 masses", () => {
    const c = compileDefault(b, { variant: "reduced" });
    expect(countKinds(c).mass).toBe(4);
  });

  it("harmonic, modes, physical and simulate have the right shapes", () => {
    const t = b.target.defaultTable();
    const c = compileDefault(b);
    const N = c.nodes.length;
    const kv = b.target.referencePlant(t).getKnobs();
    const h = b.machine.harmonic(c, 10, 0, kv);
    expect([...h.shape]).toEqual([N, 3]);
    expect(h.re.length).toBe(3 * N);
    expect(h.im.length).toBe(3 * N);

    const modes = b.machine.modes(c, kv);
    expect(modes.some((m) => m.kind === "population")).toBe(true);
    expect(modes.some((m) => m.kind === "parasitic")).toBe(true);
    for (let i = 1; i < modes.length; i++) expect(modes[i].freqHz).toBeGreaterThanOrEqual(modes[i - 1].freqHz);
    for (const m of modes) expect([...m.shape.shape]).toEqual([N, 3]);

    const loads = b.machine.physical(c, { driveLevel: 1, knobs: kv });
    const loaded = new Set<PartKind>(["mass", "stick", "damper", "follower", "driver"]);
    const want = c.parts.filter((p) => loaded.has(p.kind)).map((p) => p.id).sort();
    expect(loads.map((l) => l.partId).sort()).toEqual(want);

    const steps = 100;
    const n = t.regions.length;
    const drive = Array.from({ length: n }, (_v, r) => {
      const a = new Float64Array(steps);
      if (r === 0) a[1] = 250;
      return a;
    });
    const tr = b.machine.simulate(c, { dt: 1 / 250, steps, drive, knobs: kv, recordNodes: true });
    expect(tr.steps).toBe(steps);
    expect(tr.readout.length).toBe(n);
    for (const r of tr.readout) expect(r.length).toBe(steps);
    expect(tr.nodeDisp?.length).toBe(steps * N * 3);
  });

  it("same inputs give identical outputs twice (same backend and a fresh one)", async () => {
    const run = async (be: Backend) => {
      const t = applyGainPreset(be.target.defaultTable(), "random", 3);
      const ref = be.target.referencePlant(t);
      const kv = ref.getKnobs();
      const c = be.machine.compile(be.target.requiredDynamics(t), be.machine.defaultParams());
      const p = be.machine.plant(c);
      p.setKnobs(kv);
      const steps = 50;
      const drive = t.regions.map((_r, i) => Float64Array.from({ length: steps }, (_v, k) => (i === 1 ? Math.sin(k / 3) : 0)));
      return fingerprint({
        table: t,
        refCsd: await ref.csd(FREQS),
        refT: ref.transfer?.(FREQS),
        nodes: c.nodes,
        parts: c.parts,
        checks: c.checks,
        sheet: c.buildSheet,
        knobs: c.knobs,
        mT: p.transfer?.(FREQS),
        mS: await p.csd(FREQS),
        modes: be.machine.modes(c, kv),
        harmonic: be.machine.harmonic(c, 12, 1, kv),
        physical: be.machine.physical(c, { driveLevel: 1, knobs: kv }),
        sim: be.machine.simulate(c, { dt: 0.004, steps, drive, knobs: kv }).readout,
      });
    };
    const first = await run(b);
    expect(await run(b)).toBe(first);
    expect(await run(mock())).toBe(first);
  });
});
