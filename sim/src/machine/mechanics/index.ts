// Barrel of the machine mechanics kernel (docs/plans/machine.md 3.1, 3.3, 3.4). The mapping imports the kernel only
// through this file. The numerics adapter (num.ts) is internal and not re-exported.
export type {
  Assembly,
  BeamInfo,
  BeamSpec,
  DamperSpec,
  DiscreteSystem,
  Dof,
  DofMask,
  DriverSpec,
  FollowerSpec,
  FollowerTerm,
  FrameMaterial,
  FrameModel,
  FrameNode,
  LinearSystem,
  MassSpec,
  NodeDof,
  ParasiticMode,
  PreparedResponse,
  Rows,
  SensorSpec,
  SpringSpec,
  StateSpace,
  TieSpec,
  Vec3,
} from "./types";
export { MechanicsError } from "./errors";
export { frf, harmonicState, prepareResponse, responseRows } from "./solve/response";
export { poles, stateSpace } from "./solve/statespace";
export { discretise, simulate } from "./solve/timestep";
export { staticSolve, undampedModes } from "./solve/modal";
export { rodSection } from "./frame/section";
export { assemble } from "./frame/assemble";
export { beamEndForceRows, beamStaticEndForces, beamStress, parasiticModes, pointRows } from "./frame/recover";
export { exactBeamDynamicStiffness } from "./frame/exact";
