import type { CTensor } from "./tensor";
import type { KnobSpec, Plant } from "./plant";
import type { RequiredDynamics } from "./target";

export interface Material {
  readonly name: string;
  /** Young's modulus [Pa], density [kg/m^3], yield or allowable stress [Pa], loss factor [-]. */
  readonly E: number;
  readonly rho: number;
  readonly yield: number;
  readonly lossFactor: number;
}

export interface StickSpec {
  /** Diameter of a round rod [m]. */
  diameter: number;
  /** Free length [m]. */
  length: number;
  material: string;
}

export interface DesignParams {
  /** "full": one mass per population. "reduced": one resonator per region (error is reported, not judged). */
  variant: "full" | "reduced";
  /** 1 = powered one-way links, 0 = plain passive sticks, between = partial back-reaction. */
  isolation: number;
  /** Machine time over model time. 1 = real time. */
  timeScale: number;
  /** Displacement per model volt [m]. */
  metresPerVolt: number;
  /** Moving mass per population [kg]. */
  mass: number;
  /** Default stick; scale factors per class multiply its diameter. */
  stick: StickSpec;
  stickDiameterScale: { suspension: number; intrinsic: number; extrinsic: number };
  /** Bandwidth of followers beyond the lag that realises the link delay [Hz, machine]. Infinity = ideal. */
  followerBandwidthHz: number;
  gravity: boolean;
  /** Manufacturing scatter: relative standard deviation of rod diameter, mass and damper constant. */
  tolerance: { diameterPct: number; massPct: number; damperPct: number; seed: number };
  /** true: massless sticks, exact parts, no parasitic degrees of freedom. Used for the equivalence test. */
  idealised: boolean;
}

export type PartKind = "frame" | "mass" | "stick" | "damper" | "follower" | "sensor" | "driver" | "lever";

/** One physical part, for drawing, for the build sheet and for per-part physical data. */
export interface Part {
  readonly id: string;
  readonly kind: PartKind;
  /**
   * Indices into Contraption.nodes. A mass has one. A stick has its two ends; if it has interior
   * display nodes they are the consecutive nodes props.interiorStart .. interiorStart + interiorCount - 1.
   * A follower lists [stage, stage mount, source mass]. A frame with 8 nodes is a box whose corner
   * i = 4*ix + 2*iy + iz (ix, iy, iz in {0, 1} for the low and high side along X, Y, Z).
   */
  readonly nodes: readonly number[];
  readonly population?: number;
  readonly link?: number;
  readonly region?: number;
  /** Numeric properties in SI machine units. Standard names: diameter, length, mass, stiffness, damping, gain. */
  readonly props: Readonly<Record<string, number>>;
  readonly material?: string;
}

export interface LimitCheck {
  readonly id: string; // e.g. "stick-resonance", "buckling", "stress", "travel", "negative-stiffness"
  readonly partId?: string;
  readonly ok: boolean;
  readonly value: number;
  readonly limit: number;
  readonly unit: string;
  readonly message: string;
}

export interface BuildSheet {
  readonly rows: readonly { partId: string; kind: PartKind; description: string; quantity: number; props: Record<string, number | string> }[];
  readonly totals: { masses: number; sticks: number; dampers: number; followers: number; sensors: number; drivers: number };
}

export interface Contraption {
  readonly params: DesignParams;
  readonly dynamics: RequiredDynamics;
  /** Rest positions [m]. */
  readonly nodes: readonly (readonly [number, number, number])[];
  readonly parts: readonly Part[];
  readonly knobs: readonly KnobSpec[];
  readonly checks: readonly LimitCheck[];
  readonly buildSheet: BuildSheet;
  /** Solver state owned by the machine category. Opaque to everyone else. */
  readonly internal: unknown;
}

export interface Mode {
  /** Natural frequency [Hz, machine] and damping ratio. */
  readonly freqHz: number;
  readonly zeta: number;
  /** Complex displacement per node, shape [nodes, 3]. */
  readonly shape: CTensor;
  /** "population" for the modes the model wants, "parasitic" for stick or frame modes. */
  readonly kind: "population" | "parasitic";
}

export interface Trajectory {
  /** Step in model seconds, number of steps. */
  readonly dt: number;
  readonly steps: number;
  /** Region signals in model units, one array per region, before lead field and sensor noise. */
  readonly readout: readonly Float64Array[];
  /** Node displacements [steps, nodes, 3] in metres, present when recorded. */
  readonly nodeDisp?: Float64Array;
}

/** RMS and peak loads of one part under a stated operating point. */
export interface PartLoad {
  readonly partId: string;
  readonly rmsDisplacement: number; // m
  readonly rmsForce: number; // N
  readonly peakStress: number; // Pa, at 3 sigma
  readonly stressMargin: number; // allowable / peak
  readonly bucklingMargin: number; // critical / peak axial, Infinity if not axial
  readonly firstResonanceHz: number; // machine Hz, Infinity for lumped parts
  readonly powerW: number; // mean mechanical power, followers and drivers only
}

export interface MachineApi {
  readonly materials: Readonly<Record<string, Material>>;
  defaultParams(): DesignParams;
  /** Table-to-machine mapping. Never throws on an infeasible design: it reports through `checks`. */
  compile(dynamics: RequiredDynamics, params: DesignParams): Contraption;
  /** Analytic plant: exact frequency response of the compiled machine. Knobs are follower gains. */
  plant(c: Contraption): Plant;
  /** Natural modes at the current knob settings. */
  modes(c: Contraption, knobs?: ArrayLike<number>): Mode[];
  /**
   * Time-step the machine from rest. `drive[r][k]` is the endogenous input u_r in model units at
   * t = k*dt; samples are joined by straight lines (first-order hold). readout[r][k] is the response
   * at t = k*dt. `knobs` are used as given, without clamping.
   */
  simulate(c: Contraption, opts: { dt: number; steps: number; drive: readonly Float64Array[]; knobs?: ArrayLike<number>; recordNodes?: boolean }): Trajectory;
  /** Steady harmonic response for animation: complex node displacement [nodes, 3] at one model frequency. */
  harmonic(c: Contraption, freqHz: number, driveRegion: number, knobs?: ArrayLike<number>): CTensor;
  /** Per-part loads under random drive with the model's innovation spectrum times `driveLevel`. */
  physical(c: Contraption, opts: { driveLevel: number; knobs?: ArrayLike<number> }): PartLoad[];
}
