import { describe, expect, it } from "vitest";
import { createFft, fft, fftFreqs, ifft, irfft, nextPow2, rfft, rfftFreqs } from "./fft";
import { getWindow } from "./window";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

/** Direct O(n^2) DFT, numpy sign convention. */
function dft(re: Float64Array, im: Float64Array): { re: Float64Array; im: Float64Array } {
  const n = re.length;
  const or = new Float64Array(n);
  const oi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let j = 0; j < n; j++) {
      const ang = (-2 * Math.PI * ((j * k) % n)) / n;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      sr += re[j] * c - im[j] * s;
      si += re[j] * s + im[j] * c;
    }
    or[k] = sr;
    oi[k] = si;
  }
  return { re: or, im: oi };
}

function rel(a: { re: ArrayLike<number>; im: ArrayLike<number> }, b: { re: ArrayLike<number>; im: ArrayLike<number> }): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    num += (a.re[i] - b.re[i]) ** 2 + (a.im[i] - b.im[i]) ** 2;
    den += b.re[i] ** 2 + b.im[i] ** 2;
  }
  return Math.sqrt(num / den);
}

function randC(next: () => number, n: number) {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = next();
    im[i] = next();
  }
  return { shape: [n], re, im };
}

describe("fft", () => {
  for (const n of [1, 2, 3, 8, 125, 500, 1024]) {
    it(`matches a direct DFT, round-trips and satisfies Parseval, n = ${n}`, () => {
      const x = randC(lcg(n), n);
      const X = fft(x);
      expect(X.shape).toEqual([n]);
      if (n <= 500) expect(rel(X, dft(x.re, x.im))).toBeLessThanOrEqual(1e-12);
      expect(rel(ifft(X), x)).toBeLessThanOrEqual(1e-13);
      let ex = 0;
      let eX = 0;
      for (let j = 0; j < n; j++) {
        ex += x.re[j] ** 2 + x.im[j] ** 2;
        eX += X.re[j] ** 2 + X.im[j] ** 2;
      }
      expect(Math.abs(ex - eX / n) / ex).toBeLessThanOrEqual(1e-13);
    });
  }

  it("a single complex exponential lands in one bin with value n", () => {
    for (const n of [12, 64, 99]) {
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        re[j] = Math.cos((2 * Math.PI * 5 * j) / n);
        im[j] = Math.sin((2 * Math.PI * 5 * j) / n);
      }
      const X = fft({ shape: [n], re, im });
      for (let k = 0; k < n; k++) {
        const want = k === 5 ? n : 0;
        expect(Math.hypot(X.re[k] - want, X.im[k])).toBeLessThanOrEqual(1e-11 * n);
      }
    }
  });

  it("anchor: fft([0..7]) bin 1", () => {
    const X = fft({ shape: [8], re: Float64Array.of(0, 1, 2, 3, 4, 5, 6, 7), im: new Float64Array(8) });
    expect(X.re[1]).toBeCloseTo(-4, 13);
    expect(X.im[1]).toBeCloseTo(9.65685424949238, 13);
  });

  it("plan in place equals fft exactly and is repeatable; inverse restores", () => {
    for (const n of [7, 16, 500]) {
      const x = randC(lcg(3 * n), n);
      const want = fft(x);
      const plan = createFft(n);
      for (let rep = 0; rep < 3; rep++) {
        const re = Float64Array.from(x.re);
        const im = Float64Array.from(x.im);
        plan.forward(re, im);
        expect(Array.from(re)).toEqual(Array.from(want.re));
        expect(Array.from(im)).toEqual(Array.from(want.im));
        plan.inverse(re, im);
        expect(rel({ re, im }, x)).toBeLessThanOrEqual(1e-13);
      }
      expect(() => plan.forward(new Float64Array(n + 1), new Float64Array(n + 1))).toThrow(/^foundation\.createFft: /);
    }
  });

  it("rfft and irfft for even and odd n; inputs unchanged", () => {
    for (const n of [1, 2, 8, 9, 125, 500]) {
      const next = lcg(n + 11);
      const x = Array.from({ length: n }, next);
      const copy = [...x];
      const X = rfft(x);
      expect(X.shape).toEqual([Math.floor(n / 2) + 1]);
      const full = fft({ shape: [n], re: Float64Array.from(x), im: new Float64Array(n) });
      for (let k = 0; k < X.shape[0]; k++) {
        expect(X.re[k]).toBe(full.re[k]);
        expect(X.im[k]).toBe(full.im[k]);
      }
      const back = irfft(X, n);
      let err = 0;
      let den = 0;
      for (let j = 0; j < n; j++) {
        err += (back[j] - x[j]) ** 2;
        den += x[j] ** 2;
      }
      expect(Math.sqrt(err / den)).toBeLessThanOrEqual(1e-13);
      expect(x).toEqual(copy);
    }
    expect(() => irfft({ shape: [4], re: new Float64Array(4), im: new Float64Array(4) }, 8)).toThrow(/^foundation\.irfft: /);
  });

  it("frequencies and nextPow2", () => {
    expect(Array.from(fftFreqs(8, 125))).toEqual([0, 15.625, 31.25, 46.875, -62.5, -46.875, -31.25, -15.625]);
    expect(Array.from(fftFreqs(5, 5))).toEqual([0, 1, 2, -2, -1]);
    expect(Array.from(rfftFreqs(9, 9))).toEqual([0, 1, 2, 3, 4]);
    expect([1, 2, 3, 1000, 1024, 1025].map(nextPow2)).toEqual([1, 2, 4, 1024, 1024, 2048]);
  });

  it("bad input throws", () => {
    expect(() => createFft(0)).toThrow(/^foundation\.createFft: /);
    expect(() => createFft(2.5)).toThrow(/^foundation\.createFft: /);
    expect(() => fft({ shape: [2, 2], re: new Float64Array(4), im: new Float64Array(4) })).toThrow(/^foundation\.fft: /);
    expect(() => fft({ shape: [0], re: new Float64Array(0), im: new Float64Array(0) })).toThrow(/^foundation\.fft: /);
    expect(() => rfft([])).toThrow(/^foundation\.rfft: /);
  });
});

describe("getWindow", () => {
  it("hann anchor, symmetric form, special cases", () => {
    const anchor = [0, 0.1464466094067262, 0.5, 0.8535533905932737, 1, 0.8535533905932737, 0.5, 0.1464466094067262];
    const w = getWindow("hann", 8);
    for (let k = 0; k < 8; k++) expect(Math.abs(w[k] - anchor[k])).toBeLessThanOrEqual(1e-15);
    const s = getWindow("hann", 9, { periodic: false });
    for (let k = 0; k < 9; k++) expect(Math.abs(s[k] - s[8 - k])).toBeLessThanOrEqual(1e-15);
    expect(s[0]).toBe(0);
    expect(s[4]).toBe(1);
    expect(Array.from(getWindow("rect", 5))).toEqual([1, 1, 1, 1, 1]);
    expect(Array.from(getWindow("blackman", 1))).toEqual([1]);
    expect(Math.abs(getWindow("hamming", 4)[0] - 0.08)).toBeLessThanOrEqual(1e-16);
    expect(Math.abs(getWindow("blackman", 4, { periodic: false })[0])).toBeLessThanOrEqual(1e-16);
    expect(() => getWindow("bogus" as "hann", 8)).toThrow(/^foundation\.getWindow: /);
    expect(() => getWindow("hann", -1)).toThrow(/^foundation\.getWindow: /);
  });
});
