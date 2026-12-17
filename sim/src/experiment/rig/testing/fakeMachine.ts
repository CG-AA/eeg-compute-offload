// A small exact state-space machine for the rig's unit tests (docs/plans/experiment.md, WP exp-rig).
// Two regions. Region r has a critically damped unit
//   v_r'' + 2 v_r'/tau_r + v_r/tau_r^2 = (512 u_r + 40 exp(knob) v_other) / tau_r
// and a readout unit driven by it,
//   w_r'' + 2 w_r'/tau_r + w_r/tau_r^2 = v_r / tau_r^2,
// so the transfer falls as f^-4. tau = 4 ms and 16 ms. One knob (prior 0, variance 1/16, bounds +-2).
// `simulate` is an exact first-order-hold stepper (the scheme of machine plan 4.8); { hold: "zoh" } uses c2d.
import type { CTensor, Contraption, KnobSpec, MachineApi, SpectralModel, Trajectory } from "../../../contracts";
import { c2d, expm, freqResponse } from "../../../foundation";
import type { RMatrix } from "../../../foundation";

export const FAKE_TAU = [0.004, 0.016] as const;
export const FAKE_COUPLING = 40;
export const FAKE_LEADFIELD = [
  [10, 0],
  [0, 10],
];

/** Gu = 1 / f, Gn = exp(-2) / f, Gs = exp(-2) / f. */
export const FAKE_SPECTRA: SpectralModel = {
  innovation: (f: number) => 1 / f,
  noiseCommon: (f: number) => Math.exp(-2) / f,
  noiseSpecific: (f: number) => Math.exp(-2) / f,
};

export interface FakeMachine {
  readonly contraption: Contraption;
  readonly simulate: MachineApi["simulate"];
  /** Region signal per unit drive, [F, 2, 2], at the given knobs (no lead field). */
  transfer(freqs: ArrayLike<number>, knobs: ArrayLike<number>): CTensor;
  /** Number of simulate calls so far. */
  readonly simulateCalls: number;
}

const N = 8; // states: [v0, v0', w0, w0', v1, v1', w1, w1']
const R = 2;

function systemA(knob: number): RMatrix {
  const a = new Float64Array(N * N);
  const set = (i: number, j: number, v: number): void => {
    a[i * N + j] += v;
  };
  const g = FAKE_COUPLING * Math.exp(knob);
  for (let r = 0; r < R; r++) {
    const t = FAKE_TAU[r];
    const v = 4 * r;
    const w = v + 2;
    const other = 4 * (1 - r);
    set(v, v + 1, 1);
    set(v + 1, v, -1 / (t * t));
    set(v + 1, v + 1, -2 / t);
    set(v + 1, other, g / t);
    set(w, w + 1, 1);
    set(w + 1, w, -1 / (t * t));
    set(w + 1, w + 1, -2 / t);
    set(w + 1, v, 1 / (t * t));
  }
  return { rows: N, cols: N, data: a };
}

function systemB(): RMatrix {
  const b = new Float64Array(N * R);
  for (let r = 0; r < R; r++) b[(4 * r + 1) * R + r] = 512 / FAKE_TAU[r];
  return { rows: N, cols: R, data: b };
}

function systemC(): RMatrix {
  const c = new Float64Array(R * N);
  for (let r = 0; r < R; r++) c[r * N + 4 * r + 2] = 1;
  return { rows: R, cols: N, data: c };
}

interface Stepper {
  key: string;
  F: Float64Array; // [N, N]
  B0: Float64Array; // [N, R]
  B1: Float64Array; // [N, R], zero for zoh
}

function makeStepper(knob: number, dt: number, hold: "foh" | "zoh"): Stepper {
  const A = systemA(knob);
  const B = systemB();
  const key = `${hold}:${knob}:${dt}`;
  if (hold === "zoh") {
    const { ad, bd } = c2d(A, B, dt);
    return { key, F: ad.data, B0: bd.data, B1: new Float64Array(N * R) };
  }
  // expm([[A dt, B dt, 0], [0, 0, I], [0, 0, 0]]), size N + 2R.
  const S = N + 2 * R;
  const big = new Float64Array(S * S);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) big[i * S + j] = A.data[i * N + j] * dt;
    for (let j = 0; j < R; j++) big[i * S + N + j] = B.data[i * R + j] * dt;
  }
  for (let j = 0; j < R; j++) big[(N + j) * S + N + R + j] = 1;
  const E = expm({ rows: S, cols: S, data: big }).data;
  const F = new Float64Array(N * N);
  const G1 = new Float64Array(N * R);
  const G2 = new Float64Array(N * R);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) F[i * N + j] = E[i * S + j];
    for (let j = 0; j < R; j++) {
      G1[i * R + j] = E[i * S + N + j];
      G2[i * R + j] = E[i * S + N + R + j];
    }
  }
  const B0 = new Float64Array(N * R);
  for (let k = 0; k < N * R; k++) B0[k] = G1[k] - G2[k];
  return { key, F, B0, B1: G2 };
}

export const FAKE_KNOBS: readonly KnobSpec[] = [{ id: "c[1<->2]", label: "fake coupling", priorMean: 0, priorVar: 1 / 16, min: -2, max: 2 }];

export function makeFakeMachine(opts: { hold?: "foh" | "zoh" } = {}): FakeMachine {
  const hold = opts.hold ?? "foh";
  const contraption = {
    knobs: FAKE_KNOBS,
    dynamics: {
      regions: ["r1", "r2"],
      populations: [],
      links: [],
      drives: [],
      readout: [],
      leadfield: FAKE_LEADFIELD.map((row) => [...row]),
      knobs: FAKE_KNOBS,
      delayModel: "lag",
      spectra: FAKE_SPECTRA,
    },
    nodes: [],
    parts: [],
    checks: [],
    buildSheet: { rows: [], totals: { masses: 0, sticks: 0, dampers: 0, followers: 0, sensors: 0, drivers: 0 } },
    params: {},
    internal: null,
  } as unknown as Contraption;

  let cached: Stepper | null = null;
  let calls = 0;
  const C = systemC();

  const simulate: MachineApi["simulate"] = (_c, o): Trajectory => {
    calls += 1;
    const { dt, steps, drive } = o;
    const knob = o.knobs ? o.knobs[0] : FAKE_KNOBS[0].priorMean;
    const key = `${hold}:${knob}:${dt}`;
    if (!cached || cached.key !== key) cached = makeStepper(knob, dt, hold);
    const { F, B0, B1 } = cached;
    if (drive.length !== R) throw new Error(`fake machine: drive needs ${R} regions`);
    const readout = [new Float64Array(steps), new Float64Array(steps)];
    let x = new Float64Array(N);
    let y = new Float64Array(N);
    const u0 = new Float64Array(R);
    const u1 = new Float64Array(R);
    for (let k = 0; k < steps; k++) {
      for (let r = 0; r < R; r++) readout[r][k] = x[4 * r + 2] * C.data[r * N + 4 * r + 2];
      if (k === steps - 1) break;
      for (let r = 0; r < R; r++) {
        u0[r] = drive[r][k];
        u1[r] = k + 1 < steps ? drive[r][k + 1] : drive[r][k];
      }
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (let j = 0; j < N; j++) s += F[i * N + j] * x[j];
        for (let r = 0; r < R; r++) s += B0[i * R + r] * u0[r] + B1[i * R + r] * u1[r];
        y[i] = s;
      }
      const t = x;
      x = y;
      y = t;
    }
    return { dt, steps, readout };
  };

  return {
    contraption,
    simulate,
    transfer: (freqs, knobs) => freqResponse(systemA(knobs[0]), systemB(), C, freqs),
    get simulateCalls() {
      return calls;
    },
  };
}
