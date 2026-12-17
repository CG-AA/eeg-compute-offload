// Seeded random numbers: xoshiro128** (Blackman and Vigna 2018) with Box-Muller normals.
// All integer steps are 32-bit; the Python mirror in oracle/foundation_fixtures.py reproduces the
// stream bit for bit (integers, uniforms) and to rounding (normals). See docs/plans/foundation.md, 4.11.

export interface Rng {
  /** Uniform in [0, 1), 53 bits. */
  uniform(): number;
  /** Standard normal. */
  normal(): number;
  /** Integer in [0, n), 1 <= n <= 2^32. */
  int(n: number): number;
  /** Same stream as repeated uniform(); returns `out`. */
  fillUniform(out: Float64Array, lo?: number, hi?: number): Float64Array;
  /** Same stream as repeated normal(); returns `out`. */
  fillNormal(out: Float64Array, mean?: number, sd?: number): Float64Array;
  /** Independent child stream. Depends only on this stream's creation state and `key`; does not advance this one. */
  fork(key: number): Rng;
}

const GOLDEN = 0x9e3779b9;
const TWO_POW_32 = 4294967296;

function rotl(x: number, k: number): number {
  return (x << k) | (x >>> (32 - k));
}

function mix32(z: number): number {
  z = (z + GOLDEN) | 0;
  z ^= z >>> 16;
  z = Math.imul(z, 0x21f0aaad);
  z ^= z >>> 15;
  z = Math.imul(z, 0x735a2d97);
  z ^= z >>> 15;
  return z >>> 0;
}

class Xoshiro128 implements Rng {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;
  private readonly root: readonly [number, number, number, number];
  private cached = 0;
  private hasCached = false;

  constructor(w0: number, w1: number, w2: number, w3: number) {
    if ((w0 | w1 | w2 | w3) === 0) w0 = 1;
    this.root = [w0 >>> 0, w1 >>> 0, w2 >>> 0, w3 >>> 0];
    this.s0 = w0 | 0;
    this.s1 = w1 | 0;
    this.s2 = w2 | 0;
    this.s3 = w3 | 0;
  }

  /** Next 32-bit output, as a signed int32 (callers use >>> where they need the unsigned value). */
  private next(): number {
    const s1 = this.s1;
    const r = Math.imul(rotl(Math.imul(s1, 5), 7), 9);
    const t = s1 << 9;
    this.s2 ^= this.s0;
    this.s3 ^= s1;
    this.s1 = s1 ^ this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);
    return r;
  }

  uniform(): number {
    const a = this.next() >>> 5;
    const b = this.next() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }

  normal(): number {
    if (this.hasCached) {
      this.hasCached = false;
      return this.cached;
    }
    const u1 = 1 - this.uniform();
    const u2 = this.uniform();
    const r = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    this.cached = r * Math.sin(theta);
    this.hasCached = true;
    return r * Math.cos(theta);
  }

  int(n: number): number {
    if (!Number.isInteger(n) || n < 1 || n > TWO_POW_32) throw new Error(`foundation.createRng: int(n) needs an integer 1 <= n <= 2^32, got ${n}`);
    return Math.floor(this.uniform() * n);
  }

  fillUniform(out: Float64Array, lo = 0, hi = 1): Float64Array {
    const span = hi - lo;
    for (let i = 0; i < out.length; i++) out[i] = lo + span * this.uniform();
    return out;
  }

  fillNormal(out: Float64Array, mean = 0, sd = 1): Float64Array {
    for (let i = 0; i < out.length; i++) out[i] = mean + sd * this.normal();
    return out;
  }

  fork(key: number): Rng {
    if (!Number.isInteger(key) || key < 0 || key > TWO_POW_32 - 1)
      throw new Error(`foundation.createRng: fork key must be an integer 0 <= key <= 2^32 - 1, got ${key}`);
    const k = Math.imul(key + 1, 0x9e3779b1);
    const r = this.root;
    return new Xoshiro128(mix32(r[0] ^ k), mix32(r[1] ^ rotl(k, 8)), mix32(r[2] ^ rotl(k, 16)), mix32(r[3] ^ rotl(k, 24)));
  }
}

/** A seeded generator. `seed` must be an integer with 0 <= seed <= 2^53 - 1. */
export function createRng(seed: number): Rng {
  if (!Number.isInteger(seed) || seed < 0 || seed > Number.MAX_SAFE_INTEGER)
    throw new Error(`foundation.createRng: seed must be an integer 0 <= seed <= 2^53 - 1, got ${seed}`);
  const lo = seed % TWO_POW_32;
  const hi = Math.floor(seed / TWO_POW_32);
  let h = lo ^ Math.imul(hi + GOLDEN, 0x85ebca6b);
  const w: number[] = [];
  for (let i = 0; i < 4; i++) {
    h = (h + GOLDEN) | 0;
    w.push(mix32(h));
  }
  return new Xoshiro128(w[0], w[1], w[2], w[3]);
}
