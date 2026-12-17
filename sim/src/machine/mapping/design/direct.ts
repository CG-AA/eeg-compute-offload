// The network equation solved directly (docs/plans/machine.md 4.1). The equation the idealised machine must equal.
import type { CTensor } from "../../../contracts";
import { csolve } from "../../../foundation";
import type { NetworkSpec } from "../types";
import { knobFactors } from "./network";

/**
 * Region read-out per unit drive, model units, shape [F, regions, regions] (read-out region, drive region).
 * Per frequency s = 2 pi i f: Z[i][i] = s^2 + a1 s + a0, Z[t][src] -= coef * factor * D(s) with D = 1, 1/(1 + s d)
 * or exp(-s d) for "none", "lag", "pure"; right-hand side beta in row `unit`, column `region`.
 */
export function directTransfer(net: NetworkSpec, knobs: ArrayLike<number>, freqsHz: ArrayLike<number>): CTensor {
  const n = net.units.length;
  const R = net.regions;
  const F = freqsHz.length;
  const fac = knobFactors(net, knobs);
  const Are = new Float64Array(F * n * n);
  const Aim = new Float64Array(F * n * n);
  for (let f = 0; f < F; f++) {
    const w = 2 * Math.PI * freqsHz[f];
    const o = f * n * n;
    net.units.forEach((u, i) => {
      // s^2 + a1 s + a0 with s = i w
      Are[o + i * n + i] += u.a0 - w * w;
      Aim[o + i * n + i] += u.a1 * w;
    });
    net.links.forEach((l, k) => {
      const g = l.coef * fac[k];
      let dRe = 1;
      let dIm = 0;
      if (l.delay > 0 && net.delayModel === "lag") {
        // 1 / (1 + i w d)
        const wd = w * l.delay;
        const den = 1 + wd * wd;
        dRe = 1 / den;
        dIm = -wd / den;
      } else if (l.delay > 0 && net.delayModel === "pure") {
        dRe = Math.cos(w * l.delay);
        dIm = -Math.sin(w * l.delay);
      }
      Are[o + l.target * n + l.source] -= g * dRe;
      Aim[o + l.target * n + l.source] -= g * dIm;
    });
  }
  const Bre = new Float64Array(n * R);
  for (const d of net.drives) Bre[d.unit * R + d.region] += d.beta;
  const X = csolve({ shape: [F, n, n], re: Are, im: Aim }, { shape: [n, R], re: Bre, im: new Float64Array(n * R) });
  const outRe = new Float64Array(F * R * R);
  const outIm = new Float64Array(F * R * R);
  for (let f = 0; f < F; f++) {
    for (const r of net.readout) {
      for (let u = 0; u < R; u++) {
        const xi = f * n * R + r.unit * R + u;
        const oi = f * R * R + r.region * R + u;
        outRe[oi] += r.weight * X.re[xi];
        outIm[oi] += r.weight * X.im[xi];
      }
    }
  }
  return { shape: [F, R, R], re: outRe, im: outIm };
}
