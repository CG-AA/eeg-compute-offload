// Measurements of the virtual rig: noise-drive records and multisine transfer measurements
// (docs/plans/experiment.md, sections 4.1 to 4.3).
import type { CTensor, Contraption, RigConfig, SpectralModel, Trajectory } from "../../contracts";
import type { Rng } from "../../foundation";
import { bandWeight, holdGain, synthMultisine, synthNoiseDrive } from "./drive";
import { FRESH_DRIVE_OFFSET, STREAM } from "./streams";
import { RigError } from "./types";
import type { RigDeps, RigExtras } from "./types";

/** Everything a measurement needs that does not change between evaluations. */
export interface MeasureSetup {
  readonly c: Contraption;
  readonly config: RigConfig;
  readonly extras: RigExtras;
  readonly deps: RigDeps;
  /** Number of regions. */
  readonly R: number;
  readonly root: Rng;
  /** Simulation step [s, model] = 1 / (fs * oversample). */
  readonly dt: number;
  readonly spectra: SpectralModel;
  /** Noise drives per block when replayDrive is true: [region] arrays of `steps` samples. */
  readonly driveCache: Map<number, Float64Array[]>;
}

/** Largest magnitude a region signal may reach before the run counts as diverged [model volts]. */
export const DIVERGENCE_LIMIT = 1e6;

function sensorStream(setup: MeasureSetup, evaluation: number, block: number, region: number): Rng {
  return setup.root
    .fork(STREAM.SENSOR)
    .fork(setup.extras.freshSensorNoise ? evaluation : 0)
    .fork(block)
    .fork(region);
}

function checkTrajectory(traj: Trajectory, R: number, steps: number, what: string): void {
  if (!traj || !Array.isArray(traj.readout) || traj.readout.length !== R)
    throw new RigError("bad-config", `experiment.rig: simulate returned ${traj?.readout?.length} readout signals, expected ${R}`);
  for (let r = 0; r < R; r++) {
    const y = traj.readout[r];
    if (y.length < steps) throw new RigError("bad-config", `experiment.rig: simulate returned ${y.length} samples for region ${r + 1}, expected ${steps}`);
    for (let k = 0; k < steps; k++) {
      const v = y[k];
      if (!(Math.abs(v) <= DIVERGENCE_LIMIT))
        throw new RigError("diverged", `experiment.rig: the machine diverged during ${what} (region ${r + 1}, step ${k}, value ${v})`);
    }
  }
}

// ───────────────────────────── noise mode ─────────────────────────────

export interface NoiseLayout {
  /** Blocks B, output samples per block Nb, settling steps and total steps per block. */
  readonly blocks: number;
  readonly samplesPerBlock: number;
  readonly settleSteps: number;
  readonly steps: number;
}

/** Block layout of a noise-mode record (section 4.2 step 2). */
export function noiseLayout(config: RigConfig, extras: RigExtras): NoiseLayout {
  const { fs, duration } = config;
  const os = extras.oversample;
  const N = Math.floor(duration * fs + 1e-9);
  const blocks = Math.max(1, Math.ceil(duration / extras.maxBlockSeconds - 1e-12));
  const samplesPerBlock = Math.floor(N / blocks);
  if (samplesPerBlock < 2)
    throw new RigError("bad-config", `experiment.rig: duration ${duration} s at ${fs} Hz gives ${samplesPerBlock} samples per block; at least 2 are needed`);
  const settleSteps = Math.round(extras.settleSeconds * fs) * os;
  return { blocks, samplesPerBlock, settleSteps, steps: settleSteps + samplesPerBlock * os };
}

export interface NoiseRecord {
  /** Sampled region signals before sensor noise. */
  readonly clean: Float64Array[];
  /** Sampled region signals with sensor noise. */
  readonly signals: Float64Array[];
  /** The full drive of each region, `steps` samples at dt. */
  readonly drive: Float64Array[];
  readonly steps: number;
}

function noiseDrives(setup: MeasureSetup, layout: NoiseLayout, evaluation: number, block: number): Float64Array[] {
  const { extras, config, R, dt, spectra } = setup;
  if (extras.replayDrive) {
    const hit = setup.driveCache.get(block);
    if (hit) return hit;
  }
  const base = extras.replayDrive ? setup.root.fork(STREAM.DRIVE) : setup.root.fork(STREAM.DRIVE).fork(FRESH_DRIVE_OFFSET + evaluation);
  const drives: Float64Array[] = [];
  for (let r = 0; r < R; r++) {
    const spectrum = (f: number): number => {
      const w = bandWeight(f, extras.band);
      if (w === 0) return 0;
      const g = holdGain(f, dt, extras.hold);
      return (config.driveLevel * spectra.innovation(f, r) * w) / (g * g);
    };
    drives.push(synthNoiseDrive(spectrum, layout.steps, dt, base.fork(block).fork(r)));
  }
  if (extras.replayDrive) setup.driveCache.set(block, drives);
  return drives;
}

/** One block of a noise-mode record at the given knobs (section 4.2 steps 3 to 5). */
export function runNoiseRecord(setup: MeasureSetup, layout: NoiseLayout, knobs: Float64Array, evaluation: number, block: number): NoiseRecord {
  const { R, dt, extras, config } = setup;
  const os = extras.oversample;
  const drive = noiseDrives(setup, layout, evaluation, block);
  const traj = setup.deps.simulate(setup.c, { dt, steps: layout.steps, drive, knobs, recordNodes: false });
  checkTrajectory(traj, R, layout.steps, "a noise record");
  const Nb = layout.samplesPerBlock;
  const clean: Float64Array[] = [];
  const signals: Float64Array[] = [];
  for (let r = 0; r < R; r++) {
    const y = traj.readout[r];
    const s = new Float64Array(Nb);
    for (let j = 0; j < Nb; j++) s[j] = y[layout.settleSteps + j * os];
    clean.push(s);
    const noisy = Float64Array.from(s);
    if (config.sensorNoise > 0) {
      const rng = sensorStream(setup, evaluation, block, r);
      for (let j = 0; j < Nb; j++) noisy[j] += config.sensorNoise * rng.normal();
    }
    signals.push(noisy);
  }
  return { clean, signals, drive, steps: layout.steps };
}

/** Segments and effective averages of a Welch estimate with 2 s periodic Hann segments at 50% overlap (section 4.4). */
export function welchAverages(samples: number, fs: number): { segments: number; effectiveAverages: number } {
  const L = Math.min(samples, Math.round(2 * fs));
  const step = Math.max(1, Math.round(L * 0.5));
  const segments = Math.floor((samples - L) / step) + 1;
  const w = new Float64Array(L);
  if (L === 1) w[0] = 1;
  else for (let j = 0; j < L; j++) w[j] = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / L);
  let U = 0;
  for (let j = 0; j < L; j++) U += w[j] * w[j];
  let sum = 0;
  for (let m = 1; m < segments; m++) {
    const lag = m * step;
    if (lag >= L) break;
    let c = 0;
    for (let j = 0; j + lag < L; j++) c += w[j] * w[j + lag];
    const rho = (c / U) ** 2;
    sum += (1 - m / segments) * rho;
  }
  return { segments, effectiveAverages: segments / (1 + 2 * sum) };
}

// ───────────────────────────── multisine mode ─────────────────────────────

/**
 * Complex amplitude A of Re(A exp(i 2 pi f t)) at each frequency, from samples y[j] at t = t0 + j / fs:
 * Y(f) = (2 / Ns) sum_j y[j] exp(-i 2 pi f (t0 + j / fs)).
 */
export function lineAmplitudes(signal: Float64Array, fs: number, freqs: ArrayLike<number>, t0: number): { re: Float64Array; im: Float64Array } {
  const Ns = signal.length;
  const F = freqs.length;
  const re = new Float64Array(F);
  const im = new Float64Array(F);
  if (Ns === 0) return { re, im };
  const twoPi = 2 * Math.PI;
  for (let k = 0; k < F; k++) {
    const f = freqs[k];
    const c0 = f * t0;
    let sr = 0;
    let si = 0;
    for (let j = 0; j < Ns; j++) {
      const cyc = c0 + (f * j) / fs;
      const a = twoPi * (cyc - Math.floor(cyc));
      const v = signal[j];
      sr += v * Math.cos(a);
      si -= v * Math.sin(a);
    }
    re[k] = (2 / Ns) * sr;
    im[k] = (2 / Ns) * si;
  }
  return { re, im };
}

/** Smallest period P in {1, 2, 4, 8} s with every f P and fs P an integer (section 4.3 step 1). */
export function multisinePeriod(freqs: ArrayLike<number>, fs: number): number {
  const isInt = (x: number): boolean => Math.abs(x - Math.round(x)) <= 1e-9;
  for (const P of [1, 2, 4, 8]) {
    if (!isInt(fs * P)) continue;
    let ok = true;
    for (let i = 0; i < freqs.length && ok; i++) ok = isInt(freqs[i] * P);
    if (ok) return P;
  }
  throw new RigError(
    "bad-frequency",
    `experiment.rig: no multisine period of 1, 2, 4 or 8 s puts every requested frequency and fs = ${fs} Hz on a whole number of cycles`,
  );
}

export interface MultisineResult {
  /** Measured transfer [F, R, R]: region signal q per unit drive of region r, at the requested frequencies. */
  readonly transfer: CTensor;
  readonly periods: number;
  readonly periodSeconds: number;
  readonly periodicityError?: number;
  readonly rmsRegion: number[];
  readonly peakRegion: number[];
  readonly steps: number;
}

/** One multisine measurement: each region driven in turn, every column of the transfer measured (section 4.3). */
export function runMultisine(setup: MeasureSetup, knobs: Float64Array, evaluation: number, freqs: Float64Array): MultisineResult {
  const { R, dt, extras, config, spectra } = setup;
  const { fs, driveLevel } = config;
  const F = freqs.length;
  for (let i = 0; i < F; i++) {
    const f = freqs[i];
    if (!(f > 0) || !(f < 0.45 * fs))
      throw new RigError("bad-frequency", `experiment.rig: multisine frequency ${f} Hz must lie in (0, ${0.45 * fs}) Hz (0.45 fs)`);
    for (let j = 0; j < i; j++)
      if (Math.abs(freqs[j] - f) <= 1e-9) throw new RigError("bad-frequency", `experiment.rig: frequency ${f} Hz is requested twice`);
  }
  const P = multisinePeriod(freqs, fs);
  const df = 1 / P;
  const os = extras.oversample;
  const samplesPerPeriod = Math.round(fs * P);
  const stepsPerPeriod = samplesPerPeriod * os;
  const n = Math.max(1, Math.floor(config.duration / (R * P) + 1e-9) - extras.settlePeriods);
  const settleSteps = extras.settlePeriods * stepsPerPeriod;
  const steps = (extras.settlePeriods + n) * stepsPerPeriod;
  const Ns = n * samplesPerPeriod;
  const t0 = extras.settlePeriods * P;

  // Lines in ascending frequency for the phase draws.
  const order = Array.from({ length: F }, (_, i) => i).sort((a, b) => freqs[a] - freqs[b]);
  const phaseBase = extras.replayDrive ? setup.root.fork(STREAM.PHASE) : setup.root.fork(STREAM.PHASE).fork(FRESH_DRIVE_OFFSET + evaluation);

  const T: CTensor = { shape: [F, R, R], re: new Float64Array(F * R * R), im: new Float64Array(F * R * R) };
  const sumSq = new Float64Array(R);
  const peak = new Float64Array(R);
  let periodicityError: number | undefined = n >= 2 ? 0 : undefined;
  const zeros = new Float64Array(steps);

  for (let r = 0; r < R; r++) {
    const rng = phaseBase.fork(r);
    const phase = new Float64Array(F);
    for (const i of order) phase[i] = rng.uniform() * 2 * Math.PI;
    const a = new Float64Array(F);
    const lines: { freqHz: number; amplitude: number; phase: number }[] = [];
    for (let i = 0; i < F; i++) {
      const gu = spectra.innovation(freqs[i], r);
      if (!(gu > 0) || !Number.isFinite(gu))
        throw new RigError("bad-config", `experiment.rig: the innovation spectrum of region ${r + 1} is ${gu} at ${freqs[i]} Hz; a multisine cannot measure the transfer there`);
      a[i] = Math.sqrt(4 * driveLevel * gu * df);
      lines.push({ freqHz: freqs[i], amplitude: a[i] / holdGain(freqs[i], dt, extras.hold), phase: phase[i] });
    }
    const u = synthMultisine(lines, steps, dt);
    const drive: Float64Array[] = [];
    for (let q = 0; q < R; q++) drive.push(q === r ? u : zeros);
    const traj = setup.deps.simulate(setup.c, { dt, steps, drive, knobs, recordNodes: false });
    checkTrajectory(traj, R, steps, `the multisine measurement of region ${r + 1}`);

    // Periodicity of the first two measured periods, before sensor noise.
    if (periodicityError !== undefined) {
      let d2 = 0;
      let y2 = 0;
      for (let q = 0; q < R; q++) {
        const y = traj.readout[q];
        for (let j = 0; j < samplesPerPeriod; j++) {
          const v1 = y[settleSteps + j * os];
          const v2 = y[settleSteps + (j + samplesPerPeriod) * os];
          d2 += (v1 - v2) ** 2;
          y2 += v1 * v1;
        }
      }
      periodicityError = Math.max(periodicityError, y2 > 0 ? Math.sqrt(d2 / y2) : 0);
    }

    for (let q = 0; q < R; q++) {
      const y = traj.readout[q];
      const s = new Float64Array(Ns);
      for (let j = 0; j < Ns; j++) {
        const v = y[settleSteps + j * os];
        s[j] = v;
        sumSq[q] += v * v;
        if (Math.abs(v) > peak[q]) peak[q] = Math.abs(v);
      }
      if (config.sensorNoise > 0) {
        const nrng = sensorStream(setup, evaluation, r, q);
        for (let j = 0; j < Ns; j++) s[j] += config.sensorNoise * nrng.normal();
      }
      const Y = lineAmplitudes(s, fs, freqs, t0);
      for (let i = 0; i < F; i++) {
        // T = Y / (a exp(i (phase - delta))), delta = pi f dt for a zero-order hold (half-step delay), 0 for first order.
        const delta = extras.hold === "zoh" ? Math.PI * freqs[i] * dt : 0;
        const ang = phase[i] - delta;
        const cr = Math.cos(ang) / a[i];
        const ci = -Math.sin(ang) / a[i];
        const o = i * R * R + q * R + r;
        T.re[o] = Y.re[i] * cr - Y.im[i] * ci;
        T.im[o] = Y.re[i] * ci + Y.im[i] * cr;
      }
    }
  }
  const rmsRegion = Array.from(sumSq, (s) => Math.sqrt(s / (R * Ns)));
  return { transfer: T, periods: n, periodSeconds: P, periodicityError, rmsRegion, peakRegion: Array.from(peak), steps: R * steps };
}

/** Region CSD from a measured transfer: S(f) = sum_r T[:, r] Gu(f, r) T[:, r]^H, [F, R, R]. */
export function csdFromTransfer(T: CTensor, freqs: Float64Array, spectra: SpectralModel): CTensor {
  const [F, Q, R] = T.shape;
  const re = new Float64Array(F * Q * Q);
  const im = new Float64Array(F * Q * Q);
  for (let f = 0; f < F; f++) {
    const gu = Array.from({ length: R }, (_, r) => spectra.innovation(freqs[f], r));
    for (let i = 0; i < Q; i++) {
      for (let j = 0; j < Q; j++) {
        let sr = 0;
        let si = 0;
        for (let r = 0; r < R; r++) {
          const a = f * Q * R + i * R + r;
          const b = f * Q * R + j * R + r;
          // T[i][r] Gu conj(T[j][r])
          sr += gu[r] * (T.re[a] * T.re[b] + T.im[a] * T.im[b]);
          si += gu[r] * (T.im[a] * T.re[b] - T.re[a] * T.im[b]);
        }
        re[f * Q * Q + i * Q + j] = sr;
        im[f * Q * Q + i * Q + j] = si;
      }
    }
  }
  return { shape: [F, Q, Q], re, im };
}
