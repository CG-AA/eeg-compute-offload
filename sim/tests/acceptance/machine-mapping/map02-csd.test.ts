// MAP-02 (extra): the idealised machine's CSD equals the reference CSD; every slice is Hermitian.
import { describe, expect, it } from "vitest";
import { FREQS, MACHINE, abs, dyn, flat, idealParams, play, randomTable, ref, relErr } from "./helpers";

describe("MAP-02: idealised CSD equals the reference CSD (N = 4, H1, lag)", () => {
  it("relErr <= 1e-6 and every frequency slice Hermitian to 1e-12", async () => {
    // The MAP-01 case N = 4, H1, lag is trial 0 of N = 4.
    const t = randomTable(4, "lag", 0);
    const r = ref(t);
    const c = MACHINE.compile(dyn(t), idealParams());
    const p = play(c, r.getKnobs());

    const sm = await p.csd(FREQS);
    const sr = await r.csd(FREQS);

    expect(Array.from(sm.freqs)).toEqual([...FREQS]);
    const M = r.outputs;
    expect(Array.from(sm.data.shape)).toEqual([FREQS.length, M, M]);

    const e = relErr(sm.data, sr.data);
    console.log(`MAP-02 csd relErr=${e.toExponential(3)}`);
    expect(e).toBeLessThanOrEqual(1e-6);

    const S = sm.data;
    for (let f = 0; f < FREQS.length; f++) {
      let scale = 0;
      for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) scale = Math.max(scale, abs(S, flat(S, f, i, j)));
      expect(scale).toBeGreaterThan(0);
      for (let i = 0; i < M; i++) {
        for (let j = 0; j < M; j++) {
          const a = flat(S, f, i, j);
          const b = flat(S, f, j, i);
          const dev = Math.hypot(S.re[a] - S.re[b], S.im[a] + S.im[b]);
          expect(dev, `slice f=${FREQS[f]} (${i},${j})`).toBeLessThanOrEqual(1e-12 * scale);
        }
      }
    }
  });
});
