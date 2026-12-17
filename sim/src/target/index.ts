// Public entry of the target category (plan docs/plans/target.md, section 3.1).
// Exports one object, `target`, implementing TargetApi plus `extras`.
//
// Notes for users:
// - Delay model "lag" is the default and the machine's own model. Results are not comparable with the
//   paper's archived SPM gains without refitting the recordings under the lag model (GRAND_PLAN D1).
// - Channel noise: only c[0][1] is used as the exponent for every mode, as SPM does (spm_csd_mtf_gu.m:77).
// - Errors are recognised by err.name ("TargetError" or "MatError") and err.code.
import type { DcmTable, SpmFit, TargetApi } from "../contracts";
import { loadSpmMat as loadSpmMatRaw, readMat } from "./mat/index";
import type { SpmFitDetailed } from "./mat/types";
import { DEFAULT_LEADFIELD_SCALE } from "./model/constants";
import { knobIndex, knobsOf, knobValues, perturbKnobs, withKnobs } from "./model/knobs";
import { requiredDynamics } from "./model/links";
import { referencePlant } from "./model/plant";
import { maskPreset } from "./model/presets";
import { csdFromTransfer, spectralModel } from "./model/spectra";
import { spmPredict } from "./model/spmPredict";
import { delayGaps, noiseShare, spmDelayInfo, stability, stateSpace } from "./model/statespace";
import { defaultTable, parseTable, syntheticLeadfield, validateTable, withDelayModel, withLeadfield } from "./model/table";
import type { ReferencePlant, RequiredDynamicsEx, TargetExtras } from "./model/types";

export interface Target extends TargetApi {
  requiredDynamics(table: DcmTable): RequiredDynamicsEx;
  referencePlant(table: DcmTable): ReferencePlant;
  loadSpmMat(bytes: Uint8Array): SpmFitDetailed;
  readonly extras: TargetExtras;
}

const extras: TargetExtras = {
  DEFAULT_LEADFIELD_SCALE,
  validateTable,
  parseTable,
  maskPreset,
  knobValues,
  knobIndex,
  withKnobs,
  perturbKnobs,
  withDelayModel,
  syntheticLeadfield,
  withLeadfield,
  stateSpace: (table) => stateSpace(table),
  stability,
  spmDelayInfo,
  delayGaps,
  noiseShare,
  spectra: (table) => spectralModel(table),
  csdFromTransfer,
  spmPredict: (fit: SpmFit) => spmPredict(fit),
  readMat,
};

export const target: Target = {
  defaultTable,
  knobsOf,
  requiredDynamics,
  referencePlant,
  loadSpmMat(bytes: Uint8Array): SpmFitDetailed {
    const fit = loadSpmMatRaw(bytes);
    validateTable(fit.table);
    return fit;
  },
  extras,
};

export type { TargetExtras, RequiredDynamicsEx, ReferencePlant, StateSpace, Stability, SpmDelayInfo, DelayGaps, MaskPreset } from "./model/types";
export type { MatValue, SpmFitDetailed, SpmExtras } from "./mat/types";
