// Fixed stream keys of the rig's random numbers (docs/plans/experiment.md, section 4.1).
// root = createRng(rig.seed); every draw comes from root.fork(KEY).fork(...).

export const STREAM = {
  /** Noise drive: root.fork(DRIVE).fork(block).fork(region); replayDrive false inserts .fork(1000 + evaluation) first. */
  DRIVE: 1,
  /** Sensor noise: root.fork(SENSOR).fork(fresh ? evaluation : 0).fork(block or drive region).fork(sensed region). */
  SENSOR: 2,
  /** Multisine phases: root.fork(PHASE).fork(drive region), one uniform per line in ascending frequency. */
  PHASE: 3,
  /** Surrogate rig: createRng(seed).fork(SURROGATE).fork(frequency position). */
  SURROGATE: 4,
} as const;

/** Offset of the per-evaluation drive stream when the drive is not replayed. */
export const FRESH_DRIVE_OFFSET = 1000;
