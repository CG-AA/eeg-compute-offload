# Foundation plan (`src/foundation/`)

Review unit: `foundation`. Two work packages, run in parallel: `foundation-dense` and `foundation-signal`.
All paths in this file are relative to `sim/` unless they start with `/`.

Numbers marked **measured** were measured while planning, on this machine (Ryzen 7 7700, Node 22.22, numpy 2.3 to 2.5, scipy 1.18), with throw-away prototypes of the exact algorithms below. They are not estimates.

---

## 0. Public surface of `src/foundation/index.ts` (the contract for the other four categories)

Flat named exports. No default export and no API object: there is no `FoundationApi` in `src/contracts/`, and flat functions are what a numerics module conventionally offers. Consumers write `import { csolve, relativeError } from "../foundation";`.

Conventions that hold for every function:

- **Real matrix** = `RMatrix { rows, cols, data: Float64Array }`, row-major. **Real vector** = `Float64Array`. **Complex anything** = the contract type `CTensor { shape, re, im }`, row-major, split real and imaginary parts.
- Real functions have plain names (`solve`, `matmul`, `inv`). Complex functions carry a `c` prefix (`csolve`, `cmatmul`, `cinv`).
- Pure: inputs are never modified (one documented exception: `clu(a, { overwrite: true })`); every result is freshly allocated.
- Frequencies are in Hz, time steps in seconds (contract `units.ts`, rules 1 and 2).
- Bad input throws `Error` with a message that starts `foundation.<function>: `. Shape mismatch, non-finite input where it matters, and singular systems all throw; nothing returns `NaN` silently.
- Deterministic: no function reads the clock or `Math.random`. Random numbers come only from `createRng(seed)`.

```ts
import type { CTensor } from "../contracts";

// ───────────────────────────── types ─────────────────────────────
export interface RMatrix { readonly rows: number; readonly cols: number; readonly data: Float64Array } // row-major
export interface Complex { readonly re: number; readonly im: number }
export interface LU  { readonly n: number; readonly lu: Float64Array; readonly piv: Int32Array; readonly sign: 1 | -1; readonly singular: boolean; readonly pivotRatio: number }
export interface CLU { readonly n: number; readonly re: Float64Array; readonly im: Float64Array; readonly piv: Int32Array; readonly sign: 1 | -1; readonly singular: boolean; readonly pivotRatio: number }
export interface Eig    { readonly values: CTensor /* [n] */; readonly vectors: CTensor /* [n, n], column j belongs to values[j] */ }
export interface EigSym { readonly values: Float64Array /* ascending */; readonly vectors: RMatrix /* columns */ }
export interface Svd    { readonly u: RMatrix /* [m, k] */; readonly s: Float64Array /* [k] descending */; readonly v: RMatrix /* [n, k] */ } // k = min(m, n)

// ───────────────────────── real dense (dense/rmatrix.ts) ─────────────────────────
export function rmat(rows: number, cols: number, data?: ArrayLike<number>): RMatrix;   // zeros, or a copy of data
export function rmatFromRows(rows: ArrayLike<ArrayLike<number>>): RMatrix;              // number[][] -> RMatrix
export function rmatToRows(a: RMatrix): number[][];
export function eye(n: number): RMatrix;
export function diag(v: ArrayLike<number>): RMatrix;
export function transpose(a: RMatrix): RMatrix;
export function matmul(a: RMatrix, b: RMatrix): RMatrix;
export function matvec(a: RMatrix, x: ArrayLike<number>): Float64Array;
export function add(a: RMatrix, b: RMatrix): RMatrix;
export function sub(a: RMatrix, b: RMatrix): RMatrix;
export function scale(a: RMatrix, s: number): RMatrix;
export function dot(x: ArrayLike<number>, y: ArrayLike<number>): number;
export function norm2(x: ArrayLike<number>): number;          // Euclidean norm of a vector
export function normFro(a: RMatrix): number;                  // Frobenius norm

// ───────────────────── real factorizations (dense/lu.ts, dense/cholesky.ts) ─────────────────────
export function lu(a: RMatrix): LU;                                        // partial pivoting; never throws on singular
export function luSolve(f: LU, b: Float64Array): Float64Array;             // throws if f.singular
export function luSolve(f: LU, b: RMatrix): RMatrix;
export function solve(a: RMatrix, b: Float64Array): Float64Array;          // a x = b
export function solve(a: RMatrix, b: RMatrix): RMatrix;                    // a X = B, B is [n, k]
export function inv(a: RMatrix): RMatrix;
export function det(a: RMatrix): number;                                   // 0 if singular
export function slogdet(a: RMatrix): { sign: number; logabsdet: number };  // numpy.linalg.slogdet
export function cholesky(a: RMatrix): RMatrix;                             // lower L with a = L L^T; throws if not positive definite
export function choleskySolve(l: RMatrix, b: Float64Array): Float64Array;
export function choleskySolve(l: RMatrix, b: RMatrix): RMatrix;

// ───────────────────── CTensor helpers (dense/ctensor.ts) ─────────────────────
export function ctensor(shape: readonly number[], re?: ArrayLike<number>, im?: ArrayLike<number>): CTensor; // zeros, or copies
export function ceye(n: number): CTensor;
export function toComplex(a: RMatrix): CTensor;                // [rows, cols], im = 0
export function realPart(t: CTensor): RMatrix;                 // rank 2 only
export function imagPart(t: CTensor): RMatrix;                 // rank 2 only
export function cclone(t: CTensor): CTensor;
export function coffset(t: CTensor, ...index: number[]): number;            // flat offset of a full index
export function cget(t: CTensor, ...index: number[]): Complex;
export function cset(t: CTensor, index: readonly number[], re: number, im?: number): void;  // the one mutator, for building tensors
export function cslice(t: CTensor, i: number): CTensor;                     // copy of t[i, ...]; rank drops by one
export function csetSlice(t: CTensor, i: number, src: CTensor): void;       // t[i, ...] = src
export function cmatmul(a: CTensor, b: CTensor): CTensor;                   // matrix product over the last two axes, batched (rule in 4.3)
export function cadjoint(a: CTensor): CTensor;                              // conjugate transpose of the last two axes
export function ctranspose(a: CTensor): CTensor;                            // transpose of the last two axes, no conjugate
export function cconj(a: CTensor): CTensor;
export function cadd(a: CTensor, b: CTensor): CTensor;
export function csub(a: CTensor, b: CTensor): CTensor;
export function cscale(a: CTensor, re: number, im?: number): CTensor;       // times a complex scalar
export function cabs(t: CTensor): Float64Array;                             // modulus of every entry, same flat order
export function cnorm(t: CTensor): number;                                  // Frobenius norm over all entries
export function relativeError(a: CTensor, b: CTensor): number;              // |a - b|_F / |b|_F : the project's one error metric

// ───────────────────── complex solves (dense/clu.ts, dense/freqresp.ts) ─────────────────────
export function clu(a: CTensor, opts?: { overwrite?: boolean }): CLU;       // a is [n, n]
export function cluSolve(f: CLU, b: CTensor): CTensor;                      // b is [n] or [n, k]
export function csolve(a: CTensor, b: CTensor): CTensor;                    // a [n,n] with b [n] | [n,k];  a [F,n,n] with b [n,k] | [F,n,k] -> [F,n,k]
export function cinv(a: CTensor): CTensor;                                  // [n,n] or [F,n,n]
export function cdet(a: CTensor): Complex;                                  // [n,n]
/** T[f] = C (i 2 pi f I - A)^-1 B. Returns [F, p, m] for A [n,n], B [n,m], C [p,n]. */
export function freqResponse(a: RMatrix, b: RMatrix, c: RMatrix, freqsHz: ArrayLike<number>): CTensor;

// ───────────────────── eigenproblems and SVD (dense/eig.ts, dense/eigsym.ts, dense/svd.ts) ─────────────────────
export function eig(a: RMatrix): Eig;                          // general real matrix; order: real part descending, then imaginary part descending
export function eigvals(a: RMatrix): CTensor;                  // values only, same order
export function eigSym(a: RMatrix): EigSym;                    // symmetric; uses (a + a^T) / 2
export function eigSymGen(k: RMatrix, m: RMatrix): EigSym;     // K x = lambda M x, M positive definite; vectors M-orthonormal
export function svd(a: RMatrix): Svd;                          // thin
export function singularValues(a: RMatrix): Float64Array;      // descending
export function lstsq(a: RMatrix, b: Float64Array, rcond?: number): Float64Array;  // minimum-norm least squares
export function lstsq(a: RMatrix, b: RMatrix, rcond?: number): RMatrix;
export function pinv(a: RMatrix, rcond?: number): RMatrix;

// ───────────────────── time-stepping blocks (dense/expm.ts) ─────────────────────
export function expm(a: RMatrix): RMatrix;
/** Exact zero-order-hold discretisation of x' = A x + B u: x[k+1] = ad x[k] + bd u[k]. */
export function c2d(a: RMatrix, b: RMatrix, dt: number): { ad: RMatrix; bd: RMatrix };

// ───────────────────── FFT and windows (signal/fft.ts, signal/window.ts) ─────────────────────
export interface FftPlan { readonly n: number; forward(re: Float64Array, im: Float64Array): void; inverse(re: Float64Array, im: Float64Array): void } // in place
export function createFft(n: number): FftPlan;                 // any n >= 1
export function fft(x: CTensor): CTensor;                      // shape [n]; numpy convention: X[k] = sum x[j] exp(-2 pi i j k / n)
export function ifft(x: CTensor): CTensor;                     // includes the 1/n
export function rfft(x: ArrayLike<number>): CTensor;           // [floor(n/2) + 1]
export function irfft(x: CTensor, n: number): Float64Array;
export function fftFreqs(n: number, fs: number): Float64Array; // numpy.fft.fftfreq(n, 1/fs)
export function rfftFreqs(n: number, fs: number): Float64Array;
export function nextPow2(n: number): number;                   // smallest power of two >= n
export type WindowKind = "rect" | "hann" | "hamming" | "blackman";
export function getWindow(kind: WindowKind, n: number, opts?: { periodic?: boolean }): Float64Array; // periodic defaults to true

// ───────────────────── seeded random numbers (signal/rng.ts) ─────────────────────
export interface Rng {
  uniform(): number;                                           // [0, 1), 53 bits
  normal(): number;                                            // standard normal
  int(n: number): number;                                      // integer in [0, n)
  fillUniform(out: Float64Array, lo?: number, hi?: number): Float64Array;   // same stream as repeated uniform()
  fillNormal(out: Float64Array, mean?: number, sd?: number): Float64Array;  // same stream as repeated normal()
  fork(key: number): Rng;                                      // independent child stream; does not advance this one
}
export function createRng(seed: number): Rng;                  // seed: integer, 0 <= seed <= 2^53 - 1

// ───────────────────── least-squares optimiser (signal/optimize.ts) ─────────────────────
export interface LmIteration { readonly iteration: number; readonly x: Float64Array; readonly cost: number; readonly lambda: number; readonly accepted: boolean }
export interface LmOptions {
  jacobian?: (x: Float64Array, r: Float64Array) => Float64Array;  // row-major [m * n]; default: forward differences
  fdStep?: number;         // 1e-6; step for x[j] is fdStep * max(1, |x[j]|)
  maxIterations?: number;  // 100
  tolX?: number;           // 1e-10
  tolCost?: number;        // 1e-14
  tolGrad?: number;        // 1e-10, relative to the first gradient
  lambda0?: number;        // 1e-3
  maxStep?: number;        // Infinity; cap on the largest component of one step
  lower?: ArrayLike<number>;
  upper?: ArrayLike<number>;
  onIteration?: (it: LmIteration) => void;
}
export interface LmResult {
  readonly x: Float64Array;
  readonly residual: Float64Array;       // r(x)
  readonly cost: number;                 // 0.5 * |r|^2
  readonly jacobian: Float64Array;       // row-major [m * n] at x
  readonly iterations: number;           // trial steps computed
  readonly evaluations: number;          // residual calls, finite differences included
  readonly jacobianEvaluations: number;  // calls of opts.jacobian
  readonly converged: boolean;
  readonly reason: "gradient" | "step" | "cost" | "maxIterations" | "stalled";
  readonly trace: readonly LmIteration[];
}
export function levenbergMarquardt(residual: (x: Float64Array) => Float64Array, x0: ArrayLike<number>, opts?: LmOptions): LmResult;
export type LmOptionsAsync = Omit<LmOptions, "jacobian"> & { jacobian?: (x: Float64Array, r: Float64Array) => Float64Array | Promise<Float64Array> };
export function levenbergMarquardtAsync(residual: (x: Float64Array) => Float64Array | Promise<Float64Array>, x0: ArrayLike<number>, opts?: LmOptionsAsync): Promise<LmResult>;
export function fdJacobian(f: (x: Float64Array) => Float64Array, x: ArrayLike<number>, opts?: { step?: number; central?: boolean; f0?: Float64Array }): Float64Array; // row-major [m * n]
export function fdJacobianAsync(f: (x: Float64Array) => Float64Array | Promise<Float64Array>, x: ArrayLike<number>, opts?: { step?: number; central?: boolean; f0?: Float64Array }): Promise<Float64Array>;

// ───────────────────── statistics (signal/stats.ts) ─────────────────────
export function mean(x: ArrayLike<number>): number;
export function variance(x: ArrayLike<number>, ddof?: number): number;   // ddof defaults to 1
export function std(x: ArrayLike<number>, ddof?: number): number;
export function rms(x: ArrayLike<number>): number;
export function median(x: ArrayLike<number>): number;
export function quantile(x: ArrayLike<number>, q: number): number;       // numpy default ("linear")
export function linearFit(x: ArrayLike<number>, y: ArrayLike<number>): { slope: number; intercept: number; r2: number; slopeStdErr: number };
export function linspace(start: number, stop: number, n: number): Float64Array;  // inclusive of both ends
```

That is the whole surface: 81 functions and 14 types. Nothing else is exported from `index.ts`. Appendix A lists the 81 function names on one line.

`getWindow` is deliberately not called `window`: a module that imported a function of that name would shadow the browser's global.

### What each consumer is expected to use

| Consumer | Need | Use | Cost (**measured**) |
|---|---|---|---|
| target | transfer of a 32 to 64 state model at 42 bins | `freqResponse`, or `csolve` per bin for the `pure` delay model | 42 complex LU at n = 52: 4 ms. Against numpy on the spike's Jacobian: 2.5e-15 |
| target | stability, modes | `eig` | n = 32: under 10 ms |
| machine | dynamic stiffness solve, hot path | `clu` + `cluSolve`, or batched `csolve` | see 4.4: 42 bins cost 23 ms at n = 100, 138 ms at n = 200, 467 ms at n = 300 |
| machine | undamped modes | `eigSymGen(K, M)` | n = 256: about 50 ms; n = 512: about 320 ms |
| machine | damped or non-symmetric modes | `eig` on the first-order form | N = 256: 0.23 s; N = 512: 1.2 s |
| machine | time stepping | `c2d` once, then one `matvec` per step; Newmark if wanted is `lu` + `luSolve` | see 4.9 |
| experiment | spectra | `createFft`, `rfft`, `getWindow`, `fftFreqs` | n = 4096: 45 µs per transform |
| experiment | noise | `createRng(seed)`, `fork`, `fillNormal` | 31 ns per normal draw |
| experiment | fit-back | `levenbergMarquardtAsync` (the plant's `csd` is async), `fdJacobianAsync` | |
| experiment | AR fitting, identifiability, Laplace terms | `solve`, `lstsq`, `cinv`, `singularValues`, `inv`, `slogdet` | SVD of 5376 x 12: 55 ms |
| all | the error metric | `relativeError` | |

---

## 1. Scope and boundaries

**In scope.** Everything in section 0, the unit tests beside the code, the numpy/scipy fixture generator `oracle/foundation_fixtures.py`, and the committed fixtures `fixtures/foundation/*.json`.

**Out of scope** (belongs to the named category):

- Anything that knows what a DCM, a stick or a spectrum estimator is. `freqResponse` and `c2d` are generic state-space tools; the CSD formula, Welch and autoregressive estimators, the Woodbury update for follower gains, model reduction and Newmark belong to target, experiment and machine.
- Sparse or banded solvers, complex eigenproblems, WebAssembly, SIMD, multi-threading. Not needed at the sizes measured (4.4).
- A variational-Laplace fit like SPM's `spm_nlsi_GN`. Foundation gives a plain damped least-squares optimiser; priors and noise precision are residual rows that experiment adds.

**Imports allowed.** `../contracts` (types only), `ml-matrix`, `fft.js`. Nothing else. `src/foundation/signal/**` must not import from `src/foundation/dense/**` and the reverse (this keeps the two work packages independent).

**Paths that other categories must not touch.** `src/foundation/`, `oracle/foundation_fixtures.py`, `fixtures/foundation/`. Target owns the rest of `oracle/` and `fixtures/`.

---

## 2. Key decisions

### D1. Wrap or hand-write, per function

| Function group | Decision | Reason |
|---|---|---|
| Real LU, solve, inverse, determinant, Cholesky | hand-written on `Float64Array` | 80 lines; avoids converting to and from `ml-matrix`'s `Matrix` |
| Complex LU, solve, inverse, determinant | hand-written, split re/im arrays | `ml-matrix` has no complex support. Split layout is the contract's `CTensor` layout and was **measured** as fast as interleaved (11.1 ms against 11.9 ms at n = 300), so there is no conversion at all |
| General real eigenproblem | wrap `ml-matrix` `EigenvalueDecomposition` (JAMA `orthes` + `hqr2`), add our own balancing before and our own complex unpacking after | `hqr2` is about 600 lines of subtle code; a port is the largest bug risk in the category. **Measured** on the spike's 32-state Jacobian: eigen-residual 4e-16; eigenvalues against numpy 4e-9 without balancing, 1e-11 with our balancing |
| Symmetric eigenproblem | wrap `ml-matrix` (JAMA `tred2` + `tql2`) | **measured** 47 ms at n = 256 |
| Generalised symmetric eigenproblem | hand-written Cholesky reduction around the wrapped symmetric solver | `ml-matrix` has none |
| SVD, least squares, pseudo-inverse | wrap `ml-matrix` `SingularValueDecomposition` with `autoTranspose: true` | **measured**: thin, sorted, correct for tall and wide; 5376 x 12 in 55 ms |
| Matrix exponential | hand-written: balancing, Padé 13, scaling and squaring | `ml-matrix` has none. **Measured** against 60-digit `mpmath`: 2e-16 to 8e-14, equal to scipy |
| FFT, power-of-two core | wrap `fft.js` | installed, radix-4; **measured** 2.4 times faster than a plain radix-2 at n = 4096. Its CommonJS build was **checked** to import under `tsc`, under vitest and inside a Vite 8 ES-module worker bundle |
| FFT, other lengths | hand-written Bluestein on top of the core | `fft.js` is power-of-two only; 4 s epochs at 125 Hz are 500 samples. **Measured** 1e-15 against numpy up to n = 100003 |
| Random numbers | hand-written xoshiro128** with Box-Muller | 32-bit integer arithmetic is exact in JS and trivially mirrored in Python for golden values. **Checked**: JS and Python agree bit for bit on integers and uniforms, to 2e-16 on normals |
| Optimiser | hand-written Levenberg-Marquardt | must take an async residual (a `Plant`'s `csd` returns a Promise), box bounds from `KnobSpec.min/max`, and count evaluations; no installed package does |
| Statistics, windows, CTensor helpers | hand-written | trivial |

Rejected: wrapping `ml-matrix` for everything (no complex, and the hot path would pay conversion and method-call overhead); writing everything by hand (a hand-ported `hqr2` and Golub-Kahan SVD add risk and no value); a WebAssembly LAPACK (large dependency, async start-up in the worker, not needed at these sizes).

### D2. `RMatrix` for real matrices, `CTensor` for complex

`CTensor` is the frozen contract type and its comment allows real data with `im` zero, but running real algebra through complex code costs four times the arithmetic and loses the distinction `eig` needs. So real matrices get their own small struct. `toComplex`, `realPart`, `rmatFromRows` and `rmatToRows` bridge to `CTensor` and to the `number[][]` fields of `DcmTable`.

Rejected: bare `Float64Array` plus a dimension argument on every call (error-prone); one tensor type for everything (above).

The optimiser alone uses bare row-major `Float64Array` for the Jacobian, with dimensions implied by the residual and parameter lengths. This matches `FitResult.covariance` in the contract and lets the signal package compile without importing the dense package.

### D3. Transfers go through `csolve`, never through an eigen-decomposition

The spike computed transfers as `C V (sI - Λ)^-1 V^-1 B`. The populations are critically damped, so the uncoupled model has repeated eigenvalues and the eigenvector matrix is nearly singular: **measured** condition number 7.9e6 (no delay) and 9.5e5 (SPM operator). Even in LAPACK that route is only good to 4.6e-10 (this is the spike's "4.6e-10"). A direct complex solve per bin is good to 2.5e-15 and costs 4 ms for 42 bins. Target criterion T1 (1e-8) and machine criterion M2 (1e-6) are comfortable with `freqResponse` / `csolve`; they would be marginal through `eig`. `eig` is for stability and mode lists.

### D4. Balancing is applied inside `eig` and `expm`

State vectors here mix displacement and velocity, so entries span 1 to 2.5e5 and more. Diagonal balancing (Parlett and Reinsch) is exact in floating point (powers of two) and was **measured** to matter: `eig` 400 times closer to numpy on the DCM Jacobian; `expm` of a stiff oscillator (20 kHz, damping ratio 0.01, 1 ms step, states x and v) 2e-5 wrong without it and 2e-15 with it.

### D5. One optimiser core, two drivers

The algorithm is written once as a generator that yields "evaluate the residual at x" or "evaluate the Jacobian at x" requests. `levenbergMarquardt` answers them synchronously, `levenbergMarquardtAsync` awaits them. Both therefore give bit-identical results for the same problem, and there is no duplicated numerical code.

### D6. Two directories, two packages, no shared file

`src/foundation/dense/` and `src/foundation/signal/` do not import each other. `index.ts` (owned by the dense package) is given verbatim in 3.1. So the packages can be built at the same time; only the integrator needs both to exist.

### D7. Fixtures are generated once by Python and committed

`oracle/foundation_fixtures.py` carries PEP 723 inline metadata (numpy, scipy) and runs with `uv run --no-project`. Tests read the committed JSON; they never call Python.

---

## 3. Module layout

### 3.1 Files

```
src/foundation/
  index.ts                      (dense package; exact content below)
  dense/
    types.ts                    RMatrix, Complex, LU, CLU, Eig, EigSym, Svd
    rmatrix.ts                  rmat, rmatFromRows, rmatToRows, eye, diag, transpose, matmul, matvec, add, sub, scale, dot, norm2, normFro
    lu.ts                       lu, luSolve, solve, inv, det, slogdet
    cholesky.ts                 cholesky, choleskySolve
    ctensor.ts                  ctensor, ceye, toComplex, realPart, imagPart, cclone, coffset, cget, cset, cslice, csetSlice,
                                cmatmul, cadjoint, ctranspose, cconj, cadd, csub, cscale, cabs, cnorm, relativeError
    clu.ts                      clu, cluSolve, csolve, cinv, cdet
    freqresp.ts                 freqResponse
    internal-balance.ts         balance (not re-exported)
    eig.ts                      eig, eigvals
    eigsym.ts                   eigSym, eigSymGen
    svd.ts                      svd, singularValues, lstsq, pinv
    expm.ts                     expm, c2d
    *.test.ts                   unit tests beside each file
  signal/
    fft.ts                      FftPlan, createFft, fft, ifft, rfft, irfft, fftFreqs, rfftFreqs, nextPow2
    window.ts                   WindowKind, getWindow
    rng.ts                      Rng, createRng
    optimize.ts                 LmIteration, LmOptions, LmOptionsAsync, LmResult, levenbergMarquardt, levenbergMarquardtAsync, fdJacobian, fdJacobianAsync
    stats.ts                    mean, variance, std, rms, median, quantile, linearFit, linspace
    *.test.ts
oracle/foundation_fixtures.py   (signal package)
fixtures/foundation/*.json      (signal package; generated, committed)
```

Each listed file exports exactly the names listed for it and nothing else. Inside `dense/` and `signal/` the contract types are imported as `import type { CTensor } from "../../contracts";` (the lint rule `consistent-type-imports` requires `import type`). Helpers that must be shared inside a package go in files named `internal-*.ts`, which `index.ts` does not re-export.

`src/foundation/index.ts`, verbatim:

```ts
// Public surface of the foundation category. See docs/plans/foundation.md, section 0.
export type * from "./dense/types";
export * from "./dense/rmatrix";
export * from "./dense/lu";
export * from "./dense/cholesky";
export * from "./dense/ctensor";
export * from "./dense/clu";
export * from "./dense/freqresp";
export * from "./dense/eig";
export * from "./dense/eigsym";
export * from "./dense/svd";
export * from "./dense/expm";
export * from "./signal/fft";
export * from "./signal/window";
export * from "./signal/rng";
export * from "./signal/optimize";
export * from "./signal/stats";
```

### 3.2 Semantics that the signatures do not show

**Validation, all functions.** Dimensions must be non-negative integers and `data.length === rows * cols`; `re.length === im.length === product(shape)`. Square where needed. Operand shapes must agree. Violations throw.

**`rmat(rows, cols, data?)`** copies `data`. `rmatFromRows` throws on ragged input; `rmatFromRows([])` is 0 x 0.

**`lu`** never throws on a singular matrix: it sets `singular = true` (an exactly zero pivot column), `pivotRatio = 0`. Otherwise `pivotRatio = min|u_kk| / max|u_kk|`, a cheap warning sign and not a condition number. `luSolve`, `solve`, `inv` throw `foundation.solve: matrix is singular` (with their own function name) when `singular`. `det` returns `0`; `slogdet` returns `{ sign: 0, logabsdet: -Infinity }`. The same rules hold for `clu`, `cluSolve`, `csolve`, `cinv`, `cdet`.

**`clu(a, { overwrite: true })`** factors inside `a.re` and `a.im` (the returned `CLU.re/im` are those arrays). It exists so a frequency sweep can reuse one scratch tensor. Default is a copy.

**`cslice(t, i)`** returns a copy with shape `t.shape.slice(1)`. `csetSlice` requires `src.shape` to equal `t.shape.slice(1)`.

**`cmatmul(a, b)`** both ranks at least 2; `a` is `[..., m, k]`, `b` is `[..., k, n]`. Either the leading shapes are equal, or one operand has rank exactly 2 and is reused for every leading index of the other. Anything else throws. Result `[..., m, n]`.

**`csolve(a, b)`** `a` `[n, n]`: `b` is `[n]` or `[n, k]`, result has `b`'s shape. `a` `[F, n, n]`: `b` is `[n, k]` (same right-hand side for every `F`) or `[F, n, k]`; result `[F, n, k]`. `cinv` accepts `[n, n]` or `[F, n, n]`.

**`relativeError(a, b)`** shapes must be equal. Returns `sqrt(sum |a - b|^2) / sqrt(sum |b|^2)`. If `|b| = 0`: `0` when `|a - b| = 0`, else `Infinity`.

**`eig(a)`** throws on non-finite input (the wrapped routine has no iteration cap, so NaN must never reach it). Order: real part descending, ties by imaginary part descending, so `values.re[0]` is the spectral abscissa and a complex pair is adjacent with the positive imaginary part first. Each eigenvector column has unit 2-norm and its largest-modulus component (first one on ties) is real and positive. For a defective matrix the eigenvectors are nearly parallel; no error is raised.

**`eigSym(a)`** uses `(a + a^T) / 2`. Values ascending. Columns orthonormal; in each column the largest-magnitude component (first on ties) is positive.

**`eigSymGen(k, m)`** values ascending; `X^T M X = I`, `X^T K X = diag(values)`; same sign rule. Throws `foundation.eigSymGen: m is not positive definite` otherwise. Massless degrees of freedom make `M` singular: the caller must condense them out, or (if `K` is positive definite) call `eigSymGen(m, k)` and use `1 / value`.

**`svd(a)`** thin: `k = min(rows, cols)`; `a = u diag(s) v^T`. **`lstsq(a, b, rcond)`**: minimum-norm solution through the SVD, singular values at or below `rcond * s[0]` treated as zero; `rcond` defaults to `max(rows, cols) * 2.220446049250313e-16` (numpy's default). **`pinv`** uses the same cut-off.

**`expm(a)`** square, finite. **`c2d(a, b, dt)`** `a` `[n, n]`, `b` `[n, m]`, `dt > 0`.

**`freqResponse(a, b, c, freqsHz)`** `a` `[n, n]`, `b` `[n, m]`, `c` `[p, n]`; result `[F, p, m]`. Throws if `i 2 pi f` is an eigenvalue (singular).

**`createFft(n)`** any integer `n >= 1`. `forward` and `inverse` work in place on two length-`n` arrays; `inverse` includes `1/n`. A plan holds scratch buffers, so one plan must not be used re-entrantly (irrelevant in a single-threaded worker). **`fft`/`ifft`** take a rank-1 `CTensor`. **`irfft(x, n)`** needs `x.shape[0] === floor(n/2) + 1`.

**`getWindow(kind, n, { periodic })`** `periodic: true` (default) is the DFT-even form used for spectral estimation (scipy `get_window(kind, n, fftbins=True)`); `periodic: false` is the symmetric form (`numpy.hanning(n)`). `n = 1` gives `[1]`.

**`createRng(seed)`** throws unless `seed` is an integer with `0 <= seed <= 2^53 - 1`. `fork(key)` needs an integer `0 <= key <= 2^32 - 1`; it depends only on the stream's creation state and `key`, never on how many numbers were drawn, so `createRng(s).fork(k)` is reproducible anywhere. `int(n)` is `floor(uniform() * n)`, `1 <= n <= 2^32`.

**Optimiser.** See 4.11. `x0` is clipped into `[lower, upper]` first. A residual containing a non-finite value counts as an infinitely bad trial (step rejected), except at `x0`, where it throws. `trace` holds one record per trial step that reached a residual evaluation, and `onIteration` is called with the same record at the same moment.

**Statistics.** Empty input throws. `variance` with `n - ddof <= 0` throws. `linearFit` needs at least 2 points and non-constant `x`; `slopeStdErr` is `NaN` for fewer than 3 points; `r2` is `1` when `y` is constant and fitted exactly.

---

## 4. Algorithms and formulas

### 4.1 Real LU (`lu.ts`)

Doolittle with partial pivoting on a row-major copy. For column `k`: pick the row `p >= k` with the largest `|a[p][k]|`; record `piv[k] = p`; swap rows `k` and `p` (flip `sign` if `p != k`); if the pivot is exactly `0`, set `singular` and go to the next column; else for each row `i > k`: `l = a[i][k] / a[k][k]`, store it in place, and `a[i][j] -= l * a[k][j]` for `j > k` (one contiguous inner loop). Solve: apply the recorded swaps to the rows of `b` in order `k = 0..n-1`, forward-substitute with the unit lower triangle, back-substitute with the upper triangle. `det = sign * prod(u_kk)`. `slogdet`: `sign = sign * prod(sign(u_kk))`, `logabsdet = sum(log|u_kk|)`.

### 4.2 Cholesky (`cholesky.ts`)

Standard row-oriented `L L^T`: `L[j][j] = sqrt(a[j][j] - sum_{k<j} L[j][k]^2)`; throw `foundation.cholesky: matrix is not positive definite (pivot j)` if the argument of the root is not `> 0` or not finite; `L[i][j] = (a[i][j] - sum_{k<j} L[i][k] L[j][k]) / L[j][j]`. Reads the lower triangle only. `choleskySolve`: forward then backward substitution.

### 4.3 CTensor helpers (`ctensor.ts`)

Flat offset of index `(i0, ..., ir)` is `((i0 * s1 + i1) * s2 + ...) + ir`. `cmatmul` inner kernel for one `[m, k] x [k, n]` product, written `i, q, j` so the innermost loop runs along contiguous rows:

```
for i, for q: (ar, ai) = a[i,q]; for j: c.re[i,j] += ar*b.re[q,j] - ai*b.im[q,j]; c.im[i,j] += ar*b.im[q,j] + ai*b.re[q,j]
```

`cnorm` and `relativeError` accumulate plain sums of squares (the project's magnitudes, 1e-12 to 1e12, are far from overflow).

### 4.4 Complex LU, the hot path (`clu.ts`)

Same scheme as 4.1 on two `Float64Array`s. Pivot choice: largest `|re| + |im|` (LAPACK's `cabs1`). Reciprocal of the pivot once per column with Smith's formula (no overflow): if `|pr| >= |pi|`: `t = pi/pr; d = pr + pi*t; inv = (1/d, -t/d)`; else `t = pr/pi; d = pr*t + pi; inv = (t/d, -1/d)`. Multiplier `l = a[i][k] * inv`. Inner loop, the only place where time goes:

```
for (j = k+1; j < n; j++) { ur = re[kr+j]; ui = im[kr+j]; re[row+j] -= lr*ur - li*ui; im[row+j] -= lr*ui + li*ur; }
```

`cluSolve` with a `[n, k]` right-hand side runs the same row operations on the `k` columns at once (contiguous inner loop over `k`). `pivotRatio` uses `|re| + |im|` of the diagonal. `cdet = sign * prod(u_kk)` in complex arithmetic. `cinv` solves against `ceye(n)`. Batched `csolve`/`cinv` loop over the leading index with one scratch copy per slice.

**Cost, measured** (this exact loop, random dense complex matrices, factorisation only):

| n | one LU | 42 bins |
|---:|---:|---:|
| 16 | 0.03 ms | 1 ms |
| 52 | 0.09 ms | 4 ms |
| 100 | 0.54 ms | 23 ms |
| 150 | 1.7 ms | 72 ms |
| 200 | 3.3 ms | 138 ms |
| 300 | 11.1 ms | 467 ms |
| 400 | 26.5 ms | 1.1 s |
| 600 | 90 ms | 3.8 s |

Law: `t ≈ 0.41 ns * n^3` per factorisation (1.24 ns per complex multiply-subtract). A solve with `k` right-hand sides adds about `1.5 ns * n^2 * k` (**measured**: 42 bins of factor plus solve cost 5 ms at n = 52 with 8 right-hand sides, 159 ms at n = 200 with 8, 677 ms at n = 300 with 44). Real LU is about 0.6 of the complex time.

**What this means for the live-slider budget (viewer criterion V2, 300 ms for everything).**

1. A full re-factorisation at all 42 bins fits only while the system has at most about **200 unknowns** (138 ms, leaving room for assembly, the worker round trip and plotting). The idealised full machine (16 masses + 36 follower states = 52 unknowns for 4 regions; 8 regions is about twice that) is at 4 to 30 ms. No trick is needed there.
2. When only **knobs** change (table editor, every evaluation inside a fit), the machine should not re-factor. With `Z(ω) = Z0(ω) - P G(ω) Q^T` (`P` puts link forces on target unknowns, `Q` reads source unknowns, `G` diagonal with gain times lag per link, `L` links):
   `Z^-1 F = Y_F + Y_P (I - G Q^T Y_P)^-1 G Q^T Y_F` (Woodbury identity; **checked** numerically to 1e-16, and valid when some gains are zero), with `Y_F = Z0^-1 F`, `Y_P = Z0^-1 P` computed once per geometry per bin (`clu` once, `cluSolve` with `U + L` right-hand sides; **measured** 677 ms for all 42 bins at n = 300 with 44 right-hand sides, 159 ms at n = 200 with 8). Each knob change then costs one `L x L` `csolve` per bin: for `L = 36`, 42 bins, about 2 ms (estimate from the table), independent of `n`. This is the machine category's code; foundation supplies `clu`, `cluSolve`, `cmatmul`, `csolve`.
3. When **geometry** changes and the frame model has more than about 200 unknowns, the machine must shrink the system before the sweep: condense each stick's interior unknowns per bin (small `csolve`s), or project on `eigSymGen` modes computed once per geometry. Foundation cannot make a 400-unknown dense sweep fit in 300 ms (1.1 s **measured**); this is stated as a risk in section 7.

### 4.5 `freqResponse` (`freqresp.ts`)

For each `f`: `ω = 2 π f`; scratch `Z.re = -A`, `Z.im = 0` then `Z.im[i][i] = ω`; `clu(Z, { overwrite: true })`; `X = cluSolve(Z, B)` (`B` real, as complex); `T[f] = C X` (real times complex). One scratch tensor reused over all `f`.

### 4.6 Balancing (`internal-balance.ts`)

`balance(a: Float64Array, n: number): Float64Array` scales `a` in place to `D^-1 A D` and returns the diagonal `d` of `D`. Parlett and Reinsch (Numer. Math. 13, 1969), scaling only, radix 2, no permutation:

```
d = ones(n); repeat until a full pass changes nothing:
  for i in 0..n-1:
    c = sum_{j != i} |a[j][i]|;  r = sum_{j != i} |a[i][j]|
    if c == 0 or r == 0: continue
    s = c + r;  f = 1
    while c < r / 2:  f *= 2;  c *= 4
    while c >= r * 2: f /= 2;  c /= 4
    if (c + r) / f < 0.95 * s:
      d[i] *= f;  row i of a /= f;  column i of a *= f;  mark "changed"
```

All factors are powers of two, so the similarity is exact. If `x` is an eigenvector of the balanced matrix, `D x` (component `i` times `d[i]`) is one of `A`. `exp(A) = D exp(D^-1 A D) D^-1`, entry `(i, j)` times `d[i] / d[j]`.

### 4.7 General eigenproblem (`eig.ts`)

1. Check all entries finite. `n = 0` returns empty tensors; `n = 1` is direct.
2. Copy, `d = balance(copy, n)`.
3. `e = new EigenvalueDecomposition(Matrix.from1DArray(n, n, Array.from(copy)), { assumeSymmetric: false })` from `ml-matrix`. Read `e.realEigenvalues`, `e.imaginaryEigenvalues`, `V = e.eigenvectorMatrix`.
4. Unpack (convention **checked** by residual on the spike's Jacobian): for column `j` with `im[j] === 0` the vector is `V[:, j]`; with `im[j] > 0` it is `V[:, j] + i V[:, j+1]`; with `im[j] < 0` it is `V[:, j-1] - i V[:, j]`.
5. Multiply component `i` by `d[i]`; normalise to unit 2-norm; rotate the phase so the largest-modulus component is real positive.
6. Sort the pairs (value, vector) by real part descending, then imaginary part descending. `hqr2` gives a conjugate pair exactly equal real parts, so pairs stay adjacent.

`eigvals` is steps 1 to 3 and 6 without vectors (the wrapped routine computes vectors anyway; no speed gain).

Accuracy to expect: backward stable (residual `|A v - λ v| <= 1e-13 |A| |v|`). Eigenvalues of well-conditioned matrices agree with numpy to 1e-12 relative. Near-defective eigenvalues (the DCM Jacobian) agree to about 1e-11 **measured**; an exactly defective pair of size `m` is only determined to `(1e-16 |A|)^(1/m)`, a property of the problem and not of the code.

Cost **measured** (`ml-matrix`, random matrices): n = 128: 26 ms; 256: 227 ms; 512: 1.2 s. Scales as n^3.

### 4.8 Symmetric, generalised symmetric, SVD (`eigsym.ts`, `svd.ts`)

`eigSym`: symmetrise, `new EigenvalueDecomposition(M, { assumeSymmetric: true })`; values come ascending (**checked**); apply the sign rule.

`eigSymGen(K, M)`, both symmetrised first:

1. `s[i] = 1 / sqrt(M[i][i])` (throw "not positive definite" if any diagonal entry is not `> 0`). `K' = S K S`, `M' = S M S` with `S = diag(s)`. This unit-diagonal scaling removes the conditioning that comes only from mixed units (translations and rotations, grams and kilograms).
2. `L = cholesky(M')`.
3. `C = L^-1 K' L^-T` by two triangular solves; symmetrise `C`.
4. `{ values, Y } = eigSym(C)`.
5. `X = S L^-T Y` (back-substitution, then scale row `i` by `s[i]`). Apply the sign rule.

Accuracy: `X^T M X = I` to 1e-14. An eigenvalue `λ_i` has relative error about `1e-16 * λ_max / λ_i` (**measured** 7e-9 for a spread of 1e8, the same as LAPACK's reduction). So with stick modes near 50 kHz in the same model as 5 Hz population modes, the population frequencies are good to about 1e-8 relative. That is fine for mode lists and for reduction bases, and it is why the 1e-6 and 1e-9 criteria must be met by direct solves and not through modes.

`svd`: `new SingularValueDecomposition(M, { autoTranspose: true })`; `u = leftSingularVectors`, `s = diagonal`, `v = rightSingularVectors`, already thin and descending (**checked** for 5 x 3, 3 x 5, 4 x 4, 5376 x 12). Copy into `RMatrix`. `lstsq`: `x = V diag(1/s_i or 0) U^T b`. `pinv`: `V diag(1/s_i or 0) U^T`.

### 4.9 Matrix exponential and zero-order hold (`expm.ts`)

Higham, "The scaling and squaring method for the matrix exponential revisited", SIAM J. Matrix Anal. Appl. 26 (2005), degree 13 only, preceded by balancing:

```
B = copy of A;  d = balance(B, n)
norm = max column sum of |B|                       (1-norm)
s = norm > θ ? ceil(log2(norm / θ)) : 0            θ = 5.371920351148152
B = B / 2^s
B2 = B·B;  B4 = B2·B2;  B6 = B4·B2
U = B · ( B6·(b13·B6 + b11·B4 + b9·B2) + b7·B6 + b5·B4 + b3·B2 + b1·I )
V =       B6·(b12·B6 + b10·B4 + b8·B2) + b6·B6 + b4·B4 + b2·B2 + b0·I
R = solve(V - U, V + U)
repeat s times: R = R·R
result[i][j] = R[i][j] * d[i] / d[j]
b0..b13 = 64764752532480000, 32382376266240000, 7771770303897600, 1187353796428800, 129060195264000,
          10559470521600, 670442572800, 33522128640, 1323241920, 40840800, 960960, 16380, 182, 1
```

It uses `matmul` and `solve` from the same package. **Measured** against 60-digit arithmetic: DCM Jacobian times 0.1, 1, 8 ms: 1e-16, 2e-16, 1e-15; stiff oscillators at 20 kHz and 200 kHz with a 1 ms step: 2e-15, 8e-14; a coupled 12-state model spanning 5.7 Hz to 60 kHz: 2e-14 (scipy: 2e-14).

`c2d(A, B, dt)`: build the `(n + m)` square matrix `[[A·dt, B·dt], [0, 0]]`, take `expm`; `ad` is the top-left `n x n` block, `bd` the top-right `n x m` block. This is exact for an input held constant over each step. **Measured** on the DCM Jacobian at 1 ms: 2e-16.

Cost: about `(9 + s)` matrix products. Real `matmul` **measured**: n = 64: 0.25 ms; 100: 1 ms; 200: 6 ms; 300: 21 ms; 600: 254 ms. So `c2d` at 64 states is about 3 ms, at 200 states about 0.1 s, at 600 states about 4 s. Each time step afterwards is one `matvec`: about 4 µs at 64 states, 40 µs at 200, 0.36 ms at 600. A 100 s record at 1 kHz (1e5 steps) therefore costs 0.4 s, 4 s and 36 s. **Advice to machine and experiment: time-step a model of at most about 200 states.**

Newmark, if the machine planner prefers it: factor `M + γ dt C + β dt² K` once with `lu`, then `luSolve` per step. No extra foundation function is needed.

### 4.10 FFT and windows (`fft.ts`, `window.ts`)

`import FFT from "fft.js";` (default import; **checked** under this `tsconfig.json`).

Power-of-two plan (`n >= 2`): hold one `FFT(n)` and two interleaved `Float64Array(2n)` scratch buffers. `forward(re, im)`: interleave into the first buffer, `f.transform(out, in)`, de-interleave back into `re`, `im`. `n = 1`: nothing to do.

Other lengths, Bluestein (IEEE Trans. Audio Electroacoust. 18, 1970): `m = nextPow2(2n - 1)`; chirp `w[k] = exp(-i π ((k·k) mod 2n) / n)` for `k = 0..n-1` (the `mod 2n` keeps the angle accurate for large `k`; `k·k` is exact in a double up to n = 9e7). Precompute `Bhat = FFT_m(b)` with `b[0] = 1`, `b[k] = b[m - k] = conj(w[k])` for `k = 1..n-1`, zero elsewhere. Then `a[k] = x[k] w[k]` zero-padded to `m`; `c = IFFT_m( FFT_m(a) · Bhat )`; `X[k] = w[k] c[k]` for `k < n`.

Inverse for every length: `inverse(re, im)` = `forward(im, re)` (swap the two arrays), then multiply both by `1/n`. (Identity: `ifft(x) = swap(fft(swap(x))) / n`, where swap exchanges real and imaginary parts.)

`rfft(x)`: full transform of `(x, 0)`, keep bins `0..floor(n/2)`. `irfft(X, n)`: rebuild the full spectrum by conjugate symmetry (`X[n - k] = conj(X[k])`), inverse transform, return the real part. `fftFreqs(n, fs)[k] = (k < ceil(n/2) ? k : k - n) · fs / n`. `rfftFreqs(n, fs)[k] = k · fs / n`. `fft` and `ifft` build a plan per call; hot loops should hold a plan from `createFft`.

Windows, with `N = n` when periodic and `N = n - 1` when symmetric, `k = 0..n-1`: `rect = 1`; `hann = 0.5 - 0.5 cos(2πk/N)`; `hamming = 0.54 - 0.46 cos(2πk/N)`; `blackman = 0.42 - 0.5 cos(2πk/N) + 0.08 cos(4πk/N)`. `n = 1` returns `[1]`.

Anchors: `fft([0,1,...,7])[1] = -4 + 9.65685424949238i`. `getWindow("hann", 8) = [0, 0.1464466094067262, 0.5, 0.8535533905932737, 1, 0.8535533905932737, 0.5, 0.1464466094067262]`.

Scaling reminder for experiment (contract `units.ts` rule 6): with window `w` and sampling rate `fs`, the periodogram `X_i conj(X_j) / (fs · Σ w²)` is the two-sided density per Hz; white noise of variance `s²` then averages to `s² / fs`. Acceptance test F-18 checks this with foundation's FFT and generator.

### 4.11 Random numbers (`rng.ts`)

All integer steps are 32-bit unsigned (`>>> 0`, `Math.imul`).

```
rotl(x, k) = (x << k) | (x >>> (32 - k))
mix32(z):  z = z + 0x9E3779B9;  z ^= z >>> 16;  z = imul(z, 0x21F0AAAD);  z ^= z >>> 15;  z = imul(z, 0x735A2D97);  z ^= z >>> 15;  return z

createRng(seed):
  lo = seed mod 2^32;  hi = floor(seed / 2^32)
  h = lo ^ imul(hi + 0x9E3779B9, 0x85EBCA6B)
  for i in 0..3:  h = h + 0x9E3779B9;  word[i] = mix32(h)
  state from words

state from words (w0..w3):  if all four are 0, use (1, 0, 0, 0).  root = copy of words;  s = copy of words;  no cached normal

next() -> uint32          (xoshiro128**, Blackman and Vigna 2018)
  r = imul(rotl(imul(s1, 5), 7), 9);  t = s1 << 9
  s2 ^= s0;  s3 ^= s1;  s1 ^= s2;  s0 ^= s3;  s2 ^= t;  s3 = rotl(s3, 11);  return r

uniform():  a = next() >>> 5;  b = next() >>> 6;  return (a * 67108864 + b) / 9007199254740992
normal():   if a value is cached, return it and clear the cache
            u1 = 1 - uniform();  u2 = uniform();  r = sqrt(-2 ln u1);  θ = 2π u2
            cache r sin θ;  return r cos θ                        (Box and Muller)
fork(key):  k = imul(key + 1, 0x9E3779B1)
            child words c[0] = mix32(root[0] ^ k),  c[i] = mix32(root[i] ^ rotl(k, 8 i)) for i = 1, 2, 3
            child = state from words (c)                           (the parent's s and cache are untouched)
```

`fillNormal(out, mean = 0, sd = 1)` writes `mean + sd * normal()` in order; `fillUniform(out, lo = 0, hi = 1)` writes `lo + (hi - lo) * uniform()`.

Golden values (from the Python mirror, **checked** equal in Node): `createRng(42)`: first four `next()` are `2981531395, 1526833212, 1465749526, 2616422951`; from a fresh `createRng(42)` the first three `uniform()` are `0.6941918757222112, 0.3412714049904304, 0.8996364860560262`; from a fresh one the first three `normal()` are `-0.8351806642278833, 1.2930847208117167, -1.3549532006433376`; `createRng(42).fork(3)` first three `uniform()` are `0.014213647190115308, 0.5809215353632045, 0.8311550548104897`.

Quality **measured** on the Python mirror: 200 000 normals: mean -0.0007, sd 1.0000, kurtosis 2.98; uniform lag-1 correlation -0.0004; parent against forks over 50 000 draws: |correlation| below 0.005; first normal of seeds 0..19999: sd 0.996, lag correlation 0.007 (neighbouring seeds are unrelated).

### 4.12 Levenberg-Marquardt (`optimize.ts`)

Minimise `F(x) = 0.5 |r(x)|²`. Damping update after Nielsen (Madsen, Nielsen, Tingleff, "Methods for non-linear least squares problems", 2nd ed., IMM DTU 2004, algorithm 3.16), with Marquardt's diagonal scaling and a projected active set for bounds. The Python prototype of exactly this pseudo-code gave the numbers quoted in section 6.

```
x = clip(x0, lower, upper);  r = residual(x)   (throw if non-finite);  F = 0.5 r·r
J = jacobian(x, r);  A = JᵀJ;  g = Jᵀr
free_j = not( (x_j <= lower_j and g_j > 0) or (x_j >= upper_j and g_j < 0) )
g0 = max_j |g_j| over free j
λ = lambda0;  ν = 2;  it = 0;  reason = "maxIterations"
loop while it < maxIterations:
  recompute free from the current x and g
  if max_j |g_j| over free j <= tolGrad * g0:  reason = "gradient"; stop
  it += 1
  D_j = max(A_jj, 1e-12 * max_k A_kk)          (1 for all j if max_k A_kk == 0)
  solve (A_ff + λ diag(D_f)) h_f = -g_f over the free set by Cholesky;  h = 0 on the rest
     if Cholesky fails:  λ *= ν;  ν *= 2;  continue
  if max|h| > maxStep:  h *= maxStep / max|h|
  x_new = clip(x + h, lower, upper);  h = x_new - x
  if |h|₂ <= tolX * (|x|₂ + tolX):  reason = "step"; stop
  r_new = residual(x_new);  F_new = 0.5 r_new·r_new, or +Infinity if any entry is non-finite
  pred = -(h·g) - 0.5 hᵀA h
  ρ = pred > 0 ? (F - F_new) / pred : -1
  if ρ > 0 and F_new finite:
     dF = F - F_new;  x, r, F = x_new, r_new, F_new
     J = jacobian(x, r);  A = JᵀJ;  g = Jᵀr
     λ *= max(1/3, 1 - (2ρ - 1)³);  ν = 2
     record { iteration: it, x: copy, cost: F, lambda: λ, accepted: true }
     if dF <= tolCost * (F + dF):  reason = "cost"; stop
  else:
     λ *= ν;  ν *= 2
     record { iteration: it, x: copy, cost: F, lambda: λ, accepted: false }
     if λ > 1e16:  reason = "stalled"; stop
converged = reason is "gradient", "step" or "cost"
```

The small Cholesky solve is a private function inside `optimize.ts` (the signal package does not import the dense package). `JᵀJ` and `Jᵀr` are formed with plain loops over the row-major `J`.

Forward-difference Jacobian (default, and `fdJacobian` with `central: false`): for each `j`, `h = step * max(1, |x_j|)`; inside the optimiser, if `x_j + h > upper_j` use `-h`; column `j` is `(f(x + h e_j) - f0) / h`. `central: true` uses `(f(x + h e_j) - f(x - h e_j)) / (2h)`. `fdJacobian` evaluates `f(x)` itself unless `f0` is given. Inside the optimiser every such call is a residual evaluation and is counted in `evaluations`.

Core and drivers:

```ts
type LmRequest = { kind: "residual"; x: Float64Array } | { kind: "jacobian"; x: Float64Array; r: Float64Array };
function* lmCore(x0: ArrayLike<number>, opts: LmOptionsAsync): Generator<LmRequest, LmResult, Float64Array>
```

The core yields a `"jacobian"` request only when `opts.jacobian` exists; otherwise it yields `n` `"residual"` requests for the finite differences. `levenbergMarquardt` loops `step = gen.next(answer)` calling the user functions directly; `levenbergMarquardtAsync` does the same with `await`. The vector handed to the user is a copy, so user code cannot corrupt the optimiser's state.

How experiment gets a MAP fit from this: append rows `sqrt(prior precision_j) * (x_j - prior mean_j)` to a residual already divided by the noise standard deviation. The Laplace covariance is then `inv(JᵀJ)` of the returned Jacobian.

### 4.13 Statistics (`stats.ts`)

`variance = Σ(x - mean)² / (n - ddof)`; `rms = sqrt(Σx² / n)`. `quantile(x, q)`, `0 <= q <= 1`: sort a copy; `h = (n - 1) q`; `lo = floor(h)`; result `x[lo] + (h - lo)(x[min(lo + 1, n - 1)] - x[lo])`. `median = quantile(x, 0.5)`. `linearFit`: `slope = Sxy / Sxx`, `intercept = ȳ - slope x̄`, `r2 = Sxy² / (Sxx Syy)`, `slopeStdErr = sqrt( (Σ residual² / (n - 2)) / Sxx )`. `linspace(a, b, n)`: `a + (b - a) k / (n - 1)`, last value exactly `b`; `n = 1` gives `[a]`.

---

## 5. Work packages

Both packages: `after: []`, `needs: []`. They share no file.

### WP `foundation-dense` — dense real and complex algebra

**Owns:** `src/foundation/index.ts`, `src/foundation/dense/`.

**Delivers:** every file listed under `dense/` in 3.1 with exactly the listed exports and the semantics of 3.2; `index.ts` verbatim from 3.1; unit tests beside each file.

**Order of work:** `types.ts`, `rmatrix.ts`, `lu.ts`, `cholesky.ts`, `ctensor.ts`, `clu.ts`, `freqresp.ts`, `internal-balance.ts`, `eig.ts`, `eigsym.ts`, `svd.ts`, `expm.ts`, `index.ts`.

**Unit tests to write (self-checking, no fixtures needed):** residual checks for `solve`/`csolve` on matrices from a local linear congruential generator; `lu` on a matrix that needs pivoting and on a singular one; `cmatmul` batching rule and its throw cases; `eig` on `[[0,1],[-1,0]]` (values `+i`, `-i` in that order), on a companion matrix with roots 1..5, on a 2 x 2 Jordan block, on a NaN (throws); `balance` leaves eigenvalues unchanged and returns powers of two; `eigSymGen` on a uniform spring chain against `λ_j = (4k/m) sin²(jπ / (2(n+1)))`; `expm` of zeros, of a nilpotent matrix (finite series), of `[[0,-π],[π,0]]` (equals `-I`), and the stiff-oscillator closed form; `c2d` fixed point `(I - ad)^-1 bd = -A^-1 B`.

**Definition of done:**

- `npx tsc --noEmit` reports no error in `src/foundation/dense/**` (errors in `index.ts` that come only from `signal/` files not yet present are expected until the other package lands).
- `npx eslint src/foundation/dense src/foundation/index.ts` is clean. No `any` in exported signatures.
- `npx vitest run src/foundation/dense` passes.
- The complex LU inner loop is the one in 4.4 (no per-element function calls, no object allocation inside the factorisation). The implementer measures 42 factorisations at n = 200 and reports the number; it must be within a factor of 2 of 138 ms on this machine.
- No file outside the owned paths is created or changed. `signal/` is not imported.

### WP `foundation-signal` — FFT, random numbers, optimiser, statistics, fixtures

**Owns:** `src/foundation/signal/`, `oracle/foundation_fixtures.py`, `fixtures/foundation/`.

**Delivers:** every file listed under `signal/` in 3.1 with exactly the listed exports; unit tests beside each; the fixture generator and its committed output (schemas in 6.2).

**Unit tests to write:** FFT round trip and Parseval for n = 1, 2, 3, 8, 125, 500, 1024; a single complex exponential lands in one bin with value `n`; plan in-place results equal `fft`; the golden generator values of 4.11; `fork` does not advance the parent; optimiser on Rosenbrock (analytic and finite-difference Jacobian), on a linear problem, with an upper bound, with `maxIterations: 5`; sync and async drivers return identical `x`; statistics against hand-computed small cases.

**Fixture generator `oracle/foundation_fixtures.py`:**

- First lines: `# /// script`, `# requires-python = ">=3.10"`, `# dependencies = ["numpy", "scipy"]`, `# ///`. Run from `sim/` with `uv run --no-project oracle/foundation_fixtures.py`. It writes the seven files of 6.2 into `fixtures/foundation/` (path resolved from `__file__`, not the working directory) and prints one line per file.
- Deterministic: every case draws from `numpy.random.default_rng([20261217, case_index])`. Running it twice gives byte-identical files (`json.dump(..., indent=None, separators=(",", ":"))`, floats as Python writes them, which round-trips doubles exactly).
- The generator's own reference for the random-number stream is a pure-Python mirror of 4.11 (32-bit masks). It must reproduce the golden values in 4.11; assert that in the script.
- The DCM Jacobian cases import `jacobian` and `default_theta` from `oracle/spike/spike.py` (add that directory to `sys.path`; importing it runs nothing). Set `sys.dont_write_bytecode = True` before that import: `oracle/spike/__pycache__/spike.cpython-314.pyc` is tracked in git and a plain import rewrites it, which would dirty a path this package does not own. Do not edit the spike.
- Each case asserts the property stated for it in 6.2 (for example condition number below a bound). If an assertion trips, change that case's index in the seed and say so in the returned notes; never loosen the assertion.
- If scipy cannot be imported the script exits with an error; it never writes a partial set.

**Definition of done:**

- `npx tsc --noEmit` reports no error in `src/foundation/signal/**`; `npx eslint src/foundation/signal` is clean; `npx vitest run src/foundation/signal` passes.
- `fixtures/foundation/` holds the seven files; a second run of the generator leaves `git diff` empty.
- `dense/` is not imported. No file outside the owned paths is created or changed (in particular `index.ts` is not touched).

### Integration (the unit's integrator)

`npm run check` green, including `tests/acceptance/foundation/`. `index.ts` must export exactly the 81 functions and 14 types of section 0 (test F-01 checks the functions).

---

## 6. Acceptance test specifications

Location: `tests/acceptance/foundation/`. Suggested files: `surface.test.ts`, `real.test.ts`, `complex.test.ts`, `eig.test.ts`, `expm.test.ts`, `fft.test.ts`, `rng.test.ts`, `optimize.test.ts`, `stats.test.ts`, `perf.test.ts`, plus a helper `helpers.ts`.

GRAND_PLAN section 8 lists no criterion for foundation, so every test is "extra". Each names the downstream criterion it protects.

### 6.1 Rules for the test author

- Import only from `../../../src/foundation` (the index) and `../../../src/contracts`.
- Load fixtures with `JSON.parse(readFileSync(new URL("../../../fixtures/foundation/<file>.json", import.meta.url), "utf8"))`, not with `import`, so type-checking does not depend on generated files.
- Random test matrices that are not from fixtures come from a local generator in `helpers.ts`, not from the code under test: `s = (Math.imul(s, 1664525) + 1013904223) >>> 0; value = s / 4294967296 - 0.5`.
- "rel" below always means `|got - want|_F / |want|_F` over the whole array.
- A fixture real matrix `{rows, cols, data}` becomes `rmat(rows, cols, data)`; a fixture complex array `{shape, re, im}` becomes `ctensor(shape, re, im)`.

### 6.2 Fixture schemas (`fixtures/foundation/`)

```ts
type JMat = { rows: number; cols: number; data: number[] };      // real, row-major
type JC   = { shape: number[]; re: number[]; im: number[] };     // complex, row-major
type Meta = { generator: string; numpy: string; scipy: string; seed: number };
```

**`linalg.json`**

```ts
{ meta: Meta,
  solve:  { name: string; a: JMat; b: JMat; x: JMat; inv: JMat; det: number; sign: number; logabsdet: number; cond: number }[],
  csolve: { name: string; a: JC; b: JC; x: JC; inv: JC; det: { re: number; im: number }; cond: number }[],
  lstsq:  { name: string; a: JMat; b: JMat; x: JMat; rank: number; s: number[] }[],
  resolvent: { name: string; a: JMat; b: JMat; c: JMat; freqs: number[]; t: JC }[] }
```

- `solve` cases, `a = normal(n, n) + 2 sqrt(n) I`, `b = normal(n, 3)`; names and sizes: `n1` (1), `n2` (2), `n5` (5), `n20` (20), `n60` (60). Generator asserts `cond < 1e3`. Reference: `numpy.linalg.solve`, `inv`, `det`, `slogdet`.
- `csolve` cases, `a = normal + i normal + 2 sqrt(n) I`, `b` complex `[n, 4]`: `n1`, `n3`, `n16`, `n64`; plus `dyn16`: `K - ω² M + i ω C` for a 16-mass chain (masses 0.02, springs 100 to 6000 log-spaced, dampers 1 to 14 log-spaced to ground, `ω = 2π·10`), `b = I[:, :4]`. Assert `cond < 1e6`.
- `lstsq` cases through `numpy.linalg.lstsq(a, b, rcond=None)`: `tall-20x4`, `square-5`, `wide-3x6`, `rankdef-8x5` (product of an 8 x 3 and a 3 x 5 normal matrix; assert rank 3). `b` has 2 columns. `s` are the singular values.
- `resolvent` cases: `dcm32`: `a, b` from the spike's `jacobian(default_theta())`, `c = observer()`, `freqs = 4..45`, `t[f] = c · solve(2πi f I - a, b)`, shape `[42, 4, 4]`.

**`eig.json`**

```ts
{ meta: Meta,
  general:     { name: string; a: JMat; values: { re: number[]; im: number[] }; cond_v: number }[],   // numpy order
  symmetric:   { name: string; a: JMat; values: number[] }[],                                        // ascending
  generalized: { name: string; k: JMat; m: JMat; values: number[] }[] }                              // ascending, scipy.linalg.eigh(k, m)
```

- `general`: `rand6`, `rand12`, `rand40` (`normal(n, n)`; assert `cond_v < 1e4`), `rot2` (`[[0,1],[-1,0]]`), `companion5` (roots 1, 2, 3, 4, 5), `dcm32` (spike Jacobian, no delay), `critical2` (`[[0,1],[-250000,-1000]]`).
- `symmetric`: `sym1`, `sym2`, `sym10`, `sym60` (`(G + Gᵀ)/2`).
- `generalized`: `spd30` (`K = G Gᵀ + 30 I`, `M = H Hᵀ·0.01 + I`), `scaled20` (same construction for n = 20, then `M` and `K` congruence-scaled by `diag(10^u)`, `u` uniform in [-2, 0]).

**`expm.json`**

```ts
{ meta: Meta,
  expm: { name: string; a: JMat; e: JMat }[],                                   // scipy.linalg.expm
  c2d:  { name: string; a: JMat; b: JMat; dt: number; ad: JMat; bd: JMat }[] }  // scipy.signal.cont2discrete(..., method="zoh")
```

- `expm`: `rand6` (normal), `rand20x10` (10 · normal(20, 20)), `small8` (1e-3 · normal), `nilpotent5` (strict upper triangle of ones), `zeros3`, `rot2` (`[[0,-π],[π,0]]`), `dcm32-1ms`, `dcm32-8ms` (spike Jacobian times 1e-3 and 8e-3), `osc-stiff` (`[[0,1],[-ω²,-2ζω]] · 1e-3`, `ω = 2π·2e4`, `ζ = 0.01`).
- `c2d`: `dcm32-1ms` (spike `J`, `B`, `dt = 1e-3`), `chain3` (3 masses, 6 states, 1 input, `dt = 1e-3`).

**`fft.json`**

```ts
{ meta: Meta,
  fft:      { n: number; x: JC; X: JC }[],                          // numpy.fft.fft, n in 1, 2, 8, 64, 3, 5, 12, 125, 500, 1000
  rfft:     { n: number; x: number[]; X: JC }[],                    // numpy.fft.rfft, n in 8, 9, 500
  windows:  { kind: string; n: number; periodic: boolean; w: number[] }[],   // scipy.signal.get_window(kind, n, fftbins=periodic); kinds hann, hamming, blackman; n in 8, 9; both flags
  fftfreq:  { n: number; fs: number; f: number[] }[],               // n in 8, 9; fs = 125
  rfftfreq: { n: number; fs: number; f: number[] }[] }
```

**`rng.json`**

```ts
{ meta: Meta,
  streams: { seed: number; uniform: number[]; normal: number[]; fork3_uniform: number[]; fork3_fork1_normal: number[] }[] }
```

Seeds `0, 1, 42, 4294967301, 9007199254740991`. Each array comes from a **fresh** generator made with that seed: `uniform` 16 values of `uniform()`; `normal` 16 values of `normal()`; `fork3_uniform` 8 values of `uniform()` from `fork(3)`; `fork3_fork1_normal` 8 values of `normal()` from `fork(3).fork(1)`.

**`optimize.json`**

```ts
{ meta: Meta,
  expfit: { t: number[]; y: number[]; x0: number[]; x: number[]; cost: number },      // model p0 exp(-p1 t) + p2; t = linspace(0, 4, 40); truth (2.5, 1.3, 0.5) plus normal noise sd 0.05; x0 = (1, 1, 0)
  rosenbrockBounded: { x0: number[]; lower: (number | null)[]; upper: (number | null)[]; x: number[]; cost: number },  // null = unbounded; upper = [0.8, null]
  linear: { a: JMat; b: number[]; x: number[] } }                                       // 30 x 5, numpy.linalg.lstsq
```

References from `scipy.optimize.least_squares` with the analytic Jacobian and `xtol = ftol = gtol = 1e-15`; `cost` is scipy's (0.5 times the sum of squares).

**`stats.json`**

```ts
{ meta: Meta,
  samples: { x: number[]; mean: number; var0: number; var1: number; std1: number; rms: number; median: number; q: { p: number; value: number }[] }[],  // lengths 1, 2, 7, 100; p in 0, 0.1, 0.25, 0.5, 0.9, 1
  linfit:  { x: number[]; y: number[]; slope: number; intercept: number; r2: number; slopeStdErr: number }[] }                                       // scipy.stats.linregress; lengths 3, 50
```

### 6.3 Tests

| Id | Protects | Builds | Asserts |
|---|---|---|---|
| F-01 surface | every other plan | `import * as f from index` | The set of runtime export names equals exactly the 81 function names of Appendix A (types are not visible at run time): none missing, none extra, each `typeof === "function"`. |
| F-02 real solve | M1, E-fit | Every `linalg.json` `solve` case; local random 100 x 100 with 5 right-hand sides; `[[0,1],[1,0]]`; `[[1e-20,1],[1,1]]`; a singular 3 x 3 | `solve` against fixture `x`: rel <= 1e-12. Local case: `\|A X - B\|_F <= 1e-12 \|A\|_F \|X\|_F`. Tiny-pivot case solved to 1e-14 against the exact solution of right-hand side `[1, 2]`. `solve` and `inv` throw on the singular matrix; `det` returns 0; `lu(...).singular` is true. Vector overload returns a `Float64Array` equal to the one-column matrix result. Inputs are bit-identical after the call. |
| F-03 inverse, determinant | E6 Laplace terms | `solve` fixture cases | `inv` rel <= 1e-12; `det` relative error <= 1e-11; `slogdet` sign equal, `logabsdet` absolute error <= 1e-10. For the `n60` fixture matrix multiplied by 1e6, `det` may be `Infinity` but `slogdet` is finite and its `logabsdet` equals the fixture's `logabsdet + 60 ln(1e6)` to 1e-9. `cholesky` of `AᵀA + I`: `L Lᵀ` rel <= 1e-13, upper triangle of `L` exactly zero, `choleskySolve` rel <= 1e-12 against `solve`; `cholesky` of `diag(1, -1)` throws. |
| F-04 complex solve | T1, M1, M2 | Every `csolve` case; local random complex 200 x 200 with 8 right-hand sides; a batched `[5, 6, 6]` stack | Fixture `x`: rel <= 1e-12; `cinv`: rel <= 1e-11; `cdet`: relative error <= 1e-11. Local: residual <= 1e-12 as in F-02. Batched `csolve` equals a loop of single solves exactly (`===` on every entry), for both a shared `[n, k]` and a stacked `[F, n, k]` right-hand side. Singular complex matrix throws. `clu` default leaves the input unchanged; with `overwrite: true` the returned arrays are the input's arrays. |
| F-05 one mass, exact | M1 ("exact to 1e-9") | `m = 0.02`, `k = m/τ²`, `c = 2m/τ` for `τ` in 2, 16, 28 ms; the 42 integer bins 4..45; state-space form `[[0,1],[-k/m,-c/m]]`, `B = [0, 1/m]`, `C = [1, 0]` | `freqResponse` equals `1 / (k - ω² m + i ω c)` with relative error <= 1e-12 at every bin (**measured** in numpy: 1e-14). The same through `csolve` on the 1 x 1 dynamic stiffness: <= 1e-14. |
| F-06 DCM resolvent | T1 (1e-8), M2 (1e-6) | `linalg.json` `resolvent` `dcm32` | `freqResponse(a, b, c, freqs)` against `t`: rel <= 1e-11 (**measured** 2.5e-15). Result shape `[42, 4, 4]`. |
| F-07 CTensor helpers | the error metric | Local random tensors | `cmatmul` `[3,4,5] x [3,5,2]`, `[4,5] x [3,5,2]`, `[3,4,5] x [5,2]` each equal an explicit triple loop to 1e-14; `[3,4,5] x [2,5,2]` throws. `cadjoint(cadjoint(a))` equals `a` exactly; `cadjoint` of `[F, m, n]` has shape `[F, n, m]` and entry `(f, j, i)` is the conjugate of `(f, i, j)`. `cmatmul(a, cadjoint(a))` is Hermitian to 1e-14. `cnorm` equals `sqrt(Σ re² + im²)` to 1e-15. `relativeError(a, a) === 0`; `relativeError(a·(1 + ε), a)` equals `ε` to 1e-12 absolute for `ε = 1e-6`; `relativeError(b + d, b)` equals `cnorm(d) / cnorm(b)` to 1e-15; zero reference gives `0` for equal and `Infinity` for different; unequal shapes throw. `cslice` then `csetSlice` round-trips; `cget`/`cset`/`coffset` agree with row-major order; `toComplex`/`realPart` round-trip; `rmatFromRows`/`rmatToRows` round-trip. |
| F-08 general eigen | T2, M-modes | Every `eig.json` `general` case | For every pair: `\|A v - λ v\|₂ <= 1e-12 \|A\|_F` with `\|v\|₂ = 1` to 1e-13. Largest-modulus component of each vector is real positive (imaginary part <= 1e-13). Order: real parts non-increasing; a value with positive imaginary part is followed immediately by its conjugate. Values against the fixture as multisets (greedy nearest match), error relative to `max(1, \|λ\|)`: `rand*` <= 1e-10, `rot2` <= 1e-14, `companion5` <= 1e-9, `dcm32` <= 1e-8 (**measured** 1e-11), `critical2` <= 1e-5. `dcm32`: `values.re[0]` equals the fixture's largest real part to 1e-6 absolute (about -32.6). `eigvals` equals `eig(...).values` exactly. NaN input throws. |
| F-09 symmetric eigen | M-modes | `symmetric` and `generalized` cases; a uniform chain: `K` tridiagonal `(2k, -k)`, `M = m I`, n = 10, `k = 3000`, `m = 0.02` | `eigSym`: values ascending, against fixture <= 1e-12 `\|A\|_F`; `\|A V - V Λ\|_F <= 1e-12 \|A\|_F`; `\|VᵀV - I\|_max <= 1e-12`. `eigSymGen`: chain values equal `(4k/m) sin²(jπ/22)`, `j = 1..10`, to 1e-11 relative; `spd30` values against fixture <= 1e-10 relative; `scaled20` values <= 1e-7 relative; for all: `\|XᵀMX - I\|_max <= 1e-10` and `\|K X - M X Λ\|_F <= 1e-10 \|K X\|_F`. `eigSymGen(K, diag(1, ..., 1, 0))` throws. |
| F-10 SVD, least squares | E6, AR fit | Local 200 x 12, 3 x 5, 6 x 6; `lstsq` cases | `u diag(s) vᵀ` rel <= 1e-12; `uᵀu` and `vᵀv` equal `I` to 1e-12; `s` non-increasing, non-negative; shapes thin. `singularValues` equals `svd(...).s` exactly. `lstsq` against fixture `x`: rel <= 1e-10 for all four cases (the wide and rank-deficient ones check the minimum-norm solution); fixture `s` to 1e-11 relative on values above 1e-10. `pinv(a)` satisfies `a·pinv(a)·a = a` to 1e-11. |
| F-11 matrix exponential | M1 time stepping, E1 | Every `expm` case; analytic stiff oscillator | Against fixture `e`: rel <= 1e-12, except `osc-stiff` and `dcm32-8ms` <= 1e-11. `zeros3` gives `I` exactly; `nilpotent5` equals the finite series `Σ Aᵏ/k!` (k = 0..4) to 1e-14 relative; `rot2` equals `-I` to 1e-14. `expm(A)·expm(A)` equals `expm(2A)` for `rand6`: rel <= 1e-12. `osc-stiff` in scaled coordinates (`D = diag(1, 1/ω)`, compare `D R D⁻¹`) against the closed form of an under-damped oscillator, `e^{At} = e^{-σt} [[cos ω_d t + (σ/ω_d) sin ω_d t, (1/ω_d) sin ω_d t], [-(ω²/ω_d) sin ω_d t, cos ω_d t - (σ/ω_d) sin ω_d t]]` with `σ = ζω`, `ω_d = ω sqrt(1 - ζ²)`, `t = 1e-3`: rel <= 1e-11 (**measured** 2e-15; without balancing it would be 2e-5). |
| F-12 zero-order hold | M1 ("time stepping agrees with frequency response to 1%"), E1 | `c2d` fixture cases; one oscillator `τ = 16 ms` as `A = [[0,1],[-1/τ²,-2/τ]]`, `B = [[0],[1/τ]]` | Against fixture `ad`, `bd`: rel <= 1e-11. Fixed point: `(I - ad)⁻¹ bd` equals `-A⁻¹B` (through `solve`) rel <= 1e-9 for `dcm32-1ms` (**measured** 1.5e-13). Stepping the oscillator 200 steps of 1 ms from rest under a constant input 1 equals the analytic step response of a critically damped system `x(t) = τ (1 - (1 + t/τ) e^{-t/τ})` (for `x'' + 2x'/τ + x/τ² = u/τ`) at every sample to 1e-12 relative to `τ` (**measured** 3e-15). Composition: `c2d(dt)` applied twice equals `c2d(2dt)` under a constant input, rel <= 1e-12. |
| F-13 FFT values | E1 | Every `fft` and `rfft` fixture case | `fft` against `X`: rel <= 1e-12 (all lengths, power of two or not). `ifft(fft(x))` against `x`: rel <= 1e-12. `rfft` against fixture: rel <= 1e-12; `irfft(rfft(x), n)` against `x`: rel <= 1e-12 for even and odd `n`. `fftFreqs`, `rfftFreqs` equal fixtures to 1e-15. `fft` of `[0..7]`, bin 1 equals `-4 + 9.65685424949238i` to 1e-13. |
| F-14 FFT conventions | E1, units rule 6 | `x[j] = exp(2πi·3j/n)` for `n` in 16, 500 | `X[3] = n` to 1e-10 relative and every other bin `<= 1e-10 n` (sign and scaling). Parseval: `Σ\|x\|² = Σ\|X\|²/n` to 1e-12 on local random input, `n` in 64, 125. Linearity to 1e-13. `createFft(n).forward` in place gives the same numbers as `fft` exactly; `inverse` after `forward` restores the input to 1e-12; a plan reused 3 times gives identical output each time. `nextPow2` of 1, 2, 3, 1000, 1024 is 1, 2, 4, 1024, 1024. `createFft(0)` and `createFft(2.5)` throw. |
| F-15 windows | E1 | `windows` fixture | Every case to 1e-14 absolute. Default equals `periodic: true`. `getWindow("rect", 5)` is all ones. `getWindow("hann", 1)` is `[1]`. Unknown kind throws. |
| F-16 generator, golden | rule 5 (determinism) | `rng.json`; the hard-coded seed-42 values of 4.11 | `uniform` sequences equal the fixture exactly (`===`); `normal` to 1e-13 absolute; `fork3_uniform` exactly; `fork3_fork1_normal` to 1e-13. The seed-42 literals of 4.11 hold. Two generators with the same seed give identical sequences; seeds 1 and 2 differ in the first value. `fillNormal` equals repeated `normal()` exactly, and `fillNormal(out, 3, 2)` equals `3 + 2·` those values to 1e-15. `fork(5)` leaves the parent's next 10 values unchanged, and taking 100 values from the parent first does not change what `fork(5)` gives. `createRng(-1)`, `createRng(1.5)`, `createRng(2**53)`, `createRng(NaN)` throw. |
| F-17 generator, statistics | E1, E3 | `createRng(12345)`, 200 000 draws | Uniform: all in `[0, 1)`; mean within 0.5 ± 0.005; variance within 1/12 ± 0.002; lag-1 correlation magnitude <= 0.01. Normal: mean magnitude <= 0.01; sd within 1 ± 0.01; skewness magnitude <= 0.03; kurtosis within 3 ± 0.1. `createRng(7)` against its `fork(0)` and `fork(1)`, 50 000 normals each: every pairwise correlation magnitude <= 0.02. First normal of seeds 0..4999: sd within 1 ± 0.05, lag-1 correlation magnitude <= 0.05. `int(10)` over 100 000 draws: every count within 10 000 ± 400. (The stream is deterministic, so this test cannot flake. Every bound was **checked** on the Python mirror of 4.11 with these exact seeds and counts: uniform mean off by 0.001, lag-1 -0.0004; normal mean -0.0007, sd off by 0.00004, skewness 0.007, kurtosis off by -0.02; fork correlations at most 0.0044; seeds 0..4999 sd off by 0.001, lag-1 0.004; `int(10)` counts off by at most 191.) |
| F-18 white-noise density | units rule 6, E1 | `createRng(99)`: 64 segments of 4096 normals with sd `s = 3`, `fs = 1000`; Hann window; `P = \|X\|² / (fs Σw²)` averaged over segments and over bins 1..2047 | Mean of `P` equals `s²/fs = 0.009` within 2% (**checked** on the mirror: off by 0.19%). The two-sided integral `Σ_k P_k · fs/n` over all `n` bins equals `s²` within 2%. |
| F-19 optimiser, convergence | E2, E3 | Rosenbrock `r = [10(x₂ - x₁²), 1 - x₁]` from `(-1.2, 1)`; `optimize.json` | Default options, analytic Jacobian: `\|x - (1,1)\|_∞ <= 1e-7`, `converged`, `iterations <= 60` (**prototype** 32). Finite-difference Jacobian: same accuracy, `iterations <= 60`. `expfit` with analytic Jacobian: `x` against fixture <= 1e-8 absolute, cost relative error <= 1e-10 (**prototype** 3e-10, 7e-16). `expfit` with default finite differences: <= 1e-6 (**prototype** 2.5e-8). `rosenbrockBounded`: `x` against `(0.8, 0.64)` <= 1e-8, cost against 0.02 <= 1e-10, result inside bounds exactly. `linear` with analytic Jacobian: `x` against fixture <= 1e-10, `iterations <= 10`. Powell's singular function from `(3, -1, 0, 1)` with `maxIterations: 200`: final cost <= 1e-10. |
| F-20 optimiser, bookkeeping | E2 ("evaluations"), rule 5 | Same problems with counting wrappers | `evaluations` equals the wrapper's count of residual calls exactly, with analytic and with finite-difference Jacobians; `jacobianEvaluations` equals the wrapper's count. `onIteration` is called `trace.length` times with records equal to `trace`. Costs of accepted records strictly decrease; rejected records repeat the previous cost. `maxIterations: 5` gives `converged === false`, `reason === "maxIterations"`, `iterations === 5`. Starting at the optimum gives `iterations === 0`, `reason === "gradient"`. A parameter the residual ignores keeps its start value exactly. A residual that returns NaN for `x₁ < 0` (`[sqrt(x₁) - 2, x₂ - 1]` from `(0.05, 5)`) still converges to `(4, 1)` within 1e-6. Non-finite residual at `x0` throws. `maxStep: 0.1` never moves any component more than `0.1 + 1e-12` between consecutive trace records. `levenbergMarquardtAsync` with a residual that resolves after `await Promise.resolve()` returns `x`, `cost`, `iterations`, `evaluations` identical (`===`, element-wise) to the sync result. `result.jacobian` equals the analytic Jacobian at `result.x` to 1e-12. |
| F-21 finite-difference Jacobian | E-fit | Exponential model of F-19 at `(2.5, 1.3, 0.5)` | `fdJacobian` forward, default step: max absolute error against analytic <= 1e-5; `central: true`: <= 1e-8. Layout is row-major `[m·n]` (entry `(i, j)` at `i·n + j`). Passing `f0` saves exactly one call. `fdJacobianAsync` gives identical numbers. |
| F-22 statistics | E1 slope check | `stats.json`; exact line `y = 2x - 3` | Every fixture number to 1e-12 relative (absolute 1e-12 where the value is 0). Exact line: slope 2, intercept -3, `r2 = 1` to 1e-13, `slopeStdErr <= 1e-12`. `quantile` at 0 and 1 are min and max exactly. `linspace(0, 1, 5)` is `[0, 0.25, 0.5, 0.75, 1]` exactly; `linspace(4, 45, 42)` equals `PAPER_FREQS_HZ` exactly. Empty input throws for `mean`, `variance`, `quantile`. |
| F-23 speed of the hot path | V2 (300 ms), E2 run time | Local random complex matrices. (a) 42 x [`clu` of n = 200, then `cluSolve` with 8 right-hand sides]. (b) the same at n = 52. (c) `freqResponse` of a random stable 64-state model, 4 inputs, 4 outputs, 42 bins. (d) `eig` of a random 64 x 64. Each timed 5 times after one warm-up run; take the best. | (a) <= 500 ms (**measured** 159 ms, of which 137 ms is factorisation). (b) <= 40 ms (**measured** 5 ms). (c) <= 60 ms. (d) <= 200 ms. The four numbers are printed with `console.log`. The limits are 3 to 10 times the measured values so that a loaded machine does not fail the test, while a slow implementation (for example one going through `ml-matrix` objects or per-element function calls) does. |

---

## 7. Risks and open questions

| # | Risk | Likelihood | Measured or estimated number | What the plan does |
|---|---|---|---|---|
| R1 | A dense sweep cannot meet the 300 ms slider budget once the frame model exceeds about 200 to 250 unknowns. | High if the realistic machine keeps stick-interior unknowns in the swept system | **Measured**: 138 ms at 200, 467 ms at 300, 1.1 s at 400, 3.8 s at 600 | Foundation states the law (`0.41 ns · n³` per bin) and the three ways out in 4.4. The decision is the machine planner's; the cross-check must compare that plan's unknown count against this table. |
| R2 | Time-stepping a large first-order model is slow. | Medium | **Measured** `matvec` cost gives 0.4 s, 4 s, 36 s per 1e5 steps at 64, 200, 600 states; `c2d` at 600 states about 4 s | Stated in 4.9 with the advice to step at most about 200 states. Experiment's record lengths (E1, E3 over 8 seeds) must be planned against it. |
| R3 | Eigen-decompositions of the DCM model are ill-conditioned (repeated poles of critically damped populations). | Certain; it is a property of the model | **Measured** eigenvector condition 7.9e6; modal transfer error 4.6e-10 even in LAPACK | D3: transfers by direct solve (2.5e-15). `eig` tolerances in F-08 are set per case and say why. |
| R4 | The wrapped `hqr2` has no iteration cap; a non-finite matrix would hang the worker. | Low | — | `eig` rejects non-finite input. Finite input always converged in every trial run; a hang on finite input cannot be excluded by proof. |
| R5 | General `eig` beyond about 500 states is slow. | Medium (mode panel on a big model) | **Measured** 1.2 s at 512; about 10 s at 1000 by the cube law | Machine should take damped modes in a reduced basis (project on `eigSymGen` modes first). Not on the slider path. |
| R6 | `eigSymGen` needs a positive definite mass matrix; the idealised machine has massless sticks. | Certain for the idealised variant | — | 3.2 says how (condense, or swap the roles of `K` and `M`). Small eigenvalues lose relative accuracy as `1e-16 · λ_max/λ_i` (**measured** 7e-9 at a spread of 1e8). |
| R7 | The other four planners wrote against names they guessed. | Certain to some degree | — | The surface is conventional (numpy-like names, `c` prefix for complex). Reconciliation is by renaming call sites in the other plans; adding a thin alias in `index.ts` is cheap if the cross-check prefers that, but F-01 (exact export set) must then be updated before the tests are locked. |
| R8 | The timing test F-23 could fail on a heavily loaded machine. | Low | Limits are 3 to 10 times the measured values, best of 5 | If it does fail under load, the measured number is reported; the limit is not to be raised without the owner (GRAND_PLAN rule 3). |
| R9 | Normal deviates may differ in the last bit between JavaScript engines or against Python, because `log`, `sin`, `cos` are not correctly rounded everywhere. | Low | **Measured** Node against CPython: at most 2.2e-16 | Integers and uniforms are bit-exact by construction. Normals are tested to 1e-13. Within one engine the stream is exactly reproducible, which is what rule 5 needs. |
| R10 | Regenerating fixtures needs `uv` to fetch scipy. | Low | — | Fixtures are committed; tests never run Python. The generator fails loudly if scipy is missing. |
| R11 | `index.ts` does not type-check until both packages exist. | Certain, and harmless | — | Each package's definition of done is scoped to its own directory; the integrator runs the full check. |
| R12 | The optimiser is plain damped least squares, not SPM's variational Laplace. | Certain, by design | — | Experiment owns the statistical wrapping (prior rows, noise level, Laplace covariance from the returned Jacobian). Nothing here can be checked against SPM25, and nothing here claims to match it. |
| R13 | Speeds were measured in Node 22 on a desktop CPU. Chromium under Playwright with software GL shares cores with rendering. | Medium | Expect up to about 2 times slower in the browser worker; not measured | V2 should be judged with that margin in mind; R1's thresholds move down accordingly (about 150 unknowns to be safe). |

Open questions for the cross-check, none for the owner:

1. Does the machine plan's swept system stay under about 200 unknowns, or does it use the knob-update or reduction routes of 4.4?
2. Does any plan need a complex eigenproblem, a sparse solver, or a matrix type other than `RMatrix` / `CTensor`? None is provided.
3. Does target's oracle tooling introduce an `oracle/pyproject.toml`? The foundation generator is independent of it (`uv run --no-project`, inline dependencies).

---

## Appendix A. The 81 runtime export names (for test F-01)

```
rmat, rmatFromRows, rmatToRows, eye, diag, transpose, matmul, matvec, add, sub, scale, dot, norm2, normFro,
lu, luSolve, solve, inv, det, slogdet, cholesky, choleskySolve,
ctensor, ceye, toComplex, realPart, imagPart, cclone, coffset, cget, cset, cslice, csetSlice, cmatmul, cadjoint, ctranspose, cconj, cadd, csub, cscale, cabs, cnorm, relativeError,
clu, cluSolve, csolve, cinv, cdet, freqResponse,
eig, eigvals, eigSym, eigSymGen, svd, singularValues, lstsq, pinv,
expm, c2d,
createFft, fft, ifft, rfft, irfft, fftFreqs, rfftFreqs, nextPow2, getWindow,
createRng,
levenbergMarquardt, levenbergMarquardtAsync, fdJacobian, fdJacobianAsync,
mean, variance, std, rms, median, quantile, linearFit, linspace
```

Types (compile time only): `RMatrix`, `Complex`, `LU`, `CLU`, `Eig`, `EigSym`, `Svd`, `FftPlan`, `WindowKind`, `Rng`, `LmIteration`, `LmOptions`, `LmOptionsAsync`, `LmResult`.
