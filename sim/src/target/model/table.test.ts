// Tables, presets, knobs, lead field.
import { describe, expect, it } from "vitest";
import type { DcmTable } from "../../contracts";
import { knobEntries, knobIndex, knobValues, knobsOf, perturbKnobs, withKnobs } from "./knobs";
import { maskPreset } from "./presets";
import { cloneTable, defaultTable, parseTable, syntheticLeadfield, validateTable, withDelayModel, withLeadfield } from "./table";

type Mutable = Record<string, unknown>;

function badCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    const err = e as { name?: string; code?: string };
    return err.name === "TargetError" ? err.code : `other:${String(err.name)}`;
  }
  return undefined;
}

describe("validateTable", () => {
  it("accepts the default tables of every preset and size", () => {
    for (let n = 2; n <= 8; n++) for (const p of ["H1", "chain", "hub", "full"] as const) expect(() => validateTable(defaultTable({ regions: n, preset: p }))).not.toThrow();
  });

  const cases: [string, (t: Mutable) => void][] = [
    ["not an object", () => undefined],
    ["regions empty", (t) => (t.regions = [])],
    ["region name not a string", (t) => ((t.regions as unknown[])[0] = 3)],
    ["mask missing", (t) => delete t.mask],
    ["forward mask wrong size", (t) => ((t.mask as Mutable).forward = [[false]])],
    ["backward mask not boolean", (t) => (((t.mask as Mutable).backward as unknown[][])[0][1] = 1)],
    ["mask diagonal true", (t) => (((t.mask as Mutable).forward as boolean[][])[2][2] = true)],
    ["A has 3 classes", (t) => (t.A = (t.A as unknown[]).slice(0, 3))],
    ["A entry NaN", (t) => ((t.A as number[][][])[1][0][0] = Number.NaN)],
    ["A row short", (t) => ((t.A as number[][][])[2][1] = [0, 0])],
    ["G wrong width", (t) => (t.G = (t.G as number[][]).map((r) => r.slice(0, 3)))],
    ["T length 3", (t) => (t.T = [0, 0, 0])],
    ["S not a number", (t) => (t.S = "0")],
    ["S infinite", (t) => (t.S = Infinity)],
    ["D wrong rows", (t) => (t.D = (t.D as number[][]).slice(1))],
    ["a wrong width", (t) => ((t.a as number[][])[0] = [0])],
    ["b length 1", (t) => (t.b = [0])],
    ["c rows differ from L", (t) => (t.c = (t.c as number[][]).slice(1))],
    ["c entry not finite", (t) => ((t.c as number[][])[0][1] = -Infinity)],
    ["J width 7", (t) => ((t.J as number[][])[3] = [0, 0, 1, 0, 0, 0, 0])],
    ["L empty", (t) => (t.L = [])],
    ["L wrong width", (t) => ((t.L as number[][])[0] = [1, 2, 3])],
    ["delay model unknown", (t) => (t.delayModel = "fast")],
  ];
  for (const [label, mutate] of cases) {
    it(`rejects: ${label}`, () => {
      const t = cloneTable(defaultTable()) as unknown as Mutable;
      if (label === "not an object") {
        expect(badCode(() => validateTable(null as unknown as DcmTable))).toBe("bad-table");
        expect(badCode(() => validateTable([] as unknown as DcmTable))).toBe("bad-table");
        return;
      }
      mutate(t);
      expect(badCode(() => validateTable(t as unknown as DcmTable))).toBe("bad-table");
    });
  }

  it("parseTable deep-copies and round-trips JSON", () => {
    const t = withLeadfield(defaultTable({ regions: 3, preset: "chain" }), syntheticLeadfield(5, 3));
    const back = parseTable(JSON.parse(JSON.stringify(t)));
    expect(back).toEqual(t);
    back.A[0][1][0] = 9;
    expect(t.A[0][1][0]).toBe(0);
  });
});

describe("knobs", () => {
  it("withKnobs(knobValues(t)) is the identity, and withKnobs does not touch its input", () => {
    for (const p of ["H1", "chain", "hub", "full"] as const) {
      const t = perturbKnobs(defaultTable({ regions: 5, preset: p }), { seed: 7 });
      expect(withKnobs(t, knobValues(t))).toEqual(t);
    }
    const t = defaultTable();
    const v = knobValues(t).map((_, i) => i / 10);
    const u = withKnobs(t, v);
    expect(Array.from(knobValues(u))).toEqual(Array.from(v));
    expect(Array.from(knobValues(t))).toEqual(new Array<number>(12).fill(0));
  });

  it("knob order is class, then source ascending, then target ascending", () => {
    const es = knobEntries(defaultTable({ regions: 3, preset: "full" }));
    expect(es.length).toBe(24);
    for (let i = 1; i < es.length; i++) {
      const a = es[i - 1];
      const b = es[i];
      const ka = a.cls * 100 + a.source * 10 + a.target;
      const kb = b.cls * 100 + b.source * 10 + b.target;
      expect(kb).toBeGreaterThan(ka);
    }
    const t = defaultTable();
    expect(knobsOf(t)[0].label).toBe("A{1} 1→4 forward sp→ss");
    expect(knobsOf(t)[11].label).toBe("A{4} 4→2 backward dp→ii");
    expect(knobIndex(t, "A4[2<-4]")).toBe(11);
  });

  it("perturbKnobs is deterministic in the seed and moves only the knobs", () => {
    const t = defaultTable();
    const a = perturbKnobs(t, { seed: 3 });
    const b = perturbKnobs(t, { seed: 3 });
    const c = perturbKnobs(t, { seed: 4, sd: 0.1 });
    expect(a).toEqual(b);
    expect(Array.from(knobValues(a))).not.toEqual(Array.from(knobValues(c)));
    expect({ ...a, A: null }).toEqual({ ...t, A: null });
  });

  it("withKnobs rejects a wrong length or a non-finite value", () => {
    const t = defaultTable();
    expect(() => withKnobs(t, [0])).toThrow(RangeError);
    expect(() => withKnobs(t, new Array<number>(12).fill(Number.NaN))).toThrow(RangeError);
  });
});

describe("presets and lead field", () => {
  it("H1 for N = 2 is the single link 2 -> 1", () => {
    expect(maskPreset(2, "H1").forward).toEqual([[false, true], [false, false]]);
    expect(maskPreset(2, "H1").backward).toEqual([[false, false], [true, false]]);
  });

  it("syntheticLeadfield needs more modes than regions; withLeadfield resizes c", () => {
    expect(() => syntheticLeadfield(4, 4)).toThrow(RangeError);
    const t = { ...defaultTable(), c: Array.from({ length: 4 }, (_, i) => [0.1 * i, 0.2] as [number, number]) };
    const u = withLeadfield(t, syntheticLeadfield(6, 4));
    expect(u.L.length).toBe(6);
    expect(u.c).toEqual(new Array(6).fill([0, 0.2]));
    expect(() => withLeadfield(t, [[1, 2, 3]])).toThrow(expect.objectContaining({ code: "bad-table" }));
  });

  it("withDelayModel copies and switches the model", () => {
    const t = defaultTable();
    const u = withDelayModel(t, "spm");
    expect(u.delayModel).toBe("spm");
    expect(t.delayModel).toBe("lag");
    expect(u.A).not.toBe(t.A);
  });
});
