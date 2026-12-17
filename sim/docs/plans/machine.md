# Machine plan (category 3, `src/machine/`)

Planner output for review units `machine-mechanics` and `machine-mapping`. Implements `MachineApi` from `src/contracts/machine.ts`.
Read with `docs/GRAND_PLAN.md`, `src/contracts/*.ts` and `oracle/spike/RESULTS.md`. Contracts are frozen; this plan does not change them.

Numbers marked **[measured]** come from a numpy prototype written for this plan (exact Euler-Bernoulli dynamic stiffness for every stick, 16 population coordinates, the spike's network at SPM prior values, H1 mask, 4 regions, 42 bins). The core of the prototype is in Appendix A so a reviewer can repeat it. Numbers marked **[estimated]** are not measured.

---

## 1. Scope and boundaries

### 1.1 What this category delivers

| Unit | Delivers | May import |
|---|---|---|
| `machine-mechanics` | `src/machine/mechanics/`: a linear structural dynamics kernel in SI machine units. It knows nothing about DCM, regions, populations, model time or model volts. | `contracts` (only `CTensor`), `foundation` |
| `machine-mapping` | `src/machine/mapping/` and `src/machine/index.ts`: `RequiredDynamics` + `DesignParams` -> `Contraption`, and `plant`, `modes`, `simulate`, `harmonic`, `physical`. The reduced variant is the last package. | `contracts`, `foundation`, `./mechanics`, `target` (tests only) |

`src/machine/index.ts` exports exactly one value: `export const machine: MachineApi`.
The kernel has its own barrel `src/machine/mechanics/index.ts`; mapping imports the kernel only through that barrel.

### 1.2 What it does not do

- No SPM equation is implemented here. The machine works only from `RequiredDynamics` (the equation in the comment of `Link` in `contracts/target.ts`). Rule 4 of the grand plan (cite SPM file and line) therefore does not apply to this category.
- No sensor noise, no sampling, no spectrum estimation, no fitting (Experiment).
- No drawing (Viewer). The machine gives nodes, parts, complex node displacements and trajectories.
- No non-linear mechanics. Large-deflection stiffening, contact and actuator saturation are not simulated; they are guarded by limit checks (section 4.12).

### 1.3 Conventions fixed by this plan (other categories rely on them)

1. **Knobs.** `Contraption.knobs === dynamics.knobs`. A knob value is the absolute log-gain of `Link`: `rate = rate0 * exp(knob)`. `RequiredDynamics` carries no start values, so `plant(c)` starts at `knobs[i].priorMean`. A caller that wants a table's values calls `setKnobs`. `setKnobs` does not clamp to `min`/`max`; it throws `RangeError` on a wrong length or a non-finite value.
2. **Design point.** Sticks, lengths and follower base gains are sized at `knob = priorMean`. Knobs change only follower gains at run time, never a part.
3. **Followers off.** Setting a knob to -32 gives a follower gain factor of `exp(-32)`. That is "follower off" for the coupling-off control (E5).
4. **`simulate` hold.** The drive samples are joined by straight lines (first-order hold). `readout[r][k]` is the exact response at `t = k * dt` to that piecewise-linear input, from rest, with `drive[r][0]` applied at `t = 0`. For a sampled sinusoid the steady-state gain is `H(f) * sinc^2(pi f dt)` plus aliases, where `sinc(x) = sin(x)/x`. With `2 pi f dt <= 0.1` the difference from `H(f)` is below 1e-3.
5. **Channel noise.** `plant(c).csd` adds `Gn` and `Gs` from `dynamics.spectra` digitally, exactly as `units.ts` item 6. The machine itself supplies only the signal term.
6. **`physical` band.** RMS values integrate the two-sided spectrum over model frequencies 1 Hz to 128 Hz (the innovation spectrum `f^-1` has no finite variance down to 0 Hz). The band is the constant `PHYSICAL_BAND_HZ`.
7. **Part conventions** (section 4.11): part ids, `props` keys, and the rule that a stick part has `nodes = [endA, endB]` and names its three interior display nodes through `props.interiorStart` and `props.interiorCount`.
8. **Tolerance.** `tolerance.diameterPct` is the relative standard deviation of rod diameter in percent. Stiffness goes with the 4th power, so "1 % stiffness scatter" (E3) is `diameterPct = 0.25`.

---

## 2. Key decisions

### D-M1. One operating model for frequency response, modes and time stepping

The compiled machine is reduced once, at compile time, to a small symmetric system `M, C, K` on the population coordinates (16 for the default machine) plus one-way follower terms. The analytic plant, the pole list and the time stepper all use this one system, so they agree to round-off and discretisation.
*Reason:* consistency is by construction, and a knob change costs one 16 x 16 complex solve per frequency.
*Rejected:* (a) exact transcendental beam elements for the plant and finite elements for time stepping: two models that differ, and no modes; (b) full 3D model solved per frequency: about 700 complex unknowns, seconds per refresh in JavaScript **[estimated]**; (c) modal time stepping with a diagonal propagator: fails because uncoupled critically damped populations have defective (Jordan) poles.

### D-M2. Reduction = Guyan condensation of each stick and of the guide, plus optional stick modes

Each stick is a Craig-Bampton superelement. With no kept mode this is static (Guyan) condensation, which for a uniform beam equals one Euler-Bernoulli element with consistent mass. It is exact in stiffness and exact to order `omega^2` in inertia, including the inertial coupling from a moving follower stage into the target. Internal stick modes below `KEEP_RATIO * 45 Hz / timeScale` are kept as extra coordinates, so a badly chosen stick shows its resonance in the spectra.
*Measured:* at the default design the Guyan model differs from the exact continuum model by 2.3e-7 in transfer **[measured]**; no mode is kept.
*Rejected:* keeping all finite-element degrees of freedom (too slow); dropping stick mass in the plant (hides the effect the owner asked to see).

### D-M3. A directed link is a position follower plus a bending stick with a force-only tip joint

Sensor on the source mass -> follower stage that moves along the motion axis by `gain * lag{x_source}` -> stick clamped in the stage, lying across the motion axis -> tip joint on the target mass that passes force along the motion axis only (an eyelet: rotations and sliding along the stick are free).
*Reason:* the free sliding removes stretch stiffening and keeps gravity load out of link sticks. The stage is an ideal position source, so the source feels nothing: this is the one-way property.
*Rejected:* force actuator directly on the target (no stick carries the link force; contradicts the owner's concept); stick clamped at both ends (stretch stiffening `3.84 (delta/d)^2`, moment into the mass).

### D-M4. Stick sliders re-design the machine; they do not detune it

`DesignParams` has no follower-gain field. The contract's stick fields are used as follows:

| Field | Meaning |
|---|---|
| `stick.length` | free length of every link stick |
| `stick.diameter * stickDiameterScale.intrinsic` | diameter of the **stiffest** intrinsic link stick. This sets the intrinsic follower gain `G_int` (thinner stick -> higher gain, 4th power). Other intrinsic sticks are thinner by `(coupling / strongest coupling)^(1/4)`. |
| `stick.diameter * stickDiameterScale.extrinsic` | the same for extrinsic links, sets `G_ext` |
| `stick.diameter * stickDiameterScale.suspension` | diameter of every suspension rod. The free length of the rods of each population is solved (clamp position = tuning). |
| `stick.material` | all sticks |

*Reason:* every contract field does something physical, and the machine stays on target while the physical data (gain, stroke, resonance, stress, margin, realism error) show the consequence. Detuning is the job of `tolerance`.
*Rejected:* (a) fixed gain and solved diameter at fixed length for all classes: then `stick.diameter` does nothing; (b) one stick size for all links with per-link gain: gains spread over 200x and soft populations get negative suspension; (c) asking for a new `followerGain` contract field: not needed.
*Consequence:* mass, time scale and stick sliders are coupled (`G ~ mass * length^3 / (timeScale^2 * diameter^4)`). Outside a window the `negative-stiffness` check fails and the viewer must show it. Window at the default sticks **[measured]**: length 35 to 60 mm, time scale 1.5 to 2, mass from 10 g up.

### D-M5. Default machine: 20 g, time scale 2, micrometre motion, piezo followers

`timeScale = 2` (machine at half speed), `mass = 0.02`, `metresPerVolt = 1e-6`, steel, link sticks 40 mm (0.21 to 0.80 mm), suspension rods 0.28 mm (16 to 93 mm long), follower bandwidth 2 kHz.
*Reasons:*
- Eddy-current damper: critical damping needs `c/m = 2/(tau * timeScale)`, 1000 1/s at real time. An aluminium vane in a 0.8 T gap gives about 2500 1/s per kilogram of vane, so the vane would be 40 % of the moving mass at real time and 20 % at time scale 2. This is the spike's "13.7 N s/m is high" finding turned into a rule (section 4.12, check `damper`).
- Gravity: the slowest population (5.7 Hz / timeScale) has a soft suspension. The lower vertical rods carry half the weight in compression. Buckling margin is 5.6 at time scale 2, 3.0 at 2.5 and 0.8 at 3; at 2.5 the long rods also resonate at 77 Hz, below the limit of 90 Hz **[measured]**. Time scale 2 is the largest round value with margin.
- Micrometre motion keeps stretch stiffening of the clamped suspension rods below 0.2 % (3 sigma of the largest motion is 6.3 micrometres **[measured]**) and follower stroke at about 22 micrometres (3 sigma, **[estimated]** as motion times gain), which a piezo stage does at 2 kHz.
*Rejected:* real time (dampers not credible); time scale 4 or more (rods buckle, or the pendulum term exceeds the needed stiffness); 50 g (same accuracy, dampers 2.5x larger).

### D-M6. Motion axis horizontal, two pinwheel spiders of four rods, weight in the vertical rods

Every population mass moves along global X (horizontal). It is held by eight round rods: one spider of four rods (two horizontal, two vertical, in a Y-Z plane) at each end face of the mass body. Each rod is clamped at the frame and clamped on the rim of the mass, offset sideways by the mass radius (a pinwheel), so every motion except X stretches or compresses some rod. The weight splits equally between the upper rods (tension) and the lower rods (compression), so the gravity stiffness terms cancel to first order.
*Reasons:*
- With round rods any soft isotropic suspension sags `g / omega^2` (7.7 mm at 5.7 Hz), and a hanging rod adds `6 m g / (5 L)`, which is more than the slow populations need. The balanced pair is the only arrangement of round rods that removes both.
- One spider with rods meeting at the centre leaves the mass free to rock and twist on bending stiffness alone. Measured on the 6 x 6 stiffness of the default slow unit: two radial spiders still leave a twist mode about X at 31 Hz (band top is 22.5 Hz machine); the pinwheel puts every guide mode at 820 Hz or above (820, 820, 1073, 1073, 1639 Hz; rod mass not included). Stiffness along X is unchanged and uncoupled (exact, by symmetry) **[measured]**.
*Rejected:* vertical motion axis (sag); hanging suspension (pendulum term); leaf springs (not sticks); a single spider (rocking modes at 25 to 55 Hz **[estimated]**).

### D-M7. Idealised mode is a lumped model in the same kernel

`idealised = true` builds masses with one free translation, grounded springs of the exact required stiffness (negative allowed), two-node springs for link sticks, exact dampers, followers with the exact lag. No beam, no gravity, no tolerance, no extra follower bandwidth, no trim. The parts list still carries real stick dimensions.
*Reason:* acceptance M2 (1e-6) then depends only on exact algebra. The prototype gives 3.8e-16 **[measured]**. Random tables can ask for negative suspension stiffness, which a spring can carry and a beam cannot.

### D-M8. Lag is realised by the follower filter; extra bandwidth is compensated to first order

Follower filter in machine time: `1 / ((1 + s (d * timeScale - tb)) (1 + s tb))`, `tb = 1 / (2 pi followerBandwidthHz)`. The first lag is shortened so that the sum of the two time constants equals the link delay. With infinite bandwidth it is exactly `1 / (1 + s d)` in model time.
*Measured:* transfer error against the lag reference at 2 kHz: 0.33 % with compensation, 0.79 % without.

### D-M9. A "pure" delay request is played with lags and flagged

`RequiredDynamics.delayModel === "pure"` compiles the same lag followers and adds a failing check `delay-model`. Owner decision D1 says the machine is judged against its own lag model; `pure` exists to show a gap.

### D-M10. Reduced variant: plain least squares on the project metric, reported honestly

One resonator per region, one follower per directed region pair, fitted to the full lag-model transfer at prior knobs over the 42 bins by unweighted complex least squares (the project's error metric). Reported, never judged.
*Measured:* overall error 0.116; between-region paths alone 0.97 (they are 3.7 % of the transfer norm). A balanced weighting or a fitted lag did not help (0.13 to 0.36 overall, 0.73 to 0.97 between regions). So the reduced machine reproduces each region's own response to about 12 % and does not reproduce coupling. The report must say so.

### D-M11. Work packages form a chain inside each unit

`mech-solve -> mech-frame` and `map-design -> map-runtime -> map-reduced`. Each later package imports the types file of the earlier one and needs its code for its own tests. A parallel split would need duplicated type declarations; the rule on shared type files forbids that.

---

## 3. Module layout

```
src/machine/
  index.ts                         map-reduced   export const machine: MachineApi
  mechanics/                       -- review unit machine-mechanics --
    types.ts                       mech-solve    all kernel data types (3.1)
    errors.ts                      mech-solve    class MechanicsError extends Error
    num.ts                         mech-solve    adapter over foundation (3.2)
    solve/response.ts              mech-solve    frf, prepareResponse, responseRows, harmonicState
    solve/statespace.ts            mech-solve    stateSpace, poles
    solve/timestep.ts              mech-solve    discretise, simulate
    solve/modal.ts                 mech-solve    undampedModes, staticSolve
    solve/*.test.ts                mech-solve
    frame/section.ts               mech-frame    rodSection, closed forms
    frame/beam.ts                  mech-frame    local K, M, Kg, rotation
    frame/superelement.ts          mech-frame    Craig-Bampton stick superelement
    frame/assemble.ts              mech-frame    assemble
    frame/recover.ts               mech-frame    pointRows, beamEndForceRows, beamStaticEndForces, beamStress, parasiticModes
    frame/exact.ts                 mech-frame    exactBeamDynamicStiffness (test oracle)
    frame/*.test.ts                mech-frame
    index.ts                       mech-frame    barrel: re-exports everything in 3.1, 3.3, 3.4
  mapping/                         -- review unit machine-mapping --
    types.ts                       map-design    NetworkSpec, Sizing, Layout, FrameBuild, MachineInternal, ReducedBuilder (3.5)
    constants.ts                   map-design    every constant of section 4
    materials.ts                   map-design    MATERIALS
    defaults.ts                    map-design    defaultParams, sanitiseParams
    design/network.ts              map-design    fullNetwork, gainFactors
    design/direct.ts               map-design    directTransfer
    design/sizing.ts               map-design    sizeMachine
    design/tolerance.ts            map-design    applyTolerance
    design/rng.ts                  map-design    normalStream(seed)
    design/layout.ts               map-design    layoutMachine
    design/framebuild.ts           map-design    buildFrame
    design/parts.ts                map-design    buildParts, buildSheet
    design/checks.ts               map-design    staticChecks
    design/*.test.ts               map-design
    testing/cmc.ts                 map-design    hand-built RequiredDynamics for tests (no target import)
    runtime/compile.ts             map-runtime   compileMachine
    runtime/plant.ts               map-runtime   makePlant
    runtime/modes.ts               map-runtime   machineModes
    runtime/simulate.ts            map-runtime   simulateMachine
    runtime/harmonic.ts            map-runtime   harmonicResponse
    runtime/physical.ts            map-runtime   physicalLoads
    runtime/checks.ts              map-runtime   dynamicChecks
    runtime/api.ts                 map-runtime   createMachineApi
    runtime/*.test.ts              map-runtime
    reduced/fit.ts                 map-reduced   fitReduced
    reduced/index.ts               map-reduced   reducedNetwork: ReducedBuilder
    reduced/*.test.ts              map-reduced
```

All matrices are dense `Float64Array`, row-major. A complex vector or matrix is a `CTensor`.

### 3.1 `mechanics/types.ts` (verbatim)

```ts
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
```

### 3.2 `mechanics/num.ts`: adapter over foundation

The foundation plan is written in parallel, so its exported names are not known here. All machine code calls numerics only through this adapter. The first task of `mech-solve` is to read `src/foundation/index.ts` and bind these functions to it. If foundation lacks one, implement it inside the adapter with the stated algorithm and report that in the package's return value. Do not import `ml-matrix` here.

```ts
/** Solve A X = B for symmetric positive definite A (Cholesky). B is [n x nrhs]. Throws MechanicsError("not-positive-definite"). */
export function cholSolve(A: Float64Array, n: number, B: Float64Array, nrhs: number): Float64Array;
/** General real solve, LU with partial pivoting. Throws MechanicsError("singular"). */
export function luSolve(A: Float64Array, n: number, B: Float64Array, nrhs: number): Float64Array;
/** K v = lambda M v, K symmetric, M symmetric positive definite. Ascending lambda. Vectors in columns, v^T M v = 1.
 *  Algorithm if absent: M = L L^T, standard symmetric eigenproblem of L^-1 K L^-T, back-transform. */
export function symEigGen(K: Float64Array, M: Float64Array, n: number): { values: Float64Array; vectors: Float64Array };
/** Eigenvalues (and right eigenvectors as columns, when asked) of a general real matrix. */
export function eigGeneral(A: Float64Array, n: number, wantVectors: boolean): { re: Float64Array; im: Float64Array; vre?: Float64Array; vim?: Float64Array };
/** Matrix exponential. */
export function expm(A: Float64Array, n: number): Float64Array;
/** Complex solve in place, LU with partial pivoting on |re| + |im|, no allocation in the call.
 *  A is [n x n], B is [n x nrhs]; on return B holds X. A is destroyed. Throws MechanicsError("singular").
 *  Use foundation's routine only if it works on these buffers without allocating; otherwise implement here (about 60 lines). */
export function csolveInPlace(Are: Float64Array, Aim: Float64Array, n: number, Bre: Float64Array, Bim: Float64Array, nrhs: number): void;
```

### 3.3 `mechanics/solve/*`: exported functions (package `mech-solve`)

```ts
// response.ts
/** Direct solve at each frequency. [F, sensors, drivers]. Reference implementation for prepareResponse. */
export function frf(sys: LinearSystem, freqsHz: ArrayLike<number>, gains?: ArrayLike<number>): CTensor;
/** Knob-independent work done once; evaluate(gains) costs one small solve per frequency (4.7). */
export function prepareResponse(sys: LinearSystem, freqsHz: ArrayLike<number>): PreparedResponse;
/** [F, rows.count, drivers]: complex value of each row per unit input. */
export function responseRows(sys: LinearSystem, freqsHz: ArrayLike<number>, rows: Rows, gains?: ArrayLike<number>): CTensor;
/** Complex amplitudes of q [n] and of the stage displacements y [followers] for unit input on one driver. */
export function harmonicState(sys: LinearSystem, freqHz: number, driver: number, gains?: ArrayLike<number>): { q: CTensor; y: CTensor };
// statespace.ts
export function stateSpace(sys: LinearSystem, gains?: ArrayLike<number>): StateSpace;
/** Eigenvalues of A [1/s]; vectors [nStates, nStates] (columns) when asked. */
export function poles(ss: StateSpace, wantVectors?: boolean): { re: Float64Array; im: Float64Array; vectors?: CTensor };
// timestep.ts
export function discretise(ss: StateSpace, dt: number, hold?: "foh" | "zoh"): DiscreteSystem; // default "foh"
/** inputs[d] has at least `steps` samples. sensors[j][k] = sensor j at t = k dt, k = 0 .. steps-1, from x0 (default 0).
 *  rows (optional) are recorded as [steps x rows.count]. */
export function simulate(sys: LinearSystem, ss: StateSpace, disc: DiscreteSystem, inputs: readonly Float64Array[], steps: number,
  opts?: { rows?: Rows; x0?: Float64Array }): { sensors: Float64Array[]; rows?: Float64Array; xEnd: Float64Array };
// modal.ts
/** Undamped modes of a symmetric pair. freqHz ascending; shapes in columns, mass-normalised. */
export function undampedModes(K: Float64Array, M: Float64Array, n: number): { freqHz: Float64Array; shapes: Float64Array };
export function staticSolve(K: Float64Array, f: Float64Array, n: number): Float64Array;
```

### 3.4 `mechanics/frame/*`: exported functions (package `mech-frame`)

```ts
// section.ts
export function rodSection(diameter: number): { A: number; I: number; J: number }; // pi d^2/4, pi d^4/64, pi d^4/32
// assemble.ts
/** Builds the operating system. Throws MechanicsError on an ill-posed model (4.6). */
export function assemble(model: FrameModel): Assembly;
// recover.ts
/** Translations of every node, then every display point: count = 3 * (nodes + displayPoints). */
export function pointRows(asm: Assembly): Rows;
/** Dynamic part of the 12 end forces of a beam: [Fx Fy Fz Mx My Mz] at a, then at b; forces the nodes exert on the beam.
 *  frame "local" (x along a -> b) or "global". Static recovery f = K_e u_e (inertia inside the stick neglected). count = 12. */
export function beamEndForceRows(asm: Assembly, beam: number, frame: "local" | "global"): Rows;
/** The same 12 forces under gravity alone, local frame. */
export function beamStaticEndForces(asm: Assembly, beam: number): Float64Array;
/** Largest |N|/A + sqrt(My^2 + Mz^2) (d/2)/I at end a and end b, from 12 local end forces. */
export function beamStress(endForces: ArrayLike<number>, diameter: number): { a: number; b: number };
/** Internal modes of every beam (the lowest of each beam) and the modes of the condensed guide dofs with the kept dofs held. */
export function parasiticModes(asm: Assembly): ParasiticMode[];
// exact.ts
/** Exact Euler-Bernoulli dynamic stiffness for dofs [w1, th1, w2, th2], 4 x 4 real, undamped. Test oracle (Appendix A). */
export function exactBeamDynamicStiffness(EI: number, rhoA: number, L: number, omega: number): Float64Array;
```

### 3.5 `mapping/types.ts` (verbatim)

```ts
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
  readonly lumpedMass: number; readonly damper: number;           // design values after trim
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
```

### 3.6 Mapping functions

```ts
// materials.ts
export const MATERIALS: Readonly<Record<string, Material>>;
// defaults.ts
export function defaultParams(): DesignParams;
/** Clamps unusable values (4.2) and reports each as a failing check "params". Never throws. */
export function sanitiseParams(p: DesignParams): { params: DesignParams; checks: LimitCheck[] };
// design/network.ts
export function fullNetwork(d: RequiredDynamics): NetworkSpec;
/** Per link: exp(sum_j weight_j * knob_j). */
export function knobFactors(net: NetworkSpec, knobs: ArrayLike<number>): Float64Array;
// design/direct.ts
/** The network equation solved directly. [F, regions, regions]: region read-out per unit drive, model units. */
export function directTransfer(net: NetworkSpec, knobs: ArrayLike<number>, freqsHz: ArrayLike<number>): CTensor;
// design/sizing.ts, tolerance.ts, layout.ts, framebuild.ts, parts.ts, checks.ts
export function sizeMachine(net: NetworkSpec, params: DesignParams): { sizing: Sizing; checks: LimitCheck[] };
export function applyTolerance(sizing: Sizing): Sizing;
export function layoutMachine(net: NetworkSpec, sizing: Sizing): Layout;
export function buildFrame(net: NetworkSpec, sizing: Sizing, layout: Layout, parts: readonly Part[]): FrameBuild;
export function buildParts(net: NetworkSpec, sizing: Sizing, layout: Layout): Part[];
export function buildSheet(parts: readonly Part[], net: NetworkSpec, sizing: Sizing): BuildSheet;
export function staticChecks(net: NetworkSpec, sizing: Sizing, parts: readonly Part[]): LimitCheck[];
// testing/cmc.ts
/** Canonical-microcircuit RequiredDynamics with the spike's numbers (4.14). For unit tests of this category only. */
export function cmcDynamics(opts?: { regions?: number; forward?: [number, number][]; backward?: [number, number][]; delayModel?: "none" | "lag" | "pure" }): RequiredDynamics;
// runtime/api.ts
export function createMachineApi(deps?: { reducedNetwork?: ReducedBuilder }): MachineApi;
// runtime/compile.ts .. physical.ts
export function compileMachine(dynamics: RequiredDynamics, params: DesignParams, reduced?: ReducedBuilder): Contraption;
export function makePlant(c: Contraption): Plant;
export function machineModes(c: Contraption, knobs?: ArrayLike<number>): Mode[];
export function simulateMachine(c: Contraption, opts: Parameters<MachineApi["simulate"]>[1]): Trajectory;
export function harmonicResponse(c: Contraption, freqHz: number, driveRegion: number, knobs?: ArrayLike<number>): CTensor;
export function physicalLoads(c: Contraption, opts: { driveLevel: number; knobs?: ArrayLike<number> }, gridPoints?: number): PartLoad[];
export function dynamicChecks(c: Contraption, loads: readonly PartLoad[], parasitic: readonly ParasiticMode[]): LimitCheck[];
// reduced/
export function fitReduced(full: NetworkSpec): { net: NetworkSpec; error: number; errorDiagonal: number; errorOffDiagonal: number; iterations: number };
export const reducedNetwork: ReducedBuilder;
```

`src/machine/index.ts` (whole file):

```ts
import type { MachineApi } from "../contracts";
import { createMachineApi } from "./mapping/runtime/api";
import { reducedNetwork } from "./mapping/reduced";
export const machine: MachineApi = createMachineApi({ reducedNetwork });
```

---

## 4. Algorithms and formulas

Symbols: `ts` = `timeScale`, `m` = `mass`, `mpv` = `metresPerVolt`. Machine time `t_m = ts * t`. Machine angular frequency for model frequency `f` is `omega = 2 pi f / ts`. Rod section: `A = pi d^2/4`, `I = pi d^4/64`.

### 4.1 From `RequiredDynamics` to the network (`fullNetwork`)

The contract equation for population `p` is
`v'' + (2/tau) v' + v/tau^2 = (1/tau) [ sum rate * Delay{v_source} + sum gain * u ]`.

- Unit `p`: `a1 = 2/tau_p`, `a0 = 1/tau_p^2 - sum over self links without a knob of rate0/tau_p`. Self-inhibition (`rate0 < 0`) is added stiffness.
- Every other link (and a self link that has a knob) becomes a `NetLink`: `coef = rate0/tau_target`, `delay = link.delay` (0 if `delayModel === "none"`), `class = link.kind === "extrinsic" ? "extrinsic" : "intrinsic"`, `knobs = link.knob === undefined ? [] : [{ knob: link.knob, weight: 1 }]`.
- Drive: `beta = gain/tau_target`. Read-out: copied.

`directTransfer`: per frequency `s = 2 pi i f`, `Z[i][i] = s^2 + a1 s + a0`, `Z[t][src] -= coef * factor * D(s)`, `D = 1`, `1/(1 + s d)` or `exp(-s d)` for `none`, `lag`, `pure`; right-hand side `beta` in row `unit`, column `region`; solve; apply the read-out weights. This is the equation the idealised machine must equal, and the fit target of the reduced variant.

### 4.2 Physical values (derivation of the mapping)

Substitute `x = mpv * v` and `t_m = ts * t` in the network equation and multiply by `m`:

```
m x'' + c_i x' + kTot_i x = sum_l kc_l * Lag_l{ x_source } + F_i
kTot_i = m a0_i / ts^2          [N/m]
c_i    = m a1_i / ts            [N s/m]
kc_l   = m coef_l factor_l / ts^2   [N/m]   force on the target per metre of source displacement
lag    = delay_l * ts           [s]
F_i    = (m beta mpv / ts^2) u  [N]    ->  DriverSpec.forcePerUnit = m beta mpv / ts^2
sensor = x / mpv                       ->  SensorSpec coef = weight / mpv
```

At the design point `factor = exp(sum weight * priorMean)`; call the result `kc0_l`.

**A link as follower plus stick.** The follower stage moves by `y = g * Lag{x_source}`. A stick of stiffness `kLink` joins stage and target. Force on the target: `kLink (y - x_target)`. So the target gains stiffness `kLink` on its diagonal, and the coupling is `kLink * g * Lag`. Matching `kc_l` gives

```
kLink_l * g_l = kc_l      ->   g_l = gain0_l * exp( sum_j weight_j (knob_j - priorMean_j) ),   gain0_l = sign(kc0_l) * G
kLink_l = |kc0_l| / G
```

A negative link (inhibition) is a negative follower gain. The stick stiffness is always positive.

**Suspension.** The population's own stiffness must total `kTot_i`. The link sticks that end on it already give `kIn_i = sum kLink_l`. The suspension gives the rest: `kSusp_i = kTot_i - kIn_i`.

**Why the gain must exceed 1.** Write `gamma_l = |kc0_l| / kTot_target`. Then `kSusp_i / kTot_i = 1 - sum_in gamma_l / G`. For the canonical microcircuit at SPM priors `sum_in gamma` is 0.74 (ss), 0.32 (sp), 1.19 (ii) and 1.45 (dp of the hub): the intrinsic couplings are as strong as the restoring terms. At `G = 1` six of sixteen suspensions are negative (the spike's finding); they are positive when `G > 1.45`.

**How the gain is chosen.** `G` is not a free field of `DesignParams`; it follows from the nominal stick of each class `c` in {intrinsic, extrinsic} (decision D-M4):

```
d_c    = stick.diameter * stickDiameterScale[c]
kNom_c = 3 E I(d_c) / stick.length^3                 (stick clamped in the stage, force-only joint at the tip)
G_c    = max over links of class c of |kc0_l| / kNom_c
d_l    = d_c * ( |kc0_l| / max |kc0| )^(1/4)         (so that 3 E I(d_l) / L^3 = kLink_l)
```

Links with `kc0 = 0` get no parts. The default sticks give `G_int = 3.54`, `G_ext = 3.41` and suspension shares 0.59 to 0.94 **[measured]**. A share of at least 0.5 keeps the suspension rods of reasonable size and keeps stick tolerance from dominating the remainder; a larger gain only costs stage stroke and power (both proportional to `G`).

**Suspension rods.** Eight equal rods (`RODS = 8`, decision D-M6), clamped at the frame and at the mass, each `12 E I / L^3`:
`d_s = stick.diameter * stickDiameterScale.suspension`, `L_i = (96 E I(d_s) / kSuspBuilt_i)^(1/3)`,
`kSuspBuilt_i = max(kSusp_i, BUILD_FLOOR_SHARE * |kTot_i|)`. The floor only keeps the geometry finite when the design is infeasible (check `negative-stiffness` then fails).

**Isolation** `iota` (decision of the owner, spike semantics). Each link is two parallel sticks of total stiffness `kLink`:
- powered stick, stiffness `iota * kLink`, diameter `d_l * iota^(1/4)`, from the follower stage (absent at `iota = 0`);
- passive stick, stiffness `(1 - iota) * kLink`, diameter `d_l * (1 - iota)^(1/4)`, from a lever output node whose X displacement is tied to the source mass by `TieSpec` with `coef = gain0_l` (absent at `iota = 1`).
The tie adds `(1 - iota) kLink gain0^2` to the source and the symmetric coupling `-(1 - iota) kLink gain0`. This equals the spike's blend exactly. Knobs act on the powered part only. Measured with `G = 3`: error against the powered machine 0.072 / 0.279 / 0.708 / 1.005 at isolation 0.99 / 0.9 / 0.5 / 0 (M4 needs > 0.20 at 0.9 and > 0.80 at 0).

**Follower lags** (machine seconds): `t1 = delay_l * ts` (0 for `none`), `tb = 1/(2 pi followerBandwidthHz)` (0 if infinite or idealised).
`lags = tb == 0 ? (t1 > 0 ? [t1] : []) : (t1 > tb ? [t1 - tb, tb] : [tb])`.

**Trim (frame mode only).** The stick masses that ride on the population and the material damping are known, so the lumped parts are made smaller by that amount:

```
lumpedMass_i = m - 8 (13/35) rho A(d_s) L_i - sum_in (33/140) rho (A(powered) + A(passive)) stick.length
damper_i     = cNeed_i - (eta / (2 pi dampingRefHz)) (kSuspBuilt_i + kIn_i)
dampingRefHz = sqrt(4 * 45) / ts          (geometric centre of the band, machine Hz)
```

13/35 and 33/140 are the consistent-mass fractions of a fixed-guided rod and of a clamped rod with a free-rotation tip (integrals of the squared static shape). Floors: `lumpedMass >= 0.2 m` (else check `mass-trim` fails), `damper >= 0`.

**`sanitiseParams`.** Clamp to: `isolation` in [0, 1]; `timeScale`, `mass`, `metresPerVolt`, `stick.diameter`, `stick.length`, each scale > 0 (replace a non-positive or non-finite value by the default); `followerBandwidthHz` > 0 or Infinity; unknown `stick.material` -> `"steel"`; tolerances >= 0. Each replacement adds a failing check `params` (or `material`).

**Idealised mode** uses the same `sizeMachine` (so the parts and the gain are the same) with `mode = "lumped"`: no trim, no tolerance, `tb = 0`, and `kSusp` is used as is, also when negative.

### 4.3 Realism: what is added and what it costs

| Effect | Size | Treatment |
|---|---|---|
| Stick mass riding on the population | up to 0.14 g of 20 g | removed by mass trim |
| Inertial coupling through a link stick: the moving stage accelerates the stick, part lands on the target. Link force is multiplied by `1 + omega^2 (39/280) m_stick / kLink` | up to 3.7 % for the softest stick at the top of the band, far less for the strong links | not compensated; this is the stick-resonance effect. Kept small by short, light sticks |
| Higher terms (stick resonances) | 2.3e-7 at default **[measured]** | kept modes when a resonance is below `KEEP_RATIO * 45/ts` |
| Follower extra bandwidth | first order in `f / followerBandwidthHz` | lag shortened (D-M8) |
| Material damping (steel, loss 2e-4) | < 1e-4 **[estimated]** | damper trim |
| Gravity | first-order terms cancel in the balanced spiders. Second order: -0.30 % of the suspension stiffness of the slowest unit at buckling margin 5.6 (-1.1 % at margin 3); transfer error 0.00333 -> 0.00334 **[measured]** | geometric stiffness assembled on 4 sub-elements (matches the exact beam-column functions within 3e-4 **[measured]**); not compensated; buckling check |
| Guide flexibility, mass rotary inertia | zero coupling to X by symmetry; guide modes from 820 Hz | Guyan condensation; check `guide-resonance` |

Transfer error against the lag reference, default design **[measured]**:

| Case | Error |
|---|---|
| Sticks with mass, ideal followers | 0.0018 |
| plus follower bandwidth 2 kHz (the default realistic design) | **0.0033** |
| follower bandwidth 5 kHz / 1 kHz / 500 Hz / 200 Hz | 0.0024 / 0.0047 / 0.0071 / 0.0114 |
| stick length 35 / 50 / 60 / 80 / 120 mm (default diameters, gain follows) | 0.0026 / 0.0060 / 0.0108 / 0.031 / 0.163 |
| time scale 1 / 1.5 | 0.0102 / 0.0052 |
| CFRP / aluminium / titanium sticks | 0.0020 / 0.0026 / 0.0029 |

So M3 (1 %) holds with a factor 3 in hand. The prototype is one-dimensional per stick; material damping and guide flexibility are not in it and are expected below 1e-4 **[estimated]**. The 6 x 6 guide stiffness and the second-order gravity term were checked separately (D-M6 and the table above). If M3 failed, the order of remedies is: higher follower bandwidth; shorter or lighter (CFRP) link sticks; an acceleration feed-forward term in the follower (`y_cmd = (1 + a s^2) y`, `a = (39/280) m_stick / kLink`), which is not in the default design.

### 4.4 Beam element (`frame/beam.ts`)

Local dof order per end: `u, v, w, rx, ry, rz`; element vector `[end a (6), end b (6)]`. `G = E / (2 (1 + nu))`, `J = pi d^4/32`.

- Axial `(u_a, u_b)`: `K = EA/L [[1,-1],[-1,1]]`, `M = rho A L/6 [[2,1],[1,2]]`. Torsion `(rx_a, rx_b)`: the same with `GJ/L` and `rho J L/6`.
- Bending in the local x-y plane, dofs `(v_a, rz_a, v_b, rz_b)`:

```
K = EI/L^3 [[ 12,  6L, -12,  6L], [ 6L, 4L^2, -6L, 2L^2], [-12, -6L,  12, -6L], [ 6L, 2L^2, -6L, 4L^2]]
M = rho A L/420 [[156, 22L, 54, -13L], [22L, 4L^2, 13L, -3L^2], [54, 13L, 156, -22L], [-13L, -3L^2, -22L, 4L^2]]
Kg = N/(30 L) [[36, 3L, -36, 3L], [3L, 4L^2, -3L, -L^2], [-36, -3L, 36, -3L], [3L, -L^2, -3L, 4L^2]]     (N = axial tension)
```

- Bending in the local x-z plane, dofs `(w_a, ry_a, w_b, ry_b)`: the same three matrices with the sign of every entry that has an odd power of `L` reversed.
- Rotation: local x = unit vector a -> b. `ref` = global Z, or global X if `|x . Z| > 0.99`. Local y = normalise(`ref` cross x), local z = x cross y. `R` has the local axes as rows; `T = diag(R, R, R, R)`; `K_global = T^T K_local T`.
- Material damping: `C_beam = (lossFactor / (2 pi dampingRefHz)) K_beam` (elastic part only, not `Kg`).
- Consistent gravity load of a sub-element of length `h`, local load per length `q = rho A R g`: forces `q h/2` at each end, moments `+- q_perp h^2/12`.
- Rigid end offset `o` (global): the beam end moves by `u_end = u_node + theta_node x o`, rotations equal. Per end `To = [[I, -skew(o)], [0, I]]` (6 x 6, `skew(o) v = o x v`); boundary matrices and loads of the superelement are transformed by `To^T ( . ) To` after rotation to global. Length and direction use the offset end positions.

Checked in the prototype: the exact dynamic stiffness equals `K - omega^2 M` to 2.5e-5 at low frequency and tends to `K` at zero.

### 4.5 Stick superelement (`frame/superelement.ts`)

Per beam, in local axes: a chain of `nEl` equal sub-elements. Boundary dofs `b` = the end dofs that are not released; interior dofs `i` = interior nodes (6 each) plus released end dofs.

```
Psi  = -Kii^-1 Kib                                   (static shapes)
Kred = Kbb + Kbi Psi
Mred = Mbb + Mbi Psi + Psi^T Mib + Psi^T Mii Psi
fred = fb + Psi^T fi                                 (gravity loads)
Kii phi_j = w_j^2 Mii phi_j, phi_j^T Mii phi_j = 1   (internal modes; skipped when rho = 0)
kept mode j adds a coordinate eta_j:  K = w_j^2,  M = 1,  coupling mass column  (Mbi + Psi^T Mii) phi_j,  no stiffness coupling
```

When gravity is on, every sub-element matrix is `K_elastic + Kg(staticAxial)`, in all blocks (`Kbb`, `Kbi`, `Kii`). Kept modes: those with `w_j / (2 pi) < keepModesBelowHz`, at most `maxModesPerBeam`, lowest first. `firstResonanceHz = w_1 / (2 pi)`. Display rows: the translation rows of `Psi` (and of `phi_j` for kept modes) at the interior nodes, rotated to global.
With no kept mode and no release this equals the single-element matrices of 4.4 (use that as a unit test).
Accuracy against the exact beam, fixed-guided rod with tip mass **[measured]**: Guyan 6.0e-4 at 0.2 of the first internal frequency; with one kept mode (4 sub-elements) 3.3e-5 at 0.2 and 6.8e-4 at 0.8.

### 4.6 Assembly and reduction (`frame/assemble.ts`)

1. Full dofs: 6 per node. Classes: *fixed* (`FrameNode.fixed`), *prescribed* (a follower's `stage`), *tied* (a `TieSpec.slave`), *free*.
2. If gravity is set: first pass with one element per beam (no modes): assemble `K` and the gravity load (lumped masses `m g`, beams consistent), apply ties, solve the free set by `cholSolve` with prescribed dofs at zero -> `staticU`; beam end forces `f = Kred u - fred`; `staticAxial = (-Fx_a + Fx_b)/2`.
3. Build each superelement (with `Kg(staticAxial)`), rotate, scatter `K`, `M`, `C`. Add masses (translational on dofs 0..2, `inertia` on 3..5), springs and dampers (`k [[1,-1],[-1,1]]` on the two dofs, or `k` on one), kept-mode coordinates.
4. Ties: build `Tt` so that `u_slave = sum coef u_master`; `K <- Tt^T K Tt`, and the same for `M`, `C`. A master must be free or prescribed.
5. Partition the free dofs into *kept* (`model.keep`, or all free dofs for `"all"`) and *condensed*. Kept-mode coordinates are always kept, unless their coupling to the kept dofs and to the prescribed dofs is negligible after step 6 (column norm of the coupling mass below `1e-9` of `sqrt(M_kept_diag_max)`); then they are dropped.
6. Guyan condensation with masters = kept dofs, kept-mode coordinates and prescribed dofs: `Tg = [I; -Kcc^-1 Kcm]`; `K <- Tg^T K Tg`, also `M`, `C`.
7. Split the master set: rows and columns of kept dofs and modes give `system.K, M, C`; the columns of prescribed dof `k` in the kept rows give `kq_k, cq_k, mq_k`.
8. `sources`: one row per distinct follower `source` dof, through `Tt` and `Tg` (a source that is a kept dof is a unit row). `drivers`: `forcePerUnit` at the dof, through the transposed transforms. `sensors`: the same way as sources.
9. `Uq`, `Uy`: products of the transforms, padded with zero rows for fixed dofs.

`MechanicsError` codes: `"stage-conflict"` (a `stage` dof is also fixed, kept, tied or a second stage); `"tie-conflict"` (a tie master is a slave, or a slave is fixed); `"keep-conflict"` (a `keep` dof is not free); `"mechanism"` (`Kcc` or the gravity system is not positive definite; catch the adapter's `"not-positive-definite"` and rethrow); `"damping-reference"` (`dampingRefHz` missing while a loss factor is positive); `"zero-length"` (a beam shorter than 1e-9 m); `"bad-index"` (a node index out of range).

`parasiticModes`: (a) for each beam with `rho > 0`, the lowest internal mode, shape on its display points; (b) the modes of `(Kcc, Mcc)` (condensed dofs with the kept dofs held), expanded to node translations; only when `Mcc` is positive definite. `kind` is `"beam"` for (a) and `"guide"` for (b). Computed on demand, not in `assemble`. The guide modes come from the Guyan model, so they are estimates when a rod resonance lies below them (146 Hz against 820 Hz at default); the rod resonances themselves are list (a).

### 4.7 Frequency response (`solve/response.ts`)

With `d_k(omega) = kq_k + i omega cq_k - omega^2 mq_k`, `h_k(omega) = product over lags of 1/(1 + i omega tau)`, `Z = K + i omega C - omega^2 M`, sources `E` (rows), sensors `S` (rows), drivers `B` (columns):

```
Z q + sum_k d_k g_k h_k (e_src(k) . q) = B u
```

`frf` builds this non-symmetric matrix and solves it (reference). `prepareResponse` does, per frequency, one `csolveInPlace` of `Z` with right-hand sides `[B | d_1 .. d_K]` and stores
`Sd = S Z^-1 B`, `Sy = S Z^-1 D`, `Wd = E Z^-1 B`, `Wy = E Z^-1 D` and `h_k`.
`evaluate(gains)` per frequency, with `nw` = number of sources:

```
A = I(nw);   for each follower k:  A[:, src(k)] += g_k h_k Wy[:, k]
solve A w = Wd                                   (nw x nw, nDrivers right-hand sides)
out = Sd - sum_k Sy[:, k] g_k h_k w[src(k), :]
```

Checked against the direct solve: 2e-16 **[measured]**. `responseRows` and `harmonicState` use the direct form (they are not in the hot loop): solve for `q`, then `y_k = g_k h_k (e_src(k) . q)`.

### 4.8 State space, poles, time stepping (`solve/statespace.ts`, `solve/timestep.ts`)

- Followers with no lag are folded in: `K' = K + sum g_k kq_k e^T`, the same for `C'` and `M'` (non-symmetric).
- Followers with lags are grouped by the key `(source, lags)`. Each group is one chain of filter states with unit gain: `z_1' = (e . q - z_1)/tau_1`, `z_j' = (z_(j-1) - z_j)/tau_j`. Stage displacement `y_k = g_k z_last`. (Followers that read the same source with the same lags share states; this cuts the default machine from 72 to 48 filter states.)
- State `x = [q; q'; z]`. `y_k' = g_k (row of z_last in A) x` and `y_k'' = g_k (row of z_last) x'`; that row has no entry on `q'`, so `q''` is never needed on the right.
- `q'' = M'^-1 [ -K' q - C' q' - sum_k (kq_k y_k + cq_k y_k' + mq_k y_k'') + B u ]` by `luSolve`.
- `Y`: `y_k = g_k z_last`, or `g_k e . q` for a folded follower.

Checked against the frequency response: 1e-13 **[measured]**.

`discretise`, first-order hold: with `p` inputs build the `(nStates + 2p)` square matrix
`[[A dt, B dt, 0], [0, 0, I], [0, 0, 0]]`, take `E = expm(...)`, `F = E11`, `G1 = E12`, `G2 = E13`, then `B0 = G1 - G2`, `B1 = G2`. Zero-order hold: `F = E11`, `B0 = G1`, `B1 = 0`.
`simulate`: `x[k+1] = F x[k] + B0 u[k] + B1 u[k+1]`, with `u[steps] = u[steps-1]`.
Checked: a sampled sinusoid differs from `H(f)` by `(omega dt)^2/12` exactly as theory says (9.504e-4 against 9.508e-4) **[measured]**.

The exponential is exact for stiff systems, so the 80 microsecond bandwidth lag does not limit `dt`.

### 4.9 Performance

| Step | Work at default (16 units, 36 followers) | Cost **[estimated]** |
|---|---|---|
| `compile` | sizing, layout, 164 superelements of about 20 dofs, one 96-dof Cholesky for gravity, one 80-dof Guyan, one 80-dof symmetric eigenproblem for the guide modes, load integral on 65 frequencies | 30 to 80 ms |
| `prepareResponse` on 42 bins | 42 complex LU of 16 x 16 with 40 right-hand sides | 2 ms |
| `evaluate` per knob set | 42 complex solves of 16 x 16 | under 1 ms |
| CSD assembly | 42 x M x M x 4 | under 1 ms |
| `simulate` set-up | `expm` of 88 x 88 (cached per knob set and `dt`) | 30 ms |
| `simulate` per step | 80 x 80 matrix-vector product | 6400 multiply-adds |

A design-slider move is `compile` + `prepareResponse` + `evaluate`: well under the 300 ms of V2. A knob move is `evaluate` only. The plant caches `PreparedResponse` per frequency list (key = the frequencies joined as text; at most 4 entries).
Time stepping uses the same `LinearSystem` as the plant, so the two agree to the hold error of 1.3 item 4.

### 4.10 Layout (`design/layout.ts`)

Global axes: X = motion axis (horizontal), Y horizontal, Z up. Gravity `(0, 0, -G0)`.

- Mass body: steel cylinder, axis along X, `r = (m / (2 pi 7850))^(1/3)`, length `2 r` (7.4 mm and 14.8 mm for 20 g). Inertia `(m r^2/2, m (3 r^2 + 4 r^2)/12, same)`.
- Cell: `cellHalf = max(max_i L_i, stick.length) + r + 0.02`. Module: `sizeX = layers * PITCH_X` (`PITCH_X = 0.10`), `sizeY = sizeZ = 2 cellHalf + 0.02`. Axis height `H = cellHalf + 0.01`.
- Hub: the region with the most distinct regions joined to it by extrinsic links (either direction); ties go to the lowest index. For H1 this is node 4. Hub module centre at `(0, 0)`. The other regions, in rising index, at `(R cos phi_j, R sin phi_j)`, `phi_j = pi/2 + 2 pi j/(N - 1)`, `R = 1.1 * max(D, D / (2 sin(pi / max(N - 1, 2))))`, `D = sqrt(sizeX^2 + sizeY^2)`.
- Unit `i` is layer `k` of its region (order of appearance in `net.units`, which is ss, sp, ii, dp for the full machine). Mass node at `(Cx + (k - (layers - 1)/2) PITCH_X, Cy, H)`.
- Suspension rods, index `j = 0..7`: plane `sx = +1` (front face) for `j < 4`, `-1` (back face) for `j >= 4`; within a plane the pairs (direction, tangent) are `(+Y, +Z)`, `(-Y, -Z)`, `(+Z, -Y)`, `(-Z, +Y)`. Attachment offset from the mass node `o_j = (sx r, 0, 0) + r * tangent`. Anchor node at mass position `+ o_j + L_i * direction`. The rods with direction `-Z` (j = 3 and 7) are the ones in compression.
- Damper mount `+ (0.030, 0, 0)`. Sensor mount `+ (-0.020, 0.015, 0)`. Driver mount (drive units only) `+ (-0.040, 0, 0)`.
- Incoming link sticks of a unit, in link order, take angle slots in the Y-Z plane: slots `45 + 90 j` (4), then `22.5 + 45 j` (8), then `11.25 + 22.5 j` (16), then `5.625 + 11.25 j` (degrees). Stage node at the mass position `+ stick.length (0, cos, sin)`; stage mount `+ (-0.020, 0, 0)` from the stage node; lever node (isolation < 1) at the angle of the slot plus 5 degrees.
- Frame corners: the 8 corners of the box `sizeX x sizeY x sizeZ` centred at `(Cx, Cy, H)`.
- Node order: mass nodes; per unit 8 anchors, damper mount, sensor mount; driver mounts; per link stage node, stage mount, lever node (those that exist); frame corners; then, for every stick part in part order, three display nodes at 1/4, 1/2, 3/4 between its ends. `structuralCount` = number of nodes before the display nodes.

### 4.11 Frame model, parts and build sheet

**`buildFrame`**, `mode = "frame"` (realistic):
- every structural node is a `FrameNode`. Mass nodes: all six dofs free. Stage nodes: all fixed except dof 0. Lever nodes: all fixed except dof 0, which is tied. All other nodes fully fixed.
- suspension rods: beams anchor -> mass, built diameter, no release, `offsetB = o_j`, `nEl = 4`.
- powered link stick: beam stage -> mass, `releaseB = [true, false, false, true, true, true]` (slide and all rotations free at the mass). Passive stick: beam lever -> mass, same release.
- beams are created in stick-part order, so the kernel's display points are the layout's display nodes.
- `MassSpec` with the built lumped mass and the inertia of 4.10. `DamperSpec` on dof 0 to ground with the built damper.
- `FollowerSpec` per link with `iota > 0`: `stage` = stage node dof 0, `source` = source mass dof 0, `gain = gain0`, `lags`.
- `DriverSpec` per drive, `SensorSpec` per region (terms `weight / mpv` on the mass dof 0 of each read-out unit).
- `keep` = dof 0 of every mass node. `gravity` when `params.gravity`. `dampingRefHz`. `keepModesBelowHz = KEEP_RATIO * 45 / ts`.

`mode = "lumped"` (idealised): mass nodes fixed except dof 0; no beam; `SpringSpec` to ground `kSusp` per unit; `SpringSpec` stage -> mass `iota kLink` and lever -> mass `(1 - iota) kLink`; `MassSpec` with `m`, no inertia; damper `cNeed`; no gravity; `keep = "all"`.

**Parts** (`buildParts`), in this order. `props` are SI machine units.

| kind | id | nodes | props |
|---|---|---|---|
| mass | `mass:<unit id>` | [mass] | `mass`, `lumpedMass`, `radius`, `length`, `stiffnessTotal`, `naturalFreqHz`, `dampingRatio` |
| stick | `susp:<unit id>:<0..7>` | [anchor, mass] | `diameter`, `length`, `stiffness`, `mass`, `firstResonanceHz`, `class` (0), `interiorStart`, `interiorCount` |
| damper | `damper:<unit id>` | [mass, mount] | `damping`, `conductorMassFraction` |
| sensor | `sensor:<unit id>` | [mass, mount] | `scale` |
| driver | `driver:<region name>` | [mass, mount] | `forcePerUnit` |
| stick | `stick:L<link>` | [stage, mass] | as above, `class` 1 intrinsic or 2 extrinsic, plus `angle` |
| follower | `follower:L<link>` | [stage, stage mount, source mass] | `gain`, `lag`, `extraLag`, `bandwidthHz`, `coupling` (kc0) |
| stick | `pstick:L<link>` | [lever, mass] | as `stick:L` |
| lever | `lever:L<link>` | [source mass, lever] | `ratio` |
| frame | `frame:<region name>` | 8 corners | `sizeX`, `sizeY`, `sizeZ` |

`<link>` is the index into `net.links`. `Part.population`, `Part.region` and `Part.link` (index into `dynamics.links`, when there is one) are set where they apply. `Part.material` on sticks. `firstResonanceHz` is the closed form `(lambda^2 / (2 pi L^2)) sqrt(E I / (rho A))`, `lambda = 4.7300` (suspension) or `3.9266` (link stick). Sensors exist for every unit that is a source of a link or in the read-out.

**Build sheet.** One row per group of identical parts (the eight rods of a population are one row with `quantity = 8`), `partId` = first id of the group, `description` = the function in words, for example "Suspension rod of r4.dp: guides the mass along X and supplies 7.2 N/m", "Follower stage L12 (piezo, position controlled): copies r4.sp times -3.41 with a 16 ms lag", "Eddy-current damper of r1.ss: aluminium vane in a 0.8 T gap, 10 N s/m". `props` repeat the numeric props plus `material` and `function`. `totals` count physical items (sticks include passive sticks).
Default H1 machine: 16 masses, 164 sticks (128 + 36), 16 dampers, 36 followers, 16 sensors, 4 drivers.
The display nodes of a suspension rod lie between the anchor and the attachment point `mass + o_j`, not the mass centre.

**Tolerance** (`applyTolerance`, frame mode only). `normalStream(tolerance.seed)` gives standard normal draws `z`. Draw in this fixed order, always the same count: per unit: mass, damper, rod 0..7; then per link: powered stick, passive stick. Built value = design value `* (1 + pct/100 * z)`. Design lengths, gains and lags are not changed.

### 4.12 Limit checks

Constants (`constants.ts`): `G0 = 9.80665`, `BAND_TOP_HZ = 45`, `RES_RATIO = 5`, `KEEP_RATIO = 6`, `MIN_SUSP_SHARE = 0.10`, `BUILD_FLOOR_SHARE = 0.02`, `SLENDERNESS_MIN = 10`, `BUCKLING_MARGIN_MIN = 3`, `TRAVEL_STIFFENING_MAX = 0.002`, `FOLLOWER_STROKE_MAX = 1e-4`, `DAMPER = { sigma: 3.5e7, B: 0.8, geometry: 0.3, rho: 2700, maxFraction: 0.35 }`, `PHYSICAL_BAND_HZ = [1, 128]`, `PHYSICAL_GRID = 257`, `CHECK_GRID = 65`, `MASS_DENSITY = 7850`, `PITCH_X = 0.10`, `RODS = 8`.

| id | per | value | passes when | source |
|---|---|---|---|---|
| `params`, `material` | field | given value | never (present only after a replacement) | static |
| `negative-stiffness` | unit | `kSusp/kTot` | `>= 0.10` | static |
| `mass-trim` | unit | `lumpedMass/m` | `>= 0.2` | static |
| `slenderness` | stick | `L/d` | `>= 10` (beam theory) | static |
| `stick-resonance` | stick | `firstResonanceHz` | `>= 5 * 45/ts` | static |
| `damper` | damper | vane mass fraction `(c/m) rho / (geometry sigma B^2)` | `<= 0.35` | static |
| `delay-model` | machine | largest delay | fails for `"pure"` | static |
| `stability` | machine | largest real part of a pole [1/s] | `< 0` | dynamic |
| `travel` | mass | 3 sigma displacement [m] | `<= sqrt(0.002/0.96) * d_s` | dynamic |
| `follower-stroke` | follower | 3 sigma stage displacement [m] | `<= 1e-4` | dynamic |
| `stress` | stick | peak stress [Pa] | `<=` material `yield` | dynamic |
| `buckling` | stick in compression | `eulerLoad / compression` | `>= 3` | dynamic |
| `guide-resonance` | machine | lowest guide mode of `parasiticModes` [Hz] | `>= 5 * 45/ts` (frame mode only) | dynamic |
| `assembly` | machine | 0 | fails if the kernel threw | dynamic |
| `reduced-fit-error`, `reduced-fit-error-offdiag` | machine | the error | always (report only) | reduced |
| `reduced-variant` | machine | 0 | fails if no reduced builder was supplied | compile |

`travel`: clamped rods stretch when deflected. For a fixed-guided round rod the relative stiffening is `0.96 (delta/d)^2` (shortening `0.6 delta^2/L`, axial energy, `A/I = 16/d^2`). The limit keeps it at 0.2 %.
`damper`: an eddy-current damper gives `c = geometry * sigma * B^2 * volume`; the fraction is the vane mass over the moving mass.
Dynamic checks use `physicalLoads(c, { driveLevel: 1 }, CHECK_GRID)` at prior knobs.

Default design, H1, prior table **[measured unless marked]**:

| Quantity | Value | Limit |
|---|---|---|
| suspension share | 0.59 to 0.94 | >= 0.10 |
| link sticks | 0.209 to 0.800 mm x 40 mm, 0.87 to 188 N/m, 11 to 158 mg | |
| link stick first resonance | 404 to 1548 Hz | >= 112.5 Hz |
| suspension rods | 0.28 mm x 15.7 to 92.9 mm, eight per population | L/d >= 10 |
| suspension rod first resonance | from 146 Hz | >= 112.5 Hz |
| buckling margin, lower rods of dp (each carries m g / 4) | 5.6 | >= 3 |
| lowest guide mode (default slow unit, rod mass not included) | 820 Hz | >= 112.5 Hz |
| dampers | 10, 1.25, 0.714 N s/m; vane fraction 0.20, 0.025, 0.014 | <= 0.35 |
| RMS motion (drive level 1): ss 2.09, sp 0.41, ii 1.11, dp 0.74 model volts | 3 sigma of ss = 6.3 micrometres | <= 12.8 micrometres |
| follower stroke, 3 sigma | 22 micrometres **[estimated from the line above times G]** | <= 100 micrometres |
| largest pole real part (lag model) | -31.6 1/s model = -15.8 1/s machine | < 0 |
| stress | below 10 MPa **[estimated]** | 1000 MPa |

### 4.13 Runtime functions

**`compileMachine`**: `sanitiseParams` -> network (`fullNetwork`, or the reduced builder when `variant === "reduced"`; without a builder use the full network and add `reduced-variant`) -> `sizeMachine` -> `applyTolerance` (frame mode) -> `layoutMachine` -> `buildParts` -> `buildFrame` -> `assemble` -> `nodeRows` -> `buildSheet` -> static checks -> `physicalLoads` on `CHECK_GRID` -> `parasiticModes(asm)` (frame mode; stored in `scratch` under `"parasitic"` and reused by `machineModes`) -> dynamic checks. `Contraption.params` is the sanitised copy. The whole body after `sanitiseParams` is inside `try/catch`; on an error return a `Contraption` with the parts built so far, `internal.asm` replaced by a dummy system (`n = 1`, `M = K = 1`, `C = 0`, no follower, one zero driver column and one zero sensor row per region, so every transfer is zero with the right shape), and a failing `assembly` check that carries the message. Static checks already computed are kept. `compile` never throws.

`nodeRows`: frame mode = `pointRows(asm)` (node order equals the layout order by construction). Lumped mode = `pointRows(asm)` for the structural nodes, then for each display node `(1 - xi) row(endA) + xi row(endB)` with `xi` = 1/4, 1/2, 3/4.

**`makePlant`**: `name = "machine (<variant>, <idealised|realistic>)"`, `knobs = c.knobs`, `outputs = leadfield.length`. Follower gains for knobs `k`: `g_f = gain0_l * exp(sum_j weight_j (k_j - priorMean_j))`.
`transfer(freqs)`: `H = prepared(freqs / ts).evaluate(gains)` is `[F, regions, regions]` in model units (drivers carry `mpv`, sensors `1/mpv`); `T[f][mode][u] = sum_r leadfield[mode][r] H[f][r][u]`.
`csd(freqs)`: `S[f][i][j] = sum_r T[f][i][r] Gu(f, r) conj(T[f][j][r]) + Gn(f) + (i == j ? Gs(f, i) : 0)`; resolves at once.

**`machineModes`**: (a) poles of the operating system with vectors; keep one of each conjugate pair (`im >= 0`); `freqHz = |lambda| / (2 pi)`, `zeta = -re / |lambda|`. Shape: `q` part of the eigenvector and `y = Y x` through `nodeRows`, scaled so the largest entry is 1 and real. `kind = "parasitic"` if more than half of `sum |q_i|^2` (after scaling a modal coordinate by the largest entry of its shape) is in modal coordinates, or if the pole is real and `|lambda| >= 0.5 / tb`; otherwise `"population"`. (b) the stored `parasiticModes(asm)` list (empty in lumped mode): `kind = "parasitic"`, `zeta = lossFactor / 2`, real shape. Sorted by `freqHz`. Frequencies are machine Hz.
At default the lag model has 26 oscillating pairs; the lowest are at 8.8 to 9.3 Hz model (damping 0.57) and 19 Hz (0.46) **[measured]**.

**`simulateMachine`**: gains from knobs; `ss = stateSpace(sys, gains)`; `disc = discretise(ss, opts.dt * ts)` (cached in `scratch` by knobs and `dt`); `simulate` with `inputs = drive`; `readout = sensors`; `nodeDisp` from `rows = nodeRows` when `recordNodes`. Returns `dt = opts.dt` (model seconds).

**`harmonicResponse`**: `harmonicState(sys, freqHz / ts, driveRegion, gains)` then `nodeRows` -> `[nodes, 3]` complex, metres per unit model drive.

**`physicalLoads`**: frequency grid `f_j` = `gridPoints` log-spaced model frequencies over `PHYSICAL_BAND_HZ`. For a set of rows, `Hrow = responseRows(sys, f / ts, rows, gains)`. Two-sided spectrum, so for any two read-outs `a`, `b`:
`E[a b] = 2 * integral over f of Re( sum_r Ha[f][r] conj(Hb[f][r]) ) Gu(f, r) driveLevel df`, by the trapezoid rule in `ln f`. A velocity is `i (2 pi f / ts)` times the displacement response.

| part | rmsDisplacement | rmsForce | peakStress | bucklingMargin | powerW |
|---|---|---|---|---|---|
| mass | x | `lumpedMass * rms(x'')` | 0 | Infinity | 0 |
| stick | relative transverse motion of its ends along X | shear along X at the mass end | static + 3 rms, largest end | `eulerLoad / (static compression + 3 rms axial)`, Infinity without compression | 0 |
| damper | x | `c * rms(x')` | 0 | Infinity | 0 |
| sensor | x | 0 | 0 | Infinity | 0 |
| driver | x of its mass | `forcePerUnit * rms(u)` | 0 | Infinity | `E[F x']` |
| follower | stage displacement | force of the stage on the stick along X | 0 | Infinity | `E[F_stage y']` |
| lever | source displacement | force in the passive stick along X | 0 | Infinity | 0 |

`stressMargin = allowable / peakStress` (Infinity when the stress is 0). `firstResonanceHz` from the part props (Infinity for lumped parts). Frame parts are not listed.
Frame mode: stick forces and stresses from `beamEndForceRows` (global for the shear along X, local for stress and axial) and `beamStaticEndForces`. Lumped mode: shear `= k * relative motion`; bending stress by closed form, `3 E d delta / L^2` for a suspension rod and `1.5 E d delta / L^2` for a link stick; no static part.

**`createMachineApi`** returns `{ materials: MATERIALS, defaultParams, compile: (d, p) => compileMachine(d, p, deps?.reducedNetwork), plant: makePlant, modes: machineModes, simulate: simulateMachine, harmonic: harmonicResponse, physical: (c, o) => physicalLoads(c, o) }`.

**Defaults** (`defaultParams`):

```ts
{ variant: "full", isolation: 1, timeScale: 2, metresPerVolt: 1e-6, mass: 0.02,
  stick: { diameter: 0.8e-3, length: 0.04, material: "steel" },
  stickDiameterScale: { suspension: 0.35, intrinsic: 1, extrinsic: 0.6 },
  followerBandwidthHz: 2000, gravity: true,
  tolerance: { diameterPct: 0, massPct: 0, damperPct: 0, seed: 1 },
  idealised: false }
```

**Materials** (`E` Pa, `rho` kg/m^3, `yield` Pa, `lossFactor`):

| name | E | rho | yield | lossFactor |
|---|---|---|---|---|
| steel (spring steel wire) | 200e9 | 7850 | 1000e6 | 2e-4 |
| aluminium (6061-T6) | 69e9 | 2700 | 240e6 | 5e-4 |
| titanium (Ti-6Al-4V) | 114e9 | 4430 | 830e6 | 5e-4 |
| brass | 100e9 | 8500 | 200e6 | 1e-3 |
| cfrp (pultruded carbon rod) | 130e9 | 1600 | 1000e6 | 3e-3 |
| acrylic | 3.2e9 | 1180 | 60e6 | 5e-2 |

### 4.14 Test fixture `cmcDynamics`

So that this category can test itself without the target category. Numbers are the spike's (`oracle/spike/spike.py`, functions `rates` and `links`): `tau = [2, 2, 16, 28] ms` for ss, sp, ii, dp; slope `dS = 1/6`; intrinsic rates `w * dS` with `w` in 1/s: ss<-ss -800 (self), ss<-ii -1600, ss<-sp -800, sp<-ss +800, sp<-sp -800 (self), ii<-ss +800, ii<-dp +400, ii<-ii -800 (self), dp<-dp -200 (self), dp<-ii -400; extrinsic per masked pair (target, source): forward sp->ss +200 and sp->dp +100, backward dp->sp -200 and dp->ii -100, each times `dS`, each with a knob (prior mean 0, variance 1/16, min -32, max 4); delays 1 ms intrinsic, 8 ms extrinsic, 0 for self; drive gain 512 into ss; read-out sp with weight 1; identity lead field; spectra `innovation = 1/f`, `noiseCommon = noiseSpecific = exp(-2)/f`. Default: 4 regions, H1 mask (forward 1->4, 2->4, 4->3; backward the reverse). Knob order: class A1 over forward pairs, A2 over forward pairs, A3 over backward pairs, A4 over backward pairs. No lateral reduction (the fixture does not need it).

### 4.15 Reduced variant (`reduced/`)

`fitReduced(full)`:
1. Target `Tf = directTransfer(full, priorMeans, 4..45 Hz)`, `[42, R, R]`.
2. Reduced network: one unit per region (`id = "<region>.x"`), `a1 = 2 zeta w0`, `a0 = w0^2`, `w0 = 2 pi f0`; drive `beta = w0^2 b`; read-out weight 1; one link per directed region pair `(t, s)` that has at least one extrinsic link in `full`, pairs sorted by `(t, s)`: `coef = w0_t^2 kappa`, `delay` = mean delay of the pair's extrinsic links, `class = "extrinsic"`.
3. Parameters `theta = [ln f0 (R), ln zeta (R), b (R), kappa (P)]`. Residual: real and imaginary parts of `directTransfer(reduced) - Tf`, all entries. Minimise with foundation's least-squares optimiser. Bounds by clipping inside the residual: `f0` in [1, 200] Hz, `zeta` in [0.02, 5].
4. Starts: `f0` = 20, 10, 40 Hz; `zeta = 0.5`; `b_r = Re(Tf[lowest bin][r][r])`; `kappa = 0`. Keep the best.
5. Knobs: the pair's link gets `knobs = [{ knob: j, weight: 1/n }]` for the `n` knobs of the full links of that pair, and its stored `coef` is divided by `exp(sum weight * priorMean)` so the fitted value holds at prior knobs.
6. `error = |Tred - Tf| / |Tf|`; `errorDiagonal` and `errorOffDiagonal` the same over the diagonal and the off-diagonal entries.

`reducedNetwork(dynamics, params)` returns the network and two passing checks `reduced-fit-error` and `reduced-fit-error-offdiag` whose `value` is the error and whose `message` states that the reduced machine is reported, not judged, and does not reproduce between-region coupling when the off-diagonal error is above 0.5.
The rest of `compile` is unchanged: the reduced machine has R masses, 8R suspension rods, R dampers, one follower per directed pair.
Expected at H1 defaults **[measured]**: 9 iterations from the 20 Hz start, `f0 = 34.5 Hz`, `zeta = 0.47`, error 0.116, diagonal 0.110, off-diagonal 0.97.

---

## 5. Work packages

Each implementer gets one package and reads: this plan, `docs/GRAND_PLAN.md`, `src/contracts/`, `oracle/spike/RESULTS.md`. Unit tests go beside the code. `npm run typecheck`, `npm run lint` and `npx vitest run <own paths>` must pass. No package edits a path it does not own.

### Unit `machine-mechanics`

#### `mech-solve` : system types and solvers

- **Owns:** `src/machine/mechanics/types.ts`, `src/machine/mechanics/errors.ts`, `src/machine/mechanics/num.ts`, `src/machine/mechanics/solve/`
- **After:** none. **Needs:** `foundation`.
- **Delivers:** `types.ts` verbatim from 3.1; `MechanicsError` (`constructor(code: string, message: string)`, field `code`); the adapter of 3.2; the functions of 3.3 by the algorithms of 4.7 and 4.8.
- **Done when:** unit tests pass for: `prepareResponse.evaluate` equals `frf` to 1e-10 on a random 6-coordinate system with 5 followers (two sharing a source, one with no lag, one with two lags, non-zero `cq` and `mq`), for three gain sets; `stateSpace` transfer `C (i w I - A)^-1 B` equals `frf` to 1e-9; first-order-hold response to a ramp input equals the analytic response of a single mass-spring-damper to 1e-9; a sampled sinusoid shows the `(omega dt)^2/12` gain deficit to within 5 %; `csolveInPlace` against a hand-checked 3 x 3; `symEigGen` on a 2-mass chain against the closed form; errors are thrown as `MechanicsError`.

#### `mech-frame` : frame model, reduction, recovery

- **Owns:** `src/machine/mechanics/frame/`, `src/machine/mechanics/index.ts`
- **After:** `mech-solve`. **Needs:** `foundation`.
- **Delivers:** the functions of 3.4 by 4.4 to 4.6; the barrel, which re-exports all of `types.ts`, `MechanicsError`, and the functions of 3.3 and 3.4 (not `num.ts`).
- **Done when:** unit tests pass for: local `K`, `M` symmetric, `K` has six zero eigenvalues (rigid body), `M` gives total mass `rho A L` for a unit translation; rotation invariance (a beam along Y gives the same tip stiffness as along X); superelement with `nEl = 4`, no mode, no release equals the single element to 1e-9; clamped rod with a free-rotation tip condenses to `3 E I / L^3` to 1e-9 and to tip mass `33/140 rho A L` to 1e-9, coupling mass `39/280 rho A L` to 1e-9; fixed-guided `12 E I / L^3` and `13/35 rho A L`; a beam with `offsetB` equals the same beam joined through six `TieSpec` rigid-arm ties to 1e-9; `exactBeamDynamicStiffness` tends to `K` at low frequency and equals `K - w^2 M` to 1e-4 at `beta L = 0.3`; every `MechanicsError` case of 4.6; and the package's own run of every acceptance test of 6.1.

### Unit `machine-mapping`

#### `map-design` : network, sizing, layout, parts

- **Owns:** `src/machine/mapping/types.ts`, `src/machine/mapping/constants.ts`, `src/machine/mapping/materials.ts`, `src/machine/mapping/defaults.ts`, `src/machine/mapping/design/`, `src/machine/mapping/testing/`
- **After:** none. **Needs:** `foundation`, `machine-mechanics`.
- **Delivers:** `types.ts` verbatim from 3.5; the functions of 3.6 that this package owns, by 4.1, 4.2, 4.10, 4.11, the static rows of 4.12 and 4.14. `normalStream(seed): () => number` from foundation's seeded generator (Box-Muller here if foundation gives only uniform draws).
- **Done when:** unit tests pass for: `directTransfer(fullNetwork(cmcDynamics()))` equals an independent in-test evaluation of the contract equation to 1e-12; sizing identities for every unit and link (`kLink * |gain0| == |kc0|`, `kIn + kSusp == kTot`, stick stiffness from built dimensions equals `kLink` to 1e-12, rod stiffness equals `kSusp/8`); default H1 values of the table in 4.12 to 1 % (`G` 3.54 and 3.41, shares 0.59 to 0.94, rods 15.7 to 92.9 mm, link sticks 0.209 to 0.800 mm); `G = 1` (thick sticks: diameter scaled by `3.54^(1/4)`) gives 6 failing `negative-stiffness` checks; isolation split sums to `kLink`; lags sum to `delay * ts`; tolerance is deterministic per seed, draws the same count for any isolation, and is the identity at zero percent; layout has no two nodes closer than 1 mm among structural nodes, hub is region 4 for H1, modules do not overlap for 2 to 8 regions; `assemble(buildFrame(...).model)` succeeds for lumped and frame mode, 2 to 8 regions, isolation 0, 0.5, 1; the lumped operating system equals the hand-built 16 x 16 matrices of 4.2; build-sheet totals 16 / 164 / 16 / 36 / 16 / 4; `sanitiseParams` cases.

#### `map-runtime` : compile and the play functions

- **Owns:** `src/machine/mapping/runtime/`
- **After:** `map-design`. **Needs:** `foundation`, `machine-mechanics`, `target`.
- **Delivers:** the runtime functions of 3.6 by 4.9, 4.12 (dynamic rows) and 4.13.
- **Done when:** unit tests (with `createMachineApi()` and `cmcDynamics`, no target import in `src/`) pass for: idealised transfer equals `directTransfer` to 1e-9 for `none` and `lag`, 2 to 8 regions, random knobs; realistic default error against `directTransfer` at most 0.006 (expected 0.0033); every check passes at default; idealised transfer does not change (1e-9) with `timeScale` in {1, 2, 5}, `metresPerVolt` in {1e-7, 1e-5}, `mass` in {0.01, 0.1}; `csd` is Hermitian and equals the formula of 1.3 item 5; `simulate` against `transfer` (section 6.2, MAP-08); `harmonic` read back through the sp mass nodes equals the transfer column to 1e-9; `physical` RMS of a mass equals the integral computed from `harmonic` values to 1e-6; `modes` lists a pole at 8.8 to 9.3 Hz model with damping 0.57 (within 2 %); `compile` with a builder that throws returns a failing `assembly` check; variant `"reduced"` without a builder gives the `reduced-variant` check. Then the package runs the acceptance tests of 6.2 that do not need the reduced variant, through a local `createMachineApi()`.

#### `map-reduced` : reduced variant and final wiring

- **Owns:** `src/machine/mapping/reduced/`, `src/machine/index.ts`
- **After:** `map-design`, `map-runtime`. **Needs:** `foundation`, `machine-mechanics`, `target`.
- **Delivers:** `fitReduced`, `reducedNetwork` by 4.15; `src/machine/index.ts` as in 3.6.
- **Done when:** unit tests pass for: fit of `cmcDynamics()` gives error 0.116 +- 0.01, `f0` 34.5 Hz +- 1, `zeta` 0.47 +- 0.03; the fit recovers a network that is itself reduced (synthetic target built from a known reduced network: parameters back to 1e-4); deterministic (two calls identical); works for 2 to 8 regions without throwing; the compiled reduced machine in idealised mode equals `directTransfer(reduced net)` to 1e-9; a knob change of +0.5 on both knobs of one pair multiplies that follower gain by `exp(0.5)`. All acceptance tests of section 6 pass through `src/machine/index.ts`.

---

## 6. Acceptance test specifications

Written first, locked. `relErr(a, b) = sqrt(sum |a - b|^2) / sqrt(sum |b|^2)` over all entries of two `CTensor`s. `FREQS` = `PAPER_FREQS_HZ`. Seeds are fixed in the test files.

### 6.1 `tests/acceptance/machine-mechanics/` (imports only `src/machine/mechanics/index.ts`, `src/contracts`, and foundation's seeded generator)

Test rod unless stated: steel `E = 200e9`, `rho = 7850`, `lossFactor = 0`, `d = 2 mm`, `L = 0.2 m`.

| id | criterion | builds | asserts |
|---|---|---|---|
| MECH-01 | M1 | Cantilever: 9 nodes along X, node 0 fully fixed, 8 beams of `L/8` with `nEl = 1`, `keep = "all"`, a driver (1 N) and a sensor on the tip, dof 1 | `frf` at 1e-3 Hz: tip displacement per newton = `L^3 / (3 E I)` within 1 % (expected 1e-6) |
| MECH-02 | M1 | Same model; `undampedModes(system.K, system.M, n)` | Sorted frequencies 0, 2, 4 (each bending mode appears twice) = `(lambda^2 / (2 pi L^2)) sqrt(E I / (rho A))`, `lambda` = 1.8751, 4.6941, 7.8548, each within 1 % (expected 0.06 % on the third) |
| MECH-03 | extra | Same cantilever as one beam with `nEl = 8`, `keepModesBelowHz = 1e6`, `maxModesPerBeam = 12`, tip node kept | First two bending frequencies within 1 % |
| MECH-04 | M1 | One node, only dof 0 free; mass 0.02 kg, spring 300 N/m and damper 2 N s/m to ground; driver 1 N and sensor on dof 0 | `frf` at 20 log-spaced frequencies 0.5 to 200 Hz equals `1 / (k - w^2 m + i w c)` with `relErr <= 1e-9`; the same through `prepareResponse` |
| MECH-05 | M1 | Passive 3D frame: 5 nodes not in one plane, node 0 fixed, 4 beams (two materials, one with `lossFactor = 0.01`, `dampingRefHz = 50`), a mass with inertia on node 3, a spring and a damper between nodes 2 and 4, no follower; 3 driver and sensor pairs on (node 1, dof 1), (node 3, dof 2), (node 4, dof 0); once with `keep = "all"`, once with `keep` = those three dofs | At 5 frequencies up to half the first mode: `|H[i][j] - H[j][i]| <= 1e-9 * max |H|` for all pairs, both models |
| MECH-06 | M1 | Lumped chain: 4 nodes with dof 0 free, masses 0.02 to 0.05 kg, springs to ground and between neighbours (50 to 500 N/m), dampers giving damping ratios 0.1 to 1, one follower (source node 0, stage on a fifth node, spring 40 N/m to node 2, gain 2.5, lag 4 ms); driver on node 0, sensors on all 4 | For `f` in {3, 11, 27} Hz: `dt = 1 / (200 f)`, input `sin(2 pi f k dt)`, 400 periods, least-squares fit of amplitude and phase on the last 100 periods; complex gain equals `frf` within 1 % for every sensor (expected 1e-4) |
| MECH-07 | extra | Two separate single-mass units A and B; follower reads A, stage joined to B by a spring `k`, gain `g`, lag `tau`; drivers and sensors on both | `H[B][A] = k g / ((1 + i w tau) Z_A Z_B)` with `Z_B` including `+k`, `relErr <= 1e-9` over 20 frequencies; `|H[A][B]| <= 1e-12 * |H[A][A]|` |
| MECH-08 | extra | The model of MECH-06 with 3 more followers | `prepareResponse(...).evaluate(g)` equals `frf(..., g)` with `relErr <= 1e-10` for 3 random gain vectors; a second `evaluate` with other gains does not change the first result's values |
| MECH-09 | extra | Rod `d = 0.5 mm`, `L = 0.1 m`, one end node fixed, the other node free only in dof 1 (guided), mass 2 g on it; `keep` that dof; no kept mode | Receptance equals `1 / (D[2][2] - w^2 m)` from `exactBeamDynamicStiffness` within 2e-3 at 0.1 and 0.2 of the first internal frequency `f1` (224.7 Hz); `beams[0].firstResonanceHz` within 0.5 % of 224.7 |
| MECH-10 | extra | Same with `keepModesBelowHz = 400` | Within 1e-3 at 0.2 and 0.5 of `f1` and within 2e-3 at 0.8; `system.n` is 2 or 3 (the two bending planes are degenerate, so the solver may mix them); every coordinate after the first has `coordKind === "modal"` |
| MECH-11 | extra | Gravity `(0, 0, -9.80665)`. Rods with `rho = 0`, `d = 0.4 mm`, `L = 0.08 m`. (a) Mass 0.005 kg (inertia 1e-7 on all three axes) on a node free in all dofs, held by two vertical rods, one above and one below, far ends fixed; `keep` dof 0. (b) The same with the lower rod removed and the mass node's rotations fixed | (a) `staticAxial` = `+m g/2` (upper) and `-m g/2` (lower) within 1e-6 relative; `system.K[0]` equals `2 * 12 E I / L^3` within 1e-3 relative (first-order terms cancel; the second-order rest is about 1e-4); (b) `system.K[0]` equals `12 E I / L^3 + 6 m g / (5 L)` within 1 % |
| MECH-12 | extra | Cantilever as one beam (`nEl = 4`), tip node free, driver 1 N on tip dof 1, `keep` tip dof 1 | With `q = 1 / K`: `beamEndForceRows(asm, 0, "local")` times `q` gives base shear 1 N and base moment `L` N m within 1e-6; `beamStress` at the base = `32 L / (pi d^3)` within 1e-6; `eulerLoad = pi^2 E I / (0.5 L)^2` within 1e-9; `pointRows` at the tip = 1 and at the mid display point = `5/16` within 1e-6 |
| MECH-13 | extra | Two masses on separate nodes (dof 0), each with a spring to ground; `TieSpec` makes node 1 = `r` times node 0; driver and sensor on node 0 | Operating system has `n = 1`, `K = k0 + r^2 k1`, `M = m0 + r^2 m1` within 1e-12 |
| MECH-14 | extra | Critically damped single mass (`c = 2 sqrt(k m)`) | `poles(stateSpace(sys))`: both within 1e-5 relative of `-sqrt(k/m)`; with a follower of lag `tau` added, one more pole at `-1/tau` within 1e-9 |
| MECH-15 | extra | Ill-posed models: stage dof also in `keep`; a free node with a mass and no stiffness whose dofs are not in `keep` (so they are condensed); loss factor without `dampingRefHz` | `assemble` throws `MechanicsError` with codes `"stage-conflict"`, `"mechanism"`, `"damping-reference"` |
| MECH-16 | extra | Guide of 4.10: mass 0.02 kg, `r = 7.4 mm`, inertia `(m r^2/2, 7 m r^2/12, 7 m r^2/12)`, node free in all dofs; eight rods `d = 0.3 mm`, `L = 0.1 m`, `rho = 0`, placed and offset as in 4.10; anchors fixed; `keep` dof 0 | `system.K[0]` equals `96 E I / L^3` within 1e-9 relative; `system.M[0]` equals 0.02 within 1e-12; `parasiticModes` gives 5 guide modes; the lowest two equal `sqrt((4 E A / L + 48 E I / L^3) / m) / (2 pi)` (846 Hz) within 1e-3; none is below 800 Hz. The same model without the tangential part of the offsets has a guide mode below 40 Hz |

### 6.2 `tests/acceptance/machine-mapping/` (imports `src/machine/index.ts`, `src/target/index.ts`, `src/contracts`, foundation's seeded generator)

Helpers: `ref(table)` = `target.referencePlant(table)`; `dyn(table)` = `target.requiredDynamics(table)`; `play(c, k)` = `{ const p = machine.plant(c); p.setKnobs(k); return p; }`.
Random table for `(N, model, trial)`: `target.defaultTable({ regions: N, preset, delayModel: model })` with `preset` = `"H1"` for `N = 4, trial = 0`, else `["chain", "hub", "full"][trial % 3]`; then add normal draws: 0.5 to every masked entry of `A`, 0.2 to every entry of `G`, `T` and `D`.

| id | criterion | builds | asserts |
|---|---|---|---|
| MAP-01 | M2 | For `N` in 2..8, `model` in {`none`, `lag`}, 10 trials: random table; `c = compile(dyn(t), { ...defaultParams(), idealised: true })`; `p = play(c, ref(t).getKnobs())` | `relErr(p.transfer(FREQS), ref(t).transfer(FREQS)) <= 1e-6` for all 140 cases; the largest value is printed |
| MAP-02 | extra | The MAP-01 case `N = 4`, H1, `lag` | `relErr` of `await p.csd(FREQS)` against `await ref(t).csd(FREQS)` `<= 1e-6`; every frequency slice Hermitian to 1e-12 |
| MAP-03 | M3 | `t = defaultTable()` (4 regions, H1, lag); `c = compile(dyn(t), defaultParams())` | `defaultParams()` has `idealised === false`, `gravity === true`, finite `followerBandwidthHz`, zero tolerance, `variant === "full"`, `isolation === 1`; `relErr(play(c, ref(t).getKnobs()).transfer(FREQS), ref(t).transfer(FREQS)) <= 0.01`; `c.checks.every(k => k.ok)`; every part with id `susp:*` has `props.stiffness > 0`; every `negative-stiffness` check has `value >= 0.10`. Value printed (expected 0.0033) |
| MAP-04 | extra | Same machine, 5 knob vectors = table knobs + normal 0.25, set on both plants | `relErr <= 0.01` each |
| MAP-05 | M4 | `t = defaultTable()`; idealised; `isolation` in {1, 0.99, 0.9, 0.5, 0}; `e(iota) = relErr(transfer, ref transfer)` | `e(1) <= 1e-6`; `e(0.9) > 0.20`; `e(0) > 0.80`; `e(0.99) < e(0.9) < e(0.5) < e(0)`; at `isolation = 0` the transfer does not change when knobs change. The same two thresholds with the realistic default params. Values printed (expected 0.07, 0.28, 0.71, 1.00) |
| MAP-06 | M5 | `c = compile(dyn(defaultTable()), { ...defaultParams(), variant: "reduced" })`, also with `idealised: true`, and for 2 and 8 regions | Does not throw; a check `reduced-fit-error` exists with a finite `value >= 0` and `ok === true`; `c.buildSheet.totals.masses === regions`; `transfer(FREQS)` has shape `[42, M, regions]` and finite entries; `c.knobs.length === dyn.knobs.length`. The error is printed. No threshold on the error |
| MAP-07 | extra | Idealised H1 machine with (`timeScale`, `metresPerVolt`, `mass`, `stick.length`) in 4 different combinations inside the feasible window | Transfers agree pairwise with `relErr <= 1e-9` |
| MAP-08 | extra | Realistic default machine; drive region 1 with `sin(2 pi f k dt)`, `f` in {6, 20, 40} Hz model, `dt = 1 / (200 f)`, 300 periods; fit on the last 100 | Read-out gain for every region equals the source-space transfer (the plant transfer of a table with identity lead field, or the plant transfer mapped back when the lead field is square) within 1 % |
| MAP-09 | extra | Realistic default; `harmonic(c, 10, 0)` | Shape `[c.nodes.length, 3]`; for each region `r`: X displacement of part `mass:<r>.sp` node divided by `metresPerVolt`, combined with the lead field, equals `transfer([10])[0][:, 0]` with `relErr <= 1e-9`; all Y and Z displacements of mass nodes are below 1e-6 of the largest X displacement |
| MAP-10 | extra | Default machine, default table | Build-sheet totals `{ masses: 16, sticks: 164, dampers: 16, followers: 36, sensors: 16, drivers: 4 }`; every part id is unique; every `Part.nodes` index is inside `c.nodes`; every stick has `props.interiorCount === 3` and `interiorStart + 3 <= c.nodes.length`; every row has a non-empty `description`; all `props` finite |
| MAP-11 | extra | Tolerance `{ diameterPct: 0.25, massPct: 1, damperPct: 1, seed: s }` | Same seed: identical transfer (exact). Seeds 1 and 2: `relErr` between them > 1e-4. Against the reference: `relErr < 0.2` for seeds 1..8. With `idealised: true` the tolerance has no effect (exact equality with zero tolerance) |
| MAP-12 | extra | Bad inputs: `mass = 0`, `stick.material = "unobtainium"`, `timeScale = 5` (infeasible), `delayModel "pure"` dynamics, `isolation = 2` | `compile` does not throw; a failing check is present (`params`, `material`, `negative-stiffness`, `delay-model`, `params`); `plant(c).transfer(FREQS)` has finite entries |
| MAP-13 | extra | Realistic default; `physical(c, { driveLevel: 1 })` and `{ driveLevel: 4 }` | One entry per non-frame part; RMS values scale by 2 between the two calls (1e-9); for each mass part, `rmsDisplacement^2` equals `2 * sum_r integral |x_r(f)|^2 Gu(f, r) df` computed in the test from `harmonic(c, f, r)` on the 257 log-spaced frequencies from 1 to 128 Hz by the trapezoid rule in `ln f`, within 1e-6 relative; every `stressMargin > 1`; every `bucklingMargin >= 3`; every stick has finite `firstResonanceHz`; followers have finite `powerW` |
| MAP-14 | extra | `modes(c)` on the realistic default | Sorted by `freqHz`; at least one `"population"` mode with `0.5 < zeta < 0.65` and `freqHz * timeScale` in [8.5, 9.6]; at least 164 `"parasitic"` modes, all at or above `5 * 45 / timeScale` Hz; every shape has shape `[c.nodes.length, 3]` |
| MAP-15 | extra (V2 support) | Realistic default; time `compile` + `plant` + `await csd(FREQS)` (median of 5 after one warm-up), and `setKnobs` + `csd` (median of 20) | Under 300 ms and under 20 ms. Both medians printed |
| MAP-16 | extra (E5 support) | Idealised H1 machine, all knobs set to -32 | Every off-diagonal entry of the source-space transfer is below 1e-9 of the largest diagonal entry |

MAP-08 and MAP-09 need the source-space transfer. The test builds the table with an identity lead field (`L = I`, 4 modes) so that `transfer` is the region read-out itself.

---

## 7. Risks and open questions

| Risk | Likelihood | Mitigation |
|---|---|---|
| Foundation's exported names and array layouts are not known to this plan | certain | One adapter file (3.2). Missing functions are implemented there with the stated algorithm |
| M2 depends on conventions of the target category: knob = absolute log-gain on `rate0`; `transfer` shape `[F, M, U]`; lead field and read-out applied as in `RequiredDynamics` | medium | Conventions stated in 1.3. MAP-01 sets the machine's knobs from the reference plant, so it holds under either reading of `rate0`. The cross-checkers must compare 1.3 with the target plan |
| M3 margin was measured with a one-dimensional prototype, not with the 3D kernel | low that it exceeds 1 % | Measured 0.33 %; the guide adds no coupling to X (checked on the 6 x 6 stiffness) and second-order gravity adds 1e-5. `map-runtime` asserts 0.6 % in its own tests so a regression shows before the gate. Remedies are listed in 4.3 |
| The machine is linear. Stretch stiffening of clamped rods, joint friction and piezo hysteresis are not simulated | certain | `travel` and `follower-stroke` checks keep the design where the linear model holds. State this in the viewer's physical panel |
| Material damping is modelled as viscous (matched at 13.4 Hz / time scale), real damping is nearer to hysteretic | certain; small for steel | Loss 2e-4 gives below 1e-4. Acrylic (5e-2) gives several percent and the model is then only indicative |
| Eddy-current damper feasibility rests on assumed values (aluminium vane, 0.8 T, geometry factor 0.3) | medium | Constants in one place, shown in the `damper` check message. At real time the check fails (vane fraction 0.40): this is intended |
| Default parts are fine: steel wire 0.21 mm x 40 mm, motion of micrometres, capacitive sensing, piezo stages at 2 kHz | not a simulation risk; a build risk | Owner set no workshop constraint. Build sheet names each item. A coarser build (thicker sticks, larger mass) is reachable with the sliders; accuracy numbers in 4.3 show the cost |
| Sliders are coupled (D-M4): time scale 2.5, mass 5 g or stick length 30 mm make the default design fail a check | certain | Checks fail with a message that says what to change. The viewer plan must show failing checks next to the spectra |
| Time scale is limited to about 2 by gravity and rod resonance for this suspension | certain | Documented (D-M5, D-M6). A longer suspension rod or a different guide would be a new design decision |
| Reduced variant does not reproduce coupling (between-region error 0.97) | certain | Reported as two numbers; never judged (owner decision). The experiment report must print both |
| Knob mapping of the reduced variant (mean of the pair's two knobs) is a choice, not a derivation | certain | Report-only variant; stated in the check message |
| `pure` delay requests are played with lags | certain | Failing `delay-model` check; follows owner decision D1 |
| Performance numbers are estimates for JavaScript | medium | MAP-15 measures them. The hot path is 42 solves of 16 x 16; there is a factor of about 100 in hand |
| Time stepping for 8 regions with a full mask: about 160 states, 26000 multiply-adds per step | low | Followers that share source and lag share states (4.8). Acceptable for the rig |
| Poles of uncoupled critically damped units are defective; eigenvectors are ill-conditioned | certain | Eigenvectors are used only for mode shapes on screen, never for time stepping or response |
| Packages run in a chain, not in parallel | certain | Accepted (D-M11): the shared type files and the tests of the later packages need the earlier code |
| Guide mode frequencies (820 Hz and up) come from the Guyan model without rod resonances; the long rods resonate from 146 Hz, 30 % above the limit of 112.5 Hz | medium that a real build shows rod resonances near 150 Hz machine (300 Hz model, outside the 4 to 45 Hz band) | `stick-resonance` check; `modes` lists every rod resonance; thicker rods are not possible at time scale 2 without losing buckling margin (0.30 mm: resonance 130 Hz, margin 6.2) |
| Eight suspension rods per mass (128 for H1) make the build sheet long and the drawing dense | certain | Decision D-M6: fewer rods leave rocking or twist modes at 25 to 55 Hz, inside twice the band. The viewer may draw rods thin |
| Stress recovery neglects inertia inside a stick | low | Sticks are far below their resonance at default; stresses are below 1 % of yield |

Open questions for the owner are in the structured return. None blocks the build: each has a default in this plan.

---

## Appendix A. Prototype used for the measured numbers

Python, numpy only. `spike` is `oracle/spike/spike.py`.

```python
import numpy as np, spike
from spike import links, default_theta, HZ, N, relerr

def dyn_beam(EI, rhoA, L, w):          # exact dynamic stiffness, dofs [w1, th1, w2, th2]
    b = (rhoA * w * w / EI) ** 0.25
    def row(x, d):
        c, s, ch, sh = np.cos(b*x), np.sin(b*x), np.cosh(b*x), np.sinh(b*x)
        return [[c, s, ch, sh], [-b*s, b*c, b*sh, b*ch], [-b*b*c, -b*b*s, b*b*ch, b*b*sh], [b**3*s, -b**3*c, b**3*sh, b**3*ch]][d]
    Phi = np.array([row(0, 0), row(0, 1), row(L, 0), row(L, 1)])
    F = EI * np.array([row(0, 3), [-v for v in row(0, 2)], [-v for v in row(L, 3)], row(L, 2)])
    return F @ np.linalg.inv(Phi)

def network(th):                       # tau, summed self rate, list of (target, source, rate, delay, class)
    lk, T = links(th); pid = lambda k, r: r + N * k
    tau = np.array([T[r, k] for k in range(4) for r in range(N)]); sr = np.zeros(4 * N); L = []
    for (kt, rt), (ks, rs), w, d, tag in lk:
        if (kt, rt) == (ks, rs): sr[pid(kt, rt)] += w
        else: L.append((pid(kt, rt), pid(ks, rs), w, d, "ext" if tag.startswith("ext") else "int"))
    return tau, sr, L, pid

def ref_lag(th):                       # the lag reference (network equation solved directly)
    tau, sr, L, pid = network(th); out = np.zeros((len(HZ), N, N), complex)
    for f, h in enumerate(HZ):
        s = 2j * np.pi * h; Z = np.diag(s*s + 2*s/tau + 1/tau**2 - sr/tau).astype(complex)
        for pt, ps, w, d, c in L: Z[pt, ps] -= w / tau[pt] / (1 + s * d)
        B = np.zeros((4 * N, N))
        for r in range(N): B[pid(0, r), r] = 512 / tau[pid(0, r)]
        out[f] = np.linalg.solve(Z, B)[[pid(1, r) for r in range(N)]]
    return out

def machine(th, m=0.02, ts=2.0, Ll=0.04, dnom=dict(int=0.8e-3, ext=0.48e-3), ds=0.28e-3, fbw=2000.0, E=200e9, rho=7850.0, rods=8):
    tau, sr, L, pid = network(th); n = 4 * N
    I = lambda d: np.pi * d**4 / 64; A = lambda d: np.pi * d * d / 4
    G = {c: max(abs(m*w/(tau[pt]*ts**2)) for pt, ps, w, d, cl in L if cl == c) / (3*E*I(dnom[c])/Ll**3) for c in dnom}
    ktot = m * (1/tau**2 - sr/tau) / ts**2; cd = 2 * m / (tau * ts); kin = np.zeros(n); st = []
    for pt, ps, w, d, cl in L:
        kc = m * w / (tau[pt] * ts**2); kl = abs(kc) / G[cl]
        st.append((pt, ps, kl, np.sign(kc) * G[cl], d * ts, (64*kl*Ll**3/(3*np.pi*E))**0.25)); kin[pt] += kl
    Ls = (12 * rods * E * I(ds) / (ktot - kin)) ** (1/3)
    ml = m - rods * 13/35 * rho * A(ds) * Ls
    for pt, ps, kl, g, lag, d in st: ml[pt] -= 33/140 * rho * A(d) * Ll
    tb = 1 / (2 * np.pi * fbw) if np.isfinite(fbw) else 0.0
    out = np.zeros((len(HZ), N, N), complex)
    for f, h in enumerate(HZ):
        w_ = 2 * np.pi * h / ts; s = 1j * w_; Z = np.diag(-w_*w_*ml + s*cd).astype(complex)
        for p in range(n): Z[p, p] += rods * dyn_beam(E*I(ds), rho*A(ds), Ls[p], w_)[2, 2]
        for pt, ps, kl, g, lag, d in st:
            D = dyn_beam(E*I(d), rho*A(d), Ll, w_)
            red = D[np.ix_([0, 2], [0, 2])] - np.outer(D[[0, 2], 3], D[3, [0, 2]]) / D[3, 3]   # base clamped and moving, tip moment-free
            Z[pt, pt] += red[1, 1]; Z[pt, ps] += red[1, 0] * g / ((1 + s*(lag - tb)) * (1 + s*tb))
        F = np.zeros((n, N))
        for r in range(N): F[pid(0, r), r] = m * 512 / (tau[pid(0, r)] * ts**2)
        out[f] = np.linalg.solve(Z, F)[[pid(1, r) for r in range(N)]]
    return out

th = default_theta()
print(relerr(machine(th), ref_lag(th)))          # 0.0033
print(relerr(machine(th, fbw=np.inf), ref_lag(th)))  # 0.0018
```
