// Public entry of the experiment category (docs/plans/experiment.md, section 3.1; addendum F8).
// Exports one object, `experiment`, implementing ExperimentApi plus `extras`.
//
// Every report starts with the standing note: judged against the machine's own lag delay model; results are not
// comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
import type { CTensor, Contraption, Csd, ExperimentApi, FitOptions, Plant, Report, RigConfig, Scenario, SpectralModel } from "../contracts";
import { fit, hvec, referencePointCalibration, sensitivity } from "./fit";
import type { CalibratedPlant, FitExtras, FitResultEx, Sensitivity } from "./fit";
import { DISCLAIMER } from "./report";
import { defaultRig, defaultRigExtras, sampledDrivePlant } from "./rig";
import type { Rig, RigExtras } from "./rig";
import { FIT_ANALYTIC, FIT_RIG, FIT_NOISE, PLANTED_DELTA, PLANTED_KNOB_ID, SCATTER_1PCT, TRUTH_SD } from "./scenarios/constants";
import { makeRig } from "./scenarios/lab";
import { SCENARIOS, runScenario } from "./scenarios/registry";
import { coherence, estimateCsd, marCsd, marProjection, welchCsd, welchInfo } from "./spectral";
import type { MarOptions, WelchInfo, WelchOptions } from "./spectral";

export interface ExperimentConstants {
  readonly plantedKnobId: "A2[3<-4]";
  readonly plantedDelta: 0.338;
  readonly fitNoise: 0.003;
  readonly truthSd: 0.25;
  readonly scatter1pct: { readonly diameterPct: 0.25; readonly massPct: 0; readonly damperPct: 1 };
  /** Fit settings with an analytic plant in the loop (addendum F8). */
  readonly FIT_ANALYTIC: { readonly noise: 0.003; readonly fdStep: 1e-3; readonly maxIterations: 40 };
  /** Fit settings with a measured multisine rig in the loop (addendum F8). */
  readonly FIT_RIG: { readonly noise: 0.003; readonly fdStep: 0.2; readonly maxIterations: 12; readonly jacobianRefresh: number; readonly tolCost: 1e-4 };
}

export interface ExperimentExtras {
  readonly DISCLAIMER: string;
  readonly constants: ExperimentConstants;
  welchCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<WelchOptions>): Csd;
  welchInfo(samples: number, fs: number, opts?: Partial<WelchOptions>): WelchInfo;
  marCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<MarOptions>): Csd;
  marProjection(spectrum: (freqHz: number) => CTensor, fs: number, order: number, freqs: ArrayLike<number>, opts?: { grid?: number }): Csd;
  /** [F, M, M] magnitude-squared coherence, row-major. */
  coherence(csd: Csd): Float64Array;
  /** The Hermitian CSD as a real vector (plan section 4.5). */
  hvec(csd: Csd): Float64Array;
  rig(c: Contraption, rig: RigConfig, extras?: Partial<RigExtras>): Rig;
  defaultRigExtras(rig: RigConfig): RigExtras;
  /** One noise-mode record: sampled region signals with sensor noise, and the drive at the same instants. */
  record(c: Contraption, rig: RigConfig, knobs?: ArrayLike<number>): { fs: number; signals: Float64Array[]; drive: Float64Array[] };
  surrogateRig(base: Plant, spectra: SpectralModel, opts: { averages: number; seed: number }): Plant;
  sensitivity(plant: Plant, freqs: ArrayLike<number>, opts?: { at?: ArrayLike<number>; step?: number; central?: boolean }): Promise<Sensitivity>;
  calibrate(plant: Plant, reference: Csd, opts?: { at?: ArrayLike<number> }): Promise<CalibratedPlant>;
}

export interface Experiment extends ExperimentApi {
  /** Noise drive unless rig.drive says otherwise. */
  rigPlant(c: Contraption, rig: RigConfig): Rig;
  fit(plant: Plant, target: Csd, opts?: Partial<FitOptions> & Partial<FitExtras>): Promise<FitResultEx>;
  run(id: string, opts?: { seed?: number; onProgress?: (fraction: number, note: string) => void; smoke?: boolean }): Promise<Report>;
  readonly extras: ExperimentExtras;
}

const constants: ExperimentConstants = Object.freeze({
  plantedKnobId: PLANTED_KNOB_ID as "A2[3<-4]",
  plantedDelta: PLANTED_DELTA as 0.338,
  fitNoise: FIT_NOISE as 0.003,
  truthSd: TRUTH_SD as 0.25,
  scatter1pct: SCATTER_1PCT,
  FIT_ANALYTIC,
  FIT_RIG,
});

const extras: ExperimentExtras = Object.freeze({
  DISCLAIMER,
  constants,
  welchCsd,
  welchInfo,
  marCsd,
  marProjection,
  coherence,
  hvec: (csd: Csd) => hvec(csd.data),
  rig: (c: Contraption, rig: RigConfig, x?: Partial<RigExtras>) => makeRig(c, rig, x),
  defaultRigExtras,
  record(c: Contraption, rig: RigConfig, knobs?: ArrayLike<number>) {
    const r = makeRig(c, rig, { drive: "noise" });
    if (knobs !== undefined) r.setKnobs(knobs);
    return r.record();
  },
  surrogateRig: sampledDrivePlant,
  sensitivity,
  calibrate: referencePointCalibration,
});

/** Plain data, so the list can cross to and from a Web Worker. */
const scenarios: readonly Scenario[] = Object.freeze(
  SCENARIOS.map(({ id, title, description, cost }) => Object.freeze({ id, title, description, cost })),
);

export const experiment: Experiment = Object.freeze({
  defaultRig,
  rigPlant: (c: Contraption, rig: RigConfig) => makeRig(c, rig),
  estimateCsd,
  fit,
  scenarios,
  run: (id: string, opts?: { seed?: number; onProgress?: (fraction: number, note: string) => void; smoke?: boolean }) => runScenario(id, opts),
  extras,
});

export type { Rig, RigExtras, RigDiagnostics } from "./rig";
export type { FitExtras, FitResultEx, Sensitivity, CalibratedPlant } from "./fit";
export type { WelchOptions, MarOptions, WelchInfo } from "./spectral";
export type { SeriesEx } from "./report";
