// Helpers for the contract's complex tensor type. See docs/plans/foundation.md, 3.2 and 4.3.
import type { CTensor } from "../../contracts";
import { checkCTensor, checkDim, checkRMatrix, fail, sameShape, shapeSize } from "./internal-check";
import type { Complex, RMatrix } from "./types";

function make(shape: readonly number[], re: Float64Array, im: Float64Array): CTensor {
  return { shape: shape.slice(), re, im };
}

/** Tensor of zeros, or copies of `re` and `im` (each of length product(shape); `im` may be omitted). */
export function ctensor(shape: readonly number[], re?: ArrayLike<number>, im?: ArrayLike<number>): CTensor {
  const size = shapeSize("ctensor", shape);
  const r = new Float64Array(size);
  const i = new Float64Array(size);
  if (re !== undefined) {
    if (re.length !== size) fail("ctensor", `re has length ${re.length}, expected ${size} for shape [${shape.join(", ")}]`);
    for (let k = 0; k < size; k++) r[k] = re[k];
  }
  if (im !== undefined) {
    if (im.length !== size) fail("ctensor", `im has length ${im.length}, expected ${size} for shape [${shape.join(", ")}]`);
    for (let k = 0; k < size; k++) i[k] = im[k];
  }
  return make(shape, r, i);
}

/** n x n complex identity. */
export function ceye(n: number): CTensor {
  checkDim("ceye", n, "n");
  const re = new Float64Array(n * n);
  for (let i = 0; i < n; i++) re[i * n + i] = 1;
  return make([n, n], re, new Float64Array(n * n));
}

/** Real matrix as a complex tensor [rows, cols] with zero imaginary part. */
export function toComplex(a: RMatrix): CTensor {
  checkRMatrix("toComplex", a);
  return make([a.rows, a.cols], Float64Array.from(a.data), new Float64Array(a.data.length));
}

function rank2(fn: string, t: CTensor): void {
  checkCTensor(fn, t);
  if (t.shape.length !== 2) fail(fn, `tensor must have rank 2, got shape [${t.shape.join(", ")}]`);
}

/** Real part of a rank-2 tensor. */
export function realPart(t: CTensor): RMatrix {
  rank2("realPart", t);
  return { rows: t.shape[0], cols: t.shape[1], data: Float64Array.from(t.re) };
}

/** Imaginary part of a rank-2 tensor. */
export function imagPart(t: CTensor): RMatrix {
  rank2("imagPart", t);
  return { rows: t.shape[0], cols: t.shape[1], data: Float64Array.from(t.im) };
}

export function cclone(t: CTensor): CTensor {
  checkCTensor("cclone", t);
  return make(t.shape, Float64Array.from(t.re), Float64Array.from(t.im));
}

function offsetOf(fn: string, t: CTensor, index: readonly number[]): number {
  const shape = t.shape;
  if (index.length !== shape.length) fail(fn, `index has ${index.length} entries, tensor has rank ${shape.length}`);
  let off = 0;
  for (let d = 0; d < shape.length; d++) {
    const i = index[d];
    if (!Number.isInteger(i) || i < 0 || i >= shape[d])
      fail(fn, `index [${index.join(", ")}] is out of range for shape [${shape.join(", ")}]`);
    off = off * shape[d] + i;
  }
  return off;
}

/** Flat row-major offset of a full index. */
export function coffset(t: CTensor, ...index: number[]): number {
  return offsetOf("coffset", t, index);
}

export function cget(t: CTensor, ...index: number[]): Complex {
  const off = offsetOf("cget", t, index);
  return { re: t.re[off], im: t.im[off] };
}

/** The one mutator: t[index] = re + i im. */
export function cset(t: CTensor, index: readonly number[], re: number, im = 0): void {
  const off = offsetOf("cset", t, index);
  t.re[off] = re;
  t.im[off] = im;
}

/** Copy of t[i, ...]; rank drops by one. */
export function cslice(t: CTensor, i: number): CTensor {
  checkCTensor("cslice", t);
  if (t.shape.length < 1) fail("cslice", "tensor has rank 0");
  if (!Number.isInteger(i) || i < 0 || i >= t.shape[0]) fail("cslice", `index ${i} is out of range 0..${t.shape[0] - 1}`);
  const rest = t.shape.slice(1);
  const size = shapeSize("cslice", rest);
  const o = i * size;
  return make(rest, t.re.slice(o, o + size), t.im.slice(o, o + size));
}

/** t[i, ...] = src; src.shape must equal t.shape.slice(1). */
export function csetSlice(t: CTensor, i: number, src: CTensor): void {
  checkCTensor("csetSlice", t);
  checkCTensor("csetSlice", src, "src");
  if (t.shape.length < 1) fail("csetSlice", "tensor has rank 0");
  const rest = t.shape.slice(1);
  if (!sameShape(rest, src.shape))
    fail("csetSlice", `src has shape [${src.shape.join(", ")}], expected [${rest.join(", ")}]`);
  if (!Number.isInteger(i) || i < 0 || i >= t.shape[0]) fail("csetSlice", `index ${i} is out of range 0..${t.shape[0] - 1}`);
  const size = src.re.length;
  t.re.set(src.re, i * size);
  t.im.set(src.im, i * size);
}

/**
 * Matrix product over the last two axes: a [..., m, k] times b [..., k, n] -> [..., m, n].
 * Leading shapes must be equal, or one operand has rank exactly 2 and is reused for every leading index.
 */
export function cmatmul(a: CTensor, b: CTensor): CTensor {
  checkCTensor("cmatmul", a, "a");
  checkCTensor("cmatmul", b, "b");
  const ra = a.shape.length;
  const rb = b.shape.length;
  if (ra < 2 || rb < 2) fail("cmatmul", `both operands need rank >= 2, got [${a.shape.join(", ")}] and [${b.shape.join(", ")}]`);
  const m = a.shape[ra - 2];
  const k = a.shape[ra - 1];
  const k2 = b.shape[rb - 2];
  const n = b.shape[rb - 1];
  if (k !== k2) fail("cmatmul", `inner dimensions differ: [${a.shape.join(", ")}] times [${b.shape.join(", ")}]`);
  const la = a.shape.slice(0, ra - 2);
  const lb = b.shape.slice(0, rb - 2);
  let lead: number[];
  if (sameShape(la, lb)) lead = la;
  else if (ra === 2) lead = lb;
  else if (rb === 2) lead = la;
  else fail("cmatmul", `leading shapes differ: [${a.shape.join(", ")}] times [${b.shape.join(", ")}]`);
  const batch = shapeSize("cmatmul", lead);
  const strideA = ra === 2 && la.length !== lead.length ? 0 : m * k;
  const strideB = rb === 2 && lb.length !== lead.length ? 0 : k * n;
  const re = new Float64Array(batch * m * n);
  const im = new Float64Array(batch * m * n);
  const are = a.re;
  const aim = a.im;
  const bre = b.re;
  const bim = b.im;
  for (let f = 0; f < batch; f++) {
    const ao = f * strideA;
    const bo = f * strideB;
    const co = f * m * n;
    for (let i = 0; i < m; i++) {
      const ci = co + i * n;
      for (let q = 0; q < k; q++) {
        const ar = are[ao + i * k + q];
        const ai = aim[ao + i * k + q];
        const bq = bo + q * n;
        for (let j = 0; j < n; j++) {
          const br = bre[bq + j];
          const bi = bim[bq + j];
          re[ci + j] += ar * br - ai * bi;
          im[ci + j] += ar * bi + ai * br;
        }
      }
    }
  }
  return make([...lead, m, n], re, im);
}

function swapLast(fn: string, a: CTensor, conj: boolean): CTensor {
  checkCTensor(fn, a);
  const r = a.shape.length;
  if (r < 2) fail(fn, `tensor needs rank >= 2, got shape [${a.shape.join(", ")}]`);
  const m = a.shape[r - 2];
  const n = a.shape[r - 1];
  const batch = a.re.length / (m * n || 1);
  const re = new Float64Array(a.re.length);
  const im = new Float64Array(a.im.length);
  const s = conj ? -1 : 1;
  for (let f = 0; f < batch; f++) {
    const o = f * m * n;
    for (let i = 0; i < m; i++)
      for (let j = 0; j < n; j++) {
        re[o + j * m + i] = a.re[o + i * n + j];
        im[o + j * m + i] = s * a.im[o + i * n + j];
      }
  }
  const shape = a.shape.slice();
  shape[r - 2] = n;
  shape[r - 1] = m;
  return make(shape, re, im);
}

/** Conjugate transpose of the last two axes. */
export function cadjoint(a: CTensor): CTensor {
  return swapLast("cadjoint", a, true);
}

/** Transpose of the last two axes, no conjugate. */
export function ctranspose(a: CTensor): CTensor {
  return swapLast("ctranspose", a, false);
}

export function cconj(a: CTensor): CTensor {
  checkCTensor("cconj", a);
  const im = new Float64Array(a.im.length);
  for (let i = 0; i < im.length; i++) im[i] = -a.im[i];
  return make(a.shape, Float64Array.from(a.re), im);
}

function combine(fn: string, a: CTensor, b: CTensor, sign: 1 | -1): CTensor {
  checkCTensor(fn, a, "a");
  checkCTensor(fn, b, "b");
  if (!sameShape(a.shape, b.shape)) fail(fn, `shapes differ: [${a.shape.join(", ")}] and [${b.shape.join(", ")}]`);
  const re = new Float64Array(a.re.length);
  const im = new Float64Array(a.im.length);
  for (let i = 0; i < re.length; i++) {
    re[i] = a.re[i] + sign * b.re[i];
    im[i] = a.im[i] + sign * b.im[i];
  }
  return make(a.shape, re, im);
}

export function cadd(a: CTensor, b: CTensor): CTensor {
  return combine("cadd", a, b, 1);
}

export function csub(a: CTensor, b: CTensor): CTensor {
  return combine("csub", a, b, -1);
}

/** a times the complex scalar (re + i im). */
export function cscale(a: CTensor, re: number, im = 0): CTensor {
  checkCTensor("cscale", a);
  const or = new Float64Array(a.re.length);
  const oi = new Float64Array(a.im.length);
  for (let i = 0; i < or.length; i++) {
    const x = a.re[i];
    const y = a.im[i];
    or[i] = x * re - y * im;
    oi[i] = x * im + y * re;
  }
  return make(a.shape, or, oi);
}

/** Modulus of every entry, same flat order. */
export function cabs(t: CTensor): Float64Array {
  checkCTensor("cabs", t);
  const out = new Float64Array(t.re.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.hypot(t.re[i], t.im[i]);
  return out;
}

/** Frobenius norm over all entries. */
export function cnorm(t: CTensor): number {
  checkCTensor("cnorm", t);
  let s = 0;
  for (let i = 0; i < t.re.length; i++) s += t.re[i] * t.re[i] + t.im[i] * t.im[i];
  return Math.sqrt(s);
}

/** |a - b|_F / |b|_F, the project's one error metric. Zero reference: 0 if a equals it, else Infinity. */
export function relativeError(a: CTensor, b: CTensor): number {
  checkCTensor("relativeError", a, "a");
  checkCTensor("relativeError", b, "b");
  if (!sameShape(a.shape, b.shape)) fail("relativeError", `shapes differ: [${a.shape.join(", ")}] and [${b.shape.join(", ")}]`);
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.re.length; i++) {
    const dr = a.re[i] - b.re[i];
    const di = a.im[i] - b.im[i];
    num += dr * dr + di * di;
    den += b.re[i] * b.re[i] + b.im[i] * b.im[i];
  }
  if (den === 0) return num === 0 ? 0 : Infinity;
  return Math.sqrt(num) / Math.sqrt(den);
}
