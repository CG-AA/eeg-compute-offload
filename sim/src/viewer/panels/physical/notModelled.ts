// What this simulation does not model (docs/plans/machine.md, section 1.2 and the risk table of section 7: "State
// this in the viewer's physical panel"; docs/FINAL_REVIEW.md 3.7). Each item was checked against src/machine/ and
// src/experiment/rig/: the tolerance model scatters only stick diameters, masses and dampers ("design lengths,
// gains and lags are not changed", src/machine/mapping/design/tolerance.ts); a follower is a linear gain with
// first-order lags (src/machine/mechanics/types.ts); the rig adds sensor noise to the recorded channels after the
// run (src/experiment/rig/measure.ts); fixed nodes are rigid ground; no thermal, friction or hysteresis term exists.

export interface NotModelledItem {
  id: string;
  what: string;
  /** What the model does instead. */
  instead: string;
}

export const NOT_MODELLED: readonly NotModelledItem[] = [
  { id: "follower-gain-error", what: "Follower gain error", instead: "every follower has exactly its set gain; the tolerance setting scatters only stick diameters, masses and dampers" },
  { id: "follower-loop-noise", what: "Sensor noise inside the follower loops", instead: "each follower reads its source mass exactly; sensor noise is added only to the rig's recorded channels" },
  { id: "joints", what: "Joint friction and play", instead: "stick clamps and eyelets are ideal joints" },
  { id: "piezo", what: "Piezo hysteresis, creep and drift", instead: "a follower stage is a linear gain with first-order lags" },
  { id: "floor", what: "Floor vibration", instead: "the frame stands on rigid, still ground" },
  { id: "temperature", what: "Temperature", instead: "no thermal expansion or drift of stiffness, gain or sensor" },
  { id: "non-linear", what: "Non-linear mechanics: stretch stiffening of clamped rods, contact, actuator saturation", instead: "the machine is linear; the travel and follower-stroke checks keep the design where that holds" },
  { id: "air", what: "Air damping and air currents", instead: "damping comes only from the eddy-current dampers and the material loss" },
];

/** Heading of the block in the physical overview. */
export const NOT_MODELLED_TITLE = "Not modelled in this simulation";

/** One line under the list. */
export const NOT_MODELLED_NOTE =
  "Also: material damping is modelled as viscous (matched at one frequency), not hysteretic. No margin, tolerance result or error shown in this viewer includes the effects above.";
