// Spectral windows. See docs/plans/foundation.md, section 4.10.

export type WindowKind = "rect" | "hann" | "hamming" | "blackman";

/**
 * Window of length n. `periodic: true` (default) is the DFT-even form used for spectral estimation
 * (scipy.signal.get_window(kind, n, fftbins=True)); `periodic: false` is the symmetric form
 * (numpy.hanning(n)). n = 1 gives [1].
 */
export function getWindow(kind: WindowKind, n: number, opts?: { periodic?: boolean }): Float64Array {
  if (kind !== "rect" && kind !== "hann" && kind !== "hamming" && kind !== "blackman")
    throw new Error(`foundation.getWindow: unknown window kind "${String(kind)}"`);
  if (!Number.isInteger(n) || n < 0) throw new Error(`foundation.getWindow: n must be a non-negative integer, got ${n}`);
  const w = new Float64Array(n);
  if (n === 0) return w;
  if (n === 1 || kind === "rect") return w.fill(1);
  const periodic = opts?.periodic ?? true;
  const N = periodic ? n : n - 1;
  for (let k = 0; k < n; k++) {
    const c1 = Math.cos((2 * Math.PI * k) / N);
    if (kind === "hann") w[k] = 0.5 - 0.5 * c1;
    else if (kind === "hamming") w[k] = 0.54 - 0.46 * c1;
    else w[k] = 0.42 - 0.5 * c1 + 0.08 * Math.cos((4 * Math.PI * k) / N);
  }
  return w;
}
