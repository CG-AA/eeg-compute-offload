// The control registry (docs/plans/viewer.md 3.2, addendum G4). Ids, paths, units and factors are fixed.
import type { Domain } from "../state/types";

export interface ControlDef {
  readonly id: string; // DOM test id is "ctl-" + id
  readonly folder: "model" | "machine" | "sticks" | "followers" | "tolerance" | "rig" | "view";
  readonly label: string; // includes the unit, e.g. "Stick thickness (mm)"
  readonly help: string; // one line of plain words, 20 to 140 characters
  readonly kind: "slider" | "int" | "select" | "toggle";
  readonly path: string; // dotted path into AppState of the stored (SI) value
  readonly domain: Domain;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number; // in shown units
  readonly scale?: "linear" | "log";
  readonly zeroAtMin?: boolean; // log sliders only: the lowest stop means 0
  readonly factor?: number; // shown = stored * factor (default 1)
  readonly options?: readonly (string | number)[] | "materials" | "regions";
  readonly special?: "regions" | "maskPreset" | "signalScale" | "followerIdeal";
}

export const CONTROLS: readonly ControlDef[] = [
  // Model
  { id: "regions", folder: "model", label: "Regions (nodes)", kind: "int", path: "tableMeta.regions", domain: "table", factor: 1, min: 2, max: 8, step: 1, special: "regions",
    help: "How many brain regions the table has. Each region becomes one group of moving masses." },
  { id: "mask-preset", folder: "model", label: "Link pattern", kind: "select", path: "tableMeta.maskPreset", domain: "table", options: ["H1", "chain", "hub", "full"], special: "maskPreset",
    help: "Which regions are linked. H1 is the paper's pattern: every region feeds the last one, which feeds back." },
  { id: "delay-model", folder: "model", label: "Delay model", kind: "select", path: "table.delayModel", domain: "table", options: ["lag", "none", "pure", "spm"],
    help: "How link delays are treated. The machine can only do \"lag\" or \"none\"; \"pure\" and \"spm\" change the reference only." },
  { id: "signal-scale", folder: "model", label: "Signal scale (x)", kind: "slider", path: "tableMeta.signalScale", domain: "table", factor: 1, min: 0.1, max: 1000, scale: "log", special: "signalScale",
    help: "Multiplies the lead field. Small values bury the signal in channel noise." },
  // Machine
  { id: "variant", folder: "machine", label: "Machine variant", kind: "select", path: "design.variant", domain: "design", options: ["full", "reduced"],
    help: "Full: one mass per population. Reduced: one resonator per region (its error is reported, not judged)." },
  { id: "idealised", folder: "machine", label: "Ideal parts", kind: "toggle", path: "design.idealised", domain: "design",
    help: "Massless sticks and exact parts. Shows the error that comes from the concept alone." },
  { id: "isolation", folder: "machine", label: "Link isolation", kind: "slider", path: "design.isolation", domain: "design", factor: 1, min: 0, max: 1, step: 0.01,
    help: "1 = powered one-way links. 0 = plain sticks that push back on the source." },
  { id: "mass", folder: "machine", label: "Moving mass (g)", kind: "slider", path: "design.mass", domain: "design", factor: 1000, min: 1, max: 200, scale: "log",
    help: "Mass of each moving unit. Stiffness and damping scale with it." },
  { id: "time-scale", folder: "machine", label: "Time scale (x)", kind: "slider", path: "design.timeScale", domain: "design", factor: 1, min: 0.1, max: 100, scale: "log",
    help: "Machine time over model time. 10 means the machine runs ten times slower than the brain model." },
  { id: "metres-per-volt", folder: "machine", label: "Travel per model volt (um)", kind: "slider", path: "design.metresPerVolt", domain: "design", factor: 1e6, min: 1, max: 10000, scale: "log",
    help: "How far a mass moves for one unit of the model's signal." },
  { id: "gravity", folder: "machine", label: "Gravity", kind: "toggle", path: "design.gravity", domain: "design",
    help: "Include the weight of the masses on the sticks." },
  // Sticks
  { id: "stick-diameter", folder: "sticks", label: "Stick thickness (mm)", kind: "slider", path: "design.stick.diameter", domain: "design", factor: 1000, min: 0.1, max: 3, scale: "log",
    help: "Rod diameter. Stiffness goes with the 4th power of this." },
  { id: "stick-scale-suspension", folder: "sticks", label: "Suspension sticks (x)", kind: "slider", path: "design.stickDiameterScale.suspension", domain: "design", factor: 1, min: 0.25, max: 4, scale: "log",
    help: "Thickness factor for the sticks that hold each mass." },
  { id: "stick-scale-intrinsic", folder: "sticks", label: "Sticks inside a region (x)", kind: "slider", path: "design.stickDiameterScale.intrinsic", domain: "design", factor: 1, min: 0.25, max: 4, scale: "log",
    help: "Thickness factor for link sticks between masses of one region." },
  { id: "stick-scale-extrinsic", folder: "sticks", label: "Sticks between regions (x)", kind: "slider", path: "design.stickDiameterScale.extrinsic", domain: "design", factor: 1, min: 0.25, max: 4, scale: "log",
    help: "Thickness factor for link sticks between regions." },
  { id: "stick-length", folder: "sticks", label: "Stick length (mm)", kind: "slider", path: "design.stick.length", domain: "design", factor: 1000, min: 20, max: 300, step: 1,
    help: "Free length of a stick. Stiffness falls with the 3rd power of this." },
  { id: "material", folder: "sticks", label: "Stick material", kind: "select", path: "design.stick.material", domain: "design", options: "materials",
    help: "Sets stiffness, density and allowable stress of the rods." },
  // Followers
  { id: "follower-bandwidth", folder: "followers", label: "Follower bandwidth (Hz)", kind: "slider", path: "design.followerBandwidthHz", domain: "design", factor: 1, min: 20, max: 20000, scale: "log",
    help: "How fast a powered link can follow, beyond the lag that stands for the link delay." },
  { id: "follower-ideal", folder: "followers", label: "Ideal followers", kind: "toggle", path: "design.followerBandwidthHz", domain: "design", special: "followerIdeal",
    help: "Followers with no extra lag (bandwidth infinite)." },
  // Tolerance
  { id: "tol-diameter", folder: "tolerance", label: "Rod diameter scatter (%)", kind: "slider", path: "design.tolerance.diameterPct", domain: "design", factor: 1, min: 0, max: 2, step: 0.05,
    help: "Random error of each rod's diameter (one standard deviation)." },
  { id: "tol-mass", folder: "tolerance", label: "Mass scatter (%)", kind: "slider", path: "design.tolerance.massPct", domain: "design", factor: 1, min: 0, max: 5, step: 0.1,
    help: "Random error of each mass (one standard deviation)." },
  { id: "tol-damper", folder: "tolerance", label: "Damper scatter (%)", kind: "slider", path: "design.tolerance.damperPct", domain: "design", factor: 1, min: 0, max: 10, step: 0.1,
    help: "Random error of each damper constant (one standard deviation)." },
  { id: "tol-seed", folder: "tolerance", label: "Scatter seed", kind: "int", path: "design.tolerance.seed", domain: "design", factor: 1, min: 0, max: 9999, step: 1,
    help: "Picks one particular set of random part errors." },
  // Rig
  { id: "rig-duration", folder: "rig", label: "Record length (s)", kind: "slider", path: "rig.duration", domain: "rig", factor: 1, min: 1, max: 600, scale: "log",
    help: "Length of one measurement, in model time. Longer records give smoother spectra." },
  { id: "rig-fs", folder: "rig", label: "Sample rate (Hz)", kind: "select", path: "rig.fs", domain: "rig", options: [125, 250, 500, 1000, 2000],
    help: "Sensor samples per second of model time." },
  { id: "rig-sensor-noise", folder: "rig", label: "Sensor noise (model V rms)", kind: "slider", path: "rig.sensorNoise", domain: "rig", factor: 1, min: 1e-6, max: 1, scale: "log", zeroAtMin: true,
    help: "Noise of each displacement sensor, per sample. Lowest stop = no noise." },
  { id: "rig-drive-level", folder: "rig", label: "Drive level (x)", kind: "slider", path: "rig.driveLevel", domain: "rig", factor: 1, min: 0.01, max: 100, scale: "log",
    help: "Strength of the random drive, as a multiple of the model's own." },
  { id: "rig-estimator", folder: "rig", label: "Spectrum estimator", kind: "select", path: "rig.estimator", domain: "rig", options: ["welch", "mar"],
    help: "Welch: average of many short spectra. MAR: fit a prediction model first (what the paper's pipeline does)." },
  { id: "rig-mar-order", folder: "rig", label: "MAR order", kind: "int", path: "rig.marOrder", domain: "rig", factor: 1, min: 2, max: 12, step: 1,
    help: "How many past samples the prediction model uses. The pipeline uses 8." },
  { id: "rig-seed", folder: "rig", label: "Noise seed", kind: "int", path: "rig.seed", domain: "rig", factor: 1, min: 0, max: 9999, step: 1,
    help: "Picks one particular random drive and sensor noise." },
  { id: "rig-auto-measure", folder: "rig", label: "Measure after each change", kind: "toggle", path: "view.autoMeasure", domain: "view",
    help: "Re-run the rig measurement automatically. Slow designs make this sluggish." },
  // View
  { id: "anim-source", folder: "view", label: "Motion shown", kind: "select", path: "view.anim.source", domain: "view", options: ["harmonic", "mode", "trajectory", "off"],
    help: "Harmonic: steady shaking at one frequency. Mode: one natural vibration shape. Trajectory: a simulated run." },
  { id: "anim-freq", folder: "view", label: "Shake frequency (Hz, model)", kind: "slider", path: "view.anim.freqHz", domain: "view", factor: 1, min: 1, max: 100, step: 0.5,
    help: "Frequency of the steady shaking that is shown." },
  { id: "anim-drive-region", folder: "view", label: "Shaken region", kind: "select", path: "view.anim.driveRegion", domain: "view", options: "regions",
    help: "Which region's drive actuator does the shaking." },
  { id: "anim-mode", folder: "view", label: "Mode number", kind: "int", path: "view.anim.modeIndex", domain: "view", factor: 1, min: 0, step: 1,
    help: "Which natural vibration shape is shown (0 is the lowest frequency)." },
  { id: "anim-playing", folder: "view", label: "Play", kind: "toggle", path: "view.anim.playing", domain: "view",
    help: "Run or freeze the motion." },
  { id: "anim-speed", folder: "view", label: "Display speed (cycles/s)", kind: "slider", path: "view.anim.cyclesPerSecond", domain: "view", factor: 1, min: 0.1, max: 4, step: 0.1,
    help: "Slow-motion speed on screen. Does not change the physics." },
  { id: "exaggeration", folder: "view", label: "Motion exaggeration (x)", kind: "slider", path: "view.exaggeration", domain: "view", factor: 1, min: 0, max: 4, step: 0.05,
    help: "Real motion is far too small to see. 1 makes the largest motion 4 % of the machine size." },
  { id: "colour-by", folder: "view", label: "Colour by", kind: "select", path: "view.colourBy", domain: "view", options: ["kind", "stress", "energy", "displacement"],
    help: "Colour parts by what they are, or by a physical load." },
  { id: "show-frame", folder: "view", label: "Show frame", kind: "toggle", path: "view.show.frame", domain: "view",
    help: "Show or hide the fixed frame." },
  { id: "show-signal-paths", folder: "view", label: "Show signal paths", kind: "toggle", path: "view.show.signalPaths", domain: "view",
    help: "Show the sensor-to-follower connection of each powered link." },
  { id: "show-labels", folder: "view", label: "Show region labels", kind: "toggle", path: "view.show.labels", domain: "view",
    help: "Show region names in the 3D view." },
];

export const CONTROL_IDS: readonly string[] = CONTROLS.map((c) => c.id);

export function controlDef(id: string): ControlDef {
  const c = CONTROLS.find((d) => d.id === id);
  if (!c) throw new Error(`Unknown control "${id}".`);
  return c;
}
