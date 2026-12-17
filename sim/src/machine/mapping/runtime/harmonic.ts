// Steady harmonic response for animation (docs/plans/machine.md 4.13, harmonicResponse).
//   harmonicState(sys, freqHz / timeScale, driver, gains), then the node rows -> [nodes, 3] complex,
//   metres per unit model drive of the region (summed over the region's drivers).
import type { CTensor, Contraption } from "../../../contracts";
import { harmonicState } from "../../mechanics";
import { driverRegions, followerGains, internalOf, resolveKnobs } from "./internal";

export function harmonicResponse(c: Contraption, freqHz: number, driveRegion: number, knobs?: ArrayLike<number>): CTensor {
  const it = internalOf(c);
  if (!Number.isFinite(freqHz)) throw new RangeError(`harmonic: frequency is not finite (${freqHz})`);
  const R = c.dynamics.regions.length;
  if (!Number.isInteger(driveRegion) || driveRegion < 0 || driveRegion >= R) throw new RangeError(`harmonic: drive region ${driveRegion} out of range (0 .. ${R - 1})`);
  const gains = followerGains(c, resolveKnobs(c, knobs, "harmonic"));
  const sys = it.asm.system;
  const n = sys.n;
  const nf = sys.followers.length;
  const rows = it.nodeRows;
  const count = rows.count;
  const re = new Float64Array(count);
  const im = new Float64Array(count);
  const reg = driverRegions(c);
  for (let d = 0; d < reg.length; d++) {
    if (reg[d] !== driveRegion) continue;
    const { q, y } = harmonicState(sys, freqHz / c.params.timeScale, d, gains);
    for (let r = 0; r < count; r++) {
      let ar = 0;
      let ai = 0;
      const oq = r * n;
      for (let i = 0; i < n; i++) {
        const v = rows.q[oq + i];
        if (v === 0) continue;
        ar += v * q.re[i];
        ai += v * q.im[i];
      }
      const oy = r * nf;
      for (let k = 0; k < nf; k++) {
        const v = rows.y[oy + k];
        if (v === 0) continue;
        ar += v * y.re[k];
        ai += v * y.im[k];
      }
      re[r] += ar;
      im[r] += ai;
    }
  }
  return { shape: [c.nodes.length, 3], re, im };
}
