// The real backend (docs/plans/viewer.md 3.3, 5.3 item 1). Adding this file is the whole mock-to-real swap:
// src/viewer/worker/backend.ts finds it with import.meta.glob. This is the only file of the viewer that imports
// the real categories, and it runs inside the Web Workers only (never on the page).
import { experiment } from "../../experiment/index";
import { machine } from "../../machine/index";
import { target } from "../../target/index";
import type { Backend, BackendHints } from "../worker/backend";

/**
 * Property names of the real parts (src/machine/mapping/design/parts.ts) already follow the contract's standard
 * names. The extra names only fill gaps: a mass reports its total suspension stiffness as `stiffnessTotal`, and a
 * lever reports its ratio as `ratio` (the passive counterpart of a follower's gain).
 */
export const REAL_HINTS: BackendHints = {
  propAliases: {
    stiffness: ["stiffness", "stiffnessTotal"],
    gain: ["gain", "ratio"],
  },
};

export function realBackend(): Promise<Backend> {
  return Promise.resolve({ kind: "real", target, machine, experiment, hints: REAL_HINTS });
}
