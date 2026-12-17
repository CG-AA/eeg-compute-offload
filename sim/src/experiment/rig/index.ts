// The virtual rig (work package exp-rig, docs/plans/experiment.md, section 3.4).
// Imports only contracts and foundation; testing/ holds unit-test helpers and is not re-exported.
export type { Rig, RigDeps, RigDiagnostics, RigExtras, RigErrorCode, RigLastMeasurement } from "./types";
export { RigError } from "./types";
export { STREAM } from "./streams";
export { bandWeight, holdGain, synthMultisine, synthNoiseDrive } from "./drive";
export { lineAmplitudes, runMultisine, runNoiseRecord } from "./measure";
export type { MeasureSetup, MultisineResult, NoiseLayout, NoiseRecord } from "./measure";
export { createRig, defaultRig, defaultRigExtras } from "./plant";
export { sampledDrivePlant } from "./surrogate";
