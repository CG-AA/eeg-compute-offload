// Every constant of the mapping (docs/plans/machine.md section 4, list in 4.12).
// Units: SI, machine time, unless the name says "model".

/** Standard gravity [m/s^2]. Gravity acts along -Z. */
export const G0 = 9.80665;
/** Top of the paper's band [Hz, model]. */
export const BAND_TOP_HZ = 45;
/** Bottom of the paper's band [Hz, model]. */
export const BAND_BOTTOM_HZ = 4;
/** A stick or guide resonance must lie at least this factor above the band top (in machine Hz). */
export const RES_RATIO = 5;
/** Internal stick modes below KEEP_RATIO * band top (machine Hz) are kept as coordinates. */
export const KEEP_RATIO = 6;
/** Least suspension share kSusp / kTot for the check `negative-stiffness`. */
export const MIN_SUSP_SHARE = 0.1;
/** Floor of the built suspension stiffness, as a share of |kTot|, that keeps the geometry finite. */
export const BUILD_FLOOR_SHARE = 0.02;
/** Least length over diameter of a stick (beam theory holds). */
export const SLENDERNESS_MIN = 10;
/** Least ratio of Euler load to compression. */
export const BUCKLING_MARGIN_MIN = 3;
/** Largest relative stretch stiffening of a clamped rod, 0.96 (delta/d)^2. */
export const TRAVEL_STIFFENING_MAX = 0.002;
/** Largest 3 sigma follower stage stroke [m]. */
export const FOLLOWER_STROKE_MAX = 1e-4;
/**
 * Eddy-current damper: c = geometry * sigma * B^2 * vane volume.
 * sigma [S/m] of aluminium, B [T] in the gap, geometry factor [-], vane density [kg/m^3],
 * largest vane mass as a fraction of the moving mass.
 */
export const DAMPER = { sigma: 3.5e7, B: 0.8, geometry: 0.3, rho: 2700, maxFraction: 0.35 } as const;
/** Band of the RMS integrals of `physical` [Hz, model]. */
export const PHYSICAL_BAND_HZ: readonly [number, number] = [1, 128];
/** Grid points of `physical`. */
export const PHYSICAL_GRID = 257;
/** Grid points of the load integral used by the dynamic limit checks. */
export const CHECK_GRID = 65;
/** Density of the steel mass body [kg/m^3]. */
export const MASS_DENSITY = 7850;
/** Spacing of the population units of one region along X [m]. */
export const PITCH_X = 0.1;
/** Suspension rods per population unit (two pinwheel spiders of four). */
export const RODS = 8;

/** Consistent-mass fraction of a fixed-guided rod that rides on the guided end (13/35). */
export const TRIM_FRACTION_SUSPENSION = 13 / 35;
/** Consistent-mass fraction of a clamped rod with a free-rotation tip that rides on the tip (33/140). */
export const TRIM_FRACTION_LINK = 33 / 140;
/** Least lumped mass after trim, as a share of the moving mass (check `mass-trim`). */
export const MASS_TRIM_MIN = 0.2;
/** First internal resonance of a rod with both ends held: lambda of a clamped-clamped rod. */
export const LAMBDA_SUSPENSION = 4.73;
/** First internal resonance of a link stick: lambda of a clamped-pinned rod. */
export const LAMBDA_LINK = 3.9266;
/** Interior display nodes per stick part (at 1/4, 1/2, 3/4). */
export const DISPLAY_PER_STICK = 3;
/** Sub-elements per beam in frame mode. */
export const BEAM_ELEMENTS = 4;

/** Layout offsets from the mass node [m]. */
export const DAMPER_MOUNT_OFFSET: readonly [number, number, number] = [0.03, 0, 0];
export const SENSOR_MOUNT_OFFSET: readonly [number, number, number] = [-0.02, 0.015, 0];
export const DRIVER_MOUNT_OFFSET: readonly [number, number, number] = [-0.04, 0, 0];
/** Stage mount offset from the stage node [m]. */
export const STAGE_MOUNT_OFFSET: readonly [number, number, number] = [-0.02, 0, 0];
/** Lever node angle beyond its link's slot [rad] (5 degrees). */
export const LEVER_ANGLE_OFFSET = (5 * Math.PI) / 180;
/** Margin added to the cell half-width beyond the longest rod or stick plus the mass radius [m]. */
export const CELL_MARGIN = 0.02;
/** Margin between the cell and the module box, and between the cell and the axis height [m]. */
export const MODULE_MARGIN = 0.02;
export const AXIS_MARGIN = 0.01;
/** Spacing factor of the region modules around the hub. */
export const MODULE_SPACING = 1.1;

/** Default values of the eddy-current damper as words for the build sheet. */
export const DAMPER_WORDS = "aluminium vane in a 0.8 T gap";
