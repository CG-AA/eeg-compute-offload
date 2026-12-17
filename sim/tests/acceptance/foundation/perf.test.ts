// F-23 speed of the hot path (plan 6.3). Protects V2 (300 ms slider budget) and E2 run time.
// Each case: one warm-up run, then 5 timed runs; the best is judged. Limits are 3 to 10 times the
// measured values (plan 6.3, risk R8); if one fails under load, report the number, do not raise the limit.
import { describe, expect, it } from "vitest";
import type { CTensor } from "../../../src/contracts";
import { clu, cluSolve, eig, freqResponse, rmat } from "../../../src/foundation";
import type { RMatrix } from "../../../src/foundation";
import { BINS_4_45, lcg, randCTensor, randRMat } from "./helpers";

function best(run: () => void): number {
  run(); // warm-up
  let t = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    run();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}

function luSweep(n: number, seed: number): () => void {
  const next = lcg(seed);
  const mats: CTensor[] = [];
  for (let f = 0; f < 42; f++) mats.push(randCTensor(next, [n, n]));
  const rhs = randCTensor(next, [n, 8]);
  return () => {
    for (let f = 0; f < 42; f++) {
      const x = cluSolve(clu(mats[f]), rhs);
      if (x.re.length !== n * 8) throw new Error("unexpected solve shape");
    }
  };
}

describe("F-23 speed of the hot path", () => {
  it("(a) 42 x [clu n = 200 + cluSolve 8 right-hand sides] <= 500 ms", () => {
    const ms = best(luSweep(200, 71));
    console.log(`F-23 (a) 42 x clu+cluSolve, n = 200, k = 8: ${ms.toFixed(1)} ms (limit 500)`);
    expect(ms).toBeLessThanOrEqual(500);
  });

  it("(b) the same at n = 52 <= 40 ms", () => {
    const ms = best(luSweep(52, 72));
    console.log(`F-23 (b) 42 x clu+cluSolve, n = 52, k = 8: ${ms.toFixed(1)} ms (limit 40)`);
    expect(ms).toBeLessThanOrEqual(40);
  });

  it("(c) freqResponse of a random stable 64-state model, 4 inputs, 4 outputs, 42 bins <= 60 ms", () => {
    const next = lcg(73);
    const n = 64;
    const r = randRMat(next, n, n);
    // Random entries in [-0.5, 0.5): spectral radius about sqrt(64 / 12) = 2.3; shifting by -5 makes it stable.
    const a: RMatrix = rmat(
      n,
      n,
      r.data.map((v, i) => (Math.floor(i / n) === i % n ? v - 5 : v)),
    );
    const b = randRMat(next, n, 4);
    const c = randRMat(next, 4, n);
    let shape: number[] = [];
    const ms = best(() => {
      shape = [...freqResponse(a, b, c, BINS_4_45).shape];
    });
    expect(shape).toEqual([42, 4, 4]);
    console.log(`F-23 (c) freqResponse, 64 states, 4 x 4, 42 bins: ${ms.toFixed(1)} ms (limit 60)`);
    expect(ms).toBeLessThanOrEqual(60);
  });

  it("(d) eig of a random 64 x 64 <= 200 ms", () => {
    const a = randRMat(lcg(74), 64, 64);
    let count = 0;
    const ms = best(() => {
      count = eig(a).values.re.length;
    });
    expect(count).toBe(64);
    console.log(`F-23 (d) eig, 64 x 64: ${ms.toFixed(1)} ms (limit 200)`);
    expect(ms).toBeLessThanOrEqual(200);
  });
});
