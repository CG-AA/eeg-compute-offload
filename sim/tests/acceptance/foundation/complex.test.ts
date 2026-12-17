// F-04 complex solve, F-05 one mass, F-06 DCM resolvent, F-07 CTensor helpers (plan 6.3).
import { describe, expect, it } from "vitest";
import type { CTensor } from "../../../src/contracts";
import {
  cabs,
  cadd,
  cadjoint,
  cclone,
  cconj,
  cdet,
  ceye,
  cget,
  cinv,
  clu,
  cluSolve,
  cmatmul,
  cnorm,
  coffset,
  cscale,
  cset,
  csetSlice,
  cslice,
  csolve,
  csub,
  ctensor,
  ctranspose,
  freqResponse,
  imagPart,
  realPart,
  relativeError,
  rmat,
  rmatFromRows,
  rmatToRows,
  toComplex,
} from "../../../src/foundation";
import {
  BINS_4_45,
  errorOf,
  fromJC,
  fromJMat,
  lcg,
  linalgFixture,
  maxAbsDiff,
  randCTensor,
  refCMatmul,
  relArr,
  relC,
  relTensor,
} from "./helpers";

const sq = (x: number) => x * x;
const cmod = (re: number, im: number) => Math.sqrt(re * re + im * im);

/** Copy of slice i of a tensor with shape [F, ...rest], built locally (not through cslice). */
function sliceLocal(t: CTensor, i: number): CTensor {
  const rest = t.shape.slice(1);
  const size = rest.reduce((p, s) => p * s, 1);
  return ctensor(rest, t.re.subarray(i * size, (i + 1) * size), t.im.subarray(i * size, (i + 1) * size));
}

describe("F-04 complex solve (protects T1, M1, M2)", () => {
  it("csolve, cinv, cdet against every linalg.json csolve case", () => {
    const fx = linalgFixture();
    expect(fx.csolve.map((c) => c.name)).toEqual(["n1", "n3", "n16", "n64", "dyn16"]);
    for (const c of fx.csolve) {
      const a = fromJC(c.a);
      const b = fromJC(c.b);
      expect(relTensor(csolve(a, b), fromJC(c.x)), `csolve ${c.name}`).toBeLessThanOrEqual(1e-12);
      expect(relTensor(cinv(a), fromJC(c.inv)), `cinv ${c.name}`).toBeLessThanOrEqual(1e-11);
      const d = cdet(a);
      const err = cmod(d.re - c.det.re, d.im - c.det.im) / cmod(c.det.re, c.det.im);
      expect(err, `cdet ${c.name}`).toBeLessThanOrEqual(1e-11);
      // clu + cluSolve give the same answer as csolve.
      expect(relTensor(cluSolve(clu(a), b), fromJC(c.x)), `cluSolve ${c.name}`).toBeLessThanOrEqual(1e-12);
    }
  });

  it("local random complex 200 x 200 with 8 right-hand sides: residual <= 1e-12 |A|_F |X|_F", () => {
    const next = lcg(11);
    const n = 200;
    const k = 8;
    const a = randCTensor(next, [n, n]);
    const b = randCTensor(next, [n, k]);
    const aRe = Float64Array.from(a.re);
    const aIm = Float64Array.from(a.im);
    const x = csolve(a, b);
    expect([...x.shape]).toEqual([n, k]);
    const ax = refCMatmul(a.re, a.im, x.re, x.im, n, n, k);
    let res = 0;
    for (let i = 0; i < n * k; i++) res += sq(ax.re[i] - b.re[i]) + sq(ax.im[i] - b.im[i]);
    const normA = Math.sqrt(a.re.reduce((s, v) => s + v * v, 0) + a.im.reduce((s, v) => s + v * v, 0));
    const normX = Math.sqrt(x.re.reduce((s, v) => s + v * v, 0) + x.im.reduce((s, v) => s + v * v, 0));
    expect(Math.sqrt(res)).toBeLessThanOrEqual(1e-12 * normA * normX);
    // Pure: input unchanged.
    expect(a.re).toEqual(aRe);
    expect(a.im).toEqual(aIm);
  });

  it("vector right-hand side keeps its shape [n]", () => {
    const next = lcg(12);
    const a = randCTensor(next, [7, 7]);
    const bv = randCTensor(next, [7]);
    const xv = csolve(a, bv);
    expect([...xv.shape]).toEqual([7]);
    const xm = csolve(a, ctensor([7, 1], bv.re, bv.im));
    expect(relC(xv, xm)).toBeLessThanOrEqual(1e-15);
  });

  it("batched [5, 6, 6] csolve equals a loop of single solves exactly (shared and stacked right-hand sides)", () => {
    const next = lcg(13);
    const a = randCTensor(next, [5, 6, 6]);
    const shared = randCTensor(next, [6, 3]);
    const stacked = randCTensor(next, [5, 6, 3]);
    const xs = csolve(a, shared);
    const xk = csolve(a, stacked);
    expect([...xs.shape]).toEqual([5, 6, 3]);
    expect([...xk.shape]).toEqual([5, 6, 3]);
    const inv = cinv(a);
    expect([...inv.shape]).toEqual([5, 6, 6]);
    for (let f = 0; f < 5; f++) {
      const af = sliceLocal(a, f);
      const one = csolve(af, shared);
      const s1 = sliceLocal(xs, f);
      expect(Array.from(s1.re), `shared re f=${f}`).toEqual(Array.from(one.re));
      expect(Array.from(s1.im), `shared im f=${f}`).toEqual(Array.from(one.im));
      const two = csolve(af, sliceLocal(stacked, f));
      const s2 = sliceLocal(xk, f);
      expect(Array.from(s2.re), `stacked re f=${f}`).toEqual(Array.from(two.re));
      expect(Array.from(s2.im), `stacked im f=${f}`).toEqual(Array.from(two.im));
      expect(relTensor(sliceLocal(inv, f), cinv(af)), `cinv slice f=${f}`).toBeLessThanOrEqual(1e-15);
    }
  });

  it("a singular complex matrix: csolve and cinv throw, clu reports it, cdet is 0", () => {
    // Row 0 = (1 + i) * row 1; elimination meets an exact zero pivot.
    const s = ctensor([2, 2], [1, 2, 1, 2], [1, 2, 0, 0]);
    const b = ctensor([2], [1, 1], [0, 0]);
    expect(() => csolve(s, b)).toThrow(errorOf("csolve"));
    expect(() => cinv(s)).toThrow(errorOf("cinv"));
    const f = clu(s);
    expect(f.singular).toBe(true);
    expect(f.pivotRatio).toBe(0);
    expect(() => cluSolve(f, b)).toThrow(errorOf("cluSolve"));
    const d = cdet(s);
    expect(d.re === 0 && d.im === 0).toBe(true);
  });

  it("clu leaves its input unchanged by default; with overwrite: true it factors in the input's arrays", () => {
    const next = lcg(14);
    const a = randCTensor(next, [9, 9]);
    const re = Float64Array.from(a.re);
    const im = Float64Array.from(a.im);
    const f = clu(a);
    expect(a.re).toEqual(re);
    expect(a.im).toEqual(im);
    expect(f.re).not.toBe(a.re);
    expect(f.n).toBe(9);
    const g = clu(a, { overwrite: true });
    expect(g.re).toBe(a.re);
    expect(g.im).toBe(a.im);
    // The factorisation is the same either way.
    expect(Array.from(g.re)).toEqual(Array.from(f.re));
    expect(Array.from(g.im)).toEqual(Array.from(f.im));
  });
});

describe("F-05 one mass, exact (protects M1 'exact to 1e-9')", () => {
  const m = 0.02;
  for (const tauMs of [2, 16, 28]) {
    it(`tau = ${tauMs} ms: freqResponse <= 1e-12 and csolve <= 1e-14 at every bin`, () => {
      const tau = tauMs * 1e-3;
      const k = m / (tau * tau);
      const c = (2 * m) / tau;
      const A = rmat(2, 2, [0, 1, -k / m, -c / m]);
      const B = rmat(2, 1, [0, 1 / m]);
      const C = rmat(1, 2, [1, 0]);
      const t = freqResponse(A, B, C, BINS_4_45);
      expect([...t.shape]).toEqual([42, 1, 1]);
      for (let i = 0; i < 42; i++) {
        const w = 2 * Math.PI * BINS_4_45[i];
        const zr = k - w * w * m;
        const zi = w * c;
        const den = zr * zr + zi * zi;
        const hr = zr / den;
        const hi = -zi / den;
        const err = cmod(t.re[i] - hr, t.im[i] - hi) / cmod(hr, hi);
        expect(err, `freqResponse bin ${BINS_4_45[i]} Hz`).toBeLessThanOrEqual(1e-12);
        const x = csolve(ctensor([1, 1], [zr], [zi]), ctensor([1], [1], [0]));
        expect([...x.shape]).toEqual([1]);
        const err2 = cmod(x.re[0] - hr, x.im[0] - hi) / cmod(hr, hi);
        expect(err2, `csolve bin ${BINS_4_45[i]} Hz`).toBeLessThanOrEqual(1e-14);
      }
    });
  }
});

describe("F-06 DCM resolvent (protects T1 1e-8, M2 1e-6)", () => {
  it("freqResponse on linalg.json resolvent dcm32 to 1e-11, shape [42, 4, 4]", () => {
    const c = linalgFixture().resolvent.find((r) => r.name === "dcm32");
    expect(c).toBeDefined();
    if (!c) return;
    const t = freqResponse(fromJMat(c.a), fromJMat(c.b), fromJMat(c.c), c.freqs);
    expect([...t.shape]).toEqual([42, 4, 4]);
    expect(relTensor(t, fromJC(c.t))).toBeLessThanOrEqual(1e-11);
  });
});

describe("F-07 CTensor helpers (protects the error metric)", () => {
  /** Explicit triple loop for batched products, independent of the code under test. */
  function refBatched(a: CTensor, b: CTensor): { re: Float64Array; im: Float64Array } {
    const m = a.shape[a.shape.length - 2];
    const k = a.shape[a.shape.length - 1];
    const n = b.shape[b.shape.length - 1];
    const batch = Math.max(a.shape.length === 3 ? a.shape[0] : 1, b.shape.length === 3 ? b.shape[0] : 1);
    const re = new Float64Array(batch * m * n);
    const im = new Float64Array(batch * m * n);
    for (let f = 0; f < batch; f++) {
      const ao = a.shape.length === 3 ? f * m * k : 0;
      const bo = b.shape.length === 3 ? f * k * n : 0;
      const p = refCMatmul(
        a.re.subarray(ao, ao + m * k),
        a.im.subarray(ao, ao + m * k),
        b.re.subarray(bo, bo + k * n),
        b.im.subarray(bo, bo + k * n),
        m,
        k,
        n,
      );
      re.set(p.re, f * m * n);
      im.set(p.im, f * m * n);
    }
    return { re, im };
  }

  it("cmatmul batching rule against an explicit triple loop to 1e-14; mismatched leading shapes throw", () => {
    const next = lcg(21);
    const cases: [number[], number[], number[]][] = [
      [[3, 4, 5], [3, 5, 2], [3, 4, 2]],
      [[4, 5], [3, 5, 2], [3, 4, 2]],
      [[3, 4, 5], [5, 2], [3, 4, 2]],
    ];
    for (const [sa, sb, sc] of cases) {
      const a = randCTensor(next, sa);
      const b = randCTensor(next, sb);
      const c = cmatmul(a, b);
      expect([...c.shape], `shape ${sa} x ${sb}`).toEqual(sc);
      expect(relC(c, refBatched(a, b)), `${sa} x ${sb}`).toBeLessThanOrEqual(1e-14);
    }
    expect(() => cmatmul(randCTensor(next, [3, 4, 5]), randCTensor(next, [2, 5, 2]))).toThrow(errorOf("cmatmul"));
    expect(() => cmatmul(randCTensor(next, [4, 5]), randCTensor(next, [4, 2]))).toThrow(errorOf("cmatmul"));
  });

  it("cadjoint: involution, shape [F, n, m], conjugate transpose of the last two axes; a a^H is Hermitian", () => {
    const next = lcg(22);
    const a = randCTensor(next, [3, 4, 5]);
    const ah = cadjoint(a);
    expect([...ah.shape]).toEqual([3, 5, 4]);
    for (let f = 0; f < 3; f++)
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 5; j++) {
          const src = (f * 4 + i) * 5 + j;
          const dst = (f * 5 + j) * 4 + i;
          expect(ah.re[dst]).toBe(a.re[src]);
          expect(ah.im[dst]).toBe(-a.im[src]);
        }
    const back = cadjoint(ah);
    expect([...back.shape]).toEqual([3, 4, 5]);
    expect(Array.from(back.re)).toEqual(Array.from(a.re));
    expect(Array.from(back.im)).toEqual(Array.from(a.im));
    const h = cmatmul(a, ah);
    expect([...h.shape]).toEqual([3, 4, 4]);
    let worst = 0;
    for (let f = 0; f < 3; f++)
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          const p = (f * 4 + i) * 4 + j;
          const q = (f * 4 + j) * 4 + i;
          worst = Math.max(worst, Math.abs(h.re[p] - h.re[q]), Math.abs(h.im[p] + h.im[q]));
        }
    expect(worst).toBeLessThanOrEqual(1e-14);
  });

  it("cnorm equals sqrt(sum re^2 + im^2) to 1e-15", () => {
    const next = lcg(23);
    const a = randCTensor(next, [6, 7]);
    let s = 0;
    for (let i = 0; i < a.re.length; i++) s += a.re[i] * a.re[i] + a.im[i] * a.im[i];
    const want = Math.sqrt(s);
    expect(Math.abs(cnorm(a) - want) / want).toBeLessThanOrEqual(1e-15);
  });

  it("relativeError: the project's one error metric", () => {
    const next = lcg(24);
    const a = randCTensor(next, [4, 3, 3]);
    expect(relativeError(a, a)).toBe(0);
    const eps = 1e-6;
    const a1 = ctensor(
      a.shape,
      a.re.map((v) => v * (1 + eps)),
      a.im.map((v) => v * (1 + eps)),
    );
    expect(Math.abs(relativeError(a1, a) - eps)).toBeLessThanOrEqual(1e-12);
    const d = randCTensor(next, [4, 3, 3]);
    const d01 = ctensor(
      d.shape,
      d.re.map((v) => 0.1 * v),
      d.im.map((v) => 0.1 * v),
    );
    const bd = ctensor(
      a.shape,
      a.re.map((v, i) => v + d01.re[i]),
      a.im.map((v, i) => v + d01.im[i]),
    );
    expect(Math.abs(relativeError(bd, a) - cnorm(d01) / cnorm(a))).toBeLessThanOrEqual(1e-15);
    const zero = ctensor([4, 3, 3]);
    expect(relativeError(zero, zero)).toBe(0);
    expect(relativeError(a, zero)).toBe(Infinity);
    expect(() => relativeError(a, ctensor([4, 9]))).toThrow(errorOf("relativeError"));
  });

  it("cslice then csetSlice round-trips; cslice returns a copy", () => {
    const next = lcg(25);
    const t = randCTensor(next, [3, 4, 5]);
    const u = ctensor([3, 4, 5]);
    for (let i = 0; i < 3; i++) {
      const s = cslice(t, i);
      expect([...s.shape]).toEqual([4, 5]);
      csetSlice(u, i, s);
    }
    expect(Array.from(u.re)).toEqual(Array.from(t.re));
    expect(Array.from(u.im)).toEqual(Array.from(t.im));
    const s0 = cslice(t, 0);
    const before = t.re[0];
    s0.re[0] = before + 1;
    expect(t.re[0]).toBe(before);
    expect(() => csetSlice(u, 0, ctensor([5, 4]))).toThrow(errorOf("csetSlice"));
  });

  it("coffset, cget and cset follow row-major order", () => {
    const t = ctensor([2, 3, 4]);
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 3; j++)
        for (let k = 0; k < 4; k++) {
          const off = (i * 3 + j) * 4 + k;
          expect(coffset(t, i, j, k)).toBe(off);
          cset(t, [i, j, k], off + 0.5, -off);
          expect(t.re[off]).toBe(off + 0.5);
          expect(t.im[off]).toBe(-off);
          const v = cget(t, i, j, k);
          expect(v.re).toBe(off + 0.5);
          expect(v.im).toBe(-off);
        }
    // im defaults to 0.
    cset(t, [1, 2, 3], 7);
    expect(cget(t, 1, 2, 3)).toEqual({ re: 7, im: 0 });
  });

  it("toComplex / realPart / imagPart and rmatFromRows / rmatToRows round-trip", () => {
    const rows = [
      [1.5, -2, 3],
      [4, 5.25, -6],
    ];
    const m = rmatFromRows(rows);
    expect([m.rows, m.cols]).toEqual([2, 3]);
    expect(rmatToRows(m)).toEqual(rows);
    const c = toComplex(m);
    expect([...c.shape]).toEqual([2, 3]);
    expect(Array.from(c.im)).toEqual([0, 0, 0, 0, 0, 0]);
    const r = realPart(c);
    expect([r.rows, r.cols]).toEqual([2, 3]);
    expect(Array.from(r.data)).toEqual(Array.from(m.data));
    const z = ctensor([2, 2], [1, 2, 3, 4], [5, 6, 7, 8]);
    expect(rmatToRows(realPart(z))).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(rmatToRows(imagPart(z))).toEqual([
      [5, 6],
      [7, 8],
    ]);
  });

  it("section 0 element-wise helpers: ctensor, ceye, cclone, ctranspose, cconj, cadd, csub, cscale, cabs", () => {
    const re = [1, -2, 3, 0.5, 6, -1];
    const im = [0.25, 4, -3, 2, 0, 1];
    const srcRe = Float64Array.from(re);
    const a = ctensor([2, 3], srcRe, im);
    srcRe[0] = 99; // ctensor copies its inputs
    expect(Array.from(a.re)).toEqual(re);
    expect(Array.from(ctensor([2, 2]).re)).toEqual([0, 0, 0, 0]);
    expect(Array.from(ctensor([2, 2]).im)).toEqual([0, 0, 0, 0]);
    expect(() => ctensor([2, 2], [1, 2, 3])).toThrow(errorOf("ctensor"));

    const e = ceye(3);
    expect([...e.shape]).toEqual([3, 3]);
    expect(Array.from(e.re)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(Array.from(e.im)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);

    const cl = cclone(a);
    expect(Array.from(cl.re)).toEqual(re);
    expect(Array.from(cl.im)).toEqual(im);
    cl.re[1] = 42;
    expect(a.re[1]).toBe(-2);

    const tr = ctranspose(a);
    expect([...tr.shape]).toEqual([3, 2]);
    expect(Array.from(tr.re)).toEqual([1, 0.5, -2, 6, 3, -1]);
    expect(Array.from(tr.im)).toEqual([0.25, 2, 4, 0, -3, 1]);

    const cj = cconj(a);
    expect(Array.from(cj.re)).toEqual(re);
    expect(Array.from(cj.im)).toEqual(im.map((v) => -v));

    const s = cadd(a, cj);
    expect(Array.from(s.re)).toEqual(re.map((v) => 2 * v));
    expect(Array.from(s.im)).toEqual([0, 0, 0, 0, 0, 0]);
    const dd = csub(a, cj);
    expect(Array.from(dd.re)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(Array.from(dd.im)).toEqual(im.map((v) => 2 * v));
    expect(() => cadd(a, ctensor([3, 2]))).toThrow(errorOf("cadd"));

    const sc = cscale(a, 0.5, -2);
    const wantRe = re.map((v, i) => v * 0.5 - im[i] * -2);
    const wantIm = re.map((v, i) => v * -2 + im[i] * 0.5);
    expect(relC(sc, { re: wantRe, im: wantIm })).toBeLessThanOrEqual(1e-15);
    const sr = cscale(a, 3);
    expect(relC(sr, { re: re.map((v) => 3 * v), im: im.map((v) => 3 * v) })).toBeLessThanOrEqual(1e-15);

    const ab = cabs(a);
    expect(ab).toBeInstanceOf(Float64Array);
    expect(relArr(ab, re.map((v, i) => Math.hypot(v, im[i])))).toBeLessThanOrEqual(1e-15);
    expect(maxAbsDiff(ab, re.map((v, i) => Math.hypot(v, im[i])))).toBeLessThanOrEqual(1e-15);

    // Pure: the operand is unchanged by every helper above.
    expect(Array.from(a.re)).toEqual(re);
    expect(Array.from(a.im)).toEqual(im);
  });
});
