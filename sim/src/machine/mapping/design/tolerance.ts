// Manufacturing scatter (docs/plans/machine.md 4.11, amended by docs/plans/ADDENDUM.md E1).
//
// Draw order, always the same count: per unit: mass, damper, suspension (ONE diameter draw for all eight rods of
// the unit); then per link: powered stick, passive stick. Built value = design value * (1 + pct/100 * z).
// Design lengths, gains and lags are not changed. Frame mode only: in lumped (idealised) mode the sizing is
// returned unchanged.
import type { LinkSizing, Sizing, UnitSizing } from "../types";
import { normalStream } from "./rng";

function scatter(design: number, pct: number, z: number): number {
  return pct === 0 ? design : design * (1 + (pct / 100) * z);
}

export function applyTolerance(sizing: Sizing): Sizing {
  if (sizing.mode !== "frame") return sizing;
  const tol = sizing.params.tolerance;
  const z = normalStream(tol.seed);
  const units: UnitSizing[] = sizing.units.map((u) => {
    const zm = z();
    const zc = z();
    const zs = z();
    const d = scatter(u.rodDiameter, tol.diameterPct, zs);
    return {
      ...u,
      built: {
        rodDiameter: u.built.rodDiameter.map(() => d),
        lumpedMass: scatter(u.lumpedMass, tol.massPct, zm),
        damper: scatter(u.damper, tol.damperPct, zc),
      },
    };
  });
  const links: LinkSizing[] = sizing.links.map((l) => {
    const zp = z();
    const zq = z();
    return {
      ...l,
      built: {
        poweredDiameter: scatter(l.poweredDiameter, tol.diameterPct, zp),
        passiveDiameter: scatter(l.passiveDiameter, tol.diameterPct, zq),
      },
    };
  });
  return { ...sizing, units, links };
}
