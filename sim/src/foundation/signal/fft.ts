// FFT for any length: fft.js (radix-4) for powers of two, Bluestein on top of it for the rest.
// Convention as numpy: X[k] = sum_j x[j] exp(-2 pi i j k / n); the inverse includes 1/n.
// See docs/plans/foundation.md, section 4.10.
import FFT from "fft.js";
import type { CTensor } from "../../contracts";

/** An FFT of one length. `forward` and `inverse` work in place; `inverse` includes 1/n. Not re-entrant. */
export interface FftPlan {
  readonly n: number;
  forward(re: Float64Array, im: Float64Array): void;
  inverse(re: Float64Array, im: Float64Array): void;
}

type Kernel = (re: Float64Array, im: Float64Array) => void;

function isPow2(n: number): boolean {
  return n >= 1 && (n & (n - 1)) === 0;
}

/** Smallest power of two >= n (1 for n <= 1). */
export function nextPow2(n: number): number {
  if (!Number.isFinite(n)) throw new Error(`foundation.nextPow2: n must be finite, got ${n}`);
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** Forward transform of a power-of-two length n >= 2 through fft.js, in place on split arrays. */
function pow2Kernel(n: number): Kernel {
  const f = new FFT(n);
  const input = new Float64Array(2 * n);
  const output = new Float64Array(2 * n);
  return (re, im) => {
    for (let k = 0; k < n; k++) {
      input[2 * k] = re[k];
      input[2 * k + 1] = im[k];
    }
    f.transform(output, input);
    for (let k = 0; k < n; k++) {
      re[k] = output[2 * k];
      im[k] = output[2 * k + 1];
    }
  };
}

/** Forward transform of any length n >= 3 by Bluestein's chirp-z algorithm on a power-of-two core. */
function bluesteinKernel(n: number): Kernel {
  const m = nextPow2(2 * n - 1);
  const f = new FFT(m);
  // Chirp w[k] = exp(-i pi (k^2 mod 2n) / n); the reduction keeps the angle accurate for large k.
  const wr = new Float64Array(n);
  const wi = new Float64Array(n);
  const twoN = 2 * n;
  for (let k = 0; k < n; k++) {
    const ang = (-Math.PI * ((k * k) % twoN)) / n;
    wr[k] = Math.cos(ang);
    wi[k] = Math.sin(ang);
  }
  // Bhat = FFT_m(b), b[0] = 1, b[k] = b[m - k] = conj(w[k]) for k = 1..n-1, zero elsewhere.
  const b = new Float64Array(2 * m);
  b[0] = 1;
  for (let k = 1; k < n; k++) {
    b[2 * k] = wr[k];
    b[2 * k + 1] = -wi[k];
    b[2 * (m - k)] = wr[k];
    b[2 * (m - k) + 1] = -wi[k];
  }
  const bhat = new Float64Array(2 * m);
  f.transform(bhat, b);
  const a = new Float64Array(2 * m);
  const spec = new Float64Array(2 * m);
  return (re, im) => {
    a.fill(0);
    for (let k = 0; k < n; k++) {
      const xr = re[k];
      const xi = im[k];
      a[2 * k] = xr * wr[k] - xi * wi[k];
      a[2 * k + 1] = xr * wi[k] + xi * wr[k];
    }
    f.transform(spec, a);
    for (let k = 0; k < m; k++) {
      const sr = spec[2 * k];
      const si = spec[2 * k + 1];
      const br = bhat[2 * k];
      const bi = bhat[2 * k + 1];
      spec[2 * k] = sr * br - si * bi;
      spec[2 * k + 1] = sr * bi + si * br;
    }
    f.inverseTransform(a, spec); // includes 1/m
    for (let k = 0; k < n; k++) {
      const cr = a[2 * k];
      const ci = a[2 * k + 1];
      re[k] = cr * wr[k] - ci * wi[k];
      im[k] = cr * wi[k] + ci * wr[k];
    }
  };
}

function checkLength(fn: string, n: number): void {
  if (!Number.isInteger(n) || n < 1) throw new Error(`foundation.${fn}: length must be an integer >= 1, got ${n}`);
}

/** A plan for transforms of length n (any integer n >= 1). */
export function createFft(n: number): FftPlan {
  checkLength("createFft", n);
  const kernel: Kernel = n === 1 ? () => {} : isPow2(n) ? pow2Kernel(n) : bluesteinKernel(n);
  const check = (fn: string, re: Float64Array, im: Float64Array): void => {
    if (re.length !== n || im.length !== n)
      throw new Error(`foundation.createFft: ${fn} needs two arrays of length ${n}, got ${re.length} and ${im.length}`);
  };
  return {
    n,
    forward(re, im) {
      check("forward", re, im);
      kernel(re, im);
    },
    inverse(re, im) {
      check("inverse", re, im);
      // ifft(x) = swap(fft(swap(x))) / n, swap exchanging real and imaginary parts.
      kernel(im, re);
      const s = 1 / n;
      for (let k = 0; k < n; k++) {
        re[k] *= s;
        im[k] *= s;
      }
    },
  };
}

function rank1(fn: string, x: CTensor): number {
  if (x.shape.length !== 1) throw new Error(`foundation.${fn}: input must have rank 1, got shape [${x.shape.join(", ")}]`);
  const n = x.shape[0];
  if (x.re.length !== n || x.im.length !== n)
    throw new Error(`foundation.${fn}: re and im must have length ${n}, got ${x.re.length} and ${x.im.length}`);
  checkLength(fn, n);
  return n;
}

/** Discrete Fourier transform of a rank-1 tensor (numpy.fft.fft). */
export function fft(x: CTensor): CTensor {
  const n = rank1("fft", x);
  const re = Float64Array.from(x.re);
  const im = Float64Array.from(x.im);
  createFft(n).forward(re, im);
  return { shape: [n], re, im };
}

/** Inverse transform of a rank-1 tensor, including 1/n (numpy.fft.ifft). */
export function ifft(x: CTensor): CTensor {
  const n = rank1("ifft", x);
  const re = Float64Array.from(x.re);
  const im = Float64Array.from(x.im);
  createFft(n).inverse(re, im);
  return { shape: [n], re, im };
}

/** Transform of a real signal, bins 0..floor(n/2) (numpy.fft.rfft). */
export function rfft(x: ArrayLike<number>): CTensor {
  const n = x.length;
  checkLength("rfft", n);
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  createFft(n).forward(re, im);
  const h = Math.floor(n / 2) + 1;
  return { shape: [h], re: re.slice(0, h), im: im.slice(0, h) };
}

/** Real signal of length n from its half spectrum, which must have floor(n/2) + 1 bins (numpy.fft.irfft). */
export function irfft(x: CTensor, n: number): Float64Array {
  checkLength("irfft", n);
  const h = Math.floor(n / 2) + 1;
  if (x.shape.length !== 1 || x.shape[0] !== h || x.re.length !== h || x.im.length !== h)
    throw new Error(`foundation.irfft: input must have shape [${h}] for n = ${n}, got [${x.shape.join(", ")}]`);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < h && k < n; k++) {
    re[k] = x.re[k];
    im[k] = x.im[k];
  }
  for (let k = h; k < n; k++) {
    re[k] = x.re[n - k];
    im[k] = -x.im[n - k];
  }
  createFft(n).inverse(re, im);
  return re;
}

function checkFreqArgs(fn: string, n: number, fs: number): void {
  checkLength(fn, n);
  if (!Number.isFinite(fs) || fs <= 0) throw new Error(`foundation.${fn}: fs must be finite and > 0, got ${fs}`);
}

/** Bin frequencies of an n-point transform at sampling rate fs (numpy.fft.fftfreq(n, 1/fs)). */
export function fftFreqs(n: number, fs: number): Float64Array {
  checkFreqArgs("fftFreqs", n, fs);
  const out = new Float64Array(n);
  const half = Math.ceil(n / 2);
  for (let k = 0; k < n; k++) out[k] = ((k < half ? k : k - n) * fs) / n;
  return out;
}

/** Bin frequencies of an n-point real transform (numpy.fft.rfftfreq(n, 1/fs)). */
export function rfftFreqs(n: number, fs: number): Float64Array {
  checkFreqArgs("rfftFreqs", n, fs);
  const h = Math.floor(n / 2) + 1;
  const out = new Float64Array(h);
  for (let k = 0; k < h; k++) out[k] = (k * fs) / n;
  return out;
}
