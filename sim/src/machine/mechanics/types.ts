// Kernel data types of the machine mechanics (docs/plans/machine.md section 3.1, verbatim).
import type { CTensor } from "../../contracts";

export type Vec3 = readonly [number, number, number];
/** Global axes: 0 ux, 1 uy, 2 uz, 3 rx, 4 ry, 5 rz. */
export type Dof = 0 | 1 | 2 | 3 | 4 | 5;
export type DofMask = readonly [boolean, boolean, boolean, boolean, boolean, boolean];
export interface NodeDof { readonly node: number; readonly dof: Dof }

export interface FrameMaterial { readonly E: number; readonly rho: number; readonly lossFactor: number; /** default 0.3 */ readonly nu?: number }
export interface FrameNode { readonly pos: Vec3; /** true = fixed to ground */ readonly fixed?: DofMask }

/** Round rod from node a to node b, Euler-Bernoulli, consistent mass. */
export interface BeamSpec {
  readonly id: string;
  readonly a: number;
  readonly b: number;
  readonly diameter: number;
  readonly material: FrameMaterial;
  /** Sub-elements used for internal modes and display points. Default 4. Display points are the nEl - 1 interior nodes. */
  readonly nEl?: number;
  /** Released degrees of freedom at each end, in LOCAL axes (x along a -> b). true = not connected to the node. */
  readonly releaseA?: DofMask;
  readonly releaseB?: DofMask;
  /** Rigid massless arm, global vector from the node to the beam end. The beam runs from pos[a] + offsetA to pos[b] + offsetB. */
  readonly offsetA?: Vec3;
  readonly offsetB?: Vec3;
}
export interface MassSpec { readonly node: number; readonly mass: number; /** about global x, y, z through the node */ readonly inertia?: Vec3 }
/** b omitted = to ground. Acts on one global dof. k may be negative. */
export interface SpringSpec { readonly a: NodeDof; readonly b?: NodeDof; readonly k: number }
export interface DamperSpec { readonly a: NodeDof; readonly b?: NodeDof; readonly c: number }
/** Rigid linear tie: u[slave] = sum coef * u[master]. Used for levers. */
export interface TieSpec { readonly slave: NodeDof; readonly terms: readonly { readonly master: NodeDof; readonly coef: number }[] }
/** Position follower: displacement of `stage` = gain * lags{ displacement of `source` }. One-way: the source feels nothing. */
export interface FollowerSpec {
  readonly id: string;
  readonly stage: NodeDof;
  readonly source: NodeDof;
  readonly gain: number;
  /** First-order lag time constants [s] in series. Empty = instant. */
  readonly lags: readonly number[];
}
export interface DriverSpec { readonly at: NodeDof; /** N (or N m) per unit input */ readonly forcePerUnit: number }
export interface SensorSpec { readonly terms: readonly { readonly at: NodeDof; readonly coef: number }[] }

export interface FrameModel {
  readonly nodes: readonly FrameNode[];
  readonly beams: readonly BeamSpec[];
  readonly masses: readonly MassSpec[];
  readonly springs: readonly SpringSpec[];
  readonly dampers: readonly DamperSpec[];
  readonly ties: readonly TieSpec[];
  readonly followers: readonly FollowerSpec[];
  readonly drivers: readonly DriverSpec[];
  readonly sensors: readonly SensorSpec[];
  /** Degrees of freedom kept as coordinates of the operating system. "all" = no condensation. */
  readonly keep: readonly NodeDof[] | "all";
  /** Gravity acceleration [m/s^2]. Omitted = none. */
  readonly gravity?: Vec3;
  /** Material damping is viscous, C = (lossFactor / (2 pi dampingRefHz)) K_beam. Required if any lossFactor > 0. */
  readonly dampingRefHz?: number;
  /** Keep internal beam modes below this frequency as coordinates. Default 0 (none). */
  readonly keepModesBelowHz?: number;
  /** Default 4. */
  readonly maxModesPerBeam?: number;
}

/**
 * The operating system:
 *   M q'' + C q' + K q + sum_k ( mq_k y_k'' + cq_k y_k' + kq_k y_k ) = sum_j drivers_j u_j
 *   y_k = gain_k * lags_k{ sources[source_k] . q }
 * M, C, K are symmetric n x n. Units: SI.
 */
export interface LinearSystem {
  readonly n: number;
  readonly M: Float64Array;
  readonly C: Float64Array;
  readonly K: Float64Array;
  /** Distinct source read-outs, each a row over q (length n). */
  readonly sources: readonly Float64Array[];
  readonly followers: readonly FollowerTerm[];
  /** Force per unit input, one column over q (length n) per driver. */
  readonly drivers: readonly Float64Array[];
  /** One row over q (length n) per sensor. */
  readonly sensors: readonly Float64Array[];
  readonly coordKind: readonly ("primary" | "modal")[];
}
export interface FollowerTerm {
  readonly source: number;
  readonly gain: number;
  readonly lags: readonly number[];
  readonly kq: Float64Array;
  readonly cq: Float64Array;
  readonly mq: Float64Array;
}
/** Linear read-outs of the state: value_r = q-row_r . q + y-row_r . y. q is [count x n], y is [count x followers]. */
export interface Rows { readonly q: Float64Array; readonly y: Float64Array; readonly count: number }

export interface PreparedResponse {
  readonly freqsHz: Float64Array;
  /** [F, sensors, drivers]. gains default to the followers' own gains. */
  evaluate(gains?: ArrayLike<number>): CTensor;
}
export interface StateSpace {
  readonly n: number;
  readonly nStates: number;
  readonly nInputs: number;
  /** x = [q (n); q' (n); filter states]. x' = A x + B u. */
  readonly A: Float64Array;
  readonly B: Float64Array;
  /** Stage displacement rows: y = Y x, [followers x nStates]. */
  readonly Y: Float64Array;
  /** Per filter state: its lag time constant [s]. Length nStates - 2 n. */
  readonly filterTau: Float64Array;
}
export interface DiscreteSystem {
  readonly dt: number;
  readonly nStates: number;
  readonly nInputs: number;
  /** x[k+1] = F x[k] + B0 u[k] + B1 u[k+1]. */
  readonly F: Float64Array;
  readonly B0: Float64Array;
  readonly B1: Float64Array;
}

export interface BeamInfo {
  readonly id: string;
  readonly length: number;
  readonly EI: number;
  readonly EA: number;
  readonly mass: number;
  /** Lowest internal (ends held) frequency [Hz]. Infinity when rho = 0. */
  readonly firstResonanceHz: number;
  /** pi^2 EI / (kEff L)^2, kEff = 0.5 (no rotation released), 0.699 (one end), 1 (both). */
  readonly eulerLoad: number;
  /** Mean axial force under gravity [N], tension positive. */
  readonly staticAxial: number;
}
export interface Assembly {
  readonly model: FrameModel;
  readonly system: LinearSystem;
  /** 6 * nodes. */
  readonly nFull: number;
  /** Full nodal vector from the state: u = Uq q + Uy y. [nFull x n] and [nFull x followers]. Fixed dofs are zero rows. */
  readonly Uq: Float64Array;
  readonly Uy: Float64Array;
  /** Deflection under gravity, length nFull (zeros without gravity). */
  readonly staticU: Float64Array;
  readonly beams: readonly BeamInfo[];
  readonly keptCoords: readonly ({ readonly kind: "primary"; readonly at: NodeDof } | { readonly kind: "modal"; readonly beam: number; readonly mode: number })[];
  /** Rest positions of display points: beam order, nEl - 1 per beam, from a to b. */
  readonly displayPoints: readonly Vec3[];
  /** Opaque to callers; used by frame/recover.ts. */
  readonly internal: unknown;
}
export interface ParasiticMode {
  readonly freqHz: number;
  readonly kind: "beam" | "guide";
  readonly beam?: number;
  /** Translations of every node, then every display point: length 3 * (nodes + displayPoints). Largest entry = 1. */
  readonly shape: Float64Array;
}
