// Public types of the MAT v5 reader and the SPM DCM mapping (plan docs/plans/target.md, section 3.4).
import type { SpmFit } from "../../contracts";

/**
 * One MATLAB value as read from a MAT v5 file. Numeric and cell data are column-major, as in
 * the file. `cls` of a numeric array is MATLAB's class name ("double", "uint8", ...), never the
 * narrower type the file may have used to store it.
 */
export type MatValue =
  | {
      readonly kind: "numeric";
      readonly cls: string;
      readonly dims: readonly number[];
      readonly re: Float64Array;
      readonly im?: Float64Array;
      readonly logical: boolean;
    }
  | {
      readonly kind: "sparse";
      readonly dims: readonly [number, number];
      /** Row index of each stored entry (length nnz = jc[cols]). */
      readonly ir: Int32Array;
      /** Column starts, length cols + 1. */
      readonly jc: Int32Array;
      readonly re: Float64Array;
      readonly im?: Float64Array;
      readonly logical: boolean;
    }
  | { readonly kind: "char"; readonly dims: readonly number[]; readonly rows: readonly string[] } // one string per row
  | { readonly kind: "cell"; readonly dims: readonly number[]; readonly items: readonly MatValue[] } // column-major
  | {
      readonly kind: "struct";
      readonly dims: readonly number[];
      readonly fields: readonly string[];
      readonly items: readonly Readonly<Record<string, MatValue>>[];
    }
  | { readonly kind: "opaque"; readonly cls: string };

export type MatErrorCode =
  | "mat-not-v5"
  | "mat-v73"
  | "mat-v4"
  | "mat-big-endian"
  | "mat-corrupt"
  | "mat-compressed-unsupported"
  | "mat-no-dcm"
  | "spm-unsupported"
  | "spm-missing-field";

/** Every failure of the reader and of the DCM mapping. Recognise it by `name === "MatError"` and `code`. */
export class MatError extends Error {
  readonly code: MatErrorCode;
  constructor(code: MatErrorCode, message: string) {
    super(message);
    this.name = "MatError";
    this.code = code;
  }
}

/** What a loaded SPM fit carries beyond the DCM table. Structurally compatible with the model's SpectralExtras. */
export interface SpmExtras {
  /** [nd][region], structured-innovation coefficients P.d ([] if absent). */
  readonly d: number[][];
  /** Filter coefficients P.f ([0, 0] if absent). */
  readonly f: [number, number];
  /** DCM.xY.Hz. */
  readonly gridHz: readonly number[];
  /** Which parameter set the table was built from. */
  readonly source: "Ep" | "pE";
  readonly spatial: "IMG" | "LFP";
  readonly warnings: readonly string[];
}

export interface SpmFitDetailed extends SpmFit {
  readonly extras: SpmExtras;
}
