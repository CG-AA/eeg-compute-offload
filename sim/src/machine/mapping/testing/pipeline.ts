// The design half of compile, for unit tests of this category: sanitise -> network -> size -> tolerance -> layout ->
// parts -> frame -> sheet -> static checks. No assembly. Not used by the runtime.
import type { BuildSheet, CTensor, DesignParams, LimitCheck, RequiredDynamics } from "../../../contracts";
import { sanitiseParams } from "../defaults";
import { buildFrame } from "../design/framebuild";
import { layoutMachine } from "../design/layout";
import { fullNetwork, knobFactors } from "../design/network";
import { buildParts, buildSheet } from "../design/parts";
import { sizeMachine } from "../design/sizing";
import { applyTolerance } from "../design/tolerance";
import { staticChecks } from "../design/checks";
import type { FrameBuild, Layout, NetworkSpec, Part, Sizing } from "../types";

export interface DesignResult {
  readonly params: DesignParams;
  readonly net: NetworkSpec;
  readonly sizing: Sizing;
  readonly layout: Layout;
  readonly parts: Part[];
  readonly build: FrameBuild;
  readonly sheet: BuildSheet;
  readonly checks: LimitCheck[];
}

export function designMachine(d: RequiredDynamics, p: DesignParams): DesignResult {
  const s = sanitiseParams(p);
  const net = fullNetwork(d);
  const sized = sizeMachine(net, s.params);
  const sizing = applyTolerance(sized.sizing);
  const layout = layoutMachine(net, sizing);
  const parts = buildParts(net, sizing, layout);
  const build = buildFrame(net, sizing, layout, parts);
  const sheet = buildSheet(parts, net, sizing);
  const checks = [...s.checks, ...sized.checks, ...staticChecks(net, sizing, parts)];
  return { params: s.params, net, sizing, layout, parts, build, sheet, checks };
}

/** Follower gains of the frame model for knob values k: gain0 * exp(sum weight (k - priorMean)). */
export function followerGains(r: DesignResult, knobs: ArrayLike<number>): Float64Array {
  const f = knobFactors(r.net, knobs);
  const f0 = knobFactors(
    r.net,
    r.net.knobs.map((k) => k.priorMean),
  );
  const g = new Float64Array(r.build.model.followers.length);
  r.build.followerOfLink.forEach((fi, l) => {
    if (fi >= 0) g[fi] = r.sizing.links[l].gain0 * (f[l] / f0[l]);
  });
  return g;
}

/** relErr(a, b) = |a - b| / |b| over all entries. */
export function relErr(a: CTensor, b: CTensor): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.re.length; i++) {
    num += (a.re[i] - b.re[i]) ** 2 + (a.im[i] - b.im[i]) ** 2;
    den += b.re[i] ** 2 + b.im[i] ** 2;
  }
  return Math.sqrt(num / den);
}
