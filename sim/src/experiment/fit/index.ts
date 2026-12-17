// Fit package of the experiment category (docs/plans/experiment.md, section 3.5).
export type { FitExtras, FitResultEx, Sensitivity, CalibratedPlant } from "./types";
export { hvec, hvecLength } from "./hvec";
export { fit } from "./fit";
export { laplace, updateNoise } from "./laplace";
export { sensitivity, posteriorSd } from "./sensitivity";
export { referencePointCalibration } from "./calibration";
