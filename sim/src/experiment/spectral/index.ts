// Spectrum estimators (work package exp-spectral). See docs/plans/experiment.md, section 3.2.
export type { CsdEx, MarModel, MarOptions, WelchInfo, WelchOptions } from "./types";
export { welchCsd, welchInfo } from "./welch";
export { marCsd, marFit, marSpectrum } from "./mar";
export { marProjection } from "./marProjection";
export { coherence, maxOffDiagonalCoherence } from "./coherence";
export { estimateCsd } from "./estimate";
