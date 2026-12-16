/** Dense complex tensor, row-major (last index fastest). Real tensors leave `im` all zero. */
export interface CTensor {
  readonly shape: readonly number[];
  readonly re: Float64Array;
  readonly im: Float64Array;
}

/**
 * Cross-spectral density on a frequency grid.
 * `data` has shape [F, M, M]. Convention (see units.ts): two-sided density per Hz,
 * data[f, i, j] = E[ X_i(f) conj(X_j(f)) ] / T, so each frequency slice is Hermitian.
 */
export interface Csd {
  /** Model frequencies in Hz, ascending. The paper's grid is the 42 integers 4..45. */
  readonly freqs: Float64Array;
  readonly data: CTensor;
}

/** The paper's frequency grid. */
export const PAPER_FREQS_HZ: readonly number[] = Array.from({ length: 42 }, (_, i) => 4 + i);
