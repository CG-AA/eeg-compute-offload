import type { BuildSheet, DcmTable, DelayModel, DesignParams, KnobSpec, LimitCheck, Material, Part, PartLoad,
  PopulationKind, Report, RigConfig, Scenario } from "../../contracts";
import type { AnimSource, MaskPreset } from "../state/types";
import type { BackendKind, GeomKey } from "./backend";

export type WorkerRole = "live" | "lab";
/** Which live stages a live worker runs (engine option `pipeline`): all, only up to spectra, or only after them. */
export type LivePipeline = "all" | "spectra" | "secondary";
/** Same layout as contracts CTensor: row-major, re and im separate. */
export interface CArr { shape: number[]; re: Float64Array; im: Float64Array }
/** csd [F, M, M]; transfer [F, M, U] or null when the plant has no transfer(). */
export interface SpectraSet { csd: CArr; transfer: CArr | null }

export interface LiveInput {
  rev: number;                                   // store revision this input was built from
  table: DcmTable;
  design: DesignParams;
  driveLevel: number;                            // rig.driveLevel
  anim: { source: AnimSource; freqHz: number; driveRegion: number; modeIndex: number };
}
export interface LabInput { table: DcmTable; design: DesignParams; rig: RigConfig }

export interface DefaultsView {
  backend: BackendKind; table: DcmTable; design: DesignParams; rig: RigConfig;
  materials: Record<string, Material>; scenarios: Scenario[]; freqs: Float64Array;   // PAPER_FREQS_HZ
}
/**
 * Why the compiled design cannot be built (see buildBlock.ts). `zero`: the machine could not be assembled and was
 * replaced by a stand-in whose every transfer is zero, so its spectra, loads and margins mean nothing.
 * `reasons`: the failing checks that make the design unbuildable, most basic cause first; empty when buildable.
 */
export interface BuildBlock { zero: boolean; reasons: { id: string; partId?: string; message: string }[] }
export interface SpectraView {
  rev: number; freqs: Float64Array; outputs: number; inputs: number; regions: string[];
  knobs: KnobSpec[]; knobValues: Float64Array;
  referenceModel: DelayModel; machineModel: "none" | "lag";
  reference: SpectraSet; machine: SpectraSet;
  /** Relative Frobenius error, machine against reference. transfer is null when either plant lacks transfer(). */
  error: { transfer: number | null; csd: number };
  recompiled: boolean;
  timing: { referenceMs: number; compileMs: number; spectraMs: number };
  /**
   * Buildability as far as the spectra stage knows it. It never computes the slow limit checks, so `reasons` is
   * filled only when `zero` is true; the machine stage carries the full answer.
   */
  block: BuildBlock;
}
export interface PartView extends Omit<Part, "nodes" | "props"> {
  nodes: number[]; props: Record<string, number>;
  stickClass?: "suspension" | "intrinsic" | "extrinsic";
  geom: Partial<Record<GeomKey, number>>;
}
export interface MachineView {
  nodes: Float32Array;                           // [N * 3] rest positions, metres
  parts: PartView[];
  regions: string[];
  populations: { id: string; region: number; kind: PopulationKind; tau: number }[];
  links: { target: number; source: number; kind: "self" | "intrinsic" | "extrinsic"; rate0: number; delay: number; knob?: number }[];
  checks: LimitCheck[]; buildSheet: BuildSheet; params: DesignParams;
  block: BuildBlock;
}
export interface AnimView {
  source: "harmonic" | "mode"; label: string;
  re: Float32Array; im: Float32Array;            // [N * 3] complex displacement
  freqHzModel?: number; freqHzMachine?: number; driveRegion?: number; modeIndex?: number;
}
export interface PhysicalView { loads: PartLoad[]; driveLevel: number }
export interface ModesView { modes: { index: number; freqHz: number; freqHzModel: number; zeta: number; kind: "population" | "parasitic" }[] }
export interface GapView {
  machineModel: "none" | "lag";
  /** relErr(a = reference under machineModel, b = reference under "spm") and the same against "pure". */
  vsSpmTransfer: number | null; vsSpmCsd: number | null; vsPureTransfer: number | null;
  spm: SpectraSet | null; pure: SpectraSet | null; error?: string;
}
export interface StagePayloads { spectra: SpectraView; machine: MachineView; anim: AnimView; physical: PhysicalView; modes: ModesView; gap: GapView }
export type StageName = keyof StagePayloads;

export interface MeasuredView { freqs: Float64Array; csd: CArr; rig: RigConfig; plantName: string; ms: number }
export interface FitSpec {
  plant: "reference" | "machine" | "rig";        // what sits in the fit loop
  data: "reference" | "rig";                     // where the target spectra come from
  options?: { maxIterations?: number; fdStep?: number; noise?: number | "estimate" };
}
export interface FitView {
  spec: FitSpec; ids: string[]; labels: string[];
  truth: Float64Array; start: Float64Array; recovered: Float64Array; sd: Float64Array;
  maxAbsError: number; residual: number; iterations: number; converged: boolean; evaluations: number; logEvidence: number;
  trace: { iteration: number; cost: number; knobs: Float64Array }[]; ms: number;
  /** Ids of the knobs that ended at their min or max: the fit was stopped by a bound there, not by the data. */
  atBound: string[];
  /** The noise level the fit assumed (relative to the target's norm), or "estimate" when the fit estimated it. */
  noise: number | "estimate";
  /** Why the noise level was chosen, one sentence for the panel. */
  noiseNote: string;
}
export interface TraceSpec {
  signal: "impulse" | "step" | "sine" | "noise"; region: number; amplitude: number; freqHz: number; seed: number;
  duration: number; fs: number;                  // model seconds, model Hz
  recordNodes: boolean;
}
export interface TraceView {
  spec: TraceSpec; dt: number; steps: number; timeScale: number; metresPerVolt: number;
  readout: Float32Array[];                       // one per region, model volts
  drive: Float32Array;                           // the driven region's input
  frames?: { data: Float32Array; count: number; stride: number };   // [count * N * 3] metres, every `stride` steps
  ms: number;
}
export interface SweepSpec { fMin: number; fMax: number; points: number }      // model Hz, log spaced
export interface SweepView { freqs: Float64Array; freqsMachine: Float64Array; machine: CArr | null; reference: CArr | null; ms: number }
export interface SpmView { table: DcmTable; observed?: { freqs: Float64Array; csd: CArr }; fitted?: { freqs: Float64Array; csd: CArr }; freeEnergy?: number }

export type ToWorker =
  | { t: "init"; role: WorkerRole; backend: BackendKind | "auto"; pipeline?: LivePipeline }
  | { t: "defaults"; id: number }
  | { t: "defaultTable"; id: number; regions: number; preset: MaskPreset; delayModel: DelayModel }
  | { t: "loadSpm"; id: number; bytes: Uint8Array }
  | { t: "live"; id: number; input: LiveInput }
  | { t: "measure"; id: number; input: LabInput }
  | { t: "fit"; id: number; input: LabInput; spec: FitSpec }
  | { t: "scenario"; id: number; scenarioId: string; seed?: number }
  | { t: "trace"; id: number; input: LabInput; spec: TraceSpec }
  | { t: "sweep"; id: number; input: LabInput; spec: SweepSpec };

export type JobResult =
  | { kind: "defaults"; payload: DefaultsView } | { kind: "table"; payload: DcmTable } | { kind: "spm"; payload: SpmView }
  | { kind: "measure"; payload: MeasuredView } | { kind: "fit"; payload: FitView } | { kind: "scenario"; payload: Report }
  | { kind: "trace"; payload: TraceView } | { kind: "sweep"; payload: SweepView };

export type FromWorker =
  | { t: "ready"; role: WorkerRole; backend: BackendKind }
  | { [S in StageName]: { t: "stage"; id: number; stage: S; payload: StagePayloads[S]; ms: number } }[StageName]
  | { t: "settled"; id: number; outcome: "complete" | "superseded"; totalMs: number }
  | { t: "result"; id: number; result: JobResult }
  | { t: "progress"; id: number; fraction: number; note: string }
  | { t: "fitIteration"; id: number; iteration: number; cost: number; knobs: Float64Array }
  | { t: "warning"; id?: number; code: string; message: string }
  | { t: "error"; id: number; stage?: string; message: string };
