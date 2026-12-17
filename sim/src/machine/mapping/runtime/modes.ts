// Natural modes of a compiled machine (docs/plans/machine.md 4.13, machineModes). Frequencies are machine Hz.
//
// (a) Poles of the operating system with their eigenvectors, one of each conjugate pair: freqHz = |lambda| / (2 pi),
//     zeta = -re / |lambda|. Shape: q part and stage displacements y = Y x through the node rows, scaled so the largest
//     entry is 1 and real. "parasitic" if more than half of sum |q_i|^2 (a modal coordinate scaled by the largest
//     entry of its shape) is in modal coordinates, or the pole is real with |lambda| >= 0.5 / tb (follower bandwidth).
// (b) The stored parasitic modes of the assembly (stick and guide modes), zeta = lossFactor / 2, real shapes.
// Uncoupled critically damped units have defective poles; their eigenvectors are only used for display.
import type { Contraption, Mode } from "../../../contracts";
import { poles, stateSpace } from "../../mechanics";
import { followerGains, internalOf, isFailed, parasiticOf, resolveKnobs } from "./internal";

export function machineModes(c: Contraption, knobs?: ArrayLike<number>): Mode[] {
  if (isFailed(c)) return [];
  const it = internalOf(c);
  const sys = it.asm.system;
  const n = sys.n;
  const nf = sys.followers.length;
  const rows = it.nodeRows;
  const count = rows.count;
  const nodes = c.nodes.length;
  const gains = followerGains(c, resolveKnobs(c, knobs, "modes"));
  const ss = stateSpace(sys, gains);
  const N = ss.nStates;
  const p = poles(ss, true);
  const V = p.vectors;
  const p0 = c.params;
  const tb = p0.idealised || !Number.isFinite(p0.followerBandwidthHz) ? 0 : 1 / (2 * Math.PI * p0.followerBandwidthHz);
  const realLimit = tb > 0 ? 0.5 / tb : Infinity;

  // Display scale of each coordinate: 1 for a primary dof, the largest entry of its shape for a modal coordinate.
  const scale = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    if (sys.coordKind[i] !== "modal") continue;
    let mx = 0;
    for (let r = 0; r < count; r++) mx = Math.max(mx, Math.abs(rows.q[r * n + i]));
    scale[i] = mx;
  }

  const out: Mode[] = [];
  const xr = new Float64Array(N);
  const xi = new Float64Array(N);
  for (let j = 0; j < p.re.length; j++) {
    const lr = p.re[j];
    const li = p.im[j];
    if (li < 0) continue;
    const mag = Math.hypot(lr, li);
    const freqHz = mag / (2 * Math.PI);
    const zeta = mag > 0 ? -lr / mag : 0;
    if (V) {
      for (let s = 0; s < N; s++) {
        xr[s] = V.re[s * N + j];
        xi[s] = V.im[s * N + j];
      }
    }
    // Stage displacements y = Y x.
    const yr = new Float64Array(nf);
    const yi = new Float64Array(nf);
    for (let k = 0; k < nf; k++) {
      let ar = 0;
      let ai = 0;
      for (let s = 0; s < N; s++) {
        const v = ss.Y[k * N + s];
        if (v === 0) continue;
        ar += v * xr[s];
        ai += v * xi[s];
      }
      yr[k] = ar;
      yi[k] = ai;
    }
    const re = new Float64Array(count);
    const im = new Float64Array(count);
    for (let r = 0; r < count; r++) {
      let ar = 0;
      let ai = 0;
      for (let i = 0; i < n; i++) {
        const v = rows.q[r * n + i];
        if (v === 0) continue;
        ar += v * xr[i];
        ai += v * xi[i];
      }
      for (let k = 0; k < nf; k++) {
        const v = rows.y[r * nf + k];
        if (v === 0) continue;
        ar += v * yr[k];
        ai += v * yi[k];
      }
      re[r] = ar;
      im[r] = ai;
    }
    // Largest entry -> 1, real.
    let best = -1;
    let bestAbs = 0;
    for (let r = 0; r < count; r++) {
      const a = Math.hypot(re[r], im[r]);
      if (a > bestAbs) {
        bestAbs = a;
        best = r;
      }
    }
    if (best >= 0) {
      const sr = re[best];
      const si = im[best];
      const d = sr * sr + si * si;
      for (let r = 0; r < count; r++) {
        const a = re[r];
        const b = im[r];
        re[r] = (a * sr + b * si) / d;
        im[r] = (b * sr - a * si) / d;
      }
      re[best] = 1;
      im[best] = 0;
    }
    let total = 0;
    let modal = 0;
    for (let i = 0; i < n; i++) {
      const e = (xr[i] * xr[i] + xi[i] * xi[i]) * scale[i] * scale[i];
      total += e;
      if (sys.coordKind[i] === "modal") modal += e;
    }
    const parasitic = (total > 0 && modal > 0.5 * total) || (li === 0 && mag >= realLimit);
    out.push({ freqHz, zeta, shape: { shape: [nodes, 3], re, im }, kind: parasitic ? "parasitic" : "population" });
  }

  const stored = parasiticOf(c);
  const zetaP = it.sizing.material.lossFactor / 2;
  for (const m of stored) {
    const re = new Float64Array(3 * nodes);
    re.set(m.shape.subarray(0, Math.min(m.shape.length, re.length)));
    out.push({ freqHz: m.freqHz, zeta: zetaP, shape: { shape: [nodes, 3], re, im: new Float64Array(3 * nodes) }, kind: "parasitic" });
  }
  return out.sort((a, b) => a.freqHz - b.freqHz);
}
