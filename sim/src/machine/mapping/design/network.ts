// From RequiredDynamics to the second-order network in model time (docs/plans/machine.md 4.1).
import type { RequiredDynamics } from "../../../contracts";
import type { NetLink, NetUnit, NetworkSpec } from "../types";

/**
 * The full network: one unit per population.
 * Contract equation: v'' + (2/tau) v' + v/tau^2 = (1/tau) [ sum rate * Delay{v_source} + sum gain * u ].
 *  - unit: a1 = 2/tau, a0 = 1/tau^2 - sum over self links without a knob of rate0/tau (self-inhibition is stiffness);
 *  - every other link, and a self link with a knob: coef = rate0/tau_target, delay (0 for "none"), class, knobs;
 *  - drive: beta = gain/tau_target; read-out copied.
 */
export function fullNetwork(d: RequiredDynamics): NetworkSpec {
  const pops = d.populations;
  const selfSum = new Float64Array(pops.length);
  const links: NetLink[] = [];
  d.links.forEach((l, index) => {
    const tau = pops[l.target].tau;
    if (l.target === l.source && l.knob === undefined) {
      selfSum[l.target] += l.rate0 / tau;
      return;
    }
    links.push({
      target: l.target,
      source: l.source,
      coef: l.rate0 / tau,
      delay: d.delayModel === "none" ? 0 : l.delay,
      class: l.kind === "extrinsic" ? "extrinsic" : "intrinsic",
      knobs: l.knob === undefined ? [] : [{ knob: l.knob, weight: 1 }],
      link: index,
    });
  });
  const units: NetUnit[] = pops.map((p, i) => ({
    id: p.id,
    region: p.region,
    population: i,
    kind: p.kind,
    a1: 2 / p.tau,
    a0: 1 / (p.tau * p.tau) - selfSum[i],
  }));
  return {
    regions: d.regions.length,
    units,
    links,
    drives: d.drives.map((dr) => ({ region: dr.region, unit: dr.target, beta: dr.gain / pops[dr.target].tau })),
    readout: d.readout.map((r) => ({ region: r.region, unit: r.population, weight: r.weight })),
    knobs: d.knobs,
    delayModel: d.delayModel,
  };
}

/** Per link: exp(sum_j weight_j * knob_j). */
export function knobFactors(net: NetworkSpec, knobs: ArrayLike<number>): Float64Array {
  const out = new Float64Array(net.links.length);
  net.links.forEach((l, i) => {
    let s = 0;
    for (const k of l.knobs) s += k.weight * knobs[k.knob];
    out[i] = Math.exp(s);
  });
  return out;
}

/** Same as knobFactors (name used in the plan's module table). */
export const gainFactors = knobFactors;

/** Per link: exp(sum_j weight_j * priorMean_j), the factor at the design point. */
export function designFactors(net: NetworkSpec): Float64Array {
  return knobFactors(
    net,
    net.knobs.map((k) => k.priorMean),
  );
}

/** The prior means of the knobs, in knob order. */
export function priorMeans(net: NetworkSpec): Float64Array {
  return Float64Array.from(net.knobs, (k) => k.priorMean);
}
