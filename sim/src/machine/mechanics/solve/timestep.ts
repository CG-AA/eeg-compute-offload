// Exact discretisation and time stepping (docs/plans/machine.md 3.3 and 4.8).
//
// First-order hold: inputs are joined by straight lines between samples. With p inputs, the
// (nStates + 2p) square matrix [[A dt, B dt, 0], [0, 0, I], [0, 0, 0]] is exponentiated; F = E11,
// G1 = E12, G2 = E13, B0 = G1 - G2, B1 = G2, so x[k+1] = F x[k] + B0 u[k] + B1 u[k+1].
// Zero-order hold: F = E11, B0 = G1, B1 = 0.
import { MechanicsError } from "../errors";
import { expm } from "../num";
import type { DiscreteSystem, LinearSystem, Rows, StateSpace } from "../types";

export function discretise(ss: StateSpace, dt: number, hold: "foh" | "zoh" = "foh"): DiscreteSystem {
  if (!(dt > 0) || !Number.isFinite(dt)) throw new MechanicsError("bad-step", `discretise: dt must be finite and > 0, got ${dt}`);
  if (hold !== "foh" && hold !== "zoh") throw new MechanicsError("bad-hold", `discretise: hold must be "foh" or "zoh", got ${String(hold)}`);
  const N = ss.nStates;
  const p = ss.nInputs;
  const S = hold === "foh" ? N + 2 * p : N + p;
  const big = new Float64Array(S * S);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) big[i * S + j] = ss.A[i * N + j] * dt;
    for (let j = 0; j < p; j++) big[i * S + N + j] = ss.B[i * p + j] * dt;
  }
  if (hold === "foh") for (let j = 0; j < p; j++) big[(N + j) * S + N + p + j] = 1;
  const E = expm(big, S);
  const F = new Float64Array(N * N);
  const B0 = new Float64Array(N * p);
  const B1 = new Float64Array(N * p);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) F[i * N + j] = E[i * S + j];
    for (let j = 0; j < p; j++) {
      const g1 = E[i * S + N + j];
      if (hold === "foh") {
        const g2 = E[i * S + N + p + j];
        B0[i * p + j] = g1 - g2;
        B1[i * p + j] = g2;
      } else {
        B0[i * p + j] = g1;
      }
    }
  }
  return { dt, nStates: N, nInputs: p, F, B0, B1 };
}

/** inputs[d] has at least `steps` samples. sensors[j][k] = sensor j at t = k dt, k = 0 .. steps-1, from x0 (default 0).
 *  rows (optional) are recorded as [steps x rows.count]. */
export function simulate(
  sys: LinearSystem,
  ss: StateSpace,
  disc: DiscreteSystem,
  inputs: readonly Float64Array[],
  steps: number,
  opts?: { rows?: Rows; x0?: Float64Array },
): { sensors: Float64Array[]; rows?: Float64Array; xEnd: Float64Array } {
  const N = disc.nStates;
  const p = disc.nInputs;
  const n = sys.n;
  if (ss.nStates !== N || ss.nInputs !== p || ss.n !== n) {
    throw new MechanicsError("bad-system", "simulate: the system, state space and discrete system do not match");
  }
  if (!Number.isInteger(steps) || steps < 0) throw new MechanicsError("bad-step", `simulate: steps must be a non-negative integer, got ${steps}`);
  if (inputs.length !== p) throw new MechanicsError("bad-input", `simulate: expected ${p} input signals, got ${inputs.length}`);
  inputs.forEach((u, d) => {
    if (u.length < steps) throw new MechanicsError("bad-input", `simulate: input ${d} has ${u.length} samples, needs at least ${steps}`);
  });
  const x0 = opts?.x0;
  if (x0 !== undefined && x0.length !== N) throw new MechanicsError("bad-input", `simulate: x0 has length ${x0.length}, expected ${N}`);

  // Sensor rows over x (they read q only).
  const ns = sys.sensors.length;
  const Sx = new Float64Array(ns * N);
  sys.sensors.forEach((s, j) => {
    for (let i = 0; i < n; i++) Sx[j * N + i] = s[i];
  });
  // Recorded rows over x: rows.q on q, rows.y through Y.
  const rows = opts?.rows;
  let Rx: Float64Array | undefined;
  let R = 0;
  if (rows !== undefined) {
    R = rows.count;
    const nf = N > 0 ? ss.Y.length / N : 0;
    if (rows.q.length !== R * n) throw new MechanicsError("bad-rows", `simulate: rows.q has length ${rows.q.length}, expected ${R} x ${n}`);
    if (rows.y.length !== R * nf) throw new MechanicsError("bad-rows", `simulate: rows.y has length ${rows.y.length}, expected ${R} x ${nf}`);
    Rx = new Float64Array(R * N);
    for (let r = 0; r < R; r++) {
      for (let i = 0; i < n; i++) Rx[r * N + i] = rows.q[r * n + i];
      for (let k = 0; k < nf; k++) {
        const v = rows.y[r * nf + k];
        if (v === 0) continue;
        for (let c = 0; c < N; c++) Rx[r * N + c] += v * ss.Y[k * N + c];
      }
    }
  }

  const sensors = Array.from({ length: ns }, () => new Float64Array(steps));
  const rec = Rx !== undefined ? new Float64Array(steps * R) : undefined;
  let x = x0 !== undefined ? Float64Array.from(x0) : new Float64Array(N);
  let xn = new Float64Array(N);
  const { F, B0, B1 } = disc;
  const u0 = new Float64Array(p);
  const u1 = new Float64Array(p);

  for (let k = 0; k < steps; k++) {
    for (let j = 0; j < ns; j++) {
      let v = 0;
      const o = j * N;
      for (let i = 0; i < n; i++) v += Sx[o + i] * x[i];
      sensors[j][k] = v;
    }
    if (Rx !== undefined && rec !== undefined) {
      for (let r = 0; r < R; r++) {
        let v = 0;
        const o = r * N;
        for (let c = 0; c < N; c++) v += Rx[o + c] * x[c];
        rec[k * R + r] = v;
      }
    }
    const k1 = k + 1 < steps ? k + 1 : steps - 1;
    for (let d = 0; d < p; d++) {
      u0[d] = inputs[d][k];
      u1[d] = inputs[d][k1];
    }
    for (let i = 0; i < N; i++) {
      let v = 0;
      const o = i * N;
      for (let c = 0; c < N; c++) v += F[o + c] * x[c];
      const ob = i * p;
      for (let d = 0; d < p; d++) v += B0[ob + d] * u0[d] + B1[ob + d] * u1[d];
      xn[i] = v;
    }
    const t = x;
    x = xn;
    xn = t;
  }
  return rec !== undefined ? { sensors, rows: rec, xEnd: x } : { sensors, xEnd: x };
}
