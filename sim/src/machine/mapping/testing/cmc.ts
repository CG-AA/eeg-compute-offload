// Hand-built canonical-microcircuit RequiredDynamics with the spike's numbers (docs/plans/machine.md 4.14), so the
// machine category can test itself without the target category. For unit tests of this category only.
//
// Populations are region-major (index 4 r + k, k = ss, sp, ii, dp), ids "r<r+1>.<kind>", as in the target category.
// Extrinsic pairs are 0-based [target, source] region indices. Knob order: class A1 (forward sp->ss), A2 (forward
// sp->dp), A3 (backward dp->sp), A4 (backward dp->ii); inside a class source ascending, then target ascending.
import type { KnobSpec, Link, Population, PopulationKind, RequiredDynamics } from "../../../contracts";

const KINDS: readonly PopulationKind[] = ["ss", "sp", "ii", "dp"];
const TAU = [0.002, 0.002, 0.016, 0.028];
const DS = 1 / 6;
const SS = 0;
const SP = 1;
const II = 2;
const DP = 3;
/** Intrinsic links [target kind, source kind, w (1/s)]; rate0 = w * dS. */
const INTRINSIC: readonly [number, number, number][] = [
  [SS, SS, -800],
  [SS, II, -1600],
  [SS, SP, -800],
  [SP, SS, +800],
  [SP, SP, -800],
  [II, SS, +800],
  [II, DP, +400],
  [II, II, -800],
  [DP, DP, -200],
  [DP, II, -400],
];
/** Extrinsic classes: target kind, source kind, signed rate (1/s), forward (true) or backward mask. */
const EXTRINSIC = [
  { tk: SS, sk: SP, w: +200, forward: true },
  { tk: DP, sk: SP, w: +100, forward: true },
  { tk: SP, sk: DP, w: -200, forward: false },
  { tk: II, sk: DP, w: -100, forward: false },
] as const;

/** H1 mask on 4 regions, 0-based [target, source]: forward 1->4, 2->4, 4->3; backward the reverse. */
export const H1_FORWARD: readonly [number, number][] = [
  [3, 0],
  [3, 1],
  [2, 3],
];
export const H1_BACKWARD: readonly [number, number][] = [
  [0, 3],
  [1, 3],
  [3, 2],
];

/** Chain mask on n regions: forward r -> r+1, backward the reverse. */
export function chainPairs(n: number): { forward: [number, number][]; backward: [number, number][] } {
  const forward: [number, number][] = [];
  const backward: [number, number][] = [];
  for (let r = 0; r + 1 < n; r++) {
    forward.push([r + 1, r]);
    backward.push([r, r + 1]);
  }
  return { forward, backward };
}

/** Canonical-microcircuit RequiredDynamics with the spike's numbers (4.14). For unit tests of this category only. */
export function cmcDynamics(opts?: { regions?: number; forward?: [number, number][]; backward?: [number, number][]; delayModel?: "none" | "lag" | "pure" }): RequiredDynamics {
  const n = opts?.regions ?? 4;
  const delayModel = opts?.delayModel ?? "lag";
  let forward: readonly [number, number][];
  let backward: readonly [number, number][];
  if (opts?.forward || opts?.backward) {
    forward = opts.forward ?? [];
    backward = opts.backward ?? [];
  } else if (n === 4) {
    forward = H1_FORWARD;
    backward = H1_BACKWARD;
  } else {
    const c = chainPairs(n);
    forward = c.forward;
    backward = c.backward;
  }
  for (const [t, s] of [...forward, ...backward]) {
    if (!(t >= 0 && t < n && s >= 0 && s < n) || t === s) throw new RangeError(`cmcDynamics: bad extrinsic pair [${t}, ${s}] for ${n} regions`);
  }

  const populations: Population[] = [];
  for (let r = 0; r < n; r++) for (let k = 0; k < 4; k++) populations.push({ id: `r${r + 1}.${KINDS[k]}`, region: r, kind: KINDS[k], tau: TAU[k] });
  const pop = (r: number, k: number): number => 4 * r + k;

  const links: Link[] = [];
  for (let r = 0; r < n; r++) {
    for (const [kt, ks, w] of INTRINSIC) {
      const self = kt === ks;
      links.push({ target: pop(r, kt), source: pop(r, ks), rate0: w * DS, delay: self ? 0 : 0.001, kind: self ? "self" : "intrinsic" });
    }
  }
  const knobs: KnobSpec[] = [];
  EXTRINSIC.forEach((c, ci) => {
    const pairs = (c.forward ? forward : backward).slice().sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    for (const [t, s] of pairs) {
      links.push({ target: pop(t, c.tk), source: pop(s, c.sk), rate0: c.w * DS, delay: 0.008, kind: "extrinsic", knob: knobs.length });
      knobs.push({ id: `A${ci + 1}[${t + 1}<-${s + 1}]`, label: `A{${ci + 1}} ${s + 1}->${t + 1}`, priorMean: 0, priorVar: 1 / 16, min: -32, max: 4 });
    }
  });

  return {
    regions: Array.from({ length: n }, (_, r) => `r${r + 1}`),
    populations,
    links,
    drives: Array.from({ length: n }, (_, r) => ({ region: r, target: pop(r, SS), gain: 512 })),
    readout: Array.from({ length: n }, (_, r) => ({ region: r, population: pop(r, SP), weight: 1 })),
    leadfield: Array.from({ length: n }, (_, m) => Array.from({ length: n }, (_, r) => (m === r ? 1 : 0))),
    knobs,
    knobValues: knobs.map(() => 0),
    delayModel,
    spectra: {
      innovation: (f: number) => 1 / f,
      noiseCommon: (f: number) => Math.exp(-2) / f,
      noiseSpecific: (f: number) => Math.exp(-2) / f,
    },
  };
}

/** All ordered region pairs [t, s], t != s. */
export function fullPairs(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let t = 0; t < n; t++) for (let s = 0; s < n; s++) if (t !== s) out.push([t, s]);
  return out;
}

/** cmcDynamics with a named mask: "H1" (4 regions), "chain" or "full" (every ordered pair, forward and backward). */
export function maskedDynamics(n: number, mask: "chain" | "full" | "H1", delayModel: "none" | "lag" | "pure" = "lag"): RequiredDynamics {
  if (mask === "H1") return cmcDynamics({ delayModel });
  if (mask === "chain") return cmcDynamics({ regions: n, delayModel, ...chainPairs(n) });
  return cmcDynamics({ regions: n, delayModel, forward: fullPairs(n), backward: fullPairs(n) });
}
