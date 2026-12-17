// Recovery of displacements, end forces and stresses, and the parasitic modes (docs/plans/machine.md 3.4, 4.6).
import { symEigGen } from "../num";
import type { Assembly, ParasiticMode, Rows } from "../types";
import type { AssemblyInternal, BeamInternal } from "./assemble";
import { matMul } from "./dense";
import { rodSection } from "./section";

function internalOf(asm: Assembly): AssemblyInternal {
  return asm.internal as AssemblyInternal;
}

function beamOf(asm: Assembly, beam: number): BeamInternal {
  const bi = internalOf(asm).beams[beam];
  if (!bi) throw new RangeError(`beam index ${beam} is out of range (0 .. ${asm.beams.length - 1})`);
  return bi;
}

/** Global dof index of local end dof e (0..11) of a beam. */
function endDof(bi: BeamInternal, e: number): number {
  return e < 6 ? 6 * bi.a + e : 6 * bi.b + e - 6;
}

/** Rows over (q, y) of a linear map W [r x 12] applied to the global dofs of the two beam nodes. */
function rowsFromNodeMap(asm: Assembly, bi: BeamInternal, W: Float64Array, r: number): Rows {
  const n = asm.system.n;
  const nf = asm.system.followers.length;
  const q = new Float64Array(r * n);
  const y = new Float64Array(r * nf);
  for (let e = 0; e < 12; e++) {
    const d = endDof(bi, e);
    for (let i = 0; i < r; i++) {
      const w = W[i * 12 + e];
      if (w === 0) continue;
      for (let j = 0; j < n; j++) q[i * n + j] += w * asm.Uq[d * n + j];
      for (let j = 0; j < nf; j++) y[i * nf + j] += w * asm.Uy[d * nf + j];
    }
  }
  return { q, y, count: r };
}

/** Translations of every node, then every display point: count = 3 * (nodes + displayPoints). */
export function pointRows(asm: Assembly): Rows {
  const n = asm.system.n;
  const nf = asm.system.followers.length;
  const nNodes = asm.model.nodes.length;
  const count = 3 * (nNodes + asm.displayPoints.length);
  const q = new Float64Array(count * n);
  const y = new Float64Array(count * nf);
  for (let i = 0; i < nNodes; i++) {
    for (let c = 0; c < 3; c++) {
      const d = 6 * i + c;
      const r = 3 * i + c;
      q.set(asm.Uq.subarray(d * n, d * n + n), r * n);
      y.set(asm.Uy.subarray(d * nf, d * nf + nf), r * nf);
    }
  }
  for (const bi of internalOf(asm).beams) {
    const size = 12 + bi.nModes;
    const nodeMap = new Float64Array(3 * bi.nDisp * 12);
    for (let r = 0; r < 3 * bi.nDisp; r++) nodeMap.set(bi.displayGlobal.subarray(r * size, r * size + 12), r * 12);
    const part = rowsFromNodeMap(asm, bi, nodeMap, 3 * bi.nDisp);
    const r0 = 3 * (nNodes + bi.displayStart);
    q.set(part.q, r0 * n);
    y.set(part.y, r0 * nf);
    for (let j = 0; j < bi.nModes; j++) {
      const qi = bi.modeQ[j];
      if (qi < 0) continue;
      for (let r = 0; r < 3 * bi.nDisp; r++) q[(r0 + r) * n + qi] += bi.displayGlobal[r * size + 12 + j];
    }
  }
  return { q, y, count };
}

/** Dynamic part of the 12 end forces of a beam: [Fx Fy Fz Mx My Mz] at a, then at b; forces the nodes exert on the beam.
 *  frame "local" (x along a -> b) or "global". Static recovery f = K_e u_e (inertia inside the stick neglected). count = 12. */
export function beamEndForceRows(asm: Assembly, beam: number, frame: "local" | "global"): Rows {
  const bi = beamOf(asm, beam);
  let W = matMul(bi.Kloc, 12, 12, bi.G12, 12);
  if (frame === "global") {
    // Each 3-vector back to global axes: R^T.
    const Rt = new Float64Array(144);
    for (let blk = 0; blk < 4; blk++) {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) Rt[(3 * blk + i) * 12 + 3 * blk + j] = bi.R[j * 3 + i];
    }
    W = matMul(Rt, 12, 12, W, 12);
  }
  return rowsFromNodeMap(asm, bi, W, 12);
}

/** The same 12 forces under gravity alone, local frame. */
export function beamStaticEndForces(asm: Assembly, beam: number): Float64Array {
  return Float64Array.from(beamOf(asm, beam).staticEnd);
}

/** Largest |N|/A + sqrt(My^2 + Mz^2) (d/2)/I at end a and end b, from 12 local end forces. */
export function beamStress(endForces: ArrayLike<number>, diameter: number): { a: number; b: number } {
  const { A, I } = rodSection(diameter);
  const c = diameter / 2 / I;
  const at = (o: number): number => Math.abs(endForces[o]) / A + Math.hypot(endForces[o + 4], endForces[o + 5]) * c;
  return { a: at(0), b: at(6) };
}

/** Scales a shape so that its largest absolute entry is +1. Returns false for an all-zero shape. */
function normalise(shape: Float64Array): boolean {
  let k = 0;
  for (let i = 1; i < shape.length; i++) if (Math.abs(shape[i]) > Math.abs(shape[k])) k = i;
  const s = shape[k];
  if (!(Math.abs(s) > 0)) return false;
  for (let i = 0; i < shape.length; i++) shape[i] /= s;
  shape[k] = 1;
  return true;
}

/**
 * Internal modes of every beam (the lowest of each beam) and the modes of the condensed guide dofs with the kept dofs held.
 * (a) kind "beam": one per beam with rho > 0 and interior display points (nEl >= 2); the shape lives on its display points.
 * (b) kind "guide": modes of (Kcc, Mcc), only when Mcc is positive definite, expanded to node translations and display points
 *     (a mode that moves only rotations keeps an all-zero shape).
 * Sorted by frequency. A negative frequency marks a negative eigenvalue (unstable condensed dofs).
 */
export function parasiticModes(asm: Assembly): ParasiticMode[] {
  const it = internalOf(asm);
  const nNodes = asm.model.nodes.length;
  const len = 3 * (nNodes + asm.displayPoints.length);
  const out: ParasiticMode[] = [];
  it.beams.forEach((bi, k) => {
    if (!bi.firstModeGlobal || !Number.isFinite(bi.firstResonanceHz)) return;
    const shape = new Float64Array(len);
    shape.set(bi.firstModeGlobal, 3 * (nNodes + bi.displayStart));
    if (normalise(shape)) out.push({ freqHz: bi.firstResonanceHz, kind: "beam", beam: k, shape });
  });

  const nc = it.condensed.length;
  if (nc > 0) {
    let modes: { values: Float64Array; vectors: Float64Array } | null = null;
    try {
      modes = symEigGen(it.Kcc, it.Mcc, nc);
    } catch {
      modes = null; // Mcc not positive definite (massless condensed dofs): no guide modes.
    }
    if (modes) {
      const nFull = 6 * nNodes;
      const uInd = new Float64Array(it.nInd);
      const uFull = new Float64Array(nFull);
      for (let m = 0; m < nc; m++) {
        uInd.fill(0);
        for (let c = 0; c < nc; c++) uInd[it.condensed[c]] = modes.vectors[c * nc + m];
        for (let d = 0; d < nFull; d++) {
          let s = 0;
          for (let t = it.termStart[d]; t < it.termStart[d + 1]; t++) s += it.termCoef[t] * uInd[it.termInd[t]];
          uFull[d] = s;
        }
        const shape = new Float64Array(len);
        for (let i = 0; i < nNodes; i++) for (let c = 0; c < 3; c++) shape[3 * i + c] = uFull[6 * i + c];
        for (const bi of it.beams) {
          const size = 12 + bi.nModes;
          const r0 = 3 * (nNodes + bi.displayStart);
          for (let r = 0; r < 3 * bi.nDisp; r++) {
            let s = 0;
            for (let e = 0; e < 12; e++) s += bi.displayGlobal[r * size + e] * uFull[endDof(bi, e)];
            shape[r0 + r] = s;
          }
        }
        const lam = modes.values[m];
        const freqHz = (Math.sign(lam) * Math.sqrt(Math.abs(lam))) / (2 * Math.PI);
        // A mode that moves only rotations has no translation to show; it is still listed for its frequency.
        normalise(shape);
        out.push({ freqHz, kind: "guide", shape });
      }
    }
  }
  return out.sort((a, b) => a.freqHz - b.freqHz);
}
