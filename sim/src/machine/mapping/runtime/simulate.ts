// Time stepping of a compiled machine (docs/plans/machine.md 4.13, simulateMachine; 1.3 item 4).
//
// The operating system is the one the plant uses, so the two agree to the hold error. Time is converted at the
// boundary: the kernel steps dt * timeScale machine seconds; the result speaks model seconds and model volts.
import type { Contraption, MachineApi, Trajectory } from "../../../contracts";
import { discretise, simulate, stateSpace } from "../../mechanics";
import type { DiscreteSystem, StateSpace } from "../../mechanics";
import { SCRATCH, driverRegions, followerGains, internalOf, resolveKnobs } from "./internal";

interface SimCache {
  readonly key: string;
  readonly ss: StateSpace;
  readonly disc: DiscreteSystem;
}

export function simulateMachine(c: Contraption, opts: Parameters<MachineApi["simulate"]>[1]): Trajectory {
  const it = internalOf(c);
  const { dt, steps, drive } = opts;
  if (!(dt > 0) || !Number.isFinite(dt)) throw new RangeError(`simulate: dt must be finite and > 0, got ${dt}`);
  if (!Number.isInteger(steps) || steps < 0) throw new RangeError(`simulate: steps must be a non-negative integer, got ${steps}`);
  const R = c.dynamics.regions.length;
  if (!Array.isArray(drive) || drive.length !== R) throw new RangeError(`simulate: expected ${R} drive signals (one per region), got ${drive?.length}`);
  drive.forEach((u, r) => {
    if (u.length < steps) throw new RangeError(`simulate: drive ${r} has ${u.length} samples, needs at least ${steps}`);
  });
  const knobs = resolveKnobs(c, opts.knobs, "simulate");
  const gains = followerGains(c, knobs);
  const sys = it.asm.system;

  const key = `${dt}|${Array.from(gains).join(",")}`;
  let cache = it.scratch.get(SCRATCH.sim) as SimCache | undefined;
  if (!cache || cache.key !== key) {
    const ss = stateSpace(sys, gains);
    cache = { key, ss, disc: discretise(ss, dt * c.params.timeScale, "foh") };
    it.scratch.set(SCRATCH.sim, cache);
  }

  const reg = driverRegions(c);
  const zeros = new Float64Array(steps);
  const inputs = Array.from(reg, (r) => (r >= 0 && r < R ? drive[r] : zeros));
  const out = simulate(sys, cache.ss, cache.disc, inputs, steps, opts.recordNodes ? { rows: it.nodeRows } : undefined);
  const readout = out.sensors.slice(0, R);
  while (readout.length < R) readout.push(new Float64Array(steps));
  return out.rows !== undefined ? { dt, steps, readout, nodeDisp: out.rows } : { dt, steps, readout };
}
