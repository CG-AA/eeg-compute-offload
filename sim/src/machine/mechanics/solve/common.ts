// Small helpers shared by the solvers of package mech-solve. Not part of the kernel's public surface.
import { MechanicsError } from "../errors";
import type { LinearSystem } from "../types";

/** Follower gains: the followers' own when omitted. Throws MechanicsError("bad-gains") on a wrong length or a non-finite value. */
export function resolveGains(sys: LinearSystem, gains?: ArrayLike<number>): Float64Array {
  const nf = sys.followers.length;
  if (gains === undefined) return Float64Array.from(sys.followers, (f) => f.gain);
  if (gains.length !== nf) throw new MechanicsError("bad-gains", `expected ${nf} follower gains, got ${gains.length}`);
  const g = Float64Array.from(gains);
  for (let i = 0; i < nf; i++) {
    if (!Number.isFinite(g[i])) throw new MechanicsError("bad-gains", `follower gain ${i} is not finite (${g[i]})`);
  }
  return g;
}

/** Checks the shapes of a LinearSystem. Throws MechanicsError("bad-system"). */
export function checkSystem(sys: LinearSystem): void {
  const n = sys.n;
  const bad = (msg: string): never => {
    throw new MechanicsError("bad-system", msg);
  };
  if (!Number.isInteger(n) || n < 0) bad(`n must be a non-negative integer, got ${n}`);
  if (sys.M.length !== n * n || sys.C.length !== n * n || sys.K.length !== n * n) bad(`M, C, K must be ${n} x ${n}`);
  sys.sources.forEach((e, i) => {
    if (e.length !== n) bad(`source ${i} has length ${e.length}, expected ${n}`);
  });
  sys.drivers.forEach((b, i) => {
    if (b.length !== n) bad(`driver ${i} has length ${b.length}, expected ${n}`);
  });
  sys.sensors.forEach((s, i) => {
    if (s.length !== n) bad(`sensor ${i} has length ${s.length}, expected ${n}`);
  });
  sys.followers.forEach((f, i) => {
    if (!Number.isInteger(f.source) || f.source < 0 || f.source >= sys.sources.length) bad(`follower ${i} has source ${f.source} out of range`);
    if (f.kq.length !== n || f.cq.length !== n || f.mq.length !== n) bad(`follower ${i}: kq, cq, mq must have length ${n}`);
    f.lags.forEach((t) => {
      if (!(t > 0) || !Number.isFinite(t)) bad(`follower ${i} has a lag time constant that is not finite and > 0 (${t})`);
    });
  });
}

/** Product over lags of 1 / (1 + i omega tau), written to out[0] (re) and out[1] (im). */
export function lagProduct(lags: readonly number[], omega: number, out: Float64Array): void {
  let hr = 1;
  let hi = 0;
  for (const tau of lags) {
    // 1 / (1 + i a) = (1 - i a) / (1 + a^2)
    const a = omega * tau;
    const d = 1 + a * a;
    const fr = 1 / d;
    const fi = -a / d;
    const nr = hr * fr - hi * fi;
    hi = hr * fi + hi * fr;
    hr = nr;
  }
  out[0] = hr;
  out[1] = hi;
}

export function toFloat64(freqs: ArrayLike<number>, what: string): Float64Array {
  const f = Float64Array.from(freqs);
  for (let i = 0; i < f.length; i++) {
    if (!Number.isFinite(f[i])) throw new MechanicsError("bad-frequency", `${what}: frequency ${i} is not finite (${f[i]})`);
  }
  return f;
}
