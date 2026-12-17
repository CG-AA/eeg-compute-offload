// Locked acceptance tests, unit "target": DCM table, knobs, presets, required dynamics.
// Plan docs/plans/target.md section 6: X-default, X-knobs, X-presets, X-dynamics, X-lateral,
// X-readout, X-json (with sections 2 D6, D7 and 4.5, 4.11 for the expected values).
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import { PAPER_FREQS_HZ } from "../../../src/contracts";
import type { DcmTable, Link } from "../../../src/contracts";
import { allFinite, thrown } from "./helpers";
import type { CodedError } from "./helpers";

type Preset = "H1" | "chain" | "hub" | "full";
const PRESETS: readonly Preset[] = ["H1", "chain", "hub", "full"];
const KINDS = ["ss", "sp", "ii", "dp"] as const;
const SS = 0, SP = 1, II = 2, DP = 3;

const DEFAULT_IDS = [
  "A1[4<-1]", "A1[4<-2]", "A1[3<-4]",
  "A2[4<-1]", "A2[4<-2]", "A2[3<-4]",
  "A3[4<-3]", "A3[1<-4]", "A3[2<-4]",
  "A4[4<-3]", "A4[1<-4]", "A4[2<-4]",
];

/** Fixed rates of spm_fx_cmc.m:46-47 (E per class, G1..G10). */
const E = [200, 100, 200, 100];
const G0 = [800, 800, 1600, 800, 800, 400, 800, 800, 400, 200];
const DS = 1 / 6; // sigmoid slope at rest, R/4 with R = 2/3

function close(a: number, b: number, rel: number): boolean {
  return Math.abs(a - b) <= rel * Math.abs(b);
}

function zeros(r: number, c: number): number[][] {
  return Array.from({ length: r }, () => new Array<number>(c).fill(0));
}

/** Expected forward mask [target][source] of plan D7 (0-based). */
function expectedForward(n: number, preset: Preset): boolean[][] {
  const f = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  if (preset === "H1") {
    for (let s = 0; s <= n - 3; s++) f[n - 1][s] = true;
    f[n - 2][n - 1] = true;
  } else if (preset === "chain") {
    for (let i = 0; i <= n - 2; i++) f[i + 1][i] = true;
  } else if (preset === "hub") {
    for (let i = 0; i <= n - 2; i++) f[n - 1][i] = true;
  } else {
    for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) f[t][s] = t !== s;
  }
  return f;
}

function transpose(m: boolean[][]): boolean[][] {
  return m.map((row, i) => row.map((_, j) => m[j][i]));
}

/** Every array object reachable from a value. */
function arraysOf(x: unknown, out: Set<unknown> = new Set()): Set<unknown> {
  if (Array.isArray(x)) {
    out.add(x);
    for (const y of x) arraysOf(y, out);
  } else if (x && typeof x === "object") {
    out.add(x);
    for (const y of Object.values(x)) arraysOf(y, out);
  }
  return out;
}

function expectTargetError(fn: () => unknown, code: string): void {
  const e = thrown(fn) as CodedError | undefined;
  expect(e, `expected TargetError ${code}`).toBeDefined();
  expect(e!.name).toBe("TargetError");
  expect(e!.code).toBe(code);
}

describe("target table and dynamics", () => {
  it("X-default: 4-region H1 table at SPM prior values", () => {
    const t = target.defaultTable();
    const N = 4;
    expect(t.regions).toEqual(["Occipital", "Auditory/insula", "Medial temporal", "Precuneus/PCC"]);
    const fwd = zeros(N, N).map((r) => r.map(() => false));
    fwd[3][0] = true;
    fwd[3][1] = true;
    fwd[2][3] = true;
    expect(t.mask.forward).toEqual(fwd);
    expect(t.mask.backward).toEqual(transpose(fwd));
    expect(t.A.length).toBe(4);
    for (let c = 0; c < 4; c++) {
      const mask = c < 2 ? t.mask.forward : t.mask.backward;
      expect(t.A[c].length).toBe(N);
      for (let i = 0; i < N; i++) {
        expect(t.A[c][i].length).toBe(N);
        for (let j = 0; j < N; j++) expect(t.A[c][i][j], `A[${c}][${i}][${j}]`).toBe(mask[i][j] ? 0 : -32);
      }
    }
    expect(t.G).toEqual(zeros(N, 4));
    expect(t.T).toEqual([0, 0, 0, 0]);
    expect(t.S).toBe(0);
    expect(t.D).toEqual(zeros(N, N));
    expect(t.a).toEqual(zeros(N, 2));
    expect(t.b).toEqual([0, 0]);
    expect(t.c).toEqual(zeros(N, 2));
    expect(t.J).toEqual(Array.from({ length: N }, () => [0, 0, 1, 0, 0, 0, 0, 0]));
    expect(t.L).toEqual(Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => (i === j ? 10 : 0))));
    expect(t.delayModel).toBe("lag");

    const u = target.defaultTable();
    const shared = [...arraysOf(t)].filter((x) => arraysOf(u).has(x));
    expect(shared.length, "two calls share no array or object").toBe(0);
  });

  it("X-knobs: 12 knobs of the default table in spm_vec order", () => {
    const t = target.defaultTable();
    const k = target.knobsOf(t);
    expect(k.map((x) => x.id)).toEqual(DEFAULT_IDS);
    for (const x of k) {
      expect(x.priorMean).toBe(0);
      expect(x.priorVar).toBe(0.0625);
      expect(x.min).toBe(-2);
      expect(x.max).toBe(2);
      expect(typeof x.label).toBe("string");
    }
    expect(k[5].label).toBe("A{2} 4→3 forward sp→dp");
    expect(target.extras.knobIndex(t, "A2[3<-4]")).toBe(5);
    expect(target.extras.knobIndex(t, "A2[1<-4]")).toBe(-1);
  });

  it("X-presets: masks, knob counts, stability under lag for 2..8 regions; 1 and 9 regions throw RangeError", () => {
    for (let n = 2; n <= 8; n++) {
      for (const preset of PRESETS) {
        const t = target.defaultTable({ regions: n, preset });
        const label = `${preset} n=${n}`;
        const fwd = expectedForward(n, preset);
        expect(t.mask.forward, label).toEqual(fwd);
        expect(t.mask.backward, label).toEqual(transpose(fwd));
        expect(target.extras.maskPreset(n, preset), label).toEqual({ forward: fwd, backward: transpose(fwd) });
        for (let i = 0; i < n; i++) {
          expect(t.mask.forward[i][i], `${label} forward diagonal`).toBe(false);
          expect(t.mask.backward[i][i], `${label} backward diagonal`).toBe(false);
        }
        const count = preset === "full" ? 4 * n * (n - 1) : 4 * (n - 1);
        expect(target.knobsOf(t).length, `${label} knob count`).toBe(count);
        expect(t.regions.length).toBe(n);
        if (!(n === 4 && preset === "H1")) {
          expect(t.regions, label).toEqual(Array.from({ length: n }, (_, i) => `R${i + 1}`));
        }
        expect(t.delayModel).toBe("lag");
        const st = target.extras.stability(t);
        expect(st.maxRealEig, `${label} maxRealEig`).toBeTypeOf("number");
        expect(st.maxRealEig as number, `${label} maxRealEig`).toBeLessThan(-20);
      }
    }
    expect(() => target.defaultTable({ regions: 1 })).toThrow(RangeError);
    expect(() => target.defaultTable({ regions: 9 })).toThrow(RangeError);
  });

  it("X-dynamics: populations, 52 links, drives, readout of the default table", () => {
    const t = target.defaultTable();
    const rd = target.requiredDynamics(t);
    expect(rd.delayModel).toBe("lag");
    expect(rd.regions).toEqual(t.regions);
    expect(rd.leadfield).toEqual(t.L);
    expect(rd.knobs.map((k) => k.id)).toEqual(DEFAULT_IDS);

    const taus = [0.002, 0.002, 0.016, 0.028];
    expect(rd.populations.length).toBe(16);
    rd.populations.forEach((p, i) => {
      const r = Math.floor(i / 4);
      const k = i % 4;
      expect(p.id).toBe(`r${r + 1}.${KINDS[k]}`);
      expect(p.region).toBe(r);
      expect(p.kind).toBe(KINDS[k]);
      expect(close(p.tau, taus[k], 1e-12), `tau of ${p.id}: ${p.tau}`).toBe(true);
    });

    expect(rd.links.length).toBe(52);
    expect(rd.links.filter((l) => l.kind === "self").length).toBe(16);
    expect(rd.links.filter((l) => l.kind === "intrinsic").length).toBe(24);
    expect(rd.links.filter((l) => l.kind === "extrinsic").length).toBe(12);
    for (const l of rd.links) {
      const d = l.kind === "self" ? 0 : l.kind === "intrinsic" ? 0.001 : 0.008;
      if (d === 0) expect(l.delay, "self delay").toBe(0);
      else expect(close(l.delay, d, 1e-12), `${l.kind} delay ${l.delay}`).toBe(true);
    }

    // Ten intrinsic links per region in the order of plan 4.5: [target kind, source kind, rate0, kind].
    const intr: [number, number, number, Link["kind"]][] = [
      [SS, SS, -G0[0] * DS, "self"], [SS, II, -G0[2] * DS, "intrinsic"], [SS, SP, -G0[1] * DS, "intrinsic"],
      [SP, SS, +G0[7] * DS, "intrinsic"], [SP, SP, -G0[6] * DS, "self"],
      [II, SS, +G0[4] * DS, "intrinsic"], [II, DP, +G0[5] * DS, "intrinsic"], [II, II, -G0[3] * DS, "self"],
      [DP, DP, -G0[9] * DS, "self"], [DP, II, -G0[8] * DS, "intrinsic"],
    ];
    const plannedRegion1 = [-133.33, -266.67, -133.33, 133.33, -133.33, 133.33, 66.667, -133.33, -33.333, -66.667];
    for (let r = 0; r < 4; r++) {
      for (let q = 0; q < 10; q++) {
        const l = rd.links[10 * r + q];
        const [kt, ks, rate0, kind] = intr[q];
        const label = `region ${r + 1} intrinsic link ${q}`;
        expect(l.target, label).toBe(4 * r + kt);
        expect(l.source, label).toBe(4 * r + ks);
        expect(l.kind, label).toBe(kind);
        expect(l.knob, label).toBeUndefined();
        expect(close(l.rate0, rate0, 1e-12), `${label} rate0 ${l.rate0} vs ${rate0}`).toBe(true);
        expect(Math.abs(l.rate0 - plannedRegion1[q]), `${label} rate0 vs plan 4.5`).toBeLessThan(0.01);
      }
    }

    // Extrinsic links: c = 0..3, source ascending, target ascending, in the mask (plan 4.5).
    const fwd = t.mask.forward;
    const bwd = t.mask.backward;
    const ext: { target: number; source: number; rate0: number }[] = [];
    const spec = [
      { tk: SS, sk: SP, sign: +1, mask: fwd },
      { tk: DP, sk: SP, sign: +1, mask: fwd },
      { tk: SP, sk: DP, sign: -1, mask: bwd },
      { tk: II, sk: DP, sign: -1, mask: bwd },
    ];
    for (let c = 0; c < 4; c++) {
      for (let s = 0; s < 4; s++) {
        for (let tt = 0; tt < 4; tt++) {
          if (spec[c].mask[tt][s]) ext.push({ target: 4 * tt + spec[c].tk, source: 4 * s + spec[c].sk, rate0: spec[c].sign * E[c] * DS });
        }
      }
    }
    expect(ext.length).toBe(12);
    const extLinks = rd.links.slice(40);
    extLinks.forEach((l, k) => {
      const label = `extrinsic link ${k}`;
      expect(l.kind, label).toBe("extrinsic");
      expect(l.target, label).toBe(ext[k].target);
      expect(l.source, label).toBe(ext[k].source);
      expect(l.knob, label).toBe(k);
      expect(close(l.rate0, ext[k].rate0, 1e-12), `${label} rate0 ${l.rate0} vs ${ext[k].rate0}`).toBe(true);
    });
    for (let k = 0; k < 12; k++) {
      expect(rd.links.filter((l) => l.knob === k).length, `knob ${k} on exactly one link`).toBe(1);
    }

    expect(rd.drives).toEqual([0, 1, 2, 3].map((r) => ({ region: r, target: 4 * r, gain: 512 })));
    expect(rd.readout).toEqual([0, 1, 2, 3].map((r) => ({ region: r, population: 4 * r + 1, weight: 1 })));
    expect([...rd.knobValues]).toEqual(new Array<number>(12).fill(0));
  });

  it("X-lateral: 3-region full preset divides each extrinsic rate0 by 5", () => {
    const base = target.requiredDynamics(target.defaultTable());
    const perClass = new Map<string, number>();
    for (const l of base.links) {
      if (l.kind !== "extrinsic") continue;
      perClass.set(`${l.target % 4}<-${l.source % 4}`, Math.abs(l.rate0));
    }
    expect(perClass.size).toBe(4);
    const rd = target.requiredDynamics(target.defaultTable({ regions: 3, preset: "full" }));
    const ext = rd.links.filter((l) => l.kind === "extrinsic");
    expect(ext.length).toBe(4 * 3 * 2);
    for (const l of ext) {
      const ref = perClass.get(`${l.target % 4}<-${l.source % 4}`);
      expect(ref, `class of link ${l.target}<-${l.source}`).toBeDefined();
      expect(close(Math.abs(l.rate0), ref! / 5, 1e-12), `|rate0| ${Math.abs(l.rate0)} vs ${ref! / 5}`).toBe(true);
    }
  });

  it("X-readout: a current weight in J makes requiredDynamics throw; the reference still works", () => {
    const t = target.defaultTable();
    t.J[0][1] = 0.3;
    expectTargetError(() => target.requiredDynamics(t), "readout-not-voltage");
    const T = target.referencePlant(t).transfer(PAPER_FREQS_HZ);
    expect([...T.shape]).toEqual([42, 4, 4]);
    expect(allFinite(T)).toBe(true);
  });

  it("X-json: parseTable round-trips a table; a malformed G throws bad-table", () => {
    const t = target.defaultTable();
    const back = target.extras.parseTable(JSON.parse(JSON.stringify(t)));
    expect(back).toEqual(t);
    const bad = JSON.parse(JSON.stringify(t)) as DcmTable & { G: number[][] };
    bad.G = bad.G.map((row) => row.slice(0, 3));
    expectTargetError(() => target.extras.parseTable(bad), "bad-table");
  });
});
