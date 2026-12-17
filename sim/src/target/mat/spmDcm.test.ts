// Unit tests of the DCM struct mapping (plan section 4.16) and of loadSpmMat end to end.
import { describe, expect, it } from "vitest";
import { cellItem, field, toDense, toMatrix, toText } from "./access";
import { loadSpmMat } from "./index";
import { NOTE_EXTRAS_NOT_IN_TABLE, dcmToFit } from "./spmDcm";
import { MatError } from "./types";
import type { MatValue } from "./types";
import { cell, complexArray, compressed, encode, matFile, num, row, scalarValue, sparse, str, struct } from "./testkit";

// ------------------------------------------------------------------ deterministic test data

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
}

function randMatrix(r: number, c: number, next: () => number, scale = 1): number[][] {
  return Array.from({ length: r }, () => Array.from({ length: c }, () => scale * next()));
}

const N = 3;
const CH = 5;
const NM = 4;
const NF = 42;
const HZ = Array.from({ length: NF }, (_, k) => 4 + k);

interface Synth {
  readonly vars: Record<string, MatValue>;
  readonly fwd: number[][];
  readonly bwd: number[][];
  readonly PA: number[][][];
  readonly G: number[][];
  readonly T: number[];
  readonly S: number;
  readonly D: number[][];
  readonly a: number[][]; // 2 x N
  readonly b: number[];
  readonly c: number[]; // 2 x 1
  readonly d: number[][]; // 4 x N
  readonly f: number[];
  readonly J: number[];
  readonly PL: number[][]; // 2 x N
  readonly dipG: number[][][]; // N of CH x 2
  readonly U: number[][]; // CH x NM
  readonly yRe: number[];
  readonly yIm: number[];
  readonly hRe: number[];
  readonly hIm: number[];
}

/** A DCM struct shaped as spm_dcm_csd leaves it: CMC, IMG with 2 modes per source, chain mask. */
function synth(): Synth {
  const next = rng(20261217);
  const fwd = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const bwd = [[0, 1, 0], [0, 0, 1], [0, 0, 0]];
  const PA = [0, 1, 2, 3].map((cls) => {
    const mask = cls < 2 ? fwd : bwd;
    return mask.map((r, t) => r.map((m, s) => (m ? next() : t === s && cls === 0 ? 0.5 : -32)));
  });
  const G = randMatrix(N, 4, next);
  const T = randMatrix(1, 4, next)[0];
  const S = next();
  const D = randMatrix(N, N, next);
  const a = randMatrix(2, N, next);
  const b = [next(), next()];
  const c = [next(), next()];
  const d = randMatrix(4, N, next);
  const f = [next(), next()];
  const J = [0.1, 0, 1, 0, 0, 0, -0.2, 0];
  const PL = randMatrix(2, N, next, 4);
  const dipG = Array.from({ length: N }, () => randMatrix(CH, 2, next, 2));
  const U = randMatrix(CH, NM, next);
  const total = NF * NM * NM;
  const yRe = Array.from({ length: total }, next);
  const yIm = Array.from({ length: total }, next);
  const hRe = Array.from({ length: total }, next);
  const hIm = Array.from({ length: total }, next);
  const P = struct({
    A: cell(PA.map((m) => num(m))),
    G: sparse(G),
    T: sparse([T]),
    S: scalarValue(S),
    D: sparse(D),
    a: sparse(a),
    b: num([[b[0]], [b[1]]]),
    c: num([[c[0]], [c[1]]]),
    d: sparse(d),
    f: num([[f[0]], [f[1]]]),
    J: sparse([J]),
    L: num(PL),
  });
  const DCM = struct({
    options: struct({ model: str("CMC"), spatial: str("IMG"), analysis: str("CSD"), Nmodes: scalarValue(NM) }),
    Sname: cell([str("a"), str("b"), str("c")], true),
    A: cell([num(fwd), num(bwd), num([[0, 0, 0], [0, 0, 0], [0, 0, 0]])]),
    xU: struct({ X: { kind: "numeric", cls: "double", dims: [1, 0], re: new Float64Array(0), logical: false } }),
    Ep: P,
    M: struct({
      pE: P,
      dipfit: struct({ type: str("IMG"), G: cell(dipG.map((g) => num(g))), Ns: scalarValue(N), Nc: scalarValue(CH) }),
      U: num(U),
    }),
    xY: struct({ Hz: row(HZ), y: cell([complexArray([NF, NM, NM], yRe, yIm)]) }),
    Hc: cell([complexArray([NF, NM, NM], hRe, hIm)]),
    F: scalarValue(-1234.5),
  });
  return { vars: { DCM }, fwd, bwd, PA, G, T, S, D, a, b, c, d, f, J, PL, dipG, U, yRe, yIm, hRe, hIm };
}

/** A copy of struct `v` with the field at `path` replaced (or removed when `value` is undefined). */
function setPath(v: MatValue, path: string, value: MatValue | undefined): MatValue {
  if (v.kind !== "struct") throw new Error("setPath: not a struct");
  const [head, ...rest] = path.split(".");
  const item: Record<string, MatValue> = { ...v.items[0] };
  if (rest.length === 0) {
    if (value === undefined) delete item[head];
    else item[head] = value;
  } else {
    const inner = item[head] ?? struct({});
    item[head] = setPath(inner, rest.join("."), value);
  }
  return { kind: "struct", dims: v.dims, fields: Object.keys(item), items: [item, ...v.items.slice(1)] };
}

function withDcm(s: Synth, path: string, value: MatValue | undefined): Record<string, MatValue> {
  return { DCM: setPath(s.vars.DCM, path, value) };
}

function errorOf(fn: () => unknown): MatError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(MatError);
    return e as MatError;
  }
  throw new Error("expected a MatError, nothing was thrown");
}

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * (1 + Math.abs(b));

// ------------------------------------------------------------------ tests

describe("dcmToFit on a synthetic IMG DCM", () => {
  const s = synth();
  const fit = dcmToFit(s.vars);

  it("builds masks with a false diagonal, and A with -32 outside the mask", () => {
    const t = fit.table;
    expect(t.regions).toEqual(["a", "b", "c"]);
    expect(t.mask.forward).toEqual(s.fwd.map((r) => r.map((x) => x !== 0)));
    expect(t.mask.backward).toEqual(s.bwd.map((r) => r.map((x) => x !== 0)));
    for (let cls = 0; cls < 4; cls++) {
      const mask = cls < 2 ? s.fwd : s.bwd;
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        expect(t.A[cls][i][j]).toBe(mask[i][j] ? s.PA[cls][i][j] : -32);
      }
    }
    // The 0.5 on the diagonal of P.A{1} lies outside the mask.
    expect(t.A[0][1][1]).toBe(-32);
    expect(t.delayModel).toBe("spm");
  });

  it("copies G, T, S, D, a, b, J from dense and sparse storage", () => {
    const t = fit.table;
    expect(t.G).toEqual(s.G);
    expect(t.T).toEqual(s.T);
    expect(t.S).toBe(s.S);
    expect(t.D).toEqual(s.D);
    expect(t.a).toEqual(Array.from({ length: N }, (_, r) => [s.a[0][r], s.a[1][r]]));
    expect(t.b).toEqual(s.b);
    expect(t.J).toEqual([s.J, s.J, s.J]);
  });

  it("builds the IMG lead field as U' * [G{r} * P.L(:, r)], with one c row per mode", () => {
    const t = fit.table;
    expect(t.L.length).toBe(NM);
    for (let m = 0; m < NM; m++) {
      for (let r = 0; r < N; r++) {
        let want = 0;
        for (let ch = 0; ch < CH; ch++) {
          const sensor = s.dipG[r][ch][0] * s.PL[0][r] + s.dipG[r][ch][1] * s.PL[1][r];
          want += s.U[ch][m] * sensor;
        }
        expect(close(t.L[m][r], want), `L[${m}][${r}]`).toBe(true);
      }
    }
    expect(t.c).toEqual(Array.from({ length: NM }, () => [s.c[0], s.c[1]]));
  });

  it("fills extras: d per region, f, grid, source, spatial, the note on the extras", () => {
    expect(fit.extras.d).toEqual(s.d);
    expect(fit.extras.f).toEqual(s.f);
    expect(fit.extras.gridHz).toEqual(HZ);
    expect(fit.extras.source).toBe("Ep");
    expect(fit.extras.spatial).toBe("IMG");
    expect(fit.extras.warnings).toEqual([NOTE_EXTRAS_NOT_IN_TABLE]);
  });

  it("reorders observed and fitted CSD from column-major [f, i, j] to row-major", () => {
    for (const [csd, re, im] of [[fit.observed, s.yRe, s.yIm], [fit.fitted, s.hRe, s.hIm]] as const) {
      expect(csd).toBeDefined();
      if (!csd) continue;
      expect([...csd.data.shape]).toEqual([NF, NM, NM]);
      expect(Array.from(csd.freqs)).toEqual(HZ);
      for (let f = 0; f < NF; f += 7) for (let i = 0; i < NM; i++) for (let j = 0; j < NM; j++) {
        const dst = (f * NM + i) * NM + j;
        const src = f + NF * (i + NM * j);
        expect(csd.data.re[dst]).toBe(re[src]);
        expect(csd.data.im[dst]).toBe(im[src]);
      }
    }
    expect(fit.freeEnergy).toBe(-1234.5);
  });

  it("loadSpmMat gives the same result from uncompressed and compressed files", () => {
    const v6 = loadSpmMat(matFile(encode("DCM", s.vars.DCM)));
    const v7 = loadSpmMat(matFile(compressed(encode("DCM", s.vars.DCM))));
    expect(v6).toEqual(fit);
    expect(v7).toEqual(v6);
  });
});

describe("dcmToFit variants", () => {
  const s = synth();

  it("finds a DCM stored under another name by its field M", () => {
    const fit = dcmToFit({ other: num([[1]]), myDcm: s.vars.DCM });
    expect(fit.table.regions).toEqual(["a", "b", "c"]);
  });

  it("falls back to M.pE when Ep is absent, and says so", () => {
    const fit = dcmToFit(withDcm(s, "Ep", undefined));
    expect(fit.extras.source).toBe("pE");
    expect(fit.extras.warnings.some((w) => w.includes("prior means"))).toBe(true);
  });

  it("takes the spatial model from M.dipfit.type when options.spatial is absent", () => {
    expect(dcmToFit(withDcm(s, "options.spatial", undefined)).extras.spatial).toBe("IMG");
  });

  it("folds M.pF.D = [di, de] into D", () => {
    const fit = dcmToFit(withDcm(s, "M.pF", struct({ D: row([2, 16]) })));
    for (let t = 0; t < N; t++) for (let u = 0; u < N; u++) {
      expect(close(fit.table.D[t][u], s.D[t][u] + Math.log(2))).toBe(true);
    }
    const fit2 = dcmToFit(withDcm(s, "M.pF", struct({ D: row([1, 4]) })));
    expect(close(fit2.table.D[0][0], s.D[0][0])).toBe(true);
    expect(close(fit2.table.D[0][1], s.D[0][1] + Math.log(0.5))).toBe(true);
  });

  it("accepts an all-zero xU.X and M.nodelay = 1", () => {
    expect(() => dcmToFit(withDcm(s, "xU.X", num([[0, 0]])))).not.toThrow();
    expect(() => dcmToFit(withDcm(s, "M.nodelay", scalarValue(1)))).not.toThrow();
  });

  it("pads G and T with zero columns and accepts N equal rows of T", () => {
    let v = withDcm(s, "Ep.G", num(s.G.map((r) => r.slice(0, 3))));
    v = { DCM: setPath(v.DCM, "Ep.T", num([s.T, s.T, s.T])) };
    const fit = dcmToFit(v);
    expect(fit.table.G).toEqual(s.G.map((r) => [r[0], r[1], r[2], 0]));
    expect(fit.table.T).toEqual(s.T);
  });

  it("reads J as a cell, one row per region", () => {
    const rows = [0, 1, 2].map((r) => [0, 0, 1, 0, 0, 0, r / 10, 0]);
    const fit = dcmToFit(withDcm(s, "Ep.J", cell(rows.map((r) => row(r)))));
    expect(fit.table.J).toEqual(rows);
  });

  it("repeats a single column of a and d over the regions", () => {
    let v = withDcm(s, "Ep.a", num([[0.1], [0.2]]));
    v = { DCM: setPath(v.DCM, "Ep.d", num([[1], [2], [3], [4]])) };
    const fit = dcmToFit(v);
    expect(fit.table.a).toEqual([[0.1, 0.2], [0.1, 0.2], [0.1, 0.2]]);
    expect(fit.extras.d).toEqual([[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 4, 4]]);
  });

  it("without P.d and P.f gives d = [] and f = [0, 0]", () => {
    let v = withDcm(s, "Ep.d", undefined);
    v = { DCM: setPath(v.DCM, "Ep.f", undefined) };
    const fit = dcmToFit(v);
    expect(fit.extras.d).toEqual([]);
    expect(fit.extras.f).toEqual([0, 0]);
  });

  it("LFP: diagonal lead field, per-channel c amplitudes with the exponent of channel 1", () => {
    let v = withDcm(s, "options.spatial", str("LFP"));
    v = { DCM: setPath(v.DCM, "M.dipfit", struct({ type: str("LFP"), Ns: scalarValue(N) })) };
    v = { DCM: setPath(v.DCM, "M.U", undefined) };
    v = { DCM: setPath(v.DCM, "Ep.L", row([1, 2, 3])) };
    v = { DCM: setPath(v.DCM, "Ep.c", num([[0.1, 0.2, 0.3], [0.7, 0.8, 0.9]])) };
    v = { DCM: setPath(v.DCM, "xY.y", undefined) };
    v = { DCM: setPath(v.DCM, "Hc", undefined) };
    const fit = dcmToFit(v);
    expect(fit.extras.spatial).toBe("LFP");
    expect(fit.table.L).toEqual([[1, 0, 0], [0, 2, 0], [0, 0, 3]]);
    expect(fit.table.c).toEqual([[0.1, 0.7], [0.2, 0.7], [0.3, 0.7]]);
    expect(fit.observed).toBeUndefined();
    expect(fit.fitted).toBeUndefined();
  });

  it("without Sname, F, observed and fitted: R1..RN and undefined", () => {
    let v = withDcm(s, "Sname", undefined);
    for (const p of ["F", "Hc", "xY.y"]) v = { DCM: setPath(v.DCM, p, undefined) };
    const fit = dcmToFit(v);
    expect(fit.table.regions).toEqual(["R1", "R2", "R3"]);
    expect(fit.freeEnergy).toBeUndefined();
    expect(fit.observed).toBeUndefined();
    expect(fit.fitted).toBeUndefined();
  });
});

describe("dcmToFit errors (plan 4.16)", () => {
  const s = synth();

  it("mat-no-dcm lists the variables", () => {
    const e = errorOf(() => dcmToFit({ x: num([[1]]), y: str("no") }));
    expect(e.code).toBe("mat-no-dcm");
    expect(e.message).toMatch(/x, y/);
    expect(errorOf(() => dcmToFit({})).code).toBe("mat-no-dcm");
    expect(errorOf(() => dcmToFit({ one: s.vars.DCM, two: s.vars.DCM })).code).toBe("mat-no-dcm");
    expect(errorOf(() => dcmToFit({ DCM: num([[1]]) })).code).toBe("mat-no-dcm");
  });

  it("a model other than CMC is spm-unsupported; no model at all is spm-missing-field", () => {
    expect(errorOf(() => dcmToFit(withDcm(s, "options.model", str("ERP")))).code).toBe("spm-unsupported");
    expect(() => dcmToFit(withDcm(s, "options.model", str("cmc")))).not.toThrow();
    const e = errorOf(() => dcmToFit(withDcm(s, "options.model", undefined)));
    expect(e.code).toBe("spm-missing-field");
    expect(e.message).toMatch(/DCM\.options\.model/);
  });

  it("spatial model ECD needs the head model; unknown spatial models are refused", () => {
    let v = withDcm(s, "options.spatial", str("ECD"));
    const e = errorOf(() => dcmToFit(v));
    expect(e.code).toBe("spm-unsupported");
    expect(e.message).toMatch(/head model/);
    v = withDcm(s, "options.spatial", str("XYZ"));
    expect(errorOf(() => dcmToFit(v)).code).toBe("spm-unsupported");
    v = withDcm(s, "options.spatial", undefined);
    v = { DCM: setPath(v.DCM, "M.dipfit.type", undefined) };
    expect(errorOf(() => dcmToFit(v)).code).toBe("spm-missing-field");
  });

  it("trial-specific effects are spm-unsupported", () => {
    const e = errorOf(() => dcmToFit(withDcm(s, "xU.X", num([[1, 0]]))));
    expect(e.code).toBe("spm-unsupported");
    expect(e.message).toMatch(/trial-specific/);
  });

  it("custom rates in M.pF are spm-unsupported", () => {
    for (const f of ["E", "G", "T", "R"]) {
      const e = errorOf(() => dcmToFit(withDcm(s, `M.pF.${f}`, row([1, 2]))));
      expect(e.code, f).toBe("spm-unsupported");
      expect(e.message).toMatch(new RegExp(`M\\.pF\\.${f}`));
    }
  });

  it("M.nodelay other than 1 is spm-unsupported", () => {
    expect(errorOf(() => dcmToFit(withDcm(s, "M.nodelay", scalarValue(2)))).code).toBe("spm-unsupported");
  });

  it("missing parameter sets and fields are spm-missing-field, naming the path", () => {
    let v = withDcm(s, "Ep", undefined);
    v = { DCM: setPath(v.DCM, "M.pE", undefined) };
    expect(errorOf(() => dcmToFit(v)).code).toBe("spm-missing-field");
    for (const f of ["A", "G", "T", "S", "D", "a", "b", "c", "J", "L"]) {
      const e = errorOf(() => dcmToFit(withDcm(s, `Ep.${f}`, undefined)));
      expect(e.code, f).toBe("spm-missing-field");
      expect(e.message).toContain(`DCM.Ep.${f}`);
    }
    for (const p of ["A", "xY.Hz", "M.dipfit.G"]) {
      const e = errorOf(() => dcmToFit(withDcm(s, p, undefined)));
      expect(e.code, p).toBe("spm-missing-field");
      expect(e.message).toContain(`DCM.${p}`);
    }
    const e = errorOf(() => dcmToFit(withDcm(s, "Ep.A", cell([num(s.PA[0]), num(s.PA[1]), num(s.PA[2])]))));
    expect(e.code).toBe("spm-missing-field");
  });

  it("shapes that do not fit the CMC table are spm-unsupported", () => {
    const bad: [string, MatValue][] = [
      ["Ep.G", num(s.G.map((r) => [...r, 1]))],
      ["Ep.T", num([s.T, s.T.map((x) => x + 1), s.T])],
      ["Ep.D", num([[1, 2], [3, 4]])],
      ["Ep.S", row([1, 2])],
      ["Ep.J", row([0, 0, 1])],
      ["Ep.J", cell([row([0, 0, 1, 0, 0, 0, 0, 0])])],
      ["Ep.a", num([[1, 2]])],
      ["Ep.L", num([[1, 2]])],
      ["Ep.LG", num([[1]])],
      ["M.U", num([[1, 2]])],
      ["xY.y", cell([complexArray([NF, 3], new Array<number>(NF * 3).fill(0), new Array<number>(NF * 3).fill(0))])],
      ["options.model", cell([str("CMC")])],
    ];
    for (const [p, value] of bad) {
      const e = errorOf(() => dcmToFit(withDcm(s, p, value)));
      expect(e.code, p).toBe("spm-unsupported");
    }
  });

  it("an LFP model with a common source is spm-unsupported", () => {
    let v = withDcm(s, "options.spatial", str("LFP"));
    v = { DCM: setPath(v.DCM, "M.dipfit", struct({ type: str("LFP"), common_source: scalarValue(1) })) };
    v = { DCM: setPath(v.DCM, "M.U", undefined) };
    v = { DCM: setPath(v.DCM, "Ep.L", row([1, 1, 1])) };
    expect(errorOf(() => dcmToFit(v)).code).toBe("spm-unsupported");
  });
});

describe("access helpers", () => {
  it("field follows dotted paths and returns undefined when a step is missing", () => {
    const v = struct({ M: struct({ dipfit: struct({ type: str("IMG") }) }) });
    expect(field(v, "M.dipfit.type")).toEqual(str("IMG"));
    expect(field(v, "M.nope.type")).toBeUndefined();
    expect(field(num([[1]]), "x")).toBeUndefined();
    expect(field(v, "constructor")).toBeUndefined();
  });

  it("cellItem, toDense, toMatrix, toText", () => {
    const c = cell([num([[1, 2], [3, 4]]), sparse([[0, 5], [6, 0]])]);
    expect(toMatrix(cellItem(c, 0))).toEqual([[1, 2], [3, 4]]);
    expect(toMatrix(cellItem(c, 1))).toEqual([[0, 5], [6, 0]]);
    expect(Array.from(toDense(cellItem(c, 1)).re)).toEqual([0, 6, 5, 0]);
    expect(errorOf(() => cellItem(c, 2)).code).toBe("spm-missing-field");
    expect(errorOf(() => cellItem(num([[1]]), 0)).code).toBe("spm-unsupported");
    expect(errorOf(() => toDense(str("x"))).code).toBe("spm-unsupported");
    expect(errorOf(() => toDense(sparse([[1, 0]]), 1)).code).toBe("spm-unsupported");
    expect(errorOf(() => toMatrix(complexArray([1, 1], [1], [1]))).code).toBe("spm-unsupported");
    expect(errorOf(() => toMatrix(complexArray([2, 2, 2], new Array<number>(8).fill(0), new Array<number>(8).fill(0)))).code).toBe("spm-unsupported");
    expect(toText(str("CMC"))).toBe("CMC");
    expect(toText({ kind: "char", dims: [2, 3], rows: ["ab ", "cde"] })).toBe("ab\ncde");
    expect(toText(num([]))).toBe("");
    expect(errorOf(() => toText(num([[1]]))).code).toBe("spm-unsupported");
  });
});
