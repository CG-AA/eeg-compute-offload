// F-13 FFT values, F-14 FFT conventions, F-15 windows, F-18 white-noise density (plan 6.3).
import { describe, expect, it } from "vitest";
import type { CTensor } from "../../../src/contracts";
import {
  createFft,
  createRng,
  ctensor,
  fft,
  fftFreqs,
  getWindow,
  ifft,
  irfft,
  nextPow2,
  rfft,
  rfftFreqs,
} from "../../../src/foundation";
import type { WindowKind } from "../../../src/foundation";
import { errorOf, fftFixture, fromJC, lcg, maxAbsDiff, randCTensor, relArr, relC, relTensor } from "./helpers";

describe("F-13 FFT values (protects E1)", () => {
  it("fft and ifft(fft(x)) against every fft fixture case to 1e-12", () => {
    const fx = fftFixture();
    expect(fx.fft.map((c) => c.n)).toEqual([1, 2, 8, 64, 3, 5, 12, 125, 500, 1000]);
    for (const c of fx.fft) {
      const x = fromJC(c.x);
      const reCopy = Float64Array.from(x.re);
      const X = fft(x);
      expect([...X.shape], `n=${c.n} shape`).toEqual([c.n]);
      expect(relTensor(X, fromJC(c.X)), `fft n=${c.n}`).toBeLessThanOrEqual(1e-12);
      expect(relTensor(ifft(X), x), `ifft(fft) n=${c.n}`).toBeLessThanOrEqual(1e-12);
      expect(x.re, `n=${c.n} input unchanged`).toEqual(reCopy);
    }
  });

  it("rfft and irfft(rfft(x), n) against every rfft fixture case to 1e-12, even and odd n", () => {
    const fx = fftFixture();
    expect(fx.rfft.map((c) => c.n)).toEqual([8, 9, 500]);
    for (const c of fx.rfft) {
      const X = rfft(c.x);
      expect([...X.shape], `n=${c.n} shape`).toEqual([Math.floor(c.n / 2) + 1]);
      expect(relTensor(X, fromJC(c.X)), `rfft n=${c.n}`).toBeLessThanOrEqual(1e-12);
      const back = irfft(X, c.n);
      expect(back).toBeInstanceOf(Float64Array);
      expect(relArr(back, c.x), `irfft n=${c.n}`).toBeLessThanOrEqual(1e-12);
    }
  });

  it("fftFreqs and rfftFreqs equal the fixtures to 1e-15", () => {
    const fx = fftFixture();
    expect(fx.fftfreq.map((c) => c.n)).toEqual([8, 9]);
    expect(fx.rfftfreq.map((c) => c.n)).toEqual([8, 9]);
    for (const c of fx.fftfreq) expect(relArr(fftFreqs(c.n, c.fs), c.f), `fftFreqs n=${c.n}`).toBeLessThanOrEqual(1e-15);
    for (const c of fx.rfftfreq) expect(relArr(rfftFreqs(c.n, c.fs), c.f), `rfftFreqs n=${c.n}`).toBeLessThanOrEqual(1e-15);
  });

  it("fft of [0..7], bin 1 equals -4 + 9.65685424949238i to 1e-13", () => {
    const X = fft(ctensor([8], [0, 1, 2, 3, 4, 5, 6, 7], new Float64Array(8)));
    expect(Math.abs(X.re[1] - -4)).toBeLessThanOrEqual(1e-13);
    expect(Math.abs(X.im[1] - 9.65685424949238)).toBeLessThanOrEqual(1e-13);
  });
});

function scaleC(x: CTensor, ar: number, ai: number): { re: Float64Array; im: Float64Array } {
  return {
    re: x.re.map((v, i) => ar * v - ai * x.im[i]),
    im: x.im.map((v, i) => ar * v + ai * x.re[i]),
  };
}

describe("F-14 FFT conventions (protects E1, units rule 6)", () => {
  for (const n of [16, 500]) {
    it(`a single complex exponential exp(2 pi i 3 j / ${n}) lands in bin 3 with value n`, () => {
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        re[j] = Math.cos((2 * Math.PI * 3 * j) / n);
        im[j] = Math.sin((2 * Math.PI * 3 * j) / n);
      }
      const X = fft(ctensor([n], re, im));
      expect(Math.hypot(X.re[3] - n, X.im[3]) / n).toBeLessThanOrEqual(1e-10);
      for (let k = 0; k < n; k++) {
        if (k === 3) continue;
        expect(Math.hypot(X.re[k], X.im[k]), `bin ${k}`).toBeLessThanOrEqual(1e-10 * n);
      }
    });
  }

  for (const n of [64, 125]) {
    it(`Parseval and linearity, n = ${n}`, () => {
      const next = lcg(40 + n);
      const x = randCTensor(next, [n]);
      const y = randCTensor(next, [n]);
      const X = fft(x);
      const Y = fft(y);
      let ex = 0;
      let eX = 0;
      for (let j = 0; j < n; j++) {
        ex += x.re[j] ** 2 + x.im[j] ** 2;
        eX += X.re[j] ** 2 + X.im[j] ** 2;
      }
      expect(Math.abs(ex - eX / n) / ex).toBeLessThanOrEqual(1e-12);
      // fft(alpha x + beta y) = alpha X + beta Y with complex alpha, beta.
      const ax = scaleC(x, 0.7, -0.2);
      const by = scaleC(y, -1.3, 0.45);
      const z = ctensor(
        [n],
        ax.re.map((v, i) => v + by.re[i]),
        ax.im.map((v, i) => v + by.im[i]),
      );
      const aX = scaleC(X, 0.7, -0.2);
      const bY = scaleC(Y, -1.3, 0.45);
      const want = { re: aX.re.map((v, i) => v + bY.re[i]), im: aX.im.map((v, i) => v + bY.im[i]) };
      expect(relC(fft(z), want)).toBeLessThanOrEqual(1e-13);
    });
  }

  for (const n of [1, 64, 125]) {
    it(`createFft(${n}): in-place forward equals fft exactly; inverse restores; reuse is repeatable`, () => {
      const next = lcg(50 + n);
      const x = randCTensor(next, [n]);
      const plan = createFft(n);
      expect(plan.n).toBe(n);
      const want = fft(x);
      let first: { re: number[]; im: number[] } | undefined;
      for (let rep = 0; rep < 3; rep++) {
        const re = Float64Array.from(x.re);
        const im = Float64Array.from(x.im);
        plan.forward(re, im);
        expect(Array.from(re), `forward re, rep ${rep}`).toEqual(Array.from(want.re));
        expect(Array.from(im), `forward im, rep ${rep}`).toEqual(Array.from(want.im));
        if (!first) first = { re: Array.from(re), im: Array.from(im) };
        else {
          expect(Array.from(re)).toEqual(first.re);
          expect(Array.from(im)).toEqual(first.im);
        }
        plan.inverse(re, im);
        expect(relC({ re, im }, x), `inverse after forward, rep ${rep}`).toBeLessThanOrEqual(1e-12);
      }
    });
  }

  it("nextPow2 and bad plan lengths", () => {
    expect([1, 2, 3, 1000, 1024].map(nextPow2)).toEqual([1, 2, 4, 1024, 1024]);
    expect(() => createFft(0)).toThrow(errorOf("createFft"));
    expect(() => createFft(2.5)).toThrow(errorOf("createFft"));
  });
});

describe("F-15 windows (protects E1)", () => {
  it("every window fixture case to 1e-14 absolute", () => {
    const fx = fftFixture();
    expect(fx.windows.length).toBe(12);
    for (const c of fx.windows) {
      const w = getWindow(c.kind as WindowKind, c.n, { periodic: c.periodic });
      expect(w).toBeInstanceOf(Float64Array);
      expect(maxAbsDiff(w, c.w), `${c.kind} n=${c.n} periodic=${c.periodic}`).toBeLessThanOrEqual(1e-14);
    }
  });

  it("default is periodic; rect is ones; n = 1 gives [1]; unknown kind throws; hann(8) anchor", () => {
    for (const kind of ["rect", "hann", "hamming", "blackman"] as const)
      for (const n of [5, 8, 9])
        expect(Array.from(getWindow(kind, n)), `${kind} ${n}`).toEqual(Array.from(getWindow(kind, n, { periodic: true })));
    expect(Array.from(getWindow("rect", 5))).toEqual([1, 1, 1, 1, 1]);
    expect(Array.from(getWindow("hann", 1))).toEqual([1]);
    expect(() => getWindow("bogus" as WindowKind, 8)).toThrow(errorOf("getWindow"));
    const anchor = [0, 0.1464466094067262, 0.5, 0.8535533905932737, 1, 0.8535533905932737, 0.5, 0.1464466094067262];
    expect(maxAbsDiff(getWindow("hann", 8), anchor)).toBeLessThanOrEqual(1e-14);
  });
});

describe("F-18 white-noise density (protects units rule 6, E1)", () => {
  it("Hann periodogram of white noise (sd 3, fs 1000) averages to s^2 / fs within 2%; two-sided integral is s^2 within 2%", () => {
    const s = 3;
    const fs = 1000;
    const n = 4096;
    const segments = 64;
    const rng = createRng(99);
    const w = getWindow("hann", n);
    let sw2 = 0;
    for (let j = 0; j < n; j++) sw2 += w[j] * w[j];
    const plan = createFft(n);
    const p = new Float64Array(n); // P per bin, averaged over segments
    const seg = new Float64Array(n);
    for (let g = 0; g < segments; g++) {
      rng.fillNormal(seg, 0, s);
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let j = 0; j < n; j++) re[j] = seg[j] * w[j];
      plan.forward(re, im);
      for (let k = 0; k < n; k++) p[k] += (re[k] * re[k] + im[k] * im[k]) / (fs * sw2) / segments;
    }
    let meanP = 0;
    for (let k = 1; k <= 2047; k++) meanP += p[k];
    meanP /= 2047;
    const want = (s * s) / fs;
    expect(want).toBeCloseTo(0.009, 15);
    expect(Math.abs(meanP - want) / want).toBeLessThanOrEqual(0.02);
    let integral = 0;
    for (let k = 0; k < n; k++) integral += (p[k] * fs) / n;
    expect(Math.abs(integral - s * s) / (s * s)).toBeLessThanOrEqual(0.02);
  });
});
