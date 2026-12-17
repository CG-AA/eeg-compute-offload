// F-01 surface (plan 6.3): the runtime export set of src/foundation/index.ts is exactly Appendix A.
import { describe, expect, it } from "vitest";
import * as f from "../../../src/foundation";
import type {
  CLU,
  Complex,
  Eig,
  EigSym,
  FftPlan,
  LmIteration,
  LmOptions,
  LmOptionsAsync,
  LmResult,
  LU,
  RMatrix,
  Rng,
  Svd,
  WindowKind,
} from "../../../src/foundation";

/** Appendix A of docs/plans/foundation.md, verbatim. */
const APPENDIX_A = `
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
`;

const NAMES = APPENDIX_A.split(/[\s,]+/).filter((s) => s.length > 0);

// The 14 exported types of section 0 exist at compile time (tsc fails on this line otherwise).
export type _FoundationTypes = [
  RMatrix,
  Complex,
  LU,
  CLU,
  Eig,
  EigSym,
  Svd,
  FftPlan,
  WindowKind,
  Rng,
  LmIteration,
  LmOptions,
  LmOptionsAsync,
  LmResult,
];

describe("F-01 surface", () => {
  it("Appendix A lists 81 distinct names", () => {
    expect(NAMES.length).toBe(81);
    expect(new Set(NAMES).size).toBe(81);
  });

  it("runtime exports equal exactly the 81 functions of Appendix A", () => {
    const exported = Object.keys(f).sort();
    const missing = NAMES.filter((n) => !exported.includes(n));
    const extra = exported.filter((n) => !NAMES.includes(n));
    expect(missing, "missing exports").toEqual([]);
    expect(extra, "extra exports").toEqual([]);
    expect(exported).toEqual([...NAMES].sort());
    const table = f as unknown as Record<string, unknown>;
    for (const n of NAMES) expect(typeof table[n], `typeof ${n}`).toBe("function");
  });
});
