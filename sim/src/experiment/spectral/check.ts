// Input checks shared by the estimators. Every message starts with "experiment.<function>: ".

export function fail(fn: string, msg: string): never {
  throw new Error(`experiment.${fn}: ${msg}`);
}

/** Checks the signals and returns [channels, samples]. */
export function checkSignals(fn: string, signals: readonly Float64Array[]): [number, number] {
  if (!Array.isArray(signals) && !(signals && typeof signals.length === "number")) fail(fn, "signals must be an array of channels");
  const M = signals.length;
  if (M < 1) fail(fn, "at least one channel is needed");
  const N = signals[0].length;
  for (let i = 0; i < M; i++) {
    const s = signals[i];
    if (!s || typeof s.length !== "number") fail(fn, `channel ${i} is not an array`);
    if (s.length !== N) fail(fn, `channels have unequal length (${N} and ${s.length} at channel ${i})`);
  }
  if (N < 2) fail(fn, `fewer than 2 samples (${N})`);
  return [M, N];
}

export function checkFs(fn: string, fs: number): void {
  if (!(Number.isFinite(fs) && fs > 0)) fail(fn, `fs must be a positive finite number, got ${fs}`);
}

/** Copies the frequencies after checking 0 < f < fs / 2 for each. */
export function checkFreqs(fn: string, freqs: ArrayLike<number>, fs: number): Float64Array {
  if (!freqs || typeof freqs.length !== "number" || freqs.length < 1) fail(fn, "at least one frequency is needed");
  const out = Float64Array.from(freqs);
  for (let k = 0; k < out.length; k++) {
    const f = out[k];
    if (!Number.isFinite(f) || f <= 0 || f >= fs / 2) fail(fn, `frequency ${f} Hz is outside (0, fs / 2) = (0, ${fs / 2})`);
  }
  return out;
}
