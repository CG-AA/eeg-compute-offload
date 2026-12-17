// Mock TargetApi (docs/plans/viewer.md 4.9, addendum G3).
import type { Csd, DcmTable, DelayModel, KnobSpec, Link, Plant, Population, RequiredDynamics, SpmFit, TargetApi } from "../../contracts";
import type { MockContext } from "./context";
import { KnobBox, remember } from "./context";
import type { ToySpec } from "./toy";
import { CLASS_COEF, CLASS_KINDS, CLASS_RATE0, D_EXT, D_INT, F0, KINDS, TAU, ZETA, csdFromTransfer, toySpectra, toyTransfer } from "./toy";

type Preset = "H1" | "chain" | "hub" | "full";
const H1_NAMES = ["Occipital", "Auditory", "Medial temporal", "Precuneus"];

function zeros(r: number, c: number): number[][] {
  return Array.from({ length: r }, () => new Array<number>(c).fill(0));
}

export function forwardMask(preset: Preset, n: number): boolean[][] {
  const f = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  switch (preset) {
    case "H1":
      for (let s = 0; s <= n - 3; s++) f[n - 1][s] = true; // s -> N for s = 1..N-2
      f[n - 2][n - 1] = true; // N -> N-1
      break;
    case "chain":
      for (let i = 0; i < n - 1; i++) f[i + 1][i] = true;
      break;
    case "hub":
      for (let i = 0; i < n - 1; i++) f[n - 1][i] = true;
      break;
    case "full":
      for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) f[t][s] = t !== s;
      break;
    default:
      throw new RangeError(`Unknown mask preset "${String(preset)}".`);
  }
  return f;
}

/** Knob cells in the order of addendum G3: class, then source ascending, then target ascending. */
export function mockKnobCells(table: DcmTable): { cls: number; t: number; s: number }[] {
  const n = table.regions.length;
  const out: { cls: number; t: number; s: number }[] = [];
  for (let c = 0; c < 4; c++) {
    const mask = c < 2 ? table.mask.forward : table.mask.backward;
    for (let s = 0; s < n; s++) for (let t = 0; t < n; t++) if (t !== s && mask[t]?.[s]) out.push({ cls: c, t, s });
  }
  return out;
}

export function mockKnobsOf(table: DcmTable): KnobSpec[] {
  return mockKnobCells(table).map(({ cls, t, s }) => ({
    id: `A${cls + 1}[${t + 1}<-${s + 1}]`,
    label: `A{${cls + 1}} ${s + 1}->${t + 1}`,
    priorMean: 0,
    priorVar: 1 / 16,
    min: -2,
    max: 2,
  }));
}

/** Toy spec of the digital reference for a table under a delay model. */
export function referenceSpec(table: DcmTable, delayModel: DelayModel): ToySpec {
  const n = table.regions.length;
  const scale = Math.exp(-(table.T[1] ?? 0));
  return {
    n,
    L: table.L.map((r) => r.slice()),
    f: Array.from({ length: n }, (_v, r) => F0(r) * scale),
    z: new Array<number>(n).fill(ZETA),
    links: mockKnobCells(table).map(({ cls, t, s }, k) => ({ t, s, coef: CLASS_COEF[cls], knob: k, delay: D_EXT * Math.exp(table.D[t][s]) })),
    delayModel,
  };
}

export function createMockTarget(ctx: MockContext): TargetApi {
  return {
    defaultTable(opts) {
      const n = opts?.regions ?? 4;
      const preset: Preset = opts?.preset ?? "H1";
      const delayModel: DelayModel = opts?.delayModel ?? "lag";
      if (!Number.isInteger(n) || n < 2 || n > 8) throw new RangeError(`The mock supports 2 to 8 regions, not ${n}.`);
      const forward = forwardMask(preset, n);
      const backward = forward.map((row, i) => row.map((_v, j) => forward[j][i]));
      const L = zeros(n, n);
      for (let i = 0; i < n; i++) L[i][i] = 10;
      return {
        regions: preset === "H1" && n === 4 ? H1_NAMES.slice() : Array.from({ length: n }, (_v, i) => `R${i + 1}`),
        mask: { forward, backward },
        A: [zeros(n, n), zeros(n, n), zeros(n, n), zeros(n, n)],
        G: zeros(n, 4),
        T: [0, 0, 0, 0],
        S: 0,
        D: zeros(n, n),
        a: Array.from({ length: n }, () => [0, 0] as [number, number]),
        b: [0, 0],
        c: Array.from({ length: n }, () => [0, 0] as [number, number]),
        J: Array.from({ length: n }, () => [0, 0, 1, 0, 0, 0, 0, 0]),
        L,
        delayModel,
      };
    },

    knobsOf: mockKnobsOf,

    requiredDynamics(table): RequiredDynamics {
      if (table.delayModel === "spm") throw new RangeError("requiredDynamics is not defined for the delay model \"spm\".");
      const n = table.regions.length;
      const populations: Population[] = [];
      for (let r = 0; r < n; r++)
        KINDS.forEach((kind, k) => populations.push({ id: `r${r + 1}.${kind}`, region: r, kind, tau: TAU[kind] * Math.exp(table.T[k] ?? 0) }));
      const pop = (r: number, kind: string) => 4 * r + KINDS.indexOf(kind as never);
      const links: Link[] = [];
      for (let r = 0; r < n; r++) {
        for (const kind of KINDS) links.push({ target: pop(r, kind), source: pop(r, kind), rate0: -800, delay: 0, kind: "self" });
        const d = D_INT * Math.exp(table.D[r][r]);
        const intrinsic: [string, string, number][] = [
          ["ss", "ii", -1600],
          ["ss", "sp", -800],
          ["sp", "ss", 800],
          ["ii", "ss", 800],
          ["ii", "dp", 400],
          ["dp", "ii", -400],
        ];
        for (const [t, s, rate0] of intrinsic) links.push({ target: pop(r, t), source: pop(r, s), rate0, delay: d, kind: "intrinsic" });
      }
      const cells = mockKnobCells(table);
      cells.forEach(({ cls, t, s }, k) => {
        const [tk, sk] = CLASS_KINDS[cls];
        links.push({ target: pop(t, tk), source: pop(s, sk), rate0: CLASS_RATE0[cls], delay: D_EXT * Math.exp(table.D[t][s]), kind: "extrinsic", knob: k });
      });
      const sp = toySpectra(table.a, table.b, table.c);
      return {
        regions: table.regions.slice(),
        populations,
        links,
        drives: Array.from({ length: n }, (_v, r) => ({ region: r, target: pop(r, "ss"), gain: 512 })),
        readout: Array.from({ length: n }, (_v, r) => ({ region: r, population: pop(r, "sp"), weight: 1 })),
        leadfield: table.L.map((row) => row.slice()),
        knobs: mockKnobsOf(table),
        knobValues: cells.map(({ cls, t, s }) => table.A[cls][t][s]),
        delayModel: table.delayModel,
        spectra: { innovation: sp.innovation, noiseCommon: sp.noiseCommon, noiseSpecific: sp.noiseSpecific },
      };
    },

    referencePlant(table): Plant {
      const spec = referenceSpec(table, table.delayModel);
      const specs = mockKnobsOf(table);
      const box = new KnobBox(
        specs,
        mockKnobCells(table).map(({ cls, t, s }) => table.A[cls][t][s]),
      );
      const sp = toySpectra(table.a, table.b, table.c);
      return {
        name: `mock reference (${table.delayModel})`,
        knobs: specs,
        outputs: table.L.length,
        getKnobs: () => box.get(),
        setKnobs: (v) => box.set(v),
        transfer: (freqs) => toyTransfer(spec, box.peek(), freqs),
        csd: async (freqs): Promise<Csd> => {
          const T = toyTransfer(spec, box.peek(), freqs);
          return remember(ctx, { freqs: Float64Array.from(freqs), data: csdFromTransfer(T, freqs, sp) }, box.peek());
        },
      };
    },

    loadSpmMat(): SpmFit {
      throw new Error("The mock backend cannot read SPM .mat files.");
    },
  };
}
