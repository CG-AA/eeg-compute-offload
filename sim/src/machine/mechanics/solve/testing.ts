// Test helpers for package mech-solve: hand-built operating systems (no frame assembly needed).
import { createRng } from "../../../foundation";
import type { FollowerTerm, LinearSystem } from "../types";

/** Single mass-spring-damper on one coordinate, one unit driver and one unit sensor. */
export function singleDof(m: number, k: number, c: number): LinearSystem {
  return {
    n: 1,
    M: Float64Array.of(m),
    C: Float64Array.of(c),
    K: Float64Array.of(k),
    sources: [],
    followers: [],
    drivers: [Float64Array.of(1)],
    sensors: [Float64Array.of(1)],
    coordKind: ["primary"],
  };
}

/** Random symmetric positive definite n x n: R R^T + shift I. */
function spd(n: number, scale: number, shift: number, draw: () => number): Float64Array {
  const R = Float64Array.from({ length: n * n }, draw);
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += R[i * n + k] * R[j * n + k];
      out[i * n + j] = scale * (s + (i === j ? shift : 0));
    }
  }
  return out;
}

/**
 * Random 6-coordinate system with 5 followers: f0 and f1 share a source (f1 has two lags), f2 has no lag,
 * f4 shares source and lag with f0 (one filter chain), every follower has non-zero kq, cq and mq.
 * Two drivers, three sensors, four distinct sources.
 */
export function randomSystem(seed: number): LinearSystem {
  const rng = createRng(seed);
  const u = (): number => rng.uniform() - 0.5;
  const n = 6;
  const M = spd(n, 0.01, 2, u);
  const K = spd(n, 400, 2, u);
  const C = spd(n, 0.5, 1, u);
  const vec = (s: number): Float64Array => Float64Array.from({ length: n }, () => s * u());
  const sources = [vec(1), vec(1), vec(1), vec(1)];
  const term = (source: number, gain: number, lags: number[]): FollowerTerm => ({
    source,
    gain,
    lags,
    kq: vec(60),
    cq: vec(0.2),
    mq: vec(0.004),
  });
  const followers = [
    term(0, 1.3, [3e-3]),
    term(0, -0.7, [5e-3, 1e-3]),
    term(1, 0.9, []),
    term(2, 2.1, [2e-3]),
    term(0, -1.6, [3e-3]),
  ];
  return {
    n,
    M,
    C,
    K,
    sources,
    followers,
    drivers: [vec(1), vec(1)],
    sensors: [vec(1), vec(1), vec(1)],
    coordKind: ["primary", "primary", "primary", "primary", "modal", "modal"],
  };
}

export function relErr(aRe: ArrayLike<number>, aIm: ArrayLike<number>, bRe: ArrayLike<number>, bIm: ArrayLike<number>): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < bRe.length; i++) {
    num += (aRe[i] - bRe[i]) ** 2 + (aIm[i] - bIm[i]) ** 2;
    den += bRe[i] ** 2 + bIm[i] ** 2;
  }
  return Math.sqrt(num / den);
}

/** Least-squares fit y[k] = a sin(w k dt) + b cos(w k dt) over [from, to); gain for input sin is a + i b. */
export function fitSine(y: ArrayLike<number>, from: number, to: number, w: number, dt: number): { re: number; im: number } {
  let ss = 0;
  let sc = 0;
  let cc = 0;
  let ys = 0;
  let yc = 0;
  for (let k = from; k < to; k++) {
    const s = Math.sin(w * k * dt);
    const c = Math.cos(w * k * dt);
    ss += s * s;
    sc += s * c;
    cc += c * c;
    ys += y[k] * s;
    yc += y[k] * c;
  }
  const det = ss * cc - sc * sc;
  return { re: (ys * cc - yc * sc) / det, im: (yc * ss - ys * sc) / det };
}
