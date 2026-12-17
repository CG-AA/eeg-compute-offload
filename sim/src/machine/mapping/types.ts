// Data types of the table-to-machine mapping (docs/plans/machine.md section 3.5, verbatim).
import type { DesignParams, KnobSpec, LimitCheck, Material, Part, PopulationKind, RequiredDynamics } from "../../contracts";
import type { Assembly, FrameModel, ParasiticMode, PreparedResponse, Rows, Vec3 } from "../mechanics";

/** Second-order network in model time. Unit i obeys
 *    v_i'' + a1_i v_i' + a0_i v_i = sum_links coef * exp(sum_j weight_j * knob_j) * Delay{ v_source } + sum_drives beta * u_region */
export interface NetUnit { readonly id: string; readonly region: number; readonly population?: number; readonly kind?: PopulationKind; readonly a1: number; readonly a0: number }
export interface NetLink {
  readonly target: number;
  readonly source: number;
  readonly coef: number;                 // 1/s^2, signed
  readonly delay: number;                // model seconds; 0 when the delay model is "none"
  readonly class: "intrinsic" | "extrinsic";
  readonly knobs: readonly { readonly knob: number; readonly weight: number }[];
  /** Index into RequiredDynamics.links, when the link comes from one. */
  readonly link?: number;
}
export interface NetworkSpec {
  readonly regions: number;
  readonly units: readonly NetUnit[];
  readonly links: readonly NetLink[];
  readonly drives: readonly { readonly region: number; readonly unit: number; readonly beta: number }[];
  readonly readout: readonly { readonly region: number; readonly unit: number; readonly weight: number }[];
  readonly knobs: readonly KnobSpec[];
  readonly delayModel: "none" | "lag" | "pure";
}

export interface UnitSizing {
  readonly kTot: number; readonly cNeed: number; readonly kIn: number; readonly kSusp: number; readonly share: number;
  readonly naturalHz: number; readonly zeta: number;               // machine Hz
  readonly rodDiameter: number; readonly rodLength: number;       // design values
  /** Design values after trim. lumpedMass is the mass at the node: the steel body plus the damper vane (sizing.ts bodyMass). */
  readonly lumpedMass: number; readonly damper: number;
  /** As built (tolerance applied): eight rods, mass, damper. Equal to design values without tolerance. */
  readonly built: { readonly rodDiameter: readonly number[]; readonly lumpedMass: number; readonly damper: number };
}
export interface LinkSizing {
  readonly kc0: number;                  // N/m, signed, at the design point
  readonly kLink: number;                // total stick stiffness |kc0| / G
  readonly gain0: number;                // signed follower gain at the design point
  readonly lags: readonly number[];      // machine seconds
  readonly diameter: number; readonly length: number;             // design stick before the isolation split
  readonly poweredDiameter: number;      // 0 when isolation = 0
  readonly passiveDiameter: number;      // 0 when isolation = 1
  readonly built: { readonly poweredDiameter: number; readonly passiveDiameter: number };
}
export interface Sizing {
  readonly params: DesignParams;
  readonly material: Material;
  readonly G: { readonly intrinsic: number; readonly extrinsic: number };   // NaN for an empty class
  readonly units: readonly UnitSizing[];
  readonly links: readonly LinkSizing[];                                    // same order as net.links
  readonly drives: readonly { readonly region: number; readonly unit: number; readonly forcePerUnit: number }[];
  readonly sensorScale: number;                                             // 1 / metresPerVolt
  readonly dampingRefHz: number;                                            // machine Hz
  readonly mode: "lumped" | "frame";
}
export interface Layout {
  /** Structural and decoration nodes, then three display nodes per stick part (4.10). */
  readonly nodes: readonly Vec3[];
  readonly structuralCount: number;
  readonly massNode: readonly number[];                     // per unit
  readonly anchorNode: readonly (readonly number[])[];      // per unit, 8 anchors in the rod order of 4.10
  readonly damperMount: readonly number[]; readonly sensorMount: readonly number[];
  readonly driverMount: readonly number[];                  // per drive
  readonly stageNode: readonly number[]; readonly stageMount: readonly number[]; readonly leverNode: readonly number[]; // per link, -1 if absent
  readonly frameCorners: readonly (readonly number[])[];    // per region, 8 nodes
}
export interface FrameBuild {
  readonly model: FrameModel;
  /** Index into model.followers per net link, -1 if the link has no follower. */
  readonly followerOfLink: Int32Array;
  /** Index into model.beams per part index, -1 if the part is not a beam. */
  readonly beamOfPart: Int32Array;
}
export interface MachineInternal {
  readonly net: NetworkSpec;
  readonly sizing: Sizing;
  readonly layout: Layout;
  readonly build: FrameBuild;
  readonly asm: Assembly;
  /** Displacement [m] of every Contraption node: count = 3 * nodes. */
  readonly nodeRows: Rows;
  readonly prepared: Map<string, PreparedResponse>;
  readonly scratch: Map<string, unknown>;
}
/** Supplied by package map-reduced. */
export type ReducedBuilder = (dynamics: RequiredDynamics, params: DesignParams) => { net: NetworkSpec; checks: LimitCheck[] };
export type { Part, ParasiticMode };
