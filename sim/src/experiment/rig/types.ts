// Types of the virtual rig (docs/plans/experiment.md, section 3.4).
import type { CTensor, Csd, ExperimentApi, MachineApi, Plant, RigConfig } from "../../contracts";

export interface RigExtras {
  /** "noise": random drive on all regions at once. "multisine": known periodic drive, one region at a time. */
  drive: "noise" | "multisine";
  /** Simulation steps per output sample: dt = 1 / (fs * oversample). Default max(1, ceil(1000 / fs)). */
  oversample: number;
  /** What MachineApi.simulate does between drive samples: "foh" straight lines (machine plan 1.3 item 4), "zoh" steps. */
  hold: "foh" | "zoh";
  /** Noise mode: settling time before each block is sampled [s, model]. Default 2. */
  settleSeconds: number;
  /** Multisine mode: periods discarded before the measured periods. Default 2. */
  settlePeriods: number;
  /** Drive band [b0, b1, b2, b3] in Hz: raised-cosine edges on (b0, b1) and (b2, b3), flat on [b1, b2]. */
  band: readonly [number, number, number, number];
  /** Noise mode: longest simulated block [s, model]; longer records are split into equal blocks. Default 512. */
  maxBlockSeconds: number;
  /** Add the model's channel noise Gn (all entries) and Gs (diagonal) digitally. Default true. */
  addModelNoise: boolean;
  /** Apply the lead field; false: outputs are the regions. Default true. */
  applyLeadfield: boolean;
  /** Replay the same drive waveform at every evaluation, as a real rig plays the same file. Default true. */
  replayDrive: boolean;
  /** Draw new sensor noise at every evaluation. Default true. */
  freshSensorNoise: boolean;
}

export interface RigLastMeasurement {
  drive: "noise" | "multisine";
  /** Noise mode: simulated blocks. Multisine: drive regions (one simulation each). */
  blocks: number;
  /** Noise mode, Welch: segments summed over blocks. */
  segments?: number;
  /** Noise mode, Welch: effective number of averages summed over blocks (addendum F5). */
  effectiveAverages?: number;
  /** Multisine: measured periods per drive region. */
  periods?: number;
  /** Multisine: period [s, model]. */
  periodSeconds?: number;
  /** RMS and peak of each sampled region signal, before sensor noise [model volts]. */
  rmsRegion: number[];
  peakRegion: number[];
  /** Multisine with at least 2 measured periods: largest relative difference of the first two periods. */
  periodicityError?: number;
  /** Sensor-noise floor on the diagonal of the region CSD [model units per Hz]. */
  sensorFloor: number;
}

export interface RigDiagnostics {
  /** Totals since creation. */
  evaluations: number;
  steps: number;
  simulatedSeconds: number;
  last: RigLastMeasurement | null;
}

export interface Rig extends Plant {
  readonly config: RigConfig;
  readonly extras: RigExtras;
  readonly diagnostics: RigDiagnostics;
  /** Neural CSD in region space [F, R, R], model units, no lead field, no Gn/Gs. Runs a measurement. */
  regionCsd(freqs: ArrayLike<number>): Promise<Csd>;
  /** Multisine only: measured transfer [F, R, R], region signal per unit drive. Runs a measurement. */
  measuredTransfer(freqs: ArrayLike<number>): Promise<CTensor>;
  /** Noise mode: one record at the current knobs. Runs a measurement. */
  record(): { fs: number; signals: Float64Array[]; drive: Float64Array[] };
}

export interface RigDeps {
  simulate: MachineApi["simulate"];
  estimate: ExperimentApi["estimateCsd"];
}

export type RigErrorCode = "diverged" | "bad-frequency" | "bad-config";

export class RigError extends Error {
  readonly code: RigErrorCode;
  constructor(code: RigErrorCode, message: string) {
    super(message);
    this.name = "RigError";
    this.code = code;
  }
}
